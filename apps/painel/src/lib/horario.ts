/**
 * Helpers para os instantes ISO (com offset do fuso do tenant) que a API devolve. Trabalham
 * sobre a hora LOCAL do tenant já embutida na string ("...T09:00:00-03:00") — sem depender do
 * fuso do navegador. (0004)
 */

/** Data civil "YYYY-MM-DD" de um instante ISO. */
export const diaCivilDoISO = (iso: string) => iso.slice(0, 10);

/** Hora local "HH:mm" de um instante ISO. */
export const horaDoISO = (iso: string) => iso.slice(11, 16);

/** Minutos do dia (hora local do tenant) de um instante ISO. */
export const minutosDoISO = (iso: string) => {
  const [h = "0", m = "0"] = horaDoISO(iso).split(":");
  return Number(h) * 60 + Number(m);
};

/** Soma `n` dias a uma data civil "YYYY-MM-DD" (meio-dia UTC evita saltos de DST). */
export function somarDiasCivil(diaISO: string, n: number): string {
  const [y, m, d] = diaISO.split("-").map(Number);
  const base = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  base.setUTCDate(base.getUTCDate() + n);
  return base.toISOString().slice(0, 10);
}

/** Data civil (YYYY-MM-DD) de um `Date`, na hora LOCAL do navegador. */
export function diaCivilDeData(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

/** Rótulo amigável de uma data civil, ex.: "qui, 10 jul". */
export function rotuloDiaCivil(diaISO: string): string {
  const [y, m, d] = diaISO.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "numeric",
    month: "short"
  });
}

/**
 * O dia e o intervalo de uma reserva, para o subtítulo do detalhe (core/0048, C14): "seg., 16 de nov. · 10:20–11:30".
 * Vai do MENOR início ao MAIOR fim entre os itens (itens de profissionais diferentes podem vir fora de ordem). O dia é o
 * do menor início. Sem itens ⇒ `undefined`.
 */
export function quandoDaReserva(itens: readonly { inicio: string; fim: string }[]): string | undefined {
  if (itens.length === 0) return undefined;
  let menor = itens[0]!;
  let maior = itens[0]!;
  for (const i of itens) {
    if (Date.parse(i.inicio) < Date.parse(menor.inicio)) menor = i;
    if (Date.parse(i.fim) > Date.parse(maior.fim)) maior = i;
  }
  return `${rotuloDiaCivil(diaCivilDoISO(menor.inicio))} · ${horaDoISO(menor.inicio)}–${horaDoISO(maior.fim)}`;
}

/** Formata centavos como moeda BRL. */
export function moedaBRL(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}
