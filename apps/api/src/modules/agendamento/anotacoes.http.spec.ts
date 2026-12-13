import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { MAX_ANOTACOES_POR_CLIENTE, MAX_CONTATOS_POR_CLIENTE } from "@aurea/contracts";

/**
 * Teste HTTP das ANOTAÇÕES DO CLIENTE (agendamento/0045) pela cadeia REAL `ensureAuthenticated → withTenant →
 * ensureEntitlement("agendamento")`: 401 e 402 nas cinco rotas (G4), CSRF da core/0034, validação estrita (nenhum
 * `tenantId`/`autorId` pelo corpo, uuid no `:id`), `no-store` nas leituras, e TODO `where` com o tenant do usuário —
 * inclusive as leituras cruzadas (G2): chave de outro tenant ⇒ 404 sem transação; reserva de outro tenant ⇒ 404 sem
 * tocar as notas; nota de outro tenant ⇒ 404 sem escrita. Prisma mockado.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    // 0048: sem vínculo (nenhum cliente juntado) — funções simples, imunes ao reset dos mocks.
    vinculoCliente: { findFirst: async () => null, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    anotacaoCliente: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn()
    },
    $transaction: vi.fn()
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
// 0046: a criação de nota toma a trava por cliente — em memória, sem Redis no teste.
const holds = new HoldStoreMemoria();
container.registerInstance("HoldStore", holds);

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";
import { chaveDaTravaDoCliente } from "./services/clientes/travaCliente";

const app = createApp();
const BASE = "/modules/agendamento";
const token = jwt.sign({ tenantId: "t1", role: "operador" }, env.JWT_SECRET, { subject: "u1" });
const CHAVE = { tipo: "email", email: "ana@exemplo.com" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
const RESERVA = "22222222-2222-4222-8222-222222222222";

const LINHA = {
  id: ID,
  texto: "Prefere a Ju.",
  autorId: "u1",
  criadaEm: new Date("2026-11-11T13:00:00Z"),
  editadaEm: null
};

function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue({
    timezone: "America/Sao_Paulo",
    antecedenciaMinHoras: 0,
    antecedenciaMaxDias: 60,
    bufferPadraoMin: 0,
    atendeFeriadosNacionais: false,
    permiteServicosRepetidos: false,
    lembretesMinutosAntes: [1440]
  });
  prismaMock.user.findMany.mockResolvedValue([{ id: "u1", nome: "Ju" }]);
}

const autenticado = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);

const ROTAS: Array<[string, () => request.Test]> = [
  ["listar", () => request(app).post(`${BASE}/clientes/anotacoes/listar`).send({ chave: CHAVE })],
  ["criar", () => request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "x" })],
  ["editar", () => request(app).put(`${BASE}/clientes/anotacoes/${ID}`).send({ texto: "x" })],
  ["excluir", () => request(app).delete(`${BASE}/clientes/anotacoes/${ID}`)],
  ["resumo da reserva", () => request(app).get(`${BASE}/reservas/${RESERVA}/anotacoes`)],
  ["todas da reserva", () => request(app).get(`${BASE}/reservas/${RESERVA}/anotacoes/todas`)]
];

const nenhumaNotaTocada = () => {
  for (const fn of Object.values(prismaMock.anotacaoCliente)) expect(fn).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prismaMock));
});

describe("Anotações do cliente (0045) — invariantes na rota", () => {
  it.each(ROTAS)("401 sem autenticação — %s", async (_nome, fazer) => {
    expect((await fazer()).status).toBe(401);
    nenhumaNotaTocada();
  });

  it.each(ROTAS)("402 sem entitlement do módulo (INVARIANTE 2) — %s", async (_nome, fazer) => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await autenticado(fazer());
    expect(res.status).toBe(402);
    nenhumaNotaTocada();
  });

  it("CSRF (core/0034): mutações com cookie e sem o header próprio são 403", async () => {
    tenantLiberado();
    const comCookie = (t: request.Test) => t.set("Cookie", `aurea.token=${token}`);
    expect((await comCookie(request(app).post(`${BASE}/clientes/anotacoes`)).send({ chave: CHAVE, texto: "x" })).status).toBe(403);
    expect((await comCookie(request(app).put(`${BASE}/clientes/anotacoes/${ID}`)).send({ texto: "x" })).status).toBe(403);
    expect((await comCookie(request(app).delete(`${BASE}/clientes/anotacoes/${ID}`))).status).toBe(403);
    nenhumaNotaTocada();

    prismaMock.anotacaoCliente.deleteMany.mockResolvedValue({ count: 1 });
    const com = await comCookie(request(app).delete(`${BASE}/clientes/anotacoes/${ID}`).set(CABECALHO_PROPRIO));
    expect(com.status).toBe(204);
  });

  it("400 sem tocar o banco: tenantId/autorId no corpo, texto vazio, campo a mais, id não-uuid", async () => {
    tenantLiberado();
    const casos = [
      request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "x", tenantId: "t2" }),
      request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "x", autorId: "u9" }),
      request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "   " }),
      request(app).post(`${BASE}/clientes/anotacoes/listar`).send({ chave: CHAVE, tenantId: "t2" }),
      request(app).put(`${BASE}/clientes/anotacoes/${ID}`).send({ texto: "x", chave: CHAVE }),
      request(app).put(`${BASE}/clientes/anotacoes/nao-e-uuid`).send({ texto: "x" }),
      request(app).delete(`${BASE}/clientes/anotacoes/nao-e-uuid`),
      request(app).get(`${BASE}/reservas/nao-e-uuid/anotacoes`),
      request(app).get(`${BASE}/reservas/nao-e-uuid/anotacoes/todas`)
    ];
    for (const caso of casos) expect((await autenticado(caso)).status).toBe(400);
    nenhumaNotaTocada();
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });
});

describe("Anotações do cliente (0045) — listar", () => {
  it("200, no-store, filtra por tenant e chave, e a resposta não traz tenantId, autorId nem a chave", async () => {
    tenantLiberado();
    prismaMock.anotacaoCliente.findMany.mockResolvedValue([LINHA]);

    const res = await autenticado(request(app).post(`${BASE}/clientes/anotacoes/listar`).send({ chave: CHAVE }));

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({
      itens: [
        {
          id: ID,
          texto: "Prefere a Ju.",
          autorNome: "Ju",
          criadaEm: "2026-11-11T10:00:00.000-03:00",
          editadaEm: null
        }
      ]
    });
    const args = prismaMock.anotacaoCliente.findMany.mock.calls[0]![0];
    // 0048: as notas do GRUPO (sem vínculo, só a chave), até 50 × 5 — o tenant fica fora do `OR`.
    expect(args.where).toEqual({ tenantId: "t1", OR: [{ chaveTipo: "email", chaveValor: "ana@exemplo.com" }] });
    expect(args.take).toBe(MAX_ANOTACOES_POR_CLIENTE * MAX_CONTATOS_POR_CLIENTE);
    expect(args.orderBy).toEqual([{ criadaEm: "desc" }, { id: "desc" }]);
    expect(prismaMock.user.findMany.mock.calls[0]![0].where).toEqual({ id: { in: ["u1"] }, tenantId: "t1" });
    expect(JSON.stringify(res.body)).not.toMatch(/tenantId|autorId|chaveValor|ana@exemplo/);
  });

  it("chave de telefone vira colunas de telefone; autor sumido aparece como 'Alguém da equipe'", async () => {
    tenantLiberado();
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.anotacaoCliente.findMany.mockResolvedValue([{ ...LINHA, autorId: "u-sumiu" }]);

    const res = await autenticado(
      request(app)
        .post(`${BASE}/clientes/anotacoes/listar`)
        .send({ chave: { tipo: "telefone", telefone: "+5521999990000" } })
    );

    expect(res.status).toBe(200);
    expect(res.body.itens[0].autorNome).toBe("Alguém da equipe");
    expect(prismaMock.anotacaoCliente.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      // 0048: as notas do GRUPO (sem vínculo, só a chave) — o tenant fica fora do `OR`.
      OR: [{ chaveTipo: "telefone", chaveValor: "+5521999990000" }]
    });
  });
});

describe("Anotações do cliente (0045) — criar", () => {
  it("0046 (M2): com a trava do cliente tomada (uma eliminação em curso) ⇒ 409 CLIENTE_EM_ALTERACAO, nada lido nem gravado", async () => {
    tenantLiberado();
    const chaveTrava = chaveDaTravaDoCliente("t1", CHAVE);
    expect(chaveTrava).not.toContain("ana@exemplo.com");
    expect(await holds.tentarSegurar(chaveTrava, "outro-processo", 60_000)).toBe(true);
    try {
      const res = await autenticado(request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "x" }));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("CLIENTE_EM_ALTERACAO");
      expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
      nenhumaNotaTocada();
    } finally {
      await holds.liberar(chaveTrava, "outro-processo");
    }
  });

  it("201 com o autor da sessão; prova o cliente NESTE tenant (reserva e item) antes de gravar", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue({ id: RESERVA });
    prismaMock.anotacaoCliente.count.mockResolvedValue(0);
    prismaMock.anotacaoCliente.create.mockResolvedValue(LINHA);

    const res = await autenticado(
      request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "  Prefere a Ju.  " })
    );

    expect(res.status).toBe(201);
    expect(res.body.autorNome).toBe("Ju");
    const prova = prismaMock.reserva.findFirst.mock.calls[0]![0].where;
    expect(prova.tenantId).toBe("t1");
    expect(prova.itens).toEqual({ some: { tenantId: "t1" } });
    // 0048: a chave entra como o grupo (sem vínculo, só ela), num `AND` à parte.
    expect(prova.AND).toEqual([{ OR: [{ consumidorEmail: "ana@exemplo.com" }] }]);
    expect(prismaMock.anotacaoCliente.count.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      // 0048: as notas do GRUPO (sem vínculo, só a chave) — o tenant fica fora do `OR`.
      OR: [{ chaveTipo: "email", chaveValor: "ana@exemplo.com" }]
    });
    expect(prismaMock.anotacaoCliente.create.mock.calls[0]![0].data).toEqual({
      tenantId: "t1",
      chaveTipo: "email",
      chaveValor: "ana@exemplo.com",
      texto: "Prefere a Ju.",
      autorId: "u1"
    });
  });

  it("404 CLIENTE_NAO_ENCONTRADO quando a chave não tem reserva NESTE tenant — sem transação nem escrita (G2)", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null);

    const res = await autenticado(request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "x" }));

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("CLIENTE_NAO_ENCONTRADO");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    nenhumaNotaTocada();
  });

  it("409 LIMITE_ANOTACOES na 51ª, sem gravar", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue({ id: RESERVA });
    prismaMock.anotacaoCliente.count.mockResolvedValue(50);

    const res = await autenticado(request(app).post(`${BASE}/clientes/anotacoes`).send({ chave: CHAVE, texto: "x" }));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("LIMITE_ANOTACOES");
    expect(prismaMock.anotacaoCliente.create).not.toHaveBeenCalled();
  });
});

describe("Anotações do cliente (0045) — editar e excluir", () => {
  it("editar: updateMany por { id, tenantId } com editadaEm; relê no mesmo tenant", async () => {
    tenantLiberado();
    prismaMock.anotacaoCliente.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.anotacaoCliente.findFirst.mockResolvedValue({
      ...LINHA,
      texto: "Novo",
      editadaEm: new Date("2026-11-11T14:00:00Z")
    });

    const res = await autenticado(request(app).put(`${BASE}/clientes/anotacoes/${ID}`).send({ texto: "Novo" }));

    expect(res.status).toBe(200);
    expect(res.body.texto).toBe("Novo");
    expect(res.body.editadaEm).toBe("2026-11-11T11:00:00.000-03:00");
    const args = prismaMock.anotacaoCliente.updateMany.mock.calls[0]![0];
    expect(args.where).toEqual({ id: ID, tenantId: "t1" });
    expect(Object.keys(args.data).sort()).toEqual(["editadaEm", "texto"]);
    expect(prismaMock.anotacaoCliente.findFirst.mock.calls[0]![0].where).toEqual({ id: ID, tenantId: "t1" });
  });

  it("editar nota de outro tenant (ou inexistente) ⇒ 404 ANOTACAO_NAO_ENCONTRADA, sem releitura", async () => {
    tenantLiberado();
    prismaMock.anotacaoCliente.updateMany.mockResolvedValue({ count: 0 });

    const res = await autenticado(request(app).put(`${BASE}/clientes/anotacoes/${ID}`).send({ texto: "x" }));

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("ANOTACAO_NAO_ENCONTRADA");
    expect(prismaMock.anotacaoCliente.findFirst).not.toHaveBeenCalled();
  });

  it("editar: nota que some entre a escrita e a releitura ⇒ 404, não 500 (G2)", async () => {
    tenantLiberado();
    prismaMock.anotacaoCliente.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.anotacaoCliente.findFirst.mockResolvedValue(null);

    const res = await autenticado(request(app).put(`${BASE}/clientes/anotacoes/${ID}`).send({ texto: "x" }));
    expect(res.status).toBe(404);
  });

  it("excluir: deleteMany por { id, tenantId }; 204, ou 404 quando nada casou", async () => {
    tenantLiberado();
    prismaMock.anotacaoCliente.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    const ok = await autenticado(request(app).delete(`${BASE}/clientes/anotacoes/${ID}`));
    const nada = await autenticado(request(app).delete(`${BASE}/clientes/anotacoes/${ID}`));

    expect(ok.status).toBe(204);
    expect(nada.status).toBe(404);
    expect(nada.body.code).toBe("ANOTACAO_NAO_ENCONTRADA");
    expect(prismaMock.anotacaoCliente.deleteMany.mock.calls[0]![0].where).toEqual({ id: ID, tenantId: "t1" });
  });
});

describe("Anotações do cliente (0045) — resumo da reserva (agenda)", () => {
  it("200, no-store: chave tirada da reserva lida por { id, tenantId }; total e a mais recente no mesmo tenant", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: "ana@exemplo.com", consumidorTelefone: "+5521" });
    prismaMock.anotacaoCliente.count.mockResolvedValue(3);
    prismaMock.anotacaoCliente.findFirst.mockResolvedValue(LINHA);

    const res = await autenticado(request(app).get(`${BASE}/reservas/${RESERVA}/anotacoes`));

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.total).toBe(3);
    expect(res.body.ultima.texto).toBe("Prefere a Ju.");
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where).toEqual({ id: RESERVA, tenantId: "t1" });
    // 0048: as notas do GRUPO do cliente da reserva (sem vínculo, só a chave dela).
    const where = { tenantId: "t1", OR: [{ chaveTipo: "email", chaveValor: "ana@exemplo.com" }] };
    expect(prismaMock.anotacaoCliente.count.mock.calls[0]![0].where).toEqual(where);
    expect(prismaMock.anotacaoCliente.findFirst.mock.calls[0]![0].where).toEqual(where);
  });

  it("reserva de outro tenant (ou inexistente) ⇒ 404 sem nenhuma chamada às notas (G2)", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null);

    const res = await autenticado(request(app).get(`${BASE}/reservas/${RESERVA}/anotacoes`));

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    nenhumaNotaTocada();
  });

  it("reserva sem e-mail usa o telefone; sem os dois (hold) devolve zero sem ler notas", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValueOnce({ consumidorEmail: null, consumidorTelefone: "+5521999990000" });
    prismaMock.anotacaoCliente.count.mockResolvedValue(0);
    prismaMock.anotacaoCliente.findFirst.mockResolvedValue(null);

    const tel = await autenticado(request(app).get(`${BASE}/reservas/${RESERVA}/anotacoes`));
    expect(tel.body).toEqual({ total: 0, ultima: null });
    expect(prismaMock.anotacaoCliente.count.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      // 0048: as notas do GRUPO (sem vínculo, só a chave) — o tenant fica fora do `OR`.
      OR: [{ chaveTipo: "telefone", chaveValor: "+5521999990000" }]
    });

    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValueOnce({ consumidorEmail: null, consumidorTelefone: null });
    const hold = await autenticado(request(app).get(`${BASE}/reservas/${RESERVA}/anotacoes`));
    expect(hold.body).toEqual({ total: 0, ultima: null });
    nenhumaNotaTocada();
  });
});

describe("Anotações do cliente (0045) — todas as notas da reserva (Ver todas, na agenda)", () => {
  const TODAS = `${BASE}/reservas/${RESERVA}/anotacoes/todas`;

  it("200, no-store: a chave sai da reserva lida por { id, tenantId }; a lista é a do cliente no mesmo tenant", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: "ana@exemplo.com", consumidorTelefone: "+5521" });
    prismaMock.anotacaoCliente.findMany.mockResolvedValue([LINHA, { ...LINHA, id: "33333333-3333-4333-8333-333333333333" }]);

    const res = await autenticado(request(app).get(TODAS));

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.itens).toHaveLength(2);
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where).toEqual({ id: RESERVA, tenantId: "t1" });
    expect(prismaMock.anotacaoCliente.findMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      // 0048: as notas do GRUPO (sem vínculo, só a chave) — o tenant fica fora do `OR`.
      OR: [{ chaveTipo: "email", chaveValor: "ana@exemplo.com" }]
    });
    expect(JSON.stringify(res.body)).not.toMatch(/tenantId|autorId|chaveValor|ana@exemplo/);
  });

  it("reserva de outro tenant (ou inexistente) ⇒ 404 sem nenhuma chamada às notas", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null);

    const res = await autenticado(request(app).get(TODAS));

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    nenhumaNotaTocada();
  });

  it("reserva sem e-mail nem telefone (hold) devolve a lista vazia sem ler notas", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: null, consumidorTelefone: null });

    const res = await autenticado(request(app).get(TODAS));

    expect(res.body).toEqual({ itens: [] });
    nenhumaNotaTocada();
  });
});
