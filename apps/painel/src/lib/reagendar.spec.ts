import { describe, expect, it } from "vitest";
import type { ItemReservaPainel } from "@aurea/contracts";
import { decorarHorariosReagendar, outroItemQueColide, textoColisao } from "./reagendar";

/**
 * 0026 — o reagendar do painel apaga os horários que colidem com outro item da mesma reserva.
 * A regra é a do servidor (`ReagendarItemService`, 0022); estes testes travam que o painel não
 * diverge dela nos detalhes que decidem: duração congelada, intervalo semiaberto, o próprio item
 * de fora, instante e não texto.
 */

let seq = 0;
function item(
  nome: string,
  inicio: string,
  fim: string,
  duracaoMin: number,
  profissional = "Ana",
  /** 0049: o id do profissional — por padrão um novo a cada item; passe o mesmo para "o mesmo profissional". */
  profissionalId?: string
): ItemReservaPainel {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    servico: {
      id: `10000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
      nome,
      duracaoMin,
      valorCentavos: 5000,
      valorCheioCentavos: null
    },
    promocaoNome: null,
    profissional: {
      id: profissionalId ?? `20000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
      nome: profissional
    },
    inicio,
    fim,
    ordem: seq,
    escolhas: []
  };
}

// Corte 09:00–09:30 com a Ana; Barba 10:00–10:30 com o Bruno. Movemos o Corte.
const corte = item("Corte", "2026-07-10T09:00:00.000-03:00", "2026-07-10T09:30:00.000-03:00", 30);
const barba = item(
  "Barba",
  "2026-07-10T10:00:00.000-03:00",
  "2026-07-10T10:30:00.000-03:00",
  30,
  "Bruno"
);
const itens = [corte, barba];
const h = (hora: string) => ({ chave: `2026-07-10T${hora}:00.000-03:00`, rotulo: hora });

describe("[0026] outroItemQueColide", () => {
  it("sobrepor outro item, de outro profissional, colide", () => {
    expect(outroItemQueColide("2026-07-10T09:45:00.000-03:00", corte, itens, false)).toBe(barba);
    expect(outroItemQueColide("2026-07-10T10:15:00.000-03:00", corte, itens, false)).toBe(barba);
  });

  it("o próprio item não conta — mover dentro do horário atual vale", () => {
    expect(outroItemQueColide("2026-07-10T09:15:00.000-03:00", corte, itens, false)).toBeUndefined();
  });

  it("encostar não é sobrepor, nas duas pontas", () => {
    // Termina 10:00, quando a Barba começa; começa 10:30, quando ela termina.
    expect(outroItemQueColide("2026-07-10T09:30:00.000-03:00", corte, itens, false)).toBeUndefined();
    expect(outroItemQueColide("2026-07-10T10:30:00.000-03:00", corte, itens, false)).toBeUndefined();
  });

  it("usa a duração congelada do item (com acréscimo), não 'a do serviço'", () => {
    // Mesma âncora 09:40: com 15 min termina 09:55 (livre); com 30 min, 10:10 (colide).
    const curto = { ...corte, servico: { ...corte.servico, duracaoMin: 15 } };
    expect(outroItemQueColide("2026-07-10T09:40:00.000-03:00", curto, itens, false)).toBeUndefined();
    expect(outroItemQueColide("2026-07-10T09:40:00.000-03:00", corte, itens, false)).toBe(barba);
  });

  it("compara por instante: o mesmo horário escrito em outro offset colide igual", () => {
    // 12:45Z = 09:45-03:00.
    expect(outroItemQueColide("2026-07-10T12:45:00.000Z", corte, itens, false)).toBe(barba);
    expect(outroItemQueColide("2026-07-10T13:30:00.000Z", corte, itens, false)).toBeUndefined();
  });

  it("reserva de um item só nunca colide", () => {
    expect(outroItemQueColide("2026-07-10T09:15:00.000-03:00", corte, [corte], false)).toBeUndefined();
  });
});

describe("[0026] textoColisao", () => {
  it("nomeia o serviço, e cai em 'outro serviço' quando ele foi excluído", () => {
    expect(textoColisao(barba)).toBe("Este cliente já tem Barba nesse horário");
    expect(textoColisao({ servico: { nome: "" } })).toBe(
      "Este cliente já tem outro serviço nesse horário"
    );
  });
});

