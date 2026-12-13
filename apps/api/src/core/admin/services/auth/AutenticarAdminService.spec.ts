import "reflect-metadata";
import { afterEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { AutenticarAdminService } from "./AutenticarAdminService";
import { AppError } from "../../../../shared/errors/AppError";
import { BCRYPT_CUSTO, hashFicticio, senhas } from "../../../../shared/infra/cripto/senha";
import type { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";

/**
 * core/0028 (E1, E3): o passo da senha do admin faz o MESMO trabalho em todo ramo de falha — a leitura, um
 * `senhas.conferir` e UMA gravação de auditoria —, com o mesmo 401. Hoje é o único oráculo de "este e-mail é admin da
 * plataforma" (o 409 do cadastro só olha `User`), então é aqui que o conserto mais vale.
 */

const SENHA = "cavalo bateria grampo";
const SENHA_HASH = bcrypt.hashSync(SENHA, 4);

function admin(overrides: Record<string, unknown> = {}) {
  return {
    id: "adm1",
    email: "admin@seabratech.com",
    nome: "Operador",
    senhaHash: SENHA_HASH,
    ativo: true,
    totpAtivadoEm: new Date(),
    totpSecretCifrado: "cifrado",
    ...overrides
  };
}

function montar(conta: unknown) {
  const prisma = {
    platformAdmin: {
      findUnique: vi.fn().mockResolvedValue(conta),
      update: vi.fn()
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
  const registrar = vi.fn().mockResolvedValue(undefined);
  const auditoria = { registrar } as unknown as RegistrarAuditoriaService;
  return { servico: new AutenticarAdminService(prisma, auditoria), prisma, registrar };
}

async function tentar(conta: unknown, email: string, senha: string) {
  const compare = vi.spyOn(senhas, "conferir");
  const m = montar(conta);
  const resultado = await m.servico
    .execute({ email, senha, ip: "203.0.113.7" })
    .then((r) => ({ ok: r, erro: null }), (erro: unknown) => ({ ok: null, erro }));
  return { ...m, compare, ...resultado };
}

function confereMesmoTrabalho(r: Awaited<ReturnType<typeof tentar>>, adminId: string | null) {
  expect(r.ok).toBeNull();
  expect(r.erro).toBeInstanceOf(AppError);
  expect(r.erro).toMatchObject({
    statusCode: 401,
    code: "INVALID_CREDENTIALS",
    message: "Credenciais inválidas."
  });
  expect(r.prisma.platformAdmin.findUnique).toHaveBeenCalledTimes(1);
  expect(r.compare).toHaveBeenCalledTimes(1);
  // E3: uma e só uma gravação por tentativa, com o `adminId` de antes da 0028.
  expect(r.registrar).toHaveBeenCalledTimes(1);
  expect(r.registrar).toHaveBeenCalledWith({
    adminId,
    adminEmail: "admin@seabratech.com",
    acao: "admin.login",
    resultado: "recusado",
    ip: "203.0.113.7"
  });
  // Nenhum desafio, nenhum segredo TOTP gravado.
  expect(r.prisma.platformAdmin.update).not.toHaveBeenCalled();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AutenticarAdminService — sem oráculo de tempo (core/0028)", () => {
  it("e-mail inexistente: compara contra o hash fictício e audita com `adminId: null` (CR1)", async () => {
    const r = await tentar(null, "  Admin@SeabraTech.com ", "qualquer");

    confereMesmoTrabalho(r, null);
    const hashComparado = r.compare.mock.calls[0]![1] as string;
    expect(hashComparado).toBe(await hashFicticio());
    expect(bcrypt.getRounds(hashComparado)).toBe(BCRYPT_CUSTO);
    expect(hashComparado).toMatch(/^\$2[aby]\$10\$.{53}$/);
  });

  it("admin inativo: compara contra o hash da conta e audita com o id", async () => {
    const r = await tentar(admin({ ativo: false }), "admin@seabratech.com", "errada");

    confereMesmoTrabalho(r, "adm1");
    expect(r.compare.mock.calls[0]![1]).toBe(SENHA_HASH);
  });

  it("senha errada: compara contra o hash da conta e audita com o id", async () => {
    const r = await tentar(admin(), "admin@seabratech.com", "errada");

    confereMesmoTrabalho(r, "adm1");
    expect(r.compare.mock.calls[0]![1]).toBe(SENHA_HASH);
  });

  it("senha CERTA com admin inativo: o compare confere, e mesmo assim 401, sem desafio e sem `update`", async () => {
    const r = await tentar(admin({ ativo: false }), "admin@seabratech.com", SENHA);

    confereMesmoTrabalho(r, "adm1");
    expect(await r.compare.mock.results[0]!.value).toBe(true);
  });

  it("o caminho feliz não muda: senha certa com TOTP ativo ⇒ desafio `totp`, sem auditoria de recusa", async () => {
    const r = await tentar(admin(), "admin@seabratech.com", SENHA);

    expect(r.erro).toBeNull();
    expect(r.ok).toMatchObject({ desafio: "totp", desafioToken: expect.any(String) });
    expect(r.compare).toHaveBeenCalledTimes(1);
    expect(r.registrar).not.toHaveBeenCalled();
  });
});
