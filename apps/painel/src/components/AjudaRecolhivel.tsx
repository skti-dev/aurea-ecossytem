import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface Props {
  /** A pergunta que abre a ajuda — "Não recebeu o e-mail?". */
  titulo: string;
  children: ReactNode;
}

/**
 * Orientação recolhida atrás de uma pergunta (core/0052).
 *
 * As telas do cadastro acumularam avisos (core/0006, 0027, 0042), todos com motivo, e viraram uma pilha de caixas cinzas.
 * O que só serve a quem está com problema fica aqui: fechado por padrão, aberto com um toque.
 *
 * É um `<details>` nativo de propósito: abre pelo teclado (Enter/Espaço no `<summary>`), o leitor de tela anuncia
 * "recolhido/expandido" sozinho, e o texto continua no DOM — a busca do navegador (Ctrl+F) acha e abre. Nada de estado
 * em React para isso.
 *
 * ⚠️ Não serve para aviso de segurança que precisa ser visto sem a pessoa procurar (o "nunca enviamos senha por e-mail"
 * da confirmação fica fora daqui).
 */
export function AjudaRecolhivel({ titulo, children }: Props) {
  return (
    <details className="group rounded-md text-left text-sm">
      <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1 rounded-md px-2 py-1 font-medium text-gray-600 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurea-400 [&::-webkit-details-marker]:hidden">
        {titulo}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className="transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="mt-2 space-y-2 rounded-md bg-gray-50 px-3 py-3 text-xs leading-relaxed text-gray-600">
        {children}
      </div>
    </details>
  );
}
