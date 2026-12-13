import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { resolverSlugUnico } from "./resolverSlugUnico";

/** tx fake: `slugsExistentes` são os slugs já ocupados no banco. */
function txFake(slugsExistentes: string[] = []) {
  const ocupados = new Set(slugsExistentes);
  return {
    tenant: {
      findUnique: vi.fn(async ({ where }: { where: { slug: string } }) =>
        ocupados.has(where.slug) ? { id: "existente" } : null
      )
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("resolverSlugUnico", () => {
  it("usa o slug base quando está livre", async () => {
    const tx = txFake();
    await expect(resolverSlugUnico(tx, "Barbearia do Zé")).resolves.toBe("barbearia-do-ze");
  });

  it("aplica sufixo -2 quando o base já existe", async () => {
    const tx = txFake(["barbearia-do-ze"]);
    await expect(resolverSlugUnico(tx, "Barbearia do Zé")).resolves.toBe("barbearia-do-ze-2");
  });

  it("avança para -3 quando base e -2 estão ocupados", async () => {
    const tx = txFake(["salao", "salao-2"]);
    await expect(resolverSlugUnico(tx, "Salão")).resolves.toBe("salao-3");
  });

  it("sufixa slugs reservados sem nem consultar o banco para o reservado", async () => {
    const tx = txFake();
    // "Admin" → "admin" (reservado) → pula direto para "admin-2".
    await expect(resolverSlugUnico(tx, "Admin")).resolves.toBe("admin-2");
    expect(tx.tenant.findUnique).not.toHaveBeenCalledWith({
      where: { slug: "admin" },
      select: { id: true }
    });
  });

  it("sufixa 'onboarding' (reservado que colide com a própria rota)", async () => {
    const tx = txFake();
    await expect(resolverSlugUnico(tx, "Onboarding")).resolves.toBe("onboarding-2");
  });

  it("consulta sempre por slug (base do isolamento do link público)", async () => {
    const tx = txFake();
    await resolverSlugUnico(tx, "Loja Nova");
    expect(tx.tenant.findUnique).toHaveBeenCalledWith({
      where: { slug: "loja-nova" },
      select: { id: true }
    });
  });
});
