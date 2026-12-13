import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Acesso do consumidor por código (agendamento/0023) pela cadeia REAL:
 * `rateLimitPublicoLeitura → withTenant(slug) → exigeJson → rate-limit → portão → sessão → handler`.
 *
 * Prisma: o `withTenant` e o portão usam `tenant`/`subscription` mockados; os três modelos do
 * consumidor vêm do fake em memória (`prismaConsumidorFake`), que é o que o container entrega aos
 * serviços. Os limiters são singletons em memória: `resetKey` no `beforeEach`, e um
 * `HoldStoreMemoria` novo por caso (os contadores de teto não vazam entre testes).
 */
const { prismaMock } = vi.hoisted(() => ({ prismaMock: {} as Record<string, unknown> }));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { env } from "../../env";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
import { hashToken } from "../../shared/infra/tokens/tokenOpaco";
import { criarPrismaConsumidorFake } from "./services/consumidor/prismaConsumidorFake";
import { hashCodigo } from "./services/consumidor/codigoAcesso";
import { SolicitarCodigoConsumidorService } from "./services/consumidor/SolicitarCodigoConsumidorService";
import { ConfirmarReservaService } from "./services/reservas/ConfirmarReservaService";
import type { CanalNotificacao } from "../../shared/infra/email/CanalNotificacao";
import { reiniciarLimitadoresPublicosParaTestes } from "./http/rateLimitPublico";

const enviados: { destino: string; texto: string }[] = [];
const canal: CanalNotificacao = {
  tipo: "email",
  enviar: vi.fn(async (destino: string, conteudo: { texto: string }) => {
    enviados.push({ destino, texto: conteudo.texto });
  })
};
container.registerInstance("CanalNotificacao", canal);
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();
const BASE = "/modules/agendamento/public/demo";
const OUTRO = "/modules/agendamento/public/outro";
const EMAIL = "ana@exemplo.com";

type Fake = ReturnType<typeof criarPrismaConsumidorFake>;
let fake: Fake;
let contadores: HoldStoreMemoria;
const tenantFindUnique = vi.fn();
const subscriptionFindUnique = vi.fn();
const userFindUnique = vi.fn();

const ASSINATURA_ATIVA = {
  status: "ativa",
  trialEndsAt: null,
  fimDoPeriodo: new Date(Date.now() + 30 * 86_400_000),
  cancelaNoFimDoPeriodo: false,
  pagamentoPendente: false,
  planoKey: "essencial"
};

beforeEach(async () => {
  vi.clearAllMocks();
  enviados.length = 0;
  fake = criarPrismaConsumidorFake();
  for (const k of Object.keys(prismaMock)) delete prismaMock[k];
  Object.assign(prismaMock, fake.prisma, {
    tenant: { findUnique: tenantFindUnique },
    subscription: { findUnique: subscriptionFindUnique },
    user: { findUnique: userFindUnique }
  });
  contadores = new HoldStoreMemoria();
  container.registerInstance("HoldStore", contadores);

  tenantFindUnique.mockImplementation(async ({ where }: { where: { slug?: string; id?: string } }) => {
    if (where.slug === "demo" || where.id === "t1") return { id: "t1", slug: "demo", status: "ativo" };
    if (where.slug === "outro" || where.id === "t2") return { id: "t2", slug: "outro", status: "ativo" };
    return null;
  });
  subscriptionFindUnique.mockResolvedValue(ASSINATURA_ATIVA);

  await reiniciarLimitadoresPublicosParaTestes();
});

/** Planta um código conhecido para (tenant, e-mail). */
function plantarCodigo(tenantId: string, codigo: string, email = EMAIL) {
  fake.codigos.push({
    id: `cod-${tenantId}-${email}`,
    tenantId,
    email,
    codigoHash: hashCodigo(tenantId, email, codigo),
    expiraEm: new Date(Date.now() + 5 * 60_000),
    tentativas: 0,
    ultimoEnvioEm: new Date()
  });
}

/** Planta uma sessão válida e devolve o token em claro. */
function plantarSessao(tenantId: string, extra: { nome?: string; telefone?: string } = {}) {
  const token = "k".repeat(43);
  fake.consumidores.push({
    id: `c-${tenantId}`,
    tenantId,
    email: EMAIL,
    nome: extra.nome ?? null,
    telefone: extra.telefone ?? null,
    criadoEm: new Date()
  });
  fake.sessoes.push({
    id: `s-${tenantId}`,
    tenantId,
    consumidorId: `c-${tenantId}`,
    tokenHash: hashToken(token),
    expiraEm: new Date(Date.now() + 86_400_000),
    renovadaEm: new Date(),
    criadoEm: new Date()
  });
  return token;
}

