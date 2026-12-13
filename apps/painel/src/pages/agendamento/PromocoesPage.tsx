import { useMemo, useState } from "react";
import { Button, cn, Esqueleto, useConfirm } from "@aurea/ui";
import { LIMITE_PROMOCOES, type Promocao, type PromocaoInputEntrada, type SituacaoPromocao } from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "../../components/campos";
import { ConfirmarAlteracoesModal, type Mudanca } from "../../components/ConfirmarAlteracoesModal";
import { RecursoTravado } from "../../components/RecursoTravado";
import { usePromocaoMutations, usePromocoes } from "../../hooks/usePromocoes";
import { useServicos } from "../../hooks/useServicos";
import { useRecurso } from "../../hooks/useRecurso";
import { useToast } from "../../contexts/ToastContext";
import { mensagemErro } from "../../lib/erros";
import { erroDaPromocao } from "../../lib/validarPromocao";
import {
  DIAS_NA_TELA,
  DIAS_UTEIS,
  ROTULO_SITUACAO,
  TODOS_OS_DIAS,
  descreverPromocao,
  diffPromocao,
  formDaPromocao,
  formVazio,
  inputDoForm,
  type FormPromocao
} from "../../lib/promocoes";

/** Hoje no relógio do aparelho — só o valor inicial das datas do formulário; a situação vem da api. */
function hojeLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const COR_SITUACAO: Record<SituacaoPromocao, string> = {
  valendo: "bg-green-100 text-green-700",
  agendada: "bg-blue-100 text-blue-700",
  encerrada: "bg-gray-100 text-gray-500",
  pausada: "bg-amber-100 text-amber-700",
  fora_do_plano: "bg-gray-100 text-gray-600"
};

function Chip({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={cn(
        "rounded-full border px-3 py-1 text-sm transition-colors",
        ativo ? "border-primaria-500 bg-primaria-50 text-primaria-600" : "border-gray-300 text-gray-600 hover:border-primaria-400"
      )}
    >
      {children}
    </button>
  );
}

/**
 * Promoções (agendamento/0044, #212) — o primeiro recurso Premium.
 *
 * Com o Premium: formulário (criar/editar com diff + confirmação) e a lista com pausar/retomar/excluir. Sem o Premium
 * (teste, Básico, depois de descer de plano): o `RecursoTravado` e a lista SÓ LEITURA — as promoções ficam guardadas e
 * pausadas (D5). Espera o `carregando` antes de decidir, para não piscar o travado (A12). Quem barra é a api (`402`).
 */
