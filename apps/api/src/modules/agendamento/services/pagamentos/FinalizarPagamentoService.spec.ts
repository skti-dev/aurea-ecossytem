import "reflect-metadata";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const { stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  return {
    stripeMock: {
      checkout: { sessions: { retrieve: vi.fn(), expire: vi.fn() } }
    }
  };
});

vi.mock("../../../../shared/infra/stripe/StripeClient", async (orig) => ({
  ...(await orig<typeof import("../../../../shared/infra/stripe/StripeClient")>()),
  obterStripe: () => stripeMock
}));

import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import type { ObterConfigService } from "../config/ObterConfigService";
import type { CalcularSlotsService } from "../slots/CalcularSlotsService";
import type { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import type { ReembolsarSessaoService } from "./ReembolsarSessaoService";
import { FinalizarPagamentoService, type OrigemFinalizacao } from "./FinalizarPagamentoService";
import { OcupacaoEmDisputa, OcupacaoIndisponivel } from "../reservas/ocupacao";

/**
 * O Finalizar (agendamento/0029, plan T7; tasks A11): cada linha da tabela, NA ORDEM, pela sessão RELIDA.
 */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const MIN = 60_000;
const INICIO = new Date("2026-09-26T13:00:00Z"); // 10:00 em São Paulo
const TZ = "America/Sao_Paulo";

let sessao: Record<string, unknown>;
let pagamento: Record<string, unknown>;
let reserva: Record<string, unknown>;
let tenantStatus: string;
/** 0035: o relógio falso pode andar durante o `retrieve` (o padrão é parado em AGORA). */
let agoraAtual: Date;

const prisma = {
  sessaoPagamento: { findFirst: vi.fn(), count: vi.fn() },
  pagamentoReserva: { findFirst: vi.fn() },
  tenant: { findUnique: vi.fn() },
  reserva: { findFirst: vi.fn() },
  consumidor: { updateMany: vi.fn() }
};
const escritor = {
  marcarProcessando: vi.fn(),
  encerrarSessao: vi.fn(),
  encerrarPagamento: vi.fn(),
  confirmarPago: vi.fn(),
  confirmarPagoSemReserva: vi.fn(),
  devolverSessao: vi.fn()
};
const obterConfig = { execute: vi.fn() };
const calcular = { execute: vi.fn() };
const notificacoes = { aoConfirmar: vi.fn() };
const reembolsar = { execute: vi.fn() };
let holds: HoldStoreMemoria;
let servico: FinalizarPagamentoService;

function stripeSessao(extra: Record<string, unknown> = {}) {
  return {
    id: "cs_1",
    status: "complete",
    payment_status: "paid",
    amount_total: 10561,
    currency: "brl",
    created: Math.floor(AGORA.getTime() / 1000) - 60,
    payment_intent: { id: "pi_1", status: "succeeded", application_fee_amount: 100 },
    ...extra
  };
}

const entrada = (origem: OrigemFinalizacao = "situacao") => ({
  tenantId: T,
  sessaoId: "s1",
  origem,
  timeoutMs: 3000
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  sessao = {
    id: "s1",
    tenantId: T,
    pagamentoId: "p1",
    status: "aberta",
    meio: "cartao",
    checkoutSessionId: "cs_1",
    stripeContaId: "acct_snapshot",
    totalCentavos: 10561,
    tarifaPlataformaCentavos: 100,
    expiraEm: new Date(AGORA.getTime() + 20 * MIN)
  };
  pagamento = {
    id: "p1",
    tenantId: T,
    reservaId: "r1",
    status: "em_andamento",
    motivoEncerramento: null,
    consumidorNome: "Ana",
    consumidorTelefone: "11999990000",
    consumidorEmail: "ana@ex.com",
    consumidorId: null
  };
  reserva = {
    id: "r1",
    status: "hold",
    expiraEm: new Date(AGORA.getTime() + 10 * MIN),
    itens: [{ profissionalId: "prof1", servicoId: "sv1", inicio: INICIO, duracaoMin: 30 }]
  };
  tenantStatus = "ativo";
  agoraAtual = AGORA;

  prisma.sessaoPagamento.findFirst.mockImplementation(async () => ({ ...sessao }));
  prisma.sessaoPagamento.count.mockResolvedValue(0);
  prisma.pagamentoReserva.findFirst.mockImplementation(async () => ({ ...pagamento }));
  prisma.tenant.findUnique.mockImplementation(async () => ({ status: tenantStatus }));
  prisma.reserva.findFirst.mockImplementation(async () => ({ ...reserva }));
  prisma.consumidor.updateMany.mockResolvedValue({ count: 1 });

  escritor.marcarProcessando.mockResolvedValue(1);
  escritor.encerrarSessao.mockResolvedValue(true);
  escritor.encerrarPagamento.mockResolvedValue(1);
  escritor.confirmarPago.mockResolvedValue(true);
  escritor.confirmarPagoSemReserva.mockResolvedValue(true);
  escritor.devolverSessao.mockResolvedValue(true);

  obterConfig.execute.mockResolvedValue({ timezone: TZ });
  calcular.execute.mockResolvedValue({
    dias: [{ dia: "2026-09-26", slots: [{ inicio: "2026-09-26T10:00:00.000-03:00" }] }]
  });
  notificacoes.aoConfirmar.mockResolvedValue(undefined);
  reembolsar.execute.mockResolvedValue("reembolsada");

  stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao());
  stripeMock.checkout.sessions.expire.mockResolvedValue({});

  holds = new HoldStoreMemoria();
  servico = new FinalizarPagamentoService(
    prisma as unknown as PrismaClient,
    escritor as unknown as EscritorPagamentoReserva,
    holds,
    { agora: () => agoraAtual },
    obterConfig as unknown as ObterConfigService,
    calcular as unknown as CalcularSlotsService,
    notificacoes as unknown as AgendarNotificacaoService,
    reembolsar as unknown as ReembolsarSessaoService
  );
});

