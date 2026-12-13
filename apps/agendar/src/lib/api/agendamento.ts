import { z } from "zod";
import {
  AbrirMinhaReservaResponse,
  CancelarReservaPorTokenInput,
  ConfirmarReservaInput,
  CriarHoldInput,
  EntrarConsumidorInput,
  ExcluirContaConsumidorInput,
  IniciarPagamentoInput,
  ListarMinhasReservasQuery,
  PagamentoIniciado,
  PagarNoLocalInput,
  SituacaoPagamento,
  SituacaoPagamentoInput,
  SolicitarCodigoInput,
  type ListarMinhasReservasQueryEntrada,
  type MinhasReservasResponse,
  type SessaoConsumidorPublica,
  type ConfirmarReservaResponse,
  type ConsultarSlotsResponse,
  type CriarHoldInputEntrada,
  type HoldCriado,
  type PersonalizacaoPublica,
  type ProfissionalPublico,
  type ReservaPublica,
  type ServicoPublico
} from "@aurea/contracts";
import { api } from "../api";

/**
 * Chamadas da SUPERFÍCIE PÚBLICA do agendamento (0003). O tenant vai no PATH pelo slug do
 * link (`/modules/agendamento/public/:slug/...`) — o backend resolve o tenant só pelo slug.
 * Enviamos também o header `x-tenant-slug` como reforço.
 *
 * ## Escrita: o corpo é o CONTRATO, por construção (0020)
 *
 * Todo `api.post` envia `XInput.parse(input)` — o schema de `@aurea/contracts` que o servidor
 * também aplica — e não o objeto cru. Uma entrada inválida não sai do navegador, venha de que tela
 * vier; a tela traduz o erro por campo antes (`lib/validarDadosConsumidor.ts`). O servidor
 * continua sendo a BARREIRA; isto é UX. Travado por `submissoes.gate.spec.ts`.
 *
 * Todo segmento de path que não é constante passa por `encodeURIComponent`: o `token` vem da URL
 * (de quem digitou o link), e um `..%5C` ou um `%252e` trocava a rota pedida (A2 do guard).
 */
function base(slug: string) {
  return `/modules/agendamento/public/${encodeURIComponent(slug)}`;
}

const headers = (slug: string) => ({ "x-tenant-slug": slug });

export async function obterPersonalizacao(
  slug: string
): Promise<PersonalizacaoPublica> {
  const { data } = await api.get(`${base(slug)}/personalizacao`, {
    headers: headers(slug)
  });
  return data;
}

export async function listarServicos(slug: string): Promise<ServicoPublico[]> {
  const { data } = await api.get(`${base(slug)}/servicos`, { headers: headers(slug) });
  return data;
}

export async function listarProfissionais(
  slug: string,
  servicoId?: string
): Promise<ProfissionalPublico[]> {
  const { data } = await api.get(`${base(slug)}/profissionais`, {
    headers: headers(slug),
    params: servicoId ? { servicoId } : undefined
  });
  return data;
}

export async function consultarSlots(
  slug: string,
  q: {
    profissionalId: string;
    servicoId: string;
    de: string;
    ate: string;
    /** Ids das opções escolhidas (0025): a duração dos horários passa a incluir os acréscimos. */
    opcoes?: readonly string[];
  }
): Promise<ConsultarSlotsResponse> {
  const { opcoes, ...resto } = q;
  const { data } = await api.get(`${base(slug)}/slots`, {
    headers: headers(slug),
    // O contrato lê `opcoes` como "id1,id2" (0025). Vazio não vai: a query fica igual à de antes.
    params: opcoes && opcoes.length > 0 ? { ...resto, opcoes: opcoes.join(",") } : resto
  });
  return data;
}

export async function criarHold(
  slug: string,
  input: CriarHoldInputEntrada
): Promise<HoldCriado> {
  const { data } = await api.post(`${base(slug)}/reservas/hold`, CriarHoldInput.parse(input), {
    headers: headers(slug)
  });
  return data;
}

export async function confirmarReserva(
  slug: string,
  reservaId: string,
  input: ConfirmarReservaInput
): Promise<ConfirmarReservaResponse> {
  const { data } = await api.post(
    `${base(slug)}/reservas/${encodeURIComponent(reservaId)}/confirmar`,
    ConfirmarReservaInput.parse(input),
    { headers: headers(slug) }
  );
  return data;
}

export async function consultarReservaPorToken(
  slug: string,
  token: string
): Promise<ReservaPublica> {
  const { data } = await api.get(`${base(slug)}/reservas/token/${encodeURIComponent(token)}`, {
    headers: headers(slug)
  });
  return data;
}

/**
 * 0030: com pagamento online, leva o valor que a tela mostrou (`reembolsoEsperadoCentavos`) — o servidor só o COMPARA
 * com a prévia dele e recusa (`409 CONDICAO_DE_REEMBOLSO_MUDOU`) se mudou. Sem pagamento, vai `{}`.
 */
export async function cancelarReservaPorToken(
  slug: string,
  token: string,
  input: CancelarReservaPorTokenInput = {}
): Promise<ReservaPublica> {
  const { data } = await api.post(
    `${base(slug)}/reservas/token/${encodeURIComponent(token)}/cancelar`,
    CancelarReservaPorTokenInput.parse(input),
    { headers: headers(slug) }
  );
  return data;
}

