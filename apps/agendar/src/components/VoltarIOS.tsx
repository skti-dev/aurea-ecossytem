import { Link } from "react-router-dom";

/**
 * Botão de texto do iOS (0024): cor da marca, sem sublinhado, alvo de toque de 44 px e esmaecido ao
 * tocar. O mesmo padrão do "voltar" — usado em "Entrar", "Sair" e nas ações de texto das telas.
 */
export const BOTAO_TEXTO_IOS =
  "inline-flex min-h-11 items-center text-primaria-600 transition-opacity active:opacity-40 disabled:opacity-40";

/**
 * O mesmo botão de texto sobre a faixa da Capa (core/0048): as mesmas classes, com a cor trocada pela de texto
 * calculada para o 600 da loja (a faixa é o 600). Uma constante à parte, para nunca empilhar duas cores na mesma
 * classe (a que vence dependeria da ordem do CSS).
 */
export const BOTAO_TEXTO_IOS_CAPA =
  "inline-flex min-h-11 items-center text-sobre-primaria-600 transition-opacity active:opacity-40 disabled:opacity-40";

/** Grupo de lista do iOS: cartão branco sem padding interno, cantos arredondados, sombra leve. */
export const GRUPO = "overflow-hidden rounded-forma-lg bg-white shadow-sm ring-1 ring-black/5";
/** Linha do grupo: filete fino recuado (começa na margem do texto), some na última — como no iOS. */
export const LINHA =
  "relative after:absolute after:bottom-0 after:left-4 after:right-0 after:h-px after:bg-gray-200/70 last:after:hidden";

/**
 * Botão de voltar no estilo da barra de navegação do iOS (0024): chevron + rótulo na cor da marca,
 * sem sublinhado, alvo de toque de 44 px e esmaecido ao tocar. Com `to` é um link; com `onClick`
 * (ex.: `navigate(-1)`), um botão.
 */
export function VoltarIOS({
  rotulo,
  to,
  onClick
}: {
  rotulo: string;
  to?: string;
  onClick?: () => void;
}) {
  const classe =
    "-ml-2 inline-flex min-h-11 items-center gap-0.5 pr-2 text-[17px] text-primaria-600 transition-opacity active:opacity-40";
  const conteudo = (
    <>
      <Chevron direcao="esquerda" className="h-6 w-6" />
      <span>{rotulo}</span>
    </>
  );
  return to ? (
    <Link to={to} className={classe}>
      {conteudo}
    </Link>
  ) : (
    <button type="button" className={classe} onClick={onClick}>
      {conteudo}
    </button>
  );
}

/** Chevron fino do iOS. `aria-hidden`: o rótulo ao lado diz o que é. */
export function Chevron({
  direcao,
  className
}: {
  direcao: "esquerda" | "direita";
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={direcao === "esquerda" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}