const devolvidoCom = () => escritor.devolverSessao.mock.calls[0]![0] as Record<string, unknown>;

describe("releitura no Stripe", () => {
  it("relê com expand payment_intent, o acct_ do SNAPSHOT, o timeout e sem retentativa", async () => {
    await servico.nucleo(entrada());
    expect(stripeMock.checkout.sessions.retrieve).toHaveBeenCalledWith(
      "cs_1",
      { expand: ["payment_intent"] },
      { stripeAccount: "acct_snapshot", timeout: 3000, maxNetworkRetries: 0 }
    );
  });

  it("todas as leituras do banco levam tenantId", async () => {
    await servico.execute(entrada());
    for (const fn of [prisma.sessaoPagamento.findFirst, prisma.pagamentoReserva.findFirst, prisma.reserva.findFirst]) {
      for (const [arg] of fn.mock.calls) expect((arg as { where: { tenantId: string } }).where.tenantId).toBe(T);
    }
  });

  it("id relido diferente ⇒ nada", async () => {
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao({ id: "cs_outro" }));
    expect(await servico.nucleo(entrada())).toBe("nada");
    expect(escritor.confirmarPago).not.toHaveBeenCalled();
  });

  it("account_invalid ⇒ conta_inacessivel (só log, sem escrita)", async () => {
    stripeMock.checkout.sessions.retrieve.mockRejectedValue(Object.assign(new Error("x"), { code: "account_invalid" }));
    expect(await servico.nucleo(entrada("job"))).toBe("conta_inacessivel");
    for (const fn of Object.values(escritor)) expect(fn).not.toHaveBeenCalled();
  });

  it("outro erro do Stripe propaga", async () => {
    stripeMock.checkout.sessions.retrieve.mockRejectedValue(new Error("timeout"));
    await expect(servico.nucleo(entrada())).rejects.toThrow("timeout");
  });

  it.each(["paga", "reembolso_pendente", "reembolsada", "reembolso_falhou"])(
    "sessão %s ⇒ nada, sem chamar o Stripe (idempotente)",
    async (status) => {
      sessao.status = status;
      expect(await servico.nucleo(entrada())).toBe("nada");
      expect(stripeMock.checkout.sessions.retrieve).not.toHaveBeenCalled();
    }
  );
});

