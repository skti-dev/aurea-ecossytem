import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { ChaveCliente } from "@aurea/contracts";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { AppError } from "../../shared/errors/AppError";
import {
  EliminarClienteService,
  TRANSACAO_ELIMINACAO,
  semObservacoes
} from "./services/eliminacao/EliminarClienteService";
import { EscritorPagamentoReserva } from "./services/pagamentos/EscritorPagamentoReserva";
import { chaveDaTravaDoCliente } from "./services/clientes/travaCliente";
import { apagarAnotacoesDoCliente } from "./services/anotacoes/apagarAnotacoesDoCliente";
import { nomeOuNulo } from "./services/pagamentos/nomeOuNulo";

/**
 * Eliminação dos dados do cliente (agendamento/0046) — o serviço, com o Prisma mockado e a transação rodando no próprio
 * mock. O que trava: o 404 fora do tenant; cada pendência bloqueia sozinha sem escrever nada; a forma EXATA de cada
 * `where` (todos com o `tenantId`); o ramo de e-mail (cadastro e pagamentos de hold) e o de telefone (nada de
 * cadastro); as observações tiradas do JSON cru; o registro sem dado da pessoa; as guardas de `tenantId` vazio (G1).
 */

const AGORA = new Date("2026-11-11T15:00:00Z");
const PASSADO = new Date("2026-11-01T15:00:00Z");
const FUTURO = new Date("2026-11-20T15:00:00Z");
const EMAIL: ChaveCliente = { tipo: "email", email: "ana@exemplo.com" };
const TELEFONE: ChaveCliente = { tipo: "telefone", telefone: "+5521999990000" };

function novoPrisma() {
  const p = {
    reserva: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    reservaServico: { findMany: vi.fn(), updateMany: vi.fn() },
    pagamentoReserva: { findMany: vi.fn(), updateMany: vi.fn() },
    sessaoPagamento: { count: vi.fn() },
    contestacaoPagamento: { count: vi.fn() },
    // 0048: sem vínculo (nenhum cliente juntado) — funções simples, imunes ao reset dos mocks.
    vinculoCliente: { findFirst: async () => null, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    anotacaoCliente: { deleteMany: vi.fn() },
    codigoAcessoConsumidor: { deleteMany: vi.fn() },
    sessaoConsumidor: { deleteMany: vi.fn() },
    consumidor: { deleteMany: vi.fn() },
    eliminacaoCliente: { create: vi.fn() },
    $transaction: vi.fn()
  };
  p.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(p));
  // Padrão: um cliente com uma reserva passada, sem pagamento nem observação.
  p.reserva.findFirst.mockResolvedValue({ id: "r1" });
  p.reserva.findMany.mockResolvedValue([{ id: "r1", status: "confirmada", itens: [{ fim: PASSADO }] }]);
  p.reserva.updateMany.mockResolvedValue({ count: 1 });
  p.reservaServico.findMany.mockResolvedValue([{ id: "i1", escolhas: [] }]);
  p.pagamentoReserva.findMany.mockResolvedValue([]);
  p.pagamentoReserva.updateMany.mockResolvedValue({ count: 0 });
  p.sessaoPagamento.count.mockResolvedValue(0);
  p.contestacaoPagamento.count.mockResolvedValue(0);
  p.anotacaoCliente.deleteMany.mockResolvedValue({ count: 2 });
  p.codigoAcessoConsumidor.deleteMany.mockResolvedValue({ count: 0 });
  p.sessaoConsumidor.deleteMany.mockResolvedValue({ count: 1 });
  p.consumidor.deleteMany.mockResolvedValue({ count: 1 });
  p.eliminacaoCliente.create.mockResolvedValue({});
  return p;
}

let prisma: ReturnType<typeof novoPrisma>;
let holds: HoldStoreMemoria;
let servico: EliminarClienteService;

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  prisma = novoPrisma();
  holds = new HoldStoreMemoria();
  const escritor = new EscritorPagamentoReserva(prisma as unknown as PrismaClient);
  servico = new EliminarClienteService(
    prisma as unknown as PrismaClient,
    { agora: () => AGORA } as never,
    holds,
    escritor
  );
});

