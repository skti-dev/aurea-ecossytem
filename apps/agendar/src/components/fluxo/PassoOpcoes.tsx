import { Button } from "@aurea/ui";
import { MAX_OBSERVACAO, type TipoPublico } from "@aurea/contracts";
import { reais } from "../../lib/format";
import { faltaObrigatorio, problemaDeObservacao, type TextosObservacao } from "../../lib/escolhas";
import { Secao } from "./base";
import { CAMPO } from "./estilo";

/**
 * Passo das opções (0025): cada tipo do serviço, com as opções como botões de alternar. Continuar
 * só com os obrigatórios escolhidos — o servidor confere de novo (`OPCAO_OBRIGATORIA`).
 */
export function PassoOpcoes({
  tipos,
  selecionadas,
  textos,
  onTexto,
  onAlternar,
  onVoltar,
  onContinuar,
  total
}: {
  tipos: TipoPublico[];
  selecionadas: string[];
  textos: TextosObservacao;
  onTexto: (opcaoId: string, texto: string) => void;
  onAlternar: (tipo: TipoPublico, opcaoId: string) => void;
  onVoltar: () => void;
  onContinuar: () => void;
  total: { valorCentavos: number; duracaoMin: number };
}) {
  const falta = faltaObrigatorio(tipos, selecionadas);
  // 0025 (C13): a observação obrigatória, ou um texto que o servidor recusaria (A-5).
  const problema = falta ? null : problemaDeObservacao(tipos, selecionadas, textos);
  return (
    <Secao titulo="Escolha as opções" onVoltar={onVoltar}>
      {tipos.map((t) => (
        <fieldset key={t.id} className="flex flex-col gap-2">
          <legend className="mb-1 text-sm">
            <span className="font-medium text-gray-900">{t.nome}</span>{" "}
            <span className="text-gray-500">
              · {t.multipla ? "Escolha quantas quiser" : "Escolha uma"}
              {!t.obrigatorio && " (opcional)"}
            </span>
          </legend>
          {t.opcoes.map((o) => {
            const marcada = selecionadas.includes(o.id);
            const acrescimo = [
              o.acrescimoCentavos > 0 ? `+ ${reais(o.acrescimoCentavos)}` : null,
              o.acrescimoMin > 0 ? `+ ${o.acrescimoMin} min` : null
            ]
              .filter(Boolean)
              .join(" · ");
            const modo = o.observacao ?? "desligada";
            return (
              <div key={o.id} className="flex flex-col gap-1">
                <button
                  type="button"
                  aria-pressed={marcada}
                  onClick={() => onAlternar(t, o.id)}
                  className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-forma-lg border bg-white p-3.5 text-left transition duration-rapida ease-saida motion-safe:active:scale-[0.97] ${
                    marcada
                      ? "border-primaria-500 bg-primaria-50 ring-1 ring-primaria-500"
                      : "border-gray-200 hover:border-primaria-400"
                  }`}
                >
                  <span className="font-medium">{o.nome}</span>
                  {acrescimo && <span className="shrink-0 text-sm text-gray-600">{acrescimo}</span>}
                </button>
                {marcada && modo !== "desligada" && (
                  // Uma linha só: o contrato recusa quebra de linha (texto de anônimo).
                  <label className="flex flex-col gap-1 pl-1 text-sm text-gray-700">
                    <span>
                      Observação{modo === "opcional" && <span className="text-gray-500"> (opcional)</span>}
                    </span>
                    <input
                      type="text"
                      maxLength={MAX_OBSERVACAO}
                      value={textos[o.id] ?? ""}
                      onChange={(e) => onTexto(o.id, e.target.value)}
                      className={CAMPO}
                      placeholder={`Conte mais sobre ${o.nome}`}
                    />
                  </label>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      <div className="flex items-center justify-between border-t border-gray-100 pt-3 text-sm">
        <span className="text-gray-500">Com as opções ({total.duracaoMin} min)</span>
        <span className="font-semibold text-primaria-600">{reais(total.valorCentavos)}</span>
      </div>
      {falta && <p className="text-xs text-gray-500">Escolha {falta.nome} para continuar.</p>}
      {problema && <p className="text-xs text-gray-500">{problema}</p>}
      <Button size="lg" onClick={onContinuar} disabled={!!falta || !!problema}>
        Continuar
      </Button>
    </Secao>
  );
}