describe("tabela do T7 para complete + paid, NA ORDEM", () => {
  it("1. pago e bate ⇒ confirmarPago (não tardio) + aoConfirmar UMA vez + paymentIntentId gravado", async () => {
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(escritor.confirmarPago).toHaveBeenCalledTimes(1);
    expect(escritor.confirmarPago).toHaveBeenCalledWith({
      tenantId: T,
      sessaoId: "s1",
      pagamentoId: "p1",
      reservaId: "r1",
      paymentIntentId: "pi_1",
      consumidor: { nome: "Ana", telefone: "11999990000", email: "ana@ex.com" },
      agora: AGORA,
      tardio: false
    });
    expect(notificacoes.aoConfirmar).toHaveBeenCalledTimes(1);
    expect(notificacoes.aoConfirmar).toHaveBeenCalledWith(T, "r1");
    expect(escritor.devolverSessao).not.toHaveBeenCalled();
    expect(prisma.consumidor.updateMany).not.toHaveBeenCalled();
  });

  it("1b. com a sessão do consumidor, lembra nome e telefone (tenantId no where)", async () => {
    pagamento.consumidorId = "c1";
    await servico.nucleo(entrada());
    expect(prisma.consumidor.updateMany).toHaveBeenCalledWith({
      where: { id: "c1", tenantId: T },
      data: { nome: "Ana", telefone: "11999990000" }
    });
  });

  it("1c. aoConfirmar falhando não desfaz (fail-open)", async () => {
    notificacoes.aoConfirmar.mockRejectedValue(new Error("fila"));
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
  });

  it("1d. 0036 (CR1): fila PENDURADA (Redis fora) ⇒ confirma no prazo do enfileiramento, sem esperar o Redis", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      notificacoes.aoConfirmar.mockReturnValue(new Promise<void>(() => undefined));
      const r = servico.nucleo(entrada());
      await vi.advanceTimersByTimeAsync(PRAZO_ENFILEIRAR_POS_COMMIT_MS);
      expect(await r).toBe("pagamento_confirmado");
      expect(aviso.mock.calls.flat().join(" ")).toContain("ainda enfileirando");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["valor", { amount_total: 10560 }],
    ["moeda", { currency: "usd" }],
    ["application_fee_amount", { payment_intent: { id: "pi_1", status: "succeeded", application_fee_amount: 99 } }],
    ["application_fee_amount ausente", { payment_intent: { id: "pi_1", status: "succeeded", application_fee_amount: null } }]
  ])("2. divergente (%s) ⇒ devolverSessao(valor_divergente), mesmo com tenant suspenso", async (_n, extra) => {
    tenantStatus = "suspenso";
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao(extra));
    expect(await servico.nucleo(entrada())).toBe("pagamento_divergente");
    expect(devolvidoCom()).toMatchObject({
      tenantId: T,
      sessaoId: "s1",
      motivo: "valor_divergente",
      paymentIntentId: "pi_1",
      cancelarReserva: undefined,
      encerrarPagamento: undefined
    });
    expect(escritor.confirmarPago).not.toHaveBeenCalled();
  });

  it("3. tenant suspenso ⇒ devolve estabelecimento_suspenso, cancela a reserva e encerra; sem aoConfirmar", async () => {
    tenantStatus = "suspenso";
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom()).toMatchObject({
      motivo: "estabelecimento_suspenso",
      cancelarReserva: { reservaId: "r1" },
      encerrarPagamento: { pagamentoId: "p1", motivo: "reserva_cancelada" }
    });
    expect(notificacoes.aoConfirmar).not.toHaveBeenCalled();
  });

  it("4. pagamento encerrado(no_local) + reserva confirmada ⇒ confirmarPagoSemReserva", async () => {
    pagamento.status = "encerrado";
    pagamento.motivoEncerramento = "no_local";
    sessao.status = "encerrada";
    reserva.status = "confirmada";
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(escritor.confirmarPagoSemReserva).toHaveBeenCalledWith({
      tenantId: T,
      sessaoId: "s1",
      pagamentoId: "p1",
      paymentIntentId: "pi_1",
      agora: AGORA
    });
    expect(escritor.devolverSessao).not.toHaveBeenCalled();
    expect(escritor.confirmarPago).not.toHaveBeenCalled();
  });

  it("4b. no_local mas reserva NÃO confirmada ⇒ cai em sessao_encerrada (nunca retido)", async () => {
    pagamento.status = "encerrado";
    pagamento.motivoEncerramento = "no_local";
    reserva.status = "cancelada";
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom().motivo).toBe("sessao_encerrada");
  });

  it("5. sessão encerrada (substituída) ⇒ devolve sessao_encerrada", async () => {
    sessao.status = "encerrada";
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom()).toMatchObject({ motivo: "sessao_encerrada", cancelarReserva: undefined, encerrarPagamento: undefined });
  });

  it("5b. pagamento já pago por OUTRA sessão ⇒ sessao_encerrada", async () => {
    pagamento.status = "pago";
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom().motivo).toBe("sessao_encerrada");
  });

  it("5c. pagamento encerrado (expirado) ⇒ sessao_encerrada", async () => {
    pagamento.status = "encerrado";
    pagamento.motivoEncerramento = "expirado";
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom().motivo).toBe("sessao_encerrada");
  });

  it("6. reserva cancelada ⇒ cancelada_pelo_estabelecimento (encerra o pagamento)", async () => {
    reserva.status = "cancelada";
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom()).toMatchObject({
      motivo: "cancelada_pelo_estabelecimento",
      encerrarPagamento: { pagamentoId: "p1", motivo: "reserva_cancelada" }
    });
  });

  it("7. hold vencido com horário livre ⇒ confirmarPago TARDIO; motor com a duração congelada; travas liberadas", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(escritor.confirmarPago).toHaveBeenCalledWith(expect.objectContaining({ tardio: true }));
    expect(calcular.execute).toHaveBeenCalledWith({
      tenantId: T,
      profissionalId: "prof1",
      servicoId: "sv1",
      de: "2026-09-26",
      ate: "2026-09-26",
      duracaoMin: 30
    });
    expect(await holds.dono(`hold:${T}:prof1:${INICIO.getTime()}`)).toBeNull();
    expect(notificacoes.aoConfirmar).toHaveBeenCalledTimes(1);
  });

  it("7b. [0034] a chave Redis do instante tomada por outro NÃO decide mais: a ocupação é do banco", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    const chave = `hold:${T}:prof1:${INICIO.getTime()}`;
    await holds.tentarSegurar(chave, "outro-cliente", 60_000);
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(escritor.confirmarPago).toHaveBeenCalledWith(expect.objectContaining({ tardio: true }));
    expect(await holds.dono(chave)).toBe("outro-cliente"); // não foi tocada
  });

  it.each([
    ["no prazo", () => {}],
    ["tardio (E3)", () => (reserva.expiraEm = new Date(AGORA.getTime() - MIN))]
  ])("7f. [0034] %s com sobreposição na releitura ⇒ horario_indisponivel e cancela a reserva", async (_r, preparar) => {
    preparar();
    escritor.confirmarPago.mockRejectedValue(new OcupacaoIndisponivel());
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom()).toMatchObject({
      motivo: "horario_indisponivel",
      cancelarReserva: { reservaId: "r1" },
      encerrarPagamento: { pagamentoId: "p1", motivo: "reserva_cancelada" }
    });
    expect(escritor.confirmarPago).toHaveBeenCalledTimes(1);
    expect(notificacoes.aoConfirmar).not.toHaveBeenCalled();
  });

  it.each([
    ["no prazo", () => {}],
    ["tardio (E3)", () => (reserva.expiraEm = new Date(AGORA.getTime() - MIN))]
  ])("7g. [0034] %s com a trava da ocupação em disputa ⇒ conflito, SEM devolver (o job tenta de novo)", async (_r, preparar) => {
    preparar();
    escritor.confirmarPago.mockRejectedValue(new OcupacaoEmDisputa());
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await servico.nucleo(entrada())).toBe("conflito");
    expect(escritor.devolverSessao).not.toHaveBeenCalled();
    expect(notificacoes.aoConfirmar).not.toHaveBeenCalled();
    aviso.mockRestore();
  });

  it("7h. [0034] erro desconhecido do confirmarPago propaga (o job retenta)", async () => {
    escritor.confirmarPago.mockRejectedValue(new Error("banco fora"));
    await expect(servico.nucleo(entrada())).rejects.toThrow("banco fora");
    expect(escritor.devolverSessao).not.toHaveBeenCalled();
  });

  it("7c. hold vencido com o MOTOR ocupado ⇒ horario_indisponivel, cancela a reserva e libera as travas", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    calcular.execute.mockResolvedValue({ dias: [{ dia: "2026-09-26", slots: [] }] });
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(devolvidoCom()).toMatchObject({ motivo: "horario_indisponivel", cancelarReserva: { reservaId: "r1" } });
    expect(escritor.confirmarPago).not.toHaveBeenCalled();
    expect(await holds.dono(`hold:${T}:prof1:${INICIO.getTime()}`)).toBeNull();
  });

  // 0033 (D2b): o corpo da trava do horário só decide; devolver (com o reembolso) e aposConfirmar rodam depois.
  it("7d. [0033] o devolver roda com as travas do horário JÁ soltas", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    calcular.execute.mockResolvedValue({ dias: [{ dia: "2026-09-26", slots: [] }] });
    const chave = `hold:${T}:prof1:${INICIO.getTime()}`;
    let donoNaHora: string | null = "não chamado";
    escritor.devolverSessao.mockImplementationOnce(async () => {
      donoNaHora = await holds.dono(chave);
      return true;
    });
    expect(await servico.nucleo(entrada())).toBe("pagamento_devolvido");
    expect(donoNaHora).toBeNull();
  });

  it("7e. [0033] o aviso de confirmação roda com as travas do horário JÁ soltas", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    const chave = `hold:${T}:prof1:${INICIO.getTime()}`;
    let donoNaHora: string | null = "não chamado";
    notificacoes.aoConfirmar.mockImplementationOnce(async () => {
      donoNaHora = await holds.dono(chave);
    });
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(donoNaHora).toBeNull();
  });
});

