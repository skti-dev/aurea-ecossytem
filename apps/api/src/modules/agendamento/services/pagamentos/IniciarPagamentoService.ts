import { createHash, timingSafeEqual } from "crypto";
import { inject, injectable } from "tsyringe";
import type { PagamentoReserva, Prisma, PrismaClient, ReservaServico, SessaoPagamento } from "@prisma/client";
import {
  TABELA_TARIFAS_PAGAMENTO_ONLINE,
  calcularTaxaPagamentoOnline,
  urlCheckoutValida,
  type DadosConsumidor,
  type MeioPagamento,
  type PagamentoIniciado
} from "@aurea/contracts";
import { env } from "../../../../env";
import { AppError } from "../../../../shared/errors/AppError";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import { comChaveDeIdempotencia } from "../../../../shared/infra/stripe/idempotencia";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { RedisIndisponivel } from "../../../../shared/infra/redis/conexaoRedis";
import { RelerContaStripeService } from "../../../../core/recebimentos/services/RelerContaStripeService";
import type { Relogio } from "../../motor/Relogio";
import { chavesDoHold, conferirDonoDoHold } from "../reservas/conferirDonoDoHold";
import {
  OcupacaoEmDisputa,
  OcupacaoIndisponivel,
  comTransacaoDeOcupacao,
  erroDisputaNoProprioHold,
  garantirOcupacaoLivre
} from "../reservas/ocupacao";
import { EscritorPagamentoReserva, SESSOES_VIVAS } from "./EscritorPagamentoReserva";
import { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import { OfertaPagamentoService } from "./OfertaPagamentoService";
import { comTravaDoPagamento } from "./travaPagamento";
import {
  DISJUNTOR_SESSOES_POR_TENANT,
  DURACAO_SESSAO_MS,
  FOLGA_NOVA_TENTATIVA_MS,
  FOLGA_REUSO_URL_MS,
  JANELA_DISJUNTOR_MS,
  JANELA_IP_MS,
  MARGEM_RESERVA_ALEM_DA_SESSAO_MS,
  MAX_SESSOES_POR_RESERVA,
  PIX_QR_SEGUNDOS,
  PRAZO_MAXIMO_PAGAMENTO_MS,
  TETO_HORARIOS_POR_IP,
  TIMEOUT_CREATE_MS,
  TIMEOUT_EXPIRE_MS
} from "./constantes";
import {
  erroContaInacessivel,
  erroDeDadosDoCliente,
  erroDeIdempotencia,
  erroDeRequisicaoInvalida,
  mensagemStripe
} from "../../../../shared/infra/stripe/errosStripe";

interface Entrada {
  tenantId: string;
  /** Do NOSSO banco (`req.tenant.slug`), nunca do cliente: monta as URLs de retorno. */
  tenantSlug: string;
  reservaId: string;
  segredoHold: string;
  meio: MeioPagamento;
  dados?: DadosConsumidor;
  /** Hash do IP agrupado (/64 no IPv6). */
  ipHash: string;
  /** Sessão do consumidor (0023): o e-mail provado vence o do corpo. */
  sessao?: { consumidorId: string; email: string };
}

/** Sha256 (hex) do segredo do hold. A situação e a prova de dono comparam contra ele. */
export function hashDoSegredo(segredo: string): string {
  return createHash("sha256").update(segredo).digest("hex");
}

/** Comparação em tempo constante de dois hashes hex. */
export function hashConfere(segredo: string, hash: string): boolean {
  const a = Buffer.from(hashDoSegredo(segredo), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

const indisponivel = () =>
  new AppError(
    "O pagamento online está indisponível agora. Tente de novo em instantes.",
    503,
    "PAGAMENTO_INDISPONIVEL"
  );

/**
 * `POST public/:slug/reservas/:reservaId/pagamento` (agendamento/0029, plan T5): abre uma sessão de
 * Checkout NA CONTA DO LOJISTA (cobrança direta, D1) e devolve só a URL.
 *
 * INVARIANTE 3: o cliente manda ids, o meio e os dados de contato — nenhum valor. A oferta é RECALCULADA
 * aqui; prazo absoluto (75 min) e teto de 3 sessões por reserva (E2); teto de horários por IP (/64) e
 * disjuntor por estabelecimento; uma chave de idempotência POR SESSÃO, com parâmetros fixos para ela.
 * INVARIANTE 1: reserva por `{ id, tenantId, status: hold }`; toda chamada ao Stripe com o `acct_` do
 * nosso banco, gravado na sessão.
 */
@injectable()
export class IniciarPagamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(OfertaPagamentoService) private readonly ofertas: OfertaPagamentoService,
    @inject(FinalizarPagamentoService) private readonly finalizar: FinalizarPagamentoService,
    @inject(RelerContaStripeService) private readonly relerConta: RelerContaStripeService
  ) {}

  /**
   * 0036 (#173): o Redis fora, em qualquer ponto (a prova de dono, a trava `pagamento:<id>`, os contadores), responde
   * `503 PAGAMENTO_INDISPONIVEL` — o código que o `agendar` trata como "tente de novo". Só a resposta muda: os desfazeres
   * de cada passo são os mesmos. Erro que não é de conexão sobe como veio (500).
   */
  async execute(entrada: Entrada): Promise<PagamentoIniciado> {
    try {
      return await this.executar(entrada);
    } catch (erro) {
      if (erro instanceof RedisIndisponivel) throw indisponivel();
      throw erro;
    }
  }

  private async executar(entrada: Entrada): Promise<PagamentoIniciado> {
    const { tenantId, reservaId } = entrada;

    // 1. A reserva, no prazo, e a prova de dono: as travas do Redis, ou o hash (Redis reiniciado).
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId, status: "hold" },
      include: { itens: true }
    });
    if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    const agora = this.relogio.agora();
    if (!reserva.expiraEm || reserva.expiraEm <= agora) throw holdExpirado();

    let pagamento = await this.prisma.pagamentoReserva.findFirst({ where: { reservaId, tenantId } });
    const donoPeloRedis = await conferirDonoDoHold(this.holds, tenantId, reserva.itens, entrada.segredoHold);
    const donoPeloHash = !!pagamento && hashConfere(entrada.segredoHold, pagamento.segredoHash);
    if (!donoPeloRedis && !donoPeloHash) throw holdExpirado();

    // 2. A oferta, RECALCULADA (estado do servidor).
    const { oferta, stripeContaId } = await this.ofertas.execute({ tenantId, itens: reserva.itens });
    if (!oferta || !stripeContaId) {
      throw new AppError(
        "O pagamento online não está disponível para esta reserva.",
        409,
        "PAGAMENTO_INDISPONIVEL"
      );
    }
    const opcao = oferta.opcoes.find((o) => o.meio === entrada.meio);
    if (!opcao) {
      throw new AppError("Este meio de pagamento não está disponível.", 409, "MEIO_INDISPONIVEL");
    }

    // 3. O pagamento da reserva: na primeira ida, com os dados.
    if (!pagamento) {
      if (!entrada.dados) {
        throw new AppError("Informe seus dados para pagar.", 400, "VALIDATION_ERROR");
      }
      pagamento = await this.abrir(entrada, reserva.itens, agora);
    } else if (entrada.dados && pagamento.status === "em_andamento") {
      await this.escritor.atualizarDados(tenantId, pagamento.id, this.dadosComSessao(entrada, entrada.dados));
      pagamento = (await this.prisma.pagamentoReserva.findFirst({ where: { id: pagamento.id, tenantId } }))!;
    }
    if (pagamento.status === "pago") throw jaPago();
    if (pagamento.status === "encerrado") throw encerrado();

    // 4. Trava por pagamento: iniciar × webhook × situação × job × painel.
    const pagamentoAtual = pagamento;
    const r = await comTravaDoPagamento(this.holds, pagamentoAtual.id, () =>
      this.dentroDaTrava(
        entrada,
        reserva.itens,
        pagamentoAtual,
        // 0030 (H2): o prazo de devolução da oferta vai junto, para o carimbo da sessão.
        { ...opcao, prazoReembolsoHoras: oferta.devolucao?.prazoHoras ?? null },
        stripeContaId,
        donoPeloRedis
      )
    );
    if (!r.ok) {
      throw new AppError(
        "Seu pagamento já está sendo preparado. Aguarde um instante.",
        409,
        "PAGAMENTO_EM_ANDAMENTO"
      );
    }
    return r.valor;
  }

  private async dentroDaTrava(
    entrada: Entrada,
    itens: ReservaServico[],
    pagamento: PagamentoReserva,
    opcao: { meio: MeioPagamento; taxaCentavos: number; totalCentavos: number; prazoReembolsoHoras: number | null },
    stripeContaId: string,
    donoPeloRedis: boolean
  ): Promise<PagamentoIniciado> {
    const { tenantId } = entrada;
    const agora = this.relogio.agora();

    // Relido DENTRO da trava: um webhook pode ter confirmado entre a leitura e a trava.
    const atual = await this.prisma.pagamentoReserva.findFirst({
      where: { id: pagamento.id, tenantId },
      select: { status: true, sessoesCriadas: true }
    });
    if (atual?.status === "pago") throw jaPago();
    if (atual && atual.status !== "em_andamento") throw encerrado();
    // 0035 (CR3): no teto de sessões, a anterior ainda pode ser REAPROVEITADA, mas não é expirada no Stripe só para o
    // `novaSessao` recusar depois — ela segue viva e pagável.
    const noTeto = (atual?.sessoesCriadas ?? 0) >= MAX_SESSOES_POR_RESERVA;

    // 5. Sessão viva anterior.
    const anterior = await this.prisma.sessaoPagamento.findFirst({
      where: { pagamentoId: pagamento.id, tenantId, status: { in: [...SESSOES_VIVAS] } },
      orderBy: { criadoEm: "desc" }
    });
    if (anterior) {
      const reuso = await this.tratarAnterior(entrada, anterior, agora, noTeto);
      if (reuso) return reuso;
    }

    // 6. Prazos (E2): a sessão, o QR do Pix e a margem cabem no prazo absoluto?
    const expiresAtSeg = Math.floor(agora.getTime() / 1000) + DURACAO_SESSAO_MS / 1000;
    const prazoReserva = new Date(expiresAtSeg * 1000 + MARGEM_RESERVA_ALEM_DA_SESSAO_MS);
    if (prazoReserva > pagamento.prazoMaximo) throw limite();

    // 6b. 0035 (#167): relido depois do `tratarAnterior`, que pode ter finalizado a anterior (paga, ou expirada ⇒
    // pagamento encerrado), e antes de gastar contador ou estender o prazo. O `novaSessao` continua a autoridade do teto
    // (transacional); aqui é exato porque só o Iniciar cria sessão, sempre sob a trava `pagamento:<id>`.
    const antes = await this.prisma.pagamentoReserva.findFirst({
      where: { id: pagamento.id, tenantId },
      select: { status: true, sessoesCriadas: true }
    });
    if (antes?.status === "pago") throw jaPago();
    if (!antes || antes.status !== "em_andamento") throw encerrado();
    if (antes.sessoesCriadas >= MAX_SESSOES_POR_RESERVA) throw limite();

    // 7 e 8. Disjuntor do estabelecimento e teto por IP (por horário). Devolvidos se nada chegar ao Stripe.
    // 0036: só o incremento CONHECIDO (o que devolveu um número) é devolvido, e só na mesma janela (D2/D5). O
    // `devolverTudo` nunca lança: roda depois de desfechos já decididos (429, 409, 422), que o Redis fora não troca.
    const chaveTenant = `pagamentotenant:${tenantId}`;
    const chaveIp = `pagamentoip:${tenantId}:${entrada.ipHash}`;
    const contados: { chave: string; n: number; janela: number }[] = [];
    // core/0025 (D12): todos de uma vez — cada comando tem prazo, e a fila do ioredis mantém a ordem.
    const devolverTudo = async () => {
      const r = await Promise.allSettled(contados.map((c) => this.holds.devolverNaJanela(c.chave, c.n, c.janela)));
      if (r.some((x) => x.status === "rejected")) {
        console.warn(`[pagamentos] contadores não devolvidos (reserva ${pagamento.reservaId}, tenant ${tenantId}).`);
      }
    };
    const disjuntor = await this.holds.incrementarNaJanela(chaveTenant, JANELA_DISJUNTOR_MS, 1);
    contados.push({ chave: chaveTenant, n: 1, janela: disjuntor.janela });
    if (disjuntor.n > DISJUNTOR_SESSOES_POR_TENANT) {
      await devolverTudo();
      console.warn(`[pagamentos] ⚠️ disjuntor do estabelecimento ${tenantId} estourado (sessões/h).`);
      throw muitos();
    }
    let porIp: { n: number; janela: number };
    try {
      porIp = await this.holds.incrementarNaJanela(chaveIp, JANELA_IP_MS, itens.length);
    } catch (erro) {
      // O do IP é desconhecido (o INCRBY pode ter sido aplicado): não volta. O do tenant é conhecido: volta.
      await devolverTudo();
      throw erro;
    }
    contados.push({ chave: chaveIp, n: itens.length, janela: porIp.janela });
    if (porIp.n > TETO_HORARIOS_POR_IP) {
      await devolverTudo();
      throw muitos();
    }

    // 9. Prolonga as travas e a reserva até o prazo da reserva. 0035 (#167): REDIS PRIMEIRO, banco depois. Uma recusa
    // ou queda do Redis acontece antes de o banco ser tocado — a agenda nunca fica estendida para um cliente que ouviu
    // "a reserva expirou". O desfazer mora só no Redis (`compensar`), que não decide ocupação (0034: o banco decide, sob
    // a trava do profissional); o pior que ele faz é soltar a prova de dono do Redis, e a prova pelo hash a cobre.
    const chaves = chavesDoHold(tenantId, itens);
    const ttl = prazoReserva.getTime() - agora.getTime();
    const redis = await this.prolongarTravas(entrada, chaves, ttl, donoPeloRedis);
    if (redis !== "ok") {
      await this.compensar(tenantId, pagamento.reservaId, chaves, entrada.segredoHold, devolverTudo);
      if (redis === "negou") throw holdExpirado();
      // 0036 (D3.4): só o Redis fora é indisponibilidade; outro erro (bug, `ReplyError`) sobe como veio, já compensado.
      if (redis.lancou instanceof RedisIndisponivel) throw indisponivel();
      throw redis.lancou;
    }

    // 9b. 0034: estender o prazo OCUPA a agenda por mais tempo — sob a trava da ocupação, relendo por intervalo (a
    // própria reserva fora), com o `agora` relido lá dentro: o de cima veio antes do `tratarAnterior`, que pode ir ao
    // Stripe. 0035 (CR2): um ponto só de compensação — falhou de qualquer jeito ⇒ as travas voltam ao prazo do banco.
    // 0037 (D2): o prazo que este pedido SUBSTITUI, relido sob a mesma trava — é para ele que o desfazer volta. Sem
    // `select` (CR1); reatribuído a cada execução do corpo, que pode repetir.
    let falha: Error | null = null;
    let prazoAntes: Date | null = null;
    try {
      const prolongou = await comTransacaoDeOcupacao(
        this.prisma,
        { tenantId, reservaId: pagamento.reservaId },
        async (tx) => {
          const agoraNaTrava = this.relogio.agora();
          await garantirOcupacaoLivre(tx, {
            tenantId,
            agora: agoraNaTrava,
            itens,
            ignorar: { reservaId: pagamento.reservaId }
          });
          const atual = await tx.reserva.findFirst({ where: { id: pagamento.reservaId, tenantId, status: "hold" } });
          prazoAntes = atual?.expiraEm ?? null;
          return tx.reserva.updateMany({
            where: { id: pagamento.reservaId, tenantId, status: "hold", expiraEm: { gt: agoraNaTrava } },
            data: { expiraEm: prazoReserva }
          });
        }
      );
      if (prolongou.count !== 1) falha = holdExpirado();
    } catch (erro) {
      falha =
        erro instanceof OcupacaoIndisponivel
          ? holdExpirado()
          : erro instanceof OcupacaoEmDisputa
            ? erroDisputaNoProprioHold()
            : (erro as Error);
    }
    if (falha) {
      await this.compensar(tenantId, pagamento.reservaId, chaves, entrada.segredoHold, devolverTudo);
      throw falha;
    }

    // 10 a 12. 0037 (D5): o desfecho volta decidido, com o "pode encurtar"; o desfazer do prazo roda num ponto só, FORA
    // de qualquer `try` (lição do CR2 da 0035), e nunca troca a resposta.
    const r = await this.criarEEntregar(entrada, itens, pagamento, opcao, stripeContaId, expiresAtSeg, devolverTudo);
    if (r.ok) return { url: r.url };
    if (r.encurtar) {
      await this.desfazerPrazo(tenantId, pagamento, chaves, entrada.segredoHold, prazoReserva, prazoAntes);
    }
    throw r.erro;
  }

  /**
   * Passos 10 a 12 (0037, D1): `encurtar` só quando nenhum Checkout desta tentativa pode estar vivo no Stripe — o
   * `create` nem foi chamado, foi recusado (4xx definitivo) ou o Checkout foi expirado. Na dúvida (rede, timeout,
   * idempotência, `expire` falhando), não. Erro que escapa daqui (o `registrarSessao` depois de um Checkout criado, ou um
   * desfazer de dentro do `falhaNoCreate`) sobe sem desfazer.
   */
  private async criarEEntregar(
    entrada: Entrada,
    itens: ReservaServico[],
    pagamento: PagamentoReserva,
    opcao: { meio: MeioPagamento; taxaCentavos: number; totalCentavos: number; prazoReembolsoHoras: number | null },
    stripeContaId: string,
    expiresAtSeg: number,
    devolverTudo: () => Promise<void>
  ): Promise<{ ok: true; url: string } | { ok: false; erro: Error; encurtar: boolean }> {
    const { tenantId } = entrada;

    // 10. A sessão, com o teto de 3 na mesma transação. Lançou ⇒ o `create` nem foi chamado (F2).
    let sessao: SessaoPagamento | null;
    try {
      sessao = await this.escritor.novaSessao({
        tenantId,
        pagamentoId: pagamento.id,
        stripeContaId,
        meio: opcao.meio,
        taxaCentavos: opcao.taxaCentavos,
        totalCentavos: opcao.totalCentavos,
        tarifaPlataformaCentavos: calcularTaxaPagamentoOnline(pagamento.valorServicosCentavos, opcao.meio)
          .tarifaPlataformaCentavos,
        tabelaTarifas: TABELA_TARIFAS_PAGAMENTO_ONLINE.versao,
        expiraEm: new Date(expiresAtSeg * 1000),
        prazoReembolsoHoras: opcao.prazoReembolsoHoras
      });
    } catch (erro) {
      return { ok: false, erro: erro as Error, encurtar: true };
    }
    if (!sessao) {
      await devolverTudo();
      return { ok: false, erro: limite(), encurtar: true };
    }

    // 11. O Checkout, na conta do lojista, com a chave da sessão.
    let criada: { id: string; url: string | null };
    try {
      criada = await this.criarCheckout(entrada, itens, pagamento, sessao, expiresAtSeg);
    } catch (erro) {
      return { ok: false, ...(await this.falhaNoCreate(entrada, pagamento, sessao, erro, devolverTudo)) };
    }

    // 12. A URL validada no servidor (domínio próprio de Checkout do lojista ⇒ recusa, fail-closed). O Checkout nasceu:
    // só encurta se o `expire` foi aceito.
    if (!criada.url || !urlCheckoutValida(criada.url)) {
      console.error(`[pagamentos] URL de Checkout fora de checkout.stripe.com (sessão ${sessao.id}).`);
      const expirou = await this.expirarNoStripe(sessao.stripeContaId, criada.id);
      await this.escritor.encerrarSessao(tenantId, sessao.id);
      return { ok: false, erro: indisponivel(), encurtar: expirou };
    }

    await this.escritor.registrarSessao(tenantId, sessao.id, criada.id, criada.url);
    return { ok: true, url: criada.url };
  }

  /**
   * 0037 (#172): o prazo do hold volta ao que era antes do 9b — com piso de um hold novo a partir de AGORA (relido depois
   * do Stripe, D6: o cliente ouviu "tente de novo") e nunca acima do que este pedido gravou. A escrita é condicional
   * (valor exato + nenhuma sessão viva, no Escritor); encurtou ⇒ as travas do Redis voltam a espelhar o banco
   * (`restaurar`). Melhor-esforço: nunca lança — o desfecho já decidido não muda (princípio da 0036).
   */
  private async desfazerPrazo(
    tenantId: string,
    pagamento: PagamentoReserva,
    chaves: string[],
    segredo: string,
    gravado: Date,
    antes: Date | null
  ): Promise<void> {
    const piso = this.relogio.agora().getTime() + FOLGA_NOVA_TENTATIVA_MS;
    const volta = Math.min(gravado.getTime(), Math.max(antes?.getTime() ?? 0, piso));
    if (volta >= gravado.getTime()) return; // só encurta (o Escritor confere de novo)
    let n = 0;
    try {
      n = await this.escritor.encurtarPrazoDoHold({
        tenantId,
        pagamentoId: pagamento.id,
        reservaId: pagamento.reservaId,
        gravado,
        para: new Date(volta)
      });
    } catch {
      console.warn(
        `[pagamentos] prazo do hold não devolvido depois da falha (reserva ${pagamento.reservaId}, tenant ${tenantId}).`
      );
      return;
    }
    if (n === 1) await this.restaurar(tenantId, pagamento.reservaId, chaves, segredo); // nunca lança (0035)
  }

  /** Trata a sessão viva anterior (T5.5). Devolve a URL reaproveitada, ou `null` para seguir criando. */
  private async tratarAnterior(
    entrada: Entrada,
    anterior: SessaoPagamento,
    agora: Date,
    noTeto: boolean
  ): Promise<PagamentoIniciado | null> {
    const { tenantId } = entrada;
    if (anterior.status === "criando") {
      // A chamada anterior não respondeu: ninguém recebeu a URL; se nasceu no Stripe, vence sozinha.
      await this.escritor.encerrarSessao(tenantId, anterior.id);
      return null;
    }
    if (anterior.status === "processando") {
      // ⚠️ O Stripe não deixa revogar um QR de Pix gerado (P25): só esperar ele vencer.
      const faltaMin = anterior.pixExpiraEm
        ? Math.max(1, Math.ceil((anterior.pixExpiraEm.getTime() - agora.getTime()) / 60000))
        : Math.ceil(PIX_QR_SEGUNDOS / 60);
      throw new AppError(
        `Há um Pix aguardando pagamento. Pague pelo app do seu banco ou aguarde ${faltaMin} min.`,
        409,
        "PAGAMENTO_EM_PROCESSAMENTO"
      );
    }
    // `aberta`: o mesmo meio, ainda valendo ⇒ a mesma URL (nenhum teto gasto).
    if (
      anterior.meio === entrada.meio &&
      anterior.checkoutUrl &&
      anterior.expiraEm.getTime() > agora.getTime() + FOLGA_REUSO_URL_MS
    ) {
      return { url: anterior.checkoutUrl };
    }
    // No teto (0035, CR3): nenhuma sessão nova caberia — não se mata um checkout que o cliente ainda pode pagar.
    if (noTeto) throw limite();
    // Outro meio (ou perto de vencer): encerra no Stripe ANTES. Falhou ⇒ nada novo é criado.
    const desfecho = await this.expirarOuFinalizar(entrada, anterior);
    if (desfecho === "pago") throw jaPago();
    if (desfecho === "pendente") {
      throw new AppError("Há um pagamento em processamento.", 409, "PAGAMENTO_EM_PROCESSAMENTO");
    }
    return null;
  }

  /** `expire` da sessão aberta; se ela já concluiu, o núcleo do Finalizar decide (a trava já é nossa). */
  private async expirarOuFinalizar(
    entrada: Entrada,
    sessao: SessaoPagamento
  ): Promise<"encerrada" | "pago" | "pendente"> {
    try {
      await obterStripe().checkout.sessions.expire(
        sessao.checkoutSessionId!,
        {},
        { stripeAccount: sessao.stripeContaId, timeout: TIMEOUT_EXPIRE_MS, maxNetworkRetries: 0 }
      );
      await this.escritor.encerrarSessao(entrada.tenantId, sessao.id);
      return "encerrada";
    } catch (erro) {
      if (!erroDeRequisicaoInvalida(erro)) {
        console.warn(`[pagamentos] expire da sessão ${sessao.id} falhou: ${mensagemStripe(erro)}`);
        throw indisponivel();
      }
    }
    // O Stripe recusou o expire (sessão já concluída ou já expirada): relê e decide.
    const d = await this.finalizar.nucleo({
      tenantId: entrada.tenantId,
      sessaoId: sessao.id,
      origem: "inline",
      timeoutMs: TIMEOUT_EXPIRE_MS
    });
    if (d === "pagamento_confirmado") return "pago";
    if (d === "pagamento_pendente") return "pendente";
    const atual = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessao.id, tenantId: entrada.tenantId },
      select: { status: true }
    });
    if (atual && (SESSOES_VIVAS as readonly string[]).includes(atual.status)) throw indisponivel();
    return "encerrada";
  }

  /**
   * 0035 (#167): prolonga as travas do Redis até o prazo da reserva. O `try` envolve SÓ as chamadas ao Redis — a
   * compensação roda uma vez, fora (senão um `devolver` que lançasse no meio rodaria de novo e daria crédito ao teto).
   * Prova pelo hash (Redis perdeu as travas): re-trava com NX; negado ⇒ outro pegou o horário.
   */
  private async prolongarTravas(
    entrada: Entrada,
    chaves: string[],
    ttl: number,
    donoPeloRedis: boolean
  ): Promise<"ok" | "negou" | { lancou: unknown }> {
    try {
      for (const chave of chaves) {
        const ok = donoPeloRedis
          ? await this.holds.prolongar(chave, entrada.segredoHold, ttl)
          : (await this.holds.prolongar(chave, entrada.segredoHold, ttl)) ||
            (await this.holds.tentarSegurar(chave, entrada.segredoHold, ttl));
        if (!ok) return "negou";
      }
      return "ok";
    } catch (erro) {
      console.warn(
        `[pagamentos] Redis falhou ao prolongar as travas (reserva ${entrada.reservaId}, tenant ${entrada.tenantId}).`
      );
      return { lancou: erro };
    }
  }

  /** O passo 9 não andou: as travas voltam ao prazo do banco e os contadores são devolvidos UMA vez. Nunca lança. */
  private async compensar(
    tenantId: string,
    reservaId: string,
    chaves: string[],
    segredo: string,
    devolverTudo: () => Promise<void>
  ): Promise<void> {
    await this.restaurar(tenantId, reservaId, chaves, segredo);
    await devolverTudo(); // nunca lança (0036)
  }

  /**
   * 0035 (#167): o Redis volta a ESPELHAR o banco — cada chave no prazo que a reserva tem agora, ou solta se o hold não
   * está mais no prazo (ou se a leitura falhou: a prova pelo hash cobre o dono). TODAS as chaves do hold: um
   * `prolongar`/NX pode ter sido aplicado antes de o timeout chegar aqui (CR1). Compare-por-segredo: nunca toca a chave
   * de outro cliente; e como relê o prazo do banco, não encurta o que outra execução estendeu e gravou. Nunca lança.
   * core/0025 (D12): todas as chaves de uma vez — parar na 1ª exceção deixaria a k+1.. com o prazo longo de um
   * `prolongar` aplicado tarde. Cada comando tem prazo, e a fila do ioredis mantém a ordem.
   */
  private async restaurar(tenantId: string, reservaId: string, chaves: string[], segredo: string): Promise<void> {
    let restante = 0;
    try {
      const reserva = await this.prisma.reserva.findFirst({
        where: { id: reservaId, tenantId, status: "hold" },
        select: { expiraEm: true }
      });
      restante = reserva?.expiraEm ? reserva.expiraEm.getTime() - this.relogio.agora().getTime() : 0;
    } catch {
      console.warn(`[pagamentos] prazo do hold não relido; travas soltas (reserva ${reservaId}, tenant ${tenantId}).`);
    }
    const r = await Promise.allSettled(
      chaves.map((chave) =>
        restante > 0 ? this.holds.prolongar(chave, segredo, restante) : this.holds.liberar(chave, segredo)
      )
    );
    if (r.some((x) => x.status === "rejected")) {
      console.warn(`[pagamentos] travas do hold não restauradas (reserva ${reservaId}, tenant ${tenantId}).`);
    }
  }

  private async abrir(
    entrada: Entrada,
    itens: ReservaServico[],
    agora: Date
  ): Promise<PagamentoReserva> {
    const dados = this.dadosComSessao(entrada, entrada.dados!);
    try {
      return await this.escritor.abrirPagamento({
        tenantId: entrada.tenantId,
        reservaId: entrada.reservaId,
        valorServicosCentavos: itens.reduce((s, i) => s + i.valorCentavos, 0),
        segredoHash: hashDoSegredo(entrada.segredoHold),
        consumidor: dados,
        consumidorId: entrada.sessao?.consumidorId ?? null,
        prazoMaximo: new Date(agora.getTime() + PRAZO_MAXIMO_PAGAMENTO_MS)
      });
    } catch (erro) {
      if ((erro as Prisma.PrismaClientKnownRequestError | null)?.code !== "P2002") throw erro;
      // Clique duplo: o outro criou; segue com o dele.
      const atual = await this.prisma.pagamentoReserva.findFirst({
        where: { reservaId: entrada.reservaId, tenantId: entrada.tenantId }
      });
      if (!atual) throw erro;
      return atual;
    }
  }

  /** 0023 (D8): com sessão, o e-mail provado vence o do corpo. */
  private dadosComSessao(entrada: Entrada, dados: DadosConsumidor) {
    return {
      nome: dados.nome,
      telefone: dados.telefone,
      email: entrada.sessao ? entrada.sessao.email : dados.email
    };
  }

  private async criarCheckout(
    entrada: Entrada,
    itens: ReservaServico[],
    pagamento: PagamentoReserva,
    sessao: SessaoPagamento,
    expiresAtSeg: number
  ): Promise<{ id: string; url: string | null }> {
    const nomes = await this.prisma.servico.findMany({
      where: { id: { in: [...new Set(itens.map((i) => i.servicoId))] }, tenantId: entrada.tenantId },
      select: { id: true, nome: true }
    });
    const porId = new Map(nomes.map((n) => [n.id, n.nome]));
    const descricao =
      [...itens]
        .sort((a, b) => a.ordem - b.ordem)
        .map((i) => porId.get(i.servicoId) ?? "Serviço")
        .join(", ")
        .slice(0, 250) || "Reserva";
    const retorno = `${env.APP_AGENDAR_URL.replace(/\/+$/, "")}/${encodeURIComponent(entrada.tenantSlug)}/pagamento/${pagamento.reservaId}`;
    const email = pagamento.consumidorEmail;

    const params: Parameters<ReturnType<typeof obterStripe>["checkout"]["sessions"]["create"]>[0] = {
      mode: "payment",
      locale: "pt-BR",
      expires_at: expiresAtSeg,
      adaptive_pricing: { enabled: false },
      payment_method_types: [sessao.meio === "pix" ? "pix" : "card"],
      payment_method_options:
        sessao.meio === "pix"
          ? { pix: { expires_after_seconds: PIX_QR_SEGUNDOS } }
          : { card: { installments: { enabled: false } } },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "brl",
            unit_amount: pagamento.valorServicosCentavos,
            product_data: { name: descricao }
          }
        },
        {
          quantity: 1,
          price_data: {
            currency: "brl",
            unit_amount: sessao.taxaCentavos,
            product_data: { name: "Taxa de pagamento online" }
          }
        }
      ],
      payment_intent_data: {
        application_fee_amount: sessao.tarifaPlataformaCentavos,
        receipt_email: email
      },
      customer_email: email,
      // Só para achar no dashboard. NUNCA lidos de volta (gate `pagamentoWriters.gate.spec.ts`).
      client_reference_id: pagamento.reservaId,
      metadata: { reservaId: pagamento.reservaId, tenantId: entrada.tenantId },
      success_url: `${retorno}?retorno=concluido`,
      cancel_url: `${retorno}?retorno=cancelado`
    };

    const stripe = obterStripe();
    const criada = await comChaveDeIdempotencia(
      `aurea-sessao:${sessao.id}`,
      (idempotencyKey) =>
        stripe.checkout.sessions.create(params, {
          stripeAccount: sessao.stripeContaId,
          idempotencyKey,
          timeout: TIMEOUT_CREATE_MS,
          maxNetworkRetries: 0
        }),
      `sessão de pagamento ${sessao.id}`
    );
    return { id: criada.id, url: criada.url };
  }

  /**
   * Erros do `create` (T5, "Erros do Stripe no create"). O pagamento NUNCA é encerrado aqui. 0037: devolve o erro e se o
   * prazo do hold pode voltar — só nas recusas definitivas (4xx), em que nenhum Checkout nasceu.
   */
  private async falhaNoCreate(
    entrada: Entrada,
    pagamento: PagamentoReserva,
    sessao: SessaoPagamento,
    erro: unknown,
    devolverTudo: () => Promise<void>
  ): Promise<{ erro: Error; encurtar: boolean }> {
    const { tenantId } = entrada;
    if (erroContaInacessivel(erro)) {
      await this.escritor.encerrarSessao(tenantId, sessao.id);
      await devolverTudo();
      try {
        await this.relerConta.execute({ tenantId, stripeContaId: sessao.stripeContaId, timeoutMs: 3000 });
      } catch (e) {
        console.warn(`[pagamentos] releitura da conta após account_invalid falhou: ${mensagemStripe(e)}`);
      }
      return { erro: indisponivel(), encurtar: true };
    }
    if (erroDeIdempotencia(erro)) {
      // Outra requisição com a mesma chave pode estar criando: o Checkout pode nascer.
      return {
        erro: new AppError("Seu pagamento já está sendo preparado. Aguarde um instante.", 409, "PAGAMENTO_EM_ANDAMENTO"),
        encurtar: false
      };
    }
    if (erroDeDadosDoCliente(erro)) {
      await this.escritor.encerrarSessao(tenantId, sessao.id);
      await devolverTudo();
      return {
        erro: new AppError(
          "O pagamento não aceitou o e-mail informado. Confira e tente de novo.",
          422,
          "DADOS_RECUSADOS_PELO_PAGAMENTO"
        ),
        encurtar: true
      };
    }
    if (erroDeRequisicaoInvalida(erro)) {
      // Configuração nossa ou do lojista (Pix desativado, tarifa, versão): não é culpa do cliente.
      console.error(
        `[pagamentos] Stripe recusou a sessão ${sessao.id} (tenant ${tenantId}, pagamento ${pagamento.id}): ${mensagemStripe(erro)}`
      );
      await this.escritor.encerrarSessao(tenantId, sessao.id);
      await devolverTudo();
      return { erro: indisponivel(), encurtar: true };
    }
    // Rede/timeout: a sessão pode ter nascido no Stripe sem URL entregue; fica `criando` e a próxima
    // tentativa (ou o job) a encerra. Os tetos NÃO são devolvidos nem o prazo encurtado: algo pode ter sido criado.
    console.warn(
      `[pagamentos] falha ao criar a sessão ${sessao.id} (tenant ${tenantId}): ${mensagemStripe(erro)}`
    );
    return { erro: indisponivel(), encurtar: false };
  }

  /** `expire` de um Checkout recém-criado. `true` = o Stripe aceitou (0037: só então o prazo do hold pode voltar). */
  private async expirarNoStripe(stripeContaId: string, checkoutSessionId: string): Promise<boolean> {
    try {
      await obterStripe().checkout.sessions.expire(
        checkoutSessionId,
        {},
        { stripeAccount: stripeContaId, timeout: TIMEOUT_EXPIRE_MS, maxNetworkRetries: 0 }
      );
      return true;
    } catch (erro) {
      console.warn(`[pagamentos] expire de ${checkoutSessionId} falhou: ${mensagemStripe(erro)}`);
      return false;
    }
  }
}

function holdExpirado(): AppError {
  return new AppError("A reserva expirou. Escolha o horário novamente.", 409, "HOLD_EXPIRADO");
}

function jaPago(): AppError {
  return new AppError("Esta reserva já foi paga.", 409, "PAGAMENTO_JA_CONFIRMADO");
}

function encerrado(): AppError {
  return new AppError("Este pagamento foi encerrado. Recomece a reserva.", 409, "PAGAMENTO_ENCERRADO");
}

function limite(): AppError {
  return new AppError(
    "O tempo para pagar esta reserva acabou. Recomece a reserva.",
    409,
    "LIMITE_DE_TENTATIVAS"
  );
}

function muitos(): AppError {
  return new AppError(
    "Muitas tentativas de pagamento. Aguarde alguns minutos.",
    429,
    "MUITOS_PAGAMENTOS"
  );
}
