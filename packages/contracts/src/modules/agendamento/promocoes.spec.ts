import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito: prova que `promocoes.ts` e `primitivos.ts` chegam lá sem ciclo.
import {
  DataISO,
  DiaSemana,
  HoldCriado,
  HoraMinuto,
  LIMITE_PROMOCOES,
  MAX_VALOR_CENTAVOS,
  PISO_PRECO_PROMOCIONAL,
  PromocaoInput,
  Slot,
  aplicarDesconto,
  diaSemanaDoDia,
  diasNoPeriodo,
  melhorPromocao,
  promocaoValeNoInicio,
  promocaoValeNoPeriodo,
  situacaoDaPromocao,
  type InicioLocal,
  type RegraPromocao
} from "../../index.js";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const valida = {
  nome: "Tarde de terça",
  desconto: { tipo: "percentual", valor: 20 },
  servicos: { todos: false, ids: [U(1)] },
  dataInicio: "2026-11-01",
  dataFim: "2026-11-30",
  diasSemana: ["terca", "quarta"],
  faixa: { inicio: "14:00", fim: "16:00" }
};

const erros = (v: unknown) => {
  const r = PromocaoInput.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
};

describe("primitivos (0044) — movidos para primitivos.ts sem mudar o nome público", () => {
  it("seguem exportados pelo barril", () => {
    expect(DiaSemana.options).toHaveLength(7);
    expect(HoraMinuto.safeParse("23:59").success).toBe(true);
    expect(DataISO.safeParse("2026-02-30").success).toBe(false);
  });
});

