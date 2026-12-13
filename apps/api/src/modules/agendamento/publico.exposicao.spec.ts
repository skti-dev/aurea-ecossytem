import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { ListarServicosPublicoService } from "./services/publico/ListarServicosPublicoService";
import { ListarProfissionaisPublicoService } from "./services/publico/ListarProfissionaisPublicoService";
import { montarReservaPublica } from "./services/reservas/montarReservaPublica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 0044: config, promoções (nenhuma vigente) e relógio do `ListarServicosPublicoService`. */
const depsServicos = () =>
  [
    { execute: async () => ({ timezone: "America/Sao_Paulo", antecedenciaMaxDias: 30 }) },
    { execute: async () => [] },
    { agora: () => new Date("2026-11-03T12:00:00Z") }
  ] as [Any, Any, Any];

/**
 * INVARIANTE 3 (exposição mínima): a superfície pública NUNCA devolve `tenantId`,
 * `segredoHold`, `bufferMin`/`midiaKey` nem dados de terceiros.
 */
describe("Exposição mínima da superfície pública (0003)", () => {
  it("ServicoPublico não seleciona campos internos (bufferMin/midiaKey/ativo/tenantId)", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = { servico: { findMany } } as Any;
    await new ListarServicosPublicoService(prisma, ...depsServicos()).execute({ tenantId: "t1" });

    const args = findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ tenantId: "t1", ativo: true });
    // 0025: + `tipos` — de propósito, e travado aqui.
    expect(Object.keys(args.select).sort()).toEqual(
      ["descricao", "duracaoMin", "id", "nome", "tipos", "valorCentavos"].sort()
    );
    expect(args.select).not.toHaveProperty("bufferMin");
    expect(args.select).not.toHaveProperty("midiaKey");
    expect(args.select).not.toHaveProperty("tenantId");
    // 0025 (guard A-I1): isolamento também nas relações — o vínculo filtra o tenant dele E o do
    // tipo (to-one, sem `where` próprio), e as opções filtram o delas.
    expect(args.select.tipos.where).toEqual({ tenantId: "t1", tipo: { tenantId: "t1" } });
    expect(args.select.tipos.select.tipo.select.opcoes.where).toEqual({ tenantId: "t1" });
  });

  it("TipoPublico (0025): sem tenantId/ordem na saída; linha de outro tenant é descartada", async () => {
    const opcao = (id: string, tenantId: string) => ({
      id,
      tenantId,
      nome: `Op ${id}`,
      acrescimoCentavos: 100,
      acrescimoMin: 10,
      observacao: "obrigatoria"
    });
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "s1",
        nome: "Pintar",
        descricao: null,
        duracaoMin: 30,
        valorCentavos: 5000,
        tipos: [
          {
            obrigatorio: true,
            tipo: {
              id: "t-cor",
              tenantId: "t1",
              nome: "Cor",
              multipla: false,
              opcoes: [opcao("o1", "t1"), opcao("o-x", "t2")]
            }
          },
          {
            obrigatorio: false,
            tipo: { id: "t-x", tenantId: "t2", nome: "Alheio", multipla: true, opcoes: [] }
          }
        ]
      }
    ]);
    const prisma = { servico: { findMany } } as Any;
    const [servico] = await new ListarServicosPublicoService(prisma, ...depsServicos()).execute({ tenantId: "t1" });

    expect(servico!.tipos).toEqual([
      {
        id: "t-cor",
        nome: "Cor",
        multipla: false,
        obrigatorio: true,
        // 0025 (C12): o MODO da observação sai (a tela precisa dele); texto de ninguém.
        opcoes: [
          { id: "o1", nome: "Op o1", acrescimoCentavos: 100, acrescimoMin: 10, observacao: "obrigatoria" }
        ]
      }
    ]);
    expect(JSON.stringify(servico)).not.toContain("tenantId");
  });

  it("ProfissionalPublico só seleciona id + nome; filtra por serviço com tenantId", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = { profissional: { findMany } } as Any;
    await new ListarProfissionaisPublicoService(prisma).execute({
      tenantId: "t1",
      servicoId: "s1"
    });

    const args = findMany.mock.calls[0]![0];
    expect(Object.keys(args.select).sort()).toEqual(["id", "nome"]);
    expect(args.where).toEqual({
      tenantId: "t1",
      ativo: true,
      servicos: { some: { tenantId: "t1", servicoId: "s1" } }
    });
  });

  it("ReservaPublica não expõe tenantId nem segredo; itens + totais do snapshot; consumidor só se preenchido", async () => {
    const prisma = {
      servico: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ nome: "Corte" })
          .mockResolvedValueOnce({ nome: "Barba" })
      },
      profissional: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ nome: "Ana" })
          .mockResolvedValueOnce({ nome: "Beto" })
      },
      pagamentoReserva: { findFirst: vi.fn().mockResolvedValue(null) }
    } as Any;

    const reserva = {
      id: "r1",
      tenantId: "t1",
      status: "confirmada",
      consumidorNome: "João",
      consumidorTelefone: "+5511999998888",
      consumidorEmail: "joao@x.com",
      token: "tok_abc",
      expiraEm: null,
      itens: [
        {
          id: "i1",
          tenantId: "t1",
          servicoId: "s1",
          profissionalId: "p1",
          inicio: new Date("2026-07-10T12:00:00Z"),
          fim: new Date("2026-07-10T13:00:00Z"),
          duracaoMin: 60,
          valorCentavos: 5000,
          ordem: 0,
          escolhas: [
            { tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 1000, acrescimoMin: 15 }] }
          ]
        },
        {
          id: "i2",
          tenantId: "t1",
          servicoId: "s2",
          profissionalId: "p2",
          inicio: new Date("2026-07-10T13:00:00Z"),
          fim: new Date("2026-07-10T13:30:00Z"),
          duracaoMin: 30,
          valorCentavos: 3000,
          ordem: 1
        }
      ]
    } as Any;

    const out = await montarReservaPublica(prisma, "t1", "America/Sao_Paulo", reserva);

    expect(out).not.toHaveProperty("tenantId");
    expect(out).not.toHaveProperty("segredoHold");
    expect(out).not.toHaveProperty("profissionalId");
    expect(out.token).toBe("tok_abc");
    expect(out.itens).toHaveLength(2);
    // Snapshot (não relê duração/valor do serviço) + ISO no offset do fuso (-03:00), não "Z".
    expect(out.itens[0]).toEqual({
      servico: { nome: "Corte", duracaoMin: 60, valorCentavos: 5000, valorCheioCentavos: null },
      profissional: { nome: "Ana" },
      inicio: "2026-07-10T09:00:00.000-03:00",
      fim: "2026-07-10T10:00:00.000-03:00",
      // 0025: a cópia congelada; um item sem a coluna (linha antiga no fake) sai com [].
      escolhas: [
        { tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 1000, acrescimoMin: 15 }] }
      ]
    });
    expect(out.itens[1]!.escolhas).toEqual([]);
    expect(out.duracaoTotalMin).toBe(90);
    expect(out.valorTotalCentavos).toBe(8000);
    expect(out.consumidor).toEqual({
      nome: "João",
      telefone: "+5511999998888",
      email: "joao@x.com"
    });
    // Nenhum item expõe tenantId.
    for (const it of out.itens) expect(it).not.toHaveProperty("tenantId");
  });

  it("consumidor é null enquanto a reserva ainda é hold (sem dados)", async () => {
    const prisma = {
      servico: { findFirst: vi.fn().mockResolvedValue({ nome: "Corte" }) },
      profissional: { findFirst: vi.fn().mockResolvedValue({ nome: "Ana" }) },
      pagamentoReserva: { findFirst: vi.fn().mockResolvedValue(null) }
    } as Any;
    const reserva = {
      id: "r1",
      status: "hold",
      consumidorNome: null,
      consumidorTelefone: null,
      consumidorEmail: null,
      token: "tok_x",
      itens: [
        {
          id: "i1",
          tenantId: "t1",
          servicoId: "s1",
          profissionalId: "p1",
          inicio: new Date("2026-07-10T12:00:00Z"),
          fim: new Date("2026-07-10T13:00:00Z"),
          duracaoMin: 60,
          valorCentavos: 5000,
          ordem: 0
        }
      ]
    } as Any;

    const out = await montarReservaPublica(prisma, "t1", "America/Sao_Paulo", reserva);
    expect(out.consumidor).toBeNull();
  });
});
