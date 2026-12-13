import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import Stripe from "stripe";

/**
 * Teste HTTP do nome do estabelecimento (core/0016), exercendo as cadeias REAIS de middleware.
 *
 * O que trava, em ordem de importância:
 * (a) INVARIANTE 1 — o tenant sai da SESSÃO; um `tenantId` no corpo é recusado, e o update, o
 *     histórico e a leitura usam `t1`;
 * (b) só o DONO altera, e o papel vem do BANCO, não do token;
 * (c) a validação endurecida (o nome vai para o público);
 * (d) histórico na mesma transação, e nada gravado quando nada muda;
 * (e) o Stripe é best-effort: falhar não desfaz nem vira erro.
 */
const { prismaMock, tx, stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0016";
  const tx = {
    tenant: { findUnique: vi.fn(), updateMany: vi.fn() },
    historicoNomeEstabelecimento: { create: vi.fn() }
  };
  return {
    tx,
    prismaMock: {
      tenant: { findUnique: vi.fn() },
      user: { findUnique: vi.fn(), findMany: vi.fn() },
      // core/0040: o histórico é lido FORA da transação, pelo `PrismaClient` injetado.
      historicoNomeEstabelecimento: { findMany: vi.fn() },
      $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx))
    },
    stripeMock: { customers: { update: vi.fn() } }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));
vi.mock("../../shared/infra/stripe/StripeClient", async (original) => {
  const real = await original<typeof import("../../shared/infra/stripe/StripeClient")>();
  return { ...real, obterStripe: () => stripeMock };
});

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";
import { rateLimitNome } from "./http/rateLimitNome";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";
import { HEADER_SESSAO_ESPERADA } from "@aurea/contracts";

const app = createApp();

/** Linha do tenant como o `withTenant` a carrega (precisa de `status`). */
function tenantAtivo(id = "t1", status = "ativo") {
  return { id, slug: `slug-${id}`, nome: `Nome de ${id}`, status };
}

