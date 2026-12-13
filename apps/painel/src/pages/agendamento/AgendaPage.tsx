import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { Button, Combobox, Esqueleto, SeletorDia, useConfirm, type DiaSelecionavel } from "@aurea/ui";
import { useAgendamentoConfig } from "../../hooks/useAgendamentoConfig";
import { useAgora } from "../../hooks/useAgora";
import {
  descreverServicoComEscolhas,
  type FaixaDisponibilidade,
  type ItemPendenciaPagamento
} from "@aurea/contracts";
import { useProfissionais } from "../../hooks/useProfissionais";
import {
  usePendenciasPagamento,
  useReembolsoManual,
  useReservas
} from "../../hooks/useReservas";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { codigoErro, mensagemErro } from "../../lib/erros";
import {
  NOTA_REEMBOLSOS_OUTROS_PAPEIS,
  TEXTO_REEMBOLSO_NAO_ENCONTRADO,
  apresentarPendencia,
  falhaAceitaDeclaracao,
  seloContestacao,
  mensagemConfirmarDevolucao,
  reservaPaga,
  textoAvisoReembolsos,
  toastReembolsoManual
} from "../../lib/pagamentoOnline";
import { useDisponibilidade, useExpedienteGeral } from "../../hooks/useDisponibilidade";
import {
  AgendaCalendario,
  type AtendimentoBloco,
  type ColunaAgenda
} from "../../components/AgendaCalendario";
import { ReservaDetalheSheet } from "../../components/ReservaDetalheSheet";
import { CabecalhoPagina } from "../../components/CabecalhoPagina";
import { ClienteDetalheSheet } from "../../components/ClienteDetalheSheet";
import type { ClienteResumo } from "@aurea/contracts";
import { agruparFaixas, INDICE_PARA_DIA } from "../../lib/expediente";
import { corDoProfissional } from "../../lib/coresProfissional";
import { janelaParaDia, lerLinkAgenda, resolverPendente } from "../../lib/linkAgenda";
import {
  diaCivilDeData,
  diaCivilDoISO,
  horaDoISO,
  minutosDoISO
} from "../../lib/horario";
import { nomeDoCliente } from "../../lib/nomeCliente";

function inicioDoDia(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function fimDoDia(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}
const rotuloLongo = (d: Date) =>
  d.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long"
  });

/** Valor do seletor que representa "todos os profissionais" (0012) — filtro padrão. */
const TODOS = "TODOS";

/** Janela inicial da faixa de dias: alguns dias para trás (rever atendimentos) e à frente. */
const DIAS_ANTES = 7;
const DIAS_DEPOIS = 30;
/** Quantos dias cada "carregar mais" adiciona à ponta correspondente. */
const INCREMENTO_DIAS = 30;