describe("count 0 ⇒ uma releitura e depois conflito (sem laço)", () => {
  it("confirmarPago false duas vezes ⇒ conflito, com exatamente 2 releituras", async () => {
    escritor.confirmarPago.mockResolvedValue(false);
    expect(await servico.nucleo(entrada())).toBe("conflito");
    expect(stripeMock.checkout.sessions.retrieve).toHaveBeenCalledTimes(2);
    expect(escritor.confirmarPago).toHaveBeenCalledTimes(2);
    expect(notificacoes.aoConfirmar).not.toHaveBeenCalled();
  });

  it("false e depois true ⇒ confirmado na releitura", async () => {
    escritor.confirmarPago.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(notificacoes.aoConfirmar).toHaveBeenCalledTimes(1);
  });

  it("tardio com count 0 duas vezes ⇒ conflito", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    escritor.confirmarPago.mockResolvedValue(false);
    expect(await servico.nucleo(entrada())).toBe("conflito");
    expect(stripeMock.checkout.sessions.retrieve).toHaveBeenCalledTimes(2);
  });

  it("[0033] tardio com false e depois true ⇒ confirmado na releitura (que não esbarra nas próprias travas)", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() - MIN);
    escritor.confirmarPago.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(escritor.confirmarPago).toHaveBeenCalledTimes(2);
    expect(escritor.devolverSessao).not.toHaveBeenCalled();
    expect(notificacoes.aoConfirmar).toHaveBeenCalledTimes(1);
  });

  it("confirmarPagoSemReserva false duas vezes ⇒ conflito", async () => {
    pagamento.status = "encerrado";
    pagamento.motivoEncerramento = "no_local";
    reserva.status = "confirmada";
    escritor.confirmarPagoSemReserva.mockResolvedValue(false);
    expect(await servico.nucleo(entrada())).toBe("conflito");
    expect(escritor.confirmarPagoSemReserva).toHaveBeenCalledTimes(2);
  });
});