function comSessao(req: request.Test, tenantId = "t1") {
  return req.set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${tokenDeSessao({ tenantId })}`);
}

function putNome(corpo: unknown, tenantId = "t1") {
  return comSessao(request(app).put("/estabelecimento/nome"), tenantId).send(corpo as object);
}

beforeEach(async () => {
  vi.clearAllMocks();
  // O papel e o tenant de `req.user` vêm DESTA linha (do banco), não do token.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.tenant.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    tenantAtivo(where.id)
  );
  tx.tenant.findUnique.mockResolvedValue({
    nome: "Barbearia do Zé",
    slug: "slug-t1",
    stripeCustomerId: null
  });
  tx.tenant.updateMany.mockResolvedValue({ count: 1 });
  tx.historicoNomeEstabelecimento.create.mockResolvedValue({});
  stripeMock.customers.update.mockResolvedValue({});
  prismaMock.historicoNomeEstabelecimento.findMany.mockResolvedValue([
    {
      nomeAnterior: "Barbearia do Zé",
      nomeNovo: "Zé Cortes",
      alteradoPor: "u1",
      criadoEm: new Date("2026-11-13T15:30:00.000Z")
    }
  ]);
  prismaMock.user.findMany.mockResolvedValue([{ id: "u1", nome: "José da Silva" }]);

  // Singleton de módulo com contador em memória: sem zerar, a soma dos PUTs deste arquivo
  // bateria no teto e os casos passariam a testar o rate-limit (critique A/2).
  await rateLimitNome.resetKey("t1");
  await rateLimitNome.resetKey("t2");
});

describe("GET /estabelecimento", () => {
  it("H1: qualquer papel lê — o service consulta o tenant DA SESSÃO", async () => {
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role: "operador" }));

    const res = await comSessao(request(app).get("/estabelecimento"));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ nome: "Nome de t1", slug: "slug-t1" });
    // ⚠️ Com o `select` do SERVICE: o `withTenant` também faz `findUnique({ id: "t1" })`, então
    // conferir só o `where` passaria mesmo se o service ignorasse o tenant (critique B/3).
    expect(prismaMock.tenant.findUnique).toHaveBeenCalledWith({
      where: { id: "t1" },
      select: { nome: true, slug: true }
    });
  });

  it("sem sessão ⇒ 401", async () => {
    const res = await request(app).get("/estabelecimento");
    expect(res.status).toBe(401);
  });
});

describe("PUT /estabelecimento/nome", () => {
  it("H2: sem sessão ⇒ 401, nada escrito", async () => {
    const res = await request(app).put("/estabelecimento/nome").send({ nome: "Novo Nome" });
    expect(res.status).toBe(401);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("H3: o dono altera — update condicional e histórico no tenant DA SESSÃO", async () => {
    const res = await putNome({ nome: "  Zé Cortes & Barbas  " });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ nome: "Zé Cortes & Barbas", slug: "slug-t1" });
    expect(tx.tenant.updateMany).toHaveBeenCalledWith({
      where: { id: "t1", nome: "Barbearia do Zé" },
      data: { nome: "Zé Cortes & Barbas" }
    });
    expect(tx.historicoNomeEstabelecimento.create).toHaveBeenCalledWith({
      data: {
        tenantId: "t1",
        nomeAnterior: "Barbearia do Zé",
        nomeNovo: "Zé Cortes & Barbas",
        alteradoPor: "u1"
      }
    });
  });

  it("H4: `tenantId` no corpo ⇒ 400 (recusado, não ignorado) e nada escrito", async () => {
    const res = await putNome({ nome: "Outro Nome", tenantId: "t2" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it.each(["admin", "operador"])(
    "H5: `%s` ⇒ 403 PAPEL_INSUFICIENTE — com o TOKEN dizendo owner (o papel vem do banco)",
    async (role) => {
      // O token de `tokenDeSessao()` carrega `role: "owner"`; só a linha do banco diz outra coisa.
      prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role }));

      const res = await putNome({ nome: "Tentativa" });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    }
  );

  it("H6: mesmo nome depois do trim ⇒ 200 e NADA gravado (nem histórico)", async () => {
    const res = await putNome({ nome: "  Barbearia do Zé " });

    expect(res.status).toBe(200);
    expect(tx.tenant.updateMany).not.toHaveBeenCalled();
    expect(tx.historicoNomeEstabelecimento.create).not.toHaveBeenCalled();
  });

  it("H7: tenant suspenso ⇒ 404 TENANT_NOT_FOUND (antes do papel), nada escrito", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenantAtivo("t1", "suspenso"));

    const res = await putNome({ nome: "Novo Nome" });

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("TENANT_NOT_FOUND");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("H8: o 11º nome do mesmo tenant ⇒ 429, e OUTRO tenant segue livre", async () => {
    for (let i = 1; i <= 10; i++) {
      const ok = await putNome({ nome: `Nome número ${i}` });
      expect(ok.status).toBe(200);
    }
    const bloqueado = await putNome({ nome: "Nome número 11" });
    expect(bloqueado.status).toBe(429);
    expect(bloqueado.body.code).toBe("RATE_LIMITED");

    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ tenantId: "t2" }));
    const outro = await putNome({ nome: "Nome do t2" }, "t2");
    expect(outro.status).toBe(200);
  });

  it("H8: erro de digitação (400) NÃO queima a cota do dono", async () => {
    for (let i = 0; i < 12; i++) {
      await putNome({ nome: "x" });
    }
    const ok = await putNome({ nome: "Nome certo" });
    expect(ok.status).toBe(200);
  });

  it.each([
    ["quebra de linha", "Barbearia\ndo Zé"],
    ["tabulação", "Barbearia\tdo Zé"],
    ["bidi U+202E", `Barbearia ${String.fromCodePoint(0x202e)}do Zé`],
    ["curto demais", "Z"]
  ])("H9: nome com %s ⇒ 400, nada escrito", async (_caso, nome) => {
    const res = await putNome({ nome });
    expect(res.status).toBe(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("H12: outra aba mudou o nome no meio ⇒ 409 e SEM histórico (a trilha nunca pula)", async () => {
    tx.tenant.updateMany.mockResolvedValue({ count: 0 });

    const res = await putNome({ nome: "Nome C" });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("NOME_ALTERADO_EM_PARALELO");
    expect(tx.historicoNomeEstabelecimento.create).not.toHaveBeenCalled();
  });
});

describe("PUT /estabelecimento/nome — Stripe best-effort", () => {
  it("H10: com customer, o nome vai para o Stripe DEPOIS da transação, com timeout curto", async () => {
    tx.tenant.findUnique.mockResolvedValue({
      nome: "Barbearia do Zé",
      slug: "slug-t1",
      stripeCustomerId: "cus_t1"
    });
    const ordem: string[] = [];
    tx.historicoNomeEstabelecimento.create.mockImplementation(async () => ordem.push("historico"));
    stripeMock.customers.update.mockImplementation(async () => ordem.push("stripe"));

    const res = await putNome({ nome: "Zé Cortes" });

    expect(res.status).toBe(200);
    expect(stripeMock.customers.update).toHaveBeenCalledWith(
      "cus_t1",
      { name: "Zé Cortes" },
      { timeout: 5000, maxNetworkRetries: 0 }
    );
    expect(ordem).toEqual(["historico", "stripe"]);
  });

  it("H10: o Stripe lança um StripeError de verdade ⇒ mesmo assim 200 (não vira 502)", async () => {
    tx.tenant.findUnique.mockResolvedValue({
      nome: "Barbearia do Zé",
      slug: "slug-t1",
      stripeCustomerId: "cus_t1"
    });
    stripeMock.customers.update.mockRejectedValue(
      new Stripe.errors.StripeConnectionError({ message: "timeout", type: "api_error" })
    );
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await putNome({ nome: "Zé Cortes" });

    expect(res.status).toBe(200);
    expect(res.body.nome).toBe("Zé Cortes");
    expect(tx.historicoNomeEstabelecimento.create).toHaveBeenCalled();
    // O log leva o tenant, nunca o nome.
    expect(JSON.stringify(aviso.mock.calls)).not.toContain("Zé Cortes");
    aviso.mockRestore();
  });

  it("H11: sem customer ⇒ o Stripe nem é chamado", async () => {
    const res = await putNome({ nome: "Zé Cortes" });
    expect(res.status).toBe(200);
    expect(stripeMock.customers.update).not.toHaveBeenCalled();
  });

  it("H11: nada mudou ⇒ o Stripe nem é chamado", async () => {
    tx.tenant.findUnique.mockResolvedValue({
      nome: "Zé Cortes",
      slug: "slug-t1",
      stripeCustomerId: "cus_t1"
    });
    await putNome({ nome: "Zé Cortes" });
    expect(stripeMock.customers.update).not.toHaveBeenCalled();
  });
});

describe("GET /estabelecimento/nome/historico (core/0040)", () => {
  const historico = (tenantId = "t1", caminho = "/estabelecimento/nome/historico") =>
    comSessao(request(app).get(caminho), tenantId);

  it("HH1: sem sessão ⇒ 401, nada lido", async () => {
    const res = await request(app).get("/estabelecimento/nome/historico");
    expect(res.status).toBe(401);
    expect(prismaMock.historicoNomeEstabelecimento.findMany).not.toHaveBeenCalled();
  });

  it("HH2: o dono lê — histórico e autores do tenant DA SESSÃO, sem cache", async () => {
    const res = await historico();

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({
      itens: [
        {
          nomeAnterior: "Barbearia do Zé",
          nomeNovo: "Zé Cortes",
          alteradoPorNome: "José da Silva",
          criadoEm: "2026-11-13T15:30:00.000Z"
        }
      ],
      temMais: false
    });
    expect(prismaMock.historicoNomeEstabelecimento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1" } })
    );
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["u1"] }, tenantId: "t1" } })
    );
  });

  it("HH3 (C8): a resposta não carrega id da linha, id do autor nem tenantId", async () => {
    const res = await historico();
    expect(JSON.stringify(res.body)).not.toMatch(/"id"|alteradoPor"|tenantId|"u1"/);
  });

  it("HH4: `?tenantId=t2` é ignorado — o tenant segue o da sessão", async () => {
    const res = await historico("t1", "/estabelecimento/nome/historico?tenantId=t2");
    expect(res.status).toBe(200);
    expect(prismaMock.historicoNomeEstabelecimento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1" } })
    );
  });

  it.each(["admin", "operador"])(
    "HH5: `%s` ⇒ 403 PAPEL_INSUFICIENTE (papel do BANCO), sem ler o histórico",
    async (role) => {
      prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role }));

      const res = await historico();

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
      expect(prismaMock.historicoNomeEstabelecimento.findMany).not.toHaveBeenCalled();
    }
  );

  it("HH6: tenant suspenso ⇒ 404 TENANT_NOT_FOUND (antes do papel), sem ler", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenantAtivo("t1", "suspenso"));
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role: "operador" }));

    const res = await historico();

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("TENANT_NOT_FOUND");
    expect(prismaMock.historicoNomeEstabelecimento.findMany).not.toHaveBeenCalled();
  });

  it("HH7: a tela é de outro usuário ⇒ 409 SESSAO_DIVERGENTE (core/0018), sem ler", async () => {
    const res = await historico().set(HEADER_SESSAO_ESPERADA, "u2");

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SESSAO_DIVERGENTE");
    expect(prismaMock.historicoNomeEstabelecimento.findMany).not.toHaveBeenCalled();
  });

  it("HH8: autor que não existe mais ⇒ alteradoPorNome null", async () => {
    prismaMock.user.findMany.mockResolvedValue([]);
    const res = await historico();
    expect(res.status).toBe(200);
    expect(res.body.itens[0].alteradoPorNome).toBeNull();
  });
});