/** Converte data civil "YYYY-MM-DD" para `Date` na meia-noite local. */
function dataCivilParaDate(chave: string): Date {
  const [y, m, d] = chave.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

/**
 * Agenda do assinante (0004/0012): vê os atendimentos de um dia navegável e abre o detalhe para
 * reagendar/adiantar ou cancelar. O filtro padrão é **Todos os profissionais** — a timeline mostra
 * uma coluna por profissional (0012). Ao escolher um profissional, volta à coluna única, com o
 * eixo de horas vindo do expediente efetivo dele; em "Todos", o fundo usa o expediente geral e o
 * eixo cobre a união com todos os atendimentos (nada é recortado).
 */
export function AgendaPage() {
  const profissionais = useProfissionais();
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const [profId, setProfId] = useState<string>(TODOS);
  // 0032: link do aviso por e-mail (`?dia=&reserva=`). Lido UMA vez, nos inicializadores — a primeira busca já é
  // a janela certa (sem piscar nem buscar duas vezes) e o StrictMode não o perde ao limpar a URL.
  const [searchParams, setSearchParams] = useSearchParams();
  const [link] = useState(() => lerLinkAgenda(searchParams, new Date()));
  const [dia, setDia] = useState<Date>(() =>
    inicioDoDia(link.dia ? dataCivilParaDate(link.dia) : new Date())
  );
  const [reservaSelId, setReservaSelId] = useState<string | null>(null);
  // 0047 (P3): o detalhe do cliente aberto pelo "Ver cliente". O resumo fica depois de fechar, para a animação de saída.
  const [clienteSel, setClienteSel] = useState<ClienteResumo | null>(null);
  const [clienteAberto, setClienteAberto] = useState(false);
  const [pendenteId, setPendenteId] = useState<string | null>(link.reservaId ?? null);

  const todos = profId === TODOS;
  const profObj = todos
    ? null
    : profissionais.data?.find((p) => p.id === profId) ?? null;

  // Janela da faixa: consulta as reservas de todos os dias visíveis de uma vez, para marcar
  // na faixa quais têm atendimento. "Carregar mais" estende as pontas. O dia selecionado só
  // filtra a timeline (abaixo) — não dispara nova consulta.
  const [janelaInicial] = useState(() =>
    link.dia
      ? janelaParaDia(link.dia, new Date(), { diasAntes: DIAS_ANTES, diasDepois: DIAS_DEPOIS })
      : { diasAntes: DIAS_ANTES, diasDepois: DIAS_DEPOIS }
  );
  const [diasAntes, setDiasAntes] = useState(janelaInicial.diasAntes);
  const [diasDepois, setDiasDepois] = useState(janelaInicial.diasDepois);
  const faixaInicio = useMemo(() => {
    const h = inicioDoDia(new Date());
    h.setDate(h.getDate() - diasAntes);
    return h;
  }, [diasAntes]);
  const faixaFim = useMemo(() => {
    const h = inicioDoDia(new Date());
    h.setDate(h.getDate() + diasDepois);
    return h;
  }, [diasDepois]);

  const reservas = useReservas({
    de: faixaInicio.toISOString(),
    ate: fimDoDia(faixaFim).toISOString(),
    profissionalId: todos ? undefined : profId
  });

  // Expediente para o eixo/fundo de horas:
  //  - "Todos": expediente GERAL do estabelecimento (evita N consultas). A união com os
  //    atendimentos reais garante que nada seja recortado.
  //  - um profissional: geral se ele segue o geral; específico caso contrário.
  const geral = useExpedienteGeral();
  const especifico = useDisponibilidade(
    !todos && profObj && !profObj.segueExpedienteGeral ? profId : null
  );
  const faixas: FaixaDisponibilidade[] =
    (todos
      ? geral.data
      : profObj?.segueExpedienteGeral
        ? geral.data
        : especifico.data) ?? [];

  const turnos = useMemo(() => {
    const porDia = agruparFaixas(faixas);
    return porDia[INDICE_PARA_DIA[dia.getDay()]!];
  }, [faixas, dia]);

  const diaCivil = diaCivilDeData(dia);

  // core/0048 (C12): o "agora" no fuso do ESTABELECIMENTO (os blocos estão na hora dele, não na do aparelho). A config
  // já é lida por todos os papéis (o `ReagendarPicker` também a usa). Sem ela, nem linha nem "hoje" na faixa.
  const { data: config } = useAgendamentoConfig();
  const agora = useAgora(config?.timezone);
  const agoraDoDia = agora && agora.dia === diaCivil ? agora.minutos : null;

  // core/0048 (C13): a direção da troca de dia anima a grade (depois ⇒ da direita; antes ⇒ da esquerda).
  const [direcao, setDirecao] = useState<1 | -1 | 0>(0);
  function irParaDia(novo: Date) {
    const chaveNova = diaCivilDeData(novo);
    setDirecao(chaveNova > diaCivil ? 1 : chaveNova < diaCivil ? -1 : 0);
    setDia(novo);
  }
  // "Hoje" vai para o dia do estabelecimento, como a linha e a faixa; sem fuso conhecido, o do aparelho (como antes).
  const hojeData = agora ? dataCivilParaDate(agora.dia) : new Date();

  // Colunas da timeline: um profissional por coluna. Agrupa POR ITEM (uma reserva com serviços de
  // profissionais diferentes — carrinho 0009 — espalha-se por colunas). Em um profissional, filtra
  // só os itens dele (pode resultar em 0 colunas se ele não tem atendimento no dia).
  const colunas: ColunaAgenda[] = useMemo(() => {
    const mapa = new Map<string, { nome: string; atendimentos: AtendimentoBloco[] }>();
    // Em "Todos", toda a equipe ativa tem coluna mesmo sem atendimento no dia — senão, num dia
    // em que só um profissional atende, a timeline cai para coluna única e os nomes somem.
    if (todos)
      for (const p of profissionais.data ?? [])
        if (p.ativo) mapa.set(p.id, { nome: p.nome, atendimentos: [] });
    for (const r of reservas.data ?? []) {
      for (const item of r.itens) {
        if (!todos && item.profissional.id !== profId) continue;
        if (diaCivilDoISO(item.inicio) !== diaCivil) continue;
        const bloco: AtendimentoBloco = {
          reservaId: r.id,
          itemId: item.id,
          inicioMin: minutosDoISO(item.inicio),
          fimMin: minutosDoISO(item.fim),
          // 0046: reserva com os dados do cliente eliminados.
          titulo: r.clienteRemovido === true ? "Cliente removido" : (nomeDoCliente(r.consumidor?.nome) ?? "Cliente"),
          // 0025: com a escolha do cliente — "Pintar (Cor: Loiro)".
          sub: descreverServicoComEscolhas(item.servico.nome, item.escolhas, { comObservacao: true }),
          horaLabel: `${horaDoISO(item.inicio)}–${horaDoISO(item.fim)}`,
          // 0029: `?.` porque `listarReservas` é cast (não parse zod) — api antiga não manda o campo.
          pago: reservaPaga(r.pagamento),
          // 0030: selo "Contestado" (todos os papéis), enquanto a contestação está aberta.
          contestado: seloContestacao(r.pagamento?.contestacao) !== null,
          // 0043: cartão esmaecido com "Falta". `=== true`: api antiga não manda o campo (cast, não parse).
          falta: r.falta === true
        };
        const atual = mapa.get(item.profissional.id);
        if (atual) atual.atendimentos.push(bloco);
        else
          mapa.set(item.profissional.id, {
            nome: item.profissional.nome,
            atendimentos: [bloco]
          });
      }
    }

    // Ordena as colunas pela ordem de `profissionais.data`; id fora da lista (ex.: profissional
    // removido com reserva histórica) vai para o fim, desempatando pelo nome.
    const ordem = (id: string) => {
      const i = profissionais.data?.findIndex((p) => p.id === id) ?? -1;
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...mapa.entries()]
      .map(([profissionalId, v]) => ({
        profissionalId,
        profissionalNome: v.nome,
        acento: corDoProfissional(profissionalId),
        atendimentos: v.atendimentos.sort((a, b) => a.inicioMin - b.inicioMin)
      }))
      .sort((a, b) => {
        const oa = ordem(a.profissionalId);
        const ob = ordem(b.profissionalId);
        if (oa !== ob) return oa - ob;
        return a.profissionalNome.localeCompare(b.profissionalNome);
      });
  }, [reservas.data, todos, profId, diaCivil, profissionais.data]);

  // Dias da faixa (Calendly): marca os que têm atendimento na janela. Em "Todos", conta qualquer
  // profissional; com um selecionado, só ele.
  const diasFaixa: DiaSelecionavel[] = useMemo(() => {
    const comAtendimento = new Set<string>();
    for (const r of reservas.data ?? []) {
      for (const item of r.itens) {
        if (!todos && item.profissional.id !== profId) continue;
        comAtendimento.add(diaCivilDoISO(item.inicio));
      }
    }
    const out: DiaSelecionavel[] = [];
    let mesAnterior = "";
    const cursor = new Date(faixaInicio);
    const fmt = (opts: Intl.DateTimeFormatOptions) =>
      cursor.toLocaleDateString("pt-BR", opts).replace(".", "");
    while (cursor <= faixaFim) {
      const chave = diaCivilDeData(cursor);
      const mes = fmt({ month: "short" });
      const mostrarMes = mes !== mesAnterior;
      mesAnterior = mes;
      out.push({
        chave,
        diaSemana: fmt({ weekday: "short" }),
        diaMes: String(cursor.getDate()).padStart(2, "0"),
        ...(mostrarMes ? { mes } : {}),
        marcado: comAtendimento.has(chave),
        // core/0048 (#226): o hoje do ESTABELECIMENTO (o mesmo da linha do agora).
        hoje: chave === agora?.dia
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }, [reservas.data, todos, profId, faixaInicio, faixaFim, agora?.dia]);

  const reservaSel = reservas.data?.find((r) => r.id === reservaSelId) ?? null;

  // 0032: os parâmetros do link saem da URL depois de lidos (recarregar não reabre o detalhe).
  useEffect(() => {
    if (!searchParams.has("dia") && !searchParams.has("reserva")) return;
    setSearchParams(
      (atual) => {
        const proximo = new URLSearchParams(atual);
        proximo.delete("dia");
        proximo.delete("reserva");
        return proximo;
      },
      { replace: true }
    );
    // Só na montagem, de propósito: limpar é uma vez; o link já foi lido nos inicializadores.
  }, []);

  // 0032: abre o detalhe da reserva do link na PRIMEIRA resposta da janela, e só nela. O dia segue o 1º item
  // (a reserva pode ter sido reagendada depois do e-mail).
  useEffect(() => {
    if (!pendenteId) return;
    const decisao = resolverPendente(pendenteId, reservas.data, reservas.isFetching);
    if (decisao === "esperar") return;
    if (decisao === "abrir") {
      const r = reservas.data!.find((x) => x.id === pendenteId)!;
      setDirecao(0);
      setDia(inicioDoDia(dataCivilParaDate(diaCivilDoISO(r.itens[0]!.inicio))));
      setReservaSelId(pendenteId);
    }
    setPendenteId(null);
  }, [pendenteId, reservas.data, reservas.isFetching]);

  return (
    <div className="space-y-4">
      <CabecalhoPagina
        titulo="Agenda"
        subtitulo="Toque num atendimento para reagendar, cancelar ou ver o cliente."
        acoes={
          // 0030: no celular a barra de baixo não tem lugar para "Pagamentos"; o dono chega por aqui.
          dono && (
            <Link
              to="/agendamento/pagamentos"
              className="inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-forma-botao border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 sm:hidden"
            >
              Pagamentos
            </Link>
          )
        }
      />

      <AvisoReembolsosComFalha />

      {/* Seletor de profissional (padrão: Todos) */}
      <div>
        <label htmlFor="agenda-profissional" className="mb-1 block text-xs font-medium text-gray-500">
          Profissional
        </label>
        <Combobox
          id="agenda-profissional"
          opcoes={[
            { chave: TODOS, rotulo: "Todos os profissionais" },
            ...(profissionais.data ?? []).map((p) => ({
              chave: p.id,
              rotulo: p.nome
            }))
          ]}
          selecionado={profId}
          onSelecionar={setProfId}
          variante="telaCheia"
          // A classe é a MESMA de antes (core/0012): esta tela nunca usou o `inputClass`, e o
          // critério é "sem regressão visual", não "unificar o design". O anel de foco vem do
          // próprio Combobox — num `<select>` quem o pintava era o navegador.
          className="h-11 w-full rounded-forma-sm border border-gray-300 bg-white px-3 text-sm"
          desabilitado={!profissionais.data?.length}
          carregando={profissionais.isLoading}
          rotuloAcessivel="Profissional"
          textoVazio="Cadastre um profissional primeiro."
          textoSemResultado="Nenhum profissional encontrado."
        />
      </div>

      {/* Navegação de dia (faixa estilo Calendly) */}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-[15px] font-semibold capitalize text-gray-900">{rotuloLongo(dia)}</p>
          <button
            type="button"
            onClick={() => irParaDia(inicioDoDia(hojeData))}
            className="-my-2 shrink-0 px-2 py-2 text-sm font-semibold text-primaria-700 hover:underline"
          >
            Hoje
          </button>
        </div>
        <SeletorDia
          dias={diasFaixa}
          selecionado={diaCivilDeData(dia)}
          onSelecionar={(chave) => irParaDia(inicioDoDia(dataCivilParaDate(chave)))}
          onCarregarInicio={() => setDiasAntes((n) => n + INCREMENTO_DIAS)}
          onCarregarFim={() => setDiasDepois((n) => n + INCREMENTO_DIAS)}
          carregando={reservas.isFetching}
          visual="novo"
        />
      </div>

      {/* core/0048 (C13): esqueleto com a altura da grade enquanto a agenda carrega (primeira vez ou outro profissional). */}
      {profissionais.isLoading || (profissionais.data?.length && reservas.isLoading) ? (
        <Esqueleto linhas={1} altura={420} rotulo="Carregando agenda…" />
      ) : !profissionais.data?.length ? (
        // agendamento/0054: o aviso leva direto a Profissionais (criar profissional não exige ser o dono).
        <div className="py-8 text-center text-sm">
          <p className="text-gray-400">Cadastre um profissional para ver a agenda.</p>
          <Link to="/agendamento/profissionais" className="mt-2 inline-block font-medium text-primaria-600 hover:underline">
            Cadastrar profissional
          </Link>
        </div>
      ) : (
        <AgendaCalendario
          colunas={colunas}
          turnos={turnos}
          onSelecionar={(reservaId) => setReservaSelId(reservaId)}
          agora={agoraDoDia}
          rotuloDia={rotuloLongo(dia)}
          chaveDia={diaCivil}
          direcao={direcao}
        />
      )}

      <ReservaDetalheSheet
        reserva={reservaSel}
        aberto={!!reservaSel}
        onFechar={() => setReservaSelId(null)}
        onVerCliente={(cliente) => {
          // Troca de tela: fecha a reserva e abre o cliente (C4) — não empilha.
          setReservaSelId(null);
          setClienteSel(cliente);
          setClienteAberto(true);
        }}
      />
      {/* 0047: IRMÃO do sheet da reserva e depois dele no DOM (o `BottomSheet` não usa portal). */}
      <ClienteDetalheSheet
        cliente={clienteSel}
        aberto={clienteAberto}
        onFechar={() => setClienteAberto(false)}
        onEliminado={() => setClienteAberto(false)}
      />
    </div>
  );
}

/**
 * Reembolsos que o Stripe não conseguiu fazer (agendamento/0029, critério 22). Some quando não há
 * nenhum. A contagem é para todos os papéis; a LISTA e o "Já devolvi pelo Stripe", só para o dono (a
 * api já manda `itens: []` para os outros — a tela só não oferece o que seria recusado).
 */
function AvisoReembolsosComFalha() {
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const { data } = usePendenciasPagamento();
  const reembolsoManual = useReembolsoManual();
  const confirmar = useConfirm();
  const toast = useToast();
  const [aberto, setAberto] = useState(false);

  const total = data?.reembolsosComFalha ?? 0;
  if (total === 0) return null;
  const itens = data?.itens ?? [];

  async function jaDevolvi(item: ItemPendenciaPagamento) {
    const ok = await confirmar({
      titulo: "Já devolveu pelo Stripe?",
      mensagem: mensagemConfirmarDevolucao(item),
      textoConfirmar: "Já devolvi",
      textoCancelar: "Voltar"
    });
    if (!ok) return;
    try {
      const { reembolsoConferido } = await reembolsoManual.mutateAsync(item.sessaoId);
      toast.sucesso(toastReembolsoManual(reembolsoConferido));
    } catch (e) {
      toast.erro(
        codigoErro(e) === "REEMBOLSO_NAO_ENCONTRADO" ? TEXTO_REEMBOLSO_NAO_ENCONTRADO : mensagemErro(e)
      );
    }
  }

  return (
    <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{textoAvisoReembolsos(total)}</p>
          {dono ? (
            <p className="mt-0.5 text-xs">
              O cliente pagou online e o Stripe não conseguiu devolver o valor. Faça a devolução pelo
              seu painel do Stripe e marque aqui.
            </p>
          ) : (
            <p className="mt-0.5 text-xs">{NOTA_REEMBOLSOS_OUTROS_PAPEIS}</p>
          )}
        </div>
        {dono && itens.length > 0 && (
          <button
            type="button"
            onClick={() => setAberto((a) => !a)}
            className="shrink-0 text-xs font-medium underline"
            aria-expanded={aberto}
          >
            {aberto ? "Fechar" : "Ver lista"}
          </button>
        )}
      </div>

      {dono && aberto && (
        <ul className="mt-3 space-y-2">
          {itens.map((item) => {
            const a = apresentarPendencia(item);
            return (
              <li key={item.sessaoId} className="rounded-md border border-amber-200 bg-white p-2.5 text-gray-800">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{a.cliente}</p>
                    <p className="text-xs text-gray-500">
                      {a.quando} · {a.valor}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-600">{a.motivo}</p>
                  </div>
                  {/* 0030: a falha por contestação espera a disputa — sem "já devolvi" (rodada 2 do guard). */}
                  {falhaAceitaDeclaracao(item.motivo) && (
                    <div className="flex shrink-0 justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={reembolsoManual.isPending}
                        onClick={() => jaDevolvi(item)}
                      >
                        Já devolvi pelo Stripe
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
          {total > itens.length && (
            <li className="text-xs">
              Mostrando os {itens.length} mais recentes de {total}.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
