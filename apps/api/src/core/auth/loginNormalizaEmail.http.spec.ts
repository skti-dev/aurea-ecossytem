import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";

/**
 * core/0030 (#200): o login do assinante normaliza o e-mail no contrato (`trim` + minúsculas), como o cadastro grava.
 * Antes, "Dono@X.co" dava "Credenciais inválidas" para a conta "dono@x.co".
 *
 * `TRUST_PROXY=true` antes do `createApp`: cada caso fala de um IP próprio pelo `X-Forwarded-For`, porque o
 * `authRateLimiter` é singleton em memória (10 por rede) e os casos somados passariam do teto.
 */
vi.hoisted(() => {
  process.env.TRUST_PROXY = "true";
});

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    tenant: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";

const app = createApp();
const SENHA_CERTA = "senha-certa-do-dono";
// Hash REAL de custo 10: com outro tamanho o bcryptjs devolve `false` sem trabalhar (A8 do critique da 0028).
const HASH_REAL = bcrypt.hashSync(SENHA_CERTA, 10);

const TENANT = { id: "t1", nome: "Barbearia do Zé", slug: "barbearia-do-ze", status: "ativo" };
const USER = { id: "u1", tenantId: "t1", nome: "Dono", email: "dono@x.co", senhaHash: HASH_REAL, role: "owner" };

/** O banco só conhece a grafia gravada: qualquer outra chave no `findUnique` não acha a conta. */
function bancoComAConta(status = "ativo") {
  prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: { email: string } }) =>
    where.email === USER.email ? USER : null
  );
  prismaMock.tenant.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === TENANT.id ? { ...TENANT, status } : null
  );
}

const entrar = (ip: string, email: string, senha = SENHA_CERTA) =>
  request(app).post("/auth/login").set("X-Forwarded-For", ip).send({ email, senha });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("POST /auth/login — e-mail normalizado (core/0030)", () => {
  it("E1/E3: maiúsculas entram, e o banco é consultado pela grafia minúscula", async () => {
    bancoComAConta();
    const r = await entrar("198.51.101.1", "Dono@X.co");

    expect(r.status).toBe(200);
    expect(r.headers["set-cookie"]).toBeDefined();
    expect(r.body.user.email).toBe("dono@x.co");
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({ where: { email: "dono@x.co" } });
  });

  it("E2: espaços nas pontas não importam", async () => {
    bancoComAConta();
    const r = await entrar("198.51.101.2", "  dono@x.co  ");

    expect(r.status).toBe(200);
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({ where: { email: "dono@x.co" } });
  });

  it("E5: com maiúsculas, inexistente × suspenso × senha errada seguem o MESMO 401", async () => {
    bancoComAConta();
    const inexistente = await entrar("198.51.101.3", "Ninguem@X.co");
    const senhaErrada = await entrar("198.51.101.3", "DONO@X.CO", "outra-senha");
    bancoComAConta("suspenso");
    const suspenso = await entrar("198.51.101.3", "Dono@X.Co");

    for (const r of [inexistente, senhaErrada, suspenso]) {
      expect(r.status).toBe(401);
      expect(r.headers["set-cookie"]).toBeUndefined();
      expect(r.text).toBe(inexistente.text);
    }
    expect(inexistente.body.code).toBe("INVALID_CREDENTIALS");
  });

  it("E6: o que não é e-mail depois do trim segue 400, sem chegar ao banco", async () => {
    bancoComAConta();
    for (const email of ["   ", "nao-e-email"]) {
      const r = await entrar("198.51.101.4", email);
      expect(r.status).toBe(400);
      expect(r.body.code).toBe("VALIDATION_ERROR");
    }
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("G3: grafias diferentes da mesma rede gastam o MESMO balde — variar a caixa não rende tentativa", async () => {
    bancoComAConta();
    const grafias = ["Dono@X.co", "dono@x.co", "  DONO@x.co "];
    for (let i = 0; i < 10; i++) {
      const r = await entrar("198.51.101.5", grafias[i % grafias.length]!, "outra-senha");
      expect(r.status).toBe(401);
    }
    const r = await entrar("198.51.101.5", "dOnO@x.CO", "outra-senha");
    expect(r.status).toBe(429);
    expect(r.body.code).toBe("RATE_LIMITED");
  });
});
