import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { CriarHoldInput, HoldCriado, type ConsultarSlotsResponse } from "@aurea/contracts";
import { PromocoesVigentesService } from "./services/promocoes/PromocoesVigentesService";
import { AnotarPrecoNosSlotsService } from "./services/promocoes/AnotarPrecoNosSlotsService";
import { ListarServicosPublicoService } from "./services/publico/ListarServicosPublicoService";
import { CriarHoldService } from "./services/reservas/CriarHoldService";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { instalarOcupacaoFake } from "./services/reservas/transacaoOcupacaoFake";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * Promoções na superfície PÚBLICA (agendamento/0044): os horários anotados, o selo do serviço e o desconto no hold —
 * com o `PromocoesVigentesService` de verdade (só o Prisma e o plano são de mentira).
 *
 * O critério do Básico (G6): um tenant sem o Premium COM promoção guardada responde exatamente o que um Premium sem
 * promoção responde — e as promoções nem são lidas.
 */

const TZ = "America/Sao_Paulo";
const S = "22222222-2222-4222-8222-222222222222";
const OUTRO = "33333333-3333-4333-8333-333333333333";

// 2026-11-03 é terça. Promoção: 20% em S, às terças, das 14:00 às 16:00, em novembro.
const LINHA = {
  id: "11111111-1111-4111-8111-111111111111",
  nome: "Tarde de terça",
  tipoDesconto: "percentual",
  desconto: 20,
  todosServicos: false,
  dataInicio: "2026-11-01",
  dataFim: "2026-11-30",
  diasSemana: ["terca"],
  horaInicio: "14:00",
  horaFim: "16:00",
  ativa: true,
  createdAt: new Date("2026-10-01T12:00:00Z"),
  servicos: [{ servicoId: S }]
};

const slot = (inicio: string, fim: string) => ({ inicio, fim });
const resposta = (dias: ConsultarSlotsResponse["dias"]): ConsultarSlotsResponse => ({ timezone: TZ, dias });

const TERCA = resposta([
  {
    dia: "2026-11-03",
    slots: [
      slot("2026-11-03T13:30:00.000-03:00", "2026-11-03T14:00:00.000-03:00"),
      slot("2026-11-03T14:00:00.000-03:00", "2026-11-03T14:30:00.000-03:00"),
      slot("2026-11-03T15:30:00.000-03:00", "2026-11-03T16:00:00.000-03:00"),
      slot("2026-11-03T16:00:00.000-03:00", "2026-11-03T16:30:00.000-03:00")
    ]
  }
]);

/** Tipo "Cor" com a opção "Loiro" (+R$ 10,00): o desconto vale sobre serviço + opções. */
const COR = {
  obrigatorio: false,
  tipo: {
    id: "t-cor",
    tenantId: "t1",
    nome: "Cor",
    multipla: false,
    opcoes: [
      { id: "o-loiro", tenantId: "t1", nome: "Loiro", acrescimoCentavos: 1000, acrescimoMin: 0, observacao: "desligada" }
    ]
  }
};

function montar({ premium = true, linhas = [LINHA] as Any[], servico = { ativo: true, duracaoMin: 30, valorCentavos: 5000, tipos: [] as Any[] } as Any } = {}) {
  const prisma = {
    promocao: { findMany: vi.fn().mockResolvedValue(linhas) },
    servico: {
      findFirst: vi.fn().mockResolvedValue(servico),
      findMany: vi.fn().mockResolvedValue([
        { id: S, nome: "Corte", descricao: null, duracaoMin: 30, valorCentavos: 5000, tipos: [] },
        { id: OUTRO, nome: "Barba", descricao: null, duracaoMin: 30, valorCentavos: 3000, tipos: [] }
      ])
    }
  } as Any;
  const entitlements = { recursoLiberado: vi.fn().mockResolvedValue(premium) } as Any;
  const vigentes = new PromocoesVigentesService(prisma, entitlements);
  return { prisma, entitlements, vigentes, anotar: new AnotarPrecoNosSlotsService(prisma, vigentes) };
}

const precos = (r: ConsultarSlotsResponse) => r.dias.flatMap((d) => d.slots.map((s) => s.promocao ?? null));

