import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * "Minhas reservas" (agendamento/0024) pela cadeia REAL:
 * `rateLimitPublicoLeitura → withTenant(slug) → semCache → portão → sessão → handler`.
 *
 * Prisma: `tenant`/`subscription` mockados (o `withTenant` e o portão), os modelos do consumidor
 * pelo `prismaConsumidorFake` e as reservas pelo `prismaReservasFake` — os dois FILTRAM de verdade,
 * então "outro tenant com o mesmo e-mail fica de fora" é provado, não suposto.
 */
const { prismaMock } = vi.hoisted(() => ({ prismaMock: {} as Record<string, unknown> }));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
import { hashToken } from "../../shared/infra/tokens/tokenOpaco";
import { criarPrismaConsumidorFake } from "./services/consumidor/prismaConsumidorFake";
import { criarPrismaReservasFake } from "./services/consumidor/prismaReservasFake";
import { ConfirmarReservaService } from "./services/reservas/ConfirmarReservaService";
import type { CanalNotificacao } from "../../shared/infra/email/CanalNotificacao";
import { reiniciarLimitadoresPublicosParaTestes } from "./http/rateLimitPublico";

const canal: CanalNotificacao = { tipo: "email", enviar: vi.fn(async () => {}) };
container.registerInstance("CanalNotificacao", canal);
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();
const BASE = "/modules/agendamento/public/demo";
const EMAIL = "ana@exemplo.com";
const DIA = 86_400_000;
const em = (dias: number) => new Date(Date.now() + dias * DIA);

let consumidor: ReturnType<typeof criarPrismaConsumidorFake>;
let reservas: ReturnType<typeof criarPrismaReservasFake>;
const tenantFindUnique = vi.fn();
const subscriptionFindUnique = vi.fn();

const ASSINATURA_ATIVA = {
  status: "ativa",
  trialEndsAt: null,
  fimDoPeriodo: new Date(Date.now() + 30 * DIA),
  cancelaNoFimDoPeriodo: false,
  pagamentoPendente: false,
  planoKey: "essencial"
};
/** Cancelada há 5 dias: acesso cortado (402 no portão padrão), carve-out de 90 dias ativa. */
const ASSINATURA_NA_CARVE_OUT = {
  ...ASSINATURA_ATIVA,
  status: "cancelada",
  fimDoPeriodo: new Date(Date.now() - 5 * DIA)
};

beforeEach(async () => {
  vi.clearAllMocks();
  consumidor = criarPrismaConsumidorFake();
  reservas = criarPrismaReservasFake();
  for (const k of Object.keys(prismaMock)) delete prismaMock[k];
  Object.assign(prismaMock, consumidor.prisma, reservas.prisma, {
    tenant: { findUnique: tenantFindUnique },
    subscription: { findUnique: subscriptionFindUnique },
    user: { findUnique: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn(async () => null) }
  });
  container.registerInstance("HoldStore", new HoldStoreMemoria());
  reservas.servicos.push({ id: "srv-corte", tenantId: "t1", nome: "Corte" });
  reservas.profissionais.push({ id: "pro-ze", tenantId: "t1", nome: "Zé" });

  tenantFindUnique.mockImplementation(async ({ where }: { where: { slug?: string; id?: string } }) => {
    if (where.slug === "demo" || where.id === "t1") return { id: "t1", slug: "demo", status: "ativo" };
    if (where.slug === "outro" || where.id === "t2") return { id: "t2", slug: "outro", status: "ativo" };
    if (where.slug === "suspenso") return { id: "t3", slug: "suspenso", status: "suspenso" };
    return null;
  });
  subscriptionFindUnique.mockResolvedValue(ASSINATURA_ATIVA);

  await reiniciarLimitadoresPublicosParaTestes();
});

/** Planta uma sessão válida (um "aparelho") e devolve o token em claro. */
function plantarSessao(tenantId: string, aparelho = "a", email = EMAIL) {
  const token = aparelho.repeat(43).slice(0, 43);
  const consumidorId = `c-${tenantId}-${email}`;
  if (!consumidor.consumidores.some((c) => c.id === consumidorId)) {
    consumidor.consumidores.push({
      id: consumidorId,
      tenantId,
      email,
      nome: null,
      telefone: null,
      criadoEm: new Date()
    });
  }
  consumidor.sessoes.push({
    id: `s-${tenantId}-${aparelho}`,
    tenantId,
    consumidorId,
    tokenHash: hashToken(token),
    expiraEm: new Date(Date.now() + DIA),
    renovadaEm: new Date(),
    criadoEm: new Date()
  });
  return token;
}

