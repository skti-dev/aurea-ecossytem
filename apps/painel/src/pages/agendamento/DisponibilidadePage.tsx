import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Combobox, Esqueleto, useConfirm } from "@aurea/ui";
import type { DiaSemana, Profissional } from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "../../components/campos";
import { PreviaCalendario } from "../../components/PreviaCalendario";
import {
  ConfirmarAlteracoesModal,
  type Mudanca
} from "../../components/ConfirmarAlteracoesModal";
import { ConflitosExpedienteSheet } from "../../components/ConflitosExpedienteSheet";
import { useProfissionais } from "../../hooks/useProfissionais";
import {
  useAlternarModoExpediente,
  useBloqueioMutations,
  useBloqueios,
  useDefinirDisponibilidade,
  useDefinirExpedienteGeral,
  useDisponibilidade,
  useExpedienteGeral
} from "../../hooks/useDisponibilidade";
import { useConflitosExpediente } from "../../hooks/useConflitosExpediente";
import type { FaixaPayload } from "../../lib/api/agendamento";
import { useToast } from "../../contexts/ToastContext";
import { codigoErro, mensagemErro } from "../../lib/erros";
import {
  achatarPorDia,
  agruparFaixas,
  descreverTurnos,
  DIAS_ORDENADOS,
  DIAS_UTEIS,
  haSobreposicao,
  proximoTurno,
  templatePadrao,
  temEspacoParaTurno,
  vazioPorDia,
  type PorDia
} from "../../lib/expediente";

const timeClass =
  "rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:border-primaria-500 focus:outline-none focus:ring-1 focus:ring-primaria-400";

const rotuloDia = (d: DiaSemana) =>
  DIAS_ORDENADOS.find((x) => x.valor === d)?.label ?? d;

const paraPayload = (
  faixas: { diaSemana: DiaSemana; horaInicio: string; horaFim: string }[]
): FaixaPayload[] =>
  faixas.map((f) => ({
    diaSemana: f.diaSemana,
    horaInicio: f.horaInicio,
    horaFim: f.horaFim
  }));

