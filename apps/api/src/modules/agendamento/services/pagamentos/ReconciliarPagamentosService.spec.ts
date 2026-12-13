import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import { TRAVA_DE_NEGOCIO } from "../../../../shared/infra/contadores/comTrava";
import type { RelerContaStripeService } from "../../../../core/recebimentos/services/RelerContaStripeService";
import type { DevolverTarifaPlataformaService } from "./DevolverTarifaPlataformaService";
import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import type { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import type { ReembolsarSessaoService } from "./ReembolsarSessaoService";
import { ReconciliarPagamentosService, linhaDeLogPagamentos } from "./ReconciliarPagamentosService";
import type { AtualizarContestacaoService } from "./AtualizarContestacaoService";
import { FilaNotificacoesMemoria } from "../notificacoes/FilaNotificacoesMemoria";

/** O job de pagamentos (agendamento/0029, plan T13; tasks A17 — a parte de serviço). */

const AGORA = new Date("2026-09-25T12:00:00Z");
const LIMITE = new Date(AGORA.getTime() - 2 * 60_000);
const ORDEM = [{ verificadoEm: { sort: "asc", nulls: "first" } }];
const SELECT = { id: true, tenantId: true };

let vencidas: { id: string; tenantId: string }[];
let pendentes: { id: string; tenantId: string }[];
let tarifas: { id: string; tenantId: string }[];
let orfaos: { id: string; tenantId: string }[];
let devolvidas: { id: string; tenantId: string }[];
let disputas: { id: string; tenantId: string }[];

const prisma = {
  sessaoPagamento: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  pagamentoReserva: { findMany: vi.fn() },
  contestacaoPagamento: { findMany: vi.fn(), findFirst: vi.fn() },
  contaRecebimento: { findUnique: vi.fn() }
};
const escritor = {
  carimbarSessao: vi.fn(),
  carimbarPagamento: vi.fn(),
  encerrarSessao: vi.fn(),
  encerrarPagamento: vi.fn(),
  carimbarContestacao: vi.fn(),
  marcarDevolucaoAvisada: vi.fn()
};
const contestacoes = { execute: vi.fn() };
let fila: FilaNotificacoesMemoria;
const finalizar = { execute: vi.fn() };
const reembolsar = { execute: vi.fn() };
const devolverTarifa = { execute: vi.fn() };
const relerConta = { execute: vi.fn() };
let holds: HoldStoreMemoria;
let servico: ReconciliarPagamentosService;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vencidas = [];
  pendentes = [];
  tarifas = [];
  orfaos = [];
  devolvidas = [];
  disputas = [];
  prisma.sessaoPagamento.findMany.mockImplementation(async (args: { where: Record<string, unknown> }) => {
    if (args.where.tarifaPlataformaPendente) return tarifas;
    if (args.where.status === "reembolso_pendente") return pendentes;
    if (args.where.status === "reembolsada") return devolvidas;
    return vencidas;
  });
  prisma.contestacaoPagamento.findMany.mockImplementation(async () => disputas);
  prisma.pagamentoReserva.findMany.mockImplementation(async () => orfaos);
  prisma.sessaoPagamento.count.mockResolvedValue(0);
  prisma.sessaoPagamento.findFirst.mockResolvedValue({ stripeContaId: "acct_snap", pagamentoId: "p1" });
  for (const fn of Object.values(escritor)) fn.mockResolvedValue(1);
  finalizar.execute.mockResolvedValue("pagamento_encerrado");
  reembolsar.execute.mockResolvedValue("reembolsada");
  devolverTarifa.execute.mockResolvedValue("devolvida");
  relerConta.execute.mockResolvedValue("sem_acesso_confirmado");
  contestacoes.execute.mockResolvedValue("registrada");
  escritor.marcarDevolucaoAvisada.mockResolvedValue(true);
  fila = new FilaNotificacoesMemoria();
  holds = new HoldStoreMemoria();
  servico = new ReconciliarPagamentosService(
    prisma as unknown as PrismaClient,
    escritor as unknown as EscritorPagamentoReserva,
    finalizar as unknown as FinalizarPagamentoService,
    reembolsar as unknown as ReembolsarSessaoService,
    devolverTarifa as unknown as DevolverTarifaPlataformaService,
    relerConta as unknown as RelerContaStripeService,
    holds,
    { agora: () => AGORA },
    contestacoes as unknown as AtualizarContestacaoService,
    fila
  );
});

