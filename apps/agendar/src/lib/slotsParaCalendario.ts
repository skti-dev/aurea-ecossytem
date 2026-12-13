import type { ConsultarSlotsResponse, PrecoPromocional } from "@aurea/contracts";
import type { DiaSelecionavel, HorarioSelecionavel } from "@aurea/ui";
import { horaLocalISO } from "./format";

/**
 * Normaliza a resposta do motor de slots para o calendário compartilhado (`SeletorDia` +
 * `GradeHorarios`). Puro e testável: sem rede, sem fuso do runtime.
 *
 * REGRA DE FUSO: as chaves de dia vêm SEMPRE das datas civis que o servidor já mandou
 * (`d.dia`, no fuso do tenant) — nunca de `new Date()`. Assim a faixa casa 1:1 com a
 * disponibilidade e não vira o dia na meia-noite. Os buracos internos (dias sem slot entre
 * o 1º e o último dia com slot) entram como `selecionavel: false`; a faixa não passa do
 * último dia retornado (o servidor já recorta ao horizonte do tenant).
 */
export interface Calendario {
  dias: DiaSelecionavel[];
  horariosPorDia: Record<string, HorarioSelecionavel[]>;
  /**
   * O `fim` de cada slot, pela chave (o `inicio`). Fica fora do `HorarioSelecionavel` do
   * `@aurea/ui` (0022): a tela usa para saber se o horário colide com o carrinho e grava no item.
   */
  fimPorInicio: Record<string, string>;
  /**
   * O preço promocional de cada horário em promoção (agendamento/0044), pela chave (o `inicio`). Como o `fimPorInicio`:
   * fora do `HorarioSelecionavel`, sem alargar o tipo do `@aurea/ui`. Horário sem promoção não entra.
   */
  promocaoPorInicio: Record<string, PrecoPromocional>;
  /** 1º dia com horário (para seleção inicial), ou null se não há disponibilidade. */
  primeiroDisponivel: string | null;
}

/** Enumera as datas civis "YYYY-MM-DD" de `de` a `ate` (inclusive). Ancora em meio-dia UTC. */
function diasCivisEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  const fim = new Date(`${ate}T12:00:00Z`).getTime();
  let cursor = new Date(`${de}T12:00:00Z`).getTime();
  // 24h em ms; ancorado em meio-dia UTC não há DST para virar a data.
  while (cursor <= fim) {
    out.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += 86_400_000;
  }
  return out;
}

/** Rótulos curtos do dia civil, determinísticos (UTC + âncora meio-dia). */
function rotulosDoDia(diaISO: string): { diaSemana: string; diaMes: string; mes: string } {
  const d = new Date(`${diaISO}T12:00:00Z`);
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("pt-BR", { ...opts, timeZone: "UTC" }).format(d).replace(".", "");
  return {
    diaSemana: fmt({ weekday: "short" }),
    diaMes: fmt({ day: "2-digit" }),
    mes: fmt({ month: "short" })
  };
}

/**
 * `hoje` (core/0048, #226): o dia civil de hoje no fuso do tenant, calculado por quem chama (`agoraNoFuso`) — a
 * função continua pura. O dia igual ganha `hoje: true`; sem o parâmetro, a saída é a de antes.
 */
export function slotsParaCalendario(resp: ConsultarSlotsResponse, hoje?: string): Calendario {
  const horariosPorDia: Record<string, HorarioSelecionavel[]> = {};
  const fimPorInicio: Record<string, string> = {};
  const promocaoPorInicio: Record<string, PrecoPromocional> = {};
  for (const d of resp.dias) {
    for (const s of d.slots) {
      fimPorInicio[s.inicio] = s.fim;
      if (s.promocao) promocaoPorInicio[s.inicio] = s.promocao;
    }
    horariosPorDia[d.dia] = d.slots.map((s) => ({
      chave: s.inicio,
      rotulo: horaLocalISO(s.inicio)
    }));
  }

  const comSlot = resp.dias
    .filter((d) => d.slots.length > 0)
    .map((d) => d.dia)
    .sort();

  if (comSlot.length === 0) {
    return { dias: [], horariosPorDia, fimPorInicio, promocaoPorInicio, primeiroDisponivel: null };
  }

  const disponiveis = new Set(comSlot);
  const primeiro = comSlot[0]!;
  const ultimo = comSlot[comSlot.length - 1]!;

  let mesAnterior = "";
  const dias: DiaSelecionavel[] = diasCivisEntre(primeiro, ultimo).map((dia) => {
    const { diaSemana, diaMes, mes } = rotulosDoDia(dia);
    const disponivel = disponiveis.has(dia);
    const mostrarMes = mes !== mesAnterior;
    mesAnterior = mes;
    return {
      chave: dia,
      diaSemana,
      diaMes,
      ...(mostrarMes ? { mes } : {}),
      selecionavel: disponivel,
      marcado: disponivel,
      ...(hoje !== undefined && dia === hoje ? { hoje: true } : {})
    };
  });

  return { dias, horariosPorDia, fimPorInicio, promocaoPorInicio, primeiroDisponivel: primeiro };
}