describe("PromocaoInput (0044)", () => {
  it("aceita uma promoção válida e apara o nome", () => {
    const p = PromocaoInput.parse({ ...valida, nome: "  Tarde  " });
    expect(p.nome).toBe("Tarde");
  });

  it("nome de 1 a 60, sem quebra de linha", () => {
    expect(erros({ ...valida, nome: "" })).toContain("nome");
    expect(erros({ ...valida, nome: "x".repeat(61) })).toContain("nome");
    expect(erros({ ...valida, nome: "a\nb" })).toContain("nome");
    expect(erros({ ...valida, nome: "x".repeat(60) })).toEqual([]);
  });

  it("percentual de 1 a 90, inteiro", () => {
    for (const valor of [0, 91, 10.5]) {
      expect(erros({ ...valida, desconto: { tipo: "percentual", valor } })).not.toEqual([]);
    }
    expect(erros({ ...valida, desconto: { tipo: "percentual", valor: 1 } })).toEqual([]);
    expect(erros({ ...valida, desconto: { tipo: "percentual", valor: 90 } })).toEqual([]);
  });

  it("valor fixo de R$ 1,00 ao teto", () => {
    expect(erros({ ...valida, desconto: { tipo: "valor", centavos: 99 } })).not.toEqual([]);
    expect(erros({ ...valida, desconto: { tipo: "valor", centavos: MAX_VALOR_CENTAVOS + 1 } })).not.toEqual([]);
    expect(erros({ ...valida, desconto: { tipo: "valor", centavos: 100 } })).toEqual([]);
  });

  it("desconto com campo trocado é recusado (estrito)", () => {
    expect(erros({ ...valida, desconto: { tipo: "valor", valor: 500 } })).not.toEqual([]);
    expect(erros({ ...valida, desconto: { tipo: "percentual", valor: 10, centavos: 1 } })).not.toEqual([]);
  });

  it("serviços: todos, ou de 1 a 100 ids únicos", () => {
    expect(erros({ ...valida, servicos: { todos: true } })).toEqual([]);
    expect(erros({ ...valida, servicos: { todos: false, ids: [] } })).not.toEqual([]);
    expect(erros({ ...valida, servicos: { todos: false, ids: [U(1), U(1)] } })).not.toEqual([]);
    expect(erros({ ...valida, servicos: { todos: false, ids: ["x"] } })).not.toEqual([]);
    const cem = Array.from({ length: 101 }, (_, i) => U(i + 1));
    expect(erros({ ...valida, servicos: { todos: false, ids: cem } })).not.toEqual([]);
    expect(erros({ ...valida, servicos: { todos: true, ids: [U(1)] } })).not.toEqual([]);
  });

  it("período: fim ≥ início e até 366 dias contando os dois", () => {
    expect(erros({ ...valida, dataFim: "2026-10-31" })).toContain("dataFim");
    expect(erros({ ...valida, dataInicio: "2026-11-01", dataFim: "2026-11-01" })).toEqual([]);
    // 2028 é bissexto: 2028-01-01..2028-12-31 = 366 dias.
    expect(erros({ ...valida, dataInicio: "2028-01-01", dataFim: "2028-12-31" })).toEqual([]);
    expect(erros({ ...valida, dataInicio: "2028-01-01", dataFim: "2029-01-01" })).toContain("dataFim");
    expect(erros({ ...valida, dataInicio: "2026-02-30" })).toContain("dataInicio");
  });

  it("dias da semana: 1 a 7, únicos", () => {
    expect(erros({ ...valida, diasSemana: [] })).toContain("diasSemana");
    expect(erros({ ...valida, diasSemana: ["terca", "terca"] })).toContain("diasSemana");
    expect(erros({ ...valida, diasSemana: ["feriado"] })).not.toEqual([]);
    expect(erros({ ...valida, diasSemana: DiaSemana.options })).toEqual([]);
  });

  it("faixa opcional, início < fim, sem cruzar a meia-noite", () => {
    expect(erros({ ...valida, faixa: null })).toEqual([]);
    expect(erros({ ...valida, faixa: { inicio: "16:00", fim: "14:00" } })).toContain("faixa.fim");
    expect(erros({ ...valida, faixa: { inicio: "14:00", fim: "14:00" } })).toContain("faixa.fim");
    expect(erros({ ...valida, faixa: { inicio: "22:00", fim: "24:00" } })).not.toEqual([]);
  });

  it("campo a mais ou sem faixa é recusado", () => {
    expect(erros({ ...valida, ativa: true })).not.toEqual([]);
    const { faixa: _faixa, ...semFaixa } = valida;
    expect(erros(semFaixa)).not.toEqual([]);
  });

  it("limites públicos", () => {
    expect(LIMITE_PROMOCOES).toBe(50);
    expect(PISO_PRECO_PROMOCIONAL).toBe(100);
    expect(diasNoPeriodo("2026-11-01", "2026-11-30")).toBe(30);
  });
});

const regra = (over: Partial<RegraPromocao> = {}): RegraPromocao => ({
  id: U(100),
  nome: "Tarde",
  desconto: { tipo: "percentual", valor: 20 },
  todosServicos: false,
  servicoIds: [U(1)],
  dataInicio: "2026-11-01",
  dataFim: "2026-11-30",
  diasSemana: ["terca"],
  faixa: { inicio: "14:00", fim: "16:00" },
  ativa: true,
  criadaEm: "2026-10-01T00:00:00.000Z",
  ...over
});

// 2026-11-03 é terça.
const ini = (dia = "2026-11-03", hora = "14:00"): InicioLocal => ({ dia, diaSemana: diaSemanaDoDia(dia), hora });