describe("PromocoesVigentesService (0044)", () => {
  it("sem o Premium ⇒ [] SEM ler as promoções (descer de plano guarda e pausa)", async () => {
    const { prisma, vigentes, entitlements } = montar({ premium: false });
    expect(await vigentes.execute({ tenantId: "t1", de: "2026-11-01", ate: "2026-11-30" })).toEqual([]);
    expect(entitlements.recursoLiberado).toHaveBeenCalledWith("t1", "promocoes");
    expect(prisma.promocao.findMany).not.toHaveBeenCalled();
  });

  it("lê por tenant, ativas, que tocam [de, ate], filtradas pelo serviço; vínculo também por tenant", async () => {
    const { prisma, vigentes } = montar();
    const r = await vigentes.execute({ tenantId: "t1", de: "2026-11-03", ate: "2026-11-05", servicoIds: [S] });
    expect(r).toHaveLength(1);
    const args = prisma.promocao.findMany.mock.calls[0]![0];
    expect(args.where).toEqual({
      tenantId: "t1",
      ativa: true,
      dataInicio: { lte: "2026-11-05" },
      dataFim: { gte: "2026-11-03" },
      OR: [{ todosServicos: true }, { servicos: { some: { tenantId: "t1", servicoId: { in: [S] } } } }]
    });
    expect(args.select.servicos.where).toEqual({ tenantId: "t1" });
    expect(args.take).toBe(50);
  });
});

describe("AnotarPrecoNosSlotsService — os horários públicos (0044)", () => {
  it("anota só os horários dentro da faixa [14:00, 16:00) do dia: 13:30 e 16:00 ficam sem", async () => {
    const { anotar } = montar();
    const r = await anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    expect(precos(r)).toEqual([
      null,
      { valorCentavos: 4000, valorCheioCentavos: 5000 },
      { valorCentavos: 4000, valorCheioCentavos: 5000 },
      null
    ]);
  });

  it("exposição mínima: o slot anotado só ganha os dois valores — nada do nome, id ou regra", async () => {
    const { anotar } = montar();
    const r = await anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    const anotado = r.dias[0]!.slots[1]!;
    expect(Object.keys(anotado).sort()).toEqual(["fim", "inicio", "promocao"]);
    expect(Object.keys(anotado.promocao!).sort()).toEqual(["valorCentavos", "valorCheioCentavos"]);
    expect(JSON.stringify(r)).not.toMatch(/Tarde|1111-4111|percentual|terca/);
  });

  it("dia da semana fora (quarta) ⇒ nenhum horário anotado", async () => {
    const { anotar } = montar();
    const quarta = resposta([
      { dia: "2026-11-04", slots: [slot("2026-11-04T14:00:00.000-03:00", "2026-11-04T14:30:00.000-03:00")] }
    ]);
    expect(precos(await anotar.execute({ tenantId: "t1", servicoId: S, resposta: quarta }))).toEqual([null]);
  });

  it("fuso: 23:30 de terça no fuso do tenant (já quarta em UTC) entra na promoção de terça; 00:30 de quarta não", async () => {
    const { anotar } = montar({ linhas: [{ ...LINHA, horaInicio: null, horaFim: null }] });
    const virada = resposta([
      { dia: "2026-11-03", slots: [slot("2026-11-03T23:30:00.000-03:00", "2026-11-04T00:00:00.000-03:00")] },
      { dia: "2026-11-04", slots: [slot("2026-11-04T00:30:00.000-03:00", "2026-11-04T01:00:00.000-03:00")] }
    ]);
    const r = await anotar.execute({ tenantId: "t1", servicoId: S, resposta: virada });
    expect(precos(r)).toEqual([{ valorCentavos: 4000, valorCheioCentavos: 5000 }, null]);
  });

  it("as opções somam ANTES do desconto: (50 + 10) − 20% = 48", async () => {
    const { anotar } = montar({ servico: { ativo: true, duracaoMin: 30, valorCentavos: 5000, tipos: [COR] } });
    const r = await anotar.execute({ tenantId: "t1", servicoId: S, opcoes: ["o-loiro"], resposta: TERCA });
    expect(precos(r)[1]).toEqual({ valorCentavos: 4800, valorCheioCentavos: 6000 });
  });

  it("sobreposição: vale a de menor preço final (R$ 15 fixo × 20%), sem somar", async () => {
    const fixa = { ...LINHA, id: "44444444-4444-4444-8444-444444444444", tipoDesconto: "valor", desconto: 1500 };
    const { anotar } = montar({ linhas: [LINHA, fixa] });
    const r = await anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    expect(precos(r)[1]).toEqual({ valorCentavos: 3500, valorCheioCentavos: 5000 });
  });

  it("piso de R$ 1,00", async () => {
    const enorme = { ...LINHA, tipoDesconto: "valor", desconto: 999_999 };
    const { anotar } = montar({ linhas: [enorme] });
    const r = await anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    expect(precos(r)[1]).toEqual({ valorCentavos: 100, valorCheioCentavos: 5000 });
  });

  it("A3: sem nenhum slot (o serviço inativo da A-S5) ⇒ devolve como veio, sem ler promoções nem o serviço", async () => {
    const { anotar, prisma, entitlements } = montar();
    const vazia = resposta([]);
    expect(await anotar.execute({ tenantId: "t1", servicoId: S, resposta: vazia })).toBe(vazia);
    expect(entitlements.recursoLiberado).not.toHaveBeenCalled();
    expect(prisma.promocao.findMany).not.toHaveBeenCalled();
    expect(prisma.servico.findFirst).not.toHaveBeenCalled();
  });

  it("sem promoção vigente ⇒ devolve como veio, sem ler o serviço", async () => {
    const { anotar, prisma } = montar({ linhas: [] });
    expect(await anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA })).toBe(TERCA);
    expect(prisma.servico.findFirst).not.toHaveBeenCalled();
  });

  it("relê o serviço por { id, tenantId, ativo: true } e só pelo intervalo efetivo dos slots", async () => {
    const { anotar, prisma } = montar();
    await anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    expect(prisma.servico.findFirst.mock.calls[0]![0].where).toEqual({ id: S, tenantId: "t1", ativo: true });
    const w = prisma.promocao.findMany.mock.calls[0]![0].where;
    expect([w.dataInicio.lte, w.dataFim.gte]).toEqual(["2026-11-03", "2026-11-03"]);
  });

  it("G6: Básico COM promoção guardada ⇒ a MESMA resposta de um Premium sem promoção, sem ler as promoções", async () => {
    const basico = montar({ premium: false });
    const premiumSem = montar({ linhas: [] });
    const a = await basico.anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    const b = await premiumSem.anotar.execute({ tenantId: "t1", servicoId: S, resposta: TERCA });
    expect(a).toEqual(b);
    expect(a).toEqual(TERCA);
    expect(basico.prisma.promocao.findMany).not.toHaveBeenCalled();
  });
});

