import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

/**
 * core/0044 — teste HTTP da gestão das contas de super-admin, pela cadeia REAL
 * `503 → ensureAdmin → zod → serviço`, com o Prisma dublado.
 *
 * O que trava, em ordem de importância:
 * 1. as cinco rotas exigem sessão de ADMIN — token de lojista e desafio de 2FA não abrem;
 * 2. corpo estrito e path `uuid` (400 antes de qualquer serviço);
 * 3. código do autenticador errado é `401 CODIGO_INVALIDO` — que o app NÃO trata como sessão morta;
 * 4. a projeção da lista tem as chaves exatas (nada de hash, segredo, contador, passo);
 * 5. a senha gerada sai só no corpo, com `Cache-Control: no-store`, sem `Set-Cookie`.
 */

const { prismaMock } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    platformAdmin: { create: vi.fn(), update: vi.fn() },
    auditoriaAdmin: { create: vi.fn() }
  };
  return {
    prismaMock: {
      __tx: tx,
      platformAdmin: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
      auditoriaAdmin: { create: vi.fn() },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      $transaction: vi.fn(async (cb: (t: typeof tx) => any) => cb(tx))
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";
import { env } from "../../env";
import { cifrar } from "../../shared/infra/cripto/cifraSimetrica";
import { senhas } from "../../shared/infra/cripto/senha";
import { gerarCodigoTotp, gerarSegredoTotp } from "../../shared/infra/totp/totp";
import { ADMIN, adminDaSessao, tokenDeAdmin } from "../../shared/testing/sessaoAdmin";
import { tokenDeSessao } from "../../shared/testing/sessao";
import { segredosAdmin } from "./http/exigeConfiguracaoAdmin";

const app = createApp();
const SEGREDO_ADMIN = env.ADMIN_JWT_SECRET!;
const ALVO_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SEGREDO_TOTP = gerarSegredoTotp();
const tx = prismaMock.__tx;

const codigo = () => gerarCodigoTotp(SEGREDO_TOTP, new Date());
const errado = () => (codigo() === "000000" ? "111111" : "000000");

const ROTAS: Array<["get" | "post", string]> = [
  ["get", "/admin/admins"],
  ["post", "/admin/admins"],
  ["post", `/admin/admins/${ALVO_ID}/senha`],
  ["post", `/admin/admins/${ALVO_ID}/desativar`],
  ["post", `/admin/admins/${ALVO_ID}/reativar`]
];

/** A linha do ator, coerente para o `ensureAdmin` (sessão) e para a reautenticação (TOTP ativo). */
function linhaDoAtor(overrides: Record<string, unknown> = {}) {
  return {
    ...adminDaSessao(),
    totpAtivadoEm: new Date("2026-01-01"),
    totpSecretCifrado: cifrar(SEGREDO_TOTP, segredosAdmin().totp),
    falhasTotp: 0,
    bloqueadoAte: null,
    totpUltimoPasso: null,
    ...overrides
  };
}

const bearer = () => `Bearer ${tokenDeAdmin(SEGREDO_ADMIN)}`;

function contaProjetavel(overrides: Record<string, unknown> = {}) {
  return {
    id: ALVO_ID,
    nome: "Alvo",
    email: "alvo@seabratech.com",
    ativo: true,
    totpAtivadoEm: new Date("2026-02-01"),
    bloqueadoAte: null,
    criadoEm: new Date("2026-02-01"),
    ...overrides
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(senhas, "gerarHash").mockImplementation(async (s: string) => `hash(${s})`);
  prismaMock.platformAdmin.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
    Promise.resolve(where.id === ADMIN.id ? linhaDoAtor() : { email: "alvo@seabratech.com" })
  );
  // Reserva da tentativa e consumo do passo: há vaga.
  prismaMock.platformAdmin.updateMany.mockResolvedValue({ count: 1 });
  tx.$queryRaw.mockResolvedValue([
    { id: ADMIN.id, email: ADMIN.email, ativo: true },
    { id: ALVO_ID, email: "alvo@seabratech.com", ativo: true }
  ]);
  tx.platformAdmin.update.mockResolvedValue(contaProjetavel());
  tx.platformAdmin.create.mockResolvedValue(contaProjetavel({ totpAtivadoEm: null }));
});

describe("[core/0044] as cinco rotas exigem sessão de admin", () => {
  it.each(ROTAS)("%s %s sem bearer ⇒ 401", async (metodo, rota) => {
    const res = await request(app)[metodo](rota).send({});
    expect(res.status).toBe(401);
  });

  it.each(ROTAS)("%s %s com token de LOJISTA ⇒ 401 (segredos distintos)", async (metodo, rota) => {
    const res = await request(app)[metodo](rota)
      .set("authorization", `Bearer ${tokenDeSessao()}`)
      .send({});
    expect(res.status).toBe(401);
  });

  it.each(ROTAS)("%s %s com DESAFIO de 2FA (não é sessão) ⇒ 401", async (metodo, rota) => {
    const res = await request(app)[metodo](rota)
      .set("authorization", `Bearer ${tokenDeAdmin(SEGREDO_ADMIN, { typ: "desafio" })}`)
      .send({});
    expect(res.status).toBe(401);
  });

  it("admin desativado ⇒ 401 UNAUTHENTICATED (o app desloga)", async () => {
    prismaMock.platformAdmin.findUnique.mockResolvedValue(linhaDoAtor({ ativo: false }));
    const res = await request(app).get("/admin/admins").set("authorization", bearer());
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });
});

describe("[core/0044] validação antes do serviço", () => {
  it("corpo com chave a mais ⇒ 400 (estrito), sem abrir transação", async () => {
    const res = await request(app)
      .post(`/admin/admins/${ALVO_ID}/senha`)
      .set("authorization", bearer())
      .send({ motivo: "esqueceu", codigoTotp: codigo(), senha: "escolhida" });
    expect(res.status).toBe(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("criar sem código ⇒ 400; com `senha` escolhida ⇒ 400", async () => {
    const semCodigo = await request(app)
      .post("/admin/admins")
      .set("authorization", bearer())
      .send({ nome: "Ana", email: "ana@x.co", motivo: "entrou" });
    expect(semCodigo.status).toBe(400);
    const comSenha = await request(app)
      .post("/admin/admins")
      .set("authorization", bearer())
      .send({ nome: "Ana", email: "ana@x.co", motivo: "entrou", codigoTotp: codigo(), senha: "x" });
    expect(comSenha.status).toBe(400);
  });

  it("`:adminId` que não é uuid ⇒ 400", async () => {
    const res = await request(app)
      .post("/admin/admins/adm1/desativar")
      .set("authorization", bearer())
      .send({ motivo: "saiu", codigoTotp: codigo() });
    expect(res.status).toBe(400);
  });
});

describe("[core/0044] reautenticação por TOTP", () => {
  it("código errado ⇒ 401 CODIGO_INVALIDO (fora do allowlist que derruba a sessão), nada escrito", async () => {
    const res = await request(app)
      .post(`/admin/admins/${ALVO_ID}/desativar`)
      .set("authorization", bearer())
      .send({ motivo: "saiu da equipe", codigoTotp: errado() });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("CODIGO_INVALIDO");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    // A recusa vai para a trilha, com o alvo.
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        acao: "admin.desativado",
        resultado: "recusado",
        alvoAdminEmail: "alvo@seabratech.com",
        tenantId: null
      })
    });
  });

  it("código já consumido por outra escrita ⇒ 401 CODIGO_JA_USADO", async () => {
    prismaMock.platformAdmin.updateMany.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ count: "totpUltimoPasso" in data ? 0 : 1 })
    );
    const res = await request(app)
      .post(`/admin/admins/${ALVO_ID}/desativar`)
      .set("authorization", bearer())
      .send({ motivo: "saiu da equipe", codigoTotp: codigo() });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("CODIGO_JA_USADO");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("auto-desativação ⇒ 409 AUTO_DESATIVACAO", async () => {
    const proprio = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    prismaMock.platformAdmin.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(where.id === ADMIN.id || where.id === proprio ? linhaDoAtor({ id: proprio }) : null)
    );
    const res = await request(app)
      .post(`/admin/admins/${proprio}/desativar`)
      .set("authorization", `Bearer ${tokenDeAdmin(SEGREDO_ADMIN, { adminId: proprio })}`)
      .send({ motivo: "quero sair", codigoTotp: codigo() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("AUTO_DESATIVACAO");
  });
});

