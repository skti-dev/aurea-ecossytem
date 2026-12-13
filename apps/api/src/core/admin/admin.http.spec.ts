import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { MAX_PAGINA_ADMIN } from "@aurea/contracts";

/**
 * Teste HTTP da ÁREA ADMINISTRATIVA (0008), exercendo a cadeia REAL
 * `503 → rate-limit → zod → ensureAdmin → serviço`.
 *
 * ⚠️ Esta é a superfície que cruza tenants **de propósito**, então todo teste de isolamento aqui
 * vale dobrado. O que os blocos travam, em ordem de importância:
 *
 * 1. **As duas direções da separação de credencial** — token de lojista não abre `/admin`, token
 *    de admin não abre o painel. É a decisão D8 (segredos distintos) virando fato verificado.
 * 2. **A sessão não é cookie** (D1) — nenhum `Set-Cookie` em desfecho nenhum.
 * 3. **O segundo fator é obrigatório de fato** — nenhuma rota emite sessão sem ele, e um
 *    `desafioToken` não é sessão.
 * 4. **As projeções fechadas** — o que não está no contrato não sai da api.
 * 5. **A escrita é transacional e auditada**, inclusive quando não tem efeito.
 */

const { prismaMock } = vi.hoisted(() => {
  const tx = {
    tenant: { update: vi.fn() },
    auditoriaAdmin: { create: vi.fn() },
    platformAdmin: { update: vi.fn() },
    codigoRecuperacaoAdmin: { deleteMany: vi.fn(), createMany: vi.fn() },
    // agendamento/0041 (#108): a porta da alavanca apaga as sessões do consumidor na transação.
    sessaoConsumidor: { deleteMany: vi.fn() }
  };
  return {
    prismaMock: {
      __tx: tx,
      platformAdmin: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
      codigoRecuperacaoAdmin: { deleteMany: vi.fn(), createMany: vi.fn() },
      auditoriaAdmin: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
      tenant: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
      user: { findUnique: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
      subscription: { findMany: vi.fn(), findUnique: vi.fn() },
      // core/0043 (#133): a L2 lê a conta de recebimento do tenant do path.
      contaRecebimento: { findUnique: vi.fn() },
      reserva: { count: vi.fn() },
      sessaoConsumidor: { deleteMany: vi.fn() },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      $transaction: vi.fn(async (cb: (t: typeof tx) => any) => cb(tx))
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

/** core/0043: a E2 só pergunta ao Stripe quando a cobrança está configurada. O resto do módulo é o real. */
const { stripeConfigurado } = vi.hoisted(() => ({ stripeConfigurado: { valor: true } }));
vi.mock("../../shared/infra/stripe/StripeClient", async (original) => ({
  ...(await original<typeof import("../../shared/infra/stripe/StripeClient")>()),
  cobrancaConfigurada: () => stripeConfigurado.valor
}));

import { createApp } from "../../app";
import { container } from "../../container";
import { env } from "../../env";
import { ConvergirCobrancaDoTenantService } from "../billing/services/ConvergirCobrancaDoTenantService";
import { RessincronizarAssinaturaService } from "../billing/services/RessincronizarAssinaturaService";
import { AvisarStatusTenantService } from "../tenants/services/AvisarStatusTenantService";
import { gerarCodigoTotp, gerarSegredoTotp } from "../../shared/infra/totp/totp";
import { cifrar } from "../../shared/infra/cripto/cifraSimetrica";
import { hashToken } from "../../shared/infra/tokens/tokenOpaco";
import { ADMIN, adminDaSessao, tokenDeAdmin } from "../../shared/testing/sessaoAdmin";
import { tokenDeSessao } from "../../shared/testing/sessao";

/**
 * core/0035: a convergência (Stripe) e o aviso (e-mail) entram como dublês no container. O que eles fazem
 * por dentro é coberto nos specs deles; aqui interessa o CONTRATO da alavanca com eles — quando chama, com
 * o quê, e o que acontece com a resposta quando o Stripe falha. E o teste não depende da chave do Stripe
 * no `.env` da máquina (C5 do critique).
 */
const convergirMock = { execute: vi.fn() };
const avisarMock = { execute: vi.fn() };
container.registerInstance(ConvergirCobrancaDoTenantService, convergirMock as never);
container.registerInstance(AvisarStatusTenantService, avisarMock as never);
/** core/0043: o serviço da 0013 é coberto no spec dele; aqui interessa o contrato da E2 com ele. */
const ressincronizarMock = { execute: vi.fn() };
container.registerInstance(RessincronizarAssinaturaService, ressincronizarMock as never);

const app = createApp();
const SEGREDO_ADMIN = env.ADMIN_JWT_SECRET!;
const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const OUTRO_TENANT = "22222222-2222-2222-2222-222222222222";

/** Bearer de admin válido, com a linha do banco coerente. */
function comAdmin(overrides: Parameters<typeof adminDaSessao>[0] = {}) {
  prismaMock.platformAdmin.findUnique.mockResolvedValue(adminDaSessao(overrides));
  return `Bearer ${tokenDeAdmin(SEGREDO_ADMIN)}`;
}

const ROTAS_PROTEGIDAS: Array<["get" | "post", string]> = [
  ["get", "/admin/tenants"],
  ["get", `/admin/tenants/${TENANT_ID}`],
  ["get", "/admin/resumo"],
  ["get", "/admin/auditoria"],
  ["post", `/admin/tenants/${TENANT_ID}/suspender`],
  ["post", `/admin/tenants/${TENANT_ID}/reativar`],
  ["post", `/admin/tenants/${TENANT_ID}/ressincronizar`],
  // core/0044: as cinco de gestão de contas (testadas a fundo em `contas.http.spec.ts`).
  ["get", "/admin/admins"],
  ["post", "/admin/admins"],
  ["post", "/admin/admins/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/senha"],
  ["post", "/admin/admins/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/desativar"],
  ["post", "/admin/admins/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/reativar"]
];

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tenant.findMany.mockResolvedValue([]);
  prismaMock.tenant.count.mockResolvedValue(0);
  prismaMock.tenant.groupBy.mockResolvedValue([]);
  prismaMock.subscription.findMany.mockResolvedValue([]);
  prismaMock.reserva.count.mockResolvedValue(0);
  prismaMock.auditoriaAdmin.findMany.mockResolvedValue([]);
  prismaMock.auditoriaAdmin.count.mockResolvedValue(0);
  prismaMock.contaRecebimento.findUnique.mockResolvedValue(null);
  stripeConfigurado.valor = true;
});

// ---------------------------------------------------------------------------

describe("[0008] separação de credencial — as DUAS direções", () => {
  it("token do LOJISTA não abre nenhuma rota de /admin", async () => {
    // ⚠️ Ele morre no `jwt.verify`, não numa comparação de claim: os segredos são distintos
    // (decisão D8). É por isso que o `exigeConfiguracaoAdmin` recusa a superfície inteira quando
    // alguém configura os dois iguais.
    const doPainel = `Bearer ${tokenDeSessao()}`;

    for (const [metodo, rota] of ROTAS_PROTEGIDAS) {
      const req = metodo === "get" ? request(app).get(rota) : request(app).post(rota);
      const res = await req.set("authorization", doPainel).send({ motivo: "tentativa" });

      expect(res.status, `${metodo} ${rota}`).toBe(401);
    }
  });

  it("token de ADMIN não abre rota privada do painel", async () => {
    // O caminho inverso: a sessão de admin não vira sessão de assinante. Duas camadas — segredo
    // diferente e, se um dia coincidirem, `user.findUnique(sub)` não acha o admin na tabela de
    // usuários.
    prismaMock.user.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .get("/auth/me")
      .set("authorization", `Bearer ${tokenDeAdmin(SEGREDO_ADMIN)}`);

    expect(res.status).toBe(401);
  });

  it("sem token: 401 em todas as protegidas", async () => {
    const res = await request(app).get("/admin/tenants");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("um `desafioToken` NÃO é sessão — senão o TOTP viraria decoração", async () => {
    // Sem a checagem de `typ`, bastaria parar no meio do login e usar o que veio na resposta.
    prismaMock.platformAdmin.findUnique.mockResolvedValue(adminDaSessao());
    const desafio = tokenDeAdmin(SEGREDO_ADMIN, { typ: "desafio" });

    const res = await request(app).get("/admin/tenants").set("authorization", `Bearer ${desafio}`);

    expect(res.status).toBe(401);
  });

  it("admin DESATIVADO perde a sessão na requisição seguinte", async () => {
    const res = await request(app)
      .get("/admin/tenants")
      .set("authorization", comAdmin({ ativo: false }));

    expect(res.status).toBe(401);
  });

  it("senha trocada depois do token emitido revoga a sessão", async () => {
    // É o caminho do quebra-vidro: `scripts/admin.ts senha` carimba `senhaAlteradaEm` e derruba
    // as sessões abertas daquele admin.
    const res = await request(app)
      .get("/admin/tenants")
      .set("authorization", comAdmin({ senhaAlteradaEm: new Date(Date.now() + 60_000) }));

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("SESSAO_REVOGADA");
  });

  it("token sem `iat` é FAIL-CLOSED", async () => {
    prismaMock.platformAdmin.findUnique.mockResolvedValue(adminDaSessao());
    const semIat = jwt.sign({ typ: "admin" }, SEGREDO_ADMIN, {
      subject: ADMIN.id,
      noTimestamp: true
    });

    const res = await request(app).get("/admin/tenants").set("authorization", `Bearer ${semIat}`);

    expect(res.status).toBe(401);
  });

  it("NENHUMA resposta de /admin traz Set-Cookie — nem no sucesso, nem no erro", async () => {
    // ⚠️ Decisão D1. É a metade *bearer* que fecha o raio do XSS no painel: o navegador anexa
    // cookie pelo DESTINO da requisição, mas não anexa `Authorization` sozinho.
    const respostas = [
      await request(app).post("/admin/login").send({ email: "x@y.co", senha: "errada" }),
      await request(app).get("/admin/tenants").set("authorization", comAdmin()),
      await request(app).get("/admin/tenants")
    ];

    for (const res of respostas) {
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------

describe("[0008] login do admin — nenhuma sessão sem o segundo fator", () => {
  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});
  });

  it("e-mail inexistente e senha errada dão a MESMA resposta", async () => {
    prismaMock.platformAdmin.findUnique.mockResolvedValue(null);
    const semConta = await request(app)
      .post("/admin/login")
      .send({ email: "naoexiste@x.co", senha: "qualquer" });

    prismaMock.platformAdmin.findUnique.mockResolvedValue({
      ...adminDaSessao(),
      senhaHash: "$2a$10$hashfalsohashfalsohashfalso",
      totpAtivadoEm: new Date(),
      totpSecretCifrado: "x"
    });
    const senhaErrada = await request(app)
      .post("/admin/login")
      .send({ email: ADMIN.email, senha: "errada" });

    expect(semConta.status).toBe(senhaErrada.status);
    expect(semConta.body).toEqual(senhaErrada.body);
  });

  it("login com e-mail INEXISTENTE grava auditoria com `adminId: null`", async () => {
    // ⚠️ Achado CR1 do `critique.md`: é o evento que mais importa numa trilha de administração —
    // a assinatura de alguém varrendo o login da plataforma com endereços chutados. Com a coluna
    // `NOT NULL` ele não teria onde ser gravado.
    prismaMock.platformAdmin.findUnique.mockResolvedValue(null);

    await request(app).post("/admin/login").send({ email: "Sonda@X.CO", senha: "q" });

    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        adminId: null,
        // Normalizado, porque a coluna passa a receber string arbitrária de anônimo.
        adminEmail: "sonda@x.co",
        acao: "admin.login",
        resultado: "recusado"
      })
    });
  });

  it("400 com e-mail inválido (validação forte antes de qualquer bcrypt)", async () => {
    const res = await request(app).post("/admin/login").send({ email: "nao-e-email", senha: "x" });
    expect(res.status).toBe(400);
  });

  it("tem rate-limit por IP", async () => {
    prismaMock.platformAdmin.findUnique.mockResolvedValue(null);
    for (let i = 0; i < 5; i++) {
      await request(app).post("/admin/login").send({ email: "a@b.co", senha: "x" });
    }
    const res = await request(app).post("/admin/login").send({ email: "a@b.co", senha: "x" });

    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------

describe("[0008] segundo fator", () => {
  const segredo = gerarSegredoTotp();

  function comTotpAtivo(overrides: Record<string, unknown> = {}) {
    prismaMock.platformAdmin.findUnique.mockResolvedValue({
      ...adminDaSessao(),
      senhaHash: "x",
      totpAtivadoEm: new Date(),
      totpSecretCifrado: cifrar(segredo, env.ADMIN_TOTP_KEY!),
      falhasTotp: 0,
      bloqueadoAte: null,
      ...overrides
    });
  }

  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.platformAdmin.update.mockResolvedValue({});
    // core/0022: a reserva da tentativa é um `updateMany` condicional — `count: 1` = havia vaga.
    // O bloqueio no teto é outro `updateMany`; `count: 0` = o contador não chegou ao teto.
    prismaMock.platformAdmin.updateMany
      .mockReset()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
  });

  it("código correto emite sessão, e o token vem no CORPO", async () => {
    comTotpAtivo();
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: desafio, codigo: gerarCodigoTotp(segredo, new Date()) });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("código errado NÃO emite sessão e incrementa o contador POR CONTA", async () => {
    // ⚠️ `increment` condicional ANTES de conferir (core/0022, D8): duas tentativas simultâneas
    // não podem ambas ler 4 e passar, que é como um teto vira decorativo (achado A1 da 0022,
    // mesma lição do A1 da 0006). Os testes de concorrência estão em `segundoFator.http.spec.ts`.
    comTotpAtivo();
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: desafio, codigo: "000000" });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    expect(prismaMock.platformAdmin.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: ADMIN.id, falhasTotp: { lt: 5 } }),
        data: { falhasTotp: { increment: 1 } }
      })
    );
  });

  it("na 5ª falha a CONTA é bloqueada — é isto que fecha o TOTP, não o limite por IP", async () => {
    // São 10^6 combinações numa janela de 30s e rotacionar IP é barato. O rate-limit por IP
    // existe para custo; quem fecha é este contador, preso à conta (decisão D9).
    comTotpAtivo();
    // Reserva aceita (a 5ª) e, depois do erro, o bloqueio no teto aplicado.
    prismaMock.platformAdmin.updateMany.mockReset().mockResolvedValue({ count: 1 });
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: desafio, codigo: "000000" });

    expect(prismaMock.platformAdmin.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bloqueadoAte: expect.any(Date) }) })
    );
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ acao: "admin.bloqueado" })
    });
  });

  it("conta BLOQUEADA recusa antes de tocar na chave de cifra", async () => {
    comTotpAtivo({ bloqueadoAte: new Date(Date.now() + 60_000) });
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: desafio, codigo: gerarCodigoTotp(segredo, new Date()) });

    expect(res.status).toBe(429);
    expect(res.body.code).toBe("ADMIN_BLOQUEADO");
  });

  it("admin DESATIVADO durante a janela do desafio não conclui o login", async () => {
    // ⚠️ Achado A5 do `invariantes-guard`. A sessão morreria na primeira requisição de qualquer
    // forma — mas a TRILHA ficaria com um `admin.login.totp` bem-sucedido de uma conta morta, e a
    // trilha é o produto aqui.
    comTotpAtivo({ ativo: false });
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: desafio, codigo: gerarCodigoTotp(segredo, new Date()) });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
  });

  it("desafio assinado com o segredo do ASSINANTE não vale", async () => {
    comTotpAtivo();
    const forjado = jwt.sign({ typ: "desafio" }, env.JWT_SECRET, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: forjado, codigo: gerarCodigoTotp(segredo, new Date()) });

    expect(res.status).toBe(401);
  });

  it("código com formato inválido é recusado pelo zod, não vira 500", async () => {
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });
    const res = await request(app)
      .post("/admin/login/totp")
      .send({ desafioToken: desafio, codigo: "abc" });

    expect(res.status).toBe(400);
  });
});

