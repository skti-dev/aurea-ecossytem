import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { DIAS_CARVE_OUT, DIAS_GRACA } from "@aurea/contracts";

/**
 * Teste HTTP do ciclo de vida da assinatura (0004), exercendo as cadeias REAIS.
 *
 * Trava as três coisas que a 0004 decidiu e que uma refatoração futura poderia desfazer sem
 * perceber: (a) o portão de fato corta quando o prazo acaba; (b) a tela que EXPLICA o corte
 * continua alcançável depois dele; (c) a carve-out honra compromisso já assumido, mas com
 * prazo. Prisma mockado no mesmo módulo que o container e o `withTenant` usam.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn() },
    servico: { findMany: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const PUBLICO = "/modules/agendamento/public/demo";
const DIA_MS = 24 * 60 * 60 * 1000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA_MS);

const sessao = jwt.sign({ sub: "u1", tenantId: "t1", role: "owner" }, env.JWT_SECRET);

function tenantAtivo() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
}

/** Assinatura em `trial` vencida há N dias (contando do fim do TESTE, antes da graça). */
function trialVencidoHa(dias: number) {
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "trial",
    trialEndsAt: daqui(-dias)
  });
}

beforeEach(() => {
  // 0007: o ensureAuthenticated passou a conferir `senhaAlteradaEm` contra o `iat` do token.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  vi.clearAllMocks();
  tenantAtivo();
});

