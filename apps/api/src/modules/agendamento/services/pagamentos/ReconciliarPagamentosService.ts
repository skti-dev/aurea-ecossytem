import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { RelerContaStripeService } from "../../../../core/recebimentos/services/RelerContaStripeService";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import type { Relogio } from "../../motor/Relogio";
import { DevolverTarifaPlataformaService } from "./DevolverTarifaPlataformaService";
import { EscritorPagamentoReserva, SESSOES_VIVAS } from "./EscritorPagamentoReserva";
import { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import { ReembolsarSessaoService } from "./ReembolsarSessaoService";
import { comTravaDoPagamento } from "./travaPagamento";
import { mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";
import { FOLGA_VENCIMENTO_MS, LOTE_RECONCILIACAO, TIMEOUT_JOB_MS } from "./constantes";
import { AtualizarContestacaoService } from "./AtualizarContestacaoService";
import { jobIdReembolso, type FilaNotificacoes } from "../notificacoes/FilaNotificacoes";

export interface ResumoRodadaPagamentos {
  sessoesVencidas: number;
  reembolsos: number;
  orfaos: number;
  tarifas: number;
  pixPresos: number;
  /** 0030: disputas relidas (o evento pode não ter chegado). */
  contestacoes: number;
  /** 0030 (#136): e-mails "pagamento devolvido" enfileirados. */
  avisosDevolucao: number;
  falhas: number;
}

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Uma rodada do job de pagamentos (agendamento/0029, plan T13): fecha o que ninguém avisou — pagamento feito
 * e não confirmado, sessão vencida, Pix não pago, reembolso pendente, 1% a devolver, pagamento órfão.
 *
 * ⚠️ VARREDURA DE SISTEMA: cruza estabelecimentos por natureza, como a reconciliação da 0013. Cada
 * `findMany` seleciona SÓ `{ id, tenantId }`, e todo o resto relê por `{ id, tenantId }`. Nada é devolvido a
 * ninguém. Declarado no `invariantes.md` §1.
 *
 * Rodízio: ordenado por `verificadoEm` (nulos primeiro) e carimbado ANTES de processar — as mesmas 50 linhas
 * não voltam em toda rodada (achado 12 da api). Um erro numa linha não para a rodada.
 */
@injectable()
export class ReconciliarPagamentosService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject(FinalizarPagamentoService) private readonly finalizar: FinalizarPagamentoService,
    @inject(ReembolsarSessaoService) private readonly reembolsar: ReembolsarSessaoService,
    @inject(DevolverTarifaPlataformaService) private readonly devolverTarifa: DevolverTarifaPlataformaService,
    @inject(RelerContaStripeService) private readonly relerConta: RelerContaStripeService,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(AtualizarContestacaoService) private readonly contestacoes: AtualizarContestacaoService,
    @inject("FilaNotificacoes") private readonly fila: FilaNotificacoes
  ) {}

  async execute(): Promise<ResumoRodadaPagamentos> {
    const agora = this.relogio.agora();
    const limite = new Date(agora.getTime() - FOLGA_VENCIMENTO_MS);
    const resumo: ResumoRodadaPagamentos = {
      sessoesVencidas: 0,
      reembolsos: 0,
      orfaos: 0,
      tarifas: 0,
      pixPresos: 0,
      contestacoes: 0,
      avisosDevolucao: 0,
      falhas: 0
    };

    // 1. Sessões vencidas: `criando|aberta` pelo `expiraEm`, `processando` pelo `pixExpiraEm` (só releitura).
    const vencidas = await this.prisma.sessaoPagamento.findMany({
      where: {
        OR: [
          { status: { in: ["criando", "aberta"] }, expiraEm: { lt: limite } },
          { status: "processando", pixExpiraEm: { lt: limite } }
        ]
      },
      orderBy: [{ verificadoEm: { sort: "asc", nulls: "first" } }],
      take: LOTE_RECONCILIACAO,
      select: { id: true, tenantId: true }
    });
    for (const s of vencidas) {
      await this.escritor.carimbarSessao(s.tenantId, s.id, agora);
      await this.umaLinha(resumo, async () => {
        const d = await this.finalizar.execute({
          tenantId: s.tenantId,
          sessaoId: s.id,
          origem: "job",
          timeoutMs: TIMEOUT_JOB_MS
        });
        if (d === "conta_inacessivel") await this.contaInacessivel(s.tenantId, s.id);
        // 0035 (#168b): `ocupado` = o Finalizar não rodou (outro caminho segurava a trava); a linha volta na próxima.
        if (d !== "ocupado") resumo.sessoesVencidas++;
      });
    }

    // Pix preso há mais de 24 h: só log (sem escrita).
    resumo.pixPresos = await this.prisma.sessaoPagamento.count({
      where: { status: "processando", pixExpiraEm: { lt: new Date(agora.getTime() - DIA_MS) } }
    });
    if (resumo.pixPresos > 0) {
      console.error(`[pagamentos] ${resumo.pixPresos} Pix em processamento há mais de 24 h.`);
    }

    // 2. Reembolsos pendentes com a tentativa vencida.
    const pendentes = await this.prisma.sessaoPagamento.findMany({
      where: {
        status: "reembolso_pendente",
        OR: [{ proximaTentativaEm: null }, { proximaTentativaEm: { lte: agora } }]
      },
      orderBy: [{ verificadoEm: { sort: "asc", nulls: "first" } }],
      take: LOTE_RECONCILIACAO,
      select: { id: true, tenantId: true }
    });
    for (const s of pendentes) {
      await this.escritor.carimbarSessao(s.tenantId, s.id, agora);
      await this.umaLinha(resumo, async () => {
        await this.reembolsar.execute({ tenantId: s.tenantId, sessaoId: s.id, timeoutMs: TIMEOUT_JOB_MS });
        resumo.reembolsos++;
      });
    }

    // 3. O 1% da plataforma a devolver.
    const tarifas = await this.prisma.sessaoPagamento.findMany({
      where: { tarifaPlataformaPendente: true },
      orderBy: [{ verificadoEm: { sort: "asc", nulls: "first" } }],
      take: LOTE_RECONCILIACAO,
      select: { id: true, tenantId: true }
    });
    for (const s of tarifas) {
      await this.escritor.carimbarSessao(s.tenantId, s.id, agora);
      await this.umaLinha(resumo, async () => {
        if ((await this.devolverTarifa.execute({ ...ids(s), timeoutMs: TIMEOUT_JOB_MS })) === "devolvida") {
          resumo.tarifas++;
        }
      });
    }

    // 4. Pagamentos órfãos: em andamento, sem sessão viva, com a reserva vencida ou fora de `hold`.
    const orfaos = await this.prisma.pagamentoReserva.findMany({
      where: {
        status: "em_andamento",
        sessoes: { none: { status: { in: [...SESSOES_VIVAS] } } },
        reserva: { OR: [{ status: { not: "hold" } }, { expiraEm: { lt: limite } }] }
      },
      orderBy: [{ verificadoEm: { sort: "asc", nulls: "first" } }],
      take: LOTE_RECONCILIACAO,
      select: { id: true, tenantId: true }
    });
    for (const p of orfaos) {
      await this.escritor.carimbarPagamento(p.tenantId, p.id, agora);
      await this.umaLinha(resumo, async () => {
        // Com a trava e com "nenhuma sessão viva" NO `where` do escritor (rodada 3, R3-6 da api).
        const r = await comTravaDoPagamento(this.holds, p.id, () =>
          this.escritor.encerrarPagamento(p.tenantId, p.id, "expirado", true)
        );
        if (r.ok && r.valor === 1) resumo.orfaos++;
      });
    }

    // 5. 0030 (#137): disputas abertas (ou em consulta) com o prazo vencido ou sem releitura há 24 h — o evento pode
    // não ter chegado. Conta desconectada fica de fora (daria `account_invalid` em laço; o webhook a ignora igual).
    const disputas = await this.prisma.contestacaoPagamento.findMany({
      where: {
        situacao: { in: ["consulta", "aberta"] },
        OR: [
          { prazoRespostaEm: { lt: agora } },
          { verificadoEm: null },
          { verificadoEm: { lt: new Date(agora.getTime() - DIA_MS) } }
        ]
      },
      orderBy: [{ verificadoEm: { sort: "asc", nulls: "first" } }],
      take: LOTE_RECONCILIACAO,
      select: { id: true, tenantId: true }
    });
    for (const c of disputas) {
      await this.escritor.carimbarContestacao(c.tenantId, c.id, agora);
      await this.umaLinha(resumo, async () => {
        if ((await this.relerContestacao(c.tenantId, c.id)) === "registrada") resumo.contestacoes++;
      });
    }

    // 6. 0030 (#136): e-mail "pagamento devolvido", num lugar só. Só devolução com MOTIVO nosso (a espontânea do
    // lojista numa reserva ativa não tem motivo — H8) e nunca a declaração manual (sem prova).
    const devolvidas = await this.prisma.sessaoPagamento.findMany({
      where: {
        status: "reembolsada",
        devolucaoAvisadaEm: null,
        reembolsoDeclaradoPor: null,
        motivoReembolso: { not: null }
      },
      orderBy: [{ reembolsadaEm: { sort: "asc", nulls: "first" } }],
      take: LOTE_RECONCILIACAO,
      select: { id: true, tenantId: true }
    });
    for (const s of devolvidas) {
      await this.umaLinha(resumo, async () => {
        if (await this.avisarDevolucao(s.tenantId, s.id, agora)) resumo.avisosDevolucao++;
      });
    }

    return resumo;
  }

  /** Relê uma disputa pela sessão dela (por `{ id, tenantId }`), com o `acct_` da sessão. */
  private async relerContestacao(tenantId: string, contestacaoId: string): Promise<string> {
    const c = await this.prisma.contestacaoPagamento.findFirst({
      where: { id: contestacaoId, tenantId },
      select: { stripeDisputeId: true, sessaoId: true }
    });
    if (!c) return "ignorada";
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: c.sessaoId, tenantId },
      select: { id: true, stripeContaId: true, paymentIntentId: true }
    });
    if (!sessao) return "ignorada";
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { stripeContaId: sessao.stripeContaId },
      select: { tenantId: true, desconectadaEm: true }
    });
    if (!conta || conta.tenantId !== tenantId || conta.desconectadaEm) return "ignorada";
    return this.contestacoes.execute({ tenantId, sessao, disputaId: c.stripeDisputeId, timeoutMs: TIMEOUT_JOB_MS });
  }

  /**
   * Reivindica o aviso (marca ANTES de enfileirar: exatamente uma vez — perder um aviso é melhor que mandar dois) e
   * enfileira com `jobId` determinístico SEM `:` (o BullMQ rejeitaria). O render relê tudo por `tenantId`.
   */
  private async avisarDevolucao(tenantId: string, sessaoId: string, agora: Date): Promise<boolean> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId },
      select: { pagamento: { select: { reservaId: true, tenantId: true } } }
    });
    if (!sessao || sessao.pagamento.tenantId !== tenantId) return false;
    if (!(await this.escritor.marcarDevolucaoAvisada(tenantId, sessaoId, agora))) return false;
    try {
      await this.fila.agendar(
        { tenantId, reservaId: sessao.pagamento.reservaId, tipo: "reembolso", sessaoId },
        0,
        jobIdReembolso(sessaoId)
      );
    } catch (erro) {
      console.warn(`[pagamentos] e-mail de devolução não enfileirado (sessão ${sessaoId}): ${mensagemStripe(erro)}`);
    }
    return true;
  }

  private async umaLinha(resumo: ResumoRodadaPagamentos, corpo: () => Promise<void>): Promise<void> {
    try {
      await corpo();
    } catch (erro) {
      resumo.falhas++;
      console.warn(`[pagamentos] falha numa linha da rodada: ${mensagemStripe(erro)}`);
    }
  }

  /** Fora do webhook, a releitura da 0020 confirma a perda de acesso; a sessão vencida é encerrada. */
  private async contaInacessivel(tenantId: string, sessaoId: string): Promise<void> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId },
      select: { stripeContaId: true, pagamentoId: true }
    });
    if (!sessao) return;
    try {
      await this.relerConta.execute({ tenantId, stripeContaId: sessao.stripeContaId, timeoutMs: TIMEOUT_JOB_MS });
    } catch (erro) {
      console.warn(`[pagamentos] releitura da conta falhou: ${mensagemStripe(erro)}`);
    }
    await this.escritor.encerrarSessao(tenantId, sessaoId);
    await this.escritor.encerrarPagamento(tenantId, sessao.pagamentoId, "conta_inacessivel", true);
  }
}

function ids(s: { id: string; tenantId: string }) {
  return { tenantId: s.tenantId, sessaoId: s.id };
}

/** Uma linha de log por rodada, sem payload. */
export function linhaDeLogPagamentos(r: ResumoRodadaPagamentos): string {
  return (
    `[pagamentos] rodada: ${r.sessoesVencidas} sessões vencidas, ${r.reembolsos} reembolsos, ` +
    `${r.tarifas} tarifas devolvidas, ${r.orfaos} órfãos encerrados, ${r.contestacoes} contestações relidas, ` +
    `${r.avisosDevolucao} avisos de devolução, ${r.falhas} falhas.`
  );
}