describe("POST /consumidor/codigo (0023)", () => {
  it("202 {} e envia o código", async () => {
    const res = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: "Ana@Exemplo.com" });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    await vi.waitFor(() => expect(enviados).toHaveLength(1));
    expect(enviados[0]!.destino).toBe(EMAIL);
    expect(fake.codigos[0]!.tenantId).toBe("t1");
  });

  it("responde ANTES de o serviço terminar (C3) — o serviço preso não segura a resposta", async () => {
    let soltar!: () => void;
    const spy = vi
      .spyOn(SolicitarCodigoConsumidorService.prototype, "execute")
      .mockImplementation(() => new Promise<void>((r) => (soltar = r)));

    const res = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: EMAIL });

    expect(res.status).toBe(202);
    expect(spy).toHaveBeenCalledTimes(1);
    soltar();
    spy.mockRestore();
  });

  it("resposta idêntica com código recente, com teto estourado e com Redis FORA (C2)", async () => {
    const corpos: string[] = [];
    const r1 = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: EMAIL });
    corpos.push(`${r1.status} ${r1.text}`);
    // código recente (intervalo de 60 s)
    const r2 = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: EMAIL });
    corpos.push(`${r2.status} ${r2.text}`);
    // Redis fora
    vi.spyOn(contadores, "incrementarPorIp").mockRejectedValue(new Error("redis fora"));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r3 = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: "novo@exemplo.com" });
    corpos.push(`${r3.status} ${r3.text}`);

    expect(new Set(corpos).size).toBe(1);
    expect(corpos[0]).toBe("202 {}");
    aviso.mockRestore();
  });

  it("400 para e-mail inválido e para honeypot; nada enviado", async () => {
    const a = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: "ana" });
    const b = await request(app)
      .post(`${BASE}/consumidor/codigo`)
      .send({ email: EMAIL, website: "http://spam" });
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
    expect(enviados).toHaveLength(0);
  });

  it("415 sem JSON (um <form> de outro site não chega)", async () => {
    const res = await request(app)
      .post(`${BASE}/consumidor/codigo`)
      .set("Content-Type", "text/plain")
      .send(`{"email":"${EMAIL}"}`);
    expect(res.status).toBe(415);
    expect(res.body.code).toBe("TIPO_NAO_SUPORTADO");
  });

  it("402 sem assinatura; 404 com estabelecimento suspenso/inexistente", async () => {
    subscriptionFindUnique.mockResolvedValueOnce(null);
    const a = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: EMAIL });
    expect(a.status).toBe(402);

    const b = await request(app)
      .post("/modules/agendamento/public/nao-existe/consumidor/codigo")
      .send({ email: EMAIL });
    expect(b.status).toBe(404);
  });

  it("429 depois de 5 pedidos em 15 min do mesmo IP", async () => {
    for (let i = 0; i < 5; i++) {
      await request(app).post(`${BASE}/consumidor/codigo`).send({ email: `p${i}@exemplo.com` });
    }
    const res = await request(app).post(`${BASE}/consumidor/codigo`).send({ email: EMAIL });
    expect(res.status).toBe(429);
  });
});