describe("GET /assinatura — a tela que explica o bloqueio (0004)", () => {
  it("exige sessão (superfície privada)", async () => {
    const res = await request(app).get("/assinatura");
    expect(res.status).toBe(401);
  });

  it("devolve o estado derivado, não só o status cru do banco", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "trial",
      trialEndsAt: daqui(-(DIAS_GRACA - 1))
    });

    const res = await request(app).get("/assinatura").set("Cookie", `aurea.token=${sessao}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ moduleKey: "agendamento", estado: "em_graca" });
    expect(res.body.fimDoAcesso).toBeTruthy();
  });

  /**
   * O ponto todo da exceção documentada em `core/subscriptions/routes.ts`: se esta rota
   * passasse por `ensureEntitlement`, o painel receberia 402 ao tentar descobrir POR QUE
   * recebeu 402 — beco sem saída. Se alguém "corrigir" a inconsistência aparente e pendurar
   * o portão aqui, este teste quebra.
   */
  it("CONTINUA acessível com a assinatura VENCIDA — é quando ela importa", async () => {
    trialVencidoHa(DIAS_GRACA + 30);

    const res = await request(app).get("/assinatura").set("Cookie", `aurea.token=${sessao}`);

    expect(res.status).toBe(200);
    expect(res.body.estado).toBe("vencida");
  });

  it("INVARIANTE 1: lê a assinatura do tenant da SESSÃO, não de header/param", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa", trialEndsAt: null });

    await request(app)
      .get("/assinatura")
      .set("Cookie", `aurea.token=${sessao}`)
      .set("x-tenant-slug", "outro-tenant");

    // O tenant veio do JWT (t1) e o slug do header foi ignorado.
    expect(prismaMock.tenant.findUnique).toHaveBeenCalledWith({ where: { id: "t1" } });
    expect(prismaMock.subscription.findUnique).toHaveBeenCalledWith({
      where: { tenantId_moduleKey: { tenantId: "t1", moduleKey: "agendamento" } }
    });
  });

  /**
   * Este teste GUARDA a exposição mínima: campo novo na borda tem que ser decisão consciente.
   * Os 4 campos da 0005 quebraram-no de propósito ao serem adicionados — é ele funcionando.
   *
   * O mock traz TODAS as colunas (inclusive as do Stripe) para o conjunto ser real: campo
   * `undefined` some do JSON, e um mock incompleto faria o teste passar guardando menos do
   * que ele afirma guardar.
   */
  it("exposição mínima: não devolve id, tenantId, createdAt nem identificador do Stripe", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      id: "s1",
      tenantId: "t1",
      createdAt: new Date(),
      status: "ativa",
      trialEndsAt: null,
      stripeSubscriptionId: "sub_123",
      fimDoPeriodo: null,
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      sincronizadoEm: null,
      cobrancaSincronizadaEm: null,
      planoKey: "standard"
    });
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      stripeCustomerId: "cus_123"
    });

    const res = await request(app).get("/assinatura").set("Cookie", `aurea.token=${sessao}`);

    expect(Object.keys(res.body).sort()).toEqual(
      [
        "estado",
        "fimDoAcesso",
        "moduleKey",
        "status",
        "trialEndsAt",
        "pagamentoPendente",
        "cancelaNoFimDoPeriodo",
        "fimDoPeriodo",
        "podeGerenciarCobranca",
        // Um campo de plano só, e a lista fechada é o que trava isso: a 0006 chegou a
        // acrescentar `planoPretendido` aqui e o campo saiu na emenda de 2026-08-18.
        "planoKey",
        /**
         * 0013 — QUAL dos dois prazos está correndo (`teste` | `periodo_pago` | `null`).
         *
         * Este teste quebrou de propósito quando o campo entrou, e a decisão de acrescentá-lo
         * está registrada aqui, como manda o precedente do `planoPretendido`. Por que ele
         * atravessa a borda: a regra de graça é a MESMA para o fim do teste e o fim do período
         * pago (decisão da 0005, uma constante de tolerância só), mas a história não é — sem
         * isto a tela diz "seu teste terminou" a quem pagou, que foi o bug do `demo`.
         *
         * Por que não dá para a tela derivar: ela recebe as três datas e poderia comparar, mas
         * isso seria uma segunda implementação de `graca()` no app mais distante da fonte.
         *
         * Exposição mínima preservada: é um enum NOSSO, não um identificador do Stripe. As
         * asserções de `cus_`/`sub_` abaixo continuam valendo sem mudança.
         */
        "origemDoPrazo"
      ].sort()
    );
    expect(res.body.planoKey).toBe("standard");
    // Nem o `cus_…` nem o `sub_…` atravessam a borda: o painel sabe que PODE gerenciar a
    // cobrança sem nunca saber o identificador (é a chave que o webhook usa para resolver
    // o tenant — ela não tem por que existir no front).
    expect(res.body.podeGerenciarCobranca).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("cus_");
    expect(JSON.stringify(res.body)).not.toContain("sub_");
  });
});

describe("Superfície pública com a assinatura vencida (0004)", () => {
  it("reserva NOVA é bloqueada: 402 no catálogo que alimenta o fluxo", async () => {
    trialVencidoHa(DIAS_GRACA + 1);

    const res = await request(app).get(`${PUBLICO}/servicos`);

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  /**
   * CARVE-OUT: continuamos mandando lembrete das reservas que já existem, então o link do
   * e-mail não pode apontar para uma página morta. Consultar não cria ocupação nenhuma.
   */
  it("CARVE-OUT: consultar a própria reserva por token AINDA funciona", async () => {
    trialVencidoHa(DIAS_GRACA + 1);
    prismaMock.reserva.findFirst.mockResolvedValue(null); // 404 do serviço, não 402 do portão

    const res = await request(app).get(`${PUBLICO}/reservas/token/${"a".repeat(32)}`);

    expect(res.status).not.toBe(402);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
  });

  it("CARVE-OUT: passados os 90 dias, o token volta a dar 402 (a cauda é limitada)", async () => {
    trialVencidoHa(DIAS_GRACA + DIAS_CARVE_OUT + 1);

    const res = await request(app).get(`${PUBLICO}/reservas/token/${"a".repeat(32)}`);

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  /**
   * TRAVA DE PRECEDÊNCIA. `withTenant` roda antes de qualquer portão de assinatura, então
   * tenant suspenso morre com 404 e nunca chega a ser uma questão de cobrança — inclusive nas
   * rotas que a carve-out abriu. Isto já era verdade antes da 0004 (era a premissa que a
   * investigação refutou); o teste existe para que continue sendo depois dela.
   */
  it("PRECEDÊNCIA: tenant suspenso ⇒ 404, mesmo com assinatura ATIVA e mesmo na carve-out", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "suspenso"
    });
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa", trialEndsAt: null });

    const res = await request(app).get(`${PUBLICO}/reservas/token/${"a".repeat(32)}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("TENANT_NOT_FOUND");
    // Nem chegou a consultar a assinatura: o freio da plataforma vem primeiro.
    expect(prismaMock.subscription.findUnique).not.toHaveBeenCalled();
  });
});
