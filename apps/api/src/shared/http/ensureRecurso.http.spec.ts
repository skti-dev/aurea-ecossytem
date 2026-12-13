import "reflect-metadata";
// Antes de qualquer router (como no `app.ts`): embrulha os handlers async para o erro chegar ao
// `errorHandler` (A6 do critique).
import "express-async-errors";
import { describe, it, expect, beforeEach, vi } from "vitest";
import express, { Router } from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { DIAS_GRACA } from "@aurea/contracts";

/**
 * O portão do recurso de plano (core/0039) de ponta a ponta, com a cadeia REAL de uma rota
 * privada: `ensureAuthenticated → withTenant → portaoEntitlement → portaoRecurso → handler`.
 *
 * Nenhuma rota de produção usa o portão nesta spec (o primeiro recurso real é o #212), então a
 * rota aqui é de TESTE, montada num app mínimo com o `errorHandler` de verdade.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() }
  }
}));

vi.mock("../infra/prisma/client", () => ({ prisma: prismaMock }));

import { env } from "../../env";
import { usuarioDaSessao } from "../testing/sessao";
import { ensureAuthenticated } from "./middlewares/ensureAuthenticated";
import { withTenant } from "./middlewares/withTenant";
import { ensureEntitlement } from "./middlewares/ensureEntitlement";
import { ensureRecurso } from "./middlewares/ensureRecurso";
import { errorHandler } from "./errorHandler";

const DIA_MS = 24 * 60 * 60 * 1000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA_MS);

function montarApp() {
  const app = express();
  app.use(express.json());
  const privado = Router();
  privado.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"));
  privado.post("/promocoes", ensureRecurso("promocoes"), (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.use("/teste", privado);

  // Sem `ensureAuthenticated`/`withTenant` antes: o portão não pode seguir sem tenant.
  const semTenant = Router();
  semTenant.post("/x", ensureRecurso("promocoes"), (_req, res) => res.json({ ok: true }));
  app.use("/sem-tenant", semTenant);

  app.use(errorHandler);
  return app;
}

const app = montarApp();
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });
const postar = () => request(app).post("/teste/promocoes").set("Authorization", `Bearer ${token}`).send({});

function assinatura(campos: Record<string, unknown>) {
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "ativa",
    trialEndsAt: null,
    fimDoPeriodo: null,
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    planoKey: "basico",
    ...campos
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
});

describe("portaoRecurso (core/0039)", () => {
  it("sem assinatura ⇒ 402 ENTITLEMENT_REQUIRED (pelo portão do módulo)", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await postar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("teste no plano básico (D1) ⇒ 402 PLANO_INSUFICIENTE, com o nome do plano", async () => {
    assinatura({ status: "trial", trialEndsAt: daqui(5), planoKey: "basico" });
    const res = await postar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("PLANO_INSUFICIENTE");
    expect(res.body.message).toContain("Premium");
  });

  it("standard pago ⇒ 402 PLANO_INSUFICIENTE", async () => {
    assinatura({ planoKey: "standard", fimDoPeriodo: daqui(20) });
    const res = await postar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("PLANO_INSUFICIENTE");
  });

  it("premium pago ⇒ passa", async () => {
    assinatura({ planoKey: "premium", fimDoPeriodo: daqui(20) });
    const res = await postar();
    expect(res.status).toBe(200);
    // O tenant lido é o da sessão, pela chave composta do módulo do recurso.
    expect(prismaMock.subscription.findUnique).toHaveBeenLastCalledWith({
      where: { tenantId_moduleKey: { tenantId: "t1", moduleKey: "agendamento" } }
    });
  });

  it("premium na graça do período pago ⇒ passa (a graça é aviso, não corte)", async () => {
    assinatura({ planoKey: "premium", fimDoPeriodo: daqui(-2) });
    const res = await postar();
    expect(res.status).toBe(200);
  });

  it("premium vencido ⇒ 402 ENTITLEMENT_REQUIRED (nunca PLANO_INSUFICIENTE)", async () => {
    assinatura({ planoKey: "premium", fimDoPeriodo: daqui(-(DIAS_GRACA + 5)) });
    const res = await postar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("plano inválido no banco cai no básico ⇒ 402 PLANO_INSUFICIENTE", async () => {
    assinatura({ planoKey: "essencial", fimDoPeriodo: daqui(20) });
    const res = await postar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("PLANO_INSUFICIENTE");
  });

  it("sem tenant resolvido antes ⇒ 500, e não deixa passar", async () => {
    const res = await request(app).post("/sem-tenant/x").send({});
    expect(res.status).toBe(500);
    expect(res.body.ok).toBeUndefined();
  });
});
