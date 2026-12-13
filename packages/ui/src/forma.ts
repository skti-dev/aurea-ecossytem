/**
 * FORMA da interface do estabelecimento (core/0047): os cantos de cartões, campos e botões. Mesmo desenho do `cor.ts`
 * — o valor vem da api, mas o CSS sai de um MAPA FIXO: nada recebido é interpolado em `style`. Entrada fora do
 * conjunto vira a forma padrão.
 */
import { Forma, FORMA_PADRAO } from "@aurea/contracts";

export interface ValoresForma {
  sm: string;
  md: string;
  lg: string;
  botao: string;
}

/** Os raios de cada forma — os validados no laboratório da 0047. */
export const VALORES_FORMA: Record<Forma, ValoresForma> = {
  reta: { sm: "4px", md: "6px", lg: "10px", botao: "6px" },
  suave: { sm: "10px", md: "14px", lg: "20px", botao: "14px" },
  redonda: { sm: "14px", md: "20px", lg: "28px", botao: "999px" }
};

/** As CSS vars que a forma ocupa (quem limpa usa esta lista; `varsDaForma` preenche as mesmas). */
export const VARS_FORMA = ["--raio-sm", "--raio-md", "--raio-lg", "--raio-botao"] as const;

/** A forma pronta para virar CSS: nome da var → valor. `forma` é `unknown` de propósito: vem da rede. */
export function varsDaForma(forma: unknown): Record<(typeof VARS_FORMA)[number], string> {
  const analise = Forma.safeParse(forma);
  const v = VALORES_FORMA[analise.success ? analise.data : FORMA_PADRAO];
  return { "--raio-sm": v.sm, "--raio-md": v.md, "--raio-lg": v.lg, "--raio-botao": v.botao };
}