describe("[0008] códigos de recuperação", () => {
  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});
    // Configurado AQUI, e não herdado do bloco anterior (CR3 da 0022): `vi.clearAllMocks` não
    // desfaz `mockResolvedValue`, e o teste passaria ou quebraria conforme a ordem dos blocos.
    prismaMock.platformAdmin.update.mockResolvedValue({});
    prismaMock.__tx.platformAdmin.update.mockResolvedValue({});
    prismaMock.platformAdmin.updateMany
      .mockReset()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
    prismaMock.platformAdmin.findUnique.mockResolvedValue({
      ...adminDaSessao(),
      senhaHash: "x",
      totpAtivadoEm: new Date(),
      totpSecretCifrado: "x",
      falhasTotp: 0,
      bloqueadoAte: null
    });
  });

  it("uso ÚNICO: a deleção é condicional e mora na transação que emite a sessão", async () => {
    prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany.mockResolvedValue({ count: 1 });
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/recuperacao")
      .send({ desafioToken: desafio, codigo: "codigo-de-recuperacao-1" });

    expect(res.status).toBe(200);
    expect(prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany).toHaveBeenCalledWith({
      where: { adminId: ADMIN.id, codigoHash: hashToken("codigo-de-recuperacao-1") }
    });
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ acao: "admin.login.recuperacao" })
    });
  });

  it("segundo uso do mesmo código falha — e nenhuma sessão sai", async () => {
    prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany.mockResolvedValue({ count: 0 });
    const desafio = jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });

    const res = await request(app)
      .post("/admin/login/recuperacao")
      .send({ desafioToken: desafio, codigo: "ja-usado-antes-1234" });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------