describe("complete sem dinheiro (Pix) e encerramentos", () => {
  const pixSessao = (pi: Record<string, unknown>) =>
    stripeSessao({ payment_status: "unpaid", payment_intent: { id: "pi_1", ...pi } });

  it("complete + unpaid ⇒ marcarProcessando com pixExpiraEm do next_action e a URL stripe.com", async () => {
    const expira = Math.floor(AGORA.getTime() / 1000) + 540;
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(
      pixSessao({
        status: "requires_action",
        next_action: {
          pix_display_qr_code: { expires_at: expira, hosted_instructions_url: "https://payments.stripe.com/pix/x" }
        }
      })
    );
    expect(await servico.nucleo(entrada())).toBe("pagamento_pendente");
    expect(escritor.marcarProcessando).toHaveBeenCalledWith(T, "s1", {
      paymentIntentId: "pi_1",
      pixExpiraEm: new Date(expira * 1000),
      pixInstrucoesUrl: "https://payments.stripe.com/pix/x"
    });
  });

  it("sem next_action ⇒ fallback max(conclusão, agora) + 600 s; URL ausente ⇒ null", async () => {
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(pixSessao({ status: "requires_action" }));
    await servico.nucleo(entrada());
    expect(escritor.marcarProcessando).toHaveBeenCalledWith(T, "s1", {
      paymentIntentId: "pi_1",
      pixExpiraEm: new Date(AGORA.getTime() + 600_000),
      pixInstrucoesUrl: null
    });
  });

  it.each(["https://evil.example.com/pix", "http://payments.stripe.com/pix", "https://stripe.com.evil.io/x"])(
    "URL de instruções fora de *.stripe.com https (%s) ⇒ omitida",
    async (url) => {
      stripeMock.checkout.sessions.retrieve.mockResolvedValue(
        pixSessao({ status: "requires_action", next_action: { pix_display_qr_code: { hosted_instructions_url: url } } })
      );
      await servico.nucleo(entrada());
      expect(escritor.marcarProcessando).toHaveBeenCalledWith(T, "s1", expect.objectContaining({ pixInstrucoesUrl: null }));
    }
  );

  it("já processando ⇒ pendente sem regravar", async () => {
    sessao.status = "processando";
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(pixSessao({ status: "requires_action" }));
    expect(await servico.nucleo(entrada())).toBe("pagamento_pendente");
    expect(escritor.marcarProcessando).not.toHaveBeenCalled();
  });

  it.each(["canceled", "requires_payment_method"])(
    "PI %s ⇒ encerra a sessão liberando a reserva e o pagamento (falhou) se não sobrar viva",
    async (status) => {
      sessao.status = "processando";
      stripeMock.checkout.sessions.retrieve.mockResolvedValue(pixSessao({ status }));
      expect(await servico.nucleo(entrada())).toBe("pagamento_encerrado");
      expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1", { pagamentoId: "p1", reservaId: "r1", agora: AGORA });
      expect(prisma.sessaoPagamento.count).toHaveBeenCalledWith({
        where: { tenantId: T, pagamentoId: "p1", status: { in: ["criando", "aberta", "processando"] } }
      });
      expect(escritor.encerrarPagamento).toHaveBeenCalledWith(T, "p1", "falhou", true);
    }
  );

  it("expired ⇒ encerra (expirado)", async () => {
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao({ status: "expired", payment_status: "unpaid" }));
    expect(await servico.nucleo(entrada())).toBe("pagamento_encerrado");
    expect(escritor.encerrarPagamento).toHaveBeenCalledWith(T, "p1", "expirado", true);
  });

  it("expired com outra sessão viva ⇒ encerra a sessão mas NÃO o pagamento", async () => {
    prisma.sessaoPagamento.count.mockResolvedValue(1);
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao({ status: "expired", payment_status: "unpaid" }));
    await servico.nucleo(entrada());
    expect(escritor.encerrarSessao).toHaveBeenCalled();
    expect(escritor.encerrarPagamento).not.toHaveBeenCalled();
  });
});