const chamadaFindMany = (pred: (w: Record<string, unknown>) => boolean) =>
  prisma.sessaoPagamento.findMany.mock.calls.map((c) => c[0] as Record<string, unknown>).find((a) => pred(a.where as Record<string, unknown>));

describe("formato das varreduras (sistema: só { id, tenantId })", () => {
  beforeEach(async () => {
    await servico.execute();
  });

  it("sessões vencidas: criando|aberta pelo expiraEm, processando pelo pixExpiraEm, com folga de 2 min", () => {
    expect(chamadaFindMany((w) => Array.isArray(w.OR) && !w.status)).toEqual({
      where: {
        OR: [
          { status: { in: ["criando", "aberta"] }, expiraEm: { lt: LIMITE } },
          { status: "processando", pixExpiraEm: { lt: LIMITE } }
        ]
      },
      orderBy: ORDEM,
      take: 50,
      select: SELECT
    });
  });

  it("reembolsos pendentes com a tentativa vencida", () => {
    expect(chamadaFindMany((w) => w.status === "reembolso_pendente")).toEqual({
      where: { status: "reembolso_pendente", OR: [{ proximaTentativaEm: null }, { proximaTentativaEm: { lte: AGORA } }] },
      orderBy: ORDEM,
      take: 50,
      select: SELECT
    });
  });

  it("tarifas pendentes", () => {
    expect(chamadaFindMany((w) => w.tarifaPlataformaPendente === true)).toEqual({
      where: { tarifaPlataformaPendente: true },
      orderBy: ORDEM,
      take: 50,
      select: SELECT
    });
  });

  it("órfãos: em_andamento, sem sessão viva, reserva vencida ou fora de hold", () => {
    expect(prisma.pagamentoReserva.findMany).toHaveBeenCalledWith({
      where: {
        status: "em_andamento",
        sessoes: { none: { status: { in: ["criando", "aberta", "processando"] } } },
        reserva: { OR: [{ status: { not: "hold" } }, { expiraEm: { lt: LIMITE } }] }
      },
      orderBy: ORDEM,
      take: 50,
      select: SELECT
    });
  });

  it("Pix preso há mais de 24 h: só contagem", () => {
    expect(prisma.sessaoPagamento.count).toHaveBeenCalledWith({
      where: { status: "processando", pixExpiraEm: { lt: new Date(AGORA.getTime() - 24 * 60 * 60 * 1000) } }
    });
  });
});