describe("POST /consumidor/entrar (0023)", () => {
  it("200: corpo EXATAMENTE { consumidor }, token só no cookie, com os atributos (C12)", async () => {
    plantarCodigo("t1", "424242");

    const res = await request(app)
      .post(`${BASE}/consumidor/entrar`)
      .send({ email: "ANA@exemplo.com", codigo: "424242" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ consumidor: { email: EMAIL, nome: null, telefone: null } });
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/^aurea\.consumidor=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain("Path=/modules/agendamento/public/demo");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    expect(JSON.stringify(res.body)).not.toContain(cookie.split(";")[0]!.split("=")[1]);
  });

  it("o Path do cookie vem do slug CANÔNICO, não do param (I-2)", async () => {
    plantarCodigo("t1", "424242");
    tenantFindUnique.mockImplementation(async () => ({ id: "t1", slug: "demo", status: "ativo" }));

    const res = await request(app)
      .post("/modules/agendamento/public/DEMO/consumidor/entrar")
      .send({ email: EMAIL, codigo: "424242" });

    expect(String(res.headers["set-cookie"])).toContain("Path=/modules/agendamento/public/demo;");
  });

  it("400 CODIGO_INVALIDO com corpo idêntico: inexistente, errado, de outro tenant, vencido", async () => {
    const corpos: string[] = [];
    const tentar = async (base: string, codigo: string) => {
      const r = await request(app).post(`${base}/consumidor/entrar`).send({ email: EMAIL, codigo });
      corpos.push(`${r.status} ${r.text}`);
      expect(r.headers["set-cookie"]).toBeUndefined();
    };

    await tentar(BASE, "123456"); // inexistente
    plantarCodigo("t1", "424242");
    await tentar(BASE, "000000"); // errado
    await tentar(OUTRO, "424242"); // código do t1 no t2
    fake.codigos[0]!.expiraEm = new Date(Date.now() - 1);
    await tentar(BASE, "424242"); // vencido

    expect(new Set(corpos).size).toBe(1);
    expect(corpos[0]).toContain("400");
    expect(corpos[0]).toContain("CODIGO_INVALIDO");
  });

  it("415 sem JSON; 429 depois de 10 em 15 min", async () => {
    const a = await request(app)
      .post(`${BASE}/consumidor/entrar`)
      .set("Content-Type", "text/plain")
      .send("x");
    expect(a.status).toBe(415);

    for (let i = 0; i < 10; i++) {
      await request(app)
        .post(`${BASE}/consumidor/entrar`)
        .send({ email: `e${i}@exemplo.com`, codigo: "000000" });
    }
    const b = await request(app).post(`${BASE}/consumidor/entrar`).send({ email: EMAIL, codigo: "000000" });
    expect(b.status).toBe(429);
  });
});

