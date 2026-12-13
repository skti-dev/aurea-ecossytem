import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: { user: { findUnique: vi.fn() } }
}));
vi.mock("../../infra/prisma/client", () => ({ prisma: prismaMock }));

import {
  ensureAuthenticated,
  ensureAuthenticatedSemSessaoEsperada
} from "./ensureAuthenticated";
import { SESSION_COOKIE } from "../../../core/auth/http/sessionCookie";
import { env } from "../../../env";

/**
 * `req.header(nome)` responde POR NOME. Até a core/0018 devolvia o mesmo valor para qualquer
 * nome, e com a sessão esperada isso faria o `Bearer …` virar o `x-aurea-sessao` (→ 409).
 */
function fakeReq(opts: { header?: string; cookie?: string; sessaoEsperada?: string } = {}) {
  const headers: Record<string, string | undefined> = {
    authorization: opts.header,
    "x-aurea-sessao": opts.sessaoEsperada
  };
  return {
    header: vi.fn((nome: string) => headers[nome.toLowerCase()]),
    cookies: opts.cookie ? { [SESSION_COOKIE]: opts.cookie } : {}
  } as unknown as Request;
}

function assinar(opts: { subject?: string; noTimestamp?: boolean } = {}) {
  return jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, {
    subject: opts.subject ?? "u1",
    ...(opts.noTimestamp ? { noTimestamp: true } : {})
  });
}

/** Senha trocada bem antes de qualquer token emitido no teste. */
const SENHA_ANTIGA = new Date("2020-01-01T00:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue({
    senhaAlteradaEm: SENHA_ANTIGA,
    tenantId: "t1",
    role: "owner"
  });
});

describe("ensureAuthenticated", () => {
  it("lança 401 sem token (cookie nem header)", async () => {
    const next = vi.fn() as unknown as NextFunction;
    await expect(ensureAuthenticated(fakeReq(), {} as Response, next)).rejects.toThrowError();
  });

  it("popula req.user com token válido no cookie httpOnly", async () => {
    const req = fakeReq({ cookie: assinar() });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toMatchObject({ id: "u1", tenantId: "t1", role: "owner" });
  });

  it("aceita também o header Authorization Bearer (clientes de API)", async () => {
    const req = fakeReq({ header: `Bearer ${assinar()}` });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toMatchObject({ id: "u1", tenantId: "t1", role: "owner" });
  });
});

/**
 * Revogação de sessão por troca de senha (0007).
 *
 * A sessão é um JWT de 7 dias sem lista de revogação. Sem estes testes, redefinir a senha não
 * derrubaria sessão nenhuma — inclusive a de quem roubou a conta, que é justamente o caso em
 * que a pessoa está redefinindo.
 */