describe("sessões vencidas", () => {
  it("carimba ANTES e finaliza pelo job (8 s), com o tenantId da linha", async () => {
    vencidas = [
      { id: "s1", tenantId: "t1" },
      { id: "s2", tenantId: "t2" }
    ];
    const r = await servico.execute();
    expect(escritor.carimbarSessao).toHaveBeenCalledWith("t1", "s1", AGORA);
    expect(finalizar.execute).toHaveBeenCalledWith({ tenantId: "t1", sessaoId: "s1", origem: "job", timeoutMs: 8000 });
    expect(finalizar.execute).toHaveBeenCalledWith({ tenantId: "t2", sessaoId: "s2", origem: "job", timeoutMs: 8000 });
    expect(escritor.carimbarSessao.mock.invocationCallOrder[0]!).toBeLessThan(finalizar.execute.mock.invocationCallOrder[0]!);
    expect(r.sessoesVencidas).toBe(2);
  });

  it("um erro numa linha não para a rodada", async () => {
    vencidas = [
      { id: "s1", tenantId: "t1" },
      { id: "s2", tenantId: "t1" }
    ];
    finalizar.execute.mockRejectedValueOnce(new Error("stripe fora")).mockResolvedValueOnce("nada");
    const r = await servico.execute();
    expect(finalizar.execute).toHaveBeenCalledTimes(2);
    expect(r.falhas).toBe(1);
    expect(r.sessoesVencidas).toBe(1);
  });

  it("conta_inacessivel ⇒ releitura da 0020 (snapshot) + encerra sessão e pagamento (conta_inacessivel)", async () => {
    vencidas = [{ id: "s1", tenantId: "t1" }];
    finalizar.execute.mockResolvedValue("conta_inacessivel");
    await servico.execute();
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { id: "s1", tenantId: "t1" },
      select: { stripeContaId: true, pagamentoId: true }
    });
    expect(relerConta.execute).toHaveBeenCalledWith({ tenantId: "t1", stripeContaId: "acct_snap", timeoutMs: 8000 });
    expect(escritor.encerrarSessao).toHaveBeenCalledWith("t1", "s1");
    expect(escritor.encerrarPagamento).toHaveBeenCalledWith("t1", "p1", "conta_inacessivel", true);
  });

  it("conta_inacessivel com a releitura falhando ainda encerra", async () => {
    vencidas = [{ id: "s1", tenantId: "t1" }];
    finalizar.execute.mockResolvedValue("conta_inacessivel");
    relerConta.execute.mockRejectedValue(new Error("rede"));
    const r = await servico.execute();
    expect(escritor.encerrarSessao).toHaveBeenCalled();
    expect(r.falhas).toBe(0);
  });

  it("`ocupado` (outro caminho segura a trava) ⇒ pula sem erro", async () => {
    vencidas = [{ id: "s1", tenantId: "t1" }];
    finalizar.execute.mockResolvedValue("ocupado");
    const r = await servico.execute();
    expect(r.falhas).toBe(0);
    expect(escritor.encerrarSessao).not.toHaveBeenCalled();
  });

  it("[0035] `ocupado` NÃO conta como sessão vencida; `conflito` e `nada` contam (o Finalizar rodou)", async () => {
    vencidas = [
      { id: "s1", tenantId: "t1" },
      { id: "s2", tenantId: "t1" },
      { id: "s3", tenantId: "t1" }
    ];
    finalizar.execute
      .mockResolvedValueOnce("ocupado")
      .mockResolvedValueOnce("conflito")
      .mockResolvedValueOnce("nada");
    const r = await servico.execute();
    expect(finalizar.execute).toHaveBeenCalledTimes(3);
    expect(r.sessoesVencidas).toBe(2);
  });
});

