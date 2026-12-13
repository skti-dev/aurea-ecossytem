import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { MAX_FAIXAS_EXPEDIENTE } from "@aurea/contracts";

/**
 * Teste HTTP da prévia de impacto do expediente (0017), exercendo a cadeia REAL
 * `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`.
 *
 * O que trava aqui: sem auth → 401; sem assinatura → 402; ISOLAMENTO (o `profissionalId` vem do
 * CORPO — se for de outro tenant, 404 e NENHUMA leitura de reserva); validação forte + teto de
 * faixas; e a garantia de que a resposta NÃO carrega `tenantId`. Prisma mockado.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    profissional: { findFirst: vi.fn(), findMany: vi.fn() },
    servico: { findFirst: vi.fn() },
    reservaServico: { findMany: vi.fn() },
    reserva: { findMany: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    // 0029: o painel lê o pagamento online de cada reserva (nenhum aqui).
    pagamentoReserva: { findFirst: vi.fn().mockResolvedValue(null) }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const ROTA = "/modules/agendamento/expediente/impacto";
const P_ID = "11111111-1111-1111-1111-111111111111";
const R_ID = "33333333-3333-3333-3333-333333333333";
const I_ID = "44444444-4444-4444-4444-444444444444";
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });

// Expediente proposto: quinta, só de manhã. Um atendimento às 14:00 fica de fora.
const FAIXAS = [{ diaSemana: "quinta", horaInicio: "08:00", horaFim: "12:00" }];
const INICIO = new Date("2030-07-11T17:00:00Z"); // 14:00 em America/Sao_Paulo
const FIM = new Date("2030-07-11T18:00:00Z");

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

/** Um item marcado, fora do expediente proposto, e a reserva dele. */
function comAgendamentoAfetado() {
  prismaMock.profissional.findFirst.mockResolvedValue({ id: P_ID, nome: "João" });
  prismaMock.reservaServico.findMany.mockResolvedValue([
    { id: I_ID, reservaId: R_ID, inicio: INICIO, fim: FIM }
  ]);
  prismaMock.reserva.findMany.mockResolvedValue([
    {
      id: R_ID,
      tenantId: "t1",
      status: "confirmada",
      consumidorNome: "Maria Silva",
      consumidorTelefone: "+5521999999999",
      consumidorEmail: "maria@exemplo.com",
      itens: [
        {
          id: I_ID,
          tenantId: "t1",
          reservaId: R_ID,
          servicoId: "s1",
          profissionalId: P_ID,
          inicio: INICIO,
          fim: FIM,
          duracaoMin: 60,
          valorCentavos: 5000,
          ordem: 0
        }
      ]
    }
  ]);
  prismaMock.servico.findFirst.mockResolvedValue({ nome: "Corte" });
}