export function DisponibilidadePage() {
  const { data: profissionais, isLoading: carregandoProfs } = useProfissionais();
  // "geral" = expediente do estabelecimento; senão, o id do profissional.
  const [escopo, setEscopo] = useState<string>("geral");
  // Alterações não salvas por escopo (0017): trocar de aba e voltar não pode custar o trabalho.
  // Vive na página, então dura enquanto a tela estiver aberta (não sobrevive a um F5 — declarado
  // como fora de escopo na spec).
  const [rascunhos, setRascunhos] = useState<Record<string, PorDia | null>>({});
  const guardarRascunho = useCallback(
    (chave: string) => (rascunho: PorDia | null) =>
      setRascunhos((r) => (r[chave] === rascunho ? r : { ...r, [chave]: rascunho })),
    []
  );

  const prof = profissionais?.find((p) => p.id === escopo) ?? null;

  return (
    <section className="space-y-6">
      <div>
        <TituloSecao>Expediente</TituloSecao>
        <Campo label="Editando o expediente de">
          <Combobox
            opcoes={[
              { chave: "geral", rotulo: "Geral do estabelecimento" },
              ...(profissionais ?? []).map((p) => ({
                chave: p.id,
                // O sufixo é estado, não nome — por isso `busca` fica só com o nome. Sem
                // isso, digitar "geral" traria todo mundo que segue o geral junto com o
                // item "Geral do estabelecimento". (core/0012)
                rotulo: `${p.nome}${p.segueExpedienteGeral ? " (segue o geral)" : " (específico)"}`,
                busca: p.nome
              }))
            ]}
            selecionado={escopo}
            onSelecionar={setEscopo}
            variante="telaCheia"
            className={inputClass}
            carregando={carregandoProfs}
            rotuloAcessivel="Editando o expediente de"
            textoVazio="Nenhum profissional cadastrado."
            textoSemResultado="Nenhum profissional encontrado."
          />
        </Campo>

        {escopo === "geral" ? (
          <EditorGeral
            rascunhoInicial={rascunhos["geral"] ?? null}
            onRascunho={guardarRascunho("geral")}
          />
        ) : prof ? (
          <EditorProfissional
            key={prof.id}
            profissional={prof}
            rascunhoInicial={rascunhos[prof.id] ?? null}
            onRascunho={guardarRascunho(prof.id)}
          />
        ) : null}
      </div>

      <Bloqueios />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Editor de faixas genérico (geral ou específico) — turnos por dia, sem o antigo
// checkbox "trabalha nesse dia": dia com turnos = trabalhado, dia vazio = Fechado.
// ---------------------------------------------------------------------------

function EditorFaixas({
  faixasServidor,
  isLoading,
  salvando,
  onSalvar,
  padraoQuandoVazio = false,
  aviso,
  escopoProfissionalId,
  rascunhoInicial,
  onRascunho
}: {
  faixasServidor: FaixaPayload[] | undefined;
  isLoading: boolean;
  salvando: boolean;
  onSalvar: (faixas: FaixaPayload[]) => Promise<unknown>;
  padraoQuandoVazio?: boolean;
  aviso?: string;
  /** Escopo do expediente editado: `null` = geral do estabelecimento. (0017) */
  escopoProfissionalId: string | null;
  /** Alterações não salvas deste escopo, guardadas pela página ao trocar de aba. (0017) */
  rascunhoInicial?: PorDia | null;
  onRascunho?: (rascunho: PorDia | null) => void;
}) {
  const toast = useToast();
  const confirmarDescarte = useConfirm();
  const conflitos = useConflitosExpediente();
  const [porDia, aplicarPorDia] = useState<PorDia>(rascunhoInicial ?? vazioPorDia());
  const [baseline, aplicarBaseline] = useState<PorDia>(vazioPorDia());
  const [replicando, setReplicando] = useState<DiaSemana | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  // Espelhos síncronos do estado: a ressincronização com o servidor precisa saber se o editor
  // está sujo NA HORA de decidir, e o `setState` do React só aplica depois. (0017)
  const porDiaRef = useRef(porDia);
  const baselineRef = useRef(baseline);
  const setPorDia = useCallback((valor: PorDia | ((p: PorDia) => PorDia)) => {
    const novo = typeof valor === "function" ? valor(porDiaRef.current) : valor;
    porDiaRef.current = novo;
    aplicarPorDia(novo);
  }, []);
  const setBaseline = useCallback((valor: PorDia) => {
    baselineRef.current = valor;
    aplicarBaseline(valor);
  }, []);

  const igual = (a: PorDia, b: PorDia) => JSON.stringify(a) === JSON.stringify(b);

  // Chave do VALOR vindo do servidor. Depender do array cru ressincronizava a cada render do
  // pai (`paraPayload` cria array novo) — era isso que apagava o rascunho ao salvar. (0017)
  const servidorSerial = faixasServidor ? JSON.stringify(faixasServidor) : null;

  useEffect(() => {
    if (!faixasServidor) return;
    const base = agruparFaixas(faixasServidor);
    const alvo = faixasServidor.length
      ? base
      : padraoQuandoVazio
        ? templatePadrao()
        : base;
    // O "de" do diff é SEMPRE o servidor; o "para" só é sobrescrito se o lojista não tiver
    // alterações pendentes — nunca pisamos no que ele digitou.
    const limpo = igual(porDiaRef.current, baselineRef.current);
    setBaseline(base);
    if (limpo) setPorDia(alvo);
  // Só o VALOR do servidor dispara ressincronização (ver comentário acima).
  }, [servidorSerial, padraoQuandoVazio]);

  const sujo = !igual(porDia, baseline);

  // Devolve o rascunho para a página guardar (ou limpa quando não há mais pendência).
  useEffect(() => {
    onRascunho?.(sujo ? porDia : null);
  }, [porDia, sujo]);

  function addTurno(dia: DiaSemana) {
    if (!temEspacoParaTurno(porDia[dia])) {
      toast.erro("Não há mais espaço livre nesse dia para outro turno.");
      return;
    }
    setPorDia((p) => ({ ...p, [dia]: [...p[dia], proximoTurno(p[dia])] }));
  }
  function removerTurno(dia: DiaSemana, i: number) {
    setPorDia((p) => ({ ...p, [dia]: p[dia].filter((_, idx) => idx !== i) }));
  }
  function setTurno(dia: DiaSemana, i: number, campo: "inicio" | "fim", valor: string) {
    setPorDia((p) => ({
      ...p,
      [dia]: p[dia].map((t, idx) => (idx === i ? { ...t, [campo]: valor } : t))
    }));
  }
  function replicar(origem: DiaSemana, destinos: DiaSemana[]) {
    setPorDia((p) => {
      const copia = { ...p };
      for (const d of destinos) {
        if (d !== origem) copia[d] = p[origem].map((t) => ({ ...t }));
      }
      return copia;
    });
    setReplicando(null);
    toast.info(`Expediente de ${rotuloDia(origem)} copiado.`);
  }

  const mudancas: Mudanca[] = DIAS_ORDENADOS.flatMap(({ valor, label }) => {
    const de = descreverTurnos(baseline[valor]);
    const para = descreverTurnos(porDia[valor]);
    return de === para ? [] : [{ rotulo: label, de, para }];
  });

  function tentarSalvar() {
    for (const { valor, label } of DIAS_ORDENADOS) {
      for (const t of porDia[valor]) {
        if (t.fim <= t.inicio) {
          toast.erro(`Em ${label}, o fim do turno precisa ser maior que o início.`);
          return;
        }
      }
      if (haSobreposicao(porDia[valor])) {
        toast.erro(`Em ${label}, há turnos que se sobrepõem. Ajuste os horários.`);
        return;
      }
    }
    if (!mudancas.length) {
      toast.info("Nenhuma alteração para salvar.");
      return;
    }
    setConfirmando(true);
  }

  async function confirmar() {
    try {
      await onSalvar(achatarPorDia(porDia));
      setBaseline(porDia);
      setConfirmando(false);
      conflitos.fechar();
      toast.sucesso("Expediente salvo.");
    } catch (e) {
      // O rascunho FICA na tela — quem errou foi a gravação, não o lojista. (0017)
      setConfirmando(false);
      // Há agendamento no caminho: em vez de um toast sem saída, abre a resolução um a um.
      // Vale também quando o 409 volta no fim do fluxo (reserva nova entrou no meio).
      if (codigoErro(e) === "AGENDAMENTO_AFETADO") {
        try {
          await conflitos.abrir({
            profissionalId: escopoProfissionalId,
            faixas: achatarPorDia(porDia)
          });
        } catch (erroImpacto) {
          toast.erro(mensagemErro(erroImpacto));
        }
        return;
      }
      toast.erro(mensagemErro(e));
    }
  }

  /** Volta ao que está no servidor, jogando fora as alterações pendentes. (0017) */
  async function descartar() {
    const ok = await confirmarDescarte({
      titulo: "Descartar alterações?",
      mensagem:
        "O expediente volta a ser o que está salvo hoje. As alterações que você fez aqui são perdidas.",
      textoConfirmar: "Descartar",
      textoCancelar: "Continuar editando",
      perigo: true
    });
    if (!ok) return;
    setPorDia(baseline);
    toast.info("Alterações descartadas.");
  }

  if (isLoading) return <Esqueleto linhas={3} altura={96} className="mt-3" />;

  return (
    <Card className={`mt-3 space-y-4 ${sujo ? "ring-2 ring-amber-300" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-gray-500">
          {aviso ??
            "Ajuste os turnos de cada dia. Para pausa de almoço, use dois turnos."}
        </p>
        {sujo && (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              ● Alterações não salvas
            </span>
            <button
              type="button"
              onClick={descartar}
              className="text-xs text-gray-500 hover:underline"
            >
              Descartar alterações
            </button>
          </div>
        )}
      </div>

      <div className="space-y-2">
        {DIAS_ORDENADOS.map(({ valor, label }) => {
          const turnos = porDia[valor];
          const sobreposto = haSobreposicao(turnos);
          return (
            <div key={valor} className="rounded-lg border border-gray-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-gray-700">{label}</span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addTurno(valor)}
                  >
                    + turno
                  </Button>
                  {turnos.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setReplicando((r) => (r === valor ? null : valor))
                      }
                    >
                      Replicar
                    </Button>
                  )}
                </div>
              </div>

              {turnos.length === 0 ? (
                <p className="mt-1 text-xs text-gray-400">Fechado</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {turnos.map((t, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        type="time"
                        className={timeClass}
                        value={t.inicio}
                        onChange={(e) => setTurno(valor, i, "inicio", e.target.value)}
                      />
                      <span className="text-gray-400">–</span>
                      <input
                        type="time"
                        className={timeClass}
                        value={t.fim}
                        onChange={(e) => setTurno(valor, i, "fim", e.target.value)}
                      />
                      <button
                        type="button"
                        aria-label="Remover turno"
                        onClick={() => removerTurno(valor, i)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-300 text-gray-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  {sobreposto && (
                    <p className="text-xs text-red-600">
                      Há turnos que se sobrepõem neste dia.
                    </p>
                  )}
                </div>
              )}

              {replicando === valor && (
                <ReplicarControles
                  origem={valor}
                  onReplicar={replicar}
                  onCancelar={() => setReplicando(null)}
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button disabled={!sujo || salvando} onClick={tentarSalvar}>
          Salvar expediente
        </Button>
      </div>

      <PreviaCalendario porDia={porDia} />

      <ConfirmarAlteracoesModal
        aberto={confirmando}
        titulo="Confirmar expediente"
        mudancas={mudancas}
        salvando={salvando}
        onConfirmar={confirmar}
        onCancelar={() => setConfirmando(false)}
      />

      {/* Agendamentos no caminho do expediente novo: resolve um a um e só então grava. (0017) */}
      <ConflitosExpedienteSheet
        aberto={conflitos.aberto}
        afetados={conflitos.afetados}
        faixasPropostas={conflitos.alvo?.faixas ?? []}
        recarregando={conflitos.recarregando}
        salvando={salvando}
        onResolvido={conflitos.recarregar}
        onConfirmar={confirmar}
        onFechar={conflitos.fechar}
      />
    </Card>
  );
}

function EditorGeral({
  rascunhoInicial,
  onRascunho
}: {
  rascunhoInicial: PorDia | null;
  onRascunho: (r: PorDia | null) => void;
}) {
  const { data, isLoading } = useExpedienteGeral();
  const definir = useDefinirExpedienteGeral();
  const faixas = useMemo(() => (data ? paraPayload(data) : undefined), [data]);
  return (
    <EditorFaixas
      faixasServidor={faixas}
      isLoading={isLoading}
      salvando={definir.isPending}
      padraoQuandoVazio
      escopoProfissionalId={null}
      aviso="Expediente padrão do estabelecimento. Vale ao vivo para todos os profissionais que seguem o geral."
      onSalvar={(f) => definir.mutateAsync(f)}
      rascunhoInicial={rascunhoInicial}
      onRascunho={onRascunho}
    />
  );
}

function EditorProfissional({
  profissional,
  rascunhoInicial,
  onRascunho
}: {
  profissional: Profissional;
  rascunhoInicial: PorDia | null;
  onRascunho: (r: PorDia | null) => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const conflitos = useConflitosExpediente();
  const alternar = useAlternarModoExpediente();
  const { data: geral } = useExpedienteGeral();
  const especifico = !profissional.segueExpedienteGeral;
  const { data: faixasData, isLoading } = useDisponibilidade(
    especifico ? profissional.id : null
  );
  const faixas = useMemo(
    () => (faixasData ? paraPayload(faixasData) : undefined),
    [faixasData]
  );
  const definir = useDefinirDisponibilidade(profissional.id);

  async function criarEspecifico() {
    const semGeral = !geral?.length;
    if (
      semGeral &&
      !(await confirmar({
        titulo: "Criar expediente específico?",
        mensagem:
          "Você ainda não tem um expediente geral. É melhor criar o geral primeiro — assim os próximos profissionais já nascem com ele.",
        textoConfirmar: "Criar mesmo assim",
        textoCancelar: "Voltar"
      }))
    ) {
      return;
    }
    alternar.mutate(
      { profissionalId: profissional.id, segueGeral: false },
      {
        onSuccess: () =>
          toast.sucesso("Expediente específico criado (cópia do geral)."),
        onError: (e) => toast.erro(mensagemErro(e))
      }
    );
  }

  async function voltarAoGeral() {
    const ok = await confirmar({
      titulo: "Descartar expediente específico?",
      mensagem:
        "Isto vai apagar o expediente específico deste profissional e voltar a seguir o expediente geral.",
      textoConfirmar: "Descartar e seguir o geral",
      textoCancelar: "Manter específico",
      perigo: true
    });
    if (!ok) {
      return;
    }
    await aplicarVoltarAoGeral();
  }

  /**
   * Voltar ao geral muda o expediente EFETIVO do profissional, então também pode esbarrar em
   * agendamento marcado. Mesmo tratamento do editor: em vez de um toast sem saída, abre a
   * resolução um a um e, no fim, repete a troca. (0017)
   */
  async function aplicarVoltarAoGeral() {
    try {
      await alternar.mutateAsync({ profissionalId: profissional.id, segueGeral: true });
      conflitos.fechar();
      toast.sucesso("Voltou a seguir o expediente geral.");
    } catch (e) {
      if (codigoErro(e) === "AGENDAMENTO_AFETADO") {
        try {
          // O expediente proposto aqui é o GERAL — é ele que passa a valer para este
          // profissional (mesma mudança que o servidor manda ao guard).
          await conflitos.abrir({
            profissionalId: profissional.id,
            faixas: paraPayload(geral ?? [])
          });
        } catch (erroImpacto) {
          toast.erro(mensagemErro(erroImpacto));
        }
        return;
      }
      toast.erro(mensagemErro(e));
    }
  }

  if (!especifico) {
    return (
      <Card className="mt-3 space-y-3">
        <p className="text-sm text-gray-600">
          Este profissional <strong>segue o expediente geral</strong>. Para mudar o
          horário dele junto com todos que seguem, edite em “Geral do estabelecimento”.
        </p>
        <PreviaCalendario porDia={agruparFaixas(geral ? paraPayload(geral) : [])} />
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={criarEspecifico}
            disabled={alternar.isPending}
          >
            {alternar.isPending ? "Criando…" : "Criar expediente específico"}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="mt-3 space-y-2">
      <EditorFaixas
        faixasServidor={faixas}
        isLoading={isLoading}
        salvando={definir.isPending}
        escopoProfissionalId={profissional.id}
        aviso="Expediente específico deste profissional (não segue o geral)."
        onSalvar={(f) => definir.mutateAsync(f)}
        rascunhoInicial={rascunhoInicial}
        onRascunho={onRascunho}
      />
      <div className="flex justify-end">
        <Button
          variant="ghost"
          size="sm"
          onClick={voltarAoGeral}
          disabled={alternar.isPending}
        >
          Voltar a seguir o geral
        </Button>
      </div>

      <ConflitosExpedienteSheet
        aberto={conflitos.aberto}
        afetados={conflitos.afetados}
        faixasPropostas={conflitos.alvo?.faixas ?? []}
        recarregando={conflitos.recarregando}
        salvando={alternar.isPending}
        onResolvido={conflitos.recarregar}
        onConfirmar={aplicarVoltarAoGeral}
        onFechar={conflitos.fechar}
      />
    </div>
  );
}

function ReplicarControles({
  origem,
  onReplicar,
  onCancelar
}: {
  origem: DiaSemana;
  onReplicar: (origem: DiaSemana, destinos: DiaSemana[]) => void;
  onCancelar: () => void;
}) {
  // Por padrão já vem com os dias úteis (menos o de origem) selecionados.
  const [destinos, setDestinos] = useState<DiaSemana[]>(
    DIAS_UTEIS.filter((d) => d !== origem)
  );
  const toggle = (d: DiaSemana) =>
    setDestinos((a) => (a.includes(d) ? a.filter((x) => x !== d) : [...a, d]));

  return (
    <div className="mt-2 rounded-md bg-gray-50 p-2">
      <p className="mb-1 text-xs text-gray-500">
        Copiar os turnos de {rotuloDia(origem)} para:
      </p>
      <div className="flex flex-wrap gap-1">
        {DIAS_ORDENADOS.filter((d) => d.valor !== origem).map((d) => (
          <button
            key={d.valor}
            type="button"
            onClick={() => toggle(d.valor)}
            className={`rounded-full border px-2 py-0.5 text-xs ${
              destinos.includes(d.valor)
                ? "border-primaria-500 bg-primaria-50 text-primaria-600"
                : "border-gray-300 text-gray-600"
            }`}
          >
            {d.curto}
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setDestinos(DIAS_UTEIS.filter((d) => d !== origem))}
          className="text-xs text-primaria-600 hover:underline"
        >
          dias úteis
        </button>
        <span className="text-gray-300">·</span>
        <button
          type="button"
          onClick={() =>
            setDestinos(DIAS_ORDENADOS.map((d) => d.valor).filter((d) => d !== origem))
          }
          className="text-xs text-primaria-600 hover:underline"
        >
          todos
        </button>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onCancelar}
            className="text-xs text-gray-500 hover:underline"
          >
            cancelar
          </button>
          <Button
            size="sm"
            disabled={!destinos.length}
            onClick={() => onReplicar(origem, destinos)}
          >
            Aplicar
          </Button>
        </div>
      </div>
    </div>
  );
}

function Bloqueios() {
  const { data: profissionais, isLoading: carregandoProfsBloqueio } =
    useProfissionais();
  const { data: bloqueios, isLoading } = useBloqueios();
  const { criar, remover } = useBloqueioMutations();
  const toast = useToast();
  const [form, setForm] = useState({
    profissionalId: "",
    inicio: "",
    fim: "",
    observacao: ""
  });

  const nomeProf = (id: string | null) =>
    id ? profissionais?.find((p) => p.id === id)?.nome ?? "—" : "Todos";

  async function adicionar() {
    if (!form.inicio || !form.fim) {
      toast.info("Preencha o início e o fim do bloqueio.");
      return;
    }
    if (new Date(form.fim) <= new Date(form.inicio)) {
      toast.erro("O fim do bloqueio precisa ser depois do início.");
      return;
    }
    try {
      await criar.mutateAsync({
        profissionalId: form.profissionalId || null,
        inicio: new Date(form.inicio).toISOString(),
        fim: new Date(form.fim).toISOString(),
        observacao: form.observacao.trim() || undefined
      });
      toast.sucesso("Bloqueio adicionado.");
      setForm({ profissionalId: "", inicio: "", fim: "", observacao: "" });
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  return (
    <div>
      <TituloSecao>Bloqueios</TituloSecao>
      <Card className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Campo label="Profissional">
            <Combobox
              opcoes={[
                { chave: "", rotulo: "Todos (estabelecimento)" },
                ...(profissionais ?? []).map((p) => ({
                  chave: p.id,
                  rotulo: p.nome
                }))
              ]}
              // O "" continua sendo o sentinela de "todos"; o submit é que o converte em
              // `null`. O Combobox trafega string opaca. (core/0012)
              selecionado={form.profissionalId}
              onSelecionar={(chave) =>
                setForm((f) => ({ ...f, profissionalId: chave }))
              }
              variante="telaCheia"
              className={inputClass}
              carregando={carregandoProfsBloqueio}
              rotuloAcessivel="Profissional do bloqueio"
              textoVazio="Nenhum profissional cadastrado."
              textoSemResultado="Nenhum profissional encontrado."
            />
          </Campo>
          <Campo label="Observação">
            <input
              className={inputClass}
              value={form.observacao}
              onChange={(e) =>
                setForm((f) => ({ ...f, observacao: e.target.value }))
              }
            />
          </Campo>
          <Campo label="Início">
            <input
              type="datetime-local"
              className={inputClass}
              value={form.inicio}
              onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
            />
          </Campo>
          <Campo label="Fim">
            <input
              type="datetime-local"
              className={inputClass}
              value={form.fim}
              onChange={(e) => setForm((f) => ({ ...f, fim: e.target.value }))}
            />
          </Campo>
        </div>
        <div className="flex justify-end">
          <Button disabled={criar.isPending} onClick={adicionar}>
            {criar.isPending ? "Adicionando…" : "Adicionar bloqueio"}
          </Button>
        </div>
      </Card>

      <div className="mt-3 space-y-2">
        {isLoading ? (
          <p className="text-sm text-gray-500">Carregando…</p>
        ) : !bloqueios?.length ? (
          <p className="text-sm text-gray-500">Nenhum bloqueio.</p>
        ) : (
          bloqueios.map((b) => (
            <Card key={b.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-gray-800">
                  {new Date(b.inicio).toLocaleString("pt-BR")} →{" "}
                  {new Date(b.fim).toLocaleString("pt-BR")}
                </p>
                <p className="text-gray-500">
                  {nomeProf(b.profissionalId)}
                  {b.observacao ? ` · ${b.observacao}` : ""}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() =>
                  remover.mutate(b.id, {
                    onSuccess: () => toast.sucesso("Bloqueio removido."),
                    onError: (e) => toast.erro(mensagemErro(e))
                  })
                }
              >
                Remover
              </Button>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
