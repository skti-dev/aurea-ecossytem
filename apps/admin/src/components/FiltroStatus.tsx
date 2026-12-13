import { useRef } from "react";
import type { TenantStatus } from "@aurea/contracts";
import { estiloDoMarcador, useMarcadorDeslizante } from "../hooks/useMarcadorDeslizante.js";

const OPCOES: { valor: TenantStatus | ""; rotulo: string }[] = [
  { valor: "", rotulo: "Todos" },
  { valor: "ativo", rotulo: "Ativos" },
  { valor: "suspenso", rotulo: "Suspensos" }
];

/**
 * O filtro de status da lista (core/0049, C12): três opções fixas, agora visíveis de uma vez. Por baixo, `input
 * type="radio"` nativo num `fieldset` — o teclado (setas) e o leitor de tela vêm de graça. O fundo branco desliza até o
 * escolhido.
 *
 * Percorrer as opções com as setas troca o filtro a cada passo (uma leitura L1 por opção), como o `select` fazia no
 * Windows: é intenção de quem opera (invariantes-guard).
 */
export function FiltroStatus({
  valor,
  aoMudar
}: {
  valor: TenantStatus | "";
  aoMudar: (v: TenantStatus | "") => void;
}) {
  const grupo = useRef<HTMLFieldSetElement>(null);
  const marcador = useMarcadorDeslizante(grupo, "label:has(input:checked)", [valor]);

  return (
    <fieldset ref={grupo} className="relative inline-flex shrink-0 gap-0.5 rounded-forma-sm bg-gray-100 p-[3px]">
      <legend className="sr-only">Status</legend>
      <span
        aria-hidden="true"
        className="absolute left-0 top-0 rounded-[7px] bg-white shadow-sm ring-1 ring-gray-200 duration-base ease-saida"
        style={estiloDoMarcador(marcador)}
      />
      {OPCOES.map((o) => (
        <label
          key={o.valor || "todos"}
          className={`relative z-10 cursor-pointer rounded-[7px] px-3 py-1.5 text-sm font-medium transition-colors duration-rapida has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primaria-400 ${
            valor === o.valor ? "text-gray-900" : "text-gray-500 hover:text-gray-800"
          }`}
        >
          <input
            type="radio"
            name="status-estabelecimento"
            value={o.valor}
            checked={valor === o.valor}
            onChange={() => aoMudar(o.valor)}
            className="sr-only"
          />
          {o.rotulo}
        </label>
      ))}
    </fieldset>
  );
}
