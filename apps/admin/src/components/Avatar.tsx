import { iniciais } from "../lib/visual.js";

/**
 * O quadrado com as iniciais ao lado de um nome (core/0049). Decorativo: o nome está ao lado, então `aria-hidden`.
 * Cinza, nunca a rampa: o admin não tem cor de estabelecimento para mostrar.
 */
export function Avatar({
  nome,
  apagado = false,
  tamanho = "normal"
}: {
  nome: string;
  apagado?: boolean;
  tamanho?: "normal" | "grande";
}) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-forma-sm bg-gray-100 font-titulo font-semibold text-gray-600 ${
        tamanho === "grande" ? "h-[52px] w-[52px] text-lg" : "h-8 w-8 text-xs"
      } ${apagado ? "opacity-50" : ""}`}
    >
      {iniciais(nome)}
    </span>
  );
}
