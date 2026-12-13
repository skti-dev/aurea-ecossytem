import {
  Children,
  Fragment,
  cloneElement,
  isValidElement,
  useId,
  type ReactElement,
  type ReactNode
} from "react";
import { Combobox } from "@aurea/ui";
import { InfoTooltip } from "./InfoTooltip";

/** Classe padrão de inputs/selects/textarea do painel. */
export const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primaria-500 focus:outline-none focus:ring-1 focus:ring-primaria-400";

/**
 * Componentes que aceitam `id` e o pousam no elemento rotulável (lista FECHADA — core/0042, #68). O `Combobox` põe o
 * `id` no gatilho (`<button>`, que é rotulável) desde a core/0012. Um componente que não esteja aqui não recebe `id`: o
 * `Campo` cai no modo grupo, que é correto (mas menos útil). Para entrar, o componente tem de repassar `id`,
 * `aria-invalid` e `aria-describedby` ao elemento que o `<label>` vai apontar.
 */
const CONTROLES_COM_ID: ReadonlySet<unknown> = new Set([Combobox]);

type Props = Record<string, unknown> & { children?: ReactNode };

function ehControle(el: ReactElement): boolean {
  const props = el.props as Props;
  if (el.type === "input") return props.type !== "hidden";
  return el.type === "select" || el.type === "textarea" || CONTROLES_COM_ID.has(el.type);
}

/** Desce só por elementos de layout (`div`, `span`…) e fragmentos — nunca para dentro de um componente. */
function ehRecipiente(el: ReactElement): boolean {
  return (typeof el.type === "string" && !ehControle(el)) || el.type === Fragment;
}

function controles(no: ReactNode): ReactElement[] {
  const achados: ReactElement[] = [];
  Children.forEach(no, (filho) => {
    if (!isValidElement(filho)) return;
    if (ehControle(filho)) achados.push(filho);
    else if (ehRecipiente(filho)) achados.push(...controles((filho.props as Props).children));
  });
  return achados;
}

function trocarControle(no: ReactNode, trocar: (el: ReactElement) => ReactElement): ReactNode {
  return Children.map(no, (filho) => {
    if (!isValidElement(filho)) return filho;
    if (ehControle(filho)) return trocar(filho);
    if (ehRecipiente(filho)) {
      return cloneElement(filho, undefined, trocarControle((filho.props as Props).children, trocar));
    }
    return filho;
  });
}

/** Junta ids de `aria-describedby`, sem repetir e sem sobra de espaço. */
function juntarIds(...ids: unknown[]): string | undefined {
  const lista = ids.flatMap((v) => (typeof v === "string" ? v.split(/\s+/) : [])).filter(Boolean);
  return lista.length ? [...new Set(lista)].join(" ") : undefined;
}

/**
 * O rótulo ligado ao controle (core/0042, #68). Função pura, exportada para teste.
 *
 * Procura os controles na árvore (inclusive dentro de `div`/`span` de layout, como o input com o sufixo "horas" e o
 * texto de ajuda da Configuração). Com **exatamente um**, devolve a árvore com ele marcado: `id` (o dele, se já tiver),
 * `aria-invalid` e `aria-describedby` apontando o erro. Com zero ou vários, devolve `null` — e o `Campo` vira grupo.
 */
export function marcarControle(
  children: ReactNode,
  { idPadrao, idErro }: { idPadrao: string; idErro?: string }
): { conteudo: ReactNode; idControle: string } | null {
  const achados = controles(children);
  if (achados.length !== 1) return null;
  const idProprio = (achados[0]!.props as Props).id;
  const idControle = typeof idProprio === "string" && idProprio ? idProprio : idPadrao;
  const conteudo = trocarControle(children, (el) => {
    const props = el.props as Props;
    return cloneElement(el, {
      id: idControle,
      "aria-invalid": idErro ? true : props["aria-invalid"],
      "aria-describedby": juntarIds(props["aria-describedby"], idErro)
    } as Props);
  });
  return { conteudo, idControle };
}

/**
 * Rótulo + campo + erro opcional. `dica` adiciona um tooltip "?" ao lado do rótulo.
 *
 * Acessível por construção (core/0042, #68): com um controle só, o `<label htmlFor>` aponta para ele (clicar no rótulo
 * foca o campo, e o leitor de tela anuncia o rótulo); o erro vira `aria-describedby` + `aria-invalid`. Com um grupo
 * (botões, checkboxes), o conteúdo vira `role="group"` rotulado pelo texto. `id` opcional fixa o id do controle.
 */
export function Campo({
  label,
  children,
  erro,
  dica,
  id
}: {
  label: string;
  children: ReactNode;
  erro?: string;
  dica?: string;
  id?: string;
}) {
  const gerado = useId();
  const base = id ?? `campo-${gerado}`;
  const idErro = erro ? `${base}-erro` : undefined;
  const marcado = marcarControle(children, { idPadrao: base, idErro });
  const idRotulo = `${marcado?.idControle ?? base}-rotulo`;
  const classeRotulo = "text-sm font-medium text-gray-700";

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        {marcado ? (
          <label id={idRotulo} htmlFor={marcado.idControle} className={classeRotulo}>
            {label}
          </label>
        ) : (
          <span id={idRotulo} className={classeRotulo}>
            {label}
          </span>
        )}
        {dica && <InfoTooltip texto={dica} />}
      </div>
      {marcado ? (
        marcado.conteudo
      ) : (
        <div role="group" aria-labelledby={idRotulo} aria-describedby={idErro}>
          {children}
        </div>
      )}
      {erro && (
        <p id={idErro} className="text-xs text-red-600">
          {erro}
        </p>
      )}
    </div>
  );
}

/** Cartão branco padrão. */
export function Card({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-xl border bg-white p-4 shadow-sm ${className ?? ""}`}>
      {children}
    </div>
  );
}

/** Título de seção da página. */
export function TituloSecao({ children }: { children: ReactNode }) {
  return <h2 className="mb-3 text-lg font-semibold text-gray-800">{children}</h2>;
}