describe("[0008] leituras cross-tenant — projeção fechada", () => {
  it("L1 não vaza campo fora da projeção", async () => {
    prismaMock.tenant.count.mockResolvedValue(1);
    prismaMock.tenant.findMany.mockResolvedValue([
      { id: TENANT_ID, nome: "Barbearia", slug: "barbearia", status: "ativo", createdAt: new Date() }
    ]);

    const res = await request(app).get("/admin/tenants").set("authorization", comAdmin());

    expect(res.status).toBe(200);
    const corpo = JSON.stringify(res.body);
    expect(corpo).not.toContain("senhaHash");
    expect(corpo).not.toContain("consumidor");
    expect(res.body.itens[0]).toEqual(
      expect.objectContaining({ id: TENANT_ID, nome: "Barbearia", slug: "barbearia" })
    );
  });

  it("L1 faz DUAS consultas de assinatura? Não — uma só, independente do tamanho da página", async () => {
    // Chamar `EntitlementsService.situacao()` por tenant seria N consultas para uma tela.
    prismaMock.tenant.count.mockResolvedValue(3);
    prismaMock.tenant.findMany.mockResolvedValue(
      ["a", "b", "c"].map((n) => ({
        id: `${n}${TENANT_ID.slice(1)}`,
        nome: n,
        slug: n,
        status: "ativo",
        createdAt: new Date()
      }))
    );

    await request(app).get("/admin/tenants").set("authorization", comAdmin());

    expect(prismaMock.subscription.findMany).toHaveBeenCalledTimes(1);
  });

  it("🔴 L2 filtra o owner por `tenantId` — sem isso mostraria o dono de OUTRO estabelecimento", async () => {
    // ⚠️ Achado A1 do `invariantes-guard`. Cruzar tenants é a exceção; consultar sem `tenantId`
    // nunca foi. Sem o filtro, o `findFirst` devolve o primeiro owner da tabela inteira e a tela
    // o rotula como dono deste — o admin liga para a pessoa errada, ou suspende com base nela.
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: TENANT_ID,
      nome: "Barbearia",
      slug: "barbearia",
      status: "ativo",
      createdAt: new Date(),
      stripeCustomerId: null
    });
    prismaMock.user.count.mockResolvedValue(2);
    prismaMock.user.findFirst.mockResolvedValue({ nome: "Zé", email: "ze@b.co" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    await request(app).get(`/admin/tenants/${TENANT_ID}`).set("authorization", comAdmin());

    expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: TENANT_ID, role: "owner" } })
    );
    expect(prismaMock.user.count).toHaveBeenCalledWith({ where: { tenantId: TENANT_ID } });
  });

  it("L2 mostra se a cobrança está pausada (core/0035), lido da linha do tenant", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: TENANT_ID,
      nome: "Barbearia",
      slug: "barbearia",
      status: "suspenso",
      createdAt: new Date(),
      stripeCustomerId: "cus_1"
    });
    prismaMock.user.count.mockResolvedValue(1);
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: new Date(Date.now() + 86400000),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      cobrancaPausada: true,
      planoKey: "basico"
    });

    const res = await request(app).get(`/admin/tenants/${TENANT_ID}`).set("authorization", comAdmin());

    expect(res.status).toBe(200);
    expect(res.body.cobranca.cobrancaPausada).toBe(true);
    expect(prismaMock.subscription.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId_moduleKey: { tenantId: TENANT_ID, moduleKey: "agendamento" } }
      })
    );
  });

  it("L3 devolve SÓ números", async () => {
    prismaMock.tenant.groupBy.mockResolvedValue([
      { status: "ativo", _count: { _all: 3 } },
      { status: "suspenso", _count: { _all: 1 } }
    ]);
    prismaMock.reserva.count.mockResolvedValue(42);

    const res = await request(app).get("/admin/resumo").set("authorization", comAdmin());

    expect(res.status).toBe(200);
    const numeros = [
      res.body.tenantsAtivos,
      res.body.tenantsSuspensos,
      res.body.reservas30d,
      ...Object.values(res.body.assinaturasPorEstado as Record<string, unknown>)
    ];
    expect(numeros.every((v) => typeof v === "number")).toBe(true);
  });

  it("L3 conta reservas SEM tenantId — é a exceção declarada, e é `count`", async () => {
    await request(app).get("/admin/resumo").set("authorization", comAdmin());

    const chamada = prismaMock.reserva.count.mock.calls[0]?.[0] as
      | { where?: Record<string, unknown> }
      | undefined;
    expect(chamada?.where).toEqual({ createdAt: { gte: expect.any(Date) } });
  });

  it("a paginação tem teto — sem ele a leitura cross-tenant vira dump da base", async () => {
    const res = await request(app)
      .get("/admin/tenants?porPagina=999999")
      .set("authorization", comAdmin());

    expect(res.status).toBe(400);
  });

  it("[0019] a página também tem teto, nas duas leituras paginadas, antes do serviço", async () => {
    // Sem teto, `pagina` vira um `skip` que o Prisma recusa (500) ou um OFFSET sem limite.
    const tenants = await request(app)
      .get(`/admin/tenants?pagina=${MAX_PAGINA_ADMIN + 1}`)
      .set("authorization", comAdmin());
    const trilha = await request(app)
      .get("/admin/auditoria?pagina=1e20")
      .set("authorization", comAdmin());

    for (const res of [tenants, trilha]) {
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
    }
    expect(prismaMock.tenant.findMany).not.toHaveBeenCalled();
    expect(prismaMock.tenant.count).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.findMany).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.count).not.toHaveBeenCalled();
  });

  it("o log de leitura NÃO registra escrita — senão ele mentiria sobre o que é", async () => {
    // As escritas já vão para a TABELA de auditoria, que é fonte de verdade. Descoberto
    // rodando o fluxo de verdade contra a api: `suspender` aparecia no log como
    // `"evento":"admin.leitura"`.
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });
    prismaMock.__tx.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.__tx.tenant.update.mockResolvedValue({});
    const espia = vi.spyOn(console, "info").mockImplementation(() => {});

    await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "fraude confirmada", categoria: "termos" });
    await new Promise((r) => setImmediate(r));

    const leituras = espia.mock.calls.filter((c) => String(c[0]).includes("admin.leitura"));
    expect(leituras).toEqual([]);
    espia.mockRestore();
  });

  it("o log de leitura REGISTRA as leituras, com quem e sobre qual tenant", async () => {
    const espia = vi.spyOn(console, "info").mockImplementation(() => {});

    await request(app).get("/admin/tenants").set("authorization", comAdmin());
    await new Promise((r) => setImmediate(r));

    const linha = espia.mock.calls
      .map((c) => String(c[0]))
      .find((l) => l.includes("admin.leitura"));
    expect(linha).toBeDefined();
    expect(JSON.parse(linha!)).toEqual(
      expect.objectContaining({ adminId: ADMIN.id, rota: "/admin/tenants", status: 200 })
    );
    espia.mockRestore();
  });

  it("L4 filtra a trilha por tenant como ALVO", async () => {
    await request(app)
      .get(`/admin/auditoria?tenantId=${TENANT_ID}`)
      .set("authorization", comAdmin());

    expect(prismaMock.auditoriaAdmin.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: TENANT_ID } })
    );
  });
});