describe("reembolsos, tarifas e Pix preso", () => {
  it("reembolso pendente ⇒ carimba e reembolsa (8 s)", async () => {
    pendentes = [{ id: "s9", tenantId: "t1" }];
    const r = await servico.execute();
    expect(escritor.carimbarSessao).toHaveBeenCalledWith("t1", "s9", AGORA);
    expect(reembolsar.execute).toHaveBeenCalledWith({ tenantId: "t1", sessaoId: "s9", timeoutMs: 8000 });
    expect(r.reembolsos).toBe(1);
  });

  it("reembolso lançando conta falha e segue", async () => {
    pendentes = [
      { id: "s8", tenantId: "t1" },
      { id: "s9", tenantId: "t1" }
    ];
    reembolsar.execute.mockRejectedValueOnce(new Error("x"));
    const r = await servico.execute();
    expect(r).toMatchObject({ reembolsos: 1, falhas: 1 });
  });

  it("tarifa pendente ⇒ devolve o 1%; conta só as devolvidas", async () => {
    tarifas = [
      { id: "s5", tenantId: "t1" },
      { id: "s6", tenantId: "t2" }
    ];
    devolverTarifa.execute.mockResolvedValueOnce("devolvida").mockResolvedValueOnce("adiada");
    const r = await servico.execute();
    expect(devolverTarifa.execute).toHaveBeenCalledWith({ tenantId: "t1", sessaoId: "s5", timeoutMs: 8000 });
    expect(devolverTarifa.execute).toHaveBeenCalledWith({ tenantId: "t2", sessaoId: "s6", timeoutMs: 8000 });
    expect(r.tarifas).toBe(1);
  });

  it("Pix preso é só log (nenhuma escrita)", async () => {
    prisma.sessaoPagamento.count.mockResolvedValue(3);
    const r = await servico.execute();
    expect(r.pixPresos).toBe(3);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("3 Pix"));
    for (const fn of Object.values(escritor)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("pagamentos órfãos", () => {
  it("carimba e encerra (expirado) com a condição 'sem sessão viva' e a trava", async () => {
    orfaos = [{ id: "p1", tenantId: "t1" }];
    const spy = vi.spyOn(holds, "tentarSegurar");
    const r = await servico.execute();
    expect(escritor.carimbarPagamento).toHaveBeenCalledWith("t1", "p1", AGORA);
    expect(spy).toHaveBeenCalledWith("pagamento:p1", expect.any(String), TRAVA_DE_NEGOCIO.duracaoMs);
    expect(escritor.encerrarPagamento).toHaveBeenCalledWith("t1", "p1", "expirado", true);
    expect(r.orfaos).toBe(1);
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });

  it("trava ocupada ⇒ não encerra nesta rodada", async () => {
    orfaos = [{ id: "p1", tenantId: "t1" }];
    await holds.tentarSegurar("pagamento:p1", "iniciar", 60_000);
    const r = await servico.execute();
    expect(escritor.encerrarPagamento).not.toHaveBeenCalled();
    expect(r.orfaos).toBe(0);
  });

  it("count 0 (ganhou uma sessão viva no meio) ⇒ não conta", async () => {
    orfaos = [{ id: "p1", tenantId: "t1" }];
    escritor.encerrarPagamento.mockResolvedValue(0);
    expect((await servico.execute()).orfaos).toBe(0);
  });
});

describe("resumo e log", () => {
  it("rodada vazia", async () => {
    expect(await servico.execute()).toEqual({
      sessoesVencidas: 0,
      reembolsos: 0,
      orfaos: 0,
      tarifas: 0,
      pixPresos: 0,
      contestacoes: 0,
      avisosDevolucao: 0,
      falhas: 0
    });
  });

  it("uma linha, sem payload", () => {
    const linha = linhaDeLogPagamentos({
      sessoesVencidas: 1,
      reembolsos: 2,
      orfaos: 3,
      tarifas: 4,
      pixPresos: 0,
      contestacoes: 6,
      avisosDevolucao: 7,
      falhas: 5
    });
    expect(linha).not.toContain("\n");
    expect(linha).toBe(
      "[pagamentos] rodada: 1 sessões vencidas, 2 reembolsos, 4 tarifas devolvidas, 3 órfãos encerrados, " +
        "6 contestações relidas, 7 avisos de devolução, 5 falhas."
    );
  });
});

describe("0030 — e-mail de pagamento devolvido (#136)", () => {
  it("a varredura é de sistema ({ id, tenantId }), só com motivo nosso e sem declaração manual", async () => {
    await servico.execute();
    const chamada = prisma.sessaoPagamento.findMany.mock.calls.find(
      ([a]) => (a as { where: Record<string, unknown> }).where.status === "reembolsada"
    )![0] as { where: Record<string, unknown>; select: unknown };
    expect(chamada.select).toEqual(SELECT);
    expect(chamada.where).toEqual({
      status: "reembolsada",
      devolucaoAvisadaEm: null,
      reembolsoDeclaradoPor: null,
      motivoReembolso: { not: null }
    });
  });

  it("marca ANTES e enfileira com jobId determinístico SEM ':' (o BullMQ rejeitaria)", async () => {
    devolvidas = [{ id: "s1", tenantId: "t1" }];
    prisma.sessaoPagamento.findFirst.mockResolvedValue({ pagamento: { reservaId: "r1", tenantId: "t1" } });
    const r = await servico.execute();
    expect(r.avisosDevolucao).toBe(1);
    expect(escritor.marcarDevolucaoAvisada).toHaveBeenCalledWith("t1", "s1", AGORA);
    expect(fila.agendados.size).toBe(1);
    const ag = [...fila.agendados.values()][0]!;
    expect(ag.job).toEqual({ tenantId: "t1", reservaId: "r1", tipo: "reembolso", sessaoId: "s1" });
    expect(ag.delayMs).toBe(0);
    expect(ag.jobId).toBe("reembolso-s1");
    expect(ag.jobId).not.toContain(":");
  });

  it("marca já feita por outra rodada ⇒ não enfileira de novo (um e-mail por sessão)", async () => {
    devolvidas = [{ id: "s1", tenantId: "t1" }];
    prisma.sessaoPagamento.findFirst.mockResolvedValue({ pagamento: { reservaId: "r1", tenantId: "t1" } });
    escritor.marcarDevolucaoAvisada.mockResolvedValue(false);
    expect((await servico.execute()).avisosDevolucao).toBe(0);
    expect(fila.agendados.size).toBe(0);
  });

  it("pagamento de OUTRO tenant na relação ⇒ nada (defesa)", async () => {
    devolvidas = [{ id: "s1", tenantId: "t1" }];
    prisma.sessaoPagamento.findFirst.mockResolvedValue({ pagamento: { reservaId: "r1", tenantId: "t2" } });
    expect((await servico.execute()).avisosDevolucao).toBe(0);
    expect(escritor.marcarDevolucaoAvisada).not.toHaveBeenCalled();
  });
});

describe("0030 — releitura de contestações", () => {
  it("varre abertas/consulta vencidas ou sem releitura, só { id, tenantId }", async () => {
    await servico.execute();
    const a = prisma.contestacaoPagamento.findMany.mock.calls[0]![0] as {
      where: { situacao: unknown; OR: unknown[] };
      select: unknown;
    };
    expect(a.select).toEqual(SELECT);
    expect(a.where.situacao).toEqual({ in: ["consulta", "aberta"] });
    expect(a.where.OR).toHaveLength(3);
  });

  it("relê com a sessão do mesmo tenant e a conta ativa", async () => {
    disputas = [{ id: "c1", tenantId: "t1" }];
    prisma.contestacaoPagamento.findFirst.mockResolvedValue({ stripeDisputeId: "dp_1", sessaoId: "s1" });
    prisma.sessaoPagamento.findFirst.mockResolvedValue({ id: "s1", stripeContaId: "acct_1", paymentIntentId: "pi_1" });
    prisma.contaRecebimento.findUnique.mockResolvedValue({ tenantId: "t1", desconectadaEm: null });
    const r = await servico.execute();
    expect(escritor.carimbarContestacao).toHaveBeenCalledWith("t1", "c1", AGORA);
    expect(contestacoes.execute).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: "t1", disputaId: "dp_1", sessao: expect.objectContaining({ id: "s1" }) })
    );
    expect(r.contestacoes).toBe(1);
  });

  it("conta desconectada ou de outro tenant ⇒ não relê (sem account_invalid em laço)", async () => {
    disputas = [{ id: "c1", tenantId: "t1" }];
    prisma.contestacaoPagamento.findFirst.mockResolvedValue({ stripeDisputeId: "dp_1", sessaoId: "s1" });
    prisma.sessaoPagamento.findFirst.mockResolvedValue({ id: "s1", stripeContaId: "acct_1", paymentIntentId: "pi_1" });
    prisma.contaRecebimento.findUnique.mockResolvedValue({ tenantId: "t1", desconectadaEm: AGORA });
    await servico.execute();
    prisma.contaRecebimento.findUnique.mockResolvedValue({ tenantId: "t2", desconectadaEm: null });
    await servico.execute();
    expect(contestacoes.execute).not.toHaveBeenCalled();
  });
});
