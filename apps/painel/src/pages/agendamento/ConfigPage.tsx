import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button, Combobox, Esqueleto } from "@aurea/ui";
import {
  MAX_ANTECEDENCIA_DIAS,
  PRAZO_REEMBOLSO_HORAS,
  MAX_ANTECEDENCIA_MIN_HORAS,
  MAX_BUFFER_MIN,
  MAX_LEMBRETES,
  type AgendamentoConfig,
  type AgendamentoConfigInput,
  type ModoPagamentoOnline
} from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "../../components/campos";
import { RecursoTravado } from "../../components/RecursoTravado";
import { SeloPlano } from "../../components/SeloPlano";
import { useRecurso } from "../../hooks/useRecurso";
import {
  ConfirmarAlteracoesModal,
  type Mudanca
} from "../../components/ConfirmarAlteracoesModal";
import {
  useAgendamentoConfig,
  useAtualizarConfig,
  useDefinirPagamentoOnline
} from "../../hooks/useAgendamentoConfig";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { codigoErro, mensagemErro } from "../../lib/erros";
import { erroDaConfig, mensagemErroConfig } from "../../lib/validarConfig";
import { rotuloFuso } from "../../lib/fusos";
import { useOpcoesFuso } from "../../hooks/useOpcoesFuso";
import { KEY_RECEBIMENTOS, useRecebimentos } from "../../hooks/useRecebimentos";
import { textoCardPagamentoOnline } from "../../lib/recebimentos";
import {
  DESCRICAO_MODO,
  FRASE_DIFERENCA_TARIFA,
  MODOS,
  NOTA_PIX_INATIVO,
  ROTULO_MODO,
  apresentarCardPagamento,
  lerModo,
  simularPagamentoOnline,
  OPCOES_PRAZO_REEMBOLSO,
  explicacaoPrazoReembolso,
  rotuloPrazoReembolso
} from "../../lib/pagamentoOnline";

function diffConfig(
  base: AgendamentoConfigInput | undefined,
  v: AgendamentoConfigInput
): Mudanca[] {
  if (!base) return [];
  const simNao = (b: boolean) => (b ? "Sim" : "Não");
  const out: Mudanca[] = [];
  if (v.timezone !== base.timezone)
    out.push({
      rotulo: "Fuso horário",
      de: rotuloFuso(base.timezone),
      para: rotuloFuso(v.timezone)
    });
  if (v.antecedenciaMinHoras !== base.antecedenciaMinHoras)
    out.push({
      rotulo: "Antecedência mínima",
      de: `${base.antecedenciaMinHoras} h`,
      para: `${v.antecedenciaMinHoras} h`
    });
  if (v.antecedenciaMaxDias !== base.antecedenciaMaxDias)
    out.push({
      rotulo: "Antecedência máxima",
      de: `${base.antecedenciaMaxDias} dias`,
      para: `${v.antecedenciaMaxDias} dias`
    });
  if (v.bufferPadraoMin !== base.bufferPadraoMin)
    out.push({
      rotulo: "Intervalo padrão",
      de: `${base.bufferPadraoMin} min`,
      para: `${v.bufferPadraoMin} min`
    });
  if (v.atendeFeriadosNacionais !== base.atendeFeriadosNacionais)
    out.push({
      rotulo: "Atende em feriados",
      de: simNao(base.atendeFeriadosNacionais),
      para: simNao(v.atendeFeriadosNacionais)
    });
  if (v.permiteServicosRepetidos !== base.permiteServicosRepetidos)
    out.push({
      rotulo: "Serviço repetido no mesmo agendamento",
      de: simNao(base.permiteServicosRepetidos),
      para: simNao(v.permiteServicosRepetidos)
    });
  if (v.permiteAtendimentoSimultaneo !== base.permiteAtendimentoSimultaneo)
    out.push({
      rotulo: "Atendimentos ao mesmo tempo",
      de: simNao(base.permiteAtendimentoSimultaneo),
      para: simNao(v.permiteAtendimentoSimultaneo)
    });
  if (v.avisoNovaReserva !== base.avisoNovaReserva)
    out.push({
      rotulo: "Avisar nova reserva por e-mail",
      de: simNao(base.avisoNovaReserva),
      para: simNao(v.avisoNovaReserva)
    });
  if (v.avisoCancelamentoCliente !== base.avisoCancelamentoCliente)
    out.push({
      rotulo: "Avisar cancelamento pelo cliente por e-mail",
      de: simNao(base.avisoCancelamentoCliente),
      para: simNao(v.avisoCancelamentoCliente)
    });
  // `obterConfig` é cast (não parse zod), então o default do contrato não roda no cliente —
  // fallback `?? []` evita `.map` sobre undefined e alteração-fantasma se a API omitir o campo.
  // Compara por CONTEÚDO ORDENADO (não referência): ordem diferente vinda da API não conta como
  // mudança; o servidor persiste ordenado desc., mas a comparação é robusta de qualquer forma.
  const lembretesBase = [...(base.lembretesMinutosAntes ?? [])].sort((a, b) => b - a);
  const lembretesNovo = [...(v.lembretesMinutosAntes ?? [])].sort((a, b) => b - a);
  if (lembretesBase.join(",") !== lembretesNovo.join(","))
    out.push({
      rotulo: "Lembretes antes do atendimento",
      de: fmtLembretes(lembretesBase),
      para: fmtLembretes(lembretesNovo)
    });
  return out;
}