// ---------------------------------------------------------------------------

describe("[0008] a alavanca — suspender e reativar", () => {
  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.__tx.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.__tx.tenant.update.mockResolvedValue({});
    convergirMock.execute.mockReset().mockResolvedValue("pausada");
    avisarMock.execute.mockReset();
  });

  it("suspende e grava a trilha na MESMA transação", async () => {
    // ⚠️ Não pode existir desfecho em que o estabelecimento foi cortado e a trilha não
    // registrou — é a única propriedade que faz a trilha valer alguma coisa.
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "fraude confirmada", categoria: "termos" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      tenantId: TENANT_ID,
      status: "suspenso",
      semEfeito: false,
      cobranca: "pausada"
    });
    expect(prismaMock.__tx.tenant.update).toHaveBeenCalledWith({
      where: { id: TENANT_ID },
      data: { status: "suspenso" }
    });
    expect(prismaMock.__tx.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        adminId: ADMIN.id,
        acao: "tenant.suspenso",
        resultado: "aplicado",
        tenantId: TENANT_ID,
        motivo: "fraude confirmada",
        categoria: "termos"
      })
    });
    // A trilha NÃO foi gravada fora da transação.
    expect(prismaMock.auditoriaAdmin.create).not.toHaveBeenCalled();
  });

  it("falha ao auditar DESFAZ a mudança de status", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });
    prismaMock.__tx.auditoriaAdmin.create.mockRejectedValue(new Error("banco fora"));

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "fraude confirmada", categoria: "termos" });

    expect(res.status).toBe(500);
    // Sem commit, nada de Stripe nem de e-mail (core/0035).
    expect(convergirMock.execute).not.toHaveBeenCalled();
    expect(avisarMock.execute).not.toHaveBeenCalled();
  });

  it("suspender quem já está suspenso NÃO é erro — mas é registrado como `sem_efeito`", async () => {
    // A tentativa repetida é um fato que a trilha guarda: ela diz algo sobre quem a fez. Forma
    // herdada do `StripeWebhookEvent` da 0005 (`aplicado | ignorado | …`).
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "de novo", categoria: "pendencia" });

    expect(res.status).toBe(200);
    expect(res.body.semEfeito).toBe(true);
    expect(prismaMock.__tx.tenant.update).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ resultado: "sem_efeito" })
    });
  });

  it("motivo é obrigatório — trilha sem razão responde metade da pergunta", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });

    const semMotivo = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({});
    const motivoVazio = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "  " });

    expect(semMotivo.status).toBe(400);
    expect(motivoVazio.status).toBe(400);
    expect(prismaMock.__tx.tenant.update).not.toHaveBeenCalled();
  });

  it("tenant inexistente: 404, e nada é gravado", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .post(`/admin/tenants/${OUTRO_TENANT}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "qualquer", categoria: "termos" });

    expect(res.status).toBe(404);
    expect(prismaMock.auditoriaAdmin.create).not.toHaveBeenCalled();
  });

  it("id que não é uuid é recusado pelo zod antes do serviço", async () => {
    const res = await request(app)
      .post("/admin/tenants/nao-e-uuid/suspender")
      .set("authorization", comAdmin())
      .send({ motivo: "qualquer", categoria: "termos" });

    expect(res.status).toBe(400);
    expect(prismaMock.tenant.findUnique).not.toHaveBeenCalled();
  });

  it("reativar volta o status e usa a ação própria na trilha", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/reativar`)
      .set("authorization", comAdmin())
      .send({ motivo: "revisado, era falso positivo" });

    expect(res.status).toBe(200);
    expect(prismaMock.__tx.tenant.update).toHaveBeenCalledWith({
      where: { id: TENANT_ID },
      data: { status: "ativo" }
    });
    expect(prismaMock.__tx.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ acao: "tenant.reativado", categoria: null })
    });
  });
});

