import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import {
  MAX_ANTECEDENCIA_DIAS,
  MAX_ANTECEDENCIA_MIN_HORAS,
  MAX_BUFFER_MIN,
  MENSAGEM_ANTECEDENCIA_ENGOLIDA
} from "@aurea/contracts";

/**
 * `PUT /modules/agendamento/config` de ponta a ponta (0019), com a cadeia REAL de middlewares
 * `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`. O Prisma é mockado (o
 * container e o `withTenant` importam o MESMO módulo), então não precisa de banco.
 *
 * O que trava: os tetos da janela recusam com `400` ANTES de chegar ao Prisma — um inteiro acima
 * do `Int` de 32 bits virava `500` "Erro interno" no `upsert` —, e o tenant gravado é o da SESSÃO,
 * nunca um `tenantId` vindo no corpo.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    agendamentoConfig: { upsert: vi.fn(), findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

// Importado DEPOIS do mock (vi.mock é içado, então o app monta com o Prisma fake).
import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const ROTA = "/modules/agendamento/config";
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });

/** Tenant ativo + assinatura ativa (passa auth e entitlement). */
function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}

const put = (corpo: unknown) =>
  request(app).put(ROTA).set("Authorization", `Bearer ${token}`).send(corpo as object);

beforeEach(() => {
  vi.clearAllMocks();
  // 0007: o ensureAuthenticated confere `senhaAlteradaEm` — toda rota privada precisa disto.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.agendamentoConfig.upsert.mockImplementation((args) => Promise.resolve(args.create));
  // agendamento/0054: sem linha gravada ⇒ a lista atual de lembretes é o padrão do contrato.
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null);
});

