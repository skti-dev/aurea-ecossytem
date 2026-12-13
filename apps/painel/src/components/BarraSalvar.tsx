import { useEffect, useRef } from "react";
import { Button } from "@aurea/ui";
import { useTecladoAberto } from "../hooks/useTecladoAberto";

/**
 * Barra fixa de salvar (core/0048, C20) — só no celular (some a partir de `sm`) e, nesta rodada, só na Personalização.
 * Com alteração, fica acima da barra de navegação com "Alterações não salvas" e um Salvar que faz EXATAMENTE o que o
 * Salvar do formulário faz (quem chama passa o mesmo `handleSubmit(onSubmit)`: abre o modal do diff, ou o toast
 * "Nenhuma alteração para salvar."). O botão do fim do formulário continua.
 *
 * - Some com o teclado aberto (no iOS uma barra `fixed` sobe junto com ele).
 * - `z-30`: abaixo da barra de navegação (`z-40`), das folhas e dos diálogos (`z-50`).
 * - Enquanto visível, publica a própria altura em `--altura-barra-salvar`, para o toast subir acima dela.
 */
export function BarraSalvar({
  visivel,
  desabilitado,
  onSalvar
}: {
  visivel: boolean;
  desabilitado?: boolean;
  onSalvar: () => void;
}) {
  const teclado = useTecladoAberto();
  const mostrar = visivel && !teclado;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    const el = ref.current;
    // Escondida, a barra não recebe foco nem toque (o React 18 não tipa `inert`; vai direto no elemento).
    el?.toggleAttribute("inert", !mostrar);
    // Só no celular: a partir de `sm` a barra é `display: none` e a altura medida é 0.
    if (!mostrar || !el || el.getBoundingClientRect().height === 0) {
      root.style.removeProperty("--altura-barra-salvar");
      return;
    }
    root.style.setProperty("--altura-barra-salvar", `${el.getBoundingClientRect().height + 8}px`);
    return () => {
      root.style.removeProperty("--altura-barra-salvar");
    };
  }, [mostrar]);

  return (
    <div
      ref={ref}
      aria-hidden={!mostrar || undefined}
      className={`fixed inset-x-3 z-30 flex items-center gap-3 rounded-2xl bg-gray-900 py-2 pl-4 pr-2 text-white shadow-xl transition-[transform,opacity] duration-lenta ease-saida sm:hidden ${
        mostrar ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-[150%] opacity-0"
      }`}
      style={{ bottom: "calc(var(--altura-barra-inferior, 0px) + 0.75rem)" }}
    >
      <span className="flex-1 text-sm font-medium">
        <span className="mr-1.5 text-amber-400" aria-hidden="true">
          ●
        </span>
        Alterações não salvas
      </span>
      <Button size="sm" onClick={onSalvar} disabled={desabilitado}>
        Salvar
      </Button>
    </div>
  );
}
