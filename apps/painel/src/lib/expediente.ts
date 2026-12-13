import type { DiaSemana } from "@aurea/contracts";
import type { FaixaPayload } from "./api/agendamento";

/** Um turno de trabalho num dia (ex.: 09:00–12:00). Vários turnos = intervalo de almoço. */
export interface Turno {
  inicio: string;
  fim: string;
}

/** Expediente da semana inteira, agrupado por dia. */
export type PorDia = Record<DiaSemana, Turno[]>;

export const DIAS_ORDENADOS: {
  valor: DiaSemana;
  label: string;
  curto: string;
}[] = [
  { valor: "domingo", label: "Domingo", curto: "Dom" },
  { valor: "segunda", label: "Segunda", curto: "Seg" },
  { valor: "terca", label: "Terça", curto: "Ter" },
  { valor: "quarta", label: "Quarta", curto: "Qua" },
  { valor: "quinta", label: "Quinta", curto: "Qui" },
  { valor: "sexta", label: "Sexta", curto: "Sex" },
  { valor: "sabado", label: "Sábado", curto: "Sáb" }
];

export const DIAS_UTEIS: DiaSemana[] = [
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta"
];

/** Índice do JS Date.getDay() (0 = domingo) para a chave canônica de dia. */
export const INDICE_PARA_DIA: DiaSemana[] = [
  "domingo",
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta",
  "sabado"
];

export function vazioPorDia(): PorDia {
  return {
    domingo: [],
    segunda: [],
    terca: [],
    quarta: [],
    quinta: [],
    sexta: [],
    sabado: []
  };
}

/** Turnos padrão de um dia de trabalho: manhã + tarde com pausa de almoço. */
export const TURNOS_PADRAO: Turno[] = [
  { inicio: "08:00", fim: "12:00" },
  { inicio: "13:00", fim: "18:00" }
];

/** Expediente padrão de um profissional novo: dias úteis (seg–sex) com os turnos padrão. */
export function templatePadrao(): PorDia {
  const p = vazioPorDia();
  for (const d of DIAS_UTEIS) p[d] = TURNOS_PADRAO.map((t) => ({ ...t }));
  return p;
}

const emMin = (hhmm: string) => {
  const [h = "0", m = "0"] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};
const fmt = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** True se algum turno do dia se sobrepõe a outro. */
export function haSobreposicao(turnos: Turno[]): boolean {
  const ord = [...turnos].sort((a, b) => a.inicio.localeCompare(b.inicio));
  for (let i = 1; i < ord.length; i++) {
    if (emMin(ord[i]!.inicio) < emMin(ord[i - 1]!.fim)) return true;
  }
  return false;
}

/**
 * Sugere um turno novo que NÃO sobreponha os existentes: começa no fim do último
 * turno do dia. Dia vazio começa no turno padrão da manhã.
 */
export function proximoTurno(turnos: Turno[]): Turno {
  if (!turnos.length) return { ...TURNOS_PADRAO[0]! };
  const ord = [...turnos].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const ultimoFim = emMin(ord[ord.length - 1]!.fim);
  const inicio = ultimoFim;
  let fim = ultimoFim + 180;
  if (fim > 22 * 60) fim = 22 * 60;
  if (fim <= inicio) fim = Math.min(inicio + 60, 23 * 60 + 59);
  return { inicio: fmt(inicio), fim: fmt(fim) };
}

/** True se ainda cabe um turno novo no dia (último fim antes das 23:00). */
export function temEspacoParaTurno(turnos: Turno[]): boolean {
  if (!turnos.length) return true;
  const ultimoFim = Math.max(...turnos.map((t) => emMin(t.fim)));
  return ultimoFim < 23 * 60;
}

/** Descrição curta dos turnos de um dia (para diffs/prévia). "Fechado" se vazio. */
export function descreverTurnos(turnos: Turno[]): string {
  if (!turnos.length) return "Fechado";
  return [...turnos]
    .sort((a, b) => a.inicio.localeCompare(b.inicio))
    .map((t) => `${t.inicio}–${t.fim}`)
    .join(", ");
}

/** Agrupa as faixas devolvidas pela API num mapa por dia, ordenado por horário. */
export function agruparFaixas(faixas: FaixaPayload[]): PorDia {
  const p = vazioPorDia();
  for (const f of faixas) {
    p[f.diaSemana].push({ inicio: f.horaInicio, fim: f.horaFim });
  }
  for (const d of Object.keys(p) as DiaSemana[]) {
    p[d].sort((a, b) => a.inicio.localeCompare(b.inicio));
  }
  return p;
}

/** Achata o mapa por dia de volta para a lista de faixas do contrato (para o PUT). */
export function achatarPorDia(p: PorDia): FaixaPayload[] {
  const out: FaixaPayload[] = [];
  for (const { valor } of DIAS_ORDENADOS) {
    for (const t of p[valor]) {
      out.push({ diaSemana: valor, horaInicio: t.inicio, horaFim: t.fim });
    }
  }
  return out;
}