const escritas = (p: ReturnType<typeof novoPrisma>) => [
  p.reserva.updateMany,
  p.reservaServico.updateMany,
  p.pagamentoReserva.updateMany,
  p.anotacaoCliente.deleteMany,
  p.codigoAcessoConsumidor.deleteMany,
  p.sessaoConsumidor.deleteMany,
  p.consumidor.deleteMany,
  p.eliminacaoCliente.create
];
const nadaEscrito = () => {
  for (const fn of escritas(prisma)) expect(fn).not.toHaveBeenCalled();
};

describe("EliminarClienteService (0046) — guardas (G1/G2 do guard)", () => {
  it.each([[""], [undefined], [null]])("tenantId %j ⇒ lança antes de qualquer chamada", async (tenantId) => {
    await expect(servico.execute({ tenantId: tenantId as never, autorId: "u1", chave: EMAIL })).rejects.toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.reserva.findFirst).not.toHaveBeenCalled();
  });

  it.each([[""], [undefined]])("autorId %j ⇒ lança antes de qualquer chamada", async (autorId) => {
    await expect(servico.execute({ tenantId: "t1", autorId: autorId as never, chave: EMAIL })).rejects.toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ tipo: "email", email: "" }],
    [{ tipo: "telefone", telefone: "" }],
    [{ tipo: "email" }],
    [undefined]
  ])("chave vazia %j ⇒ lança antes de qualquer chamada", async (chave) => {
    await expect(servico.execute({ tenantId: "t1", autorId: "u1", chave: chave as never })).rejects.toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("EliminarClienteService (0046) — existência", () => {
  it("404 CLIENTE_NAO_ENCONTRADO sem reserva NESTE tenant (o predicado do detalhe da 0042), nada escrito", async () => {
    prisma.reserva.findFirst.mockResolvedValue(null);
    const erro = await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL }).catch((e) => e);
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.statusCode).toBe(404);
    expect(erro.code).toBe("CLIENTE_NAO_ENCONTRADO");
    expect(prisma.reserva.findFirst.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      status: { in: ["confirmada", "cancelada"] },
      consumidorNome: { not: null },
      consumidorTelefone: { not: null },
      itens: { some: { tenantId: "t1" } },
      // 0048: a chave entra como o grupo (sem vínculo, só ela) — `AND: [{ OR: [...] }]` (G4 do guard).
      AND: [{ OR: [{ consumidorEmail: "ana@exemplo.com" }] }]
    });
    nadaEscrito();
  });

  it("a transação usa o prazo maior (M3) e a trava do cliente fica livre depois", async () => {
    await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL });
    expect(prisma.$transaction.mock.calls[0]![1]).toEqual(TRANSACAO_ELIMINACAO);
    expect(await holds.dono(chaveDaTravaDoCliente("t1", EMAIL))).toBeNull();
  });

  it("com a trava do cliente tomada (uma nota sendo criada) ⇒ 409 CLIENTE_EM_ALTERACAO, nada lido", async () => {
    await holds.tentarSegurar(chaveDaTravaDoCliente("t1", EMAIL), "outro", 60_000);
    const erro = await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL }).catch((e) => e);
    expect(erro.code).toBe("CLIENTE_EM_ALTERACAO");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("EliminarClienteService (0046) — pendências bloqueiam (P2), sem escrever nada", () => {
  it("reserva confirmada com item que não terminou ⇒ reserva_futura", async () => {
    prisma.reserva.findMany.mockResolvedValue([
      { id: "r1", status: "confirmada", itens: [{ fim: PASSADO }, { fim: FUTURO }] }
    ]);
    expect(await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL })).toEqual({
      resultado: "bloqueado",
      motivos: ["reserva_futura"]
    });
    nadaEscrito();
  });

  it("cancelada futura e confirmada passada NÃO bloqueiam (C5)", async () => {
    prisma.reserva.findMany.mockResolvedValue([
      { id: "r1", status: "cancelada", itens: [{ fim: FUTURO }] },
      { id: "r2", status: "confirmada", itens: [{ fim: PASSADO }] }
    ]);
    expect(await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL })).toEqual({ resultado: "eliminado" });
  });

  it("pagamento em_andamento ⇒ pagamento_em_andamento", async () => {
    prisma.pagamentoReserva.findMany.mockResolvedValue([{ id: "p1", status: "em_andamento", reservaId: "r9" }]);
    expect(await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL })).toEqual({
      resultado: "bloqueado",
      motivos: ["pagamento_em_andamento"]
    });
    nadaEscrito();
  });

  it("sessão aberta ⇒ pagamento_em_andamento; devolução e contestação contadas com o tenant (também na relação)", async () => {
    prisma.pagamentoReserva.findMany.mockResolvedValue([{ id: "p1", status: "pago", reservaId: "r1" }]);
    prisma.sessaoPagamento.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    prisma.contestacaoPagamento.count.mockResolvedValue(1);
    expect(await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL })).toEqual({
      resultado: "bloqueado",
      motivos: ["pagamento_em_andamento", "devolucao_pendente", "contestacao_aberta"]
    });
    expect(prisma.sessaoPagamento.count.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      pagamentoId: { in: ["p1"] },
      status: { in: ["criando", "aberta", "processando"] }
    });
    // A1 da crítica: a falha por contestação PERDIDA é final e não bloqueia (o mesmo `where` das Pendências).
    expect(prisma.sessaoPagamento.count.mock.calls[1]![0].where).toEqual({
      tenantId: "t1",
      pagamentoId: { in: ["p1"] },
      OR: [
        { status: "reembolso_pendente" },
        { status: "reembolso_falhou", NOT: { reembolsoFalha: "contestacao_perdida" } }
      ]
    });
    expect(prisma.contestacaoPagamento.count.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      situacao: { in: ["consulta", "aberta"] },
      sessao: { tenantId: "t1", pagamentoId: { in: ["p1"] } }
    });
    nadaEscrito();
  });

  it("todas as pendências juntas ⇒ todos os motivos, em ordem fixa", async () => {
    prisma.reserva.findMany.mockResolvedValue([{ id: "r1", status: "confirmada", itens: [{ fim: FUTURO }] }]);
    prisma.pagamentoReserva.findMany.mockResolvedValue([{ id: "p1", status: "em_andamento", reservaId: "r1" }]);
    prisma.sessaoPagamento.count.mockResolvedValue(1);
    prisma.contestacaoPagamento.count.mockResolvedValue(1);
    const out = await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL });
    expect(out).toEqual({
      resultado: "bloqueado",
      motivos: ["reserva_futura", "pagamento_em_andamento", "devolucao_pendente", "contestacao_aberta"]
    });
    nadaEscrito();
  });

  it("sem pagamento, nenhuma contagem de sessão ou contestação", async () => {
    await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL });
    expect(prisma.sessaoPagamento.count).not.toHaveBeenCalled();
    expect(prisma.contestacaoPagamento.count).not.toHaveBeenCalled();
  });
});