describe("open", () => {
  const aberta = () => stripeSessao({ status: "open", payment_status: "unpaid", payment_intent: null });

  it("open dentro do prazo ⇒ nada, sem expire", async () => {
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(aberta());
    expect(await servico.nucleo(entrada("job"))).toBe("nada");
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
  });

  it("open vencida fora do job ⇒ nada, sem expire", async () => {
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(aberta());
    expect(await servico.nucleo(entrada("situacao"))).toBe("nada");
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
  });

  it("open + job vencida ⇒ expire (snapshot, 4 s) e relê UMA vez", async () => {
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    stripeMock.checkout.sessions.retrieve
      .mockResolvedValueOnce(aberta())
      .mockResolvedValueOnce(stripeSessao({ status: "expired", payment_status: "unpaid" }));
    expect(await servico.nucleo(entrada("job"))).toBe("pagamento_encerrado");
    expect(stripeMock.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_1",
      {},
      { stripeAccount: "acct_snapshot", timeout: 4000, maxNetworkRetries: 0 }
    );
    expect(stripeMock.checkout.sessions.retrieve).toHaveBeenCalledTimes(2);
  });

  it("open + job vencida, paga no último segundo ⇒ confirmada na releitura", async () => {
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    reserva.expiraEm = new Date(AGORA.getTime() + MIN);
    stripeMock.checkout.sessions.retrieve.mockResolvedValueOnce(aberta()).mockResolvedValueOnce(stripeSessao());
    expect(await servico.nucleo(entrada("job"))).toBe("pagamento_confirmado");
  });

  it("open + job vencida e ainda open na releitura ⇒ nada, sem 2º expire (sem laço)", async () => {
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(aberta());
    stripeMock.checkout.sessions.expire.mockRejectedValue(new Error("falhou"));
    expect(await servico.nucleo(entrada("job"))).toBe("nada");
    expect(stripeMock.checkout.sessions.expire).toHaveBeenCalledTimes(1);
    expect(stripeMock.checkout.sessions.retrieve).toHaveBeenCalledTimes(2);
  });
});

