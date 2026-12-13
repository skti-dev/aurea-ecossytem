import { inject, injectable } from "tsyringe";
import type { PagamentoReserva, PrismaClient, SessaoPagamento } from "@prisma/client";
import type Stripe from "stripe";
import { DateTime } from "luxon";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { comPrazo } from "../../../../shared/infra/comPrazo";
import { urlInstrucoesPixValida } from "@aurea/contracts";
import type { Relogio } from "../../motor/Relogio";
import { hojeNoFuso } from "../../motor/tempo";
import { ObterConfigService } from "../config/ObterConfigService";
import { CalcularSlotsService } from "../slots/CalcularSlotsService";
import { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";
import { OcupacaoEmDisputa, OcupacaoIndisponivel } from "../reservas/ocupacao";
import { EscritorPagamentoReserva, SESSOES_VIVAS } from "./EscritorPagamentoReserva";
import { ReembolsarSessaoService } from "./ReembolsarSessaoService";
import { comTravaDoPagamento } from "./travaPagamento";
import { erroContaInacessivel, mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";
import { PIX_QR_SEGUNDOS, TIMEOUT_EXPIRE_MS } from "./constantes";

/** Sessão cujo dinheiro já tem destino (confirmou uma reserva ou está sendo devolvido): nada mais a decidir. */
const SESSAO_COM_DESTINO: readonly string[] = ["paga", "reembolso_pendente", "reembolsada", "reembolso_falhou"];

export type OrigemFinalizacao = "webhook" | "situacao" | "job" | "inline";

export type DesfechoFinalizacao =
  | "pagamento_confirmado"
  | "pagamento_pendente"
  | "pagamento_encerrado"
  | "pagamento_devolvido"
  | "pagamento_divergente"
  | "conta_inacessivel"
  | "conflito"
  | "ocupado"
  | "nada";

interface Entrada {
  tenantId: string;
  sessaoId: string;
  origem: OrigemFinalizacao;
  timeoutMs: number;
}

/**
 * O ÚNICO caminho de "o Stripe diz que pagou" até a reserva (agendamento/0029, plan T7). Chamado pelo
 * webhook, pela tela de retorno, pelo job e, com a trava já tomada, pelo iniciar/no-local/painel.
 *
 * Duas entradas:
 * - `execute` toma a trava `pagamento:<id>`; ocupada ⇒ `"ocupado"` (o webhook devolve a reivindicação do
 *   ledger e o Stripe reentrega; a situação responde o banco; o job pula);
 * - `nucleo` EXIGE a trava já tomada pelo chamador — ela não é reentrante (rodada 2, N2 da api).
 *
 * Decide SEMPRE pela sessão RELIDA no Stripe, com o `acct_` do SNAPSHOT — nunca pelo corpo do evento.
 */
@injectable()
export class FinalizarPagamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(CalcularSlotsService) private readonly calcular: CalcularSlotsService,
    @inject(AgendarNotificacaoService) private readonly notificacoes: AgendarNotificacaoService,
    @inject(ReembolsarSessaoService) private readonly reembolsar: ReembolsarSessaoService
  ) {}

  async execute(entrada: Entrada): Promise<DesfechoFinalizacao> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: entrada.sessaoId, tenantId: entrada.tenantId },
      select: { pagamentoId: true }
    });
    if (!sessao) return "nada";
    const r = await comTravaDoPagamento(this.holds, sessao.pagamentoId, () => this.nucleo(entrada));
    return r.ok ? r.valor : "ocupado";
  }

  /** ⚠️ Só com a trava `pagamento:<id>` já tomada pelo chamador. */
  async nucleo(entrada: Entrada, jaRelida = false): Promise<DesfechoFinalizacao> {
    const { tenantId, sessaoId, origem } = entrada;
    const sessao = await this.prisma.sessaoPagamento.findFirst({ where: { id: sessaoId, tenantId } });
    if (!sessao) return "nada";
    if (SESSAO_COM_DESTINO.includes(sessao.status)) {
      return "nada"; // idempotente: o dinheiro desta sessão já tem destino
    }
    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { id: sessao.pagamentoId, tenantId }
    });
    if (!pagamento) return "nada";

    // `criando` (a chamada ao Stripe não respondeu): nenhuma URL foi entregue. Só o job encerra, vencida. Sem Stripe no
    // caminho, o relógio lido aqui é o do instante da decisão.
    if (!sessao.checkoutSessionId) {
      const agoraAntes = this.relogio.agora();
      if (origem === "job" && agoraAntes > sessao.expiraEm) {
        await this.encerrarPorFalha(sessao, pagamento, "expirado", agoraAntes);
        return "pagamento_encerrado";
      }
      return "nada";
    }

    let s: Stripe.Checkout.Session;
    try {
      s = await obterStripe().checkout.sessions.retrieve(
        sessao.checkoutSessionId,
        { expand: ["payment_intent"] },
        { stripeAccount: sessao.stripeContaId, timeout: entrada.timeoutMs, maxNetworkRetries: 0 }
      );
    } catch (erro) {
      if (erroContaInacessivel(erro)) {
        console.error(`[pagamentos] conta inacessível ao reler a sessão ${sessao.id} (tenant ${tenantId}).`);
        return "conta_inacessivel";
      }
      throw erro;
    }
    if (s.id !== sessao.checkoutSessionId) {
      console.error(`[pagamentos] sessão relida com outro id (sessão ${sessao.id}, tenant ${tenantId}).`);
      return "nada";
    }
    // 0035 (#166): o relógio é lido DEPOIS da releitura no Stripe (até `timeoutMs`). Lido antes, uma reserva vencida
    // durante o `retrieve` ainda passava pelo passo 6 ("no prazo"), sem o motor do E3. Vale para tudo o que segue.
    const agora = this.relogio.agora();

    const pi = typeof s.payment_intent === "object" ? s.payment_intent : null;
    const piId = typeof s.payment_intent === "string" ? s.payment_intent : (pi?.id ?? null);

    if (s.status === "complete" && s.payment_status === "paid") {
      return this.aoPagar(entrada, sessao, pagamento, s, pi, piId, agora, jaRelida);
    }

    if (s.status === "complete") {
      // Concluída sem dinheiro. Pix: QR gerado; o PI sai de `requires_action` sozinho ao vencer.
      if (pi && (pi.status === "canceled" || pi.status === "requires_payment_method")) {
        await this.encerrarPorFalha(sessao, pagamento, "falhou", agora);
        return "pagamento_encerrado";
      }
      if (sessao.status === "aberta") {
        const qr = pi?.next_action?.pix_display_qr_code;
        const concluidaEm = (s.created ?? Math.floor(agora.getTime() / 1000)) * 1000;
        const pixExpiraEm = qr?.expires_at
          ? new Date(qr.expires_at * 1000)
          : new Date(Math.max(concluidaEm, agora.getTime()) + PIX_QR_SEGUNDOS * 1000);
        const url = qr?.hosted_instructions_url;
        await this.escritor.marcarProcessando(tenantId, sessao.id, {
          paymentIntentId: piId,
          pixExpiraEm,
          pixInstrucoesUrl: url && urlInstrucoesPixValida(url) ? url : null
        });
      }
      return "pagamento_pendente";
    }

    if (s.status === "expired") {
      await this.encerrarPorFalha(sessao, pagamento, "expirado", agora);
      return "pagamento_encerrado";
    }

    // `open`: só o job, vencida, expira — e relê UMA vez (pode ter sido paga no último segundo).
    if (origem === "job" && agora > sessao.expiraEm && !jaRelida) {
      try {
        await obterStripe().checkout.sessions.expire(
          sessao.checkoutSessionId,
          {},
          { stripeAccount: sessao.stripeContaId, timeout: TIMEOUT_EXPIRE_MS, maxNetworkRetries: 0 }
        );
      } catch (erro) {
        console.warn(`[pagamentos] expire da sessão ${sessao.id} falhou: ${mensagemStripe(erro)}`);
      }
      return this.nucleo(entrada, true);
    }
    return "nada";
  }

  /** A tabela do T7 para `complete + paid`, NA ORDEM (a primeira linha que casa decide). */
  private async aoPagar(
    entrada: Entrada,
    sessao: SessaoPagamento,
    pagamento: PagamentoReserva,
    s: Stripe.Checkout.Session,
    pi: Stripe.PaymentIntent | null,
    piId: string | null,
    agora: Date,
    jaRelida: boolean
  ): Promise<DesfechoFinalizacao> {
    const { tenantId } = entrada;
    // 0035 (#168a): o desfecho só diz "devolvido" se a devolução gravou. `false` = a sessão saiu de
    // `aberta|processando|encerrada` por outra execução (a transação inteira foi desfeita): nada de reembolso aqui.
    const devolver = async (
      motivo: Parameters<EscritorPagamentoReserva["devolverSessao"]>[0]["motivo"],
      extra: { cancelarReserva?: boolean; encerrar?: boolean } = {},
      desfecho: DesfechoFinalizacao = "pagamento_devolvido"
    ): Promise<DesfechoFinalizacao> => {
      const devolveu = await this.escritor.devolverSessao({
        tenantId,
        sessaoId: sessao.id,
        motivo,
        paymentIntentId: piId,
        agora,
        cancelarReserva: extra.cancelarReserva ? { reservaId: pagamento.reservaId } : undefined,
        encerrarPagamento: extra.encerrar
          ? { pagamentoId: pagamento.id, motivo: "reserva_cancelada" }
          : undefined
      });
      if (!devolveu) return this.devolucaoNaoCasou(sessao);
      await this.reembolsarSeFora(entrada, sessao.id);
      return desfecho;
    };

    // 1. Valor, moeda e tarifa da plataforma conferidos com o GRAVADO (critério 28).
    const tarifaLida = pi?.application_fee_amount ?? null;
    if (
      s.amount_total !== sessao.totalCentavos ||
      (s.currency ?? "").toLowerCase() !== "brl" ||
      (pi !== null && tarifaLida !== sessao.tarifaPlataformaCentavos)
    ) {
      console.error(
        `[pagamentos] valor divergente na sessão ${sessao.id} (tenant ${tenantId}): lido ${s.amount_total} ${s.currency}, gravado ${sessao.totalCentavos} brl.`
      );
      return devolver("valor_divergente", {}, "pagamento_divergente");
    }

    // 2. Tenant suspenso pela SeabraTech: não se confirma nem se envia e-mail em nome dele (guard R2-9).
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { status: true } });
    if (tenant?.status !== "ativo") {
      return devolver("estabelecimento_suspenso", { cancelarReserva: true, encerrar: true });
    }

    // 3. "No local" já confirmou a reserva: o cliente pagou mesmo assim — honra-se o pago.
    if (pagamento.status === "encerrado" && pagamento.motivoEncerramento === "no_local") {
      const reserva = await this.prisma.reserva.findFirst({
        where: { id: pagamento.reservaId, tenantId },
        select: { status: true }
      });
      if (reserva?.status === "confirmada") {
        const ok = await this.escritor.confirmarPagoSemReserva({
          tenantId,
          sessaoId: sessao.id,
          pagamentoId: pagamento.id,
          paymentIntentId: piId,
          agora
        });
        if (ok) return "pagamento_confirmado";
        return jaRelida ? "conflito" : this.nucleo(entrada, true);
      }
    }

    // 4. Sessão encerrada/substituída, ou pagamento já pago por OUTRA sessão, ou encerrado: nunca retido.
    if (sessao.status === "encerrada" || pagamento.status !== "em_andamento") {
      return devolver("sessao_encerrada");
    }

    const reserva = await this.prisma.reserva.findFirst({
      where: { id: pagamento.reservaId, tenantId },
      include: { itens: true }
    });
    if (!reserva) return "nada";

    // 5. O estabelecimento cancelou enquanto o cliente pagava.
    if (reserva.status === "cancelada") {
      return devolver("cancelada_pelo_estabelecimento", { encerrar: true });
    }
    if (reserva.status !== "hold") {
      return devolver("sessao_encerrada");
    }

    const dadosConfirmacao = {
      tenantId,
      sessaoId: sessao.id,
      pagamentoId: pagamento.id,
      reservaId: reserva.id,
      paymentIntentId: piId,
      consumidor: {
        nome: pagamento.consumidorNome,
        telefone: pagamento.consumidorTelefone,
        email: pagamento.consumidorEmail
      },
      agora
    };

    // 6. Dentro do prazo: confirma. 0034: a confirmação relê a ocupação sob a trava do profissional (um hold sobreposto
    // pode ter sido gravado enquanto o Stripe respondia). 0035: o `agora` já é o de depois do `retrieve`.
    if (reserva.expiraEm && reserva.expiraEm > agora) {
      const r = await this.confirmar({ ...dadosConfirmacao, tardio: false });
      if (r === "indisponivel") return devolver("horario_indisponivel", { cancelarReserva: true, encerrar: true });
      if (r === "disputa") return this.conflito(sessao);
      if (r === "confirmado") return this.aposConfirmar(tenantId, pagamento);
      return jaRelida ? this.conflito(sessao) : this.nucleo(entrada, true);
    }

    // 7. E3 — pago depois do prazo: o horário ainda está livre? O motor confere expediente e antecedência; a
    // sobreposição é decidida pela trava da ocupação, dentro do `confirmarPago` (0034 — antes, uma trava Redis por
    // instante, que não via um hold de outra duração). A exclusão entre execuções do MESMO pagamento é a trava
    // `pagamento:<id>` de quem chama o `nucleo`. Disputa ⇒ "conflito": o job tenta de novo, sem devolver (CR7).
    if (!(await this.horarioLivre(tenantId, reserva.itens))) {
      return devolver("horario_indisponivel", { cancelarReserva: true, encerrar: true });
    }
    const r = await this.confirmar({ ...dadosConfirmacao, tardio: true });
    if (r === "indisponivel") return devolver("horario_indisponivel", { cancelarReserva: true, encerrar: true });
    if (r === "disputa") return this.conflito(sessao);
    if (r === "confirmado") return this.aposConfirmar(tenantId, pagamento);
    return jaRelida ? this.conflito(sessao) : this.nucleo(entrada, true);
  }

  /** `confirmarPago` com os erros da ocupação traduzidos em desfecho (0034). */
  private async confirmar(
    dados: Parameters<EscritorPagamentoReserva["confirmarPago"]>[0]
  ): Promise<"confirmado" | "nao_gravou" | "indisponivel" | "disputa"> {
    try {
      return (await this.escritor.confirmarPago(dados)) ? "confirmado" : "nao_gravou";
    } catch (erro) {
      if (erro instanceof OcupacaoIndisponivel) return "indisponivel";
      if (erro instanceof OcupacaoEmDisputa) return "disputa";
      throw erro;
    }
  }

  /**
   * Revalida cada item no motor com a duração CONGELADA (como o reagendar). O motor aplica antecedência
   * mínima e recusa horário passado: um pagamento tardio dentro da antecedência é devolvido (spec E3).
   */
  private async horarioLivre(
    tenantId: string,
    itens: { profissionalId: string; servicoId: string; inicio: Date; duracaoMin: number }[]
  ): Promise<boolean> {
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    for (const item of itens) {
      const dia = hojeNoFuso(item.inicio, tz);
      const resp = await this.calcular.execute({
        tenantId,
        profissionalId: item.profissionalId,
        servicoId: item.servicoId,
        de: dia,
        ate: dia,
        duracaoMin: item.duracaoMin
      });
      const slots = resp.dias.find((d) => d.dia === dia)?.slots ?? [];
      if (!slots.some((s) => DateTime.fromISO(s.inicio).toMillis() === item.inicio.getTime())) {
        return false;
      }
    }
    return true;
  }

  private async aposConfirmar(
    tenantId: string,
    pagamento: PagamentoReserva
  ): Promise<DesfechoFinalizacao> {
    // 0023 (D12): com a sessão do consumidor, lembra nome e telefone. Fail-open.
    if (pagamento.consumidorId) {
      try {
        await this.prisma.consumidor.updateMany({
          where: { id: pagamento.consumidorId, tenantId },
          data: { nome: pagamento.consumidorNome, telefone: pagamento.consumidorTelefone }
        });
      } catch (e) {
        console.error(`[consumidor] falha ao lembrar os dados: ${(e as Error).message}`);
      }
    }
    try {
      // 0036 (CR1): com prazo — a fila espera o Redis voltar, e o webhook/no-local não pode pendurar por ela.
      await comPrazo(this.notificacoes.aoConfirmar(tenantId, pagamento.reservaId), PRAZO_ENFILEIRAR_POS_COMMIT_MS, () =>
        console.warn(
          `[notificacao] confirmação ainda enfileirando após o prazo (reserva ${pagamento.reservaId}, tenant ${tenantId}).`
        )
      );
    } catch (e) {
      console.error(`[notificacao] falha ao enfileirar confirmacao: ${(e as Error).message}`);
    }
    return "pagamento_confirmado";
  }

  /** Sessão sem dinheiro encerrada; se não sobrar outra viva, o pagamento encerra e o horário volta. */
  private async encerrarPorFalha(
    sessao: SessaoPagamento,
    pagamento: PagamentoReserva,
    motivo: "expirado" | "falhou",
    agora: Date
  ): Promise<void> {
    await this.escritor.encerrarSessao(sessao.tenantId, sessao.id, {
      pagamentoId: pagamento.id,
      reservaId: pagamento.reservaId,
      agora
    });
    const vivas = await this.prisma.sessaoPagamento.count({
      where: { tenantId: sessao.tenantId, pagamentoId: pagamento.id, status: { in: [...SESSOES_VIVAS] } }
    });
    if (vivas === 0) {
      await this.escritor.encerrarPagamento(sessao.tenantId, pagamento.id, motivo, true);
    }
  }

  /** Fora do webhook, o reembolso sai na hora (fail-open; o job retenta). No webhook, fica para o job. */
  private async reembolsarSeFora(entrada: Entrada, sessaoId: string): Promise<void> {
    if (entrada.origem === "webhook") return;
    try {
      await this.reembolsar.execute({ tenantId: entrada.tenantId, sessaoId, timeoutMs: entrada.timeoutMs });
    } catch (e) {
      console.warn(`[pagamentos] reembolso adiado para o job (sessão ${sessaoId}): ${mensagemStripe(e)}`);
    }
  }

  /**
   * 0035 (#168a): a devolução não casou. Relê a sessão: com destino (outra execução confirmou ou devolveu) ⇒ `"nada"`
   * — o webhook fecha o ledger como `ignorado`, sem reentrega; senão ⇒ `"conflito"` (o job tenta de novo).
   */
  private async devolucaoNaoCasou(sessao: SessaoPagamento): Promise<DesfechoFinalizacao> {
    const atual = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessao.id, tenantId: sessao.tenantId },
      select: { status: true }
    });
    if (atual && SESSAO_COM_DESTINO.includes(atual.status)) {
      console.warn(`[pagamentos] devolução sem efeito: a sessão ${sessao.id} já tinha destino (${atual.status}).`);
      return "nada";
    }
    return this.conflito(sessao);
  }

  private conflito(sessao: SessaoPagamento): DesfechoFinalizacao {
    console.warn(`[pagamentos] conflito ao finalizar a sessão ${sessao.id}; o job tenta de novo.`);
    return "conflito";
  }
}
