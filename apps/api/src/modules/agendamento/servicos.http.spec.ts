import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import {
  MAX_BUFFER_MIN,
  MAX_DURACAO_MIN,
  MAX_VALOR_CENTAVOS,
  MIN_DURACAO_MIN
} from "@aurea/contracts";

/**
 * Tetos do serviço na rota (0021, #81), pela cadeia REAL `ensureAuthenticated → withTenant →
 * ensureEntitlement`. Acima de 2³¹ o `Int` do Prisma estourava como `500`; agora o contrato
 * recusa com `400` antes de o serviço rodar. O `bufferMin` do serviço também deixa de contornar o
 * teto de intervalo da config (0019).
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { CriarServicoService } from "./services/servicos/CriarServicoService";
import { AtualizarServicoService } from "./services/servicos/AtualizarServicoService";

const app = createApp();
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });
const VALIDO = { nome: "Corte", valorCentavos: 5000, duracaoMin: 30 };

const criar = vi.spyOn(CriarServicoService.prototype, "execute");
const atualizar = vi.spyOn(AtualizarServicoService.prototype, "execute");

function liberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  criar.mockResolvedValue({ id: "s1" } as never);
  atualizar.mockResolvedValue({ id: "s1" } as never);
});

const envios = [
  ["POST /servicos", (corpo: object) => request(app).post("/modules/agendamento/servicos").send(corpo)],
  ["PUT /servicos/:id", (corpo: object) => request(app).put("/modules/agendamento/servicos/s1").send(corpo)]
] as const;

describe.each(envios)("%s — tetos do serviço (0021)", (_rota, enviar) => {
  it("401 sem autenticação", async () => {
    const res = await enviar(VALIDO);
    expect(res.status).toBe(401);
  });

  it("402 sem assinatura do módulo", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await enviar(VALIDO).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(402);
  });

  it.each([
    ["valor acima de 2³¹", { valorCentavos: 3_000_000_000 }, "valorCentavos"],
    ["valor acima do teto", { valorCentavos: MAX_VALOR_CENTAVOS + 1 }, "valorCentavos"],
    ["duração abaixo do piso", { duracaoMin: MIN_DURACAO_MIN - 1 }, "duracaoMin"],
    ["duração acima do teto", { duracaoMin: MAX_DURACAO_MIN + 1 }, "duracaoMin"],
    ["duração acima de 2³¹", { duracaoMin: 3_000_000_000 }, "duracaoMin"],
    ["intervalo acima do teto da config", { bufferMin: MAX_BUFFER_MIN + 1 }, "bufferMin"]
  ])("400 com %s, sem chegar ao serviço", async (_rotulo, extra, campo) => {
    liberado();
    const res = await enviar({ ...VALIDO, ...extra }).set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.issues.map((i: { path: string[] }) => i.path[0])).toEqual([campo]);
    expect(criar).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();
  });

  it("os limites exatos passam", async () => {
    liberado();
    const res = await enviar({
      ...VALIDO,
      valorCentavos: MAX_VALOR_CENTAVOS,
      duracaoMin: MAX_DURACAO_MIN,
      bufferMin: MAX_BUFFER_MIN
    }).set("Authorization", `Bearer ${token}`);

    expect([200, 201]).toContain(res.status);
    expect(criar.mock.calls.length + atualizar.mock.calls.length).toBe(1);
  });
});