describe("EliminarClienteService (0046) — a eliminação (chave de e-mail)", () => {
  beforeEach(() => {
    prisma.reserva.findMany.mockResolvedValue([
      { id: "r1", status: "confirmada", itens: [{ fim: PASSADO }] },
      { id: "r2", status: "cancelada", itens: [{ fim: FUTURO }] }
    ]);
    prisma.reserva.updateMany.mockResolvedValue({ count: 2 });
    prisma.pagamentoReserva.findMany.mockResolvedValue([
      { id: "p1", status: "pago", reservaId: "r1" },
      // Hold nunca confirmado, achado pelo e-mail do pagamento (B3: os itens dele também perdem a observação).
      { id: "p2", status: "encerrado", reservaId: "h1" }
    ]);
    prisma.pagamentoReserva.updateMany.mockResolvedValue({ count: 2 });
    prisma.reservaServico.findMany.mockResolvedValue([
      { id: "i1", escolhas: [{ tipo: "Cor", opcoes: [{ nome: "Colorido", acrescimoCentavos: 0, acrescimoMin: 0, observacao: "azul" }] }] },
      { id: "i2", escolhas: [] },
      { id: "i3", escolhas: [{ tipo: "Corte", opcoes: [{ nome: "Curto", acrescimoCentavos: 500, acrescimoMin: 10 }] }] },
      { id: "i4", escolhas: [{ tipo: "Obs", opcoes: [{ nome: "X", observacao: "linha 1\nlinha 2 fora do formato" }] }] }
    ]);
  });

  it("toda escrita com o tenant, na forma exata", async () => {
    const vinculos = vi.spyOn(prisma.vinculoCliente, "deleteMany");
    expect(await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL })).toEqual({ resultado: "eliminado" });

    // 0048: as reservas do GRUPO (sem vínculo, só a chave), dentro de um `AND` — o tenant fica fora dele.
    expect(prisma.reserva.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      AND: [{ OR: [{ consumidorEmail: "ana@exemplo.com" }] }]
    });
    expect(prisma.reserva.findMany.mock.calls[0]![0].select.itens.where).toEqual({ tenantId: "t1" });
    expect(prisma.pagamentoReserva.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      OR: [{ reservaId: { in: ["r1", "r2"] } }, { consumidorEmail: "ana@exemplo.com" }]
    });

    expect(prisma.reserva.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.reserva.updateMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", id: { in: ["r1", "r2"] } },
      data: { consumidorNome: null, consumidorTelefone: null, consumidorEmail: null, anonimizadaEm: AGORA }
    });

    expect(prisma.reservaServico.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      reservaId: { in: ["r1", "r2", "h1"] }
    });
    // Só os itens com observação são regravados — e a observação inválida (M1) também sai.
    expect(prisma.reservaServico.updateMany.mock.calls.map((c) => c[0].where)).toEqual([
      { id: "i1", tenantId: "t1" },
      { id: "i4", tenantId: "t1" }
    ]);
    expect(prisma.reservaServico.updateMany.mock.calls[0]![0].data).toEqual({
      escolhas: [{ tipo: "Cor", opcoes: [{ nome: "Colorido", acrescimoCentavos: 0, acrescimoMin: 0 }] }]
    });

    expect(prisma.pagamentoReserva.updateMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", id: { in: ["p1", "p2"] } },
      data: { consumidorNome: "", consumidorTelefone: "", consumidorEmail: "", consumidorId: null }
    });

    expect(prisma.anotacaoCliente.deleteMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", OR: [{ chaveTipo: "email", chaveValor: "ana@exemplo.com" }] }
    });
    // 0048: os vínculos do grupo também saem (guardam e-mail e telefone), pela principal e no tenant.
    expect(vinculos.mock.calls).toEqual([[{ where: { tenantId: "t1", principalTipo: "email", principalValor: "ana@exemplo.com" } }]]);
    expect(prisma.codigoAcessoConsumidor.deleteMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", email: "ana@exemplo.com" }
    });
    expect(prisma.sessaoConsumidor.deleteMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", consumidor: { tenantId: "t1", email: "ana@exemplo.com" } }
    });
    expect(prisma.consumidor.deleteMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", email: "ana@exemplo.com" }
    });
  });

  it("o registro (P4): quem, as contagens e nada da pessoa", async () => {
    await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL });
    const { data } = prisma.eliminacaoCliente.create.mock.calls[0]![0];
    expect(data).toEqual({
      tenantId: "t1",
      autorId: "u1",
      reservas: 2,
      pagamentos: 2,
      anotacoes: 2,
      cadastroApagado: true
    });
    expect(JSON.stringify(data)).not.toMatch(/ana@exemplo|9999/);
  });

  it("o log só leva o tenant e as contagens (nunca a chave)", async () => {
    const info = vi.mocked(console.info);
    await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL });
    expect(info).toHaveBeenCalledTimes(1);
    expect(String(info.mock.calls[0]![0])).not.toContain("ana@exemplo.com");
  });

  it("um passo que falha propaga (a transação inteira desfaz)", async () => {
    prisma.consumidor.deleteMany.mockRejectedValue(new Error("falhou"));
    await expect(servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL })).rejects.toThrow("falhou");
    expect(prisma.eliminacaoCliente.create).not.toHaveBeenCalled();
  });

  it("muitos itens (M3): uma escrita por item com observação, nenhuma nos demais", async () => {
    const itens = Array.from({ length: 600 }, (_v, k) => ({
      id: `i${k}`,
      escolhas: k % 2 === 0 ? [{ tipo: "T", opcoes: [{ nome: "O", observacao: "x" }] }] : []
    }));
    prisma.reservaServico.findMany.mockResolvedValue(itens);
    await servico.execute({ tenantId: "t1", autorId: "u1", chave: EMAIL });
    expect(prisma.reservaServico.updateMany).toHaveBeenCalledTimes(300);
  });
});

