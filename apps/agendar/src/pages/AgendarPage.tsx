import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AnelTempo,
  Button,
  Esqueleto,
  fundoEhCapa,
  ProgressoPassos,
  restanteAte,
  SeletorHorario,
  useConfirm
} from "@aurea/ui";
import {
  agoraNoFuso,
  artigoDefinido,
  descreverServicoComEscolhas,
  MAX_ITENS_CARRINHO,
  nenhum,
  outro,
  porQuantidade,
  possessivo
} from "@aurea/contracts";
import {
  type DadosConsumidor,
  type Escolha,
  type MeioPagamento,
  type OfertaPagamento,
  type ObservacaoEscolhida,
  type ProfissionalPublico,
  type ServicoPublico
} from "@aurea/contracts";
import {
  useCriarHold,
  useConfirmarReserva,
  useIniciarPagamento,
  usePagarNoLocal,
  usePersonalizacao,
  useProfissionais,
  useServicos,
  useSlots
} from "../hooks/useAgendamento";
import { TelefoneInput } from "../components/TelefoneInput";
import { EntrarSheet } from "../components/EntrarSheet";
import { useSair, useSessaoConsumidor } from "../hooks/useConsumidor";
import { usePersonalizacaoTenant } from "../contexts/PersonalizacaoContext";
import { AgendamentoIndisponivel } from "../components/AgendamentoIndisponivel";
import {
  capitalizar,
  codigoErro,
  diaLongo,
  horaLocalISO,
  mensagemDeErro,
  reais
} from "../lib/format";
import { slotsParaCalendario } from "../lib/slotsParaCalendario";
import { itemQueColide } from "../lib/carrinho";
import {
  alternarOpcao,
  ehErroDeOpcao,
  itemDoErroDeOpcao,
  mudancasNaEscolha,
  escolhasDoItem,
  observacoesDoItem,
  tiposDoServico,
  totaisDoItem,
  type TextosObservacao
} from "../lib/escolhas";
import { validarDadosConsumidor } from "../lib/validarDadosConsumidor";
import { confirmarSair } from "../lib/sairTodos";
import { BOTAO_TEXTO_IOS, BOTAO_TEXTO_IOS_CAPA, Chevron } from "../components/VoltarIOS";
import { CabecalhoMarca } from "../components/fluxo/CabecalhoMarca";
import {
  contaComoTentativa,
  linhaValores,
  textoRegraDevolucao,
  noLocalCaiNoConfirmar,
  nomeMeio,
  opcoesDisponiveis,
  preSelecao,
  rotaPagarNoLocal,
  saidasDoErroAoPagar,
  textoBotaoPagar,
  type EscolhaPagamento,
  type SaidasErroPagamento
} from "../lib/pagamento";
import { apagarPendente, gravarPendente, lerPendente } from "../lib/pagamentoPendente";
import { RECEM_CONFIRMADA } from "../lib/origemReserva";
import { CAMPO, CARTAO, CARTAO_TOCAVEL } from "../components/fluxo/estilo";
import {
  AvisoErro,
  BarraCarrinho,
  Carregando,
  ErroBusca,
  ItemCarrinho as ItemDoCarrinho,
  ListaMudancas,
  OpcoesMudaram,
  PassoOpcoes,
  Secao,
  TransicaoPasso,
  Vazio
} from "../components/fluxo";
import {
  ehPassoDeEscolha,
  prefereMenosMovimento,
  segmentoDoPasso,
  type Direcao,
  type PassoFluxo
} from "../lib/fluxo";

type Passo = PassoFluxo;

/** O prazo do hold que a api dá (5 min, `CriarHoldService`): só para o anel desenhar a fração. */
const PRAZO_HOLD_MS = 5 * 60 * 1000;

/** Iniciais de um nome, para o círculo do profissional (o cadastro não tem foto). */
function iniciais(nome: string): string {
  return nome
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}


/** Um serviço já adicionado ao carrinho: serviço + profissional + horário escolhidos. */
interface ItemCarrinho {
  servico: ServicoPublico;
  profissional: ProfissionalPublico;
  inicio: string; // ISO com offset do fuso do tenant
  /** Fim do SLOT, como o servidor mandou (0022): exibição e colisão sem conta de hora local. */
  fim: string;
  /** Ids das opções escolhidas (0025) — é SÓ isto que vai para o hold. */
  opcoes: string[];
  /** O que o cliente escreveu nas opções com observação ligada (0025, C13). Vai no hold. */
  observacoes: ObservacaoEscolhida[];
  /** A escolha para exibir, na ordem do servidor. */
  escolhas: Escolha[];
  /**
   * Valor e duração do item com os acréscimos (exibição antes do hold; o servidor recalcula). 0044: com o preço do
   * HORÁRIO escolhido — dois horários do mesmo serviço podem ter preços diferentes.
   */
  valorCentavos: number;
  /** 0044: o preço cheio quando o horário estava em promoção; `null` sem promoção. */
  valorCheioCentavos: number | null;
  duracaoMin: number;
}

/** Hold do carrinho inteiro (uma reserva, um segredo). */
interface HoldCarrinho {
  reservaId: string;
  segredoHold: string;
  /**
   * Oferta de pagamento online do hold (0029), calculada no servidor. `null` = fluxo de hoje, sem
   * nenhuma mudança visível. Só para EXIBIR: o servidor recalcula em toda ação.
   */
  oferta: OfertaPagamento | null;
  /**
   * 0044: o total GRAVADO pelo servidor. É o que o resumo mostra: se a promoção mudou entre ver o horário e reservar,
   * vale este. `null` = api anterior à 0044 (usa a conta do carrinho).
   */
  valorTotalCentavos: number | null;
  /**
   * core/0047: o prazo do hold, como a api mandou (`HoldCriado.expiraEm`). Só para o anel do tempo — a resposta não
   * passa por parse, então é tratado como `unknown` lá, e quem decide se expirou é o servidor.
   */
  expiraEm: string | null;
}

/** O caminho da tela de retorno do pagamento (0029). */
const caminhoRetorno = (slug: string, reservaId: string) =>
  `/${encodeURIComponent(slug)}/pagamento/${encodeURIComponent(reservaId)}`;

/**
 * Fluxo público de agendamento com CARRINHO (0009), mobile-first: para cada item, serviço →
 * profissional → horário; depois "adicionar outro" ou "finalizar". O hold do carrinho inteiro
 * nasce no finalizar; então dados (nome/contato) → confirmar. Trata 429/4xx com mensagens claras.
 */
