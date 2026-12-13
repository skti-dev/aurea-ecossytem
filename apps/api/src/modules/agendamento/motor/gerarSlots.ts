import { DateTime } from "luxon";
import type { DiaSemana, SlotsDoDia } from "@aurea/contracts";
import {
  diaSemanaNoFuso,
  instanteISO,
  intervalosSobrepoem,
  projetarLocalNoFuso
} from "./tempo";

/**
 * FUNÇÃO PURA do motor de slots (0002): sem Prisma, sem rede, sem relógio de parede.
 * Recebe tudo já resolvido e devolve os horários livres por dia. É aqui que vivem os
 * casos de borda (turnos múltiplos, cruzar fim de turno, bloqueio, feriado, antecedência,
 * DST) — testável isoladamente.
 */

export interface FaixaEfetiva {
  diaSemana: DiaSemana;
  horaInicio: string;
  horaFim: string;
}

/** Intervalo real ocupado (bloqueio 0001; reservas chegam na 0003). */
export interface IntervaloOcupado {
  inicio: Date;
  fim: Date;
}

export interface EntradaGerarSlots {
  /** Janela civil já recortada ao horizonte (de ≥ hoje; ate ≤ hoje+antecedenciaMaxDias). */
  de: string;
  ate: string;
  tz: string;
  agora: Date;
  antecedenciaMinHoras: number;
  antecedenciaMaxDias: number;
  duracaoMin: number;
  /** Intervalo entre atendimentos = servico.bufferMin ?? config.bufferPadraoMin. */
  intervaloMin: number;
  atendeFeriadosNacionais: boolean;
  /** Datas civis "YYYY-MM-DD" que são feriado nacional. */
  feriados: Set<string>;
  /** Expediente efetivo (geral ou específico) do profissional. */
  faixas: FaixaEfetiva[];
  ocupados: IntervaloOcupado[];
}

const MIN_MS = 60_000;
const DIA_MS = 86_400_000;

export function gerarSlots(e: EntradaGerarSlots): SlotsDoDia[] {
  const resultado: SlotsDoDia[] = [];

  const agoraMs = e.agora.getTime();
  const minInstante = agoraMs + e.antecedenciaMinHoras * 60 * MIN_MS;
  const maxInstante = agoraMs + e.antecedenciaMaxDias * DIA_MS;
  const dur = e.duracaoMin * MIN_MS;
  const passo = (e.duracaoMin + e.intervaloMin) * MIN_MS;
  const ocupados = e.ocupados.map((o) => ({
    ini: o.inicio.getTime(),
    fim: o.fim.getTime()
  }));

  let cursor = DateTime.fromISO(e.de, { zone: e.tz }).startOf("day");
  const ultimo = DateTime.fromISO(e.ate, { zone: e.tz }).startOf("day");

  while (cursor.isValid && cursor <= ultimo) {
    const diaISO = cursor.toFormat("yyyy-MM-dd");

    // Feriado nacional com o estabelecimento não atendendo: pula o dia inteiro.
    const feriadoPula = !e.atendeFeriadosNacionais && e.feriados.has(diaISO);
    if (!feriadoPula) {
      const dia = diaSemanaNoFuso(diaISO, e.tz);
      const faixasDoDia = e.faixas
        .filter((f) => f.diaSemana === dia)
        .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));

      const slots: { inicio: string; fim: string }[] = [];
      for (const faixa of faixasDoDia) {
        const iniFaixa = projetarLocalNoFuso(diaISO, faixa.horaInicio, e.tz);
        const fimFaixa = projetarLocalNoFuso(diaISO, faixa.horaFim, e.tz);

        // Slot válido só se couber INTEIRO no turno (o intervalo APÓS o último não
        // precisa caber). O passo entre inícios é duracao + intervalo.
        for (let ini = iniFaixa; ini + dur <= fimFaixa; ini += passo) {
          const fim = ini + dur;
          if (ini < minInstante || ini > maxInstante) continue;
          const conflita = ocupados.some((o) =>
            intervalosSobrepoem(ini, fim, o.ini, o.fim)
          );
          if (conflita) continue;
          slots.push({ inicio: instanteISO(ini, e.tz), fim: instanteISO(fim, e.tz) });
        }
      }
      if (slots.length > 0) resultado.push({ dia: diaISO, slots });
    }

    cursor = cursor.plus({ days: 1 });
  }

  return resultado;
}
