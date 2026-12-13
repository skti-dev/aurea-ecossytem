import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button, Esqueleto } from "@aurea/ui";
import type { Profissional, Servico } from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "../../components/campos";
import {
  ConfirmarAlteracoesModal,
  type Mudanca
} from "../../components/ConfirmarAlteracoesModal";
import {
  useProfissionais,
  useProfissionalMutations
} from "../../hooks/useProfissionais";
import { useServicos } from "../../hooks/useServicos";
import { useToast } from "../../contexts/ToastContext";
import { mensagemErro } from "../../lib/erros";

interface FormValues {
  nome: string;
  ativo: boolean;
}

const vazio: FormValues = { nome: "", ativo: true };

/** Diferenças entre o profissional salvo e os valores do formulário. */
function diffProfissional(base: Profissional, v: FormValues): Mudanca[] {
  const out: Mudanca[] = [];
  if (v.nome !== base.nome)
    out.push({ rotulo: "Nome", de: base.nome, para: v.nome });
  if (v.ativo !== base.ativo)
    out.push({
      rotulo: "Status",
      de: base.ativo ? "Ativo" : "Inativo",
      para: v.ativo ? "Ativo" : "Inativo"
    });
  return out;
}

export function ProfissionaisPage() {
  const { data: profissionais, isLoading } = useProfissionais();
  const { data: servicos } = useServicos();
  const { criar, atualizar } = useProfissionalMutations();
  const toast = useToast();
  const [editando, setEditando] = useState<Profissional | null>(null);
  const [pendente, setPendente] = useState<{
    input: FormValues;
    mudancas: Mudanca[];
  } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty }
  } = useForm<FormValues>({ defaultValues: vazio });

  function editar(p: Profissional) {
    setEditando(p);
    reset({ nome: p.nome, ativo: p.ativo });
  }

  function cancelar() {
    setEditando(null);
    setPendente(null);
    reset(vazio);
  }

  async function gravar(input: FormValues) {
    try {
      if (editando) {
        await atualizar.mutateAsync({ id: editando.id, input });
        toast.sucesso("Profissional atualizado.");
      } else {
        await criar.mutateAsync(input);
        toast.sucesso("Profissional adicionado.");
      }
      cancelar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  function onSubmit(v: FormValues) {
    if (editando) {
      const mudancas = diffProfissional(editando, v);
      if (!mudancas.length) {
        toast.info("Nenhuma alteração para salvar.");
        return;
      }
      setPendente({ input: v, mudancas });
    } else {
      gravar(v);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <TituloSecao>
            {editando ? "Editar profissional" : "Novo profissional"}
          </TituloSecao>
          {editando && isDirty && (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              ● Alterações não salvas
            </span>
          )}
        </div>
        <Card className={editando && isDirty ? "ring-2 ring-amber-300" : ""}>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
            <Campo label="Nome" erro={errors.nome && "Informe o nome."}>
              <input className={inputClass} {...register("nome", { required: true })} />
            </Campo>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" {...register("ativo")} />
              Ativo
            </label>
            <div className="flex justify-end gap-2">
              {editando && (
                <Button type="button" variant="outline" onClick={cancelar}>
                  Cancelar
                </Button>
              )}
              <Button type="submit" disabled={criar.isPending || atualizar.isPending}>
                {editando ? "Salvar" : "Adicionar"}
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <div>
        <TituloSecao>Profissionais</TituloSecao>
        {isLoading ? (
          <Esqueleto linhas={3} altura={64} />
        ) : !profissionais?.length ? (
          <p className="text-sm text-gray-500">Nenhum profissional ainda.</p>
        ) : (
          <div className="space-y-2">
            {profissionais.map((p) => (
              <Card key={p.id} className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 font-medium text-gray-800">
                    {p.nome}
                    {!p.ativo && (
                      <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">
                        inativo
                      </span>
                    )}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => editar(p)}>
                    Editar
                  </Button>
                </div>
                <ServicosDoProfissional profissional={p} servicos={servicos ?? []} />
              </Card>
            ))}
          </div>
        )}
      </div>

      <ConfirmarAlteracoesModal
        aberto={!!pendente}
        titulo="Confirmar alterações do profissional"
        mudancas={pendente?.mudancas ?? []}
        salvando={atualizar.isPending}
        onConfirmar={() => pendente && gravar(pendente.input)}
        onCancelar={() => setPendente(null)}
      />
    </section>
  );
}

/** Vínculo N:N: marca quais serviços o profissional executa e salva de uma vez. */
function ServicosDoProfissional({
  profissional,
  servicos
}: {
  profissional: Profissional;
  servicos: Servico[];
}) {
  const { definirServicos } = useProfissionalMutations();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(profissional.servicoIds);

  function toggle(id: string) {
    setSel((atual) =>
      atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]
    );
  }

  const todosMarcados = sel.length === servicos.length && servicos.length > 0;

  function alternarTodos() {
    setSel(todosMarcados ? [] : servicos.map((s) => s.id));
  }

  const alterado =
    sel.length !== profissional.servicoIds.length ||
    sel.some((id) => !profissional.servicoIds.includes(id));

  if (!servicos.length) {
    return (
      <p className="text-xs text-gray-400">
        Cadastre serviços para vinculá-los a este profissional.
      </p>
    );
  }

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-400">
          Serviços que executa
        </p>
        <button
          type="button"
          onClick={alternarTodos}
          className="text-xs font-medium text-primaria-600 hover:underline"
        >
          {todosMarcados ? "Desmarcar todos" : "Marcar todos"}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {servicos.map((s) => (
          <label
            key={s.id}
            className="flex items-center gap-1.5 rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-700"
          >
            <input
              type="checkbox"
              checked={sel.includes(s.id)}
              onChange={() => toggle(s.id)}
            />
            {s.nome}
          </label>
        ))}
      </div>
      {alterado && (
        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={definirServicos.isPending}
            onClick={() =>
              definirServicos.mutate(
                { id: profissional.id, servicoIds: sel },
                {
                  onSuccess: () => toast.sucesso("Serviços do profissional salvos."),
                  onError: (e) => toast.erro(mensagemErro(e))
                }
              )
            }
          >
            Salvar serviços
          </Button>
        </div>
      )}
    </div>
  );
}
