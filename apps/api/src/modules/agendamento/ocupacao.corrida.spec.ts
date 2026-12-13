import "reflect-metadata";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DateTime } from "luxon";
import { CriarHoldService } from "./services/reservas/CriarHoldService";
import { ReagendarItemService } from "./services/reservas/ReagendarItemService";
import { EscritorPagamentoReserva } from "./services/pagamentos/EscritorPagamentoReserva";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { OcupacaoIndisponivel, chaveDaOcupacao } from "./services/reservas/ocupacao";
import { criarBancoOcupacaoFake, type BancoOcupacaoFake } from "./services/reservas/bancoOcupacaoFake";

/**
 * PROVA DA CORRIDA (agendamento/0034, roadmap #165): overbooking com inícios sobrepostos.
 *
 * Serviços REAIS sobre um banco em memória que imita a transação, o READ COMMITTED e a trava consultiva do Postgres
 * (`bancoOcupacaoFake`). O motor é um fake que diz "livre" para todo instante do dia — a leitura SEM trava que os
 * serviços fazem antes de gravar, e que dois pedidos concorrentes fazem ao mesmo tempo. Quem decide é a trava da
 * ocupação. Controle (conferido à mão, ver notas de implementação): com o `garantirOcupacaoLivre` trocado por um no-op,
 * CA1, CA2, CA3, CA4 e CA5 ficam vermelhos.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const TZ = "America/Sao_Paulo";
const DIA = "2026-10-06";
const AGORA = new Date("2026-10-05T12:00:00Z");
const MIN = 60_000;

/** Instante local do DIA (ex.: "10:30") em ISO com offset. */
const as = (hhmm: string) => DateTime.fromISO(`${DIA}T${hhmm}`, { zone: TZ }).toISO()!;
const ms = (hhmm: string) => DateTime.fromISO(`${DIA}T${hhmm}`, { zone: TZ }).toMillis();

/** Motor "livre para tudo": todo instante de 15 em 15 min do dia. */
const motorLivre = {
  execute: vi.fn(async (args: { de: string }) => ({
    timezone: TZ,
    dias: [
      {
        dia: args.de,
        slots: Array.from({ length: 96 }, (_, k) => ({
          inicio: DateTime.fromISO(`${args.de}T00:00`, { zone: TZ }).plus({ minutes: 15 * k }).toISO()!
        }))
      }
    ]
  }))
};
const obterConfig = { execute: async () => ({ timezone: TZ, permiteServicosRepetidos: true }) };
const relogio = { agora: () => AGORA };
const ofertas = { execute: async () => ({ oferta: null, modoConfigurado: "desligado", stripeContaId: null }) };
const notificacoes = { aoReagendar: async () => {}, aoConfirmar: async () => {}, aoCancelar: async () => {} };

/** `s60` dura 60 min, `s30` dura 30 (o snapshot do hold vem daqui). */
const DURACOES = { s60: 60, s30: 30 };

let banco: BancoOcupacaoFake;
let holds: HoldStoreMemoria;