describe("ensureAuthenticated — revogação por senhaAlteradaEm (0007)", () => {
  it("recusa token emitido ANTES da troca de senha", async () => {
    // Token de agora; senha trocada uma hora depois.
    const req = fakeReq({ cookie: assinar() });
    prismaMock.user.findUnique.mockResolvedValue({
      senhaAlteradaEm: new Date(Date.now() + 60 * 60 * 1000)
    });
    const next = vi.fn() as unknown as NextFunction;

    await expect(ensureAuthenticated(req, {} as Response, next)).rejects.toMatchObject({
      statusCode: 401,
      code: "SESSAO_REVOGADA"
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("usa código próprio (SESSAO_REVOGADA), não o 401 mudo de UNAUTHENTICATED", async () => {
    const req = fakeReq({ cookie: assinar() });
    prismaMock.user.findUnique.mockResolvedValue({
      senhaAlteradaEm: new Date(Date.now() + 60 * 60 * 1000)
    });

    await ensureAuthenticated(req, {} as Response, vi.fn() as unknown as NextFunction).catch(
      (e: { code: string }) => {
        // O painel precisa distinguir "sua senha foi alterada" de "faça login".
        expect(e.code).toBe("SESSAO_REVOGADA");
      }
    );
  });

  /**
   * ⚠️ O TESTE DO ACHADO C1 — a fronteira do segundo.
   *
   * `jwt.sign` grava `iat` truncado a segundos; `senhaAlteradaEm` é um `Date` com
   * milissegundos. Sem a `TOLERANCIA_REVOGACAO_S`, uma senha gravada em `.700` de um segundo e
   * uma sessão emitida em `.900` do MESMO segundo teriam `iat` (truncado) anterior a
   * `senhaAlteradaEm` — e a sessão recém-nascida seria recusada. Quem redefinisse a senha e
   * fizesse login em seguida entraria em loop.
   */
  it("ACEITA sessão emitida no mesmo segundo da troca (fronteira do segundo)", async () => {
    const req = fakeReq({ cookie: assinar() });
    const agoraS = Math.floor(Date.now() / 1000);
    prismaMock.user.findUnique.mockResolvedValue({
      // Mesmo segundo do `iat`, mas com 700ms — o caso que quebrava sem tolerância.
      senhaAlteradaEm: new Date(agoraS * 1000 + 700),
      tenantId: "t1",
      role: "owner"
    });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
  });

  /**
   * A outra metade do C1: o backfill da migration é `senhaAlteradaEm = createdAt`, nunca
   * `now()`. Este teste falha se alguém trocar o backfill — toda sessão viva no deploy tem
   * `iat` posterior ao `createdAt` da conta e precisa continuar valendo.
   */
  it("ACEITA sessão de conta antiga — o backfill é createdAt, não now()", async () => {
    const req = fakeReq({ cookie: assinar() });
    prismaMock.user.findUnique.mockResolvedValue({
      senhaAlteradaEm: new Date("2024-06-01T12:00:00.000Z"), // createdAt da conta
      tenantId: "t1",
      role: "owner"
    });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
  });

  it("token sem `iat` é recusado (fail-closed)", async () => {
    const req = fakeReq({ cookie: assinar({ noTimestamp: true }) });
    const next = vi.fn() as unknown as NextFunction;

    // Sem `iat` não há como provar que o token é posterior à troca, então ele não vale.
    await expect(ensureAuthenticated(req, {} as Response, next)).rejects.toMatchObject({
      code: "SESSAO_REVOGADA"
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("token de usuário APAGADO deixa de valer (antes valia os 7 dias inteiros)", async () => {
    const req = fakeReq({ cookie: assinar() });
    prismaMock.user.findUnique.mockResolvedValue(null);
    const next = vi.fn() as unknown as NextFunction;

    await expect(ensureAuthenticated(req, {} as Response, next)).rejects.toMatchObject({
      statusCode: 401
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("consulta o usuário pelo `sub` do token, não por nada vindo da requisição", async () => {
    const req = fakeReq({ cookie: assinar({ subject: "u-especifico" }) });

    await ensureAuthenticated(req, {} as Response, vi.fn() as unknown as NextFunction);

    expect(prismaMock.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u-especifico" } })
    );
  });
});

/**
 * INVARIANTE 1 — o tenant da sessão vem do BANCO, não do payload do token (ajuste A1).
 *
 * A invariante manda a rota privada resolver o tenant do "usuário autenticado, nunca de
 * header/param", e um payload de JWT é artefato portador — mais perto de "param" do que de
 * "usuário". Até a 0007 o `tenantId` era copiado do token sem ninguém conferir, e o
 * `withTenant` (com ele, toda a superfície privada) herdava a premissa.
 */
describe("ensureAuthenticated — tenant da sessão vem do banco (0007, ajuste A1)", () => {
  it("usa o `tenantId` da LINHA, não o do payload", async () => {
    const req = fakeReq({ cookie: assinar() });
    prismaMock.user.findUnique.mockResolvedValue({
      senhaAlteradaEm: SENHA_ANTIGA,
      tenantId: "t1",
      role: "admin" // o token diz "owner"; o banco manda
    });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(req.user).toMatchObject({ tenantId: "t1", role: "admin" });
  });

  it("`tenantId` divergente entre token e banco ⇒ 401 (fail-closed)", async () => {
    // Token forjado apontando para outro tenant — exige o JWT_SECRET, mas se ele vazar, este
    // é o caminho mais direto para ler dado alheio, porque o `withTenant` confia em req.user.
    const req = fakeReq({ cookie: assinar() });
    prismaMock.user.findUnique.mockResolvedValue({
      senhaAlteradaEm: SENHA_ANTIGA,
      tenantId: "outro-tenant",
      role: "owner"
    });
    const next = vi.fn() as unknown as NextFunction;

    await expect(ensureAuthenticated(req, {} as Response, next)).rejects.toMatchObject({
      statusCode: 401
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("lê `tenantId` e `role` na MESMA consulta da revogação — sem ida extra ao banco", async () => {
    const req = fakeReq({ cookie: assinar() });

    await ensureAuthenticated(req, {} as Response, vi.fn() as unknown as NextFunction);

    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { senhaAlteradaEm: true, tenantId: true, role: true }
      })
    );
  });
});

/**
 * A SESSÃO ESPERADA (core/0018). A aba declara no `x-aurea-sessao` o usuário que a tela mostra, e
 * a api recusa com `409` quando ele diverge do cookie — senão uma ação decidida na tela de A
 * gravaria no tenant de B, que entrou em outra aba.
 */
describe("ensureAuthenticated — sessão esperada (core/0018)", () => {
  it("U1: sem o header, segue como sempre (abas antigas, integrações)", async () => {
    const req = fakeReq({ cookie: assinar() });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toMatchObject({ id: "u1" });
  });

  it("U2: header igual ao usuário do cookie ⇒ segue", async () => {
    const req = fakeReq({ cookie: assinar(), sessaoEsperada: "u1" });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticated(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
  });

  it("U3: header de OUTRO usuário ⇒ 409 SESSAO_DIVERGENTE, sem seguir", async () => {
    const req = fakeReq({ cookie: assinar(), sessaoEsperada: "u2" });
    const next = vi.fn() as unknown as NextFunction;

    await expect(ensureAuthenticated(req, {} as Response, next)).rejects.toMatchObject({
      statusCode: 409,
      code: "SESSAO_DIVERGENTE"
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("U3b: vale também para o bearer (a conferência não depende do cookie)", async () => {
    const req = fakeReq({ header: `Bearer ${assinar()}`, sessaoEsperada: "u2" });

    await expect(
      ensureAuthenticated(req, {} as Response, vi.fn() as unknown as NextFunction)
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it.each(["", " u1", "u1 ", "u1, u1", "U1"])(
    "U4: %j é divergência, não ausência (fail-closed)",
    async (valor) => {
      const req = fakeReq({ cookie: assinar(), sessaoEsperada: valor });
      const next = vi.fn() as unknown as NextFunction;

      await expect(ensureAuthenticated(req, {} as Response, next)).rejects.toMatchObject({
        statusCode: 409
      });
      expect(next).not.toHaveBeenCalled();
    }
  );

  it("U5: sem sessão válida, é 401 — o 409 só existe para quem está autenticado", async () => {
    const semToken = fakeReq({ sessaoEsperada: "u2" });
    await expect(
      ensureAuthenticated(semToken, {} as Response, vi.fn() as unknown as NextFunction)
    ).rejects.toMatchObject({ statusCode: 401 });

    const tokenRuim = fakeReq({ cookie: "nao-e-jwt", sessaoEsperada: "u2" });
    await expect(
      ensureAuthenticated(tokenRuim, {} as Response, vi.fn() as unknown as NextFunction)
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("U6: a variante do `/me` ignora o header divergente e devolve o dono do cookie", async () => {
    const req = fakeReq({ cookie: assinar(), sessaoEsperada: "u2" });
    const next = vi.fn() as unknown as NextFunction;

    await ensureAuthenticatedSemSessaoEsperada(req, {} as Response, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toMatchObject({ id: "u1", tenantId: "t1" });
  });

  it("U6b: a isenção é só da conferência — sem token, a variante do `/me` é 401", async () => {
    const next = vi.fn() as unknown as NextFunction;

    await expect(
      ensureAuthenticatedSemSessaoEsperada(fakeReq({ sessaoEsperada: "u2" }), {} as Response, next)
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(next).not.toHaveBeenCalled();
  });
});