beforeEach(() => {
  vi.clearAllMocks();
  // 0007: o ensureAuthenticated passou a conferir `senhaAlteradaEm` contra o `iat` do token,
  // entao TODA rota privada precisa desta linha. Depois do clearAllMocks, senao ele a apaga.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("POST /expediente/impacto (0017) — invariantes na rota", () => {
  it("401 sem autenticação (rota privada)", async () => {
    const res = await request(app).post(ROTA).send({ profissionalId: null, faixas: FAIXAS });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .post(ROTA)
      .send({ profissionalId: null, faixas: FAIXAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
    expect(prismaMock.reservaServico.findMany).not.toHaveBeenCalled();
  });

  it("404 quando o profissionalId do CORPO não é do tenant — e nada é lido (ISOLAMENTO)", async () => {
    tenantLiberado();
    prismaMock.profissional.findFirst.mockResolvedValue(null); // profissional de outro tenant

    const res = await request(app)
      .post(ROTA)
      .send({ profissionalId: P_ID, faixas: FAIXAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("PROFISSIONAL_NOT_FOUND");
    expect(prismaMock.profissional.findFirst).toHaveBeenCalledWith({
      where: { id: P_ID, tenantId: "t1" },
      select: { id: true }
    });
    // Não pode ter varrido reserva nenhuma antes de provar a posse.
    expect(prismaMock.reservaServico.findMany).not.toHaveBeenCalled();
    expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
  });

  it("400 com corpo inválido (validação forte)", async () => {
    tenantLiberado();

    const semDia = await request(app)
      .post(ROTA)
      .send({ profissionalId: null, faixas: [{ horaInicio: "08:00", horaFim: "12:00" }] })
      .set("Authorization", `Bearer ${token}`);
    expect(semDia.status).toBe(400);
    expect(semDia.body.code).toBe("VALIDATION_ERROR");

    const profNaoUuid = await request(app)
      .post(ROTA)
      .send({ profissionalId: "geral", faixas: FAIXAS })
      .set("Authorization", `Bearer ${token}`);
    expect(profNaoUuid.status).toBe(400);

    const horaInvertida = await request(app)
      .post(ROTA)
      .send({
        profissionalId: null,
        faixas: [{ diaSemana: "quinta", horaInicio: "12:00", horaFim: "08:00" }]
      })
      .set("Authorization", `Bearer ${token}`);
    expect(horaInvertida.status).toBe(400);
  });

  it("400 acima do teto de faixas — o corpo não vira varredura cara (ENDURECIMENTO)", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(ROTA)
      .send({
        profissionalId: null,
        faixas: Array.from({ length: MAX_FAIXAS_EXPEDIENTE + 1 }, () => FAIXAS[0])
      })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.reservaServico.findMany).not.toHaveBeenCalled();
  });

  it("200 lista o atendimento afetado, com todas as consultas presas ao tenant", async () => {
    tenantLiberado();
    comAgendamentoAfetado();

    const res = await request(app)
      .post(ROTA)
      .send({ profissionalId: P_ID, faixas: FAIXAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.afetados).toHaveLength(1);
    expect(res.body.afetados[0].itemId).toBe(I_ID);
    expect(res.body.afetados[0].reserva.id).toBe(R_ID);
    expect(res.body.afetados[0].reserva.consumidor.nome).toBe("Maria Silva");

    // ISOLAMENTO: itens e reservas SEMPRE com tenantId (o `in` nunca sozinho).
    expect(prismaMock.reservaServico.findMany.mock.calls[0]![0].where.tenantId).toBe("t1");
    const whereReservas = prismaMock.reserva.findMany.mock.calls[0]![0].where;
    expect(whereReservas.tenantId).toBe("t1");
    expect(whereReservas.id).toEqual({ in: [R_ID] });

    // EXPOSIÇÃO MÍNIMA: nem tenantId nem segredo do hold saem na resposta.
    expect(JSON.stringify(res.body)).not.toContain("tenantId");
  });

  it("200 com lista vazia quando o expediente proposto ainda cobre tudo (caminho feliz)", async () => {
    tenantLiberado();
    comAgendamentoAfetado();

    const res = await request(app)
      .post(ROTA)
      // 08:00–18:00 cobre o atendimento das 14:00 → nada afetado.
      .send({
        profissionalId: P_ID,
        faixas: [{ diaSemana: "quinta", horaInicio: "08:00", horaFim: "18:00" }]
      })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ afetados: [] });
    // Sem afetados, nem chega a carregar reserva.
    expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
  });

  it("expediente GERAL (profissionalId null): enumera os seguidores COM tenantId", async () => {
    tenantLiberado();
    prismaMock.profissional.findMany.mockResolvedValue([{ id: P_ID }]);
    prismaMock.reservaServico.findMany.mockResolvedValue([]);

    const res = await request(app)
      .post(ROTA)
      .send({ profissionalId: null, faixas: FAIXAS })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(prismaMock.profissional.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", segueExpedienteGeral: true },
      select: { id: true }
    });
    // Sem profissionalId no corpo, não há posse a conferir — mas nada é lido sem tenantId.
    expect(prismaMock.profissional.findFirst).not.toHaveBeenCalled();
  });
});
