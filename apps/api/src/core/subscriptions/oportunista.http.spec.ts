import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Teste HTTP da disparada OPORTUNISTA e do rate-limit de `GET /assinatura` (0013).
 *
 * Arquivo próprio, e não mais um bloco em `assinatura.http.spec.ts`, por dois motivos: aquele
 * arquivo é a guarda da 0004 e não deve ganhar responsabilidades; e o rate-limit desta rota é
 * um contador de PROCESSO — misturá-lo com uma suíte que faz dezenas de requisições faria os
 * dois se atrapalharem.
 *
 * ⚠️ Envs num bloco IÇADO: `env.ts` valida `process.env` na importação, e os imports são
 * avaliados antes do corpo do arquivo.
 */
const { prismaMock, ressincronizarMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0013_oportunista";
  process.env.RECONCILIACAO_COOLDOWN_MIN = "30";
  process.env.RECONCILIACAO_DIAS_C = "3";

  return {
    prismaMock: {
      tenant: { findUnique: vi.fn() },
      user: { findUnique: vi.fn() },
      subscription: { findUnique: vi.fn(), update: vi.fn() }
    },
    ressincronizarMock: vi.fn()
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { RessincronizarAssinaturaService } from "../billing/services/RessincronizarAssinaturaService";

container.registerInstance(RessincronizarAssinaturaService, {
  execute: ressincronizarMock
} as unknown as RessincronizarAssinaturaService);

const app = createApp();
const DIA_MS = 86_400_000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA_MS);

const sessaoDe = (tenantId: string) =>
  jwt.sign({ sub: `u-${tenantId}`, tenantId, role: "owner" }, env.JWT_SECRET);

/** Linha `ativa` com o período VENCIDO — a suspeita `renovacao_perdida`, o caso do `demo`. */
function linhaSuspeita(over: Record<string, unknown> = {}) {
  return {
    id: "s1",
    tenantId: "t1",
    status: "ativa",
    trialEndsAt: null,
    stripeSubscriptionId: "sub_1",
    fimDoPeriodo: daqui(-1),
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    sincronizadoEm: null,
    cobrancaSincronizadaEm: null,
    reconciliadoEm: null,
    planoKey: "standard",
    tenant: { slug: "demo", stripeCustomerId: "cus_1" },
    ...over
  };
}

function consultar(tenantId = "t1") {
  return request(app).get("/assinatura").set("Cookie", `aurea.token=${sessaoDe(tenantId)}`);
}

beforeEach(() => {
  vi.clearAllMocks();

  /**
   * ⚠️ Mocks DINÂMICOS por tenant, e isso não é capricho.
   *
   * `ensureAuthenticated` compara `user.tenantId` com o do token e responde 401 na divergência
   * (fail-closed da 0007). Um mock fixo em `t1` fazia todo tenant vizinho levar 401 — e o teste
   * do balde por tenant passava **vacuamente**, porque 401 também não é 429. Um teste de
   * isolamento que nunca alcança o segundo tenant não testa isolamento nenhum.
   */
  prismaMock.user.findUnique.mockImplementation(async ({ where }) =>
    usuarioDaSessao({ tenantId: String(where.id).replace(/^u-/, "") })
  );
  prismaMock.tenant.findUnique.mockImplementation(async ({ where }) => ({
    id: where.id ?? "t1",
    slug: "demo",
    status: "ativo",
    stripeCustomerId: "cus_1"
  }));
  prismaMock.subscription.findUnique.mockResolvedValue(linhaSuspeita());
  prismaMock.subscription.update.mockResolvedValue({});
  ressincronizarMock.mockResolvedValue({ resultado: "aplicado" });
});

describe("disparada oportunista em GET /assinatura (0013)", () => {
  it("linha suspeita: pergunta ao Stripe antes de responder", async () => {
    const res = await consultar();

    expect(res.status).toBe(200);
    expect(ressincronizarMock).toHaveBeenCalledWith({
      tenantId: "t1",
      moduleKey: "agendamento"
    });
  });

  it("linha em dia: NÃO pergunta nada", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linhaSuspeita({ fimDoPeriodo: daqui(20), reconciliadoEm: new Date() })
    );

    const res = await consultar();

    expect(res.status).toBe(200);
    expect(ressincronizarMock).not.toHaveBeenCalled();
  });

  it("dentro do cooldown: não pergunta de novo", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linhaSuspeita({ reconciliadoEm: new Date(Date.now() - 60_000) })
    );

    await consultar();

    expect(ressincronizarMock).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ O cooldown é gravado ANTES da chamada, e é isso que impede o F5 em laço de virar uma ida
   * ao Stripe por request — inclusive (e principalmente) quando o gateway está recusando.
   */
  it("carimba o cooldown ANTES de chamar, e mesmo quando o Stripe recusa", async () => {
    ressincronizarMock.mockRejectedValue(new Error("429 Too Many Requests"));

    const res = await consultar();

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reconciliadoEm: expect.any(Date) })
      })
    );
  });

  /**
   * Esta é a ÚNICA tela alcançável com o acesso vencido. Um erro aqui manda o lojista bloqueado
   * para um erro na página que existe para explicar o bloqueio — o beco que a 0004 matou.
   */
  it("erro do Stripe NÃO quebra o GET: responde com o que temos", async () => {
    ressincronizarMock.mockRejectedValue(new Error("gateway timeout"));

    const res = await consultar();

    expect(res.status).toBe(200);
    expect(res.body.estado).toBe("em_graca");
  });

  it("defeito inesperado no caminho oportunista também não quebra o GET", async () => {
    // Forma inesperada da linha: o atalho tem de desistir, não derrubar a resposta.
    prismaMock.subscription.update.mockRejectedValue(new Error("coluna sumiu"));

    const res = await consultar();

    expect(res.status).toBe(200);
    expect(res.body.estado).toBe("em_graca");
  });
});