describe("ListarServicosPublicoService — o selo (0044)", () => {
  const deps = (vigentes: PromocoesVigentesService) =>
    [
      { execute: async () => ({ timezone: TZ, antecedenciaMaxDias: 30 }) },
      vigentes,
      { agora: () => new Date("2026-11-02T12:00:00Z") }
    ] as [Any, Any, Any];

  it("emPromocao só no serviço coberto; o outro, false", async () => {
    const { prisma, vigentes } = montar();
    const out = await new ListarServicosPublicoService(prisma, ...deps(vigentes)).execute({ tenantId: "t1" });
    expect(out.map((s) => [s.nome, s.emPromocao, s.precoPromocionalCentavos])).toEqual([
      ["Corte", true, 4000],
      ["Barba", false, null]
    ]);
    const w = prisma.promocao.findMany.mock.calls[0]![0].where;
    expect([w.dataFim.gte, w.dataInicio.lte]).toEqual(["2026-11-02", "2026-12-02"]);
  });

  it("o 'a partir de' é o MENOR preço entre as promoções que valem (R$ 15 fixo × 20%)", async () => {
    const fixa = { ...LINHA, id: "44444444-4444-4444-8444-444444444444", tipoDesconto: "valor", desconto: 1500 };
    const { prisma, vigentes } = montar({ linhas: [LINHA, fixa] });
    const out = await new ListarServicosPublicoService(prisma, ...deps(vigentes)).execute({ tenantId: "t1" });
    expect(out[0]!.precoPromocionalCentavos).toBe(3500);
  });

  it("promoção fora da janela de agendamento ⇒ sem selo", async () => {
    const { prisma, vigentes } = montar({ linhas: [{ ...LINHA, dataInicio: "2027-01-05", dataFim: "2027-01-31" }] });
    const out = await new ListarServicosPublicoService(prisma, ...deps(vigentes)).execute({ tenantId: "t1" });
    expect(out.every((s) => s.emPromocao === false)).toBe(true);
  });

  it("G6: Básico com promoção guardada ⇒ igual a um Premium sem promoção (sem selo)", async () => {
    const basico = montar({ premium: false });
    const premiumSem = montar({ linhas: [] });
    const a = await new ListarServicosPublicoService(basico.prisma, ...deps(basico.vigentes)).execute({ tenantId: "t1" });
    const b = await new ListarServicosPublicoService(premiumSem.prisma, ...deps(premiumSem.vigentes)).execute({
      tenantId: "t1"
    });
    expect(a).toEqual(b);
    expect(basico.prisma.promocao.findMany).not.toHaveBeenCalled();
  });
});

