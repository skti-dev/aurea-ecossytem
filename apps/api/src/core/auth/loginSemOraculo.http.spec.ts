import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { senhas } from "../../shared/infra/cripto/senha";

/**
 * core/0028 (E2): pela HTTP, os três ramos de falha de cada login dão a MESMA resposta — status, corpo byte a byte e
 * cabeçalhos — e fazem o mesmo trabalho caro (um `senhas.conferir`). O tempo real fica fora da suíte (notas).
 *
 * As contas usam hashes REAIS de custo 10: com um hash de outro tamanho o bcryptjs devolve `false` sem trabalhar, e o
 * teste não provaria nada sobre o trabalho (A8 do critique).
 */

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    tenant: { findUnique: vi.fn() },
    platformAdmin: { findUnique: vi.fn(), update: vi.fn() },
    auditoriaAdmin: { create: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";

const app = createApp();
const SENHA_CERTA = "senha-certa-do-dono";
const HASH_REAL = bcrypt.hashSync(SENHA_CERTA, 10);

const TENANT = { id: "t1", nome: "Barbearia do Zé", slug: "barbearia-do-ze", status: "ativo" };
const USER = {
  id: "u1",
  tenantId: "t1",
  nome: "Dono",
  email: "dono@x.co",
  senhaHash: HASH_REAL,
  role: "owner"
};
const ADMIN = {
  id: "adm1",
  email: "admin@seabratech.com",
  nome: "Operador",
  senhaHash: HASH_REAL,
  ativo: true,
  totpAtivadoEm: new Date(),
  totpSecretCifrado: "cifrado"
};

/** Cabeçalhos que dependem da contagem do limitador ou do relógio — o resto tem de ser idêntico. */
const VARIAVEIS = /^(ratelimit|ratelimit-.*|x-ratelimit-.*|retry-after|date|etag)$/i;

function cabecalhosFixos(headers: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(headers).filter(([nome]) => !VARIAVEIS.test(nome)));
}

function confereIdenticas(respostas: request.Response[]) {
  const [primeira, ...resto] = respostas;
  expect(primeira!.status).toBe(401);
  for (const r of respostas) {
    expect(r.headers["set-cookie"]).toBeUndefined();
  }
  for (const r of resto) {
    expect(r.status).toBe(primeira!.status);
    expect(r.text).toBe(primeira!.text);
    expect(cabecalhosFixos(r.headers)).toEqual(cabecalhosFixos(primeira!.headers));
  }
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  prismaMock.auditoriaAdmin.create.mockResolvedValue({});
});

describe("POST /auth/login — inexistente × tenant suspenso × senha errada (core/0028)", () => {
  it("mesma resposta e um `senhas.conferir` em cada ramo", async () => {
    const compare = vi.spyOn(senhas, "conferir");
    const tenantDe = (status: string) => async ({ where }: { where: { id: string } }) =>
      where.id === TENANT.id ? { ...TENANT, status } : null;

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.tenant.findUnique.mockImplementationOnce(tenantDe("ativo"));
    const inexistente = await request(app)
      .post("/auth/login")
      .send({ email: "ninguem@x.co", senha: SENHA_CERTA });

    prismaMock.user.findUnique.mockResolvedValueOnce(USER);
    prismaMock.tenant.findUnique.mockImplementationOnce(tenantDe("suspenso"));
    const suspenso = await request(app)
      .post("/auth/login")
      .send({ email: USER.email, senha: SENHA_CERTA });

    prismaMock.user.findUnique.mockResolvedValueOnce(USER);
    prismaMock.tenant.findUnique.mockImplementationOnce(tenantDe("ativo"));
    const senhaErrada = await request(app)
      .post("/auth/login")
      .send({ email: USER.email, senha: "outra-senha" });

    confereIdenticas([inexistente, suspenso, senhaErrada]);
    expect(compare).toHaveBeenCalledTimes(3);
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(3);
    expect(prismaMock.tenant.findUnique).toHaveBeenCalledTimes(3);
  });

  it("controle: com tudo certo o mesmo roteiro dá 200 e cookie — os 401 acima não são acidente do fake", async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(USER);
    prismaMock.tenant.findUnique.mockResolvedValueOnce(TENANT);
    const ok = await request(app).post("/auth/login").send({ email: USER.email, senha: SENHA_CERTA });

    expect(ok.status).toBe(200);
    expect(ok.headers["set-cookie"]).toBeDefined();
  });
});

describe("POST /admin/login — inexistente × inativo × senha errada (core/0028)", () => {
  it("mesma resposta, um `senhas.conferir` e uma auditoria em cada ramo", async () => {
    const compare = vi.spyOn(senhas, "conferir");

    prismaMock.platformAdmin.findUnique.mockResolvedValueOnce(null);
    const inexistente = await request(app)
      .post("/admin/login")
      .send({ email: "ninguem@x.co", senha: SENHA_CERTA });

    prismaMock.platformAdmin.findUnique.mockResolvedValueOnce({ ...ADMIN, ativo: false });
    const inativo = await request(app)
      .post("/admin/login")
      .send({ email: ADMIN.email, senha: SENHA_CERTA });

    prismaMock.platformAdmin.findUnique.mockResolvedValueOnce(ADMIN);
    const senhaErrada = await request(app)
      .post("/admin/login")
      .send({ email: ADMIN.email, senha: "outra-senha" });

    confereIdenticas([inexistente, inativo, senhaErrada]);
    expect(compare).toHaveBeenCalledTimes(3);
    expect(prismaMock.auditoriaAdmin.create).toHaveBeenCalledTimes(3);
    expect(prismaMock.auditoriaAdmin.create.mock.calls.map(([a]) => a.data.adminId)).toEqual([
      null,
      "adm1",
      "adm1"
    ]);
    expect(prismaMock.platformAdmin.update).not.toHaveBeenCalled();
  });

  it("controle: senha certa com admin ativo dá o desafio (200), não o 401", async () => {
    prismaMock.platformAdmin.findUnique.mockResolvedValueOnce(ADMIN);
    const ok = await request(app).post("/admin/login").send({ email: ADMIN.email, senha: SENHA_CERTA });

    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ desafio: "totp" });
  });
});
