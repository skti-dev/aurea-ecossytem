import "reflect-metadata";
import { afterEach, describe, it, expect, vi } from "vitest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { AutenticarAssinanteService } from "./AutenticarAssinanteService";
import { AppError } from "../../../shared/errors/AppError";
import { BCRYPT_CUSTO, hashFicticio, senhas } from "../../../shared/infra/cripto/senha";

const tenantAtivo = { id: "t1", nome: "Demo", slug: "demo", status: "ativo" };
const SENHA_HASH = bcrypt.hashSync("demo1234", 8);

/** O tenant é uma leitura própria desde a core/0028 (D2a): `tenants` é o que o banco tem, por id. */
function prismaFake(user?: unknown, tenants: Array<typeof tenantAtivo> = [tenantAtivo]) {
  return {
    user: { findUnique: vi.fn().mockResolvedValue(user ?? null) },
    tenant: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        tenants.find((t) => t.id === where.id) ?? null
      )
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function usuario(overrides: Record<string, unknown> = {}) {
  return {
    id: "u1",
    tenantId: "t1",
    nome: "Dono",
    email: "owner@demo.local",
    senhaHash: SENHA_HASH,
    role: "owner",
    ...overrides
  };
}

const suspenso = { ...tenantAtivo, status: "suspenso" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AutenticarAssinanteService", () => {
  it("autentica e emite JWT com sub e tenantId corretos", async () => {
    const prisma = prismaFake(usuario());

    const out = await new AutenticarAssinanteService(prisma).execute({
      email: "owner@demo.local",
      senha: "demo1234"
    });

    expect(out.user).toMatchObject({ id: "u1", email: "owner@demo.local", role: "owner" });
    expect(out.tenant.slug).toBe("demo");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload = jwt.decode(out.token) as any;
    expect(payload.sub).toBe("u1");
    expect(payload.tenantId).toBe("t1");
  });

  it("rejeita senha incorreta com 401 genérico", async () => {
    const prisma = prismaFake(usuario());

    await expect(
      new AutenticarAssinanteService(prisma).execute({
        email: "owner@demo.local",
        senha: "errada"
      })
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejeita e-mail inexistente com 401 genérico", async () => {
    const prisma = prismaFake(null);
    await expect(
      new AutenticarAssinanteService(prisma).execute({ email: "x@y.z", senha: "s" })
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejeita tenant suspenso", async () => {
    const prisma = prismaFake(usuario(), [suspenso]);
    await expect(
      new AutenticarAssinanteService(prisma).execute({
        email: "owner@demo.local",
        senha: "demo1234"
      })
    ).rejects.toBeInstanceOf(AppError);
  });

  it("resolve o usuário pelo e-mail e o tenant pelo tenantId DO USUÁRIO (isolamento)", async () => {
    const prisma = prismaFake(usuario());

    await new AutenticarAssinanteService(prisma).execute({
      email: "owner@demo.local",
      senha: "demo1234"
    });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: "owner@demo.local" } });
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith({ where: { id: "t1" } });
  });
});

/**
 * core/0028 (E1): todo ramo de falha faz o MESMO trabalho caro — um `senhas.conferir` e as duas leituras —, e o 401 é
 * o mesmo objeto de erro. O tempo não pode separar "sem conta", "tenant suspenso" e "senha errada".
 */
describe("AutenticarAssinanteService — sem oráculo de tempo (core/0028)", () => {
  async function falha(prisma: ReturnType<typeof prismaFake>, email: string, senha: string) {
    const compare = vi.spyOn(senhas, "conferir");
    const erro = await new AutenticarAssinanteService(prisma)
      .execute({ email, senha })
      .then(() => null, (e: unknown) => e);
    return { compare, erro };
  }

  function confereMesmoTrabalho(
    prisma: ReturnType<typeof prismaFake>,
    compare: unknown,
    erro: unknown
  ) {
    expect(erro).toBeInstanceOf(AppError);
    expect(erro).toMatchObject({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
      message: "Credenciais inválidas."
    });
    expect(compare).toHaveBeenCalledTimes(1);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.tenant.findUnique).toHaveBeenCalledTimes(1);
  }

  it("e-mail inexistente: compara contra o hash fictício (custo e formato dos reais) e lê um tenant que não existe", async () => {
    const prisma = prismaFake(null);
    const { compare, erro } = await falha(prisma, "ninguem@x.co", "qualquer");

    confereMesmoTrabalho(prisma, compare, erro);
    const hashComparado = compare.mock.calls[0]![1] as string;
    expect(hashComparado).toBe(await hashFicticio());
    expect(bcrypt.getRounds(hashComparado)).toBe(BCRYPT_CUSTO);
    expect(hashComparado).toMatch(/^\$2[aby]\$10\$.{53}$/);
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith({
      where: { id: "00000000-0000-0000-0000-000000000000" }
    });
  });

  it("tenant suspenso: compara contra o hash da conta", async () => {
    const prisma = prismaFake(usuario(), [suspenso]);
    const { compare, erro } = await falha(prisma, "owner@demo.local", "errada");

    confereMesmoTrabalho(prisma, compare, erro);
    expect(compare.mock.calls[0]![1]).toBe(SENHA_HASH);
  });

  it("tenant não encontrado (defensivo — a relação é obrigatória): compara contra o hash da conta", async () => {
    const prisma = prismaFake(usuario(), []);
    const { compare, erro } = await falha(prisma, "owner@demo.local", "errada");

    confereMesmoTrabalho(prisma, compare, erro);
    expect(compare.mock.calls[0]![1]).toBe(SENHA_HASH);
  });

  it("senha errada: compara contra o hash da conta", async () => {
    const prisma = prismaFake(usuario());
    const { compare, erro } = await falha(prisma, "owner@demo.local", "errada");

    confereMesmoTrabalho(prisma, compare, erro);
    expect(compare.mock.calls[0]![1]).toBe(SENHA_HASH);
  });

  it("senha CERTA com tenant suspenso: o compare confere, e mesmo assim é o 401 de sempre", async () => {
    const prisma = prismaFake(usuario(), [suspenso]);
    const { compare, erro } = await falha(prisma, "owner@demo.local", "demo1234");

    confereMesmoTrabalho(prisma, compare, erro);
    expect(await compare.mock.results[0]!.value).toBe(true);
  });
});
