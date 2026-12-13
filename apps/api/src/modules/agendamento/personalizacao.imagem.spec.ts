import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { TipoImagemPersonalizacao } from "@aurea/contracts";
import { SubirImagemPersonalizacaoService } from "./services/personalizacao/SubirImagemPersonalizacaoService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** PNG 1x1 válido (base64) — passa na validação por bytes (`image-size`). */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

/** Mesmo PNG com as dimensões do cabeçalho remendadas (image-size lê offset 16/20). */
function pngComDimensao(w: number, h: number): Buffer {
  const b = Buffer.from(PNG_1X1);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'
);

function montar(storageOk = true) {
  const storage = {
    configurado: vi.fn().mockReturnValue(storageOk),
    salvar: vi.fn().mockResolvedValue(undefined),
    remover: vi.fn().mockResolvedValue(undefined),
    urlPublica: (k: string) => `https://cdn.test/${k}`
  };
  const prisma = {
    personalizacaoAgendamento: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({
        corPrimaria: "#6366F1",
        iconePreset: "aurea",
        servicoGenero: "m",
        profissionalGenero: "m",
        rotulos: {},
        logoKey: "personalizacao/abc/logo-xyz.png",
        iconeFundoKey: null
      })
    }
  };
  const service = new SubirImagemPersonalizacaoService(prisma as Any, storage as Any);
  return { service, storage, prisma };
}

describe("Upload de imagem de marca (0008) — endurecimento", () => {
  it("aceita PNG válido; chave usa prefixo OPACO (sem tenantId) e ext do mime; grava Content-Type validado", async () => {
    const { service, storage, prisma } = montar();

    await service.execute({ tenantId: "t1", tipo: "logo", buffer: PNG_1X1 });

    const [chave, , contentType] = storage.salvar.mock.calls[0]!;
    expect(chave).toMatch(/^personalizacao\/[0-9a-f]{24}\/logo-[0-9a-f]{12}\.png$/);
    expect(chave).not.toContain("t1"); // prefixo opaco, não o tenantId
    expect(contentType).toBe("image/png"); // do tipo validado, não do cliente
    const arg = prisma.personalizacaoAgendamento.upsert.mock.calls[0]![0];
    expect(arg.where).toEqual({ tenantId: "t1" });
    expect(arg.create.logoKey).toBe(chave);
    expect(arg.create.midiaPrefixo).toMatch(/^[0-9a-f]{24}$/);
  });

  it("rejeita SVG mesmo com bytes de <script> (evita stored-XSS no bucket público)", async () => {
    const { service, storage } = montar();
    await expect(
      service.execute({ tenantId: "t1", tipo: "logo", buffer: SVG })
    ).rejects.toMatchObject({ code: "IMAGEM_TIPO" });
    expect(storage.salvar).not.toHaveBeenCalled();
  });

  it("rejeita buffer que não é imagem (validação pelos bytes)", async () => {
    const { service } = montar();
    await expect(
      service.execute({
        tenantId: "t1",
        tipo: "logo",
        buffer: Buffer.from("isto não é imagem")
      })
    ).rejects.toMatchObject({ code: "IMAGEM_INVALIDA" });
  });

  it("rejeita arquivo acima do teto de tamanho", async () => {
    const { service } = montar();
    await expect(
      service.execute({
        tenantId: "t1",
        tipo: "logo",
        buffer: Buffer.alloc(2 * 1024 * 1024 + 1)
      })
    ).rejects.toMatchObject({ code: "IMAGEM_GRANDE" });
  });

  it("rejeita dimensão acima do teto", async () => {
    const { service } = montar();
    await expect(
      service.execute({
        tenantId: "t1",
        tipo: "logo",
        buffer: pngComDimensao(3000, 3000)
      })
    ).rejects.toMatchObject({ code: "IMAGEM_DIMENSAO" });
  });

  it("fail-closed: storage não configurado ⇒ recusa e não grava", async () => {
    const { service, storage } = montar(false);
    await expect(
      service.execute({ tenantId: "t1", tipo: "logo", buffer: PNG_1X1 })
    ).rejects.toMatchObject({ code: "STORAGE_INDISPONIVEL" });
    expect(storage.salvar).not.toHaveBeenCalled();
  });

  it("troca de imagem: apaga o objeto ANTIGO no R2 (não deixa órfão)", async () => {
    const { service, storage, prisma } = montar();
    prisma.personalizacaoAgendamento.findUnique.mockResolvedValueOnce({
      midiaPrefixo: "abc",
      logoKey: "personalizacao/abc/logo-antiga.png",
      iconeFundoKey: null
    });

    await service.execute({ tenantId: "t1", tipo: "logo", buffer: PNG_1X1 });

    const [chaveNova] = storage.salvar.mock.calls[0]!;
    expect(storage.remover).toHaveBeenCalledTimes(1);
    expect(storage.remover).toHaveBeenCalledWith("personalizacao/abc/logo-antiga.png");
    expect(storage.remover).not.toHaveBeenCalledWith(chaveNova); // remove a velha, nunca a nova
  });

  it("troca de imagem: reusa o prefixo opaco existente (não gera outro)", async () => {
    const { service, storage, prisma } = montar();
    prisma.personalizacaoAgendamento.findUnique.mockResolvedValueOnce({
      midiaPrefixo: "abc",
      logoKey: null,
      iconeFundoKey: null
    });

    await service.execute({ tenantId: "t1", tipo: "logo", buffer: PNG_1X1 });

    const [chaveNova] = storage.salvar.mock.calls[0]!;
    expect(chaveNova).toMatch(/^personalizacao\/abc\/logo-/);
    expect(storage.remover).not.toHaveBeenCalled(); // não havia objeto antigo
  });

  it("1º upload (sem chave anterior) ⇒ não tenta apagar nada no R2", async () => {
    const { service, storage } = montar(); // findUnique ⇒ null
    await service.execute({ tenantId: "t1", tipo: "logo", buffer: PNG_1X1 });
    expect(storage.remover).not.toHaveBeenCalled();
  });

  it("contrato: TipoImagemPersonalizacao aceita só logo/iconeFundo (anti-traversal no :tipo)", () => {
    expect(TipoImagemPersonalizacao.safeParse("logo").success).toBe(true);
    expect(TipoImagemPersonalizacao.safeParse("iconeFundo").success).toBe(true);
    expect(TipoImagemPersonalizacao.safeParse("../outro-tenant").success).toBe(false);
  });
});
