import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Expediente sem sobreposição NA GRAVAÇÃO (0021, #83), pela cadeia privada real. O motor gera
 * uma grade por faixa: faixas sobrepostas somavam grades e duplicavam horários na resposta
 * pública. A prévia do impacto (leitura) continua aceitando, porque o painel reenvia por ela o
 * expediente geral já gravado no "voltar ao geral".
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
import { DefinirDisponibilidadeService } from "./services/disponibilidade/DefinirDisponibilidadeService";
import { DefinirExpedienteGeralService } from "./services/disponibilidade/DefinirExpedienteGeralService";
import { ListarImpactoExpedienteService } from "./services/disponibilidade/ListarImpactoExpedienteService";

const app = createApp();
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });

const definir = vi.spyOn(DefinirDisponibilidadeService.prototype, "execute");
const definirGeral = vi.spyOn(DefinirExpedienteGeralService.prototype, "execute");
const impacto = vi.spyOn(ListarImpactoExpedienteService.prototype, "execute");

const SOBREPOSTAS = [
  { diaSemana: "segunda", horaInicio: "08:00", horaFim: "12:00" },
  { diaSemana: "segunda", horaInicio: "10:00", horaFim: "14:00" }
];
const ENCOSTADAS = [
  { diaSemana: "segunda", horaInicio: "08:00", horaFim: "12:00" },
  { diaSemana: "segunda", horaInicio: "12:00", horaFim: "18:00" }
];

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  definir.mockResolvedValue([] as never);
  definirGeral.mockResolvedValue([] as never);
  impacto.mockResolvedValue([] as never);
});

const gravacoes = [
  ["PUT /disponibilidade-geral", "/modules/agendamento/disponibilidade-geral"],
  ["PUT /profissionais/:id/disponibilidade", "/modules/agendamento/profissionais/p1/disponibilidade"]
] as const;

describe.each(gravacoes)("%s — sem sobreposição (0021)", (_rota, caminho) => {
  it("400 com faixas sobrepostas no mesmo dia, sem chegar ao serviço", async () => {
    const res = await request(app)
      .put(caminho)
      .send({ faixas: SOBREPOSTAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.issues[0].message).toBe("Há turnos que se sobrepõem no mesmo dia.");
    expect(definir).not.toHaveBeenCalled();
    expect(definirGeral).not.toHaveBeenCalled();
  });

  it("faixas encostadas passam (dois turnos)", async () => {
    const res = await request(app)
      .put(caminho)
      .send({ faixas: ENCOSTADAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(definir.mock.calls.length + definirGeral.mock.calls.length).toBe(1);
  });
});

describe("POST /expediente/impacto — leitura, continua aceitando (0021)", () => {
  it("faixas sobrepostas chegam ao serviço (o painel reenvia o geral gravado)", async () => {
    const res = await request(app)
      .post("/modules/agendamento/expediente/impacto")
      .send({ profissionalId: null, faixas: SOBREPOSTAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(impacto).toHaveBeenCalledTimes(1);
  });
});
