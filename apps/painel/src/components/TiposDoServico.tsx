import { useState } from "react";
import { Button } from "@aurea/ui";
import { MAX_TIPOS_POR_SERVICO, type Servico, type Tipo, type VinculoTipo } from "@aurea/contracts";
import { useTipoMutations } from "../hooks/useTipos";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";

/**
 * Quais tipos o serviço pergunta ao cliente, e quais são obrigatórios (0025). No molde de
 * `ServicosDoProfissional`: marca e salva de uma vez.
 *
 * ⚠️ Quem renderiza passa `key` com os vínculos do servidor: quando eles mudam (salvar aqui, ou
 * excluir um tipo na seção Tipos), o componente remonta e a seleção local não fica com um tipo
 * que já não existe — salvar com ele daria `400`. A seleção também é filtrada pelos tipos atuais.
 */
export function TiposDoServico({ servico, tipos }: { servico: Servico; tipos: Tipo[] }) {
  const { definirDoServico } = useTipoMutations();
  const toast = useToast();
  const existentes = new Set(tipos.map((t) => t.id));
  const doServidor = (servico.tipos ?? []).filter((v) => existentes.has(v.tipoId));
  const [sel, setSel] = useState<VinculoTipo[]>(doServidor);

  const marcado = (id: string) => sel.find((v) => v.tipoId === id);
  const cheio = sel.length >= MAX_TIPOS_POR_SERVICO;

  function alternar(id: string) {
    setSel((atual) =>
      atual.some((v) => v.tipoId === id)
        ? atual.filter((v) => v.tipoId !== id)
        : atual.length >= MAX_TIPOS_POR_SERVICO
          ? atual
          : [...atual, { tipoId: id, obrigatorio: false }]
    );
  }

  function alternarObrigatorio(id: string) {
    setSel((atual) =>
      atual.map((v) => (v.tipoId === id ? { ...v, obrigatorio: !v.obrigatorio } : v))
    );
  }

  const alterado =
    sel.length !== doServidor.length ||
    sel.some((v, i) => {
      const antes = doServidor.find((d) => d.tipoId === v.tipoId);
      return !antes || antes.obrigatorio !== v.obrigatorio || doServidor[i]?.tipoId !== v.tipoId;
    });

  if (!tipos.length) {
    return (
      <p className="text-xs text-gray-400">
        Cadastre tipos na seção Tipos, abaixo, para o cliente escolher opções neste serviço.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-1.5">
        {tipos.map((t) => {
          const v = marcado(t.id);
          return (
            <div key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <label className="flex items-center gap-1.5 text-gray-700">
                <input
                  type="checkbox"
                  checked={!!v}
                  disabled={!v && cheio}
                  onChange={() => alternar(t.id)}
                />
                {t.nome}
              </label>
              {v && (
                <label className="flex items-center gap-1.5 text-xs text-gray-500">
                  <input
                    type="checkbox"
                    checked={v.obrigatorio}
                    onChange={() => alternarObrigatorio(t.id)}
                  />
                  obrigatório
                </label>
              )}
            </div>
          );
        })}
      </div>
      {cheio && (
        <p className="text-xs text-amber-700">
          Um serviço pergunta no máximo {MAX_TIPOS_POR_SERVICO} tipos.
        </p>
      )}
      {alterado && (
        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={definirDoServico.isPending}
            onClick={() =>
              definirDoServico.mutate(
                { id: servico.id, tipos: sel },
                {
                  onSuccess: () => toast.sucesso("Tipos do serviço salvos."),
                  onError: (e) => toast.erro(mensagemErro(e))
                }
              )
            }
          >
            Salvar tipos
          </Button>
        </div>
      )}
    </div>
  );
}