describe("EliminarClienteService (0046) — chave de telefone (reservas antigas sem e-mail)", () => {
  it("só reservas sem e-mail com aquele telefone; nenhum pagamento por e-mail; nenhum cadastro tocado", async () => {
    await servico.execute({ tenantId: "t1", autorId: "u1", chave: TELEFONE });
    expect(prisma.reserva.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      AND: [{ OR: [{ consumidorEmail: null, consumidorTelefone: "+5521999990000" }] }]
    });
    expect(prisma.pagamentoReserva.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      OR: [{ reservaId: { in: ["r1"] } }]
    });
    expect(prisma.codigoAcessoConsumidor.deleteMany).not.toHaveBeenCalled();
    expect(prisma.sessaoConsumidor.deleteMany).not.toHaveBeenCalled();
    expect(prisma.consumidor.deleteMany).not.toHaveBeenCalled();
    expect(prisma.anotacaoCliente.deleteMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", OR: [{ chaveTipo: "telefone", chaveValor: "+5521999990000" }] }
    });
    expect(prisma.eliminacaoCliente.create.mock.calls[0]![0].data.cadastroApagado).toBe(false);
    // Sem pagamento: o escritor não escreve.
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
  });
});

describe("semObservacoes (0046, M1) — no JSON cru, sem validar", () => {
  it("tira toda chave `observacao`, mantém o resto (nome, tipo, preços)", () => {
    const cru = [{ tipo: "Cor", opcoes: [{ nome: "A", acrescimoCentavos: 100, acrescimoMin: 5, observacao: "azul" }] }];
    expect(semObservacoes(cru)).toEqual({
      json: [{ tipo: "Cor", opcoes: [{ nome: "A", acrescimoCentavos: 100, acrescimoMin: 5 }] }],
      mudou: true
    });
  });

  it("observação fora do formato e JSON malformado também perdem o texto", () => {
    expect(semObservacoes({ qualquer: { observacao: "x".repeat(900) }, n: 1 })).toEqual({
      json: { qualquer: {}, n: 1 },
      mudou: true
    });
    expect(semObservacoes([{ opcoes: "não é lista", observacao: "solta" }])).toEqual({
      json: [{ opcoes: "não é lista" }],
      mudou: true
    });
  });

  it("sem observação ⇒ não muda", () => {
    expect(semObservacoes([])).toEqual({ json: [], mudou: false });
    expect(semObservacoes(null)).toEqual({ json: null, mudou: false });
    expect(semObservacoes([{ tipo: "T", opcoes: [{ nome: "O" }] }]).mudou).toBe(false);
  });
});