// --- Acesso do consumidor por código (0023) ---
// A sessão é o cookie httpOnly que a api grava; aqui só se pede, entra, lê e sai. O corpo de toda
// escrita continua sendo o contrato parseado (G2), e todas levam o header (o G2 só enxerga escrita
// com terceiro argumento).

/** Sempre `{}` (202), exista ou não conta — a tela mostra a mesma mensagem em qualquer caso. */
export async function solicitarCodigo(slug: string, input: SolicitarCodigoInput): Promise<void> {
  await api.post(`${base(slug)}/consumidor/codigo`, SolicitarCodigoInput.parse(input), {
    headers: headers(slug)
  });
}

export async function entrar(
  slug: string,
  input: EntrarConsumidorInput
): Promise<SessaoConsumidorPublica> {
  const { data } = await api.post(`${base(slug)}/consumidor/entrar`, EntrarConsumidorInput.parse(input), {
    headers: headers(slug)
  });
  return data;
}

export async function obterSessao(slug: string): Promise<SessaoConsumidorPublica> {
  const { data } = await api.get(`${base(slug)}/consumidor/sessao`, { headers: headers(slug) });
  return data;
}

/** `{}` com JSON de verdade: a api recusa (415) escrita sem `Content-Type: application/json`. */
export async function sair(slug: string): Promise<void> {
  await api.post(`${base(slug)}/consumidor/sair`, {}, { headers: headers(slug) });
}

/**
 * Excluir a conta do consumidor neste estabelecimento (0041, #109): cadastro, dados lembrados e
 * sessões em todos os aparelhos; as reservas ficam. O corpo sai pelo contrato (`{ confirmacao: true }`,
 * estrito) — a api recusa (400) qualquer outro, e quem apagar vem só da sessão.
 */
export async function excluirConta(slug: string, input: ExcluirContaConsumidorInput): Promise<void> {
  await api.post(`${base(slug)}/consumidor/excluir`, ExcluirContaConsumidorInput.parse(input), {
    headers: headers(slug)
  });
}

// --- Minhas reservas (0024) ---
// Duas LEITURAS com sessão. A query também sai pelo contrato parseado (estrito: sem e-mail nem
// tenant — o dono é o da sessão), e o `id` do item é conferido como uuid antes de virar path.

export async function listarMinhasReservas(
  slug: string,
  query: ListarMinhasReservasQueryEntrada
): Promise<MinhasReservasResponse> {
  const { data } = await api.get(`${base(slug)}/consumidor/reservas`, {
    params: ListarMinhasReservasQuery.parse(query),
    headers: headers(slug)
  });
  return data;
}

const ReservaIdParam = z.string().uuid();

/** Troca o `id` de um item pelo token do self-service (a lista nunca carrega o token). */
export async function abrirMinhaReserva(
  slug: string,
  reservaId: string
): Promise<AbrirMinhaReservaResponse> {
  const id = ReservaIdParam.parse(reservaId);
  const { data } = await api.get(`${base(slug)}/consumidor/reservas/${encodeURIComponent(id)}`, {
    headers: headers(slug)
  });
  return AbrirMinhaReservaResponse.parse(data);
}

// --- Pagamento online na reserva (0029) ---
// As três escritas enviam o contrato PARSEADO (G2) e levam o header (o G2 só enxerga escrita com
// terceiro argumento). Diferente das anteriores, a RESPOSTA também passa pelo contrato: a URL do
// pagamento vai para `window.location.assign`, e só uma `https://checkout.stripe.com` pode sair daqui
// (redirecionamento aberto). Os schemas de resposta NÃO são estritos: uma api com um campo a mais não
// quebra a tela. O `reservaId` é conferido como uuid antes de virar path (vem da URL na tela de retorno).

/** Abre (ou reabre) o pagamento: devolve só a URL do pagamento, já validada. */
export async function iniciarPagamento(
  slug: string,
  reservaId: string,
  input: IniciarPagamentoInput
): Promise<PagamentoIniciado> {
  const id = ReservaIdParam.parse(reservaId);
  const { data } = await api.post(
    `${base(slug)}/reservas/${encodeURIComponent(id)}/pagamento`,
    IniciarPagamentoInput.parse(input),
    { headers: headers(slug) }
  );
  return PagamentoIniciado.parse(data);
}

/** Em que pé está o pagamento. POST para o segredo não ir para a URL nem para o log. */
export async function consultarSituacaoPagamento(
  slug: string,
  reservaId: string,
  input: SituacaoPagamentoInput
): Promise<SituacaoPagamento> {
  const id = ReservaIdParam.parse(reservaId);
  const { data } = await api.post(
    `${base(slug)}/reservas/${encodeURIComponent(id)}/pagamento/situacao`,
    SituacaoPagamentoInput.parse(input),
    { headers: headers(slug) }
  );
  return SituacaoPagamento.parse(data);
}

/**
 * "Pagar no local" depois de ter tentado pagar: os dados já estão no servidor. Quem decide se o
 * obrigatório é dispensado é o servidor (estado dele), nunca esta chamada.
 */
export async function pagarNoLocal(
  slug: string,
  reservaId: string,
  input: PagarNoLocalInput
): Promise<ConfirmarReservaResponse> {
  const id = ReservaIdParam.parse(reservaId);
  const { data } = await api.post(
    `${base(slug)}/reservas/${encodeURIComponent(id)}/pagamento/no-local`,
    PagarNoLocalInput.parse(input),
    { headers: headers(slug) }
  );
  return data;
}
