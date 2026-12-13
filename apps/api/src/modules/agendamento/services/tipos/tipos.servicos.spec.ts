import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { MAX_TIPOS, TipoInput } from "@aurea/contracts";
import { CriarTipoService } from "./CriarTipoService";
import { AtualizarTipoService } from "./AtualizarTipoService";
import { ExcluirTipoService } from "./ExcluirTipoService";
import { ListarTiposService } from "./ListarTiposService";
import { DefinirTiposDoServicoService } from "./DefinirTiposDoServicoService";
import { ListarServicosService } from "../servicos/ListarServicosService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const T = "t1";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const tipoLido = { id: U(1), nome: "Cor", multipla: false, opcoes: [] };

describe("CRUD de tipos (0025) — isolamento por tenant", () => {
  it("listar e a releitura trazem o modo de observação da opção (A-1: sem ele, salvar desligaria)", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    await new ListarTiposService({ tipo: { findMany } } as Any).execute({ tenantId: T });
    expect(findMany.mock.calls[0]![0].select.opcoes.select).toHaveProperty("observacao", true);
  });

  it("listar filtra tipos E opções por tenantId", async () => {
    const findMany = vi.fn().mockResolvedValue([tipoLido]);
    const out = await new ListarTiposService({ tipo: { findMany } } as Any).execute({ tenantId: T });
    expect(out).toEqual([tipoLido]);
    const args = findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ tenantId: T });
    expect(args.select.opcoes.where).toEqual({ tenantId: T });
  });

  describe("criar", () => {
    const input = TipoInput.parse({
      nome: "Cor",
      multipla: false,
      opcoes: [
        { nome: "Loiro", acrescimoCentavos: 4000, acrescimoMin: 30 },
        { nome: "Ruivo", observacao: "obrigatoria" }
      ]
    });

    it("grava tenantId no tipo e em cada opção, com a ordem do pedido", async () => {
      const create = vi.fn().mockResolvedValue(tipoLido);
      const prisma = { tipo: { count: vi.fn().mockResolvedValue(0), create } } as Any;
      await new CriarTipoService(prisma).execute({ tenantId: T, input });
      const data = create.mock.calls[0]![0].data;
      expect(data.tenantId).toBe(T);
      expect(data.opcoes.create).toEqual([
        {
          tenantId: T,
          nome: "Loiro",
          acrescimoCentavos: 4000,
          acrescimoMin: 30,
          observacao: "desligada",
          ordem: 0
        },
        {
          tenantId: T,
          nome: "Ruivo",
          acrescimoCentavos: 0,
          acrescimoMin: 0,
          observacao: "obrigatoria",
          ordem: 1
        }
      ]);
      expect(prisma.tipo.count).toHaveBeenCalledWith({ where: { tenantId: T } });
    });

    it(`no teto de ${MAX_TIPOS} tipos → 422 LIMITE_TIPOS, sem criar`, async () => {
      const create = vi.fn();
      const prisma = { tipo: { count: vi.fn().mockResolvedValue(MAX_TIPOS), create } } as Any;
      await expect(new CriarTipoService(prisma).execute({ tenantId: T, input })).rejects.toMatchObject({
        statusCode: 422,
        code: "LIMITE_TIPOS"
      });
      expect(create).not.toHaveBeenCalled();
    });

    it("opção com id na criação → 400, sem consultar", async () => {
      const prisma = { tipo: { count: vi.fn(), create: vi.fn() } } as Any;
      const comId = { ...input, opcoes: [{ ...input.opcoes[0]!, id: U(9) }] };
      await expect(
        new CriarTipoService(prisma).execute({ tenantId: T, input: comId })
      ).rejects.toMatchObject({ statusCode: 400, code: "OPCAO_INVALIDA" });
      expect(prisma.tipo.count).not.toHaveBeenCalled();
    });
  });

  describe("editar", () => {
    function prismaEdicao(atual: unknown, relido: unknown = tipoLido) {
      const tx = vi.fn().mockResolvedValue([]);
      return {
        $transaction: tx,
        tipo: {
          findFirst: vi.fn().mockResolvedValueOnce(atual).mockResolvedValueOnce(relido),
          updateMany: vi.fn().mockReturnValue("upd-tipo")
        },
        opcaoTipo: {
          deleteMany: vi.fn().mockReturnValue("del"),
          updateMany: vi.fn().mockReturnValue("upd"),
          create: vi.fn().mockReturnValue("new")
        }
      } as Any;
    }
    const input = (opcoes: { id?: string; nome: string }[]) =>
      TipoInput.parse({ nome: "Cor", multipla: true, opcoes });

    it("tipo de outro tenant (não achado por {id, tenantId}) → 404, sem gravar", async () => {
      const prisma = prismaEdicao(null);
      await expect(
        new AtualizarTipoService(prisma).execute({ tenantId: T, id: U(1), input: input([{ nome: "A" }]) })
      ).rejects.toMatchObject({ statusCode: 404, code: "TIPO_NOT_FOUND" });
      expect(prisma.tipo.findFirst.mock.calls[0]![0].where).toEqual({ id: U(1), tenantId: T });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("id de opção que não é deste tipo/tenant → 404 OPCAO_NOT_FOUND, sem gravar", async () => {
      const prisma = prismaEdicao({ id: U(1), opcoes: [{ id: U(10) }] });
      await expect(
        new AtualizarTipoService(prisma).execute({
          tenantId: T,
          id: U(1),
          input: input([{ id: U(99), nome: "Intrusa" }])
        })
      ).rejects.toMatchObject({ statusCode: 404, code: "OPCAO_NOT_FOUND" });
      expect(prisma.tipo.findFirst.mock.calls[0]![0].select.opcoes.where).toEqual({ tenantId: T });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("remove as ausentes, atualiza as presentes e cria as novas — tudo com tipoId + tenantId", async () => {
      const prisma = prismaEdicao({ id: U(1), opcoes: [{ id: U(10) }, { id: U(11) }] });
      await new AtualizarTipoService(prisma).execute({
        tenantId: T,
        id: U(1),
        input: input([{ nome: "Nova" }, { id: U(11), nome: "Mantida" }])
      });
      expect(prisma.opcaoTipo.deleteMany).toHaveBeenCalledWith({
        where: { tipoId: U(1), tenantId: T, id: { notIn: [U(11)] } }
      });
      expect(prisma.opcaoTipo.create.mock.calls[0]![0].data).toMatchObject({
        tenantId: T,
        tipoId: U(1),
        nome: "Nova",
        ordem: 0
      });
      expect(prisma.opcaoTipo.updateMany.mock.calls[0]![0]).toMatchObject({
        where: { id: U(11), tipoId: U(1), tenantId: T },
        data: { nome: "Mantida", ordem: 1, observacao: "desligada" }
      });
      expect(prisma.tipo.updateMany).toHaveBeenCalledWith({
        where: { id: U(1), tenantId: T },
        data: { nome: "Cor", multipla: true }
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(["del", "new", "upd", "upd-tipo"]);
    });

    it("corrida: tipo excluído no meio (P2003 na gravação) → 404, não 500", async () => {
      const prisma = prismaEdicao({ id: U(1), opcoes: [] });
      prisma.$transaction.mockRejectedValue(Object.assign(new Error("fk"), { code: "P2003" }));
      await expect(
        new AtualizarTipoService(prisma).execute({ tenantId: T, id: U(1), input: input([{ nome: "A" }]) })
      ).rejects.toMatchObject({ statusCode: 404, code: "TIPO_NOT_FOUND" });
    });

    it("corrida: tipo sumido na releitura → 404", async () => {
      const prisma = prismaEdicao({ id: U(1), opcoes: [] }, null);
      await expect(
        new AtualizarTipoService(prisma).execute({ tenantId: T, id: U(1), input: input([{ nome: "A" }]) })
      ).rejects.toMatchObject({ statusCode: 404, code: "TIPO_NOT_FOUND" });
    });
  });

  it("excluir filtra por {id, tenantId}; nada apagado → 404", async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    await expect(
      new ExcluirTipoService({ tipo: { deleteMany } } as Any).execute({ tenantId: T, id: U(1) })
    ).rejects.toMatchObject({ statusCode: 404, code: "TIPO_NOT_FOUND" });
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: U(1), tenantId: T } });
  });
});