// --- Lembretes: conversão minutos ⇄ linha editável (valor + unidade) ---------
// O contrato guarda MINUTOS; a UI deixa o lojista digitar em horas ou minutos. O número digitado
// é literal e a unidade só o interpreta (2 + horas = 120 min; 2 + minutos = 2 min).

type Unidade = "horas" | "minutos";
interface LinhaLembrete {
  valor: number;
  unidade: Unidade;
}

/** Minutos → linha editável: mostra em horas quando é múltiplo exato de 60; senão em minutos. */
function minutosParaLinha(min: number): LinhaLembrete {
  return min >= 60 && min % 60 === 0
    ? { valor: min / 60, unidade: "horas" }
    : { valor: min, unidade: "minutos" };
}

/** Linha editável → minutos (NaN se o campo estiver vazio; a validação do submit rejeita). */
function linhaParaMinutos(l: LinhaLembrete): number {
  return l.unidade === "horas" ? l.valor * 60 : l.valor;
}

/** Texto leigo de UM lembrete em minutos: "24 h" (múltiplo de 60) ou "90 min". */
function fmtLembrete(min: number): string {
  return min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`;
}

/**
 * Os lembretes guardados, só para leitura (agendamento/0054). `travados`: sem o Premium — selo, a frase de pausa e o
 * convite embutido (dentro do `<form>`: os botões do convite são `type="button"`, core/0053). Sem `travados`, é só o
 * estado de carregamento da assinatura.
 */
function LembretesSoLeitura({
  minutos,
  travados,
  nomePlano
}: {
  minutos: number[];
  travados: boolean;
  nomePlano: string;
}) {
  return (
    <div className="space-y-2">
      {minutos.length === 0 ? (
        <p className="text-sm text-gray-500">Nenhum lembrete</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {[...minutos]
            .sort((a, b) => b - a)
            .map((m) => (
              <li key={m} className="rounded-forma-md border border-gray-200 bg-gray-50 px-2.5 py-1 text-sm text-gray-700">
                {fmtLembrete(m)} antes
              </li>
            ))}
        </ul>
      )}
      {travados && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SeloPlano nome={nomePlano} />
            <p className="text-sm text-gray-600">Pausados: só saem no plano {nomePlano}.</p>
          </div>
          <RecursoTravado recurso="lembretes" variante="embutido" />
        </>
      )}
    </div>
  );
}

/** Texto leigo da lista para o diff: "24 h, 10 min" ou "Desligado" (lista vazia). */
function fmtLembretes(minutos: number[]): string {
  return minutos.length ? minutos.map(fmtLembrete).join(", ") : "Desligado";
}

/**
 * A config SEM os campos do card "Pagamento online" — o modo (0029) e o prazo de devolução (0030): é o que o
 * formulário geral edita. Esquecer um deles aqui não dá erro de tipo (o resto é estrutural), mas faria salvar o card
 * resetar o formulário geral — `configPage.campos.spec.ts` trava.
 */
export function camposGerais(config: AgendamentoConfig): AgendamentoConfigInput {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { pagamentoOnline, prazoReembolsoHoras, ...gerais } = config;
  // 0032: a config é cast (não parse) — sem os campos (api anterior, cache antigo) o checkbox ficaria desmarcado e o
  // diff acusaria mudança-fantasma. Normalizado AQUI, o ponto único que alimenta o `reset` e a base do diff.
  return {
    ...gerais,
    avisoNovaReserva: gerais.avisoNovaReserva ?? true,
    avisoCancelamentoCliente: gerais.avisoCancelamentoCliente ?? true,
    // 0049 (AJ-5): o mesmo motivo — sem o campo, o diff mostraria "Não → Não".
    permiteAtendimentoSimultaneo: gerais.permiteAtendimentoSimultaneo ?? false
  };
}

/** O exemplo do card é fixo (serviço de R$ 100): calculado uma vez, pela função do contrato. */
const SIMULACAO = simularPagamentoOnline();

export function ConfigPage() {
  const { data: config, isLoading } = useAgendamentoConfig();
  // Card "Pagamento online": o texto acompanha o estado da conta (core/0020), e ligar exige
  // `podeCobrar` (0029). A tela de Recebimentos é fora do paywall; ESTA é dentro, então aqui dá
  // para ler as duas coisas.
  const { data: recebimentos } = useRecebimentos();
  const salvar = useAtualizarConfig();
  const salvarModo = useDefinirPagamentoOnline();
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const queryClient = useQueryClient();
  const toast = useToast();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { isDirty }
  } = useForm<AgendamentoConfigInput>();
  const [pendente, setPendente] = useState<AgendamentoConfigInput | null>(null);
  // Modelo de edição dos lembretes (valor + unidade por linha). O form guarda os MINUTOS
  // derivados; estas linhas são a fonte da edição e a projeção segue via `setValue`.
  const [linhas, setLinhas] = useState<LinhaLembrete[]>([]);
  // agendamento/0054: lembretes são do Premium. Sem o plano, o campo mostra os lembretes GUARDADOS só para leitura e
  // nunca chama `aplicarLinhas`: o valor do `reset` volta intacto no PUT (a api só recusa quando a lista muda) e o
  // diff de confirmação não lista lembretes. Enquanto a assinatura carrega, também só leitura (o convite não pisca).
  const lembretes = useRecurso("lembretes");
  const lembretesTravados = !lembretes.carregando && lembretes.moduloLiberado && !lembretes.liberado;
  const lembretesSoLeitura = lembretes.carregando || lembretesTravados;

  /*
    0029: salvar o modo de cobrança troca o objeto `config` no cache (mescla SÓ `pagamentoOnline`).
    Se o efeito abaixo dependesse de `config`, esse salvar rodaria `reset(config)` e descartaria a
    edição em andamento do formulário geral (critério 6). Então ele depende de uma chave derivada
    SÓ dos campos gerais: o objeto `gerais` só muda de identidade quando o JSON deles muda.
    ⚠️ `reset(config, { keepDirtyValues: true })` NÃO serve: no react-hook-form 7.81 ele mantém os
    valores mas zera o `isDirty`, e o selo "Alterações não salvas" e o botão Salvar sumiriam.
  */
  const chaveGerais = useMemo(
    () => (config ? JSON.stringify(camposGerais(config)) : null),
    [config]
  );
  const gerais = useMemo(
    () => (chaveGerais ? (JSON.parse(chaveGerais) as AgendamentoConfigInput) : undefined),
    [chaveGerais]
  );

  useEffect(() => {
    if (gerais) {
      reset(gerais);
      // `obterConfig` é cast (não parse zod): o campo pode chegar ausente → fallback `?? []`.
      setLinhas((gerais.lembretesMinutosAntes ?? []).map(minutosParaLinha));
    }
  }, [gerais, reset]);

  // --- Modo de cobrança (0029): salvar próprio, fora do <form> ---
  // `obterConfig` é cast (não parse zod): o default do contrato não roda no cliente → `?? "desligado"`.
  const modoAtual: ModoPagamentoOnline = config?.pagamentoOnline ?? "desligado";
  const [modoEscolhido, setModoEscolhido] = useState<ModoPagamentoOnline | null>(null);
  const modo = modoEscolhido ?? modoAtual;
  const modoAlterado = modo !== modoAtual;
  // 0030 (H1): o prazo de devolução, no MESMO card, salvar e modal do modo. A config é cast ⇒ fallback do padrão.
  const prazoAtual: number = config?.prazoReembolsoHoras ?? PRAZO_REEMBOLSO_HORAS.padrao;
  const [prazoEscolhido, setPrazoEscolhido] = useState<number | null>(null);
  const prazo = prazoEscolhido ?? prazoAtual;
  const prazoAlterado = prazo !== prazoAtual;
  const cardAlterado = modoAlterado || prazoAlterado;
  const [cardPendente, setCardPendente] = useState<{ modo: ModoPagamentoOnline; prazo: number } | null>(null);
  const opcoesPrazo = (OPCOES_PRAZO_REEMBOLSO as readonly number[]).includes(prazoAtual)
    ? [...OPCOES_PRAZO_REEMBOLSO]
    : [...OPCOES_PRAZO_REEMBOLSO, prazoAtual].sort((a, b) => a - b);
  const cardModo = apresentarCardPagamento({
    modo: modoAtual,
    podeCobrar: recebimentos?.podeCobrar,
    dono
  });

  const timezone = watch("timezone") ?? "America/Sao_Paulo";
  // 0028: todas as zonas do navegador, montadas em tempo ocioso (os 14 do Brasil até lá).
  const fusos = useOpcoesFuso(timezone);

  if (isLoading) return <Esqueleto linhas={3} altura={96} />;

  // Projeta as linhas nos minutos do form (única direção: linhas → form).
  function aplicarLinhas(proximas: LinhaLembrete[]) {
    setLinhas(proximas);
    setValue("lembretesMinutosAntes", proximas.map(linhaParaMinutos), {
      shouldDirty: true
    });
  }
  function adicionarLembrete() {
    if (linhas.length >= MAX_LEMBRETES) return;
    aplicarLinhas([...linhas, { valor: 24, unidade: "horas" }]);
  }
  function removerLembrete(i: number) {
    aplicarLinhas(linhas.filter((_, idx) => idx !== i));
  }
  function editarValor(i: number, valor: number) {
    aplicarLinhas(linhas.map((l, idx) => (idx === i ? { ...l, valor } : l)));
  }
  function editarUnidade(i: number, unidade: Unidade) {
    aplicarLinhas(linhas.map((l, idx) => (idx === i ? { ...l, unidade } : l)));
  }

  function onSubmit(v: AgendamentoConfigInput) {
    // Validação no cliente (este form não usa zodResolver; o servidor é a barreira real).
    // Mora em `lib/validarConfig.ts`, testada (0019).
    const erro = erroDaConfig(v);
    if (erro) {
      toast.erro(erro);
      return;
    }
    const mudancas = diffConfig(gerais, v);
    if (!mudancas.length) {
      toast.info("Nenhuma alteração para salvar.");
      return;
    }
    setPendente(v);
  }

  function confirmarModo() {
    if (!cardPendente) return;
    const mudouModo = cardPendente.modo !== modoAtual;
    salvarModo.mutate(
      { modo: cardPendente.modo, prazoReembolsoHoras: cardPendente.prazo },
      {
        onSuccess: ({ pagamentoOnline }) => {
          toast.sucesso(
            !mudouModo
              ? "Prazo de devolução salvo."
              : pagamentoOnline === "desligado"
                ? "Pagamento online desligado."
                : `Pagamento online ${ROTULO_MODO[pagamentoOnline].toLowerCase()} ligado.`
          );
          setModoEscolhido(null);
          setPrazoEscolhido(null);
          setCardPendente(null);
        },
        onError: (e) => {
          setCardPendente(null);
          if (codigoErro(e) === "CONTA_RECEBIMENTO_INDISPONIVEL") {
            // O servidor sabe mais que a tela: relê a conta para as opções refletirem isso.
            void queryClient.invalidateQueries({ queryKey: KEY_RECEBIMENTOS });
          }
          toast.erro(mensagemErro(e));
        }
      }
    );
  }

  function confirmar() {
    if (!pendente) return;
    salvar.mutate(pendente, {
      onSuccess: () => {
        toast.sucesso("Configuração salva.");
        setPendente(null);
      },
      onError: (e) => toast.erro(mensagemErroConfig(e))
    });
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-2">
        <TituloSecao>Configuração do agendamento</TituloSecao>
        {isDirty && (
          <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
            ● Alterações não salvas
          </span>
        )}
      </div>
      <p className="mb-3 text-sm text-gray-500">
        Regras gerais que valem para todos os agendamentos do seu estabelecimento.
      </p>
      <Card className={isDirty ? "ring-2 ring-amber-300" : ""}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <Campo
            label="Fuso horário"
            dica="Usado para calcular os horários mostrados ao cliente. Normalmente é o fuso da sua cidade."
          >
            <Combobox
              opcoes={fusos.opcoes}
              selecionado={timezone}
              onSelecionar={(tz) =>
                setValue("timezone", tz, { shouldDirty: true })
              }
              variante="telaCheia"
              className={inputClass}
              rotuloAcessivel="Fuso horário"
              placeholder="Digite a cidade ou estado…"
              textoVazio="Nenhum fuso disponível."
              textoSemResultado={
                fusos.completa ? "Nenhum fuso encontrado." : "Carregando mais fusos…"
              }
            />
          </Campo>

          <div className="rounded-lg bg-gray-50 p-3">
            <p className="text-sm font-medium text-gray-700">Janela de agendamento</p>
            <p className="mt-0.5 text-xs text-gray-500">
              Isto <strong>não</strong> é o seu horário de trabalho (esse fica na aba
              Disponibilidade, onde você define os dias e horas em que atende). Aqui é só
              o limite de <em>quando</em> o cliente pode marcar: nem em cima da hora, nem
              longe demais no futuro.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo
              label="Antecedência mínima"
              dica="Menor tempo entre a marcação e o horário do atendimento. Ex.: 2 horas impede que alguém marque para daqui a pouco."
            >
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max={MAX_ANTECEDENCIA_MIN_HORAS}
                  className={inputClass}
                  {...register("antecedenciaMinHoras", {
                    valueAsNumber: true,
                    min: 0
                  })}
                />
                <span className="shrink-0 text-sm text-gray-500">horas</span>
              </div>
              <p className="text-xs text-gray-400">
                Com quanto tempo de sobra o cliente precisa marcar.
              </p>
            </Campo>

            <Campo
              label="Antecedência máxima"
              dica="Até quando no futuro a agenda fica aberta. Ex.: 60 dias significa que o cliente não marca para daqui a 3 meses."
            >
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max={MAX_ANTECEDENCIA_DIAS}
                  className={inputClass}
                  {...register("antecedenciaMaxDias", {
                    valueAsNumber: true,
                    min: 1
                  })}
                />
                <span className="shrink-0 text-sm text-gray-500">dias</span>
              </div>
              <p className="text-xs text-gray-400">
                Até quantos dias à frente dá para agendar (no máximo {MAX_ANTECEDENCIA_DIAS}).
              </p>
            </Campo>
          </div>

          <Campo
            label="Intervalo padrão entre atendimentos"
            dica="Um tempinho de folga após cada atendimento — por exemplo, para arrumar as coisas antes do próximo cliente."
          >
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                max={MAX_BUFFER_MIN}
                className={inputClass}
                {...register("bufferPadraoMin", {
                  valueAsNumber: true,
                  min: 0
                })}
              />
              <span className="shrink-0 text-sm text-gray-500">min</span>
            </div>
            <p className="text-xs text-gray-400">
              Cada serviço pode ter o seu próprio intervalo (na aba Serviços →
              Opções avançadas). Este valor é o <strong>padrão</strong>, usado só
              para os serviços que não definirem um intervalo próprio.
            </p>
          </Campo>

          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" {...register("atendeFeriadosNacionais")} />
            Atende em feriados nacionais
          </label>

          <Campo
            label="Permitir o mesmo serviço mais de uma vez no agendamento"
            dica="Quando o cliente monta um agendamento com vários serviços, ele pode incluir o mesmo serviço repetido. Ex.: duas sessões seguidas do mesmo procedimento."
          >
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                {...register("permiteServicosRepetidos")}
              />
              Deixar repetir o mesmo serviço
            </label>
            <p className="text-xs text-gray-400">
              Desligado, cada serviço só entra uma vez por agendamento.
            </p>
          </Campo>

          <Campo
            label="Permitir atendimentos ao mesmo tempo"
            dica="O cliente pode marcar dois serviços no mesmo horário, cada um com um profissional diferente. Ex.: manicure e pedicure juntas, ou o corte de dois filhos no mesmo horário. O mesmo profissional nunca atende dois ao mesmo tempo."
          >
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                {...register("permiteAtendimentoSimultaneo")}
              />
              Deixar marcar serviços ao mesmo tempo com profissionais diferentes
            </label>
            <p className="text-xs text-gray-400">
              Desligado, o cliente não marca dois serviços no mesmo horário.
            </p>
          </Campo>

          <Campo
            label="Lembretes antes do atendimento"
            dica="Enviamos lembretes ao cliente antes do horário marcado — ajuda a reduzir faltas. Você escolhe em horas ou minutos (mínimo 10 minutos), até 3 lembretes; sem nenhum, não enviamos lembrete."
          >
            {lembretesSoLeitura ? (
              <LembretesSoLeitura
                minutos={(gerais?.lembretesMinutosAntes ?? []).map(Number)}
                travados={lembretesTravados}
                nomePlano={lembretes.nomePlanoMinimo}
              />
            ) : linhas.length === 0 ? (
              <p className="text-sm text-gray-500">
                Nenhum lembrete — o cliente não receberá aviso antes do atendimento.
              </p>
            ) : (
              <div className="space-y-2">
                {linhas.map((linha, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="number"
                      min={linha.unidade === "minutos" ? 10 : 1}
                      className={inputClass}
                      value={Number.isFinite(linha.valor) ? linha.valor : ""}
                      onChange={(e) => editarValor(i, e.target.valueAsNumber)}
                      aria-label={`Tempo do lembrete ${i + 1}`}
                    />
                    {/* Fica `<select>` nativo de propósito (core/0012): duas opções fixas. No
                        telefone o nativo abre a roda do sistema e já é acessível de fábrica —
                        trocar por combobox aqui seria regressão, não melhoria. */}
                    <select
                      className={inputClass}
                      value={linha.unidade}
                      onChange={(e) => editarUnidade(i, e.target.value as Unidade)}
                      aria-label={`Unidade do lembrete ${i + 1}`}
                    >
                      <option value="horas">horas antes</option>
                      <option value="minutos">minutos antes</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => removerLembrete(i)}
                      className="shrink-0 rounded-md px-2 py-1 text-sm text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                      aria-label={`Remover lembrete ${i + 1}`}
                    >
                      Remover
                    </button>
                  </div>
                ))}
              </div>
            )}
            {!lembretesSoLeitura && linhas.length < MAX_LEMBRETES && (
              <button
                type="button"
                onClick={adicionarLembrete}
                className="mt-2 text-sm font-medium text-primaria-600 hover:underline"
              >
                + Adicionar lembrete
              </button>
            )}
            {!lembretesSoLeitura && (
              <p className="mt-1 text-xs text-gray-400">
                Ex.: 24 horas avisa o cliente no dia anterior; some outro de 10 minutos antes
                para reforçar. Até {MAX_LEMBRETES} lembretes; sem nenhum, fica desligado.
              </p>
            )}
          </Campo>

          {/* 0032: avisos por e-mail ao DONO. Dentro do <form> geral: vão no mesmo PUT, acendem o selo de alterações
              e passam pelo modal de diff. */}
          <Campo
            label="Avisos para você por e-mail"
            dica="Mandamos um e-mail para você quando um cliente faz uma reserva ou cancela a dele. Os clientes continuam recebendo os e-mails deles normalmente."
          >
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" {...register("avisoNovaReserva")} />
              Avisar quando chegar uma nova reserva
            </label>
            <label className="mt-1 flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" {...register("avisoCancelamentoCliente")} />
              Avisar quando um cliente cancelar
            </label>
            <p className="mt-1 text-xs text-gray-400">
              Enviamos para o e-mail do dono da conta{dono && user?.email ? ` (${user.email})` : ""}. Cancelamentos
              feitos por você aqui no painel não geram aviso.
            </p>
          </Campo>

          <div className="flex justify-end">
            <Button type="submit" disabled={!isDirty || salvar.isPending}>
              Salvar
            </Button>
          </div>
        </form>
      </Card>

      {/*
        Pagamento online (core/0020; o modo de cobrança é da agendamento/0029). FORA do <Card>/<form>
        acima de propósito: tem salvar próprio (só o dono, E6), e dentro do form herdaria o destaque de
        "alterações não salvas" dos campos gerais.
      */}
      <Card className={`mt-4 ${cardAlterado ? "ring-2 ring-amber-300" : ""}`}>
        <div className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            {/* `min-w-0 flex-1`: o texto é quem cede espaço e quebra linha. */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-gray-800">Pagamento online</h3>
                {cardAlterado && (
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                    ● Alterações não salvas
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-gray-600">
                {textoCardPagamentoOnline(recebimentos?.estado)}
              </p>
            </div>
            {/*
              ⚠️ `shrink-0` NO WRAPPER, não só no link. Com ele só no link, o wrapper encolhia abaixo
              da largura do botão, e o `justify-end` fazia o botão transbordar para a ESQUERDA, por
              cima do texto (reportado pelo Augusto).
            */}
            <div className="flex shrink-0 justify-end">
              <Link
                to="/recebimentos"
                className="inline-flex items-center whitespace-nowrap rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
              >
                Ver conta de recebimento
              </Link>
            </div>
          </div>

          {cardModo.avisoSuspenso && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{cardModo.avisoSuspenso}</span>
            </div>
          )}

          {cardModo.podeEditar ? (
            <Campo
              label="Cobrar na hora do agendamento"
              dica="Desligado: o cliente paga no local. Opcional: ele escolhe pagar agora ou no local. Obrigatório: só confirma o horário pagando agora. Desligar é sempre possível."
            >
              {/* `<select>` nativo de propósito (como os lembretes): três opções fixas, e o nativo
                  deixa desabilitar uma opção só — "Desligado" fica SEMPRE habilitado (critério 3). */}
              <select
                className={inputClass}
                value={modo}
                onChange={(e) => {
                  const m = lerModo(e.target.value);
                  if (m) setModoEscolhido(m === modoAtual ? null : m);
                }}
                aria-label="Pagamento online"
              >
                {MODOS.map((m) => (
                  <option key={m} value={m} disabled={!cardModo.habilitado[m]}>
                    {ROTULO_MODO[m]}
                  </option>
                ))}
              </select>
              <p className="text-xs text-gray-500">{DESCRICAO_MODO[modo]}</p>
              {cardModo.motivoDesabilitado && (
                <p className="text-xs text-gray-500">
                  {cardModo.motivoDesabilitado}{" "}
                  <Link to="/recebimentos" className="font-medium text-primaria-600 hover:underline">
                    Ver o que falta
                  </Link>
                </p>
              )}
            </Campo>
          ) : (
            <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
              <p>
                <span className="font-medium">Modo atual:</span> {ROTULO_MODO[modoAtual]}.{" "}
                {DESCRICAO_MODO[modoAtual]}
              </p>
              <p className="mt-1">
                <span className="font-medium">Devolução quando o cliente cancela:</span>{" "}
                {rotuloPrazoReembolso(prazoAtual)}.
              </p>
              {cardModo.notaPapel && (
                <p className="mt-1 text-xs text-gray-500">{cardModo.notaPapel}</p>
              )}
            </div>
          )}

          {cardModo.podeEditar && (
            <Campo
              label="Devolução quando o cliente cancela"
              dica="Até quando o cliente que cancela uma reserva paga recebe o valor do serviço de volta. Vale o prazo que estava valendo quando ele pagou."
            >
              {/* 0030 (H1): `<select>` nativo, como o modo — opções fixas e o valor atual, se for outro. */}
              <select
                className={inputClass}
                value={prazo}
                onChange={(e) => {
                  const h = Number(e.target.value);
                  setPrazoEscolhido(h === prazoAtual ? null : h);
                }}
                aria-label="Prazo de devolução"
              >
                {opcoesPrazo.map((h) => (
                  <option key={h} value={h}>
                    {rotuloPrazoReembolso(h)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-gray-500">{explicacaoPrazoReembolso(prazo)}</p>
            </Campo>
          )}

          <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
            <p className="font-medium text-gray-800">Quanto o cliente paga</p>
            <p className="mt-1">
              O cliente paga o preço do serviço mais uma taxa de pagamento online, que cobre a
              tarifa do Stripe e 1% da SeabraTech. {SIMULACAO.texto}{" "}
              <strong>{SIMULACAO.voceRecebe}</strong>
            </p>
            <p className="mt-1 text-xs text-gray-500">{FRASE_DIFERENCA_TARIFA}</p>
            {recebimentos?.detalhes && !recebimentos.detalhes.pixAtivo && (
              <p className="mt-1 text-xs text-gray-500">{NOTA_PIX_INATIVO}</p>
            )}
          </div>

          {cardModo.podeEditar && (
            <div className="flex justify-end gap-2">
              {cardAlterado && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setModoEscolhido(null);
                    setPrazoEscolhido(null);
                  }}
                  disabled={salvarModo.isPending}
                >
                  Descartar
                </Button>
              )}
              <Button
                onClick={() => setCardPendente({ modo, prazo })}
                disabled={!cardAlterado || salvarModo.isPending}
              >
                Salvar
              </Button>
            </div>
          )}
        </div>
      </Card>

      <ConfirmarAlteracoesModal
        aberto={!!pendente}
        titulo="Confirmar configuração"
        mudancas={pendente ? diffConfig(gerais, pendente) : []}
        salvando={salvar.isPending}
        onConfirmar={confirmar}
        onCancelar={() => setPendente(null)}
      />

      <ConfirmarAlteracoesModal
        aberto={!!cardPendente}
        titulo="Confirmar pagamento online"
        mudancas={
          cardPendente
            ? [
                ...(cardPendente.modo !== modoAtual
                  ? [{ rotulo: "Pagamento online", de: ROTULO_MODO[modoAtual], para: ROTULO_MODO[cardPendente.modo] }]
                  : []),
                ...(cardPendente.prazo !== prazoAtual
                  ? [
                      {
                        rotulo: "Devolução quando o cliente cancela",
                        de: rotuloPrazoReembolso(prazoAtual),
                        para: rotuloPrazoReembolso(cardPendente.prazo)
                      }
                    ]
                  : [])
              ]
            : []
        }
        salvando={salvarModo.isPending}
        onConfirmar={confirmarModo}
        onCancelar={() => setCardPendente(null)}
      />
    </section>
  );
}
