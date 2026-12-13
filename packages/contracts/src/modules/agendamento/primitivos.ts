import { z } from "zod";

/**
 * Primitivos de data e hora do módulo (agendamento/0044), num arquivo-FOLHA: só zod. Moram aqui, e não em
 * `index.ts`, para que `promocoes.ts` os use sem importar o `index.ts` (ciclo com `const` avaliada na carga daria
 * `ReferenceError`, como em `limites.ts`). O `index.ts` os reexporta com os mesmos nomes.
 */

/** Dia da semana (chave canônica; casa com o enum Prisma do módulo). */
export const DiaSemana = z.enum([
  "domingo",
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta",
  "sabado"
]);
export type DiaSemana = z.infer<typeof DiaSemana>;

/** Hora local do tenant no formato "HH:mm" (24h). */
export const HoraMinuto = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida (use HH:mm).");
export type HoraMinuto = z.infer<typeof HoraMinuto>;

/**
 * O dia "YYYY-MM-DD" existe no calendário gregoriano? (0021)
 *
 * Aritmética pura, sem `Date`: `Date.UTC` trata ano < 100 como 19xx e ROLA o excesso
 * (`2026-02-30` vira 2 de março), e o contrato não depende de luxon. Nunca joga exceção: no zod 3
 * o `refine` roda também quando o regex já falhou, e recebe qualquer string.
 */
function diaExiste(valor: string): boolean {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  if (!partes) return false;
  const ano = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);
  if (mes < 1 || mes > 12 || dia < 1) return false;
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  const diasNoMes = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1]!;
  return dia <= diasNoMes;
}

/**
 * Dia civil (no fuso do tenant) no formato "YYYY-MM-DD".
 *
 * 0021: o regex sozinho aceitava `2026-09-99`. No motor, o recorte ao horizonte compara TEXTO, a
 * data impossível passava, a largura da janela virava `NaN` (e escapava do teto), e o Prisma
 * recusava a `Invalid Date` com um `500` numa rota anônima.
 */
export const DataISO = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (use YYYY-MM-DD).")
  .refine(diaExiste, "Data inválida (use YYYY-MM-DD).");
export type DataISO = z.infer<typeof DataISO>;