export function AgendarPage() {
  const { tenantSlug = "" } = useParams();
  // core/0048 (R7): a mesma query do `TemaTenant` (mesma chave, sem requisição nova), só para saber se a marca já
  // chegou — enquanto não, o lugar do cabeçalho é um esqueleto (sem nascer em cartão e pular para a faixa da Capa).
  const marcaCarregando = usePersonalizacao(tenantSlug).isPending;
  const navigate = useNavigate();
  const { rotulos, nome, servicoGenero, profissionalGenero, logoUrl, permiteAtendimentoSimultaneo, iconePreset } =
    usePersonalizacaoTenant();
  // 0049 (AJ-7): `=== true` — a resposta não passa por parse; sem o campo (api anterior), vale o lado estrito (0022).
  const permiteSimultaneo = permiteAtendimentoSimultaneo === true;

  const [passo, setPasso] = useState<Passo>("servico");
  // core/0047: a direção da última troca de passo (a animação entra pela direita ao avançar, pela esquerda ao voltar).
  const [direcao, setDirecao] = useState<Direcao>(1);
  /** Troca de passo com a direção EXPLÍCITA de quem chama — a ordem dos passos não diz se é avanço (crítica 5). */
  function irPara(proximo: Passo, dir: Direcao) {
    setDirecao(dir);
    setPasso(proximo);
  }
  // core/0047: o horário tocado se preenche e pulsa antes de o item entrar no carrinho.
  const [horarioEscolhido, setHorarioEscolhido] = useState<string | null>(null);
  // core/0047: cada recusa da validação dos dados treme o aviso de novo (a `key` troca).
  const [tentativaDados, setTentativaDados] = useState(0);
  // core/0047: o item aberto na revisão (um por vez).
  const [itemAberto, setItemAberto] = useState<ItemCarrinho | null>(null);
  const [itens, setItens] = useState<ItemCarrinho[]>([]);
  // Rascunho do item em montagem (não faz parte do carrinho até escolher o horário).
  const [servico, setServico] = useState<ServicoPublico | null>(null);
  const [profissional, setProfissional] = useState<ProfissionalPublico | null>(null);
  // 0025: as opções escolhidas para o serviço do rascunho (ids).
  const [opcoes, setOpcoes] = useState<string[]>([]);
  // 0025 (C13): o texto de cada opção com observação ligada, por id da opção.
  const [textos, setTextos] = useState<TextosObservacao>({});
  const [hold, setHold] = useState<HoldCarrinho | null>(null);
  const [diaSelecionado, setDiaSelecionado] = useState<string | null>(null);
  const [telefone, setTelefone] = useState<string | null>(null); // E.164 quando válido
  const [honeypot, setHoneypot] = useState(""); // anti-bot: humanos deixam vazio
  const [erro, setErro] = useState<string | null>(null);
  // 0052 (#125): o item que o hold recusou por opção. A REFERÊNCIA do item, não o índice (apontaria outro depois de um
  // Remover) nem `servico.id`+`inicio` (não é única: serviço repetido no mesmo instante com dois profissionais).
  const [itemInvalido, setItemInvalido] = useState<ItemCarrinho | null>(null);
  // 0052 (D5): depois de uma recusa por opção, TODO item do carrinho compara a escolha com a lista recarregada e diz o
  // que mudou. Liga na recusa; desliga quando um hold passa.
  const [revisarOpcoes, setRevisarOpcoes] = useState(false);
  const [entrarAberto, setEntrarAberto] = useState(false);
  // 0029 — pagamento online. A escolha começa pela pré-seleção da oferta (nenhuma no opcional).
  const [escolhaPagamento, setEscolhaPagamento] = useState<EscolhaPagamento | null>(null);
  // Meios que o servidor tirou no meio do caminho (`MEIO_INDISPONIVEL`).
  const [meiosIndisponiveis, setMeiosIndisponiveis] = useState<MeioPagamento[]>([]);
  // As saídas de um erro ao pagar (tentar de novo / pagar no local / recomeçar), pela tabela de `lib/pagamento`.
  const [saidas, setSaidas] = useState<SaidasErroPagamento | null>(null);
  // A última ação de pagamento, para o "Tentar de novo" repetir a mesma.
  const [ultimaAcao, setUltimaAcao] = useState<EscolhaPagamento | null>(null);
  // Já houve uma ida ao pagamento que passou da validação? Daí em diante, "pagar no local" é o `no-local`
  // (pode haver pagamento no servidor, e o `/confirmar` recusaria). Ref: é lido no mesmo clique que o grava.
  const tentouPagar = useRef(false);
  // Os dados validados do último envio, em MEMÓRIA (nunca no storage): o fallback do `no-local` para o
  // `/confirmar` e o "Tentar de novo" precisam deles.
  const dadosEmMemoria = useRef<DadosConsumidor | null>(null);
  // Um pagamento desta aba que ficou para trás (a pessoa voltou sem concluir): lido UMA vez, ao montar.
  const [pendente] = useState(() => lerPendente(tenantSlug));
  // 0023: a sessão do consumidor NESTE estabelecimento (opcional). `null` = anônimo, como sempre.
  const sessao = useSessaoConsumidor(tenantSlug).data?.consumidor ?? null;
  const sair = useSair(tenantSlug);
  const confirmarDialogo = useConfirm();
  // 0024: "Minhas reservas" navega para outra tela — desmonta esta, e o carrinho e o hold vivem só
  // em `useState`. Com qualquer um dos dois em andamento o link some (a classe do A2 da 0023):
  // voltando, o próprio hold ainda bloquearia o horário ("sendo reservado por outra pessoa").
  const podeIrParaMinhasReservas = itens.length === 0 && !hold;

  const servicos = useServicos(tenantSlug);
  const profissionais = useProfissionais(tenantSlug, servico?.id);
  const slots = useSlots(tenantSlug, profissional?.id, servico?.id, opcoes);
  const qc = useQueryClient();
  const tiposDoRascunho = tiposDoServico(servico);
  // 0025: a escolha deixou de valer no servidor (o lojista mudou os tipos no meio). Os horários
  // não se consertam tentando de novo — 4xx é permanente —, então a tela manda escolher de novo.
  const slotsComOpcaoInvalida = ehErroDeOpcao(codigoErro(slots.error));
  // 0052 (D5): a recusa no passo de horário também recarrega os serviços — é com a lista nova que a tela diz o que mudou.
  useEffect(() => {
    if (slotsComOpcaoInvalida) void qc.invalidateQueries({ queryKey: ["servicos", tenantSlug] });
  }, [slotsComOpcaoInvalida, qc, tenantSlug]);
  /** 0052 (D5): o serviço como está AGORA na lista pública (`undefined` se saiu dela). */
  const servicoAtual = (id: string) => servicos.data?.find((s) => s.id === id);
  const calendario = useMemo(
    // core/0048 (#226): o "hoje" da faixa no fuso do tenant (o da resposta). Fica com o valor da consulta.
    () => (slots.data ? slotsParaCalendario(slots.data, agoraNoFuso(slots.data.timezone)?.dia) : null),
    [slots.data]
  );
  // Dia efetivo: o escolhido (se ainda válido na resposta atual) ou o 1º com horário.
  const diaAtivo = useMemo(() => {
    if (!calendario) return null;
    const valido =
      diaSelecionado != null &&
      calendario.dias.some((d) => d.chave === diaSelecionado && (d.selecionavel ?? true));
    return valido ? diaSelecionado : calendario.primeiroDisponivel;
  }, [calendario, diaSelecionado]);
  // 0022 + 0049: os horários do dia ativo, com os que colidem com o carrinho APAGADOS. Por padrão uma pessoa não está
  // em dois lugares, então vale para qualquer profissional; com a opção do estabelecimento, só o MESMO profissional
  // do passo apaga. O servidor recusa do mesmo jeito.
  const horariosDoDia = useMemo(() => {
    if (!calendario || !diaAtivo) return [];
    return (calendario.horariosPorDia[diaAtivo] ?? []).map((h) => {
      const fim = calendario.fimPorInicio[h.chave];
      const colide =
        fim && profissional
          ? itemQueColide({ inicio: h.chave, fim, profissional }, itens, permiteSimultaneo)
          : undefined;
      // 0044: o horário em promoção mostra o preço com desconto e o cheio riscado (só valores, vindos do servidor).
      const promo = calendario.promocaoPorInicio[h.chave];
      const comPreco = promo
        ? {
            ...h,
            detalhe: (
              <>
                <span className="font-semibold text-green-700">{reais(promo.valorCentavos)}</span>{" "}
                <s className="text-gray-400">{reais(promo.valorCheioCentavos)}</s>
              </>
            )
          }
        : h;
      return colide
        ? { ...comPreco, desabilitado: true, titulo: `Você já tem ${colide.servico.nome} nesse horário` }
        : comPreco;
    });
  }, [calendario, diaAtivo, itens, profissional, permiteSimultaneo]);
  const algumApagado = horariosDoDia.some((h) => h.desabilitado);
  const criarHold = useCriarHold(tenantSlug);

  /**
   * Estabelecimento sem acesso ao módulo (0004) — a API devolve 402 em todo o catálogo.
   *
   * ⚠️ **O 402 é detectado aqui e o 404 no `TemaTenant` (0018), e a assimetria é deliberada.**
   * O portão de entitlement não é o mesmo nas duas rotas: a página de token passa por
   * `comCarveOut` (`publicRoutes.ts:141`) e segue viva no `402` por até 90 dias, então um guard
   * de `402` no `TemaTenant` derrubaria a tela de quem só quer consultar a reserva que já tem.
   * O `withTenant`, ao contrário, roda antes de tudo (`publicRoutes.ts:54`) e devolve `404` nas
   * **duas** rotas igualmente — logo o guard daquele cabe no lugar que cobre as duas de uma vez.
   */
  const semAcesso = codigoErro(servicos.error) === "ENTITLEMENT_REQUIRED";
  const confirmar = useConfirmarReserva(tenantSlug);
  const iniciarPagamento = useIniciarPagamento(tenantSlug);
  const pagarNoLocal = usePagarNoLocal(tenantSlug);
  const enviando = confirmar.isPending || iniciarPagamento.isPending || pagarNoLocal.isPending;

  // 0025: com os acréscimos das opções de cada item.
  const totalValor = itens.reduce((s, i) => s + i.valorCentavos, 0);
  const totalDuracao = itens.reduce((s, i) => s + i.duracaoMin, 0);
  // 0044 (R-1): depois do hold, o total é o do SERVIDOR; se difere da conta do carrinho, a tela avisa.
  const totalReservado = hold?.valorTotalCentavos ?? totalValor;
  const precoAtualizado = hold?.valorTotalCentavos != null && hold.valorTotalCentavos !== totalValor;
  const cheio = itens.length >= MAX_ITENS_CARRINHO;

  /** Adiciona o rascunho (serviço+profissional+horário) ao carrinho e volta ao resumo. */
  function adicionarItem(inicio: string) {
    if (!servico || !profissional) return;
    const fim = calendario?.fimPorInicio[inicio];
    if (!fim) return;
    // Defesa no clique (0022): a grade não dispara para horário apagado, mas a regra mora aqui.
    const colide = itemQueColide({ inicio, fim, profissional }, itens, permiteSimultaneo);
    if (colide) {
      setErro(`Você já tem ${colide.servico.nome} nesse horário.`);
      return;
    }
    const totais = totaisDoItem(servico, opcoes);
    // 0044: o preço do horário escolhido (o servidor recalcula no hold; o resumo mostra o dele).
    const promo = calendario?.promocaoPorInicio[inicio];
    setItens((atual) => [
      ...atual,
      {
        servico,
        profissional,
        inicio,
        fim,
        opcoes,
        observacoes: observacoesDoItem(tiposDoServico(servico), opcoes, textos),
        escolhas: escolhasDoItem(tiposDoServico(servico), opcoes, textos),
        ...totais,
        valorCentavos: promo?.valorCentavos ?? totais.valorCentavos,
        valorCheioCentavos: promo ? promo.valorCheioCentavos : null
      }
    ]);
    setServico(null);
    setProfissional(null);
    setOpcoes([]);
    setTextos({});
    setDiaSelecionado(null);
    setErro(null);
    setItemInvalido(null);
    setHorarioEscolhido(null);
    irPara("carrinho", 1);
  }

  /** core/0047: o horário pulsa primeiro; o item entra depois (na hora, com menos movimento). */
  function escolherHorario(inicio: string) {
    if (horarioEscolhido) return; // um toque só
    setHorarioEscolhido(inicio);
    window.setTimeout(() => adicionarItem(inicio), prefereMenosMovimento() ? 0 : 240);
  }

  function removerItem(indice: number) {
    setItens((atual) => atual.filter((_, i) => i !== indice));
    setItemInvalido(null);
  }

  /** 0052 (#125): tira o item marcado e volta à escolha do serviço, com a lista recarregada (os outros itens ficam). */
  function refazerItem(item: ItemCarrinho) {
    setItens((atual) => atual.filter((i) => i !== item));
    setItemInvalido(null);
    escolherDeNovo();
  }

  /** Começa a montar OUTRO item (preserva o carrinho; reseta só o rascunho). */
  function adicionarOutro() {
    setServico(null);
    setProfissional(null);
    setOpcoes([]);
    setTextos({});
    setErro(null);
    irPara("servico", 1);
  }

  /** Fecha o carrinho: cria o hold de TODOS os itens (uma reserva) e vai para os dados. */
  async function finalizar() {
    if (itens.length === 0) return;
    setErro(null);
    setItemInvalido(null);
    try {
      const r = await criarHold.mutateAsync({
        itens: itens.map((i) => ({
          profissionalId: i.profissional.id,
          servicoId: i.servico.id,
          inicio: i.inicio,
          opcoes: i.opcoes,
          observacoes: i.observacoes
        })),
        website: honeypot || undefined
      });
      // 0029: `?? null` — uma api anterior à 0029 não manda o campo, e o fluxo segue o de hoje.
      const oferta = r.pagamento ?? null;
      setHold({
        reservaId: r.reservaId,
        segredoHold: r.segredoHold,
        oferta,
        // 0044: `?? null` — uma api anterior à 0044 não manda o campo.
        valorTotalCentavos: r.valorTotalCentavos ?? null,
        expiraEm: r.expiraEm ?? null
      });
      setEscolhaPagamento(preSelecao(oferta));
      setMeiosIndisponiveis([]);
      setSaidas(null);
      setUltimaAcao(null);
      setRevisarOpcoes(false);
      tentouPagar.current = false;
      dadosEmMemoria.current = null;
      irPara("dados", 1);
    } catch (e) {
      // 0025 (R2): a escolha de algum item deixou de valer. Recarrega os serviços para a próxima
      // escolha já ver os tipos de agora — senão a pessoa refaria a mesma escolha inválida.
      if (ehErroDeOpcao(codigoErro(e))) {
        void qc.invalidateQueries({ queryKey: ["servicos", tenantSlug] });
        // 0052 (#125): a api diz QUAL item (sem isso — api anterior —, só a mensagem geral).
        const indice = itemDoErroDeOpcao(e, itens.length);
        setItemInvalido(indice === null ? null : (itens[indice] ?? null));
        setRevisarOpcoes(true);
        // Só manda olhar o carrinho quando há item apontado; sem o índice (api anterior), a mensagem geral de sempre
        // (AC8) — uma diferença que a comparação não enxergue deixaria o carrinho sem marca nenhuma.
        setErro(
          indice !== null
            ? "As opções mudaram desde que você escolheu. Veja o que refazer no carrinho."
            : mensagemDeErro(e)
        );
        return;
      }
      setErro(mensagemDeErro(e));
    }
  }

  /** 0025: volta para escolher as opções de novo, com os tipos recarregados (R2). */
  function escolherDeNovo() {
    void qc.invalidateQueries({ queryKey: ["servicos", tenantSlug] });
    setOpcoes([]);
    setTextos({});
    setProfissional(null);
    setServico(null);
    setErro(null);
    irPara("servico", -1);
  }

  async function enviarDados(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!hold) return;
    setErro(null);
    // 0020: o MESMO schema que o servidor aplica, com a mensagem do CAMPO que falhou, na ordem da
    // tela. O servidor continua sendo a barreira; isto é para a pessoa saber o que corrigir.
    const form = new FormData(e.currentTarget);
    const validacao = validarDadosConsumidor({
      nome: String(form.get("nome") ?? ""),
      telefone,
      email: String(form.get("email") ?? ""),
      segredoHold: hold.segredoHold
    });
    if (!validacao.ok) {
      setErro(validacao.mensagem);
      setTentativaDados((n) => n + 1);
      return;
    }
    // A SAÍDA do parse (nome e e-mail aparados), e não o que foi digitado.
    const { nome: nomeConsumidor, telefone: telefoneConsumidor, email } = validacao.dados;
    const dados: DadosConsumidor = { nome: nomeConsumidor, telefone: telefoneConsumidor, email };
    dadosEmMemoria.current = dados;
    setSaidas(null);

    // 0029: sem oferta, o fluxo é exatamente o de hoje.
    if (!hold.oferta) {
      await confirmarPeloConfirmar(dados);
      return;
    }
    if (!escolhaPagamento) {
      setErro("Escolha como você quer pagar.");
      return;
    }
    if (escolhaPagamento === "local") {
      await confirmarNoLocal(dados);
      return;
    }
    await pagar(escolhaPagamento, dados);
  }

  /** O `/confirmar` de sempre: para quem nunca tentou pagar online. */
  async function confirmarPeloConfirmar(dados: DadosConsumidor) {
    if (!hold) return;
    try {
      const res = await confirmar.mutateAsync({
        reservaId: hold.reservaId,
        input: { ...dados, segredoHold: hold.segredoHold }
      });
      navigate(`/${tenantSlug}/reserva/${res.token}`, { state: RECEM_CONFIRMADA });
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  /**
   * "Pagar no local" (0029). Antes de qualquer tentativa de pagar, é o `/confirmar`; depois, o `no-local`
   * (o servidor decide se o modo permite — só estado dele dispensa o obrigatório). `no-local` com
   * `PAGAMENTO_INEXISTENTE` (a 1ª ida foi recusada antes de criar o pagamento) ⇒ `/confirmar` com os dados
   * em memória.
   */
  async function confirmarNoLocal(dados: DadosConsumidor | null) {
    if (!hold) return;
    setErro(null);
    setSaidas(null);
    setUltimaAcao("local");
    if (rotaPagarNoLocal(tentouPagar.current) === "confirmar") {
      if (dados) await confirmarPeloConfirmar(dados);
      return;
    }
    try {
      const res = await pagarNoLocal.mutateAsync({
        reservaId: hold.reservaId,
        segredoHold: hold.segredoHold
      });
      if (lerPendente(tenantSlug)?.reservaId === hold.reservaId) apagarPendente(tenantSlug);
      navigate(`/${tenantSlug}/reserva/${res.token}`, { state: RECEM_CONFIRMADA });
    } catch (err) {
      if (noLocalCaiNoConfirmar(err) && dados) {
        await confirmarPeloConfirmar(dados);
        return;
      }
      tratarErroAoPagar(err, "local");
    }
  }

  /**
   * Pagar agora (0029): abre o pagamento no servidor e sai para a página dele. Antes de sair, grava o
   * pendente (só reserva + segredo) e TROCA esta entrada do histórico pela tela de retorno — o "voltar" do
   * navegador cai lá, e não num formulário cujo hold já não existe na memória.
   */
  async function pagar(meio: MeioPagamento, dados: DadosConsumidor | null) {
    if (!hold) return;
    setErro(null);
    setSaidas(null);
    setUltimaAcao(meio);
    try {
      // O `lib/api` já devolveu o `PagamentoIniciado.parse(data)`: só `https://checkout.stripe.com`.
      const pagamento = await iniciarPagamento.mutateAsync({
        reservaId: hold.reservaId,
        input: { segredoHold: hold.segredoHold, meio, ...(dados ? { dados } : {}) }
      });
      tentouPagar.current = true;
      gravarPendente(tenantSlug, { reservaId: hold.reservaId, segredoHold: hold.segredoHold });
      navigate(caminhoRetorno(tenantSlug, hold.reservaId), { replace: true });
      window.location.assign(pagamento.url);
    } catch (err) {
      if (contaComoTentativa(err)) tentouPagar.current = true;
      tratarErroAoPagar(err, meio);
    }
  }

  /** Um erro ao pagar (ou no `no-local`), pela tabela de `lib/pagamento` (erro × modo do servidor). */
  function tratarErroAoPagar(err: unknown, acao: EscolhaPagamento) {
    if (!hold) return;
    const s = saidasDoErroAoPagar(err, hold.oferta?.modo ?? null);
    if (s.acompanhar) {
      // Já há um pagamento andando (Pix em confirmação) ou pago: a tela de retorno acompanha.
      gravarPendente(tenantSlug, { reservaId: hold.reservaId, segredoHold: hold.segredoHold });
      navigate(caminhoRetorno(tenantSlug, hold.reservaId), { replace: true });
      return;
    }
    if (s.meioIndisponivel && acao !== "local") {
      const novos = [...meiosIndisponiveis, acao];
      setMeiosIndisponiveis(novos);
      setEscolhaPagamento(preSelecao(hold.oferta, novos));
      setErro(s.mensagem);
      return;
    }
    // Erro nos dados volta para junto do formulário; `PAGAMENTO_OBRIGATORIO` (o servidor recusou o local)
    // também: sobra escolher um meio e pagar.
    if (s.voltarAosDados || codigoErro(err) === "PAGAMENTO_OBRIGATORIO") {
      setErro(s.mensagem);
      return;
    }
    setSaidas(s);
  }

  /** A reserva não tem mais volta (prazo, teto, encerrada): volta ao carrinho para reservar de novo. */
  function recomecar() {
    if (hold && lerPendente(tenantSlug)?.reservaId === hold.reservaId) apagarPendente(tenantSlug);
    setHold(null);
    setSaidas(null);
    setErro(null);
    setEscolhaPagamento(null);
    setMeiosIndisponiveis([]);
    setUltimaAcao(null);
    tentouPagar.current = false;
    dadosEmMemoria.current = null;
    irPara("carrinho", -1);
  }

  /** "Tentar de novo": repete a última ação, com os dados em memória. */
  async function tentarDeNovo() {
    if (!ultimaAcao) return;
    if (ultimaAcao === "local") await confirmarNoLocal(dadosEmMemoria.current);
    else await pagar(ultimaAcao, dadosEmMemoria.current);
  }

  // 0029: o texto do botão de enviar segue a escolha de pagamento.
  const opcaoEscolhida =
    hold?.oferta && escolhaPagamento && escolhaPagamento !== "local"
      ? hold.oferta.opcoes.find((o) => o.meio === escolhaPagamento)
      : undefined;
  const textoEnviar = iniciarPagamento.isPending
    ? "Abrindo o pagamento…"
    : confirmar.isPending || pagarNoLocal.isPending
      ? "Confirmando…"
      : opcaoEscolhida
        ? textoBotaoPagar(opcaoEscolhida)
        : "Confirmar agendamento";

  // core/0047: progresso em 4 segmentos, com os termos do estabelecimento.
  const passosDoFluxo = [capitalizar(rotulos.servico), capitalizar(rotulos.profissional), "Horário", "Seus dados"];
  // A barra do carrinho: nos passos de escolha leva à revisão; na revisão, finaliza; nos dados, só o resumo.
  const barraVisivel =
    itens.length > 0 && (ehPassoDeEscolha(passo) || passo === "carrinho" || (passo === "dados" && !!hold));
  const resumoCarrinho = `${itens.length} ${porQuantidade(itens.length, rotulos.servico, rotulos.servicoPlural)} · ${totalDuracao} min`;
  const acaoBarra = ehPassoDeEscolha(passo)
    ? { texto: "Ver", onClick: () => irPara("carrinho", 1) }
    : passo === "carrinho"
      ? {
          texto: criarHold.isPending ? "Reservando…" : "Finalizar",
          onClick: () => void finalizar(),
          desabilitado: itens.length === 0 || criarHold.isPending
        }
      : undefined;
  const mostrarAnel =
    !!hold && !tentouPagar.current && restanteAte(hold.expiraEm, Date.now(), PRAZO_HOLD_MS) !== null;

  // Sem acesso ao módulo: troca a página inteira, em vez de deixar o fluxo seguir com
  // seções vazias e um erro de carregamento que não explica nada.
  if (semAcesso) {
    return (
      <AgendamentoIndisponivel
        onTentar={() => servicos.refetch()}
        tentando={servicos.isFetching}
      />
    );
  }
  // core/0048 (C23): a Capa é a chave `ondas`; o bloco da sessão é montado uma vez (ver o cabeçalho abaixo).
  const capa = fundoEhCapa(iconePreset);
  const blocoSessao = sessao ? (
    <div className={capa ? "text-sm text-gray-600" : "border-t border-gray-100 pt-3 text-sm text-gray-600"}>
      <p className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">
          Você entrou como <strong className="font-medium text-gray-800">{sessao.email}</strong>
        </span>
        <button
          type="button"
          className={`shrink-0 ${BOTAO_TEXTO_IOS}`}
          disabled={sair.isPending}
          onClick={async () => {
            // 0024 (C14): sair encerra todos os aparelhos — confirma antes.
            if (await confirmarSair(confirmarDialogo)) sair.mutate();
          }}
        >
          Sair
        </button>
      </p>
      {podeIrParaMinhasReservas && (
        // Célula do iOS: a linha inteira é o alvo, com chevron à direita.
        <Link
          to={`/${encodeURIComponent(tenantSlug)}/minhas-reservas`}
          className={
            capa
              ? "-mx-4 -mb-1 mt-1 flex min-h-11 items-center justify-between rounded-b-forma-lg border-t border-gray-100 px-4 py-3 text-[15px] text-primaria-600 transition-colors active:bg-gray-100"
              : "-mx-4 -mb-4 mt-3 flex min-h-11 items-center justify-between rounded-b-forma-lg border-t border-gray-100 px-4 py-3 text-[15px] text-primaria-600 transition-colors active:bg-gray-100"
          }
        >
          <span>Minhas reservas</span>
          <Chevron direcao="direita" className="h-5 w-5 text-gray-300" />
        </Link>
      )}
    </div>
  ) : null;
  return (
    <main
      className={`mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 pt-4 ${barraVisivel ? "pb-32" : "pb-6"}`}
    >
      {/* core/0048 (C23): na Capa, o cabeçalho fica sobre a faixa na cor da loja e o bloco da sessão vai para um cartão
          próprio logo abaixo (não caberia nos 196 px da faixa). O bloco é UM só (`blocoSessao`), escrito uma vez aqui:
          muda só onde ele entra e as classes do fim do cartão. */}
      {marcaCarregando ? (
        <Esqueleto linhas={1} altura={132} rotulo="Carregando…" />
      ) : (
        <CabecalhoMarca
          capa={capa}
          logoUrl={logoUrl}
          nome={nome}
          olho={rotulos.agendarAcao}
          entrar={
            // 0023: acesso opcional. O convite "Entrar" some no passo de dados: o hold de 5 min está
            // correndo ali, e ir buscar o código no app de e-mail pode descartar a aba e o carrinho.
            !sessao && passo !== "dados" ? (
              <button
                type="button"
                className={`shrink-0 px-1 font-semibold ${capa ? BOTAO_TEXTO_IOS_CAPA : BOTAO_TEXTO_IOS}`}
                aria-label="Entrar para usar seu e-mail confirmado e seus dados"
                onClick={() => setEntrarAberto(true)}
              >
                Entrar
              </button>
            ) : null
          }
          progresso={<ProgressoPassos passos={passosDoFluxo} atual={segmentoDoPasso(passo)} sobreCor={capa} />}
        >
          {!capa && blocoSessao}
        </CabecalhoMarca>
      )}
      {capa && sessao && !marcaCarregando && <section className={`${CARTAO} py-1`}>{blocoSessao}</section>}
      <EntrarSheet
        slug={tenantSlug}
        aberto={entrarAberto}
        onFechar={() => setEntrarAberto(false)}
      />

      {/* Honeypot invisível (anti-bot). */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)}
        className="hidden"
      />

      {/* No passo "dados" o erro vai para junto do botão (abaixo): com o `noValidate` (0020) é a
          tela que explica o campo, e no celular, com o teclado aberto, o topo fica fora da vista. */}
      {erro && passo !== "dados" && <AvisoErro texto={erro} />}

      {/* 0029: a pessoa voltou para cá (link, aba restaurada) com um pagamento desta aba ainda valendo.
          Só com o carrinho parado: um hold novo segue o próprio fluxo. */}
      {pendente && !hold && (
        <section className={`${CARTAO} flex flex-col gap-2 text-sm`} role="status">
          <p className="font-medium text-gray-900">Você tem um pagamento em andamento.</p>
          <Link
            to={caminhoRetorno(tenantSlug, pendente.reservaId)}
            className="self-start font-medium text-primaria-600"
          >
            Ver o pagamento
          </Link>
        </section>
      )}

      {/* 0022 → core/0047: o que já está no carrinho fica à vista na BARRA de baixo (quantidade, duração e total),
          no lugar do cartão "Já no carrinho" que empurrava a escolha para baixo. */}

      <TransicaoPasso chave={passo} direcao={direcao}>
      {passo === "servico" && (
        <Secao
          titulo={`Escolha ${artigoDefinido(servicoGenero)} ${rotulos.servico}`}
          onVoltar={itens.length > 0 ? () => irPara("carrinho", -1) : undefined}
        >
          {servicos.isPending && <Carregando linhas={4} />}
          {servicos.isError && (
            <ErroBusca
              texto="Não foi possível carregar os serviços."
              erro={servicos.error}
              onRetry={() => servicos.refetch()}
              tentando={servicos.isFetching}
            />
          )}
          {servicos.isSuccess && servicos.data.length === 0 && (
            <Vazio texto={`Sem ${rotulos.servicoPlural} disponíveis.`} />
          )}
          <ul className="flex flex-col gap-2">
            {servicos.data?.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={CARTAO_TOCAVEL}
                  onClick={() => {
                    setServico(s);
                    setProfissional(null);
                    setOpcoes([]);
                    setTextos({});
                    // 0025: serviço com tipos pergunta as opções antes do profissional.
                    irPara(tiposDoServico(s).length > 0 ? "opcoes" : "profissional", 1);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-gray-900">
                      {s.nome}
                      {/* 0044: selo de vitrine; o preço de verdade é o do horário. */}
                      {s.emPromocao && (
                        <span className="ml-2 rounded-full bg-green-50 px-2 py-0.5 align-[1px] text-[11px] font-semibold text-green-700">
                          Promoção
                        </span>
                      )}
                    </span>
                    <span className="block text-[13px] text-gray-500">{s.duracaoMin} min</span>
                  </span>
                  {/* 0044: com promoção, o menor preço com desconto ("a partir de") e o cheio riscado — o preço de
                      cada horário aparece na grade. Sem promoção, o preço de sempre. */}
                  {s.precoPromocionalCentavos != null ? (
                    <span className="flex shrink-0 flex-col items-end text-right tabular-nums">
                      <span className="text-xs text-gray-500">a partir de</span>
                      <span className="text-sm font-semibold text-green-700">{reais(s.precoPromocionalCentavos)}</span>
                      <s className="text-xs text-gray-400">{reais(s.valorCentavos)}</s>
                    </span>
                  ) : (
                    <span className="shrink-0 font-semibold tabular-nums text-gray-900">{reais(s.valorCentavos)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      {passo === "opcoes" && servico && (
        <PassoOpcoes
          tipos={tiposDoRascunho}
          selecionadas={opcoes}
          textos={textos}
          onTexto={(id, texto) => setTextos((atual) => ({ ...atual, [id]: texto }))}
          onAlternar={(tipo, id) => setOpcoes((atual) => alternarOpcao(tipo, atual, id))}
          onVoltar={() => irPara("servico", -1)}
          onContinuar={() => irPara("profissional", 1)}
          total={totaisDoItem(servico, opcoes)}
        />
      )}

      {passo === "profissional" && (
        <Secao
          titulo={`Escolha ${artigoDefinido(profissionalGenero)} ${rotulos.profissional}`}
          onVoltar={() => irPara(tiposDoRascunho.length > 0 ? "opcoes" : "servico", -1)}
        >
          {profissionais.isPending && <Carregando linhas={3} />}
          {profissionais.isError && (
            <ErroBusca
              texto="Não foi possível carregar os profissionais."
              erro={profissionais.error}
              onRetry={() => profissionais.refetch()}
              tentando={profissionais.isFetching}
            />
          )}
          {profissionais.isSuccess && profissionais.data.length === 0 && (
            <Vazio texto={`Sem ${rotulos.profissionalPlural} disponíveis.`} />
          )}
          <ul className="flex flex-col gap-2">
            {profissionais.data?.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={CARTAO_TOCAVEL}
                  onClick={() => {
                    setProfissional(p);
                    setHorarioEscolhido(null);
                    irPara("horario", 1);
                  }}
                >
                  {/* Iniciais na cor do estabelecimento: o cadastro não tem foto. */}
                  <span
                    aria-hidden="true"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primaria-100 text-[15px] font-bold text-primaria-700"
                  >
                    {iniciais(p.nome)}
                  </span>
                  <span className="min-w-0 flex-1 font-semibold text-gray-900">{p.nome}</span>
                  <Chevron direcao="direita" className="h-5 w-5 shrink-0 text-gray-300" />
                </button>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      {passo === "horario" && (
        <Secao titulo="Escolha o horário" onVoltar={() => irPara("profissional", -1)}>
          <SeletorHorario
            agruparPorPeriodo
            visualDia="novo"
            colunas={4}
            horarioSelecionado={horarioEscolhido}
            dias={calendario?.dias ?? []}
            diaSelecionado={diaAtivo}
            onSelecionarDia={setDiaSelecionado}
            horarios={horariosDoDia}
            onEscolherHorario={escolherHorario}
            estado={
              slots.isPending
                ? "carregando"
                : slots.isError
                  ? "erro"
                  : (calendario?.dias.length ?? 0) === 0
                    ? "vazio"
                    : "ok"
            }
            slotVazio={
              slots.isPending ? (
                <Carregando linhas={8} altura={44} colunas={4} />
              ) : slotsComOpcaoInvalida ? (
                <OpcoesMudaram
                  erro={slots.error}
                  mudancas={
                    servico
                      ? mudancasNaEscolha(
                          servico,
                          servicoAtual(servico.id),
                          opcoes,
                          observacoesDoItem(tiposDoServico(servico), opcoes, textos)
                        )
                      : []
                  }
                  onEscolherDeNovo={escolherDeNovo}
                />
              ) : slots.isError ? (
                <ErroBusca
                  texto="Não foi possível carregar os horários."
                  erro={slots.error}
                  onRetry={() => slots.refetch()}
                  tentando={slots.isFetching}
                />
              ) : (
                <Vazio texto="Sem horários nos próximos dias." />
              )
            }
          />
          {/* O `titulo` do horário apagado é só um `title`, que não aparece no toque. */}
          {algumApagado && (
            <p className="text-xs text-gray-500">
              Os horários apagados coincidem com o que você já escolheu.
            </p>
          )}
        </Secao>
      )}

      {passo === "carrinho" && (
        <Secao
          titulo={`${capitalizar(possessivo(servicoGenero, true))} ${rotulos.servicoPlural}`}
        >
          {itens.length === 0 ? (
            <Vazio
              texto={`Você ainda não adicionou ${nenhum(servicoGenero)} ${rotulos.servico}.`}
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {itens.map((item, i) => {
                // 0052 (D5): o que mudou nesta escolha; marcado também o item que a api apontou, mesmo sem diferença achada.
                const mudancas = revisarOpcoes
                  ? mudancasNaEscolha(item.servico, servicoAtual(item.servico.id), item.opcoes, item.observacoes)
                  : [];
                const invalido = item === itemInvalido || mudancas.length > 0;
                return (
                  <ItemDoCarrinho
                    key={`${item.servico.id}-${item.inicio}`}
                    titulo={descreverServicoComEscolhas(item.servico.nome, item.escolhas, {
                      comObservacao: true
                    })}
                    quando={`${diaLongo(item.inicio.slice(0, 10))} às ${horaLocalISO(item.inicio)}`}
                    preco={reais(item.valorCentavos)}
                    precoCheio={item.valorCheioCentavos != null ? reais(item.valorCheioCentavos) : null}
                    detalhes={[
                      [capitalizar(rotulos.profissional), item.profissional.nome],
                      ["Duração", `${item.duracaoMin} min`]
                    ]}
                    aberto={itemAberto === item}
                    onAlternar={() => setItemAberto((atual) => (atual === item ? null : item))}
                    onRemover={() => removerItem(i)}
                    rotuloRemover={`Remover ${item.servico.nome}`}
                    aviso={
                      invalido ? (
                        <div className="flex flex-col items-start gap-2">
                          <ListaMudancas mudancas={mudancas} />
                          <button
                            type="button"
                            onClick={() => refazerItem(item)}
                            className="min-h-11 rounded-forma-botao border border-amber-300 bg-white px-4 text-sm font-semibold text-amber-800 hover:bg-amber-100"
                            aria-label={`Refazer ${item.servico.nome}`}
                          >
                            Refazer
                          </button>
                        </div>
                      ) : undefined
                    }
                  />
                );
              })}
            </ul>
          )}

          {/* core/0047: Finalizar e o total foram para a barra de baixo, ao alcance do polegar. */}
          <button
            type="button"
            onClick={adicionarOutro}
            disabled={cheio}
            className="min-h-12 rounded-forma-botao border border-dashed border-primaria-300 bg-primaria-50 px-4 font-semibold text-primaria-700 transition duration-instante ease-saida motion-safe:active:scale-[0.97] disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400"
          >
            {cheio
              ? `Limite de ${MAX_ITENS_CARRINHO} ${rotulos.servicoPlural}`
              : `+ Adicionar ${outro(servicoGenero)} ${rotulos.servico}`}
          </button>
        </Secao>
      )}

      {passo === "dados" && hold && (
        <Secao titulo="Seus dados">
          {/* core/0047 (C16): o prazo do hold à vista. Some depois da 1ª ida ao pagamento — a api estende o hold
              ali e o `expiraEm` daqui fica velho. Só informa: quem decide se expirou é o servidor. */}
          {mostrarAnel && (
            <AnelTempo
              expiraEm={hold.expiraEm}
              totalMs={PRAZO_HOLD_MS}
              texto={(t) => (
                <>
                  Seus horários estão guardados por <strong className="tabular-nums">{t}</strong>.
                </>
              )}
              textoEsgotado="O tempo para confirmar acabou."
            />
          )}
          <div className="flex flex-col gap-1.5 rounded-forma-md bg-gray-50 p-3.5 text-sm text-gray-600">
            {itens.map((item, i) => (
              <p key={`${item.servico.id}-${i}`}>
                <strong>
                  {descreverServicoComEscolhas(item.servico.nome, item.escolhas, {
                    comObservacao: true
                  })}
                </strong>{" "}
                com {item.profissional.nome} —{" "}
                {diaLongo(item.inicio.slice(0, 10))} às {horaLocalISO(item.inicio)}
              </p>
            ))}
            <p className="text-xs text-gray-500">
              Total: <strong className="tabular-nums">{reais(totalReservado)}</strong> · {totalDuracao} min.
              {!mostrarAnel && " Confirme em alguns minutos para não perder os horários."}
            </p>
            {precoAtualizado && (
              <p className="text-xs font-medium text-amber-700">O preço foi atualizado.</p>
            )}
          </div>
          {/* 0020: `noValidate` — sem ele o navegador barra antes, com o balão DELE (às vezes em
              inglês), e a mensagem do campo em PT-BR nunca aparece. `required`/`type="email"`
              ficam: servem ao teclado do celular e ao leitor de tela. */}
          <form noValidate onSubmit={enviarDados} className="flex flex-col gap-4">
            {/* 0023 (D12): com sessão, nome e telefone lembrados vêm preenchidos e EDITÁVEIS; o
                e-mail vem travado. A `key` remonta os campos quando a sessão chega depois do
                formulário — `defaultValue` sozinho não atualiza um input já montado. */}
            <label className="flex flex-col gap-1 text-sm">
              Nome
              <input
                key={`nome-${sessao?.email ?? "anon"}`}
                defaultValue={sessao?.nome ?? undefined}
                name="nome"
                required
                minLength={2}
                className={CAMPO}
                placeholder="Seu nome"
              />
            </label>
            {/* `htmlFor` explícito (core/0012): o label era implícito, e a associação implícita
                mira o PRIMEIRO descendente rotulável. Com o `<select>` isso era o seletor de
                país; com o combobox passaria a ser o gatilho, e clicar em "Telefone (WhatsApp)"
                abriria a lista de países em vez de focar o campo do número. */}
            <label className="flex flex-col gap-1 text-sm" htmlFor="telefone">
              Telefone (WhatsApp)
              <TelefoneInput
                key={`telefone-${sessao?.email ?? "anon"}`}
                valorInicial={sessao?.telefone}
                onChange={setTelefone}
              />
              {/* 0016: a confirmação/lembrete saem por E-MAIL; o telefone é o canal do
                  estabelecimento falar com o cliente (botão de WhatsApp no painel). Manter o
                  texto antigo ("para confirmação e lembrete") viraria promessa falsa. */}
              <span className="text-xs text-gray-500">
                Para o estabelecimento falar com você, se precisar.
              </span>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              E-mail
              {/* `readOnly`, NUNCA `disabled`: `disabled` tira o campo do `FormData`. A api usa o
                  e-mail da sessão de qualquer jeito (D8); isto é para a tela não mentir. */}
              <input
                key={`email-${sessao?.email ?? "anon"}`}
                defaultValue={sessao?.email ?? undefined}
                readOnly={!!sessao}
                name="email"
                type="email"
                required
                className={`${CAMPO} ${sessao ? "bg-gray-50 text-gray-600" : ""}`}
                placeholder="voce@exemplo.com"
              />
              <span className="text-xs text-gray-500">
                {sessao
                  ? "E-mail da sua conta. Para usar outro, saia."
                  : "É por aqui que enviamos a confirmação e o lembrete."}
              </span>
            </label>
            {/* 0029: só com oferta do servidor. Sem ela, a tela é idêntica à de antes. */}
            {hold.oferta && (
              <EscolhaDePagamento
                oferta={hold.oferta}
                meiosIndisponiveis={meiosIndisponiveis}
                escolha={escolhaPagamento}
                onEscolher={(escolha) => {
                  setEscolhaPagamento(escolha);
                  setErro(null);
                }}
                desabilitado={enviando}
              />
            )}
            {erro && <AvisoErro key={tentativaDados} texto={erro} tremer />}
            {saidas && (
              <SaidasDoPagamento
                saidas={saidas}
                ocupado={enviando}
                onTentarDeNovo={ultimaAcao ? () => void tentarDeNovo() : undefined}
                onPagarNoLocal={() => void confirmarNoLocal(dadosEmMemoria.current)}
                onRecomecar={recomecar}
              />
            )}
            {!saidas?.recomecar && (
              // core/0047 (C17): o ÚNICO `type="submit"` da tela (gate G1). Ocupado, uma barra fina avança devagar até
              // ~72% — a navegação para a reserva é o fim dela.
              <Button
                type="submit"
                size="lg"
                disabled={enviando}
                className="relative w-full overflow-hidden transition duration-instante ease-saida disabled:opacity-90 motion-safe:active:scale-[0.97]"
              >
                {textoEnviar}
                {enviando && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 h-[3px] w-full bg-current opacity-50 motion-safe:w-0 motion-safe:animate-progresso-lento"
                  />
                )}
              </Button>
            )}
          </form>
        </Secao>
      )}
      </TransicaoPasso>

      {/* Fora do `TransicaoPasso` (gate G3): um ancestral com `transform` prenderia a barra `fixed`. */}
      {barraVisivel && (
        <BarraCarrinho
          resumo={resumoCarrinho}
          total={reais(passo === "dados" ? totalReservado : totalValor)}
          acao={acaoBarra}
        />
      )}
    </main>
  );
}

/**
 * A escolha de como pagar (0029), com rádio NATIVO (teclado, leitor de tela e o toque do celular de
 * graça). Cada opção de pagar agora mostra "preço + taxa = total" com os números do servidor.
 */
function EscolhaDePagamento({
  oferta,
  meiosIndisponiveis,
  escolha,
  onEscolher,
  desabilitado
}: {
  oferta: OfertaPagamento;
  meiosIndisponiveis: MeioPagamento[];
  escolha: EscolhaPagamento | null;
  onEscolher: (escolha: EscolhaPagamento) => void;
  desabilitado: boolean;
}) {
  const opcoes = opcoesDisponiveis(oferta, meiosIndisponiveis);
  return (
    <fieldset className="flex flex-col gap-2" disabled={desabilitado}>
      <legend className="mb-1 text-sm font-medium text-gray-900">Pagamento</legend>
      {oferta.modo === "opcional" && (
        <OpcaoDePagamento
          valor="local"
          marcada={escolha === "local"}
          onEscolher={onEscolher}
          titulo="Pagar no local"
          detalhe="Você paga direto no estabelecimento."
        />
      )}
      {opcoes.map((o) => (
        <OpcaoDePagamento
          key={o.meio}
          valor={o.meio}
          marcada={escolha === o.meio}
          onEscolher={onEscolher}
          titulo={`Pagar agora com ${nomeMeio(o.meio)}`}
          detalhe={linhaValores(oferta.valorServicosCentavos, o)}
        />
      ))}
      <p className="text-xs text-gray-500">
        {oferta.modo === "obrigatorio"
          ? "Este estabelecimento pede o pagamento na hora de reservar. "
          : ""}
        Pagando agora, você vai para uma página de pagamento segura, e a reserva é confirmada assim
        que o pagamento for aprovado.
      </p>
      {/* 0030 (H2): a regra de devolução do estabelecimento, vinda do servidor (só quando a api a manda). */}
      {textoRegraDevolucao(oferta.devolucao) && (
        <p className="text-xs text-gray-500">{textoRegraDevolucao(oferta.devolucao)}</p>
      )}
    </fieldset>
  );
}

function OpcaoDePagamento({
  valor,
  marcada,
  onEscolher,
  titulo,
  detalhe
}: {
  valor: EscolhaPagamento;
  marcada: boolean;
  onEscolher: (escolha: EscolhaPagamento) => void;
  titulo: string;
  detalhe: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${
        marcada
          ? "border-primaria-500 bg-primaria-50 ring-1 ring-primaria-500"
          : "border-gray-200 hover:border-primaria-400"
      }`}
    >
      <input
        type="radio"
        name="pagamento"
        value={valor}
        checked={marcada}
        onChange={() => onEscolher(valor)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primaria-600"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium text-gray-900">{titulo}</span>
        <span className="text-xs text-gray-600">{detalhe}</span>
      </span>
    </label>
  );
}

/** As saídas de um erro ao pagar (0029): o que a tabela de `lib/pagamento` permitiu, e só isso. */
function SaidasDoPagamento({
  saidas,
  ocupado,
  onTentarDeNovo,
  onPagarNoLocal,
  onRecomecar
}: {
  saidas: SaidasErroPagamento;
  ocupado: boolean;
  onTentarDeNovo?: () => void;
  onPagarNoLocal: () => void;
  onRecomecar: () => void;
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-sm"
      role="alert"
    >
      <p className="font-medium text-amber-800">{saidas.mensagem}</p>
      <div className="flex flex-col gap-2">
        {saidas.tentarDeNovo && onTentarDeNovo && (
          <Button type="button" size="lg" disabled={ocupado} onClick={onTentarDeNovo}>
            Tentar de novo
          </Button>
        )}
        {saidas.pagarNoLocal && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="bg-white"
            disabled={ocupado}
            onClick={onPagarNoLocal}
          >
            Confirmar e pagar no local
          </Button>
        )}
        {saidas.recomecar && (
          <Button type="button" size="lg" disabled={ocupado} onClick={onRecomecar}>
            Escolher os horários de novo
          </Button>
        )}
      </div>
    </div>
  );
}