beforeEach(() => {
  banco = criarBancoOcupacaoFake({ duracaoServicoMin: DURACOES });
  holds = new HoldStoreMemoria();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// 0044: sem promoção vigente.
const semPromocoes = { execute: async () => [] };
const criarHold = () =>
  new CriarHoldService(banco.prisma, obterConfig as Any, motorLivre as Any, relogio as Any, holds, ofertas as Any, semPromocoes as Any);
const reagendar = () =>
  new ReagendarItemService(banco.prisma, obterConfig as Any, motorLivre as Any, holds, relogio as Any, notificacoes as Any);
const escritor = () => new EscritorPagamentoReserva(banco.prisma);

function hold(tenantId: string, ...itens: [profissionalId: string, servicoId: "s60" | "s30", hhmm: string][]) {
  return criarHold().execute({
    tenantId,
    itens: itens.map(([profissionalId, servicoId, hhmm]) => ({ profissionalId, servicoId, inicio: as(hhmm) }))
  });
}

/** Semeia uma reserva com UM item. */
function semear(
  id: string,
  status: "hold" | "confirmada",
  profissionalId: string,
  hhmm: string,
  duracaoMin: number,
  extra: { tenantId?: string; expiraEm?: Date | null } = {}
) {
  banco.semear(
    { id, tenantId: extra.tenantId ?? "t1", status, expiraEm: extra.expiraEm ?? null, token: `tok-${id}` },
    [
      {
        id: `${id}-i`,
        servicoId: duracaoMin === 60 ? "s60" : "s30",
        profissionalId,
        inicio: new Date(ms(hhmm)),
        fim: new Date(ms(hhmm) + duracaoMin * MIN),
        duracaoMin,
        valorCentavos: 5000,
        ordem: 0
      }
    ]
  );
}

/** Pares de itens que ocupam e se sobrepõem no mesmo (tenant, profissional). */
function sobreposicoes(agora: Date = AGORA) {
  const ocupa = (reservaId: string) => {
    const r = banco.reservas().find((x) => x.id === reservaId)!;
    return r.status === "confirmada" || (r.status === "hold" && r.expiraEm !== null && r.expiraEm > agora);
  };
  const itens = banco.itens().filter((i) => ocupa(i.reservaId));
  const pares: string[] = [];
  for (let a = 0; a < itens.length; a++) {
    for (let b = a + 1; b < itens.length; b++) {
      const x = itens[a]!;
      const y = itens[b]!;
      if (
        x.tenantId === y.tenantId &&
        x.profissionalId === y.profissionalId &&
        x.inicio < y.fim &&
        y.inicio < x.fim
      ) {
        pares.push(`${x.reservaId}×${y.reservaId}`);
      }
    }
  }
  return pares;
}

const dadosPago = (reservaId: string, agora: Date) => ({
  tenantId: "t1",
  sessaoId: "s1",
  pagamentoId: "p1",
  reservaId,
  paymentIntentId: "pi_1",
  consumidor: { nome: "Ana", telefone: "+5511999998888", email: "ana@ex.com" },
  agora
});

const resultados = (rs: PromiseSettledResult<unknown>[]) => ({
  ok: rs.filter((r) => r.status === "fulfilled").length,
  erros: rs.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason)
});

describe("CA1 — dois holds concorrentes de durações diferentes no mesmo profissional", () => {
  it("10:00 (60 min) × 10:30 (30 min): um cria, o outro 409 SLOT_INDISPONIVEL, as chaves NX dele soltas", async () => {
    const rs = await Promise.allSettled([hold("t1", ["p1", "s60", "10:00"]), hold("t1", ["p1", "s30", "10:30"])]);

    const { ok, erros } = resultados(rs);
    expect(ok).toBe(1);
    expect(erros).toHaveLength(1);
    expect(erros[0]).toMatchObject({ statusCode: 409, code: "SLOT_INDISPONIVEL" });
    expect(banco.reservas()).toHaveLength(1);
    expect(sobreposicoes()).toEqual([]);

    // A chave do instante do perdedor foi solta (a do vencedor segue: é a prova de dono).
    const venceu10 = banco.itens()[0]!.inicio.getTime() === ms("10:00");
    const chavePerdedor = `hold:t1:p1:${venceu10 ? ms("10:30") : ms("10:00")}`;
    expect(await holds.dono(chavePerdedor)).toBeNull();
  });

  it("dez holds concorrentes em inícios que se sobrepõem em cadeia: nenhum par sobreposto gravado", async () => {
    const inicios = ["09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00", "11:15"];
    const rs = await Promise.allSettled(inicios.map((h, k) => hold("t1", ["p1", k % 2 ? "s30" : "s60", h])));
    expect(resultados(rs).ok).toBeGreaterThan(0);
    expect(sobreposicoes()).toEqual([]);
  });
});

describe("CA2 — \"motor → NX\" atrasado", () => {
  it("reserva gravada em X e chaves soltas; um hold em X que leu o motor antes ⇒ 409 SLOT_INDISPONIVEL", async () => {
    semear("r-antiga", "confirmada", "p1", "10:00", 30);
    // Nenhuma chave `hold:` em X (a confirmação soltou): o NX passa, e só o banco barra.
    await expect(hold("t1", ["p1", "s30", "10:00"])).rejects.toMatchObject({ code: "SLOT_INDISPONIVEL" });
    expect(await holds.dono(`hold:t1:p1:${ms("10:00")}`)).toBeNull();
    expect(banco.reservas()).toHaveLength(1);
  });
});

describe("CA3 — reagendar", () => {
  it("reagendar × hold sobreposto (instantes diferentes): exatamente um grava", async () => {
    semear("r1", "confirmada", "p1", "14:00", 60);
    const rs = await Promise.allSettled([
      reagendar().execute({ tenantId: "t1", reservaId: "r1", itemId: "r1-i", novoInicio: as("10:00") }),
      hold("t1", ["p1", "s30", "10:30"])
    ]);
    const { ok, erros } = resultados(rs);
    expect(ok).toBe(1);
    expect(erros[0]).toMatchObject({ code: "SLOT_INDISPONIVEL" });
    expect(sobreposicoes()).toEqual([]);
  });

  it("reagendar × reagendar de OUTRA reserva do mesmo profissional: exatamente um grava", async () => {
    semear("r1", "confirmada", "p1", "14:00", 60);
    semear("r2", "confirmada", "p1", "16:00", 30);
    const rs = await Promise.allSettled([
      reagendar().execute({ tenantId: "t1", reservaId: "r1", itemId: "r1-i", novoInicio: as("10:00") }),
      reagendar().execute({ tenantId: "t1", reservaId: "r2", itemId: "r2-i", novoInicio: as("10:30") })
    ]);
    const { ok, erros } = resultados(rs);
    expect(ok).toBe(1);
    expect(erros[0]).toMatchObject({ code: "SLOT_INDISPONIVEL" });
    expect(sobreposicoes()).toEqual([]);
  });

  it("mover o item por dentro do PRÓPRIO horário atual continua valendo", async () => {
    semear("r1", "confirmada", "p1", "10:00", 60);
    await reagendar().execute({ tenantId: "t1", reservaId: "r1", itemId: "r1-i", novoInicio: as("10:30") });
    expect(banco.itens()[0]!.inicio.getTime()).toBe(ms("10:30"));
  });
});

describe("CA4 — pagamento tardio (E3) × hold sobreposto", () => {
  const vencida = () => semear("r-paga", "hold", "p1", "10:00", 60, { expiraEm: new Date(AGORA.getTime() - MIN) });

  it("hold antes ⇒ o E3 recusa (OcupacaoIndisponivel) e a reserva paga não revive", async () => {
    vencida();
    await hold("t1", ["p1", "s30", "10:30"]);
    await expect(escritor().confirmarPago({ ...dadosPago("r-paga", AGORA), tardio: true })).rejects.toBeInstanceOf(
      OcupacaoIndisponivel
    );
    expect(banco.reservas().find((r) => r.id === "r-paga")!.status).toBe("hold");
    expect(sobreposicoes()).toEqual([]);
  });

  it("E3 antes ⇒ o hold recebe 409 SLOT_INDISPONIVEL", async () => {
    vencida();
    expect(await escritor().confirmarPago({ ...dadosPago("r-paga", AGORA), tardio: true })).toBe(true);
    await expect(hold("t1", ["p1", "s30", "10:30"])).rejects.toMatchObject({ code: "SLOT_INDISPONIVEL" });
    expect(sobreposicoes()).toEqual([]);
  });

  it("concorrentes: exatamente um", async () => {
    vencida();
    const rs = await Promise.allSettled([
      escritor().confirmarPago({ ...dadosPago("r-paga", AGORA), tardio: true }),
      hold("t1", ["p1", "s30", "10:30"])
    ]);
    expect(resultados(rs).ok).toBe(1);
    expect(sobreposicoes()).toEqual([]);
  });
});

describe("CA5 — transição de hold \"ativo\" com um `agora` velho (crítica CR1 / guard A3)", () => {
  // H vence às 11:59 (relógio de agora: 12:00). O `agora` velho (11:58, lido antes do Stripe) ainda o vê ativo.
  const VELHO = new Date(AGORA.getTime() - 2 * MIN);
  const H = () => semear("H", "hold", "p1", "10:00", 60, { expiraEm: new Date(AGORA.getTime() - MIN) });

  it("hold novo H2 gravado com H parecendo vencido; confirmar H no prazo com o agora velho ⇒ recusa, H intacto", async () => {
    H();
    await hold("t1", ["p1", "s30", "10:30"]); // H2: vê H vencido e grava
    await expect(escritor().confirmarPago({ ...dadosPago("H", VELHO), tardio: false })).rejects.toBeInstanceOf(
      OcupacaoIndisponivel
    );
    expect(banco.reservas().find((r) => r.id === "H")!.status).toBe("hold");
    // No relógio de verdade H está vencido: só H2 ocupa.
    expect(sobreposicoes()).toEqual([]);
  });

  it("idem no \"pagar no local\"", async () => {
    H();
    await hold("t1", ["p1", "s30", "10:30"]);
    await expect(
      escritor().confirmarNoLocal({
        tenantId: "t1",
        pagamentoId: "p1",
        reservaId: "H",
        consumidor: { nome: "Ana", telefone: "+5511999998888", email: "ana@ex.com" },
        agora: VELHO
      })
    ).rejects.toBeInstanceOf(OcupacaoIndisponivel);
    expect(banco.reservas().find((r) => r.id === "H")!.status).toBe("hold");
  });

  it("sem sobreposição, o agora velho ainda confirma (é a leniência do #166, não overbooking)", async () => {
    H();
    expect(await escritor().confirmarPago({ ...dadosPago("H", VELHO), tardio: false })).toBe(true);
    expect(banco.reservas().find((r) => r.id === "H")!.status).toBe("confirmada");
  });
});

describe("CA6 — disputa pela trava", () => {
  it("trava com outra transação nas 3 tentativas ⇒ 409 SLOT_EM_HOLD, nada gravado, NX soltas", async () => {
    banco.segurarPorFora(chaveDaOcupacao("t1", "p1"));
    await expect(hold("t1", ["p1", "s30", "10:00"])).rejects.toMatchObject({ statusCode: 409, code: "SLOT_EM_HOLD" });
    expect(banco.transacoes()).toBe(3);
    expect(banco.reservas()).toHaveLength(0);
    expect(await holds.dono(`hold:t1:p1:${ms("10:00")}`)).toBeNull();
  });

  it("trava solta antes da última tentativa ⇒ grava", async () => {
    const soltar = banco.segurarPorFora(chaveDaOcupacao("t1", "p1"));
    setTimeout(soltar, 5);
    await expect(hold("t1", ["p1", "s30", "10:00"])).resolves.toBeDefined();
    expect(banco.transacoes()).toBeGreaterThan(1);
    expect(banco.reservas()).toHaveLength(1);
  });
});

describe("CA7 — carrinhos com vários profissionais", () => {
  it("(p1,p2) × (p2,p1) cruzados e sobrepostos terminam: um cria, nenhum par sobreposto", async () => {
    const rs = await Promise.allSettled([
      hold("t1", ["p1", "s60", "10:00"], ["p2", "s30", "11:00"]),
      hold("t1", ["p2", "s30", "11:15"], ["p1", "s30", "10:30"])
    ]);
    expect(resultados(rs).ok).toBe(1);
    expect(sobreposicoes()).toEqual([]);
  });

  it("profissionais diferentes no mesmo horário não se bloqueiam", async () => {
    const rs = await Promise.allSettled([hold("t1", ["p1", "s60", "10:00"]), hold("t1", ["p3", "s60", "10:00"])]);
    expect(resultados(rs).ok).toBe(2);
  });
});

describe("CA8 — isolamento por tenant", () => {
  it("o mesmo profissionalId no mesmo horário em dois tenants não conflita", async () => {
    const rs = await Promise.allSettled([hold("t1", ["p1", "s60", "10:00"]), hold("t2", ["p1", "s60", "10:00"])]);
    expect(resultados(rs).ok).toBe(2);
  });

  it("uma reserva de outro tenant não ocupa a agenda deste", async () => {
    semear("de-t2", "confirmada", "p1", "10:00", 60, { tenantId: "t2" });
    await expect(hold("t1", ["p1", "s60", "10:00"])).resolves.toBeDefined();
  });
});
