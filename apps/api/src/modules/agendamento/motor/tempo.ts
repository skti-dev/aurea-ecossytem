import { DateTime, IANAZone } from "luxon";
import type { DiaSemana } from "@aurea/contracts";

/**
 * Helpers de tempo do motor de slots (0002). ÚNICA fronteira que usa luxon — o resto do
 * módulo trabalha com `Date`/ISO. Reutilizável pela 0003 (rota pública + guard real
 * AGENDAMENTO_AFETADO usam a MESMA projeção local→instante).
 */

/**
 * Ordem casada com o enum Prisma/contrato `DiaSemana` (índice 0 = domingo). Luxon usa
 * `weekday` 1=segunda..7=domingo, então `weekday % 7` leva domingo(7)→0. (Ajuste C1.)
 */
const DIAS: DiaSemana[] = [
  "domingo",
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta",
  "sabado"
];

/** Dia da semana (enum canônico) de uma data civil, no fuso do tenant. */
export function diaSemanaNoFuso(dataISO: string, tz: string): DiaSemana {
  const dt = DateTime.fromISO(dataISO, { zone: tz });
  // weekday ∈ [1,7] → weekday % 7 ∈ [0,6], sempre um índice válido de DIAS.
  return DIAS[dt.weekday % 7]!;
}

/** Data civil "YYYY-MM-DD" de um instante, no fuso do tenant. */
export function hojeNoFuso(agora: Date, tz: string): string {
  return DateTime.fromJSDate(agora, { zone: tz }).toFormat("yyyy-MM-dd");
}

const MINUTO_MS = 60_000;
const DIA_MS = 24 * 60 * MINUTO_MS;

/**
 * Projeta uma hora local ("HH:mm") de uma data civil no fuso do tenant para o **instante
 * real** (epoch ms), respeitando o offset daquela data (DST).
 *
 * A resolução é feita aqui, não pelo `DateTime.fromObject(..., { zone })` do luxon: ele usa o
 * offset de **agora** (`zone.offset(Settings.now())`) como chute, então a hora ambígua do
 * fall-back saía num offset ou no outro conforme a ÉPOCA DO ANO em que o código rodava. Regra:
 * - hora **ambígua** ("fall-back", ocorre duas vezes): a 1ª ocorrência, no offset ANTERIOR à
 *   mudança (NY 2024-11-03 01:30 → -04:00);
 * - hora **inexistente** ("spring-forward"): avança pela largura do salto, aplicando o offset
 *   anterior (NY 2024-03-10 02:30 → 03:30 -04:00).
 */
export function projetarLocalNoFuso(
  dataISO: string,
  horaMinuto: string,
  tz: string
): number {
  const [ano, mes, dia] = dataISO.split("-").map(Number);
  const [hora, minuto] = horaMinuto.split(":").map(Number);
  // Relógio de parede lido como se fosse UTC: valida a data/hora civil (ex.: 2024-02-30).
  const parede = DateTime.fromObject(
    { year: ano, month: mes, day: dia, hour: hora, minute: minuto },
    { zone: "utc" }
  );
  if (!parede.isValid) {
    throw new Error(
      `Instante local inválido: ${dataISO} ${horaMinuto} @ ${tz} (${parede.invalidReason}).`
    );
  }
  const zona = IANAZone.create(tz);
  if (!zona.isValid) {
    throw new Error(
      `Instante local inválido: ${dataISO} ${horaMinuto} @ ${tz} (fuso desconhecido).`
    );
  }
  const localMs = parede.toMillis();
  // Offsets (min) de um dia antes e um dia depois: cobrem as duas pontas de qualquer mudança
  // de horário vizinha (fusos reais não mudam duas vezes em 48 h).
  const offsetAntes = zona.offset(localMs - DIA_MS);
  const offsetDepois = zona.offset(localMs + DIA_MS);
  // Candidato válido = instante cujo offset no fuso é o mesmo usado para chegar nele.
  const candidatos = [offsetAntes, offsetDepois]
    .map((o) => localMs - o * MINUTO_MS)
    .filter((ms) => localMs - zona.offset(ms) * MINUTO_MS === ms);
  if (candidatos.length > 0) {
    // Ambígua: o instante mais cedo é a 1ª ocorrência (offset anterior à mudança).
    return Math.min(...candidatos);
  }
  // Inexistente: com o offset anterior o instante cai já depois do salto (avança).
  return localMs - offsetAntes * MINUTO_MS;
}

/** Formata um instante (epoch ms) como ISO-8601 COM o offset do fuso do tenant (ex.: -03:00). */
export function instanteISO(ms: number, tz: string): string {
  const iso = DateTime.fromMillis(ms, { zone: tz }).toISO();
  if (!iso) {
    throw new Error(`Não foi possível formatar o instante ${ms} no fuso ${tz}.`);
  }
  return iso;
}

/**
 * Sobreposição de dois intervalos **semiabertos** `[ini, fim)`. Um bloqueio que começa
 * exatamente no fim de um slot (ou termina exatamente no início) NÃO conflita.
 */
export function intervalosSobrepoem(
  aIni: number,
  aFim: number,
  bIni: number,
  bFim: number
): boolean {
  return aIni < bFim && bIni < aFim;
}