describe("GET /consumidor/sessao (0023)", () => {
  it("null sem cookie; nunca 401", async () => {
    const res = await request(app).get(`${BASE}/consumidor/sessao`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ consumidor: null });
  });

  it("com sessão válida: e-mail, nome e telefone (C20)", async () => {
    const token = plantarSessao("t1", { nome: "Ana", telefone: "+5511999998888" });
    const res = await request(app)
      .get(`${BASE}/consumidor/sessao`)
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`);
    expect(res.body).toEqual({
      consumidor: { email: EMAIL, nome: "Ana", telefone: "+5511999998888" }
    });
  });

  it("sessão de OUTRO estabelecimento → null (C13, invariante 1)", async () => {
    const token = plantarSessao("t1");
    const res = await request(app)
      .get(`${OUTRO}/consumidor/sessao`)
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ consumidor: null });
  });

  it("cookie lixo → null, sem 500", async () => {
    const res = await request(app)
      .get(`${BASE}/consumidor/sessao`)
      .set(CABECALHO_PROPRIO).set("Cookie", "aurea.consumidor=%%%lixo");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ consumidor: null });
  });

  it("o aurea.token do painel (de outro tenant) não muda o tenant: vale o slug", async () => {
    const tokenPainel = jwt.sign({ tenantId: "t2", role: "owner" }, env.JWT_SECRET, {
      subject: "u2",
      expiresIn: "1h"
    });
    const token = plantarSessao("t1");
    const res = await request(app)
      .get(`${BASE}/consumidor/sessao`)
      .set(CABECALHO_PROPRIO).set("Cookie", [`aurea.token=${tokenPainel}`, `aurea.consumidor=${token}`]);

    expect(res.body.consumidor?.email).toBe(EMAIL);
    expect(userFindUnique).not.toHaveBeenCalled();
    expect(tenantFindUnique).toHaveBeenCalledWith({ where: { slug: "demo" } });
  });
});

describe("POST /consumidor/sair (0023)", () => {
  it("204, apaga a sessão e o cookie", async () => {
    const token = plantarSessao("t1");
    const res = await request(app)
      .post(`${BASE}/consumidor/sair`)
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`)
      .send({});
    expect(res.status).toBe(204);
    expect(fake.sessoes).toHaveLength(0);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toContain("aurea.consumidor=;");
    expect(cookie).toContain("Path=/modules/agendamento/public/demo");
  });

  it("sem sessão também 204 (não diz se havia uma)", async () => {
    const res = await request(app).post(`${BASE}/consumidor/sair`).send({});
    expect(res.status).toBe(204);
  });

  it("415 com text/plain e SEM Set-Cookie: um <form> de outro site não desloga (C15b)", async () => {
    const token = plantarSessao("t1");
    const res = await request(app)
      .post(`${BASE}/consumidor/sair`)
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`)
      .set("Content-Type", "text/plain")
      .send("x");
    expect(res.status).toBe(415);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(fake.sessoes).toHaveLength(1);
  });

  it("vale com a assinatura vencida, dentro da carve-out (C15)", async () => {
    const token = plantarSessao("t1");
    subscriptionFindUnique.mockResolvedValue({
      // Cancelada há 5 dias: acesso cortado (402 no portão padrão), carve-out de 90 dias ativa.
      ...ASSINATURA_ATIVA,
      status: "cancelada",
      fimDoPeriodo: new Date(Date.now() - 5 * 86_400_000)
    });

    const sessao = await request(app)
      .get(`${BASE}/consumidor/sessao`)
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`);
    expect(sessao.status).toBe(402);

    const res = await request(app)
      .post(`${BASE}/consumidor/sair`)
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`)
      .send({});
    expect(res.status).toBe(204);
    expect(fake.sessoes).toHaveLength(0);
  });
});

describe("POST /consumidor/excluir (0041, #109)", () => {
  const ROTA = `${BASE}/consumidor/excluir`;
  const CONFIRMA = { confirmacao: true };
  const cookie = (token: string) => `aurea.consumidor=${token}`;

  it("204: apaga cadastro, sessões e código vivo do consumidor da sessão, e o cookie (C2)", async () => {
    const token = plantarSessao("t1", { nome: "Ana", telefone: "+5511999998888" });
    plantarCodigo("t1", "123456");
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(CONFIRMA);

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    expect(fake.consumidores).toHaveLength(0);
    expect(fake.sessoes).toHaveLength(0);
    expect(fake.codigos).toHaveLength(0);
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toContain("aurea.consumidor=;");
    expect(setCookie).toContain("Path=/modules/agendamento/public/demo");
  });

  it("o mesmo e-mail em outro estabelecimento não é tocado (C5)", async () => {
    const token = plantarSessao("t1");
    fake.consumidores.push({ id: "c-t2", tenantId: "t2", email: EMAIL, nome: null, telefone: null, criadoEm: new Date() });
    plantarCodigo("t2", "654321");
    await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(CONFIRMA);

    expect(fake.consumidores.map((c) => c.tenantId)).toEqual(["t2"]);
    expect(fake.codigos.map((c) => c.tenantId)).toEqual(["t2"]);
  });

  it("sem sessão: 401 CONSUMIDOR_SEM_SESSAO e nada apagado (C6)", async () => {
    plantarSessao("t1");
    const res = await request(app).post(ROTA).send(CONFIRMA);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("CONSUMIDOR_SEM_SESSAO");
    expect(fake.consumidores).toHaveLength(1);
  });

  it("cookie inválido: 401 e nada apagado", async () => {
    plantarSessao("t1");
    const res = await request(app)
      .post(ROTA)
      .set(CABECALHO_PROPRIO)
      .set("Cookie", cookie("x".repeat(43)))
      .send(CONFIRMA);
    expect(res.status).toBe(401);
    expect(fake.consumidores).toHaveLength(1);
    expect(fake.sessoes).toHaveLength(1);
  });

  it("sessão de OUTRO estabelecimento no slug deste: 401 e nada apagado (invariante 1)", async () => {
    const token = plantarSessao("t2");
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(CONFIRMA);
    expect(res.status).toBe(401);
    expect(fake.consumidores).toHaveLength(1);
    expect(fake.sessoes).toHaveLength(1);
  });

  it.each([
    ["vazio", {}],
    ["confirmação falsa", { confirmacao: false }],
    ["identidade no corpo", { confirmacao: true, email: "outra@exemplo.com" }],
    ["id no corpo", { confirmacao: true, consumidorId: "c-t2" }]
  ])("corpo %s: 400 e nada apagado (C7)", async (_n, corpo) => {
    const token = plantarSessao("t1");
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(corpo);
    expect(res.status).toBe(400);
    expect(fake.consumidores).toHaveLength(1);
    expect(fake.sessoes).toHaveLength(1);
  });

  it("415 com text/plain e nada apagado: um <form> de outro site não exclui", async () => {
    const token = plantarSessao("t1");
    const res = await request(app)
      .post(ROTA)
      .set(CABECALHO_PROPRIO)
      .set("Cookie", cookie(token))
      .set("Content-Type", "text/plain")
      .send("x");
    expect(res.status).toBe(415);
    expect(fake.consumidores).toHaveLength(1);
  });

  it("com cookie e sem o cabeçalho próprio: 403 (CSRF, core/0034) e nada apagado", async () => {
    const token = plantarSessao("t1");
    const res = await request(app).post(ROTA).set("Cookie", cookie(token)).send(CONFIRMA);
    expect(res.status).toBe(403);
    expect(fake.consumidores).toHaveLength(1);
  });

  it("vale com a assinatura vencida dentro da carve-out (C8)", async () => {
    const token = plantarSessao("t1");
    subscriptionFindUnique.mockResolvedValue({
      ...ASSINATURA_ATIVA,
      status: "cancelada",
      fimDoPeriodo: new Date(Date.now() - 5 * 86_400_000)
    });
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(CONFIRMA);
    expect(res.status).toBe(204);
    expect(fake.consumidores).toHaveLength(0);
  });

  it("fora da carve-out: 402 e nada apagado (C8)", async () => {
    const token = plantarSessao("t1");
    subscriptionFindUnique.mockResolvedValue({
      ...ASSINATURA_ATIVA,
      status: "cancelada",
      fimDoPeriodo: new Date(Date.now() - 120 * 86_400_000)
    });
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(CONFIRMA);
    expect(res.status).toBe(402);
    expect(fake.consumidores).toHaveLength(1);
  });

  it("estabelecimento suspenso: 404 e nada apagado", async () => {
    const token = plantarSessao("t1");
    tenantFindUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "suspenso" });
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", cookie(token)).send(CONFIRMA);
    expect(res.status).toBe(404);
    expect(fake.consumidores).toHaveLength(1);
  });

  it("429 depois de 10 em 15 min do mesmo IP (limitador de criação)", async () => {
    for (let i = 0; i < 10; i++) {
      await request(app).post(ROTA).set(CABECALHO_PROPRIO).send(CONFIRMA);
    }
    const res = await request(app).post(ROTA).set(CABECALHO_PROPRIO).send(CONFIRMA);
    expect(res.status).toBe(429);
  });
});

describe("POST /reservas/:id/confirmar com sessão (0023, D8)", () => {
  const ROTA = `${BASE}/reservas/33333333-3333-3333-3333-333333333333/confirmar`;
  const CORPO = {
    nome: "Ana",
    telefone: "+5511999998888",
    email: "outra@exemplo.com",
    segredoHold: "A".repeat(32)
  };

  it("com sessão do mesmo estabelecimento, a sessão chega ao serviço", async () => {
    const spy = vi
      .spyOn(ConfirmarReservaService.prototype, "execute")
      .mockResolvedValue({ token: "t" } as never);
    const token = plantarSessao("t1");

    await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`).send(CORPO);

    expect(spy.mock.calls[0]![0].sessao).toEqual({ consumidorId: "c-t1", email: EMAIL });
    spy.mockRestore();
  });

  it("com sessão de OUTRO estabelecimento, segue anônimo (e-mail do corpo)", async () => {
    const spy = vi
      .spyOn(ConfirmarReservaService.prototype, "execute")
      .mockResolvedValue({ token: "t" } as never);
    const token = plantarSessao("t2");

    await request(app).post(ROTA).set(CABECALHO_PROPRIO).set("Cookie", `aurea.consumidor=${token}`).send(CORPO);

    expect(spy.mock.calls[0]![0].sessao).toBeUndefined();
    expect(spy.mock.calls[0]![0].email).toBe("outra@exemplo.com");
    spy.mockRestore();
  });
});

describe("Exposição mínima (0023, C20)", () => {
  it("nome e telefone do cadastro só saem na rota de sessão, para o dono", async () => {
    plantarSessao("t1", { nome: "Nome Secreto", telefone: "+5511000000000" });
    const anon = await request(app).get(`${BASE}/consumidor/sessao`);
    expect(anon.text).not.toContain("Nome Secreto");
    expect(anon.text).not.toContain("5511000000000");
  });
});
