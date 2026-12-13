import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button, Esqueleto } from "@aurea/ui";
import {
  MAX_DURACAO_MIN,
  MIN_DURACAO_MIN,
  type Servico,
  type ServicoInput,
  type Tipo
} from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "../../components/campos";
import {
  ConfirmarAlteracoesModal,
  type Mudanca
} from "../../components/ConfirmarAlteracoesModal";
import { useServicoMutations, useServicos } from "../../hooks/useServicos";
import { useTipos } from "../../hooks/useTipos";
import { TiposSecao } from "../../components/TiposSecao";
import { TiposDoServico } from "../../components/TiposDoServico";
import { useToast } from "../../contexts/ToastContext";
import { mensagemErro } from "../../lib/erros";
import { erroDoServico, MAX_VALOR_REAIS } from "../../lib/validarServico";

interface FormValues {
  nome: string;
  descricao?: string;
  valorReais: number;
  duracaoMin: number;
  bufferMin?: number;
}

const vazio: FormValues = {
  nome: "",
  descricao: "",
  valorReais: 0,
  duracaoMin: 30,
  bufferMin: undefined
};

function emReais(centavos: number) {
  return (centavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

const intervaloTxt = (min: number | null | undefined) =>
  min == null || Number.isNaN(min) ? "padrão" : `${min} min`;

/** Diferenças entre o serviço salvo e os valores do formulário (para o modal). */
function diffServico(base: Servico, v: FormValues): Mudanca[] {
  const out: Mudanca[] = [];
  if (v.nome !== base.nome)
    out.push({ rotulo: "Nome", de: base.nome, para: v.nome });
  const descNova = v.descricao?.trim() ?? "";
  const descAntiga = base.descricao ?? "";
  if (descNova !== descAntiga)
    out.push({
      rotulo: "Descrição",
      de: descAntiga || "—",
      para: descNova || "—"
    });
  const centNovo = Math.round(v.valorReais * 100);
  if (centNovo !== base.valorCentavos)
    out.push({
      rotulo: "Valor",
      de: emReais(base.valorCentavos),
      para: emReais(centNovo)
    });
  if (v.duracaoMin !== base.duracaoMin)
    out.push({
      rotulo: "Duração",
      de: `${base.duracaoMin} min`,
      para: `${v.duracaoMin} min`
    });
  const bufNovo = Number.isFinite(v.bufferMin) ? v.bufferMin! : null;
  if (bufNovo !== (base.bufferMin ?? null))
    out.push({
      rotulo: "Intervalo",
      de: intervaloTxt(base.bufferMin),
      para: intervaloTxt(bufNovo)
    });
  return out;
}

/**
 * `key` do bloco de tipos (0025): muda quando os vínculos do servidor ou a lista de tipos mudam, e
 * o bloco remonta sem seleção velha (um tipo excluído na seção Tipos daria `400` ao salvar).
 */
function chaveDosTipos(s: Servico, tipos: Tipo[]): string {
  const vinculos = (s.tipos ?? []).map((v) => `${v.tipoId}:${v.obrigatorio}`).join(",");
  return `${vinculos}|${tipos.map((t) => t.id).join(",")}`;
}

export function ServicosPage() {
  const { data: servicos, isLoading } = useServicos();
  const { criar, atualizar, alternarAtivo } = useServicoMutations();
  const { data: tipos } = useTipos();
  const toast = useToast();
  const [editando, setEditando] = useState<Servico | null>(null);
  const [pendente, setPendente] = useState<{
    input: ServicoInput;
    mudancas: Mudanca[];
  } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty }
  } = useForm<FormValues>({ defaultValues: vazio });

  function editar(s: Servico) {
    setEditando(s);
    reset({
      nome: s.nome,
      descricao: s.descricao ?? "",
      valorReais: s.valorCentavos / 100,
      duracaoMin: s.duracaoMin,
      bufferMin: s.bufferMin ?? undefined
    });
  }

  function cancelar() {
    setEditando(null);
    setPendente(null);
    reset(vazio);
  }

  function construirInput(v: FormValues): ServicoInput {
    return {
      nome: v.nome,
      descricao: v.descricao?.trim() ? v.descricao : undefined,
      valorCentavos: Math.round(v.valorReais * 100),
      duracaoMin: v.duracaoMin,
      bufferMin: Number.isFinite(v.bufferMin) ? v.bufferMin : undefined,
      ativo: editando ? editando.ativo : true
    };
  }

  async function gravar(input: ServicoInput) {
    try {
      if (editando) {
        await atualizar.mutateAsync({ id: editando.id, input });
        toast.sucesso("Serviço atualizado.");
      } else {
        await criar.mutateAsync(input);
        toast.sucesso("Serviço adicionado.");
      }
      cancelar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  function onSubmit(v: FormValues) {
    // 0021: os limites do contrato, com texto leigo (o servidor só diria "Dados inválidos.").
    const erro = erroDoServico(v);
    if (erro) {
      toast.erro(erro);
      return;
    }
    const input = construirInput(v);
    // Ao editar, confirma o diff antes de gravar; criar salva direto.
    if (editando) {
      const mudancas = diffServico(editando, v);
      if (!mudancas.length) {
        toast.info("Nenhuma alteração para salvar.");
        return;
      }
      setPendente({ input, mudancas });
    } else {
      gravar(input);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <TituloSecao>{editando ? "Editar serviço" : "Novo serviço"}</TituloSecao>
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
            <Campo label="Descrição">
              {/* `resize-none` (core/0042, #63): a alça arrastava o rodapé do cartão para fora da janela. */}
              <textarea className={`${inputClass} resize-none`} rows={3} {...register("descricao")} />
            </Campo>
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Valor (R$)" erro={errors.valorReais && "Inválido."}>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={MAX_VALOR_REAIS}
                  className={inputClass}
                  {...register("valorReais", { required: true, min: 0, valueAsNumber: true })}
                />
              </Campo>
              <Campo label="Duração (min)" erro={errors.duracaoMin && "Inválido."}>
                <input
                  type="number"
                  min={MIN_DURACAO_MIN}
                  max={MAX_DURACAO_MIN}
                  className={inputClass}
                  {...register("duracaoMin", {
                    required: true,
                    min: MIN_DURACAO_MIN,
                    valueAsNumber: true
                  })}
                />
              </Campo>
            </div>
            <details className="rounded-md border border-gray-200 px-3 py-2">
              <summary className="cursor-pointer select-none text-sm font-medium text-gray-600">
                Opções avançadas
              </summary>
              <div className="mt-3">
                {/* Sem `max` nativo de propósito (0021): dentro do <details> fechado, um controle
                    inválido bloquearia o envio sem mensagem visível. O teto é do `erroDoServico`. */}
                <Campo
                  label="Intervalo entre atendimentos (min)"
                  dica="Um tempinho de folga depois deste atendimento — por exemplo, pra arrumar as coisas antes do próximo cliente. Deixe em branco para usar o padrão do estabelecimento (aba Config)."
                >
                  <input
                    type="number"
                    min="0"
                    className={inputClass}
                    {...register("bufferMin", { valueAsNumber: true })}
                  />
                </Campo>
              </div>
            </details>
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
        <TituloSecao>Serviços</TituloSecao>
        {isLoading ? (
          <Esqueleto linhas={3} altura={64} />
        ) : !servicos?.length ? (
          <p className="text-sm text-gray-500">Nenhum serviço ainda.</p>
        ) : (
          <div className="space-y-2">
            {servicos.map((s) => (
              // 0025: o card vira coluna — a linha de sempre em cima e, embaixo, os tipos que o
              // serviço pergunta ao cliente.
              <Card key={s.id} className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-800">
                      {s.nome}
                      {!s.ativo && (
                        <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">
                          inativo
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-gray-500">
                      {emReais(s.valorCentavos)} · {s.duracaoMin} min
                      {s.bufferMin ? ` (+${s.bufferMin} min de intervalo)` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={() => editar(s)}>
                      Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        alternarAtivo.mutate(
                          { id: s.id, ativo: !s.ativo },
                          {
                            onSuccess: () =>
                              toast.sucesso(s.ativo ? "Serviço inativado." : "Serviço ativado."),
                            onError: (e) => toast.erro(mensagemErro(e))
                          }
                        )
                      }
                    >
                      {s.ativo ? "Inativar" : "Ativar"}
                    </Button>
                  </div>
                </div>
                <details className="rounded-md border border-gray-200 px-3 py-2">
                  <summary className="cursor-pointer select-none text-sm font-medium text-gray-600">
                    Tipos deste serviço ({(s.tipos ?? []).length})
                  </summary>
                  <div className="mt-2">
                    <TiposDoServico
                      key={chaveDosTipos(s, tipos ?? [])}
                      servico={s}
                      tipos={tipos ?? []}
                    />
                  </div>
                </details>
              </Card>
            ))}
          </div>
        )}
      </div>

      <TiposSecao />

      <ConfirmarAlteracoesModal
        aberto={!!pendente}
        titulo="Confirmar alterações do serviço"
        mudancas={pendente?.mudancas ?? []}
        salvando={atualizar.isPending}
        onConfirmar={() => pendente && gravar(pendente.input)}
        onCancelar={() => setPendente(null)}
      />
    </section>
  );
}
