import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * Teste HTTP de JUNTAR e SEPARAR clientes (agendamento/0048) pela cadeia REAL `ensureAuthenticated → withTenant →
 * ensureEntitlement("agendamento") → ensurePapel("owner") → handler`: 401 sem sessão, 402 sem assinatura (INVARIANTE
 * 2), 403 para quem não é dono SEM ler o corpo nem o banco (P4), CSRF da core/0034, validação estrita (nenhum
 * `tenantId` pelo corpo), 404 com cliente de outro tenant, 204 sem corpo e o tenant/autor do USUÁRIO na escrita.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn() },
    vinculoCliente: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn()
    },
    $transaction: vi.fn()
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { SESSAO, tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const JUNTAR = "/modules/agendamento/clientes/juntar";
const SEPARAR = "/modules/agendamento/clientes/separar";
const TOKEN = tokenDeSessao();
const A = { tipo: "email", email: "ana@exemplo.com" } as const;
const B = { tipo: "telefone", telefone: "+5521999990000" } as const;

const enviar = (url: string, corpo: unknown) =>
  request(app).post(url).set("Authorization", `Bearer ${TOKEN}`).send(corpo as object);

function comoPapel(role: "owner" | "admin" | "operador") {
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role }));
}
function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}
const nadaTocado = () => {
  expect(prismaMock.vinculoCliente.findFirst).not.toHaveBeenCalled();
  expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  expect(prismaMock.vinculoCliente.create).not.toHaveBeenCalled();
  expect(prismaMock.vinculoCliente.deleteMany).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  comoPapel("owner");
  prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prismaMock));
  prismaMock.vinculoCliente.findFirst.mockResolvedValue(null);
  prismaMock.vinculoCliente.findMany.mockResolvedValue([]);
  prismaMock.vinculoCliente.updateMany.mockResolvedValue({ count: 0 });
  prismaMock.vinculoCliente.create.mockResolvedValue({ id: "v1" });
  prismaMock.vinculoCliente.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.reserva.findFirst.mockResolvedValue({ id: "r1" });
});

describe.each([
  ["juntar", JUNTAR, { chave: A, outra: B }],
  ["separar", SEPARAR, { chave: A, contato: B }]
] as const)("POST /clientes/%s (0048) — portões", (_nome, url, corpo) => {
  it("401 sem sessão", async () => {
    expect((await request(app).post(url).send(corpo)).status).toBe(401);
    nadaTocado();
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    expect((await enviar(url, corpo)).status).toBe(402);
    nadaTocado();
  });

  it.each([["admin"], ["operador"]] as const)("%s ⇒ 403 PAPEL_INSUFICIENTE, sem ler o corpo nem o banco (P4)", async (papel) => {
    tenantLiberado();
    comoPapel(papel);
    const res = await enviar(url, { lixo: true });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    nadaTocado();
  });

  it("CSRF (core/0034): com cookie e sem o header próprio ⇒ 403", async () => {
    tenantLiberado();
    const res = await request(app).post(url).set("Cookie", `aurea.token=${TOKEN}`).send(corpo);
    expect(res.status).toBe(403);
    nadaTocado();
  });

  it("400 com campo a mais (tenantId) ou chave vazia — nada tocado", async () => {
    tenantLiberado();
    expect((await enviar(url, { ...corpo, tenantId: "t2" })).status).toBe(400);
    expect((await enviar(url, { ...corpo, chave: { tipo: "email", email: "" } })).status).toBe(400);
    nadaTocado();
  });
});

describe("POST /clientes/juntar (0048) — desfechos", () => {
  it("204 sem corpo; o vínculo nasce com o tenant e o autor da SESSÃO", async () => {
    tenantLiberado();
    const res = await enviar(JUNTAR, { chave: A, outra: B });
    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    expect(prismaMock.vinculoCliente.create.mock.calls[0]![0].data).toEqual({
      tenantId: "t1",
      chaveTipo: "telefone",
      chaveValor: "+5521999990000",
      principalTipo: "email",
      principalValor: "ana@exemplo.com",
      autorId: SESSAO.userId
    });
    for (const [arg] of prismaMock.reserva.findFirst.mock.calls) expect(arg.where.tenantId).toBe("t1");
    for (const [arg] of prismaMock.vinculoCliente.findFirst.mock.calls) expect(arg.where.tenantId).toBe("t1");
  });

  it("404 CLIENTE_NAO_ENCONTRADO quando o cliente não existe neste estabelecimento", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null);
    const res = await enviar(JUNTAR, { chave: A, outra: B });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("CLIENTE_NAO_ENCONTRADO");
    expect(prismaMock.vinculoCliente.create).not.toHaveBeenCalled();
  });

  it("409 CLIENTES_JA_JUNTOS com a mesma chave", async () => {
    tenantLiberado();
    const res = await enviar(JUNTAR, { chave: A, outra: { tipo: "email", email: "ANA@exemplo.com" } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CLIENTES_JA_JUNTOS");
  });
});

describe("POST /clientes/separar (0048) — desfechos", () => {
  it("204; o deleteMany leva o tenant do usuário, o contato e a principal", async () => {
    tenantLiberado();
    const res = await enviar(SEPARAR, { chave: A, contato: B });
    expect(res.status).toBe(204);
    expect(prismaMock.vinculoCliente.deleteMany.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      chaveTipo: "telefone",
      chaveValor: "+5521999990000",
      principalTipo: "email",
      principalValor: "ana@exemplo.com"
    });
  });

  it("404 VINCULO_NAO_ENCONTRADO quando nada foi apagado", async () => {
    tenantLiberado();
    prismaMock.vinculoCliente.deleteMany.mockResolvedValue({ count: 0 });
    const res = await enviar(SEPARAR, { chave: A, contato: B });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("VINCULO_NAO_ENCONTRADO");
  });
});
