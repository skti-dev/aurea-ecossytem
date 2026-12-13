import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALTERACOES_NOME_NO_HISTORICO } from "@aurea/contracts";
import { ObterHistoricoNomeService } from "./ObterHistoricoNomeService";

/** core/0040 (#77a) — o histórico do nome, só do próprio tenant, com o autor pelo nome. */

const prisma = {
  historicoNomeEstabelecimento: { findMany: vi.fn() },
  user: { findMany: vi.fn() }
};

const servico = () => new ObterHistoricoNomeService(prisma as never);

function linha(i: number, alteradoPor = "u-ze") {
  return {
    nomeAnterior: `Nome ${i}`,
    nomeNovo: `Nome ${i + 1}`,
    alteradoPor,
    criadoEm: new Date(Date.UTC(2026, 10, 13, 12, 0, 0) - i * 60_000)
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prisma.historicoNomeEstabelecimento.findMany.mockResolvedValue([linha(0)]);
  prisma.user.findMany.mockResolvedValue([{ id: "u-ze", nome: "José da Silva" }]);
});

describe("ObterHistoricoNomeService", () => {
  it("lê só o tenant pedido, da mais nova para a mais antiga, um a mais que o teto", async () => {
    await servico().execute("t1");
    expect(prisma.historicoNomeEstabelecimento.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t1" },
      orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
      take: ALTERACOES_NOME_NO_HISTORICO + 1,
      select: { nomeAnterior: true, nomeNovo: true, alteradoPor: true, criadoEm: true }
    });
  });

  it("os autores são lidos por { id in, tenantId }, sem repetir ids", async () => {
    prisma.historicoNomeEstabelecimento.findMany.mockResolvedValue([linha(0), linha(1), linha(2, "u-ana")]);
    await servico().execute("t1");
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["u-ze", "u-ana"] }, tenantId: "t1" },
      select: { id: true, nome: true }
    });
  });

  it("projeção explícita: nome anterior, novo, autor pelo nome e instante ISO — nada mais", async () => {
    const out = await servico().execute("t1");
    expect(out).toEqual({
      itens: [
        {
          nomeAnterior: "Nome 0",
          nomeNovo: "Nome 1",
          alteradoPorNome: "José da Silva",
          criadoEm: "2026-11-13T12:00:00.000Z"
        }
      ],
      temMais: false
    });
    expect(JSON.stringify(out)).not.toMatch(/u-ze|tenantId|alteradoPor"/);
  });

  it("autor que não existe mais (ou de outro tenant: o findMany filtrado não o devolve) ⇒ null", async () => {
    prisma.historicoNomeEstabelecimento.findMany.mockResolvedValue([linha(0, "u-outro")]);
    prisma.user.findMany.mockResolvedValue([]);
    const out = await servico().execute("t1");
    expect(out.itens[0]!.alteradoPorNome).toBeNull();
  });

  it(`corta em ${ALTERACOES_NOME_NO_HISTORICO} e avisa que há mais`, async () => {
    const muitas = Array.from({ length: ALTERACOES_NOME_NO_HISTORICO + 1 }, (_, i) => linha(i));
    prisma.historicoNomeEstabelecimento.findMany.mockResolvedValue(muitas);
    const out = await servico().execute("t1");
    expect(out.itens).toHaveLength(ALTERACOES_NOME_NO_HISTORICO);
    expect(out.temMais).toBe(true);
    expect(out.itens[0]!.nomeAnterior).toBe("Nome 0");
  });

  it("exatamente o teto ⇒ temMais false", async () => {
    const todas = Array.from({ length: ALTERACOES_NOME_NO_HISTORICO }, (_, i) => linha(i));
    prisma.historicoNomeEstabelecimento.findMany.mockResolvedValue(todas);
    expect((await servico().execute("t1")).temMais).toBe(false);
  });

  it("sem alteração nenhuma ⇒ lista vazia, e nem consulta usuários", async () => {
    prisma.historicoNomeEstabelecimento.findMany.mockResolvedValue([]);
    expect(await servico().execute("t1")).toEqual({ itens: [], temMais: false });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it.each(["", undefined as unknown as string])(
    "tenantId vazio (%j) ⇒ erro genérico ANTES de qualquer leitura",
    async (vazio) => {
      await expect(servico().execute(vazio)).rejects.toThrow("tenantId obrigatório");
      expect(prisma.historicoNomeEstabelecimento.findMany).not.toHaveBeenCalled();
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    }
  );
});