/**
 * ⚠️ A ORDEM dos middlewares é parte da garantia, não organização.
 *
 * `rateLimitAssinatura` é montado DEPOIS de `ensureAuthenticated → withTenant`, ao contrário de
 * `checkout`/`portal`. Os dois testes abaixo são o que impede alguém de "padronizar" isso na
 * próxima leitura: com o limiter antes da sessão, a conta seria por IP, um 401 debitaria o
 * balde, e — com `TRUST_PROXY` no default atrás de um túnel — todos os lojistas dividiriam o
 * mesmo. Um 429 aqui fecha a porta do pagamento de quem está bloqueado.
 */
describe("rate-limit de GET /assinatura é por TENANT (0013)", () => {
  it("a cota de um tenant não é consumida por outro", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linhaSuspeita({ fimDoPeriodo: daqui(20), reconciliadoEm: new Date() })
    );

    // Bem acima do limite de um tenant, todas no mesmo IP.
    let ultimoDoT1 = 200;
    for (let i = 0; i < 61; i += 1) {
      ultimoDoT1 = (await consultar("t1")).status;
    }

    // O limite EXISTE — sem esta asserção, o teste abaixo passaria mesmo com o rate-limit
    // desligado, e provaria apenas que nada acontece.
    expect(ultimoDoT1).toBe(429);

    const doVizinho = await consultar("t2");

    // ⚠️ `toBe(200)`, e não `not.toBe(429)`: a versão fraca passaria com um 401, que é
    // exatamente o bug que este mock dinâmico acabou de consertar.
    expect(doVizinho.status).toBe(200);
  });

  it("uma sessão inválida (401) NÃO debita o balde de ninguém", async () => {
    const semSessao = await request(app).get("/assinatura");
    expect(semSessao.status).toBe(401);

    prismaMock.subscription.findUnique.mockResolvedValue(
      linhaSuspeita({ fimDoPeriodo: daqui(20), reconciliadoEm: new Date() })
    );
    const comSessao = await consultar("t3");

    expect(comSessao.status).toBe(200);
  });
});