describe("peças da eliminação (0046)", () => {
  it("anonimizarConsumidor: lista vazia não escreve; tenantId vazio lança; where com o tenant", async () => {
    const escritor = new EscritorPagamentoReserva(prisma as unknown as PrismaClient);
    const tx = prisma as never;
    expect(await escritor.anonimizarConsumidor(tx, { tenantId: "t1", pagamentoIds: [] })).toBe(0);
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
    await expect(escritor.anonimizarConsumidor(tx, { tenantId: "", pagamentoIds: ["p1"] })).rejects.toThrow();
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
    prisma.pagamentoReserva.updateMany.mockResolvedValue({ count: 1 });
    expect(await escritor.anonimizarConsumidor(tx, { tenantId: "t1", pagamentoIds: ["p1"] })).toBe(1);
    expect(prisma.pagamentoReserva.updateMany.mock.calls[0]![0].where).toEqual({ tenantId: "t1", id: { in: ["p1"] } });
  });

  it("apagarAnotacoesDoCliente: tenantId vazio lança antes da chamada", async () => {
    await expect(apagarAnotacoesDoCliente(prisma as never, "", [EMAIL])).rejects.toThrow();
    expect(prisma.anotacaoCliente.deleteMany).not.toHaveBeenCalled();
  });

  it("a chave da trava leva o tenant e um hash — nunca o e-mail ou o telefone em claro", () => {
    const a = chaveDaTravaDoCliente("t1", EMAIL);
    expect(a).toMatch(/^agendamento:cliente:t1:[0-9a-f]{64}$/);
    expect(a).not.toContain("ana@exemplo.com");
    expect(chaveDaTravaDoCliente("t2", EMAIL)).not.toBe(a);
    expect(chaveDaTravaDoCliente("t1", TELEFONE)).not.toBe(a);
    expect(() => chaveDaTravaDoCliente("", EMAIL)).toThrow();
  });

  it("nomeOuNulo (M4): vazio ou só espaço ⇒ null", () => {
    expect(nomeOuNulo("")).toBeNull();
    expect(nomeOuNulo("  ")).toBeNull();
    expect(nomeOuNulo(null)).toBeNull();
    expect(nomeOuNulo(undefined)).toBeNull();
    expect(nomeOuNulo("Ana")).toBe("Ana");
  });
});