describe("[core/0044] G1 — a lista", () => {
  it("chaves exatas por conta: nada de hash, segredo, contador ou passo", async () => {
    prismaMock.platformAdmin.findMany.mockResolvedValue([contaProjetavel()]);
    const res = await request(app).get("/admin/admins").set("authorization", bearer());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(Object.keys(res.body[0]).sort()).toEqual(
      ["ativo", "bloqueado", "criadoEm", "email", "id", "nome", "totpAtivado"].sort()
    );
  });
});

describe("[core/0044] G2–G5 — a senha gerada sai só no corpo", () => {
  it("criar ⇒ 200 com `{ admin, senha }`, `no-store`, sem `Set-Cookie`; a trilha não leva a senha", async () => {
    tx.$queryRaw.mockResolvedValue([{ id: ADMIN.id, email: ADMIN.email, ativo: true }]);
    const res = await request(app)
      .post("/admin/admins")
      .set("authorization", bearer())
      .send({ nome: "Ana Lima", email: " Ana@SeabraTech.com ", motivo: "entrou no suporte", codigoTotp: codigo() });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["admin", "senha"]);
    expect(res.body.senha).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(tx.platformAdmin.create.mock.calls[0]![0].data.email).toBe("ana@seabratech.com");
    expect(JSON.stringify(tx.auditoriaAdmin.create.mock.calls)).not.toContain(res.body.senha);
    expect(tx.auditoriaAdmin.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        adminId: ADMIN.id,
        adminEmail: ADMIN.email,
        acao: "admin.criado",
        resultado: "aplicado",
        alvoAdminEmail: "ana@seabratech.com",
        tenantId: null
      })
    });
  });

  it("redefinir senha ⇒ 200 com senha nova e `no-store`", async () => {
    const res = await request(app)
      .post(`/admin/admins/${ALVO_ID}/senha`)
      .set("authorization", bearer())
      .send({ motivo: "esqueceu", codigoTotp: codigo() });
    expect(res.status).toBe(200);
    expect(res.body.senha).toEqual(expect.any(String));
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("desativar ⇒ 200 com `{ admin }` e sem senha", async () => {
    tx.platformAdmin.update.mockResolvedValue(contaProjetavel({ ativo: false }));
    const res = await request(app)
      .post(`/admin/admins/${ALVO_ID}/desativar`)
      .set("authorization", bearer())
      .send({ motivo: "saiu da equipe", codigoTotp: codigo() });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(["admin"]);
    expect(res.body.admin.ativo).toBe(false);
  });

  it("reativar conta ativa ⇒ 409 ADMIN_ATIVO", async () => {
    const res = await request(app)
      .post(`/admin/admins/${ALVO_ID}/reativar`)
      .set("authorization", bearer())
      .send({ motivo: "voltou", codigoTotp: codigo() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ADMIN_ATIVO");
  });
});
