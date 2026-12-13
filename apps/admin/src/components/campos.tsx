import type { ReactNode } from "react";

/**
 * Campos e caixas do `apps/admin`.
 *
 * Cópia enxuta do `campos.tsx` do painel, sem o `InfoTooltip` (que o painel importa e que aqui
 * não tem uso). As classes de foco usam `primaria-*` de propósito: **a regra do CR4 é sobre as
 * CSS vars, não sobre as classes** — o app não seta `--cor-primaria-*`, então a rampa cai no
 * fallback Aurea do preset e fica índigo, que é o certo para uma ferramenta interna sem tenant.
 */

/** Classe padrão de inputs/selects/textarea. */
export const inputClass =
  "w-full rounded-forma-sm border border-gray-300 px-3 py-2 text-sm focus:border-primaria-500 focus:outline-none focus:ring-1 focus:ring-primaria-400 disabled:bg-gray-100 disabled:text-gray-500";

/** Rótulo + campo + erro opcional. */
export function Campo({
  label,
  children,
  erro,
  ajuda
}: {
  label: string;
  children: ReactNode;
  erro?: string;
  ajuda?: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label className="text-sm font-medium text-gray-700">{label}</label>
      {children}
      {ajuda && <p className="text-xs text-gray-500">{ajuda}</p>}
      {erro && <p className="text-xs text-red-600">{erro}</p>}
    </div>
  );
}

/** Cartão branco padrão. */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-forma-md border bg-white p-4 shadow-sm ${className ?? ""}`}>{children}</div>
  );
}

/** Título de seção da página. */
export function TituloSecao({ children }: { children: ReactNode }) {
  return <h2 className="mb-3 text-lg font-semibold text-gray-800">{children}</h2>;
}

/** Aviso em destaque. `tom="alerta"` para o que a pessoa precisa ler antes de agir. */
export function Aviso({
  tom = "info",
  children
}: {
  tom?: "info" | "alerta" | "erro";
  children: ReactNode;
}) {
  const cores = {
    info: "border-gray-200 bg-gray-50 text-gray-700",
    alerta: "border-amber-300 bg-amber-50 text-amber-900",
    erro: "border-red-300 bg-red-50 text-red-800"
  } as const;

  return (
    <div role={tom === "info" ? undefined : "alert"} className={`rounded-lg border px-3 py-2 text-sm ${cores[tom]}`}>
      {children}
    </div>
  );
}
