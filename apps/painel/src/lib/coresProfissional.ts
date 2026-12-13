/**
 * Acento de cor por profissional para a timeline multi-coluna da agenda (0012).
 *
 * Em "Todos os profissionais", cada coluna/bloco ganha um acento de cor para distinguir
 * quem é quem — reforço visual do nome (nunca o único indicador). As cores são FIXAS
 * (independentes da cor do tenant, `primaria-*`) para diferenciar profissionais entre si
 * sem colidir com o tema.
 *
 * IMPORTANTE: as classes são LITERAIS ESTÁTICAS — o Tailwind só gera o CSS de classes que
 * aparecem escritas por extenso no código (padrão do `Button`, `packages/ui`). Nada de
 * interpolar `border-l-${cor}-500`.
 */
export interface AcentoProfissional {
  /** Borda esquerda do card de atendimento. */
  borda: string;
  /** Ponto/realce no cabeçalho da coluna. */
  ponto: string;
  /** Texto do nome no cabeçalho da coluna. */
  texto: string;
  /** core/0048: fundo claro do card (o 50 da mesma cor do traço). */
  fundo: string;
}

/** Paleta fixa (8 tons legíveis, distintos entre si e da cor do tenant). */
const PALETA: AcentoProfissional[] = [
  { borda: "border-l-rose-500", ponto: "bg-rose-500", texto: "text-rose-700", fundo: "bg-rose-50" },
  { borda: "border-l-amber-500", ponto: "bg-amber-500", texto: "text-amber-700", fundo: "bg-amber-50" },
  { borda: "border-l-emerald-500", ponto: "bg-emerald-500", texto: "text-emerald-700", fundo: "bg-emerald-50" },
  { borda: "border-l-sky-500", ponto: "bg-sky-500", texto: "text-sky-700", fundo: "bg-sky-50" },
  { borda: "border-l-violet-500", ponto: "bg-violet-500", texto: "text-violet-700", fundo: "bg-violet-50" },
  { borda: "border-l-teal-500", ponto: "bg-teal-500", texto: "text-teal-700", fundo: "bg-teal-50" },
  { borda: "border-l-fuchsia-500", ponto: "bg-fuchsia-500", texto: "text-fuchsia-700", fundo: "bg-fuchsia-50" },
  { borda: "border-l-orange-500", ponto: "bg-orange-500", texto: "text-orange-700", fundo: "bg-orange-50" }
];

/** Hash determinístico (djb2) de uma string → inteiro não-negativo. */
function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = (h * 33) ^ s.charCodeAt(i);
  }
  return h >>> 0;
}

/**
 * Mapeia um id de profissional para um acento estável da paleta. O mesmo id devolve
 * sempre o mesmo acento (determinístico); ids diferentes tendem a tons diferentes.
 */
export function corDoProfissional(id: string): AcentoProfissional {
  return PALETA[hash(id) % PALETA.length]!;
}