describe("CriarHoldService — o desconto no hold (0044)", () => {
  const INICIO_14 = "2026-11-03T14:00:00.000-03:00";
  const INICIO_1630 = "2026-11-03T16:30:00.000-03:00";
  const calcular = {
    execute: vi.fn().mockResolvedValue(
      resposta([
        {
          dia: "2026-11-03",
          slots: [
            slot(INICIO_14, "2026-11-03T14:30:00.000-03:00"),
            slot(INICIO_1630, "2026-11-03T17:00:00.000-03:00")
          ]
        }
      ])
    )
  } as Any;
  const relogio = { agora: () => new Date("2026-11-01T12:00:00Z") } as Any;
  const ofertaDesligada = {
    execute: vi.fn().mockResolvedValue({ oferta: null, modoConfigurado: "desligado", stripeContaId: null })
  } as Any;
  const config = { execute: vi.fn().mockResolvedValue({ timezone: TZ, permiteServicosRepetidos: true }) } as Any;

  function hold({ premium = true } = {}) {
    const base = montar({ premium });
    const create = vi.fn().mockImplementation(() => ({ id: "55555555-5555-4555-8555-555555555555" }));
    const prisma = instalarOcupacaoFake({
      servico: base.prisma.servico,
      promocao: base.prisma.promocao,
      reserva: { create }
    }) as Any;
    const vigentes = new PromocoesVigentesService(prisma, base.entitlements);
    const svc = new CriarHoldService(prisma, config, calcular, relogio, new HoldStoreMemoria(), ofertaDesligada, vigentes);
    const gravados = () => create.mock.calls[0]![0].data.itens.create as Any[];
    return { svc, gravados, prisma };
  }

  it("grava o preço com desconto, o cheio e o nome; o HoldCriado traz itens e total", async () => {
    const { svc, gravados } = hold();
    const out = await svc.execute({ tenantId: "t1", itens: [{ profissionalId: "p1", servicoId: S, inicio: INICIO_14 }] });
    expect(gravados()[0]).toMatchObject({ valorCentavos: 4000, valorCheioCentavos: 5000, promocaoNome: "Tarde de terça" });
    expect(out.itens).toEqual([{ inicio: INICIO_14, valorCentavos: 4000, valorCheioCentavos: 5000 }]);
    expect(out.valorTotalCentavos).toBe(4000);
    expect(HoldCriado.strict().safeParse(out).success).toBe(true);
  });

  it("carrinho com o mesmo serviço em dois horários: preços diferentes por item, uma leitura só", async () => {
    const { svc, gravados, prisma } = hold();
    const out = await svc.execute({
      tenantId: "t1",
      itens: [
        { profissionalId: "p1", servicoId: S, inicio: INICIO_14 },
        { profissionalId: "p1", servicoId: S, inicio: INICIO_1630 }
      ]
    });
    expect(gravados().map((i) => [i.valorCentavos, i.valorCheioCentavos, i.promocaoNome])).toEqual([
      [4000, 5000, "Tarde de terça"],
      [5000, null, null]
    ]);
    expect(out.valorTotalCentavos).toBe(9000);
    expect(prisma.promocao.findMany).toHaveBeenCalledTimes(1);
  });

  it("G4: o mesmo instante em Z e em -03:00 dá o mesmo preço", async () => {
    const a = hold();
    const b = hold();
    await a.svc.execute({ tenantId: "t1", itens: [{ profissionalId: "p1", servicoId: S, inicio: INICIO_14 }] });
    await b.svc.execute({
      tenantId: "t1",
      itens: [{ profissionalId: "p1", servicoId: S, inicio: "2026-11-03T17:00:00.000Z" }]
    });
    expect(a.gravados()[0].valorCentavos).toBe(4000);
    expect(b.gravados()[0].valorCentavos).toBe(4000);
  });

  it("G6: Básico com promoção guardada ⇒ preço cheio, sem nome, sem ler as promoções", async () => {
    const { svc, gravados, prisma } = hold({ premium: false });
    const out = await svc.execute({ tenantId: "t1", itens: [{ profissionalId: "p1", servicoId: S, inicio: INICIO_14 }] });
    expect(gravados()[0]).toMatchObject({ valorCentavos: 5000, valorCheioCentavos: null, promocaoNome: null });
    expect(out.valorTotalCentavos).toBe(5000);
    expect(prisma.promocao.findMany).not.toHaveBeenCalled();
  });

  it("o preço nunca vem do cliente: um campo de valor no corpo some no parse do contrato", () => {
    const corpo = CriarHoldInput.parse({
      itens: [{ profissionalId: "11111111-1111-4111-8111-111111111111", servicoId: S, inicio: INICIO_14, valorCentavos: 1 }],
      valorTotalCentavos: 1
    });
    expect(corpo.itens[0]).not.toHaveProperty("valorCentavos");
    expect(corpo).not.toHaveProperty("valorTotalCentavos");
  });
});

describe("descontoDosItens — a área de clientes (0044)", () => {
  it("soma cheio − pago só dos itens com promoção", async () => {
    const { descontoDosItens } = await import("./services/reservas/montarReservaPainel");
    expect(
      descontoDosItens([
        { valorCentavos: 4000, valorCheioCentavos: 5000 },
        { valorCentavos: 3000, valorCheioCentavos: null }
      ])
    ).toBe(1000);
    expect(descontoDosItens([])).toBe(0);
  });
});