export function PromocoesPage() {
  const { liberado, carregando } = useRecurso("promocoes");
  const { data: promocoes, isLoading } = usePromocoes();
  const { data: servicos } = useServicos();
  const { criar, atualizar, alternar, excluir } = usePromocaoMutations();
  const toast = useToast();
  const confirmar = useConfirm();

  const [editando, setEditando] = useState<Promocao | null>(null);
  const [form, setForm] = useState<FormPromocao>(() => formVazio(hojeLocal()));
  const [sujo, setSujo] = useState(false);
  const [pendente, setPendente] = useState<{ input: PromocaoInputEntrada; mudancas: Mudanca[] } | null>(null);

  const nomes = useMemo(() => new Map((servicos ?? []).map((s) => [s.id, s.nome])), [servicos]);
  const servicosAtivos = (servicos ?? []).filter((s) => s.ativo);
  const noLimite = !editando && (promocoes?.length ?? 0) >= LIMITE_PROMOCOES;

  const mudar = (parcial: Partial<FormPromocao>) => {
    setForm((f) => ({ ...f, ...parcial }));
    setSujo(true);
  };

  function editar(p: Promocao) {
    setEditando(p);
    setForm(formDaPromocao(p));
    setSujo(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelar() {
    setEditando(null);
    setPendente(null);
    setForm(formVazio(hojeLocal()));
    setSujo(false);
  }

  async function gravar(input: PromocaoInputEntrada) {
    try {
      if (editando) {
        await atualizar.mutateAsync({ id: editando.id, input });
        toast.sucesso("Promoção atualizada.");
      } else {
        await criar.mutateAsync(input);
        toast.sucesso("Promoção criada.");
      }
      cancelar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    const input = inputDoForm(form);
    const erro = erroDaPromocao(input);
    if (erro) {
      toast.erro(erro);
      return;
    }
    if (editando) {
      const mudancas = diffPromocao(editando, form, nomes);
      if (!mudancas.length) {
        toast.info("Nenhuma alteração para salvar.");
        return;
      }
      setPendente({ input, mudancas });
    } else {
      void gravar(input);
    }
  }

  async function remover(p: Promocao) {
    const ok = await confirmar({
      titulo: `Excluir a promoção "${p.nome}"?`,
      mensagem: "Ela deixa de valer na hora. Reservas já feitas continuam com o preço que tinham.",
      textoConfirmar: "Excluir",
      perigo: true
    });
    if (!ok) return;
    try {
      await excluir.mutateAsync(p.id);
      toast.sucesso("Promoção excluída.");
      if (editando?.id === p.id) cancelar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  function pausarOuRetomar(p: Promocao) {
    alternar.mutate(
      { id: p.id, ativa: !p.ativa },
      {
        onSuccess: () => toast.sucesso(p.ativa ? "Promoção pausada." : "Promoção retomada."),
        onError: (e) => toast.erro(mensagemErro(e))
      }
    );
  }

  const alternarDia = (dia: (typeof TODOS_OS_DIAS)[number]) =>
    mudar({
      diasSemana: form.diasSemana.includes(dia) ? form.diasSemana.filter((d) => d !== dia) : [...form.diasSemana, dia]
    });
  const alternarServico = (id: string) =>
    mudar({
      servicoIds: form.servicoIds.includes(id) ? form.servicoIds.filter((s) => s !== id) : [...form.servicoIds, id]
    });

  if (carregando) {
    return <Esqueleto linhas={3} altura={88} />;
  }

  return (
    <section className="space-y-6">
      {/* 0044: o Stripe devolve para esta tela, e não para a Assinatura. */}
      {!liberado && <RecursoTravado recurso="promocoes" retorno="promocoes" />}

      {liberado && (
        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <TituloSecao>{editando ? "Editar promoção" : "Nova promoção"}</TituloSecao>
            {editando && sujo && (
              <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                ● Alterações não salvas
              </span>
            )}
          </div>
          <Card className={editando && sujo ? "ring-2 ring-amber-300" : ""}>
            {noLimite ? (
              <p className="text-sm text-gray-600">
                Você chegou ao limite de {LIMITE_PROMOCOES} promoções. Exclua uma para criar outra.
              </p>
            ) : (
              <form onSubmit={enviar} className="space-y-4">
                <Campo label="Nome" dica="Só você vê o nome. O cliente vê o preço com desconto nos horários.">
                  <input
                    className={inputClass}
                    maxLength={60}
                    value={form.nome}
                    onChange={(e) => mudar({ nome: e.target.value })}
                    placeholder="Ex.: Tarde de terça"
                  />
                </Campo>

                <Campo label="Desconto">
                  <div className="flex gap-2">
                    <div className="flex shrink-0 overflow-hidden rounded-md border border-gray-300">
                      {(["percentual", "valor"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => mudar({ tipo: t })}
                          aria-pressed={form.tipo === t}
                          className={cn(
                            "px-3 py-2 text-sm",
                            form.tipo === t ? "bg-primaria-500 text-white" : "bg-white text-gray-600"
                          )}
                        >
                          {t === "percentual" ? "%" : "R$"}
                        </button>
                      ))}
                    </div>
                    {form.tipo === "percentual" ? (
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={90}
                        className={inputClass}
                        value={form.percentual}
                        onChange={(e) => mudar({ percentual: e.target.value })}
                        placeholder="De 1 a 90"
                      />
                    ) : (
                      <input
                        inputMode="decimal"
                        className={inputClass}
                        value={form.valorReais}
                        onChange={(e) => mudar({ valorReais: e.target.value })}
                        placeholder="Ex.: 10,00"
                      />
                    )}
                  </div>
                  <p className="text-xs text-gray-500">O preço com desconto nunca fica abaixo de R$ 1,00.</p>
                </Campo>

                <Campo label="Serviços">
                  <div className="flex flex-wrap gap-2">
                    <Chip ativo={form.todos} onClick={() => mudar({ todos: true })}>
                      Todos
                    </Chip>
                    <Chip ativo={!form.todos} onClick={() => mudar({ todos: false })}>
                      Escolher
                    </Chip>
                  </div>
                  {!form.todos && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {servicosAtivos.length === 0 ? (
                        <p className="text-sm text-gray-500">Nenhum serviço ativo.</p>
                      ) : (
                        servicosAtivos.map((s) => (
                          <Chip key={s.id} ativo={form.servicoIds.includes(s.id)} onClick={() => alternarServico(s.id)}>
                            {s.nome}
                          </Chip>
                        ))
                      )}
                    </div>
                  )}
                </Campo>

                <div className="grid grid-cols-2 gap-3">
                  <Campo label="De">
                    <input
                      type="date"
                      className={inputClass}
                      value={form.dataInicio}
                      onChange={(e) => mudar({ dataInicio: e.target.value })}
                    />
                  </Campo>
                  <Campo label="Até">
                    <input
                      type="date"
                      className={inputClass}
                      value={form.dataFim}
                      onChange={(e) => mudar({ dataFim: e.target.value })}
                    />
                  </Campo>
                </div>

                <Campo label="Dias da semana">
                  <div className="flex flex-wrap gap-2">
                    {DIAS_NA_TELA.map((d) => (
                      <Chip key={d.dia} ativo={form.diasSemana.includes(d.dia)} onClick={() => alternarDia(d.dia)}>
                        {d.curto}
                      </Chip>
                    ))}
                  </div>
                  <div className="mt-1 flex gap-3 text-xs">
                    <button type="button" className="text-primaria-600 underline" onClick={() => mudar({ diasSemana: [...TODOS_OS_DIAS] })}>
                      Todos
                    </button>
                    <button type="button" className="text-primaria-600 underline" onClick={() => mudar({ diasSemana: [...DIAS_UTEIS] })}>
                      Dias úteis
                    </button>
                  </div>
                </Campo>

                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <input
                      type="checkbox"
                      checked={form.comFaixa}
                      onChange={(e) => mudar({ comFaixa: e.target.checked })}
                    />
                    Só num horário
                  </label>
                  {form.comFaixa && (
                    <div className="grid grid-cols-2 gap-3">
                      <Campo label="Das">
                        <input
                          type="time"
                          className={inputClass}
                          value={form.horaInicio}
                          onChange={(e) => mudar({ horaInicio: e.target.value })}
                        />
                      </Campo>
                      <Campo label="Até (sem incluir)">
                        <input
                          type="time"
                          className={inputClass}
                          value={form.horaFim}
                          onChange={(e) => mudar({ horaFim: e.target.value })}
                        />
                      </Campo>
                    </div>
                  )}
                  <p className="text-xs text-gray-500">
                    Vale pelo horário em que o atendimento começa.
                  </p>
                </div>

                <div className="flex justify-end gap-2">
                  {editando && (
                    <Button type="button" variant="outline" onClick={cancelar}>
                      Cancelar
                    </Button>
                  )}
                  <Button type="submit" disabled={criar.isPending || atualizar.isPending}>
                    {editando ? "Salvar" : "Criar promoção"}
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>
      )}

      <div>
        <TituloSecao>Promoções</TituloSecao>
        {isLoading ? (
          <p className="text-sm text-gray-500">Carregando…</p>
        ) : !promocoes?.length ? (
          <p className="text-sm text-gray-500">Nenhuma promoção ainda.</p>
        ) : (
          <div className="space-y-2">
            {promocoes.map((p) => (
              <Card key={p.id} className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-800">
                      {p.nome}
                      <span className={cn("ml-2 rounded px-1.5 py-0.5 text-xs", COR_SITUACAO[p.situacao])}>
                        {ROTULO_SITUACAO[p.situacao]}
                      </span>
                    </p>
                    <p className="text-sm text-gray-500">{descreverPromocao(p, nomes)}</p>
                  </div>
                  {liberado && (
                    <div className="flex shrink-0 flex-wrap justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => editar(p)}>
                        Editar
                      </Button>
                      <Button variant="ghost" size="sm" disabled={alternar.isPending} onClick={() => pausarOuRetomar(p)}>
                        {p.ativa ? "Pausar" : "Retomar"}
                      </Button>
                      <Button variant="ghost" size="sm" disabled={excluir.isPending} onClick={() => remover(p)}>
                        Excluir
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <ConfirmarAlteracoesModal
        aberto={!!pendente}
        titulo="Confirmar alterações da promoção"
        mudancas={pendente?.mudancas ?? []}
        salvando={atualizar.isPending}
        onConfirmar={() => pendente && gravar(pendente.input)}
        onCancelar={() => setPendente(null)}
      />
    </section>
  );
}
