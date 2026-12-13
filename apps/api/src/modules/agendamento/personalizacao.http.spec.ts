import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Teste HTTP das rotas de personalização (0008), exercendo a cadeia REAL de middlewares.
 * - PÚBLICA (`GET /public/:slug/personalizacao`): `rateLimitPublicoLeitura → withTenant →
 *   ensureEntitlement` — trava o 402 sem assinatura (INVARIANTE 2) e a exposição mínima
 *   (INVARIANTE 3): a resposta não carrega `tenantId`/`logoKey`.
 * - PRIVADA (`GET/PUT /personalizacao`): sem sessão → 401 (INVARIANTE — auth antes de tudo).
 * Prisma mockado no mesmo módulo que o container injeta.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    personalizacaoAgendamento: { findUnique: vi.fn(), upsert: vi.fn() },
    // 0049: a opção do atendimento simultâneo, lida pela personalização pública.
    agendamentoConfig: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const token = jwt.sign({ tenantId: "t1", role: "operador" }, env.JWT_SECRET, { subject: "u1" });

const SLUG = "barbearia-do-ze";
const TENANT = { id: "t1", slug: SLUG, status: "ativo", nome: "Barbearia do Zé" };

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tenant.findUnique.mockResolvedValue(TENANT);
  prismaMock.personalizacaoAgendamento.findUnique.mockResolvedValue(null); // usa padrões
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null); // sem config: a opção vale false
});

describe("Personalização — rotas HTTP (0008)", () => {
  it("(h) pública: 402 ENTITLEMENT_REQUIRED quando o tenant não tem assinatura ativa/trial", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await request(app).get(
      `/modules/agendamento/public/${SLUG}/personalizacao`
    );

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
    // Não chegou ao handler.
    expect(prismaMock.personalizacaoAgendamento.findUnique).not.toHaveBeenCalled();
  });

  it("(i) pública: 200 com assinatura ativa expõe só a forma pública (sem tenantId/logoKey)", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });

    const res = await request(app).get(
      `/modules/agendamento/public/${SLUG}/personalizacao`
    );

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(
      [
        "corPrimaria",
        "iconePreset",
        "servicoGenero",
        "profissionalGenero",
        "iconeFundoUrl",
        "logoUrl",
        "forma",
        "nome",
        "rotulos",
        "permiteAtendimentoSimultaneo"
      ].sort()
    );
    // core/0047: sem linha gravada, a forma padrão.
    expect(res.body.forma).toBe("suave");
    expect(res.body).not.toHaveProperty("tenantId");
    expect(res.body).not.toHaveProperty("logoKey");
    expect(res.body.nome).toBe("Barbearia do Zé");
    // 0049: um booleano de regra da tela, lido pelo tenant do slug.
    expect(res.body.permiteAtendimentoSimultaneo).toBe(false);
    expect(prismaMock.agendamentoConfig.findUnique).toHaveBeenCalledWith({
      where: { tenantId: "t1" },
      select: { permiteAtendimentoSimultaneo: true }
    });
  });

  it("(j) privada: GET /personalizacao sem sessão → 401", async () => {
    const res = await request(app).get("/modules/agendamento/personalizacao");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("(j) privada: PUT /personalizacao sem sessão → 401 (não grava)", async () => {
    const res = await request(app)
      .put("/modules/agendamento/personalizacao")
      .send({ corPrimaria: "#FF8800", iconePreset: "aurea", rotulos: {} });
    expect(res.status).toBe(401);
  });

  it("(j) privada: POST /personalizacao/imagem sem sessão → 401 (não sobe nada)", async () => {
    const res = await request(app)
      .post("/modules/agendamento/personalizacao/imagem")
      .field("tipo", "logo")
      .attach("arquivo", Buffer.from("x"), "logo.png");
    expect(res.status).toBe(401);
  });

  describe("forma (core/0047) — PUT autenticado", () => {
    const CORPO = { corPrimaria: "#FF8800", iconePreset: "aurea", rotulos: {} };
    const put = (corpo: unknown) =>
      request(app)
        .put("/modules/agendamento/personalizacao")
        .set("Authorization", `Bearer ${token}`)
        .send(corpo as object);

    beforeEach(() => {
      prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
      prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
      prismaMock.personalizacaoAgendamento.upsert.mockImplementation((args) =>
        Promise.resolve({ ...args.create, rotulos: {}, logoKey: null, iconeFundoKey: null })
      );
    });

    it("forma fora do conjunto ⇒ 400, sem gravar", async () => {
      for (const forma of ["quadrada", "10px; color: red", ""]) {
        const res = await put({ ...CORPO, forma });
        expect(res.status).toBe(400);
      }
      expect(prismaMock.personalizacaoAgendamento.upsert).not.toHaveBeenCalled();
    });

    it("forma válida grava no tenant da SESSÃO (qualquer papel, como o resto da personalização)", async () => {
      const res = await put({ ...CORPO, forma: "redonda" });
      expect(res.status).toBe(200);
      expect(res.body.forma).toBe("redonda");
      const arg = prismaMock.personalizacaoAgendamento.upsert.mock.calls[0]![0];
      expect(arg.where).toEqual({ tenantId: "t1" });
      expect(arg.create).toMatchObject({ tenantId: "t1", forma: "redonda" });
    });

    it("sem forma ⇒ 200 e o upsert não toca a coluna", async () => {
      const res = await put(CORPO);
      expect(res.status).toBe(200);
      const arg = prismaMock.personalizacaoAgendamento.upsert.mock.calls[0]![0];
      expect(arg.update).not.toHaveProperty("forma");
    });
  });
});