// ---------------------------------------------------------------------------

describe("[agendamento/0041] a alavanca apaga as sessões do consumidor (#108)", () => {
  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockReset().mockResolvedValue({});
    prismaMock.__tx.auditoriaAdmin.create.mockReset().mockResolvedValue({});
    prismaMock.__tx.tenant.update.mockReset().mockResolvedValue({});
    prismaMock.__tx.sessaoConsumidor.deleteMany.mockReset().mockResolvedValue({ count: 3 });
    prismaMock.sessaoConsumidor.deleteMany.mockReset().mockResolvedValue({ count: 3 });
    convergirMock.execute.mockReset().mockResolvedValue("pausada");
    avisarMock.execute.mockReset();
  });

  const alterar = (acao: "suspender" | "reativar", corpo: Record<string, unknown>) =>
    request(app).post(`/admin/tenants/${TENANT_ID}/${acao}`).set("authorization", comAdmin()).send(corpo);

  it("suspender apaga as sessões do tenant-alvo DENTRO da transação (C11), e a resposta não muda (C15)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });

    const res = await alterar("suspender", { motivo: "fraude confirmada", categoria: "termos" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ tenantId: TENANT_ID, status: "suspenso", semEfeito: false, cobranca: "pausada" });
    expect(prismaMock.__tx.sessaoConsumidor.deleteMany).toHaveBeenCalledWith({ where: { tenantId: TENANT_ID } });
    expect(prismaMock.sessaoConsumidor.deleteMany).not.toHaveBeenCalled();
  });

  it("falha ao apagar as sessões DESFAZ a suspensão: 500, sem auditoria, Stripe nem e-mail", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });
    prismaMock.__tx.sessaoConsumidor.deleteMany.mockRejectedValue(new Error("banco fora"));

    const res = await alterar("suspender", { motivo: "fraude confirmada", categoria: "termos" });

    expect(res.status).toBe(500);
    expect(prismaMock.__tx.auditoriaAdmin.create).not.toHaveBeenCalled();
    expect(convergirMock.execute).not.toHaveBeenCalled();
    expect(avisarMock.execute).not.toHaveBeenCalled();
  });

  it("reativar também apaga, na transação (C13: sobreviventes de antes do deploy ou da corrida do entrar)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await alterar("reativar", { motivo: "revisado" });

    expect(res.status).toBe(200);
    expect(prismaMock.__tx.sessaoConsumidor.deleteMany).toHaveBeenCalledWith({ where: { tenantId: TENANT_ID } });
  });

  it("suspender SEM efeito apaga com o cliente raiz, depois da auditoria (C12)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await alterar("suspender", { motivo: "de novo", categoria: "pendencia" });

    expect(res.status).toBe(200);
    expect(res.body.semEfeito).toBe(true);
    expect(prismaMock.sessaoConsumidor.deleteMany).toHaveBeenCalledWith({ where: { tenantId: TENANT_ID } });
    expect(prismaMock.auditoriaAdmin.create.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.sessaoConsumidor.deleteMany.mock.invocationCallOrder[0]!
    );
  });

  it("suspender sem efeito: falha nas sessões NÃO impede o reparo da cobrança (B1/G3)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });
    prismaMock.sessaoConsumidor.deleteMany.mockRejectedValue(new Error("banco fora"));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await alterar("suspender", { motivo: "de novo", categoria: "pendencia" });

    expect(res.status).toBe(200);
    expect(res.body.cobranca).toBe("pausada");
    expect(convergirMock.execute).toHaveBeenCalledWith(TENANT_ID);
    erro.mockRestore();
  });

  it("reativar SEM efeito não apaga nada", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });

    await alterar("reativar", { motivo: "já estava" });

    expect(prismaMock.sessaoConsumidor.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.__tx.sessaoConsumidor.deleteMany).not.toHaveBeenCalled();
  });
});

