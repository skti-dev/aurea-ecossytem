/**
 * Valores em reais digitados pelo dono (agendamento/0044, promoções; 0050, devolução de cortesia). Puras.
 */

/** 1250 → "12,50" (o valor do campo, sem "R$"). */
export function reaisParaTexto(centavos: number): string {
  return (centavos / 100).toFixed(2).replace(".", ",");
}

/** "12,50" / "12.5" / "12" → centavos; `NaN` se não for número. */
export function textoParaCentavos(texto: string): number {
  const t = texto.trim();
  // Com vírgula, o ponto é de milhar ("1.234,50"); sem vírgula, o ponto é o decimal ("12.5").
  const limpo = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  if (!/^\d+(\.\d{0,2})?$/.test(limpo)) return Number.NaN;
  return Math.round(Number(limpo) * 100);
}
