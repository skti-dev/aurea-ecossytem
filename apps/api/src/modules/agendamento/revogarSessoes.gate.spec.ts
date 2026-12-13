import "reflect-metadata";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { RevogarSessoesConsumidorDoTenantService } from "./services/consumidor/RevogarSessoesConsumidorDoTenantService";

/**
 * A porta da alavanca do admin (agendamento/0041, #108; G1 do invariantes-guard).
 *
 * A implementação recebe a TRANSAÇÃO do admin — a única escrita da área administrativa numa tabela de
 * módulo. O gate do admin (`core/admin/routes.gate.spec.ts`) só lê `core/admin`; este lê o lado do módulo
 * e trava que ele faz exatamente uma coisa: `sessaoConsumidor.deleteMany({ where: { tenantId } })`, sem
 * ler, sem devolver valor, sem tocar outro modelo.
 */
const FONTE = readFileSync(
  join(__dirname, "services", "consumidor", "RevogarSessoesConsumidorDoTenantService.ts"),
  "utf8"
)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");

describe("[0041] RevogarSessoesConsumidorDoTenantService — só o deleteMany por tenant", () => {
  it("o único acesso ao banco é `db.sessaoConsumidor.deleteMany({ where: { tenantId } })`", () => {
    const acessos = [...FONTE.matchAll(/\bdb\.(\w+)\.(\w+)\(/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(acessos).toEqual(["sessaoConsumidor.deleteMany"]);
    expect(FONTE).toMatch(/db\.sessaoConsumidor\.deleteMany\(\{\s*where:\s*\{\s*tenantId\s*\}\s*\}\)/);
  });

  it("não devolve nada ao admin", () => {
    expect(FONTE).toMatch(/Promise<void>/);
    expect(FONTE).not.toMatch(/\breturn\s+[^;\s]/);
  });

  it("apaga só do tenant dado, no cliente dado", async () => {
    const deleteMany = vi.fn(async () => ({ count: 2 }));
    const db = { sessaoConsumidor: { deleteMany } } as unknown as Prisma.TransactionClient;
    await new RevogarSessoesConsumidorDoTenantService().revogar(db, "t1");
    expect(deleteMany).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
  });

  it.each([[""], [undefined], [null]])(
    "tenantId %j: lança SEM tocar o banco (no Prisma, `undefined` no where apagaria de todos — G4)",
    async (tenantId) => {
      const deleteMany = vi.fn();
      const db = { sessaoConsumidor: { deleteMany } } as unknown as Prisma.TransactionClient;
      await expect(
        new RevogarSessoesConsumidorDoTenantService().revogar(db, tenantId as unknown as string)
      ).rejects.toThrow(/tenantId vazio/);
      expect(deleteMany).not.toHaveBeenCalled();
    }
  );
});