describe("[0026] decorarHorariosReagendar", () => {
  const noDiaDoItem = {
    item: corte,
    itens,
    mesmoDiaDoAtual: true,
    inicioAtualMin: 9 * 60,
    permiteSimultaneo: false
  };

  it("apagado vence o 'adiantar': desabilitado, sem destaque, com o motivo", () => {
    // Mover a Barba para 08:45 cai em cima do Corte — e 08:45 é mais cedo que o atual (10:00).
    const r = decorarHorariosReagendar({
      horarios: [h("08:45"), h("08:00")],
      item: barba,
      itens,
      mesmoDiaDoAtual: true,
      inicioAtualMin: 10 * 60,
      permiteSimultaneo: false
    });
    expect(r.horarios[0]).toMatchObject({
      desabilitado: true,
      destacado: false,
      titulo: "Este cliente já tem Corte nesse horário"
    });
    expect(r.horarios[1]).toMatchObject({ destacado: true, titulo: "Adiantar para este horário" });
    expect(r.algumApagado).toBe(true);
    expect(r.algumDestacado).toBe(true);
  });

  it("o horário atual desabilitado NÃO acende o aviso de colisão", () => {
    const r = decorarHorariosReagendar({ ...noDiaDoItem, horarios: [h("09:00"), h("11:00")] });
    expect(r.horarios[0]).toMatchObject({ desabilitado: true });
    expect(r.horarios[0]?.titulo).toBeUndefined();
    expect(r.algumApagado).toBe(false);
  });

  it("em outro dia, só a colisão decora", () => {
    const r = decorarHorariosReagendar({
      ...noDiaDoItem,
      mesmoDiaDoAtual: false,
      horarios: [h("08:00"), h("09:45"), h("10:30")]
    });
    expect(r.horarios.map((x) => Boolean(x.desabilitado))).toEqual([false, true, false]);
    expect(r.horarios[0]?.destacado).toBeUndefined();
    expect(r.algumApagado).toBe(true);
    expect(r.algumDestacado).toBe(false);
  });

  it("todos os mais cedo apagados → nenhum destaque (a legenda do 'adiantar' some)", () => {
    const r = decorarHorariosReagendar({
      horarios: [h("08:45"), h("09:15")],
      item: barba,
      itens,
      mesmoDiaDoAtual: true,
      inicioAtualMin: 10 * 60,
      permiteSimultaneo: false
    });
    expect(r.horarios.every((x) => x.desabilitado)).toBe(true);
    expect(r.algumDestacado).toBe(false);
  });
});

/**
 * 0049 — com a opção do estabelecimento, sobrepor com OUTRO profissional não apaga; com o MESMO, apaga. A regra é a do
 * servidor (`atendimentosConflitam`).
 */
describe("[0049] atendimento simultâneo no reagendar", () => {
  const ANA = "20000000-0000-4000-8000-0000000000aa";
  const manicure = item("Manicure", "2026-07-10T09:00:00.000-03:00", "2026-07-10T10:00:00.000-03:00", 60, "Ana", ANA);
  const pedicure = item("Pedicure", "2026-07-10T11:00:00.000-03:00", "2026-07-10T12:00:00.000-03:00", 60, "Bia");
  const esmalte = item("Esmalte", "2026-07-10T13:00:00.000-03:00", "2026-07-10T13:30:00.000-03:00", 30, "Ana", ANA);
  const todos = [manicure, pedicure, esmalte];

  it("com a opção, mover para cima de OUTRO profissional não colide", () => {
    expect(outroItemQueColide("2026-07-10T11:00:00.000-03:00", manicure, todos, true)).toBeUndefined();
  });

  it("sem a opção, o mesmo movimento colide (regra da 0022)", () => {
    expect(outroItemQueColide("2026-07-10T11:00:00.000-03:00", manicure, todos, false)).toBe(pedicure);
  });

  it("com a opção, mover para cima do MESMO profissional colide", () => {
    expect(outroItemQueColide("2026-07-10T12:45:00.000-03:00", manicure, todos, true)).toBe(esmalte);
  });

  it("com a opção, a grade só apaga o que colide com o mesmo profissional", () => {
    const r = decorarHorariosReagendar({
      horarios: [h("11:00"), h("12:45")],
      item: manicure,
      itens: todos,
      mesmoDiaDoAtual: false,
      inicioAtualMin: 9 * 60,
      permiteSimultaneo: true
    });
    expect(r.horarios.map((x) => Boolean(x.desabilitado))).toEqual([false, true]);
    expect(r.horarios[1]?.titulo).toBe("Este cliente já tem Esmalte nesse horário");
    expect(r.algumApagado).toBe(true);
  });

  it("com a opção e só sobreposição com outro profissional, nada apagado e sem aviso", () => {
    const r = decorarHorariosReagendar({
      horarios: [h("11:00"), h("11:30")],
      item: manicure,
      itens: todos,
      mesmoDiaDoAtual: false,
      inicioAtualMin: 9 * 60,
      permiteSimultaneo: true
    });
    expect(r.horarios.every((x) => !x.desabilitado)).toBe(true);
    expect(r.algumApagado).toBe(false);
  });
});