describe("promocaoValeNoInicio (0044)", () => {
  it("vale dentro do período, no dia e na faixa", () => {
    expect(diaSemanaDoDia("2026-11-03")).toBe("terca");
    expect(promocaoValeNoInicio(regra(), U(1), ini())).toBe(true);
  });

  it("faixa é [início, fim): 13:59 e 16:00 ficam fora; 15:59 dentro", () => {
    expect(promocaoValeNoInicio(regra(), U(1), ini("2026-11-03", "13:59"))).toBe(false);
    expect(promocaoValeNoInicio(regra(), U(1), ini("2026-11-03", "15:59"))).toBe(true);
    expect(promocaoValeNoInicio(regra(), U(1), ini("2026-11-03", "16:00"))).toBe(false);
  });

  it("bordas do período: o primeiro e o último dia valem; o anterior e o seguinte não", () => {
    const p = regra({ diasSemana: DiaSemana.options, faixa: null });
    expect(promocaoValeNoInicio(p, U(1), ini("2026-11-01"))).toBe(true);
    expect(promocaoValeNoInicio(p, U(1), ini("2026-11-30"))).toBe(true);
    expect(promocaoValeNoInicio(p, U(1), ini("2026-10-31"))).toBe(false);
    expect(promocaoValeNoInicio(p, U(1), ini("2026-12-01"))).toBe(false);
  });

  it("dia da semana fora, pausada e serviço fora não valem", () => {
    expect(promocaoValeNoInicio(regra(), U(1), ini("2026-11-04"))).toBe(false); // quarta
    expect(promocaoValeNoInicio(regra({ ativa: false }), U(1), ini())).toBe(false);
    expect(promocaoValeNoInicio(regra(), U(2), ini())).toBe(false);
  });

  it("'todos' cobre qualquer serviço; sem faixa vale o dia inteiro", () => {
    const p = regra({ todosServicos: true, servicoIds: [], faixa: null });
    expect(promocaoValeNoInicio(p, U(9), ini("2026-11-03", "00:00"))).toBe(true);
    expect(promocaoValeNoInicio(p, U(9), ini("2026-11-03", "23:59"))).toBe(true);
  });
});

describe("aplicarDesconto (0044)", () => {
  it("percentual arredonda ao centavo; valor fixo subtrai", () => {
    expect(aplicarDesconto(5000, { tipo: "percentual", valor: 20 })).toBe(4000);
    expect(aplicarDesconto(3333, { tipo: "percentual", valor: 10 })).toBe(3000); // 2999,7
    expect(aplicarDesconto(5000, { tipo: "valor", centavos: 1500 })).toBe(3500);
  });

  it("piso de R$ 1,00", () => {
    expect(aplicarDesconto(5000, { tipo: "valor", centavos: 4950 })).toBe(100);
    expect(aplicarDesconto(5000, { tipo: "valor", centavos: 999_999 })).toBe(100);
    expect(aplicarDesconto(150, { tipo: "percentual", valor: 90 })).toBe(100);
  });

  it("preço cheio menor que o piso: fica no cheio (sem desconto, sem aumento)", () => {
    expect(aplicarDesconto(80, { tipo: "percentual", valor: 50 })).toBe(80);
    expect(aplicarDesconto(0, { tipo: "valor", centavos: 100 })).toBe(0);
  });
});

describe("melhorPromocao (0044)", () => {
  it("nenhuma vale ⇒ null", () => {
    expect(melhorPromocao(5000, [regra({ ativa: false })], U(1), ini())).toBeNull();
    expect(melhorPromocao(5000, [], U(1), ini())).toBeNull();
  });

  it("o desconto não muda o preço ⇒ null", () => {
    expect(melhorPromocao(80, [regra()], U(1), ini())).toBeNull();
  });

  it("duas sobrepostas (% × R$): vale a de menor preço final, sem somar", () => {
    const pct = regra({ id: U(101), desconto: { tipo: "percentual", valor: 20 } }); // 4000
    const fixo = regra({ id: U(102), desconto: { tipo: "valor", centavos: 1500 } }); // 3500
    const r = melhorPromocao(5000, [pct, fixo], U(1), ini());
    expect(r).toMatchObject({ valorCentavos: 3500, valorCheioCentavos: 5000 });
    expect(r?.promocao.id).toBe(U(102));
    // Com preço cheio maior, o percentual ganha: 20% de 20000 = 4000 > 1500.
    expect(melhorPromocao(20000, [pct, fixo], U(1), ini())?.promocao.id).toBe(U(101));
  });

  it("empate: a mais antiga; mesma data: o menor id — independe da ordem", () => {
    const nova = regra({ id: U(101), criadaEm: "2026-10-02T00:00:00.000Z" });
    const antiga = regra({ id: U(102), criadaEm: "2026-10-01T00:00:00.000Z" });
    expect(melhorPromocao(5000, [nova, antiga], U(1), ini())?.promocao.id).toBe(U(102));
    expect(melhorPromocao(5000, [antiga, nova], U(1), ini())?.promocao.id).toBe(U(102));
    const a = regra({ id: U(103) });
    const b = regra({ id: U(104) });
    expect(melhorPromocao(5000, [b, a], U(1), ini())?.promocao.id).toBe(U(103));
  });

  it("ignora a que não vale e usa a que vale", () => {
    const fora = regra({ id: U(101), desconto: { tipo: "percentual", valor: 90 }, diasSemana: ["quarta"] });
    const dentro = regra({ id: U(102) });
    expect(melhorPromocao(5000, [fora, dentro], U(1), ini())?.promocao.id).toBe(U(102));
  });
});