describe("PUT /modules/agendamento/config — invariantes na rota (0019)", () => {
  it("401 sem autenticação (rota privada)", async () => {
    const res = await request(app).put(ROTA).send({});
    expect(res.status).toBe(401);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  it("402 sem assinatura do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await put({ antecedenciaMaxDias: 30 });

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });
});

describe("PUT /modules/agendamento/config — tetos da janela (0019)", () => {
  it.each([
    ["antecedenciaMaxDias", MAX_ANTECEDENCIA_DIAS + 1],
    ["antecedenciaMinHoras", MAX_ANTECEDENCIA_MIN_HORAS + 1],
    ["bufferPadraoMin", MAX_BUFFER_MIN + 1],
    // Acima do Int de 32 bits: antes passava no zod e estourava no Prisma como 500.
    ["antecedenciaMaxDias", 3_000_000_000],
    ["antecedenciaMinHoras", 3_000_000_000],
    ["bufferPadraoMin", 3_000_000_000],
    // Cabe no Int, mas estourava o Luxon e desligava o recorte do horizonte (invariante 3).
    ["antecedenciaMaxDias", 100_000_000]
  ])("%s = %i → 400 VALIDATION_ERROR, sem tocar no banco", async (campo, valor) => {
    tenantLiberado();

    const res = await put({ [campo]: valor });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  // 0028: o fuso alimenta o motor da rota PÚBLICA. Antes, qualquer texto era gravado e o link só
  // descobria ao servir (422 FUSO_INVALIDO). Agora a recusa é aqui, com a regra do motor.
  it.each([
    ["desconhecido", "Marte/Olympus_Mons"],
    ["longo demais", `America/${"x".repeat(80)}`]
  ])("fuso %s → 400 VALIDATION_ERROR apontando `timezone`, sem tocar no banco", async (_r, tz) => {
    tenantLiberado();

    const res = await put({ timezone: tz });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.issues.some((i: { path: string[] }) => i.path[0] === "timezone")).toBe(true);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  // core/0042 (#80): a mínima que engole a máxima deixava o link público sem horário nenhum, sem aviso.
  it("antecedência mínima ≥ máxima × 24 → 400 apontando `antecedenciaMinHoras`, sem tocar no banco (0042)", async () => {
    tenantLiberado();

    const res = await put({ antecedenciaMinHoras: 48, antecedenciaMaxDias: 2 });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.issues).toEqual([
      expect.objectContaining({ path: ["antecedenciaMinHoras"], message: MENSAGEM_ANTECEDENCIA_ENGOLIDA })
    ]);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  it("200 com a janela de uma hora (47 h com 2 dias) — a regra só recusa a janela vazia (0042)", async () => {
    tenantLiberado();

    const res = await put({ antecedenciaMinHoras: 47, antecedenciaMaxDias: 2 });

    expect(res.status).toBe(200);
  });

  it("fuso de fora do Brasil é aceito e gravado (0028)", async () => {
    tenantLiberado();

    const res = await put({ timezone: "Europe/Lisbon" });

    expect(res.status).toBe(200);
    expect(res.body.timezone).toBe("Europe/Lisbon");
  });

  it("200 na borda exata dos três tetos", async () => {
    tenantLiberado();

    const res = await put({
      antecedenciaMaxDias: MAX_ANTECEDENCIA_DIAS,
      antecedenciaMinHoras: MAX_ANTECEDENCIA_MIN_HORAS,
      bufferPadraoMin: MAX_BUFFER_MIN
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      antecedenciaMaxDias: 365,
      antecedenciaMinHoras: 720,
      bufferPadraoMin: 1440
    });
  });

  // A2 do guard: o isolamento aqui depende de o zod DESCARTAR chaves desconhecidas — o serviço
  // monta `{ tenantId, ...dados }`. Um `.passthrough()` no schema, ou um spread na ordem errada,
  // gravaria a config no tenant do corpo. Esta spec mexe justamente nesse schema.
  it("grava no tenant da SESSÃO, mesmo com `tenantId` de outro no corpo (INVARIANTE 1)", async () => {
    tenantLiberado();

    const res = await put({ tenantId: "t2", antecedenciaMaxDias: 30 });

    expect(res.status).toBe(200);
    const args = prismaMock.agendamentoConfig.upsert.mock.calls[0]![0];
    expect(args.where.tenantId).toBe("t1");
    expect(args.create.tenantId).toBe("t1");
    expect(args.update).not.toHaveProperty("tenantId");
  });
});

// 0049 (#94): a opção do atendimento simultâneo é salva pelo `PUT /config` geral, no tenant da sessão, e um corpo sem
// ela grava o padrão `false` (o `PUT` substitui a config inteira — R-5 da spec).
describe("PUT /modules/agendamento/config — atendimento simultâneo (0049)", () => {
  it("grava a opção ligada no tenant da sessão", async () => {
    tenantLiberado();

    const res = await put({ permiteAtendimentoSimultaneo: true });

    expect(res.status).toBe(200);
    const args = prismaMock.agendamentoConfig.upsert.mock.calls[0]![0];
    expect(args.where.tenantId).toBe("t1");
    expect(args.update.permiteAtendimentoSimultaneo).toBe(true);
    expect(res.body.permiteAtendimentoSimultaneo).toBe(true);
  });

  it("corpo sem a opção grava false (padrão do contrato)", async () => {
    tenantLiberado();

    const res = await put({ antecedenciaMaxDias: 30 });

    expect(res.status).toBe(200);
    expect(prismaMock.agendamentoConfig.upsert.mock.calls[0]![0].update.permiteAtendimentoSimultaneo).toBe(false);
  });

  it("400 com valor que não é booleano (validação forte)", async () => {
    tenantLiberado();

    const res = await put({ permiteAtendimentoSimultaneo: "sim" });

    expect(res.status).toBe(400);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });
});

// agendamento/0054: os lembretes são do Premium. A rota é a mesma de todas as configurações (sem `portaoRecurso`); o
// portão do recurso está no serviço e só pesa quando a lista MUDA.
describe("PUT /modules/agendamento/config — lembretes no Premium (0054)", () => {
  function tenantNoPlano(planoKey: string) {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa", planoKey });
  }

  it("Básico mudando os lembretes ⇒ 402 PLANO_INSUFICIENTE, nada gravado", async () => {
    tenantNoPlano("basico");
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({ lembretesMinutosAntes: [1440] });

    const res = await put({ lembretesMinutosAntes: [60] });

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("PLANO_INSUFICIENTE");
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
    expect(prismaMock.agendamentoConfig.findUnique.mock.calls[0]![0].where).toEqual({ tenantId: "t1" });
  });

  it("Básico com a lista guardada (outra ordem) ⇒ 200 e grava o resto", async () => {
    tenantNoPlano("basico");
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({ lembretesMinutosAntes: [1440, 120] });

    const res = await put({ lembretesMinutosAntes: [120, 1440], antecedenciaMaxDias: 20 });

    expect(res.status).toBe(200);
    expect(prismaMock.agendamentoConfig.upsert.mock.calls[0]![0].update.antecedenciaMaxDias).toBe(20);
  });

  it("Premium mudando os lembretes ⇒ 200", async () => {
    tenantNoPlano("premium");
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({ lembretesMinutosAntes: [1440] });

    const res = await put({ lembretesMinutosAntes: [60] });

    expect(res.status).toBe(200);
    expect(res.body.lembretesMinutosAntes).toEqual([60]);
  });
});
