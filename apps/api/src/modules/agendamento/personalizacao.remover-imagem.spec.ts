import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { RemoverImagemPersonalizacaoService } from "./services/personalizacao/RemoverImagemPersonalizacaoService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Linha de retorno do `update` (forma de `personalizacaoSelect`). */
const ROW = {
  corPrimaria: "#6366F1",
  iconePreset: "aurea",
  servicoGenero: "m",
  profissionalGenero: "m",
  rotulos: {},
  logoKey: null,
  iconeFundoKey: null
};

/**
 * @param atual  o que o `findUnique` devolve (null ⇒ tenant sem linha de personalização).
 * @param storageOk  `storage.configurado()`.
 */
function montar(
  atual: { logoKey: string | null; iconeFundoKey: string | null } | null,
  storageOk = true
) {
  const storage = {
    configurado: vi.fn().mockReturnValue(storageOk),
    salvar: vi.fn().mockResolvedValue(undefined),
    remover: vi.fn().mockResolvedValue(undefined),
    urlPublica: (k: string) => `https://cdn.test/${k}`
  };
  const prisma = {
    personalizacaoAgendamento: {
      findUnique: vi.fn().mockResolvedValue(atual),
      update: vi.fn().mockResolvedValue(ROW)
    }
  };
  const service = new RemoverImagemPersonalizacaoService(prisma as Any, storage as Any);
  return { service, storage, prisma };
}

describe("Remoção de imagem de marca (0008) — hard delete no R2", () => {
  it("apaga o objeto no R2 com a chave EXATA da logo e zera só logoKey", async () => {
    const { service, storage, prisma } = montar({
      logoKey: "personalizacao/abc/logo-xyz.png",
      iconeFundoKey: "personalizacao/abc/iconeFundo-000.png"
    });

    await service.execute({ tenantId: "t1", tipo: "logo" });

    // hard delete de verdade, na chave certa (não a do ícone de fundo).
    expect(storage.remover).toHaveBeenCalledTimes(1);
    expect(storage.remover).toHaveBeenCalledWith("personalizacao/abc/logo-xyz.png");
    // isolamento + só o campo pedido é zerado.
    const arg = prisma.personalizacaoAgendamento.update.mock.calls[0]![0];
    expect(arg.where).toEqual({ tenantId: "t1" });
    expect(arg.data).toEqual({ logoKey: null });
  });

  it("apaga o objeto do ícone de fundo com a chave certa e zera só iconeFundoKey", async () => {
    const { service, storage, prisma } = montar({
      logoKey: "personalizacao/abc/logo-xyz.png",
      iconeFundoKey: "personalizacao/abc/iconeFundo-000.png"
    });

    await service.execute({ tenantId: "t1", tipo: "iconeFundo" });

    expect(storage.remover).toHaveBeenCalledWith("personalizacao/abc/iconeFundo-000.png");
    const arg = prisma.personalizacaoAgendamento.update.mock.calls[0]![0];
    expect(arg.data).toEqual({ iconeFundoKey: null });
  });

  it("idempotente: chave já null ⇒ não chama o storage (nada a apagar)", async () => {
    const { service, storage } = montar({ logoKey: null, iconeFundoKey: null });

    await service.execute({ tenantId: "t1", tipo: "logo" });

    expect(storage.remover).not.toHaveBeenCalled();
  });

  it("sem linha de personalização ⇒ no-op (não atualiza nem toca no storage)", async () => {
    const { service, storage, prisma } = montar(null);

    await service.execute({ tenantId: "t1", tipo: "logo" });

    expect(prisma.personalizacaoAgendamento.update).not.toHaveBeenCalled();
    expect(storage.remover).not.toHaveBeenCalled();
  });

  it("storage não configurado ⇒ zera no banco mas não tenta apagar no R2", async () => {
    const { service, storage, prisma } = montar(
      { logoKey: "personalizacao/abc/logo-xyz.png", iconeFundoKey: null },
      false
    );

    await service.execute({ tenantId: "t1", tipo: "logo" });

    expect(prisma.personalizacaoAgendamento.update).toHaveBeenCalledTimes(1);
    expect(storage.remover).not.toHaveBeenCalled();
  });

  it("best-effort: falha ao apagar no R2 NÃO derruba a remoção lógica", async () => {
    const { service, storage } = montar({
      logoKey: "personalizacao/abc/logo-xyz.png",
      iconeFundoKey: null
    });
    storage.remover.mockRejectedValueOnce(new Error("R2 fora do ar"));

    // não rejeita: o objeto órfão é tolerável, a remoção lógica prevalece.
    await expect(
      service.execute({ tenantId: "t1", tipo: "logo" })
    ).resolves.toBeTruthy();
    expect(storage.remover).toHaveBeenCalledOnce();
  });
});
