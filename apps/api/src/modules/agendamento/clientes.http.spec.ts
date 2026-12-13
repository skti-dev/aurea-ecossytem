import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import type { Prisma } from "@prisma/client";

/**
 * Teste HTTP da ÁREA DE CLIENTES (agendamento/0042) pela cadeia REAL `ensureAuthenticated → withTenant →
 * ensureEntitlement("agendamento")`: 401 sem sessão, 402 sem assinatura, 404 com o estabelecimento suspenso,
 * validação estrita (nenhum `tenantId` pela query ou pelo corpo), CSRF da core/0034 no `POST`, `no-store`, e o
 * `tenantId` que chega ao SQL é SEMPRE o do usuário. Prisma mockado.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findMany: vi.fn(), findFirst: vi.fn() },
    servico: { findFirst: vi.fn() },
    profissional: { findFirst: vi.fn() },
    pagamentoReserva: { findFirst: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    // 0048: sem vínculo (nenhum cliente juntado) — funções simples, imunes ao reset dos mocks.
    vinculoCliente: { findFirst: async () => null, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    anotacaoCliente: { groupBy: vi.fn(), findMany: vi.fn() },
    $queryRaw: vi.fn()
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();
const BASE = "/modules/agendamento/clientes";
const token = jwt.sign({ tenantId: "t1", role: "operador" }, env.JWT_SECRET, { subject: "u1" });
const CHAVE = { tipo: "email", email: "ana@exemplo.com" } as const;

const LINHA = {
  email: "ana@exemplo.com",
  grupoTipo: "email",
  grupoValor: "ana@exemplo.com",
  nome: "Ana Souza",
  telefone: "+5521999990000",
  realizadas: 2n,
  proximas: 0n,
  canceladas: 1n,
  faltas: 1n,
  ultimaVisita: new Date("2026-10-15T17:20:00Z"),
  proximaReserva: null,
  total: 1n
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
}

function sqlDaChamada(n = 0): Prisma.Sql {
  return prismaMock.$queryRaw.mock.calls[n]![0] as Prisma.Sql;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.anotacaoCliente.groupBy.mockResolvedValue([]);
  prismaMock.anotacaoCliente.findMany.mockResolvedValue([]);
});

describe("Área de clientes (0042) — invariantes na rota", () => {
  it("401 sem autenticação (lista e detalhe)", async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
    expect((await request(app).post(`${BASE}/consultar`).send({ chave: CHAVE })).status).toBe(401);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const lista = await request(app).get(BASE).set("Authorization", `Bearer ${token}`);
    const detalhe = await request(app)
      .post(`${BASE}/consultar`)
      .set("Authorization", `Bearer ${token}`)
      .send({ chave: CHAVE });

    expect(lista.status).toBe(402);
    expect(lista.body.code).toBe("ENTITLEMENT_REQUIRED");
    expect(detalhe.status).toBe(402);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("404 com o estabelecimento suspenso (withTenant, G4)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "suspenso" });
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });

    const res = await request(app).get(BASE).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("200 na lista para qualquer papel (P2), com `no-store` e o tenant DO USUÁRIO no SQL", async () => {
    tenantLiberado();
    prismaMock.$queryRaw.mockResolvedValue([LINHA]);

    const res = await request(app).get(BASE).query({ pagina: 1 }).set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({
      itens: [
        {
          chave: CHAVE,
          nome: "Ana Souza",
          email: "ana@exemplo.com",
          telefone: "+5521999990000",
          realizadas: 2,
          proximas: 0,
          canceladas: 1,
          faltas: 1,
          ultimaVisita: "2026-10-15T14:20:00.000-03:00",
          proximaReserva: null,
          anotacoes: 0
        }
      ],
      total: 1,
      temMais: false
    });
    // 0048: 3 ocorrências — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE); nenhum outro tenant.
    expect(sqlDaChamada().values.filter((v) => v === "t1")).toHaveLength(3);
  });

  it("400 com `tenantId` na query ou página inválida — o tenant nunca vem da requisição", async () => {
    tenantLiberado();
    for (const query of [{ tenantId: "t2" }, { pagina: 0 }, { pagina: "abc" }, { pagina: 501 }]) {
      const res = await request(app).get(BASE).query(query).set("Authorization", `Bearer ${token}`);
      expect(res.status, JSON.stringify(query)).toBe(400);
    }
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("detalhe 200 com `no-store`; o SQL filtra pelo tenant do usuário e pela chave", async () => {
    tenantLiberado();
    prismaMock.$queryRaw.mockResolvedValue([LINHA]);
    prismaMock.reserva.findMany.mockResolvedValue([]);

    const res = await request(app)
      .post(`${BASE}/consultar`)
      .set("Authorization", `Bearer ${token}`)
      .send({ chave: { tipo: "email", email: " Ana@Exemplo.com " } });

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.cliente.chave).toEqual(CHAVE);
    // 0048: sem vínculo, nenhum contato juntado.
    expect(res.body).toEqual({ cliente: expect.any(Object), reservas: [], temMais: false, contatosJuntados: [] });
    const sql = sqlDaChamada();
    // 0048: 3 ocorrências — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE); nenhum outro tenant.
    expect(sql.values.filter((v) => v === "t1")).toHaveLength(3);
    expect(sql.values).toContain("ana@exemplo.com");
    expect(prismaMock.reserva.findMany.mock.calls[0]![0].where).toMatchObject({ tenantId: "t1" });
  });

  it("detalhe 404 CLIENTE_NAO_ENCONTRADO quando a chave não tem reserva neste estabelecimento", async () => {
    tenantLiberado();
    prismaMock.$queryRaw.mockResolvedValue([]);

    const res = await request(app)
      .post(`${BASE}/consultar`)
      .set("Authorization", `Bearer ${token}`)
      .send({ chave: { tipo: "email", email: "de-outro@exemplo.com" } });

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("CLIENTE_NAO_ENCONTRADO");
    expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
  });

  it("detalhe 400 com `tenantId` no corpo, chave inválida ou página fora do teto", async () => {
    tenantLiberado();
    const corpos = [
      { chave: CHAVE, tenantId: "t2" },
      { chave: { tipo: "email", email: "" } },
      { chave: { tipo: "id", id: "x" } },
      { chave: { ...CHAVE, tenantId: "t2" } },
      { chave: CHAVE, pagina: 26 },
      {}
    ];
    for (const corpo of corpos) {
      const res = await request(app).post(`${BASE}/consultar`).set("Authorization", `Bearer ${token}`).send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(400);
    }
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("CSRF (core/0034): POST com cookie e sem o header próprio é 403; com o header, passa", async () => {
    tenantLiberado();
    prismaMock.$queryRaw.mockResolvedValue([LINHA]);
    prismaMock.reserva.findMany.mockResolvedValue([]);

    const sem = await request(app)
      .post(`${BASE}/consultar`)
      .set("Cookie", `aurea.token=${token}`)
      .send({ chave: CHAVE });
    expect(sem.status).toBe(403);

    const com = await request(app)
      .post(`${BASE}/consultar`)
      .set(CABECALHO_PROPRIO)
      .set("Cookie", `aurea.token=${token}`)
      .send({ chave: CHAVE });
    expect(com.status).toBe(200);
  });
});

describe("Busca de clientes (0043) — invariantes na rota", () => {
  const BUSCAR = `${BASE}/buscar`;

  it("401 sem sessão; 402 sem assinatura; 404 com o estabelecimento suspenso", async () => {
    expect((await request(app).post(BUSCAR).send({ busca: "ana" })).status).toBe(401);

    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const semAssinatura = await request(app).post(BUSCAR).set("Authorization", `Bearer ${token}`).send({ busca: "ana" });
    expect(semAssinatura.status).toBe(402);

    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "suspenso" });
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
    const suspenso = await request(app).post(BUSCAR).set("Authorization", `Bearer ${token}`).send({ busca: "ana" });
    expect(suspenso.status).toBe(404);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("200 com `no-store`, o tenant DO USUÁRIO e o termo como parâmetro", async () => {
    tenantLiberado();
    prismaMock.$queryRaw.mockResolvedValue([LINHA]);

    const res = await request(app)
      .post(BUSCAR)
      .set("Authorization", `Bearer ${token}`)
      .send({ busca: "  Ana  ", pagina: 1 });

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.total).toBe(1);
    expect(res.body.itens[0].faltas).toBe(1);
    const sql = sqlDaChamada();
    // 0048: 3 ocorrências — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE); nenhum outro tenant.
    expect(sql.values.filter((v) => v === "t1")).toHaveLength(3);
    expect(sql.values).toContain("%ana%");
    expect(sql.text).toContain("HAVING bool_or(");
    expect(JSON.stringify(res.body)).not.toMatch(/tenantId|token/);
  });

  it("400 com termo curto, longo, `tenantId` no corpo ou campo a mais — nada chega ao banco", async () => {
    tenantLiberado();
    const corpos = [{ busca: "a" }, { busca: "  a  " }, { busca: "a".repeat(101) }, { busca: "ana", tenantId: "t2" }, {}];
    for (const corpo of corpos) {
      const res = await request(app).post(BUSCAR).set("Authorization", `Bearer ${token}`).send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(400);
    }
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("CSRF (core/0034): com cookie e sem o header próprio é 403", async () => {
    tenantLiberado();
    const res = await request(app).post(BUSCAR).set("Cookie", `aurea.token=${token}`).send({ busca: "ana" });
    expect(res.status).toBe(403);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("Cliente da reserva (0047) — invariantes na rota", () => {
  const RESERVA = "44444444-4444-4444-8444-444444444444";
  const URL = `/modules/agendamento/reservas/${RESERVA}/cliente`;

  it("401 sem sessão e 402 sem assinatura, sem ler a reserva", async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await request(app).get(URL).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(402);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("200 para qualquer papel, `no-store`, a reserva lida pelo tenant DO USUÁRIO", async () => {
    tenantLiberado();
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role: "operador" }));
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: "ana@exemplo.com", consumidorTelefone: "+55" });
    prismaMock.$queryRaw.mockResolvedValue([LINHA]);
    const res = await request(app).get(URL).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toMatchObject({ chave: CHAVE, anotacoes: 0 });
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where).toMatchObject({ id: RESERVA, tenantId: "t1" });
    // 0048: 3 ocorrências — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE); nenhum outro tenant.
    expect(sqlDaChamada().values.filter((v) => v === "t1")).toHaveLength(3);
  });

  it("404 CLIENTE_NAO_ENCONTRADO para reserva de outro estabelecimento (lida como inexistente)", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null);
    const res = await request(app).get(URL).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("CLIENTE_NAO_ENCONTRADO");
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("400 com id que não é uuid, sem tocar o banco", async () => {
    tenantLiberado();
    const res = await request(app)
      .get("/modules/agendamento/reservas/nao-e-uuid/cliente")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });
});

describe("Exportar a lista (0047) — invariantes na rota", () => {
  const EXPORTAR = `${BASE}/exportar`;
  const comoPapel = (role: "owner" | "admin" | "operador", tenantId = "t1") =>
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role, tenantId }));

  it("401 sem sessão e 402 sem assinatura, sem consultar", async () => {
    expect((await request(app).post(EXPORTAR).send({})).status).toBe(401);
    comoPapel("owner");
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await request(app).post(EXPORTAR).set("Authorization", `Bearer ${token}`).send({});
    expect(res.status).toBe(402);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it.each(["admin", "operador"] as const)("403 PAPEL_INSUFICIENTE para %s, sem consultar", async (papel) => {
    tenantLiberado();
    comoPapel(papel);
    const res = await request(app).post(EXPORTAR).set("Authorization", `Bearer ${token}`).send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("400 com qualquer campo no corpo (nenhum `tenantId`, nenhuma busca)", async () => {
    tenantLiberado();
    comoPapel("owner");
    for (const corpo of [{ tenantId: "t2" }, { busca: "ana" }]) {
      const res = await request(app).post(EXPORTAR).set("Authorization", `Bearer ${token}`).send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(400);
    }
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("200 para o dono: CSV anexo, `no-store`, o tenant DO USUÁRIO no SQL", async () => {
    tenantLiberado();
    comoPapel("owner");
    prismaMock.$queryRaw.mockResolvedValue([LINHA]);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const res = await request(app).post(EXPORTAR).set("Authorization", `Bearer ${token}`).send({});
    info.mockRestore();
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="clientes-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toContain('"Ana Souza";"ana@exemplo.com";"\'+5521999990000"');
    // 0048: 3 ocorrências — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE); nenhum outro tenant.
    expect(sqlDaChamada().values.filter((v) => v === "t1")).toHaveLength(3);
    expect(prismaMock.anotacaoCliente.groupBy).not.toHaveBeenCalled();
  });

  it("CSRF (core/0034): com cookie e sem o header próprio ⇒ 403 antes de tudo", async () => {
    tenantLiberado();
    comoPapel("owner");
    const res = await request(app).post(EXPORTAR).set("Cookie", `aurea.token=${token}`).send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("REQUISICAO_SEM_CABECALHO");
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("429 na 11ª exportação na mesma hora, por estabelecimento (um tenant só deste teste)", async () => {
    // Store em memória compartilhado pelo arquivo: um tenant próprio não soma os pedidos dos outros testes (A6).
    const tokenT9 = jwt.sign({ tenantId: "t9", role: "owner" }, env.JWT_SECRET, { subject: "u1" });
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t9", slug: "nove", status: "ativo" });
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
    comoPapel("owner", "t9");
    prismaMock.$queryRaw.mockResolvedValue([]);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const exportar = () => request(app).post(EXPORTAR).set("Authorization", `Bearer ${tokenT9}`).send({});
    for (let i = 0; i < 10; i++) expect((await exportar()).status).toBe(200);
    const res = await exportar();
    info.mockRestore();
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("RATE_LIMITED");
  });
});
