import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Reserva que já começou não pode ser cancelada (agendamento/0039), na cadeia REAL das duas superfícies:
 * - privada: `POST /reservas/:id/cancelar` (auth → withTenant → entitlement);
 * - pública: `POST /public/:slug/reservas/token/:token/cancelar` (rate-limit → withTenant → carve-out).
 *
 * "Começou" = `agora >= menor inicio dos itens`. O que trava:
 * (a) começou ⇒ `409 RESERVA_JA_COMECOU` ANTES de ler o pagamento: nada gravado, nenhum aviso, nenhuma devolução;
 * (b) já `cancelada` segue idempotente (200), começada ou não;
 * (c) um minuto antes do início, cancela como sempre;
 * (d) reserva de outro tenant / token desconhecido ⇒ `404`, não `409` (a recusa não vira oráculo);
 * (e) o `jaComecou` sai nas respostas, pelo relógio do servidor.
 *
 * O `Relogio` é fixado no instante real da carga do arquivo (`AGORA`), e os itens são relativos a ele: os serviços
 * de cancelar usam o `Relogio`, e as leituras sem ele (a página do token) usam o `new Date()` — os dois concordam.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn(), updateMany: vi.fn() },
    reservaServico: { findFirst: vi.fn() },
    pagamentoReserva: { findFirst: vi.fn() },
    sessaoPagamento: { findFirst: vi.fn(), findMany: vi.fn() },
    contestacaoPagamento: { count: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    servico: { findFirst: vi.fn() },
    profissional: { findFirst: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

const AGORA = new Date();

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
const fila = new FilaNotificacoesMemoria();
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", fila);
container.registerInstance("Relogio", { agora: () => AGORA });

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const R_ID = "33333333-3333-3333-3333-333333333333";
const TOKEN = "T".repeat(32);
const jwtDono = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });
const PAINEL = `/modules/agendamento/reservas/${R_ID}/cancelar`;
const TOKEN_CANCELAR = `/modules/agendamento/public/demo/reservas/token/${TOKEN}/cancelar`;
const MIN = 60_000;

/** Um item que começa `deslocamentoMs` depois de `AGORA` (negativo = já começou). */
function item(id: string, deslocamentoMs: number, ordem = 0) {
  const inicio = new Date(AGORA.getTime() + deslocamentoMs);
  return {
    id,
    tenantId: "t1",
    reservaId: R_ID,
    servicoId: "s1",
    profissionalId: "p1",
    inicio,
    fim: new Date(inicio.getTime() + 60 * MIN),
    duracaoMin: 60,
    valorCentavos: 5000,
    ordem,
    escolhas: null
  };
}

function reserva(status: string, itens = [item("i1", -10 * MIN)]) {
  return {
    id: R_ID,
    tenantId: "t1",
    status,
    token: TOKEN,
    consumidorNome: "João",
    consumidorTelefone: "+5511999998888",
    consumidorEmail: "joao@x.com",
    expiraEm: null,
    itens
  };
}

/** A reserva lida pelo serviço; a releitura depois de cancelar devolve `cancelada` com os mesmos itens. */
function cenario(r: ReturnType<typeof reserva> | null) {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo", nome: "Salão X" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null);
  prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null);
  prismaMock.sessaoPagamento.findMany.mockResolvedValue([]);
  prismaMock.servico.findFirst.mockResolvedValue({ nome: "Corte" });
  prismaMock.profissional.findFirst.mockResolvedValue({ nome: "Ana" });
  prismaMock.reservaServico.findFirst.mockResolvedValue(r?.itens[0] ?? null);
  prismaMock.reserva.findFirst.mockResolvedValueOnce(r).mockResolvedValue(r ? { ...r, status: "cancelada" } : null);
  prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
}

const painel = () => request(app).post(PAINEL).set("Authorization", `Bearer ${jwtDono}`).send({});