describe("[0035] a alavanca para a cobrança e avisa o dono", () => {
  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.__tx.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.__tx.tenant.update.mockResolvedValue({});
    convergirMock.execute.mockReset().mockResolvedValue("pausada");
    avisarMock.execute.mockReset();
  });

  function suspender(corpo: Record<string, unknown>) {
    return request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send(corpo);
  }

  it("suspender SEM categoria: 400 e nada gravado (D6)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });

    const res = await suspender({ motivo: "fraude confirmada" });

    expect(res.status).toBe(400);
    expect(prismaMock.__tx.tenant.update).not.toHaveBeenCalled();
    expect(convergirMock.execute).not.toHaveBeenCalled();
  });

  it("categoria fora do enum: 400", async () => {
    const res = await suspender({ motivo: "fraude confirmada", categoria: "fraude" });
    expect(res.status).toBe(400);
  });

  it("reativar COM categoria: 400 (corpo estrito)", async () => {
    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/reativar`)
      .set("authorization", comAdmin())
      .send({ motivo: "revisado", categoria: "termos" });

    expect(res.status).toBe(400);
  });

  it("efeito real: converge a cobrança DEPOIS do commit e avisa o dono com a categoria", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });
    const ordem: string[] = [];
    prismaMock.__tx.tenant.update.mockImplementation(async () => ordem.push("commit"));
    convergirMock.execute.mockImplementation(async () => {
      ordem.push("stripe");
      return "pausada";
    });

    const res = await suspender({ motivo: "pediu para pausar", categoria: "a_pedido" });

    expect(res.status).toBe(200);
    expect(ordem).toEqual(["commit", "stripe"]);
    expect(convergirMock.execute).toHaveBeenCalledWith(TENANT_ID);
    expect(avisarMock.execute).toHaveBeenCalledWith({
      tenantId: TENANT_ID,
      novoStatus: "suspenso",
      categoria: "a_pedido"
    });
  });

  it("Stripe fora: 200 com `cobranca: pendente`, e o status e a trilha VALERAM", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });
    convergirMock.execute.mockRejectedValue(new Error("stripe fora"));

    const res = await suspender({ motivo: "fraude confirmada", categoria: "termos" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({ status: "suspenso", semEfeito: false, cobranca: "pendente" })
    );
    expect(prismaMock.__tx.tenant.update).toHaveBeenCalled();
    expect(prismaMock.__tx.auditoriaAdmin.create).toHaveBeenCalled();
    expect(avisarMock.execute).toHaveBeenCalled();
    erro.mockRestore();
  });

  it("`semEfeito` TAMBÉM converge (repara o suspenso de antes da 0035), mas não avisa", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await suspender({ motivo: "de novo", categoria: "termos" });

    expect(res.body).toEqual(expect.objectContaining({ semEfeito: true, cobranca: "pausada" }));
    expect(convergirMock.execute).toHaveBeenCalledWith(TENANT_ID);
    expect(avisarMock.execute).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ resultado: "sem_efeito", categoria: "termos" })
    });
  });

  it("reativar retoma e avisa a volta", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });
    convergirMock.execute.mockResolvedValue("retomada");

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/reativar`)
      .set("authorization", comAdmin())
      .send({ motivo: "voltou" });

    expect(res.body.cobranca).toBe("retomada");
    expect(avisarMock.execute).toHaveBeenCalledWith({
      tenantId: TENANT_ID,
      novoStatus: "ativo",
      categoria: undefined
    });
  });
});


// ---------------------------------------------------------------------------
// core/0043 — pacote de polish da área administrativa
// ---------------------------------------------------------------------------

/** As chaves exatas do JSON. A api não passa a saída pelo zod: o teste é a trava do lado dela (G1). */
const CHAVES_L2 = [
  "assinatura",
  "cobranca",
  "criadoEm",
  "id",
  "nome",
  "owner",
  "recebimento",
  "slug",
  "status",
  "stripeCustomerId",
  "usuarios"
];
const CHAVES_COBRANCA = [
  "cancelaNoFimDoPeriodo",
  "cobrancaPausada",
  // core/0050 (#230): booleano derivado da linha — o id e o status cru nunca saem.
  "cobravelNoStripe",
  "fimDoPeriodo",
  "pagamentoPendente",
  "reconciliadoEm",
  "sincronizadoEm",
  "trialEndsAt"
];
const CHAVES_RECEBIMENTO = ["estado", "origem", "podeCobrar", "sincronizadoEm", "stripeContaId"];
const CHAVES_ITEM_TRILHA = [
  "acao",
  "adminEmail",
  "adminId",
  // core/0044: o alvo das ações de gestão de contas — coluna da própria trilha.
  "alvoAdminEmail",
  "categoria",
  "criadoEm",
  "id",
  "ip",
  "motivo",
  "resultado",
  "tenantId",
  "tenantNome"
];

function tenantNoBanco(status = "ativo") {
  prismaMock.tenant.findUnique.mockResolvedValue({
    id: TENANT_ID,
    nome: "Barbearia",
    slug: "barbearia",
    status,
    createdAt: new Date(),
    stripeCustomerId: "cus_1"
  });
  prismaMock.user.count.mockResolvedValue(1);
  prismaMock.user.findFirst.mockResolvedValue(null);
}

describe("[core/0043] L2 — carimbos da cobrança (#72) e conta de recebimento (#133)", () => {
  it("devolve os dois carimbos e, sem conta, `nao_conectada` — com as chaves EXATAS", async () => {
    tenantNoBanco();
    const sincronizado = new Date("2026-11-13T10:00:00.000Z");
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: new Date(Date.now() + 86400000),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      cobrancaPausada: false,
      planoKey: "basico",
      sincronizadoEm: sincronizado,
      reconciliadoEm: null
    });

    const res = await request(app).get(`/admin/tenants/${TENANT_ID}`).set("authorization", comAdmin());

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(CHAVES_L2);
    expect(Object.keys(res.body.cobranca).sort()).toEqual(CHAVES_COBRANCA);
    expect(res.body.cobranca.sincronizadoEm).toBe(sincronizado.toISOString());
    expect(res.body.cobranca.reconciliadoEm).toBeNull();
    expect(res.body.recebimento).toEqual({
      estado: "nao_conectada",
      podeCobrar: false,
      origem: null,
      stripeContaId: null,
      sincronizadoEm: null
    });
  });

  it("🔴 a conta é lida pelo tenant do PATH, com `select` explícito, e a verificação do titular não sai", async () => {
    tenantNoBanco();
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    // O mock devolve MAIS do que o `select` pede — como faria um `select` alargado por descuido. A
    // projeção literal da L2 é o que impede isso de chegar à rede.
    prismaMock.contaRecebimento.findUnique.mockResolvedValue({
      tenantId: TENANT_ID,
      stripeContaId: "acct_1",
      cadastroEnviado: true,
      cobrancasHabilitadas: true,
      repassesHabilitados: true,
      pixAtivo: true,
      recusada: false,
      pendenciasAbertas: 0,
      prazoPendencias: new Date(),
      desconectadaEm: null,
      semAcessoDesde: null,
      origem: "vinculada",
      sincronizadoEm: new Date("2026-11-12T08:00:00.000Z")
    });

    const res = await request(app).get(`/admin/tenants/${TENANT_ID}`).set("authorization", comAdmin());

    expect(res.status).toBe(200);
    expect(Object.keys(res.body.recebimento).sort()).toEqual(CHAVES_RECEBIMENTO);
    expect(res.body.recebimento).toEqual(
      expect.objectContaining({ estado: "ativa", podeCobrar: true, origem: "vinculada", stripeContaId: "acct_1" })
    );
    const corpo = JSON.stringify(res.body);
    for (const proibido of ["pendenciasAbertas", "prazoPendencias", "pixAtivo", "repassesHabilitados"]) {
      expect(corpo).not.toContain(proibido);
    }
    const consulta = prismaMock.contaRecebimento.findUnique.mock.calls[0]![0];
    expect(consulta.where).toEqual({ tenantId: TENANT_ID });
    expect(Object.keys(consulta.select).sort()).toEqual(
      [
        "cadastroEnviado",
        "cobrancasHabilitadas",
        "desconectadaEm",
        "origem",
        "pendenciasAbertas",
        "recusada",
        "semAcessoDesde",
        "sincronizadoEm",
        "stripeContaId"
      ].sort()
    );
  });
});

