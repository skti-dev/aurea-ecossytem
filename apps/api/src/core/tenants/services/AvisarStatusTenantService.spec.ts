import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { AvisarStatusTenantService } from "./AvisarStatusTenantService";
import { FilaAvisosContaMemoria } from "../../avisos/FilaAvisosContaMemoria";

/** core/0035 — o aviso ao dono na suspensão e na reativação (#48); core/0037 — pela fila com retentativa (#146). */

const prisma = {
  tenant: { findUnique: vi.fn() },
  user: { findMany: vi.fn(), findFirst: vi.fn() }
};
const email = { execute: vi.fn() };
let fila: FilaAvisosContaMemoria;

function servico() {
  return new AvisarStatusTenantService(prisma as never, email as never, fila);
}

/** O `execute` é destacado: espera a microfila esvaziar. */
async function drenar() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

beforeEach(() => {
  vi.clearAllMocks();
  fila = new FilaAvisosContaMemoria();
  prisma.tenant.findUnique.mockResolvedValue({ nome: "Barbearia do Zé", status: "suspenso" });
  prisma.user.findMany.mockResolvedValue([{ id: "u-ze" }, { id: "u-ana" }]);
  prisma.user.findFirst.mockResolvedValue({ nome: "Zé", email: "ze@b.co" });
  email.execute.mockResolvedValue("enviada");
});

describe("AvisarStatusTenantService.execute — enfileira (core/0037)", () => {
  it("um job por DONO, lidos por { tenantId, role: owner }, só com ids", async () => {
    servico().execute({ tenantId: "t1", novoStatus: "suspenso", categoria: "a_pedido" });
    await drenar();

    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", role: "owner" },
      select: { id: true }
    });
    expect(fila.enfileirados).toEqual([
      { tipo: "status_tenant", tenantId: "t1", userId: "u-ze", novoStatus: "suspenso", categoria: "a_pedido" },
      { tipo: "status_tenant", tenantId: "t1", userId: "u-ana", novoStatus: "suspenso", categoria: "a_pedido" }
    ]);
    // Nada de e-mail na requisição: quem envia é o worker.
    expect(email.execute).not.toHaveBeenCalled();
    expect(JSON.stringify(fila.enfileirados)).not.toMatch(/@/);
  });

  it("reativação sem categoria ⇒ o job não leva `categoria`", async () => {
    servico().execute({ tenantId: "t1", novoStatus: "ativo" });
    await drenar();

    expect(fila.enfileirados[0]).toEqual({ tipo: "status_tenant", tenantId: "t1", userId: "u-ze", novoStatus: "ativo" });
  });

  it("é destacado: retorna antes de ler qualquer coisa", () => {
    const retorno = servico().execute({ tenantId: "t1", novoStatus: "ativo" });
    expect(retorno).toBeUndefined();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it("falha de leitura não lança (só log)", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    prisma.user.findMany.mockRejectedValue(new Error("banco fora"));

    expect(() =>
      servico().execute({ tenantId: "t1", novoStatus: "suspenso", categoria: "termos" })
    ).not.toThrow();
    await drenar();

    expect(aviso).toHaveBeenCalledWith("[aviso-conta] falha no aviso", "banco fora");
    aviso.mockRestore();
  });

  it("falha ao enfileirar não lança e não cala os outros donos", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const enfileirar = vi
      .spyOn(fila, "enfileirar")
      .mockRejectedValueOnce(new Error("Redis fora"))
      .mockResolvedValueOnce(undefined);

    servico().execute({ tenantId: "t1", novoStatus: "suspenso", categoria: "termos" });
    await drenar();

    expect(enfileirar).toHaveBeenCalledTimes(2);
    expect(aviso).toHaveBeenCalledWith("[aviso-conta] falha ao enfileirar", "Redis fora");
    aviso.mockRestore();
  });
});

describe("AvisarStatusTenantService.enviar — o worker (core/0037)", () => {
  const JOB = { tenantId: "t1", userId: "u-ze", novoStatus: "suspenso" as const, categoria: "a_pedido" as const };

  it("relê o dono por { id, tenantId, role: owner } e o tenant por id; envia com o orçamento de aviso de conta", async () => {
    expect(await servico().enviar(JOB)).toBe("enviada");

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: "u-ze", tenantId: "t1", role: "owner" },
      select: { nome: true, email: true }
    });
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith({
      where: { id: "t1" },
      select: { nome: true, status: true }
    });
    const [destino, conteudo, orcamento] = email.execute.mock.calls[0]!;
    expect(destino).toBe("ze@b.co");
    expect(conteudo.texto).toContain("foi suspenso no Aurea a seu pedido");
    expect(orcamento.rotulo).toBe("email:aviso-conta");
  });

  it("reativação: o e-mail de volta ao ar", async () => {
    prisma.tenant.findUnique.mockResolvedValue({ nome: "Barbearia do Zé", status: "ativo" });
    await servico().enviar({ tenantId: "t1", userId: "u-ze", novoStatus: "ativo" });

    expect(email.execute.mock.calls[0]![1].assunto).toBe("Seu estabelecimento voltou ao ar no Aurea");
  });

  it("status atual diferente do job ⇒ 'desatualizado', nada enviado", async () => {
    prisma.tenant.findUnique.mockResolvedValue({ nome: "Barbearia do Zé", status: "ativo" });

    expect(await servico().enviar(JOB)).toBe("desatualizado");
    expect(email.execute).not.toHaveBeenCalled();
  });

  it("ISOLAMENTO: dono de outro tenant (findFirst ⇒ null) ou tenant sumido ⇒ 'ausente', nada enviado", async () => {
    prisma.user.findFirst.mockResolvedValueOnce(null);
    expect(await servico().enviar(JOB)).toBe("ausente");
    prisma.tenant.findUnique.mockResolvedValueOnce(null);
    expect(await servico().enviar(JOB)).toBe("ausente");
    expect(email.execute).not.toHaveBeenCalled();
  });

  it("throttle volta como desfecho (o worker decide), sem lançar", async () => {
    email.execute.mockResolvedValue("throttle");
    expect(await servico().enviar(JOB)).toBe("throttle");
  });

  it("falha do canal LANÇA (o BullMQ tenta de novo), sem o endereço e sem `cause` (G2)", async () => {
    const original = Object.assign(new Error("SES recusou ze@b.co"), { rejected: ["ze@b.co"] });
    email.execute.mockRejectedValue(original);

    const erro = await servico().enviar(JOB).catch((e: Error) => e);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toBe("Error: SES recusou <destino>");
    expect((erro as Error).cause).toBeUndefined();
    expect(JSON.stringify({ ...(erro as object), m: (erro as Error).message })).not.toContain("ze@b.co");
  });
});