describe("criando (sem checkoutSessionId)", () => {
  beforeEach(() => {
    sessao.status = "criando";
    sessao.checkoutSessionId = null;
  });

  it("vencida no job ⇒ encerra (expirado), sem Stripe", async () => {
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    expect(await servico.nucleo(entrada("job"))).toBe("pagamento_encerrado");
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1", { pagamentoId: "p1", reservaId: "r1", agora: AGORA });
    expect(escritor.encerrarPagamento).toHaveBeenCalledWith(T, "p1", "expirado", true);
    expect(stripeMock.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("vencida fora do job ⇒ nada", async () => {
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    expect(await servico.nucleo(entrada("webhook"))).toBe("nada");
    expect(escritor.encerrarSessao).not.toHaveBeenCalled();
  });

  it("no prazo, no job ⇒ nada", async () => {
    expect(await servico.nucleo(entrada("job"))).toBe("nada");
    expect(escritor.encerrarSessao).not.toHaveBeenCalled();
  });
});

describe("execute × nucleo e o reembolso por origem", () => {
  it("execute com a trava do pagamento ocupada ⇒ ocupado, sem Stripe", async () => {
    await holds.tentarSegurar("pagamento:p1", "outro", 60_000);
    expect(await servico.execute(entrada("webhook"))).toBe("ocupado");
    expect(stripeMock.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("execute toma e LIBERA a trava", async () => {
    expect(await servico.execute(entrada())).toBe("pagamento_confirmado");
    expect(await holds.dono("pagamento:p1")).toBeNull();
    expect(await holds.tentarSegurar("pagamento:p1", "x", 1000)).toBe(true);
  });

  it("execute libera a trava mesmo quando o núcleo lança", async () => {
    stripeMock.checkout.sessions.retrieve.mockRejectedValue(new Error("timeout"));
    await expect(servico.execute(entrada())).rejects.toThrow("timeout");
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });

  it("execute sem sessão ⇒ nada", async () => {
    prisma.sessaoPagamento.findFirst.mockResolvedValue(null);
    expect(await servico.execute(entrada())).toBe("nada");
  });

  it("nucleo NÃO toma a trava (quem chama já a segura)", async () => {
    await holds.tentarSegurar("pagamento:p1", "chamador", 60_000);
    expect(await servico.nucleo(entrada("inline"))).toBe("pagamento_confirmado");
    expect(await holds.dono("pagamento:p1")).toBe("chamador");
  });

  it("webhook NÃO chama o reembolso", async () => {
    sessao.status = "encerrada";
    await servico.nucleo(entrada("webhook"));
    expect(escritor.devolverSessao).toHaveBeenCalled();
    expect(reembolsar.execute).not.toHaveBeenCalled();
  });

  it.each(["situacao", "job", "inline"] as const)("%s chama o reembolso com o mesmo timeout", async (origem) => {
    sessao.status = "encerrada";
    await servico.nucleo({ ...entrada(origem), timeoutMs: 8000 });
    expect(reembolsar.execute).toHaveBeenCalledWith({ tenantId: T, sessaoId: "s1", timeoutMs: 8000 });
  });

  it("reembolso falhando não derruba (fail-open; o job retenta)", async () => {
    sessao.status = "encerrada";
    reembolsar.execute.mockRejectedValue(new Error("stripe fora"));
    expect(await servico.nucleo(entrada("situacao"))).toBe("pagamento_devolvido");
  });

  it("duas finalizações concorrentes pela trava: só uma confirma", async () => {
    let confirmada = false;
    escritor.confirmarPago.mockImplementation(async () => {
      if (confirmada) return false;
      confirmada = true;
      return true;
    });
    const [a, b] = await Promise.all([servico.execute(entrada("webhook")), servico.execute(entrada("situacao"))]);
    expect([a, b].sort()).toEqual(["ocupado", "pagamento_confirmado"]);
    expect(escritor.devolverSessao).not.toHaveBeenCalled();
  });
});

describe("[0035] relógio lido DEPOIS da releitura no Stripe (#166)", () => {
  const DEPOIS = new Date(AGORA.getTime() + 8_000);
  const andarNoRetrieve = (sessaoStripe: Record<string, unknown> = stripeSessao()) =>
    stripeMock.checkout.sessions.retrieve.mockImplementation(async () => {
      agoraAtual = DEPOIS;
      return sessaoStripe;
    });

  it("reserva que vence durante o retrieve ⇒ E3: motor consultado e confirmarPago TARDIO com o agora de depois", async () => {
    reserva.expiraEm = new Date(AGORA.getTime() + 5_000);
    andarNoRetrieve();
    expect(await servico.nucleo(entrada("job"))).toBe("pagamento_confirmado");
    expect(calcular.execute).toHaveBeenCalledTimes(1);
    expect(escritor.confirmarPago).toHaveBeenCalledWith(expect.objectContaining({ tardio: true, agora: DEPOIS }));
  });

  it("no prazo mesmo depois do retrieve ⇒ passo 6 (não tardio), sem motor, com o agora de depois", async () => {
    andarNoRetrieve();
    expect(await servico.nucleo(entrada())).toBe("pagamento_confirmado");
    expect(calcular.execute).not.toHaveBeenCalled();
    expect(escritor.confirmarPago).toHaveBeenCalledWith(expect.objectContaining({ tardio: false, agora: DEPOIS }));
  });

  it("devolverSessao recebe o agora de depois", async () => {
    tenantStatus = "suspenso";
    andarNoRetrieve();
    await servico.nucleo(entrada());
    expect(devolvidoCom().agora).toBe(DEPOIS);
  });

  it("confirmarPagoSemReserva recebe o agora de depois", async () => {
    pagamento.status = "encerrado";
    pagamento.motivoEncerramento = "no_local";
    sessao.status = "encerrada";
    reserva.status = "confirmada";
    andarNoRetrieve();
    await servico.nucleo(entrada());
    expect(escritor.confirmarPagoSemReserva).toHaveBeenCalledWith(expect.objectContaining({ agora: DEPOIS }));
  });

  it("expired ⇒ encerrarSessao libera com o agora de depois", async () => {
    andarNoRetrieve(stripeSessao({ status: "expired", payment_status: "unpaid" }));
    expect(await servico.nucleo(entrada())).toBe("pagamento_encerrado");
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1", { pagamentoId: "p1", reservaId: "r1", agora: DEPOIS });
  });

  it("Pix sem next_action ⇒ pixExpiraEm de fallback a partir do agora de depois", async () => {
    andarNoRetrieve(
      stripeSessao({
        payment_status: "unpaid",
        created: Math.floor(AGORA.getTime() / 1000) - 60,
        payment_intent: { id: "pi_1", status: "requires_action", application_fee_amount: 100 }
      })
    );
    expect(await servico.nucleo(entrada())).toBe("pagamento_pendente");
    const dados = escritor.marcarProcessando.mock.calls[0]![2] as { pixExpiraEm: Date };
    expect(dados.pixExpiraEm.getTime()).toBe(DEPOIS.getTime() + 600_000);
  });

  it("criando no job decide com o relógio do início e SEM Stripe", async () => {
    sessao.checkoutSessionId = null;
    sessao.expiraEm = new Date(AGORA.getTime() - MIN);
    expect(await servico.nucleo(entrada("job"))).toBe("pagamento_encerrado");
    expect(stripeMock.checkout.sessions.retrieve).not.toHaveBeenCalled();
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1", { pagamentoId: "p1", reservaId: "r1", agora: AGORA });
  });
});

describe("[0035] devolver honra o boolean do devolverSessao (#168a)", () => {
  /** A 1ª leitura da sessão é a do topo do núcleo; a 2ª é a releitura depois da devolução que não casou. */
  const relidaComo = (status: string) =>
    prisma.sessaoPagamento.findFirst
      .mockImplementationOnce(async () => ({ ...sessao }))
      .mockImplementationOnce(async () => ({ status }));

  it.each(["paga", "reembolso_pendente", "reembolsada", "reembolso_falhou"])(
    "false + sessão relida %s ⇒ nada, sem reembolso e sem aviso de confirmação",
    async (status) => {
      sessao.status = "encerrada";
      escritor.devolverSessao.mockResolvedValue(false);
      relidaComo(status);
      expect(await servico.nucleo(entrada())).toBe("nada");
      expect(reembolsar.execute).not.toHaveBeenCalled();
      expect(notificacoes.aoConfirmar).not.toHaveBeenCalled();
    }
  );

  it("a releitura é por { id, tenantId }", async () => {
    sessao.status = "encerrada";
    escritor.devolverSessao.mockResolvedValue(false);
    relidaComo("paga");
    await servico.nucleo(entrada());
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenLastCalledWith({
      where: { id: "s1", tenantId: T },
      select: { status: true }
    });
  });

  it("false + sessão relida ainda aberta ⇒ conflito (o job tenta de novo), sem reembolso", async () => {
    sessao.status = "encerrada";
    escritor.devolverSessao.mockResolvedValue(false);
    relidaComo("aberta");
    expect(await servico.nucleo(entrada())).toBe("conflito");
    expect(reembolsar.execute).not.toHaveBeenCalled();
  });

  it("passo 1 (valor divergente) com false ⇒ nada, não pagamento_divergente", async () => {
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao({ amount_total: 1 }));
    escritor.devolverSessao.mockResolvedValue(false);
    relidaComo("paga");
    expect(await servico.nucleo(entrada())).toBe("nada");
    expect(reembolsar.execute).not.toHaveBeenCalled();
  });

  it("passo 1 (valor divergente) com true ⇒ pagamento_divergente e reembolso fora do webhook", async () => {
    stripeMock.checkout.sessions.retrieve.mockResolvedValue(stripeSessao({ amount_total: 1 }));
    expect(await servico.nucleo(entrada())).toBe("pagamento_divergente");
    expect(reembolsar.execute).toHaveBeenCalledTimes(1);
  });

  it("ramo com cancelarReserva/encerrar (tenant suspenso) com false ⇒ nada, sem aviso", async () => {
    tenantStatus = "suspenso";
    escritor.devolverSessao.mockResolvedValue(false);
    relidaComo("paga");
    expect(await servico.nucleo(entrada())).toBe("nada");
    expect(reembolsar.execute).not.toHaveBeenCalled();
    expect(notificacoes.aoConfirmar).not.toHaveBeenCalled();
  });

  it("false não recursa no núcleo: o Stripe é relido uma vez só", async () => {
    sessao.status = "encerrada";
    escritor.devolverSessao.mockResolvedValue(false);
    relidaComo("paga");
    await servico.nucleo(entrada());
    expect(stripeMock.checkout.sessions.retrieve).toHaveBeenCalledTimes(1);
  });
});
