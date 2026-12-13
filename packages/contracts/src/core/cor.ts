import { z } from "zod";

/**
 * Primitivo de COR da plataforma (0008 → 0015 → 0003).
 *
 * Nasceu no white-label do agendamento, mas deixou de ser de um módulo quando ganhou o
 * segundo consumidor de plataforma: além de `apps/api` (que pinta o e-mail transacional),
 * agora `@aurea/ui` também deriva a rampa e a cor do texto a partir daqui. Fonte ÚNICA do
 * formato da cor, do padrão da casa e da matemática de contraste — nenhum app, pacote ou
 * módulo reimplementa nada disto.
 *
 * A raiz do pacote reexporta os dois eixos (`src/index.ts`), então quem importa de
 * `@aurea/contracts` não percebe de que arquivo cada símbolo vem.
 */

/** Cor em hex `#RRGGBB` (6 dígitos). Regex estrito — sem CSS arbitrário (anti-injeção). */
export const CorHex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida (use #RRGGBB).");
export type CorHex = z.infer<typeof CorHex>;

/** Cor principal padrão = aurea-500 (`#6366F1`), a base do design system. */
export const COR_PRIMARIA_PADRAO = "#6366F1";

// --- Contraste do texto sobre a cor do tenant (0015) ----------------------
// A cor principal é escolhida pelo lojista e pode ser QUALQUER hex — inclusive um amarelo
// claro. Onde o texto é desenhado por cima dela, a cor do texto não pode ser fixa: precisa
// ser a que enxerga melhor sobre o fundo. Vale para o e-mail (0015) e para a web (0003).

/** Texto sobre fundo escuro. */
export const COR_TEXTO_CLARO = "#FFFFFF";
/** Texto sobre fundo claro (quase-preto do design system, não preto puro). */
export const COR_TEXTO_ESCURO = "#111111";

/**
 * Luminância relativa (WCAG 2.x) de uma cor `#RRGGBB`: lineariza cada canal sRGB e pondera
 * pela sensibilidade do olho (o verde pesa ~7× o azul). Resultado em `0..1`.
 */
function luminanciaRelativa(cor: string): number {
  const canal = (byte: number): number => {
    const c = byte / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = canal(parseInt(cor.slice(1, 3), 16));
  const g = canal(parseInt(cor.slice(3, 5), 16));
  const b = canal(parseInt(cor.slice(5, 7), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Razão de contraste WCAG entre duas luminâncias (1:1 = igual, 21:1 = preto no branco). */
function razaoEntreLuminancias(l1: number, l2: number): number {
  const [claro, escuro] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (claro + 0.05) / (escuro + 0.05);
}

/**
 * Razão de contraste WCAG entre duas cores `#RRGGBB` (1:1 = iguais, 21:1 = preto no branco).
 * O mínimo do nível AA é 4.5:1 para texto normal e 3:1 para texto grande.
 *
 * Exportada para quem PRECISA decidir por contraste, e não só escolher a cor do texto —
 * o `derivarRampa` de `@aurea/ui` usa isto para escurecer o shade 600 até ele ficar
 * legível como texto. Defensiva como o resto do arquivo: cor inválida vira o padrão aurea.
 */
export function contrasteEntre(corA: string, corB: string): number {
  const a = CorHex.safeParse(corA);
  const b = CorHex.safeParse(corB);
  return razaoEntreLuminancias(
    luminanciaRelativa(a.success ? a.data : COR_PRIMARIA_PADRAO),
    luminanciaRelativa(b.success ? b.data : COR_PRIMARIA_PADRAO)
  );
}

/**
 * Piso de contraste do texto claro: 3:1 é o mínimo da WCAG para texto grande/negrito e para
 * componentes de UI (1.4.11). Acima disso o branco é usável; abaixo, é ilegível de verdade.
 */
const CONTRASTE_MINIMO_TEXTO_CLARO = 3;

/**
 * Escolhe a cor de TEXTO legível sobre `cor`. O branco é o PADRÃO e só cede quando fica
 * genuinamente ilegível (abaixo de 3:1) — aí entra o quase-preto. Um amarelo (branco em
 * 1.40:1) vira texto escuro; um vermelho (branco em 4.00:1) continua branco.
 *
 * Por que não simplesmente "o que contrasta mais": o ponto em que o preto passa o branco
 * fica em luminância ~0.19, bem no meio da faixa dos vermelhos. `#FF0000` dá 4.00:1 com
 * branco e 4.72:1 com escuro — o "maior contraste" troca por uma margem de 1.18× e produz
 * preto sobre vermelho, que nenhuma interface escreve. Os casos que a regra existe para
 * pegar têm margem enorme (amarelo, 9.6×), então o piso separa os dois sem ambiguidade.
 *
 * O preço é explícito: entre 3:1 e 4.5:1 o branco fica abaixo do AA para texto NORMAL,
 * mesmo havendo opção melhor no papel. É uma escolha de produto — convenção e identidade
 * acima de um ganho marginal de contraste — e vale igual no e-mail e na web, que usam este
 * mesmo helper.
 *
 * Defensivo por ser superfície pública do pacote: cor inválida é tratada como o padrão aurea
 * (quem chama não precisa validar antes, embora o render do e-mail já valide).
 */
export function corTextoSobre(cor: string): typeof COR_TEXTO_CLARO | typeof COR_TEXTO_ESCURO {
  const analise = CorHex.safeParse(cor);
  const base = analise.success ? analise.data : COR_PRIMARIA_PADRAO;
  const lFundo = luminanciaRelativa(base);
  const comClaro = razaoEntreLuminancias(lFundo, luminanciaRelativa(COR_TEXTO_CLARO));
  if (comClaro >= CONTRASTE_MINIMO_TEXTO_CLARO) return COR_TEXTO_CLARO;
  const comEscuro = razaoEntreLuminancias(lFundo, luminanciaRelativa(COR_TEXTO_ESCURO));
  return comEscuro > comClaro ? COR_TEXTO_ESCURO : COR_TEXTO_CLARO;
}

// --- Branco: tema monocromático (core/0015 → agendamento/0031) -------------
// Morava em `@aurea/ui`. Subiu para cá quando o e-mail (api) precisou da MESMA regra da web:
// o botão do lojista de cor branca sai preto nos dois, e a api não importa pacote web.

/**
 * Preenchimento do tema monocromático: o `c500` da rampa do branco na web e o fundo do botão
 * do e-mail. Uma constante só, para os dois não divergirem.
 */
export const COR_PRIMARIA_MONOCROMATICA = "#000000";

/** Canal mínimo para contar como branco (`#F0F0F0` para cima). */
const CANAL_MINIMO_BRANCO = 0xf0;
/** Diferença máxima entre canais — acima disso a cor tem matiz (creme, amarelo-claro…). */
const DIFERENCA_MAXIMA_BRANCO = 0x0a;

/**
 * A cor é "branco neutro"? (core/0015, C2) — todo canal `≥ 0xF0` e sem matiz.
 *
 * A faixa é estreita DE PROPÓSITO: o pedido é "branco" e "não alterar as demais cores". Um
 * amarelo-claro ou um creme são a marca de outro lojista, e trocá-los por preto seria decidir
 * por ele. A tolerância existe só porque o seletor de cor do sistema produz `#FEFEFE`.
 *
 * Valida com `CorHex` antes: `parseInt` ignora o lixo depois dos dígitos, e `"#FFFFFF;x"`
 * daria `true` se alguém chamasse esta função com a entrada crua (recomendação do guard).
 */
export function ehBrancoNeutro(cor: string): boolean {
  if (!CorHex.safeParse(cor).success) return false;
  const canais = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16));
  return (
    Math.min(...canais) >= CANAL_MINIMO_BRANCO &&
    Math.max(...canais) - Math.min(...canais) <= DIFERENCA_MAXIMA_BRANCO
  );
}
