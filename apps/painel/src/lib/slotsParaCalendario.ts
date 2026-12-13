import type { ConsultarSlotsResponse } from "@aurea/contracts";
import type { DiaSelecionavel, HorarioSelecionavel } from "@aurea/ui";
import { horaDoISO } from "./horario";

/**
 * Normaliza a resposta do motor de slots (consulta por JANELA) para o calendário
 * compartilhado (`SeletorDia` + `GradeHorarios`) no painel. Puro e testável.
 *
 * REGRA DE FUSO: as chaves de dia vêm SEMPRE das datas civis do servidor (`d.dia`, no fuso
 * do tenant) — nunca de `new Date()`. A faixa vai do 1º ao último dia com horário; buracos
 * internos entram como `selecionavel: false`. (Espelha `apps/agendar/src/lib/slotsParaCalendario.ts`;
 * @aurea/ui não pode importar @aurea/contracts, então a normalização vive por app.)
 */
export interface CalendarioPainel {
  dias: DiaSelecionavel[];
  horariosPorDia: Record<string, HorarioSelecionavel[]>;
  primeiroDisponivel: string | null;
}

/** Enumera as datas civis "YYYY-MM-DD" de `de` a `ate` (inclusive). Âncora meio-dia UTC. */
function diasCivisEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  const fim = new Date(`${ate}T12:00:00Z`).getTime();
  let cursor = new Date(`${de}T12:00:00Z`).getTime();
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
 * `hoje` (core/0048, #226): o dia civil de hoje no fuso do tenant, calculado por quem chama (`agoraNoFuso`) — a função
 * continua pura. O dia igual ganha `hoje: true`; sem o parâmetro, a saída é a de antes.
 */
export function slotsParaCalendario(resp: ConsultarSlotsResponse, hoje?: string): CalendarioPainel {
  const horariosPorDia: Record<string, HorarioSelecionavel[]> = {};
  for (const d of resp.dias) {
    horariosPorDia[d.dia] = d.slots.map((s) => ({
      chave: s.inicio,
      rotulo: horaDoISO(s.inicio)
    }));
  }

  const comSlot = resp.dias
    .filter((d) => d.slots.length > 0)
    .map((d) => d.dia)
    .sort();

  if (comSlot.length === 0) {
    return { dias: [], horariosPorDia, primeiroDisponivel: null };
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

  return { dias, horariosPorDia, primeiroDisponivel: primeiro };
}
