import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { CODIGO_SESSAO_DIVERGENTE, HEADER_SESSAO_ESPERADA } from "@aurea/contracts";

/**
 * A sessão esperada (core/0018) pelo app REAL — `createApp()`, cadeias de middleware de verdade,
 * Prisma mockado.
 *
 * O defeito: o cookie é do navegador, e quando B entra numa aba, a outra ainda mostra A. O que
 * ela disparar sai com o cookie de B, e uma ação sem `id` (salvar a Configuração, criar um
 * serviço) gravaria os valores de A no tenant de B. A aba declara no header o usuário que a tela
 * mostra, e a api recusa a divergência com `409` ANTES de olhar o tenant.
 *
 * O que trava, em ordem de importância:
 * (a) INVARIANTE 1 — divergente ⇒ `409`, e nada é lido nem gravado (nem o `withTenant` roda);
 * (b) o `/me` é a porta de reconciliação e NÃO confere;
 * (c) sem o header, tudo como antes (abas antigas, integrações);
 * (d) precedências: `401` antes do `409`; o `409` antes de `402`, `403` e `404`;
 * (e) o CORS deixa o header passar, e o `409` não expõe o `id` de ninguém.
 */
const { prismaMock } = vi.hoisted(() => {
  const tx = {
    tenant: { findUnique: vi.fn(), updateMany: vi.fn() },
    historicoNomeEstabelecimento: { create: vi.fn() }
  };
  return {
    tx,
    prismaMock: {
      tenant: { findUnique: vi.fn() },
      user: { findUnique: vi.fn(), findFirst: vi.fn() },
      subscription: { findUnique: vi.fn() },
      // agendamento/0054: o PUT /config lê a lista de lembretes gravada (sem linha ⇒ o padrão do contrato).
      agendamentoConfig: { upsert: vi.fn(), findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx))
    }
  };
});