describe("DefinirTiposDoServicoService (0025) — vínculo", () => {
  const servicoLido = {
    id: U(5),
    nome: "Pintar",
    descricao: null,
    valorCentavos: 5000,
    duracaoMin: 30,
    bufferMin: null,
    midiaKey: null,
    ativo: true,
    tipos: [{ tipoId: U(1), obrigatorio: true }]
  };

  function prismaVinculo({ servico = { id: U(5) } as unknown, validos = 1 } = {}) {
    return {
      servico: {
        findFirst: vi.fn().mockResolvedValueOnce(servico).mockResolvedValueOnce(servicoLido)
      },
      tipo: { count: vi.fn().mockResolvedValue(validos) },
      servicoTipo: {
        deleteMany: vi.fn().mockReturnValue("del"),
        createMany: vi.fn().mockReturnValue("create")
      },
      $transaction: vi.fn().mockResolvedValue([])
    } as Any;
  }

  it("serviço de outro tenant → 404, sem gravar", async () => {
    const prisma = prismaVinculo({ servico: null });
    await expect(
      new DefinirTiposDoServicoService(prisma).execute({ tenantId: T, servicoId: U(5), tipos: [] })
    ).rejects.toMatchObject({ statusCode: 404, code: "SERVICO_NOT_FOUND" });
    expect(prisma.servico.findFirst.mock.calls[0]![0].where).toEqual({ id: U(5), tenantId: T });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("tipo de outro tenant (contagem não bate) → 400 TIPO_INVALIDO, sem gravar", async () => {
    const prisma = prismaVinculo({ validos: 1 });
    await expect(
      new DefinirTiposDoServicoService(prisma).execute({
        tenantId: T,
        servicoId: U(5),
        tipos: [
          { tipoId: U(1), obrigatorio: true },
          { tipoId: U(2), obrigatorio: false }
        ]
      })
    ).rejects.toMatchObject({ statusCode: 400, code: "TIPO_INVALIDO" });
    expect(prisma.tipo.count).toHaveBeenCalledWith({
      where: { tenantId: T, id: { in: [U(1), U(2)] } }
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("substitui por {servicoId, tenantId}, com obrigatório e ordem, e devolve o Servico", async () => {
    const prisma = prismaVinculo();
    const out = await new DefinirTiposDoServicoService(prisma).execute({
      tenantId: T,
      servicoId: U(5),
      tipos: [{ tipoId: U(1), obrigatorio: true }]
    });
    expect(prisma.servicoTipo.deleteMany).toHaveBeenCalledWith({
      where: { servicoId: U(5), tenantId: T }
    });
    expect(prisma.servicoTipo.createMany).toHaveBeenCalledWith({
      data: [{ tenantId: T, servicoId: U(5), tipoId: U(1), obrigatorio: true, ordem: 0 }]
    });
    expect(out.tipos).toEqual([{ tipoId: U(1), obrigatorio: true }]);
    // A releitura do serviço filtra os vínculos pelo tenant.
    expect(prisma.servico.findFirst.mock.calls[1]![0].select.tipos.where).toEqual({ tenantId: T });
  });

  it("lista vazia desvincula tudo sem contar tipos", async () => {
    const prisma = prismaVinculo();
    await new DefinirTiposDoServicoService(prisma).execute({ tenantId: T, servicoId: U(5), tipos: [] });
    expect(prisma.tipo.count).not.toHaveBeenCalled();
    expect(prisma.servicoTipo.createMany).toHaveBeenCalledWith({ data: [] });
  });

  it("corrida: tipo excluído entre a contagem e a gravação (P2003) → 400, não 500", async () => {
    const prisma = prismaVinculo();
    prisma.$transaction.mockRejectedValue(Object.assign(new Error("fk"), { code: "P2003" }));
    await expect(
      new DefinirTiposDoServicoService(prisma).execute({
        tenantId: T,
        servicoId: U(5),
        tipos: [{ tipoId: U(1), obrigatorio: false }]
      })
    ).rejects.toMatchObject({ statusCode: 400, code: "TIPO_INVALIDO" });
  });
});

describe("Servico privado com tipos (0025)", () => {
  it("listar lê os vínculos com where tenantId e devolve tipos na forma do contrato", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: U(5),
        nome: "Pintar",
        descricao: null,
        valorCentavos: 5000,
        duracaoMin: 30,
        bufferMin: null,
        midiaKey: null,
        ativo: true,
        tipos: [{ tipoId: U(1), obrigatorio: true }]
      }
    ]);
    const out = await new ListarServicosService({ servico: { findMany } } as Any).execute({
      tenantId: T
    });
    const args = findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ tenantId: T });
    expect(args.select.tipos.where).toEqual({ tenantId: T });
    expect(out[0]!.tipos).toEqual([{ tipoId: U(1), obrigatorio: true }]);
  });
});