describe("promocaoValeNoPeriodo — o selo (0044)", () => {
  it("vale se algum dia do período cai num dia da semana dela", () => {
    expect(promocaoValeNoPeriodo(regra(), U(1), "2026-11-02", "2026-11-03")).toBe(true);
    expect(promocaoValeNoPeriodo(regra(), U(1), "2026-11-04", "2026-11-09")).toBe(false); // qua..seg
  });

  it("fora do período, pausada ou de outro serviço: não vale", () => {
    expect(promocaoValeNoPeriodo(regra(), U(1), "2026-12-01", "2026-12-31")).toBe(false);
    expect(promocaoValeNoPeriodo(regra({ ativa: false }), U(1), "2026-11-01", "2026-11-30")).toBe(false);
    expect(promocaoValeNoPeriodo(regra(), U(2), "2026-11-01", "2026-11-30")).toBe(false);
  });

  it("recorta o período à promoção", () => {
    // Promoção só no dia 30 (segunda); período pedido de 2026-11-25 a 2026-12-31.
    const p = regra({ dataInicio: "2026-11-30", dataFim: "2026-11-30", diasSemana: ["segunda"] });
    expect(promocaoValeNoPeriodo(p, U(1), "2026-11-25", "2026-12-31")).toBe(true);
    expect(promocaoValeNoPeriodo({ ...p, diasSemana: ["terca"] }, U(1), "2026-11-25", "2026-12-31")).toBe(false);
  });
});

describe("situacaoDaPromocao (0044)", () => {
  const p = { ativa: true, dataInicio: "2026-11-01", dataFim: "2026-11-30" };
  it("agendada, valendo (bordas inclusas), encerrada e pausada", () => {
    expect(situacaoDaPromocao(p, "2026-10-31")).toBe("agendada");
    expect(situacaoDaPromocao(p, "2026-11-01")).toBe("valendo");
    expect(situacaoDaPromocao(p, "2026-11-30")).toBe("valendo");
    expect(situacaoDaPromocao(p, "2026-12-01")).toBe("encerrada");
    expect(situacaoDaPromocao({ ...p, ativa: false }, "2026-11-10")).toBe("pausada");
  });
});

describe("campos da 0044 nos contratos de resposta", () => {
  it("Slot aceita a promoção opcional; sem ela segue válido", () => {
    const base = { inicio: "2026-11-03T14:00:00-03:00", fim: "2026-11-03T14:30:00-03:00" };
    expect(Slot.safeParse(base).success).toBe(true);
    expect(Slot.safeParse({ ...base, promocao: { valorCentavos: 4000, valorCheioCentavos: 5000 } }).success).toBe(true);
  });

  it("HoldCriado traz os itens e o total", () => {
    const r = HoldCriado.safeParse({
      reservaId: U(1),
      expiraEm: "2026-11-03T14:00:00-03:00",
      segredoHold: "a".repeat(32),
      pagamento: null,
      itens: [{ inicio: "2026-11-03T14:00:00-03:00", valorCentavos: 4000, valorCheioCentavos: 5000 }],
      valorTotalCentavos: 4000
    });
    expect(r.success).toBe(true);
  });
});
