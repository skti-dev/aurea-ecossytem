import { afterEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

type ModuloSenha = typeof import("./senha");
const abertos: ModuloSenha[] = [];

/**
 * Cada teste importa o módulo de novo: a memória do hash é por módulo, e o teste da memoização precisa dela vazia. Cada
 * import é também um pool novo (core/0033), encerrado no `afterEach`.
 */
async function moduloNovo(): Promise<ModuloSenha> {
  vi.resetModules();
  const m = await import("./senha");
  abertos.push(m);
  return m;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(abertos.splice(0).map((m) => m.encerrarPoolDeSenhaParaTestes()));
});

describe("hashFicticio (core/0028, E4)", () => {
  it("é um hash bcrypt válido, com o custo dos reais lido do próprio hash", async () => {
    const { hashFicticio, BCRYPT_CUSTO } = await moduloNovo();
    const hash = await hashFicticio();

    expect(BCRYPT_CUSTO).toBe(10);
    expect(bcrypt.getRounds(hash)).toBe(BCRYPT_CUSTO);
    // 60 caracteres: com outro tamanho o bcryptjs devolve `false` sem fazer o trabalho (G6).
    expect(hash).toMatch(/^\$2[aby]\$10\$.{53}$/);
  });

  it("é gerado uma vez por processo: duas chamadas, a mesma string e um só hash", async () => {
    const { hashFicticio, senhas } = await moduloNovo();
    const espiao = vi.spyOn(senhas, "gerarHash");

    const [a, b] = await Promise.all([hashFicticio(), hashFicticio()]);
    const c = await hashFicticio();

    expect(a).toBe(b);
    expect(a).toBe(c);
    expect(espiao).toHaveBeenCalledTimes(1);
  });

  it("não confere com senha nenhuma que se possa adivinhar", async () => {
    const { hashFicticio, senhas } = await moduloNovo();
    const hash = await hashFicticio();

    for (const senha of ["", "demo1234", "x".repeat(200)]) {
      expect(await senhas.conferir(senha, hash)).toBe(false);
    }
  });

  it("a senha fictícia é aleatória: dois processos, dois hashes que não conferem um com a senha do outro", async () => {
    const m1 = await moduloNovo();
    const e1 = vi.spyOn(m1.senhas, "gerarHash");
    const h1 = await m1.hashFicticio();
    const m2 = await moduloNovo();
    const e2 = vi.spyOn(m2.senhas, "gerarHash");
    const h2 = await m2.hashFicticio();
    const [senha1] = e1.mock.calls[0] as [string];
    const [senha2] = e2.mock.calls[0] as [string];

    expect(senha1).not.toBe(senha2);
    expect(senha1.length).toBeGreaterThanOrEqual(43); // 32 bytes em base64url
    expect(h1).not.toBe(h2);
    expect(bcrypt.compareSync(senha2, h1)).toBe(false);
  });

  it("uma falha na geração não fica memorizada", async () => {
    const { hashFicticio, senhas } = await moduloNovo();
    const espiao = vi.spyOn(senhas, "gerarHash");
    espiao.mockImplementationOnce(() => Promise.reject(new Error("falhou")));

    await expect(hashFicticio()).rejects.toThrow("falhou");
    const hash = await hashFicticio();

    expect(bcrypt.getRounds(hash)).toBe(10);
    expect(espiao).toHaveBeenCalledTimes(2);
  });

  it("preaquecer gera o hash, e a chamada seguinte não gera de novo", async () => {
    const { hashFicticio, preaquecerHashFicticio, senhas } = await moduloNovo();
    const espiao = vi.spyOn(senhas, "gerarHash");

    preaquecerHashFicticio();
    await hashFicticio();

    expect(espiao).toHaveBeenCalledTimes(1);
  });
});

describe("senhas — o ponto único (core/0033, E1–E3)", () => {
  it("gerarHash sai com o custo BCRYPT_CUSTO e confere na thread principal e no pool", async () => {
    const { senhas, BCRYPT_CUSTO } = await moduloNovo();
    const hash = await senhas.gerarHash("minha senha");

    expect(bcrypt.getRounds(hash)).toBe(BCRYPT_CUSTO);
    expect(bcrypt.compareSync("minha senha", hash)).toBe(true);
    expect(await senhas.conferir("minha senha", hash)).toBe(true);
    expect(await senhas.conferir("outra", hash)).toBe(false);
  });

  it("um hash gravado antes da 0033 (bcryptjs na thread principal) confere sem rehash", async () => {
    const { senhas } = await moduloNovo();
    const gravado = bcrypt.hashSync("senha antiga", 10);
    expect(await senhas.conferir("senha antiga", gravado)).toBe(true);
  });

  it("o cadastro pede prioridade de fundo, e ela gera o mesmo hash válido", async () => {
    const { senhas } = await moduloNovo();
    const hash = await senhas.gerarHash("cadastro", "fundo");
    expect(bcrypt.compareSync("cadastro", hash)).toBe(true);
  });
});
