import {
  MAX_BUSCA_CLIENTES,
  MIN_BUSCA_CLIENTES,
  type ClienteResumo,
  type ReservaPainel
} from "@aurea/contracts";
import { diaCivilDoISO, horaDoISO, rotuloDiaCivil } from "./horario";

/**
 * Textos da área de clientes (agendamento/0042). Funções puras, testadas em `clientes.spec.ts` — a tela só as
 * monta. Linguagem leiga, singular e plural certos ("1 realizada", "1 cliente").
 */

export type SeloReservaCliente = "proxima" | "realizada" | "falta" | "cancelada";

export const ROTULO_SELO: Record<SeloReservaCliente, string> = {
  proxima: "Próxima",
  realizada: "Realizada",
  falta: "Falta",
  cancelada: "Cancelada"
};

/**
 * Cancelada vence; depois a falta (0043, a régua do servidor); senão, o `jaComecou` do servidor (a mesma regra dos
 * contadores, 0039) decide.
 */
export function seloReservaCliente(r: Pick<ReservaPainel, "status" | "jaComecou" | "falta">): SeloReservaCliente {
  if (r.status === "cancelada") return "cancelada";
  if (r.falta) return "falta";
  return r.jaComecou ? "realizada" : "proxima";
}

/**
 * O termo que vira consulta (0043): aparado; abaixo de `MIN_BUSCA_CLIENTES` caracteres, nenhum (a lista completa).
 * Cortado no teto do contrato, para um texto colado não virar `400`.
 */
export function buscaEfetiva(texto: string): string | null {
  const termo = texto.trim().slice(0, MAX_BUSCA_CLIENTES).trim();
  return termo.length >= MIN_BUSCA_CLIENTES ? termo : null;
}

export function plural(n: number, singular: string, varios: string): string {
  return `${n} ${n === 1 ? singular : varios}`;
}

/** 0047 (P5): quantas anotações o cliente tem, na linha da lista; sem nota, nada. */
export function rotuloAnotacoes(n: number): string | null {
  return n > 0 ? plural(n, "anotação", "anotações") : null;
}

export function textoTotalClientes(total: number): string {
  return plural(total, "cliente", "clientes");
}

/**
 * Dia de um instante ISO, com o ano quando não é o do `hoje` (A8 da crítica): "qui., 10 de jul." não diz que a
 * visita foi há dois anos.
 */
export function rotuloDataCliente(iso: string, hoje: Date = new Date()): string {
  const dia = diaCivilDoISO(iso);
  const rotulo = rotuloDiaCivil(dia);
  const ano = Number(dia.slice(0, 4));
  return ano === hoje.getFullYear() ? rotulo : `${rotulo} de ${ano}`;
}

/** Dia e hora (hora local do estabelecimento, já embutida no ISO). */
export function rotuloDataHoraCliente(iso: string, hoje: Date = new Date()): string {
  return `${rotuloDataCliente(iso, hoje)} · ${horaDoISO(iso)}`;
}

/** As duas linhas de resumo de um cliente na lista. */
export function resumoCliente(
  c: Pick<ClienteResumo, "realizadas" | "canceladas" | "faltas" | "proximaReserva" | "ultimaVisita">,
  hoje: Date = new Date()
): { contagens: string; quando: string } {
  // 0043: a falta só entra quando existe, para a linha não crescer à toa.
  const contagens = [
    plural(c.realizadas, "realizada", "realizadas"),
    plural(c.canceladas, "cancelada", "canceladas"),
    ...(c.faltas > 0 ? [plural(c.faltas, "falta", "faltas")] : [])
  ].join(" · ");
  const quando = c.proximaReserva
    ? `Próxima: ${rotuloDataHoraCliente(c.proximaReserva, hoje)}`
    : c.ultimaVisita
      ? `Última visita: ${rotuloDataCliente(c.ultimaVisita, hoje)}`
      : "Nenhuma visita ainda";
  return { contagens, quando };
}

/** Uma pílula da linha do cliente (core/0048). `destaque` = na cor da loja (as próximas). */
export interface PilulaCliente {
  texto: string;
  destaque: boolean;
}

/**
 * Os contadores da linha do cliente como pílulas curtas (core/0048, C15). As mesmas contagens do `resumoCliente`, na
 * mesma regra de singular e plural:
 * - as próximas primeiro e em destaque, só quando existem;
 * - as realizadas sempre (é o que diz há quanto tempo o cliente vem);
 * - canceladas, faltas e anotações só quando existem (a linha não cresce à toa).
 */
export function pilulasCliente(
  c: Pick<ClienteResumo, "proximas" | "realizadas" | "canceladas" | "faltas" | "anotacoes">
): PilulaCliente[] {
  const out: PilulaCliente[] = [];
  if (c.proximas > 0) out.push({ texto: plural(c.proximas, "próxima", "próximas"), destaque: true });
  out.push({ texto: plural(c.realizadas, "realizada", "realizadas"), destaque: false });
  if (c.canceladas > 0) out.push({ texto: plural(c.canceladas, "cancelada", "canceladas"), destaque: false });
  if (c.faltas > 0) out.push({ texto: plural(c.faltas, "falta", "faltas"), destaque: false });
  const notas = rotuloAnotacoes(c.anotacoes);
  if (notas) out.push({ texto: notas, destaque: false });
  return out;
}