describe("[core/0043] L4 — o nome do alvo na trilha (#56)", () => {
  function linha(id: string, tenantId: string | null) {
    return {
      id,
      adminId: ADMIN.id,
      adminEmail: ADMIN.email,
      acao: "tenant.suspenso",
      tenantId,
      motivo: "m",
      categoria: null,
      alvoAdminEmail: null,
      resultado: "aplicado",
      ip: null,
      criadoEm: new Date()
    };
  }

  it("resolve os nomes da página numa consulta só, com os ids distintos — chaves exatas do item", async () => {
    prismaMock.auditoriaAdmin.count.mockResolvedValue(4);
    prismaMock.auditoriaAdmin.findMany.mockResolvedValue([
      linha("a1111111-1111-1111-1111-111111111111", TENANT_ID),
      linha("a2222222-2222-2222-2222-222222222222", OUTRO_TENANT),
      linha("a3333333-3333-3333-3333-333333333333", TENANT_ID),
      linha("a4444444-4444-4444-4444-444444444444", null)
    ]);
    prismaMock.tenant.findMany.mockResolvedValue([{ id: TENANT_ID, nome: "Barbearia" }]);

    const res = await request(app).get("/admin/auditoria").set("authorization", comAdmin());

    expect(res.status).toBe(200);
    expect(prismaMock.tenant.findMany).toHaveBeenCalledTimes(1);
    const consulta = prismaMock.tenant.findMany.mock.calls[0]![0];
    expect(consulta.select).toEqual({ id: true, nome: true });
    expect([...consulta.where.id.in].sort()).toEqual([TENANT_ID, OUTRO_TENANT].sort());
    expect(Object.keys(res.body.itens[0]).sort()).toEqual(CHAVES_ITEM_TRILHA);
    // O alvo que não voltou (não existe mais) e a linha sem alvo caem em `null`.
    expect(res.body.itens.map((i: { tenantNome: string | null }) => i.tenantNome)).toEqual([
      "Barbearia",
      null,
      "Barbearia",
      null
    ]);
  });

  it("página sem alvo, ou filtrada por tenant, não consulta `tenant`", async () => {
    prismaMock.auditoriaAdmin.findMany.mockResolvedValue([
      linha("a4444444-4444-4444-4444-444444444444", null)
    ]);
    await request(app).get("/admin/auditoria").set("authorization", comAdmin());
    expect(prismaMock.tenant.findMany).not.toHaveBeenCalled();

    prismaMock.auditoriaAdmin.findMany.mockResolvedValue([
      linha("a1111111-1111-1111-1111-111111111111", TENANT_ID)
    ]);
    const res = await request(app)
      .get(`/admin/auditoria?tenantId=${TENANT_ID}`)
      .set("authorization", comAdmin());
    expect(prismaMock.tenant.findMany).not.toHaveBeenCalled();
    expect(res.body.itens[0].tenantNome).toBeNull();
  });
});