vi.mock("../infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { env } from "../../env";
import { SESSAO, tokenDeSessao, usuarioDaSessao } from "../testing/sessao";
import { CriarServicoService } from "../../modules/agendamento/services/servicos/CriarServicoService";
import { rateLimitNome } from "../../core/tenants/http/rateLimitNome";
import { CABECALHO_PROPRIO } from "../testing/cabecalhoProprio";

const app = createApp();
const OUTRO = "u2";
const criar = vi.spyOn(CriarServicoService.prototype, "execute");

function comSessao(req: request.Test) {
  return req.set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${tokenDeSessao()}`);
}

/** As três escritas do caso-motivo e uma leitura, cada uma pela sua cadeia real. */
const rotas = {
  lerEstabelecimento: () => request(app).get("/estabelecimento"),
  renomear: () => request(app).put("/estabelecimento/nome").send({ nome: "Nome de A" }),
  salvarConfig: () =>
    request(app).put("/modules/agendamento/config").send({ antecedenciaMaxDias: 30 }),
  criarServico: () =>
    request(app)
      .post("/modules/agendamento/servicos")
      .send({ nome: "Corte", valorCentavos: 5000, duracaoMin: 30 })
};

/** Nada do tenant foi tocado: nem o `withTenant`, nem a assinatura, nem uma escrita. */
function nadaLidoNemGravado() {
  expect(prismaMock.tenant.findUnique).not.toHaveBeenCalled();
  expect(prismaMock.subscription.findUnique).not.toHaveBeenCalled();
  expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  expect(prismaMock.$transaction).not.toHaveBeenCalled();
  expect(criar).not.toHaveBeenCalled();
}

beforeEach(async () => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.user.findFirst.mockResolvedValue({
    id: SESSAO.userId,
    nome: "Lojista do cookie",
    email: "cookie@exemplo.com",
    role: "owner"
  });
  prismaMock.tenant.findUnique.mockImplementation(async (args: { where: { id: string } }) => ({
    id: args.where.id,
    slug: `slug-${args.where.id}`,
    nome: `Nome de ${args.where.id}`,
    status: "ativo"
  }));
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.upsert.mockImplementation((args) => Promise.resolve(args.create));
  criar.mockResolvedValue({ id: "s1" } as never);
  await rateLimitNome.resetKey(SESSAO.tenantId);
});

describe("sessão divergente ⇒ 409, antes de qualquer coisa do tenant (INVARIANTE 1)", () => {
  it.each(Object.entries(rotas))("H2–H5: %s com o header de OUTRO usuário", async (_nome, rota) => {
    const res = await comSessao(rota()).set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe(CODIGO_SESSAO_DIVERGENTE);
    nadaLidoNemGravado();
  });

  it("H13: header duplicado (o Node junta com vírgula) é divergência, não ausência", async () => {
    // O tipo do `set` não prevê array, mas o superagent manda o header duas vezes.
    const duplicado = [SESSAO.userId, SESSAO.userId] as unknown as string;
    const res = await comSessao(rotas.salvarConfig()).set(HEADER_SESSAO_ESPERADA, duplicado);

    expect(res.status).toBe(409);
    nadaLidoNemGravado();
  });

  it("H13b: header vazio é divergência", async () => {
    const res = await comSessao(rotas.salvarConfig()).set(HEADER_SESSAO_ESPERADA, "");

    expect(res.status).toBe(409);
    nadaLidoNemGravado();
  });

  it("vale também para o bearer (integrações que declaram a sessão)", async () => {
    const res = await rotas
      .salvarConfig()
      .set("Authorization", `Bearer ${tokenDeSessao()}`)
      .set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(res.status).toBe(409);
    nadaLidoNemGravado();
  });

  it("H12: o 409 não carrega o `id` de ninguém — só status, mensagem neutra e code", async () => {
    const res = await comSessao(rotas.lerEstabelecimento()).set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(Object.keys(res.body).sort()).toEqual(["code", "message", "status"]);
    expect(res.text).not.toContain(OUTRO);
    expect(res.text).not.toContain(SESSAO.userId);
    expect(res.text).not.toContain(SESSAO.tenantId);
  });
});

describe("a sessão certa, ou nenhuma declarada, segue como sempre (C3)", () => {
  it("H1: GET /estabelecimento com o header do próprio usuário ⇒ 200", async () => {
    const res = await comSessao(rotas.lerEstabelecimento()).set(
      HEADER_SESSAO_ESPERADA,
      SESSAO.userId
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ nome: "Nome de t1", slug: "slug-t1" });
  });

  it.each([
    ["com o header certo", (r: request.Test) => r.set(HEADER_SESSAO_ESPERADA, SESSAO.userId)],
    ["sem header (abas abertas antes do deploy)", (r: request.Test) => r]
  ])("H6: PUT /config %s ⇒ 200 e grava no tenant da sessão", async (_rotulo, declarar) => {
    const res = await declarar(comSessao(rotas.salvarConfig()));

    expect(res.status).toBe(200);
    expect(prismaMock.agendamentoConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: SESSAO.tenantId } })
    );
  });

  it.each([
    ["com o header certo", (r: request.Test) => r.set(HEADER_SESSAO_ESPERADA, SESSAO.userId)],
    ["sem header", (r: request.Test) => r]
  ])("H6: POST /servicos %s ⇒ 201", async (_rotulo, declarar) => {
    const res = await declarar(comSessao(rotas.criarServico()));

    expect(res.status).toBe(201);
    expect(criar).toHaveBeenCalledTimes(1);
  });

  it("H6: GET /estabelecimento sem header ⇒ 200", async () => {
    const res = await comSessao(rotas.lerEstabelecimento());
    expect(res.status).toBe(200);
  });
});

describe("GET /auth/me — a porta de reconciliação não confere (C4)", () => {
  it("H7: com o header divergente, devolve o dono do COOKIE", async () => {
    const res = await comSessao(request(app).get("/auth/me")).set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(SESSAO.userId);
    expect(prismaMock.user.findFirst).toHaveBeenCalledWith({
      where: { id: SESSAO.userId, tenantId: SESSAO.tenantId }
    });
  });

  it("a isenção é só da conferência: sem cookie continua 401", async () => {
    const res = await request(app).get("/auth/me").set(HEADER_SESSAO_ESPERADA, OUTRO);
    expect(res.status).toBe(401);
  });
});

describe("precedências (C6)", () => {
  it("H8: sem cookie, é 401 e não 409 — a conferência só existe para quem está autenticado", async () => {
    const res = await rotas.salvarConfig().set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("H9: senha trocada depois da sessão ⇒ 401 SESSAO_REVOGADA, e não 409", async () => {
    prismaMock.user.findUnique.mockResolvedValue(
      usuarioDaSessao({ senhaAlteradaEm: new Date(Date.now() + 60 * 60 * 1000) })
    );

    const res = await comSessao(rotas.salvarConfig()).set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("SESSAO_REVOGADA");
  });

  it("H10: 409 antes do 402 — sem assinatura, a divergência nem consulta a assinatura", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await comSessao(rotas.salvarConfig()).set(HEADER_SESSAO_ESPERADA, OUTRO);

    expect(res.status).toBe(409);
    expect(prismaMock.subscription.findUnique).not.toHaveBeenCalled();
  });

  it("H10 (controle): a mesma requisição sem divergência dá 402", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await comSessao(rotas.salvarConfig()).set(HEADER_SESSAO_ESPERADA, SESSAO.userId);

    expect(res.status).toBe(402);
  });

  it("H14: 409 antes do 404 TENANT_NOT_FOUND (estabelecimento suspenso)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "s", status: "suspenso" });

    const divergente = await comSessao(rotas.lerEstabelecimento()).set(HEADER_SESSAO_ESPERADA, OUTRO);
    const controle = await comSessao(rotas.lerEstabelecimento()).set(
      HEADER_SESSAO_ESPERADA,
      SESSAO.userId
    );

    expect(divergente.status).toBe(409);
    expect(controle.status).toBe(404);
    expect(controle.body.code).toBe("TENANT_NOT_FOUND");
  });

  it("H14: 409 antes do 403 (operador tentando renomear)", async () => {
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role: "operador" }));

    const divergente = await comSessao(rotas.renomear()).set(HEADER_SESSAO_ESPERADA, OUTRO);
    const controle = await comSessao(rotas.renomear()).set(HEADER_SESSAO_ESPERADA, SESSAO.userId);

    expect(divergente.status).toBe(409);
    expect(controle.status).toBe(403);
  });
});

describe("CORS (H11)", () => {
  it("o preflight de uma origem permitida aceita o header", async () => {
    const origem = env.CORS_ORIGINS[0]!;
    const res = await request(app)
      .options("/modules/agendamento/config")
      .set("Origin", origem)
      .set("Access-Control-Request-Method", "PUT")
      .set("Access-Control-Request-Headers", `content-type,${HEADER_SESSAO_ESPERADA}`);

    expect(res.status).toBeLessThan(300);
    expect(res.headers["access-control-allow-origin"]).toBe(origem);
    expect(res.headers["access-control-allow-headers"]).toContain(HEADER_SESSAO_ESPERADA);
  });
});