/** Nada aconteceu além da leitura da reserva: sem pagamento lido, sem escrita, sem aviso. */
function nadaFeito() {
  expect(prismaMock.pagamentoReserva.findFirst).not.toHaveBeenCalled();
  expect(prismaMock.sessaoPagamento.findFirst).not.toHaveBeenCalled();
  expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  expect(fila.enfileirados).toHaveLength(0);
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.reserva.findFirst.mockReset();
  fila.enfileirados.length = 0;
  fila.agendados.clear();
  fila.removidos.length = 0;
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("(a) começou ⇒ 409, antes de tudo", () => {
  it.each(["confirmada", "hold"])("painel, %s começada há 10 min", async (status) => {
    cenario(reserva(status));
    const res = await painel();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("RESERVA_JA_COMECOU");
    nadaFeito();
  });

  it("painel, no instante exato do início", async () => {
    cenario(reserva("confirmada", [item("i1", 0)]));
    const res = await painel();
    expect(res.status).toBe(409);
    nadaFeito();
  });

  it("painel, carrinho: o primeiro começou e o segundo é na semana que vem", async () => {
    cenario(reserva("confirmada", [item("i2", 7 * 24 * 60 * MIN, 0), item("i1", -5 * MIN, 1)]));
    const res = await painel();
    expect(res.status).toBe(409);
    nadaFeito();
  });

  it("token, confirmada começada — com ou sem o valor esperado da devolução", async () => {
    cenario(reserva("confirmada"));
    const semValor = await request(app).post(TOKEN_CANCELAR).send({});
    expect(semValor.status).toBe(409);
    expect(semValor.body.code).toBe("RESERVA_JA_COMECOU");

    cenario(reserva("confirmada"));
    const comValor = await request(app).post(TOKEN_CANCELAR).send({ reembolsoEsperadoCentavos: 5000 });
    expect(comValor.status).toBe(409);
    nadaFeito();
  });

  it("token, no instante exato do início (o prazo de devolução não chega a ser lido)", async () => {
    cenario(reserva("confirmada", [item("i1", 0)]));
    const res = await request(app).post(TOKEN_CANCELAR).send({ reembolsoEsperadoCentavos: 5000 });
    expect(res.status).toBe(409);
    nadaFeito();
  });
});

describe("(b) já cancelada segue idempotente", () => {
  it("painel ⇒ 200, sem aviso", async () => {
    cenario(reserva("cancelada"));
    const res = await painel();
    expect(res.status).toBe(200);
    expect(res.body.jaComecou).toBe(true);
    expect(fila.enfileirados).toHaveLength(0);
  });

  it("token ⇒ 200, sem aviso", async () => {
    cenario(reserva("cancelada"));
    const res = await request(app).post(TOKEN_CANCELAR).send({});
    expect(res.status).toBe(200);
    expect(fila.enfileirados).toHaveLength(0);
  });
});

describe("(c) um minuto antes do início, cancela como sempre", () => {
  it("painel ⇒ 200, cancela e avisa o cliente; jaComecou=false", async () => {
    cenario(reserva("confirmada", [item("i1", MIN)]));
    const res = await painel();
    expect(res.status).toBe(200);
    expect(res.body.jaComecou).toBe(false);
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledTimes(1);
    expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["cancelamento"]);
  });

  it("token ⇒ 200 e cancela", async () => {
    cenario(reserva("confirmada", [item("i1", MIN)]));
    const res = await request(app).post(TOKEN_CANCELAR).send({});
    expect(res.status).toBe(200);
    expect(res.body.jaComecou).toBe(false);
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe("(d) outro tenant / token desconhecido ⇒ 404, não 409", () => {
  it("painel", async () => {
    cenario(null);
    const res = await painel();
    expect(res.status).toBe(404);
  });

  it("token", async () => {
    cenario(null);
    const res = await request(app).post(TOKEN_CANCELAR).send({});
    expect(res.status).toBe(404);
  });
});

describe("(e) jaComecou na leitura da página do token", () => {
  it("começada ⇒ true; futura ⇒ false", async () => {
    prismaMock.reserva.findFirst.mockReset();
    cenario(reserva("confirmada"));
    const comecou = await request(app).get(`/modules/agendamento/public/demo/reservas/token/${TOKEN}`);
    expect(comecou.status).toBe(200);
    expect(comecou.body.jaComecou).toBe(true);

    prismaMock.reserva.findFirst.mockReset();
    cenario(reserva("confirmada", [item("i1", 60 * MIN)]));
    const futura = await request(app).get(`/modules/agendamento/public/demo/reservas/token/${TOKEN}`);
    expect(futura.body.jaComecou).toBe(false);
  });
});