describe("[core/0043] E2 — ressincronizar a assinatura com o Stripe (#72)", () => {
  const ROTA = `/admin/tenants/${TENANT_ID}/ressincronizar`;

  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.__tx.auditoriaAdmin.create.mockResolvedValue({});
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });
  });

  const ressincronizar = (corpo: unknown = { motivo: "lojista ligou sem acesso" }, rota = ROTA) =>
    request(app).post(rota).set("authorization", comAdmin()).send(corpo as object);

  /** A linha de auditoria gravada NA TRANSAÇÃO (`registrarNa`). */
  const naTransacao = () => prismaMock.__tx.auditoriaAdmin.create.mock.calls.map(([a]) => a.data);

  it("400: corpo vazio, chave extra e id que não é uuid — antes do serviço", async () => {
    expect((await ressincronizar({})).status).toBe(400);
    expect((await ressincronizar({ motivo: "ok ok", status: "ativa" })).status).toBe(400);
    expect((await ressincronizar({ motivo: "ok ok" }, "/admin/tenants/nao-uuid/ressincronizar")).status).toBe(400);
    expect(ressincronizarMock.execute).not.toHaveBeenCalled();
  });

  it("404 para tenant inexistente", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(null);
    const res = await ressincronizar();
    expect(res.status).toBe(404);
    expect(ressincronizarMock.execute).not.toHaveBeenCalled();
  });

  it("503 sem cobrança configurada — nada tentado, nada na trilha", async () => {
    stripeConfigurado.valor = false;
    const res = await ressincronizar();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("COBRANCA_INDISPONIVEL");
    expect(ressincronizarMock.execute).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.create).not.toHaveBeenCalled();
    expect(prismaMock.__tx.auditoriaAdmin.create).not.toHaveBeenCalled();
  });

  it("tenant suspenso não tem a assinatura mexida: `tenant_suspenso`, sem Stripe, `sem_efeito` na trilha", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await ressincronizar();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      tenantId: TENANT_ID,
      resultado: "tenant_suspenso",
      statusStripe: null,
      fimDoPeriodo: null
    });
    expect(ressincronizarMock.execute).not.toHaveBeenCalled();
    expect(naTransacao()).toEqual([
      expect.objectContaining({ acao: "tenant.assinatura_ressincronizada", resultado: "sem_efeito" })
    ]);
  });

  it("🔴 o alvo do billing é o tenant do PATH e o módulo do agendamento; `aplicado` vai à trilha com o motivo", async () => {
    const fim = new Date("2026-12-13T00:00:00.000Z");
    ressincronizarMock.execute.mockResolvedValue({ resultado: "aplicado", status: "active", fimDoPeriodo: fim });

    const res = await ressincronizar();

    expect(res.status).toBe(200);
    expect(ressincronizarMock.execute).toHaveBeenCalledWith({ tenantId: TENANT_ID, moduleKey: "agendamento" });
    expect(res.body).toEqual({
      tenantId: TENANT_ID,
      resultado: "aplicado",
      statusStripe: "active",
      fimDoPeriodo: fim.toISOString()
    });
    expect(naTransacao()).toEqual([
      expect.objectContaining({
        adminId: ADMIN.id,
        acao: "tenant.assinatura_ressincronizada",
        tenantId: TENANT_ID,
        motivo: "lojista ligou sem acesso",
        resultado: "aplicado"
      })
    ]);
  });

  it("`customer_divergente` é recusa na trilha (a 0013 recusa, nunca corrige)", async () => {
    ressincronizarMock.execute.mockResolvedValue({ resultado: "customer_divergente" });

    const res = await ressincronizar();

    expect(res.status).toBe(200);
    expect(res.body.resultado).toBe("customer_divergente");
    expect(naTransacao()).toEqual([expect.objectContaining({ resultado: "recusado" })]);
  });

  it("o Stripe falhou: 502 `COBRANCA_INDISPONIVEL` e a tentativa fica na trilha como `recusado`", async () => {
    const Stripe = (await import("stripe")).default;
    ressincronizarMock.execute.mockRejectedValue(
      new Stripe.errors.StripeConnectionError({ message: "sem rede", type: "api_connection_error" } as never)
    );
    const espia = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await ressincronizar();

    expect(res.status).toBe(502);
    expect(res.body.code).toBe("COBRANCA_INDISPONIVEL");
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ acao: "tenant.assinatura_ressincronizada", resultado: "recusado" })
    });
    espia.mockRestore();
  });

  it("(CR1) a auditoria falhou depois de `aplicado`: 500, nunca 200 com a linha sumida", async () => {
    ressincronizarMock.execute.mockResolvedValue({ resultado: "aplicado", status: "active", fimDoPeriodo: null });
    prismaMock.__tx.auditoriaAdmin.create.mockRejectedValue(new Error("banco caiu"));
    const espia = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await ressincronizar();

    expect(res.status).toBe(500);
    espia.mockRestore();
  });

  it("não é leitura: o log `admin.leitura` não a registra", async () => {
    ressincronizarMock.execute.mockResolvedValue({ resultado: "fora_de_ordem" });
    const espia = vi.spyOn(console, "info").mockImplementation(() => {});

    await ressincronizar();
    await new Promise((r) => setImmediate(r));

    expect(espia.mock.calls.filter((c) => String(c[0]).includes("admin.leitura"))).toEqual([]);
    espia.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// core/0050 — aplicar de novo a alavanca (#230)
// ---------------------------------------------------------------------------

describe("[core/0050] L2 — `cobravelNoStripe` segue o filtro da varredura, e o id não sai", () => {
  const ID_STRIPE = "sub_teste_0050";

  function linha(status: string, stripeSubscriptionId: string | null) {
    prismaMock.subscription.findUnique.mockResolvedValue({
      status,
      trialEndsAt: status === "trial" ? new Date(Date.now() + 86400000) : null,
      fimDoPeriodo: new Date(Date.now() + 86400000),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      cobrancaPausada: false,
      // O mock devolve o id — como o `select` da 0050 pede. É o que permite este teste pegar um spread.
      stripeSubscriptionId,
      planoKey: "basico",
      sincronizadoEm: null,
      reconciliadoEm: null
    });
  }

  it.each([
    ["ativa", ID_STRIPE, true],
    ["ativa", null, false], // o dev do #231: `ativa` sem id, nada a convergir
    ["trial", ID_STRIPE, false],
    ["cancelada", ID_STRIPE, false]
  ] as const)("status `%s` com id `%s` ⇒ %s, chaves exatas e corpo sem o id", async (status, id, esperado) => {
    tenantNoBanco("suspenso");
    linha(status, id);

    const res = await request(app).get(`/admin/tenants/${TENANT_ID}`).set("authorization", comAdmin());

    expect(res.status).toBe(200);
    expect(res.body.cobranca.cobravelNoStripe).toBe(esperado);
    expect(Object.keys(res.body).sort()).toEqual(CHAVES_L2);
    expect(Object.keys(res.body.cobranca).sort()).toEqual(CHAVES_COBRANCA);
    const corpo = JSON.stringify(res.body);
    expect(corpo).not.toContain("sub_");
    expect(corpo).not.toContain("stripeSubscriptionId");
  });

  it("a assinatura é lida pelo tenant do PATH, como antes", async () => {
    tenantNoBanco();
    linha("ativa", ID_STRIPE);

    await request(app).get(`/admin/tenants/${TENANT_ID}`).set("authorization", comAdmin());

    const consulta = prismaMock.subscription.findUnique.mock.calls.at(-1)![0];
    expect(consulta.where).toEqual({ tenantId_moduleKey: { tenantId: TENANT_ID, moduleKey: "agendamento" } });
    expect(consulta.select.stripeSubscriptionId).toBe(true);
  });
});

describe("[core/0050] a repetição nunca vira a ação oposta (C5)", () => {
  beforeEach(() => {
    prismaMock.auditoriaAdmin.create.mockReset().mockResolvedValue({});
    prismaMock.__tx.auditoriaAdmin.create.mockReset().mockResolvedValue({});
    prismaMock.__tx.tenant.update.mockReset().mockResolvedValue({});
    prismaMock.sessaoConsumidor.deleteMany.mockReset().mockResolvedValue({ count: 0 });
    prismaMock.__tx.sessaoConsumidor.deleteMany.mockReset().mockResolvedValue({ count: 0 });
    convergirMock.execute.mockReset().mockResolvedValue("pausada");
    avisarMock.execute.mockReset();
  });

  function nadaAconteceu() {
    expect(prismaMock.__tx.tenant.update).not.toHaveBeenCalled();
    expect(prismaMock.__tx.auditoriaAdmin.create).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.create).not.toHaveBeenCalled();
    expect(convergirMock.execute).not.toHaveBeenCalled();
    expect(avisarMock.execute).not.toHaveBeenCalled();
    // A revogação das sessões do "suspender sem efeito" também fica para depois da trava (invariantes-guard A1).
    expect(prismaMock.sessaoConsumidor.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.__tx.sessaoConsumidor.deleteMany).not.toHaveBeenCalled();
  }

  it("🔴 \"reativar de novo\" num tenant que outro admin SUSPENDEU: 409, sem reativar nem avisar", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/reativar`)
      .set("authorization", comAdmin())
      .send({ motivo: "cobrança fora do status", repeticao: true });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("STATUS_MUDOU");
    nadaAconteceu();
  });

  it("🔴 \"suspender de novo\" num tenant que outro admin REATIVOU: 409, sem suspender nem avisar", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "ativo" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "cobrança fora do status", categoria: "termos", repeticao: true });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("STATUS_MUDOU");
    nadaAconteceu();
  });

  it("a repetição no status certo é o `semEfeito` de sempre: converge, grava a trilha, não avisa", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/suspender`)
      .set("authorization", comAdmin())
      .send({ motivo: "cobrança fora do status", categoria: "termos", repeticao: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ tenantId: TENANT_ID, status: "suspenso", semEfeito: true, cobranca: "pausada" });
    expect(convergirMock.execute).toHaveBeenCalledWith(TENANT_ID);
    expect(avisarMock.execute).not.toHaveBeenCalled();
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ resultado: "sem_efeito" })
    });
  });

  it("`repeticao: false` não existe: 400 antes do serviço", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: TENANT_ID, status: "suspenso" });

    const res = await request(app)
      .post(`/admin/tenants/${TENANT_ID}/reativar`)
      .set("authorization", comAdmin())
      .send({ motivo: "voltou", repeticao: false });

    expect(res.status).toBe(400);
    nadaAconteceu();
  });
});