const cookie = (token: string) => `aurea.consumidor=${token}`;
const lista = (token?: string, query = "secao=proximas", base = BASE) => {
  const r = request(app).get(`${base}/consumidor/reservas?${query}`);
  return token ? r.set(CABECALHO_PROPRIO).set("Cookie", cookie(token)) : r;
};
const abrir = (id: string, token?: string) => {
  const r = request(app).get(`${BASE}/consumidor/reservas/${id}`);
  return token ? r.set(CABECALHO_PROPRIO).set("Cookie", cookie(token)) : r;
};

describe("GET /consumidor/reservas (0024)", () => {
  it("sem cookie → 401 CONSUMIDOR_SEM_SESSAO, com no-store", async () => {
    const res = await lista();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("CONSUMIDOR_SEM_SESSAO");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("cookie FORJADO com a sessão de OUTRO estabelecimento → 401, nunca a lista do outro (invariante 1)", async () => {
    // O header vai direto, ignorando o Path do cookie: é a comparação de tenant que barra.
    const doOutro = plantarSessao("t2");
    reservas.reserva({ tenantId: "t2", email: EMAIL, base: em(2) });
    const res = await lista(doOutro);
    expect(res.status).toBe(401);
  });

  it("com sessão → 200 com EXATAMENTE { itens, temMais }, sem token nem dado pessoal no JSON", async () => {
    const token = plantarSessao("t1");
    const minha = reservas.reserva({ tenantId: "t1", email: EMAIL, base: em(2) });
    const res = await lista(token);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(res.body).sort()).toEqual(["itens", "temMais"]);
    expect(res.body.itens.map((i: { id: string }) => i.id)).toEqual([minha.id]);
    for (const segredo of [minha.token, "Ana Souza", "+5511999998888", EMAIL, "t1"]) {
      expect(res.text).not.toContain(segredo);
    }
  });

  it("a reserva do MESMO e-mail em outro estabelecimento não aparece (invariante 1)", async () => {
    const token = plantarSessao("t1");
    reservas.reserva({ tenantId: "t2", email: EMAIL, base: em(2) });
    const res = await lista(token);
    expect(res.status).toBe(200);
    expect(res.body.itens).toEqual([]);
  });

  it("?email= de outra pessoa → 400 (query estrita), não troca o dono", async () => {
    const token = plantarSessao("t1");
    reservas.reserva({ tenantId: "t1", email: "vitima@exemplo.com", base: em(2) });
    const res = await lista(token, "secao=proximas&email=vitima%40exemplo.com");
    expect(res.status).toBe(400);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).not.toContain("vitima");
  });

  it("página e tamanho acima do teto → 400 (#97)", async () => {
    const token = plantarSessao("t1");
    expect((await lista(token, "secao=proximas&pagina=11")).status).toBe(400);
    expect((await lista(token, "secao=proximas&porPagina=51")).status).toBe(400);
    expect((await lista(token, "secao=todas")).status).toBe(400);
  });

  it("sem sessão, a query inválida também é 401 (resposta de anônimo uniforme)", async () => {
    expect((await lista(undefined, "secao=todas&email=x")).status).toBe(401);
  });

  it("assinatura vencida DENTRO da carve-out → 402 com no-store (portão padrão, Q4)", async () => {
    const token = plantarSessao("t1");
    subscriptionFindUnique.mockResolvedValue(ASSINATURA_NA_CARVE_OUT);
    const res = await lista(token);
    expect(res.status).toBe(402);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("estabelecimento suspenso → 404 do withTenant", async () => {
    const res = await lista(undefined, "secao=proximas", "/modules/agendamento/public/suspenso");
    expect(res.status).toBe(404);
  });
});

describe("GET /consumidor/reservas/:reservaId (0024)", () => {
  it("200 { token } só para a própria reserva, com no-store", async () => {
    const token = plantarSessao("t1");
    const minha = reservas.reserva({ tenantId: "t1", email: EMAIL, base: em(2) });
    const res = await abrir(minha.id, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ token: minha.token });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("reserva de outro e-mail no mesmo estabelecimento → 404 RESERVA_NOT_FOUND, com no-store", async () => {
    const token = plantarSessao("t1");
    const alheia = reservas.reserva({ tenantId: "t1", email: "outra@exemplo.com", base: em(2) });
    const res = await abrir(alheia.id, token);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).not.toContain(alheia.token);
  });

  it("reserva do mesmo e-mail em OUTRO estabelecimento → 404", async () => {
    const token = plantarSessao("t1");
    const deOutro = reservas.reserva({ tenantId: "t2", email: EMAIL, base: em(2) });
    expect((await abrir(deOutro.id, token)).status).toBe(404);
  });

  it("id que não é uuid → 400; sem sessão → 401", async () => {
    const token = plantarSessao("t1");
    expect((await abrir("..%2F..%2Ftoken", token)).status).toBe(400);
    const minha = reservas.reserva({ tenantId: "t1", email: EMAIL, base: em(2) });
    expect((await abrir(minha.id)).status).toBe(401);
  });

  it("assinatura vencida dentro da carve-out → 402", async () => {
    const token = plantarSessao("t1");
    const minha = reservas.reserva({ tenantId: "t1", email: EMAIL, base: em(2) });
    subscriptionFindUnique.mockResolvedValue(ASSINATURA_NA_CARVE_OUT);
    expect((await abrir(minha.id, token)).status).toBe(402);
  });
});

describe("Sair em todos os aparelhos (0024, C14 — S1 do invariantes-guard)", () => {
  it("o Sair no celular derruba o notebook: a lista e a sessão viram anônimas lá", async () => {
    const celular = plantarSessao("t1", "c");
    const notebook = plantarSessao("t1", "n");
    // O mesmo e-mail em outro estabelecimento é outro consumidor: não é tocado.
    const outroLugar = plantarSessao("t2", "o");

    expect((await lista(notebook)).status).toBe(200);
    const sair = await request(app)
      .post(`${BASE}/consumidor/sair`)
      .set(CABECALHO_PROPRIO).set("Cookie", cookie(celular))
      .send({});
    expect(sair.status).toBe(204);

    expect((await lista(notebook)).status).toBe(401);
    const sessao = await request(app).get(`${BASE}/consumidor/sessao`).set(CABECALHO_PROPRIO).set("Cookie", cookie(notebook));
    expect(sessao.body).toEqual({ consumidor: null });
    expect(consumidor.sessoes.map((s) => s.id)).toEqual(["s-t2-o"]);
    expect(outroLugar).toBeTruthy();
  });
});

describe("Sem cache nas rotas com dado de uma pessoa (0024, N1)", () => {
  it("GET /consumidor/sessao e GET /reservas/token/:token saem com no-store", async () => {
    const sessao = await request(app).get(`${BASE}/consumidor/sessao`);
    expect(sessao.headers["cache-control"]).toBe("no-store");
    // Token no formato certo e inexistente: 404 limpo, e o cabeçalho sai mesmo no erro.
    const token = await request(app).get(`${BASE}/reservas/token/${"Z".repeat(32)}`);
    expect(token.status).toBe(404);
    expect(token.headers["cache-control"]).toBe("no-store");
  });
});

describe("Confirmar anônimo grava o e-mail em minúsculas (0024, C11)", () => {
  it("o e-mail chega ao serviço aparado e em minúsculas", async () => {
    const spy = vi
      .spyOn(ConfirmarReservaService.prototype, "execute")
      .mockResolvedValue({ token: "t" } as never);
    await request(app)
      .post(`${BASE}/reservas/33333333-3333-3333-3333-333333333333/confirmar`)
      .send({
        nome: "Ana Souza",
        telefone: "+5511999998888",
        email: "  Ana@Exemplo.COM ",
        segredoHold: "A".repeat(32)
      });
    expect(spy.mock.calls[0]![0].email).toBe(EMAIL);
    spy.mockRestore();
  });
});
