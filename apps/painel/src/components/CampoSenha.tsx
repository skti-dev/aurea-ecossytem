import type { UseFormRegisterReturn } from "react-hook-form";
import { Eye, EyeOff } from "lucide-react";

/** Mesma base do input das telas de cadastro, com espaço à direita para o botão do olho. */
const inputClass =
  "w-full rounded-md border border-gray-300 py-2 pl-3 pr-10 text-sm focus:border-aurea-500 focus:outline-none focus:ring-1 focus:ring-aurea-400";

interface Props {
  id: string;
  /** O retorno do `register(...)` do react-hook-form (traz `ref`, `name`, `onChange`, `onBlur`). */
  registro: UseFormRegisterReturn;
  visivel: boolean;
  onAlternar: () => void;
  autoComplete?: "new-password" | "current-password";
  autoFocus?: boolean;
  /** Erro do campo: marca `aria-invalid`. */
  invalido?: boolean;
  /** Ids da dica e do erro, para o leitor de tela ler junto do campo. */
  descritoPor?: string;
}

/**
 * Campo de senha com o botão de mostrar/ocultar DENTRO do campo (core/0052). É o MESMO das telas de login e de
 * cadastro: só ícone de olho, sem texto (nem tooltip) — o nome acessível vem do `aria-label`.
 *
 * Antes, "Mostrar senha" era um texto pequeno embaixo do campo, à direita, disputando a linha com a dica de tamanho. O
 * botão é um `<button type="button">` de verdade: entra na ordem do Tab, tem `aria-label` que diz o que ele vai fazer e
 * `aria-pressed` com o estado. O `type="button"` importa: sem ele, Enter no campo "clicaria" o olho em vez de enviar.
 */
export function CampoSenha({
  id,
  registro,
  visivel,
  onAlternar,
  autoComplete,
  autoFocus,
  invalido,
  descritoPor
}: Props) {
  const rotulo = visivel ? "Ocultar senha" : "Mostrar senha";
  return (
    <div className="relative">
      <input
        id={id}
        className={inputClass}
        type={visivel ? "text" : "password"}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        aria-invalid={invalido || undefined}
        aria-describedby={descritoPor}
        {...registro}
      />
      <button
        type="button"
        onClick={onAlternar}
        aria-label={rotulo}
        aria-pressed={visivel}
        aria-controls={id}
        className="absolute inset-y-0 right-0 flex items-center rounded-r-md px-3 text-gray-400 hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-aurea-400"
      >
        {visivel ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}
