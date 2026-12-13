import { useState, type FormEvent } from "react";
import { Button, useConfirm } from "@aurea/ui";
import {
  MAX_ACRESCIMO_MIN,
  MAX_OPCOES_POR_TIPO,
  MAX_TIPOS,
  ModoObservacao,
  type Tipo
} from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "./campos";
import { ConfirmarAlteracoesModal, type Mudanca } from "./ConfirmarAlteracoesModal";
import { useTipoMutations, useTipos } from "../hooks/useTipos";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";
import {
  OPCAO_VAZIA,
  ROTULO_OBSERVACAO,
  TIPO_VAZIO,
  descreverAcrescimo,
  diffTipo,
  erroDoTipo,
  formDoTipo,
  paraTipoInput,
  type OpcaoForm,
  type TipoForm
} from "../lib/validarTipo";

/**
 * Tipos que complementam o serviço (0025): uma pergunta que o cliente responde ao agendar ("Cor":
 * Loiro, Castanho…), cadastrada uma vez e vinculada a vários serviços no card de cada serviço.
 */
export function TiposSecao() {
  const { data: tipos, isLoading } = useTipos();
  const { criar, atualizar, excluir } = useTipoMutations();
  const toast = useToast();
  const confirmar = useConfirm();
  /** `null` = formulário fechado; `"novo"` = criando; um `Tipo` = editando. */
  const [editando, setEditando] = useState<Tipo | "novo" | null>(null);
  const [form, setForm] = useState<TipoForm>(TIPO_VAZIO);
  const [pendente, setPendente] = useState<Mudanca[] | null>(null);

  const noTeto = (tipos?.length ?? 0) >= MAX_TIPOS;

  function abrirNovo() {
    setEditando("novo");
    setForm(TIPO_VAZIO);
  }

  function abrirEdicao(t: Tipo) {
    setEditando(t);
    setForm(formDoTipo(t));
  }

  function fechar() {
    setEditando(null);
    setPendente(null);
    setForm(TIPO_VAZIO);
  }

  function mudarOpcao(i: number, parcial: Partial<OpcaoForm>) {
    setForm((f) => ({
      ...f,
      opcoes: f.opcoes.map((o, j) => (j === i ? { ...o, ...parcial } : o))
    }));
  }

  async function gravar() {
    const input = paraTipoInput(form);
    try {
      if (editando && editando !== "novo") {
        await atualizar.mutateAsync({ id: editando.id, input });
        toast.sucesso("Tipo atualizado.");
      } else {
        await criar.mutateAsync(input);
        toast.sucesso("Tipo adicionado.");
      }
      fechar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  function salvar(e: FormEvent) {
    e.preventDefault();
    const erro = erroDoTipo(form);
    if (erro) {
      toast.erro(erro);
      return;
    }
    // Criar grava direto; editar confirma o diff antes (como os serviços).
    if (editando && editando !== "novo") {
      const mudancas = diffTipo(editando, form);
      if (!mudancas.length) {
        toast.info("Nenhuma alteração para salvar.");
        return;
      }
      setPendente(mudancas);
    } else {
      void gravar();
    }
  }

  async function remover(t: Tipo) {
    const ok = await confirmar({
      titulo: `Excluir o tipo "${t.nome}"?`,
      mensagem: "Os serviços que usam este tipo deixam de perguntar. Reservas já feitas não mudam.",
      textoConfirmar: "Excluir",
      perigo: true
    });
    if (!ok) return;
    try {
      await excluir.mutateAsync(t.id);
      toast.sucesso("Tipo excluído.");
      if (editando !== "novo" && editando?.id === t.id) fechar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  const salvando = criar.isPending || atualizar.isPending;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <TituloSecao>Tipos</TituloSecao>
        {!editando && (
          <Button size="sm" variant="outline" onClick={abrirNovo} disabled={noTeto}>
            + Novo tipo
          </Button>
        )}
      </div>
      <p className="text-sm text-gray-500">
        Perguntas que o cliente responde ao agendar, como a <strong>cor</strong> numa pintura. Cada
        opção pode somar valor e tempo ao serviço. Depois de criar, escolha em cada serviço quais
        tipos ele pergunta.
      </p>
      {noTeto && !editando && (
        <p className="text-xs text-amber-700">Você chegou ao limite de {MAX_TIPOS} tipos.</p>
      )}

      {editando && (
        <Card>
          <form onSubmit={salvar} className="space-y-3">
            <p className="font-medium text-gray-800">
              {editando === "novo" ? "Novo tipo" : "Editar tipo"}
            </p>
            <Campo label="Nome do tipo" dica='O que o cliente vai escolher, por exemplo "Cor" ou "Tamanho".'>
              <input
                className={inputClass}
                value={form.nome}
                maxLength={60}
                placeholder="Cor"
                onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
              />
            </Campo>

            <fieldset className="space-y-1">
              <legend className="text-sm font-medium text-gray-700">O cliente escolhe</legend>
              <div className="flex flex-wrap gap-4 text-sm text-gray-700">
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="forma-tipo"
                    checked={!form.multipla}
                    onChange={() => setForm((f) => ({ ...f, multipla: false }))}
                  />
                  Uma opção
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="forma-tipo"
                    checked={form.multipla}
                    onChange={() => setForm((f) => ({ ...f, multipla: true }))}
                  />
                  Várias opções
                </label>
              </div>
            </fieldset>

            <div className="space-y-2">
              <p className="text-sm font-medium text-gray-700">Opções</p>
              {form.opcoes.map((o, i) => (
                <div
                  key={o.id ?? `nova-${i}`}
                  className="space-y-2 rounded-md border border-gray-200 p-2"
                >
                  <input
                    className={inputClass}
                    value={o.nome}
                    maxLength={60}
                    placeholder={i === 0 ? "Loiro" : "Nome da opção"}
                    aria-label={`Nome da ${i + 1}ª opção`}
                    onChange={(e) => mudarOpcao(i, { nome: e.target.value })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-xs text-gray-600">
                      <span>+ Valor (R$)</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        className={inputClass}
                        value={Number.isNaN(o.acrescimoReais) ? "" : o.acrescimoReais}
                        onChange={(e) => mudarOpcao(i, { acrescimoReais: e.target.valueAsNumber })}
                      />
                    </label>
                    <label className="space-y-1 text-xs text-gray-600">
                      <span>+ Tempo (min)</span>
                      <input
                        type="number"
                        min="0"
                        max={MAX_ACRESCIMO_MIN}
                        className={inputClass}
                        value={Number.isNaN(o.acrescimoMin) ? "" : o.acrescimoMin}
                        onChange={(e) => mudarOpcao(i, { acrescimoMin: e.target.valueAsNumber })}
                      />
                    </label>
                  </div>
                  {/* 0025 (C12): três modos fixos — fica `<select>` nativo (critério da 0012). */}
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <span className="shrink-0">Observação do cliente</span>
                    <select
                      className={inputClass}
                      value={o.observacao}
                      onChange={(e) =>
                        mudarOpcao(i, { observacao: ModoObservacao.parse(e.target.value) })
                      }
                    >
                      {ModoObservacao.options.map((m) => (
                        <option key={m} value={m}>
                          {ROTULO_OBSERVACAO[m]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {form.opcoes.length > 1 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        className="text-xs font-medium text-red-600 hover:underline"
                        onClick={() =>
                          setForm((f) => ({ ...f, opcoes: f.opcoes.filter((_, j) => j !== i) }))
                        }
                      >
                        Remover
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {form.opcoes.length < MAX_OPCOES_POR_TIPO && (
                <button
                  type="button"
                  className="text-sm font-medium text-primaria-600 hover:underline"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      opcoes: [...f.opcoes, { ...OPCAO_VAZIA }]
                    }))
                  }
                >
                  + Adicionar opção
                </button>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={fechar}>
                Cancelar
              </Button>
              <Button type="submit" disabled={salvando}>
                {editando === "novo" ? "Adicionar" : "Salvar"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {isLoading ? (
        <p className="text-sm text-gray-500">Carregando…</p>
      ) : !tipos?.length ? (
        !editando && <p className="text-sm text-gray-500">Nenhum tipo ainda.</p>
      ) : (
        <div className="space-y-2">
          {tipos.map((t) => (
            <Card key={t.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-gray-800">
                  {t.nome}
                  <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">
                    {t.multipla ? "várias opções" : "uma opção"}
                  </span>
                </p>
                <ul className="mt-1 space-y-0.5 text-sm text-gray-500">
                  {t.opcoes.map((o) => {
                    const acrescimo = descreverAcrescimo(o);
                    return (
                      <li key={o.id}>
                        {o.nome}
                        {acrescimo && <span className="text-gray-400"> · {acrescimo}</span>}
                        {o.observacao !== "desligada" && (
                          <span className="text-gray-400">
                            {" "}
                            · {ROTULO_OBSERVACAO[o.observacao].toLocaleLowerCase("pt-BR")}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={() => abrirEdicao(t)}>
                  Editar
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={excluir.isPending}
                  onClick={() => void remover(t)}
                >
                  Excluir
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <ConfirmarAlteracoesModal
        aberto={!!pendente}
        titulo="Confirmar alterações do tipo"
        mudancas={pendente ?? []}
        salvando={atualizar.isPending}
        onConfirmar={() => void gravar()}
        onCancelar={() => setPendente(null)}
      />
    </div>
  );
}
