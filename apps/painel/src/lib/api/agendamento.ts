import type {
  AnotacaoCliente,
  ChaveCliente,
  ListaAnotacoesCliente,
  ResumoAnotacoesReserva,
  ClienteDetalhe,
  ConsultarClienteInput,
  JuntarClientesInput,
  SepararContatoInput,
  PaginaClientes,
  FiltroPagamentos,
  HistoricoPagamento,
  DevolverCortesiaInput,
  PagamentoResumo,
  PaginaPagamentos,
  AgendamentoConfig,
  AgendamentoConfigInput,
  Bloqueio,
  ConsultarSlotsResponse,
  DefinirPagamentoOnlineInput,
  FaixaDisponibilidade,
  PagamentoOnlineDefinido,
  PendenciasPagamento,
  ImpactoExpedienteResponse,
  Personalizacao,
  PersonalizacaoInput,
  Profissional,
  ProfissionalInput,
  ReservaPainel,
  Servico,
  ServicoInput,
  StatusReservaPainel,
  Tipo,
  TipoImagemPersonalizacao,
  TipoInputEntrada,
  VinculoTipo
} from "@aurea/contracts";
import { ClienteResumo, CONFIRMACAO_ELIMINAR_CLIENTE } from "@aurea/contracts";
import { api } from "../api";

const base = "/modules/agendamento";

/** Payload de bloqueio no transporte (datas em ISO string). */
export interface BloqueioPayload {
  profissionalId?: string | null;
  inicio: string;
  fim: string;
  observacao?: string;
}

/** Faixa de expediente no transporte (sem id). */
export interface FaixaPayload {
  diaSemana: FaixaDisponibilidade["diaSemana"];
  horaInicio: string;
  horaFim: string;
}

// --- Serviços ---
export const listarServicos = () =>
  api.get<Servico[]>(`${base}/servicos`).then((r) => r.data);
export const criarServico = (input: ServicoInput) =>
  api.post<Servico>(`${base}/servicos`, input).then((r) => r.data);
export const atualizarServico = (id: string, input: ServicoInput) =>
  api.put<Servico>(`${base}/servicos/${id}`, input).then((r) => r.data);
export const alternarAtivoServico = (id: string, ativo: boolean) =>
  api.patch<Servico>(`${base}/servicos/${id}/ativo`, { ativo }).then((r) => r.data);

// Tipos vinculados a um serviço, com o obrigatório de cada vínculo (0025).
export const definirTiposDoServico = (id: string, tipos: VinculoTipo[]) =>
  api.put<Servico>(`${base}/servicos/${id}/tipos`, { tipos }).then((r) => r.data);

// --- Tipos que complementam o serviço (0025) ---
export const listarTipos = () => api.get<Tipo[]>(`${base}/tipos`).then((r) => r.data);
export const criarTipo = (input: TipoInputEntrada) =>
  api.post<Tipo>(`${base}/tipos`, input).then((r) => r.data);
export const atualizarTipo = (id: string, input: TipoInputEntrada) =>
  api.put<Tipo>(`${base}/tipos/${id}`, input).then((r) => r.data);
export const excluirTipo = (id: string) =>
  api.delete(`${base}/tipos/${id}`).then(() => undefined);

// --- Profissionais ---
export const listarProfissionais = () =>
  api.get<Profissional[]>(`${base}/profissionais`).then((r) => r.data);
export const criarProfissional = (input: ProfissionalInput) =>
  api.post<Profissional>(`${base}/profissionais`, input).then((r) => r.data);
export const atualizarProfissional = (id: string, input: ProfissionalInput) =>
  api.put<Profissional>(`${base}/profissionais/${id}`, input).then((r) => r.data);
export const definirServicosDoProfissional = (id: string, servicoIds: string[]) =>
  api
    .put<Profissional>(`${base}/profissionais/${id}/servicos`, { servicoIds })
    .then((r) => r.data);

// --- Disponibilidade ---
export const listarDisponibilidade = (profissionalId: string) =>
  api
    .get<FaixaDisponibilidade[]>(`${base}/profissionais/${profissionalId}/disponibilidade`)
    .then((r) => r.data);
export const definirDisponibilidade = (profissionalId: string, faixas: FaixaPayload[]) =>
  api
    .put<FaixaDisponibilidade[]>(
      `${base}/profissionais/${profissionalId}/disponibilidade`,
      { faixas }
    )
    .then((r) => r.data);

// --- Bloqueios ---
export const listarBloqueios = () =>
  api.get<Bloqueio[]>(`${base}/bloqueios`).then((r) => r.data);
export const criarBloqueio = (input: BloqueioPayload) =>
  api.post<Bloqueio>(`${base}/bloqueios`, input).then((r) => r.data);
export const removerBloqueio = (id: string) =>
  api.delete(`${base}/bloqueios/${id}`).then(() => undefined);

// --- Expediente geral do estabelecimento (0007) ---
export const obterExpedienteGeral = () =>
  api
    .get<FaixaDisponibilidade[]>(`${base}/disponibilidade-geral`)
    .then((r) => r.data);
export const definirExpedienteGeral = (faixas: FaixaPayload[]) =>
  api
    .put<FaixaDisponibilidade[]>(`${base}/disponibilidade-geral`, { faixas })
    .then((r) => r.data);
/**
 * Prévia do 409 (0017): quais agendamentos o expediente PROPOSTO invalidaria.
 * `profissionalId: null` = expediente geral. Somente leitura — não grava nada.
 */
export const impactoExpediente = (
  profissionalId: string | null,
  faixas: FaixaPayload[]
) =>
  api
    .post<ImpactoExpedienteResponse>(`${base}/expediente/impacto`, {
      profissionalId,
      faixas
    })
    .then((r) => r.data);

export const alternarModoExpediente = (profissionalId: string, segueGeral: boolean) =>
  api
    .put<Profissional>(`${base}/profissionais/${profissionalId}/expediente-modo`, {
      segueGeral
    })
    .then((r) => r.data);

// --- Config ---
export const obterConfig = () =>
  api.get<AgendamentoConfig>(`${base}/config`).then((r) => r.data);
export const atualizarConfig = (input: AgendamentoConfigInput) =>
  api.put<AgendamentoConfig>(`${base}/config`, input).then((r) => r.data);

/**
 * Modo de cobrança (agendamento/0029). Só o dono (a api confere); ligar exige a conta de recebimento
 * com `podeCobrar` (409 `CONTA_RECEBIMENTO_INDISPONIVEL`). A resposta é SÓ o campo.
 */
export const definirPagamentoOnline = (input: DefinirPagamentoOnlineInput) =>
  api
    .put<PagamentoOnlineDefinido>(`${base}/config/pagamento-online`, input)
    .then((r) => r.data);

// --- Pagamento online: reembolsos com falha (0029) ---
/** Contagem para todos os papéis; os itens, só para o dono (`[]` para os outros). */
export const obterPendenciasPagamento = () =>
  api.get<PendenciasPagamento>(`${base}/pagamentos/pendencias`).then((r) => r.data);

/** 0030 — lista de pagamentos online (só o dono). */
export const listarPagamentos = (filtro: FiltroPagamentos, pagina: number) =>
  api.get<PaginaPagamentos>(`${base}/pagamentos`, { params: { filtro, pagina } }).then((r) => r.data);

/** 0030 — histórico do pagamento de uma reserva (só o dono). */
export const obterHistoricoPagamento = (reservaId: string) =>
  api
    .get<HistoricoPagamento>(`${base}/reservas/${encodeURIComponent(reservaId)}/pagamento/historico`)
    .then((r) => r.data);

/** "Já devolvi pelo Stripe" (só o dono). 409 `REEMBOLSO_NAO_ENCONTRADO` quando não acha no Stripe. */
export const declararReembolsoManual = (sessaoId: string) =>
  api
    .post<{ reembolsoConferido: boolean }>(
      `${base}/pagamentos/sessoes/${sessaoId}/reembolso-manual`,
      {}
    )
    .then((r) => r.data);

/**
 * 0050 — devolução de cortesia (só o dono): reserva cancelada sem devolução. Devolve o resumo do pagamento atualizado.
 * Recusas: 409 `DEVOLUCAO_INDISPONIVEL` / `REEMBOLSO_EM_CONTESTACAO` / `DEVOLUCAO_JA_FEITA_NO_STRIPE`, 400
 * `DEVOLUCAO_ACIMA_DO_PRECO`, 503 `PAGAMENTO_INDISPONIVEL`.
 */
export const devolverCortesia = (reservaId: string, valorCentavos: number) =>
  api
    .post<PagamentoResumo>(`${base}/reservas/${encodeURIComponent(reservaId)}/pagamento/devolver`, {
      valorCentavos
    } satisfies DevolverCortesiaInput)
    .then((r) => r.data);

// --- Personalização (white-label, 0008) ---
export const obterPersonalizacao = () =>
  api.get<Personalizacao>(`${base}/personalizacao`).then((r) => r.data);
export const atualizarPersonalizacao = (input: PersonalizacaoInput) =>
  api.put<Personalizacao>(`${base}/personalizacao`, input).then((r) => r.data);
export const subirImagemPersonalizacao = (
  tipo: TipoImagemPersonalizacao,
  arquivo: File
) => {
  const fd = new FormData();
  fd.append("tipo", tipo);
  fd.append("arquivo", arquivo);
  return api
    .post<Personalizacao>(`${base}/personalizacao/imagem`, fd)
    .then((r) => r.data);
};
export const removerImagemPersonalizacao = (tipo: TipoImagemPersonalizacao) =>
  api
    .delete<Personalizacao>(`${base}/personalizacao/imagem/${tipo}`)
    .then((r) => r.data);

// --- Gestão da agenda: reservas do assinante (0004) ---
export interface ListarReservasParams {
  /** Instantes ISO (com offset) da janela. */
  de: string;
  ate: string;
  profissionalId?: string;
  status?: StatusReservaPainel;
}

export const listarReservas = (params: ListarReservasParams) =>
  api.get<ReservaPainel[]>(`${base}/reservas`, { params }).then((r) => r.data);

export const cancelarReserva = (reservaId: string) =>
  api
    .post<ReservaPainel>(`${base}/reservas/${reservaId}/cancelar`)
    .then((r) => r.data);

export const reagendarItem = (reservaId: string, itemId: string, novoInicio: string) =>
  api
    .post<ReservaPainel>(`${base}/reservas/${reservaId}/itens/${itemId}/reagendar`, {
      novoInicio
    })
    .then((r) => r.data);

/** Horários livres para reagendar um item. `de`/`ate` são DATAS CIVIS (YYYY-MM-DD). */
export const horariosReagendar = (
  reservaId: string,
  itemId: string,
  de: string,
  ate: string
) =>
  api
    .get<ConsultarSlotsResponse>(
      `${base}/reservas/${reservaId}/itens/${itemId}/horarios`,
      { params: { de, ate } }
    )
    .then((r) => r.data);

// --- Área de clientes (0042) ---
/** Lista dos clientes do estabelecimento (toda a equipe), por atividade recente. */
export const listarClientes = (pagina: number) =>
  api.get<PaginaClientes>(`${base}/clientes`, { params: { pagina } }).then((r) => r.data);

/**
 * Detalhe de um cliente. `POST` de CONSULTA (não grava): a chave (e-mail ou telefone) vai no corpo, nunca na URL
 * (D2 da spec).
 */
export const consultarCliente = (input: ConsultarClienteInput) =>
  api.post<ClienteDetalhe>(`${base}/clientes/consultar`, input).then((r) => r.data);

/** Falta (0043): marca (`true`) ou desfaz (`false`) a falta de uma reserva que já começou. Toda a equipe. */
export const marcarFalta = (reservaId: string, falta: boolean) =>
  api.put<ReservaPainel>(`${base}/reservas/${reservaId}/falta`, { falta }).then((r) => r.data);

/**
 * Busca de clientes (0043) por nome, e-mail ou telefone. `POST` para o termo (dado pessoal) não ir para a URL (D4).
 */
export const buscarClientes = (busca: string, pagina: number) =>
  api.post<PaginaClientes>(`${base}/clientes/buscar`, { busca, pagina }).then((r) => r.data);

// --- Eliminar os dados do cliente (0046) ---
/**
 * Elimina, a pedido do cliente, os dados dele no estabelecimento (só o dono). A chave vai no corpo, nunca na URL; a
 * confirmação digitada é a do contrato. `204` sem corpo; `409 ELIMINACAO_COM_PENDENCIAS` traz os motivos.
 */
export const eliminarCliente = (chave: ChaveCliente, contatos: ChaveCliente[] = []) =>
  api
    .post(`${base}/clientes/eliminar`, { chave, confirmacao: CONFIRMACAO_ELIMINAR_CLIENTE, contatos })
    .then(() => undefined);

// --- Juntar e separar clientes (0048) ---
/** Junta o cliente `outra` ao cliente `chave` (só o dono). As chaves vão no corpo, nunca na URL. `204` sem corpo. */
export const juntarClientes = (input: JuntarClientesInput) =>
  api.post(`${base}/clientes/juntar`, input).then(() => undefined);

/** Devolve um contato juntado a cliente próprio (só o dono). `204` sem corpo. */
export const separarContato = (input: SepararContatoInput) =>
  api.post(`${base}/clientes/separar`, input).then(() => undefined);

// --- Anotações do cliente (0045) ---
/** As notas do cliente. `POST` de leitura: a chave (e-mail ou telefone) vai no corpo, nunca na URL (D6). */
export const listarAnotacoes = (chave: ChaveCliente) =>
  api.post<ListaAnotacoesCliente>(`${base}/clientes/anotacoes/listar`, { chave }).then((r) => r.data);

export const criarAnotacao = (chave: ChaveCliente, texto: string) =>
  api.post<AnotacaoCliente>(`${base}/clientes/anotacoes`, { chave, texto }).then((r) => r.data);

export const editarAnotacao = (id: string, texto: string) =>
  api.put<AnotacaoCliente>(`${base}/clientes/anotacoes/${id}`, { texto }).then((r) => r.data);

export const excluirAnotacao = (id: string) =>
  api.delete(`${base}/clientes/anotacoes/${id}`).then(() => undefined);

/** O quadro do detalhe da reserva na agenda: total e a nota mais recente do cliente da reserva (a api tira a chave). */
export const resumoAnotacoesReserva = (reservaId: string) =>
  api.get<ResumoAnotacoesReserva>(`${base}/reservas/${reservaId}/anotacoes`).then((r) => r.data);

/** O "Ver todas" do quadro da agenda: todas as notas do cliente da reserva (a api tira a chave; só leitura). */
export const listarAnotacoesDaReserva = (reservaId: string) =>
  api.get<ListaAnotacoesCliente>(`${base}/reservas/${reservaId}/anotacoes/todas`).then((r) => r.data);

// --- Ações, cliente a partir da agenda e exportação (0047) ---
/**
 * "Ver cliente" no detalhe da reserva: o cabeçalho do cliente daquela reserva. A api tira a chave da própria reserva
 * (D2): o painel nunca a deriva nem a manda.
 */
export const clienteDaReserva = (reservaId: string) =>
  api.get<ClienteResumo>(`${base}/reservas/${reservaId}/cliente`).then((r) => ClienteResumo.parse(r.data));

/**
 * A lista de clientes em CSV (só o dono). SEM `responseType: "blob"` (P1 da crítica): com o corpo em `Blob`, os
 * interceptors de sessão/402/404 (`lib/api.ts`) e o `mensagemErro` não leriam o `code` do erro. No padrão do axios, o
 * CSV de sucesso chega como TEXTO (o `JSON.parse` falha em silêncio) e o erro chega como JSON. O BOM some na
 * decodificação — quem baixa o repõe (`csvComBom`).
 */
export const exportarClientes = () =>
  api.post<unknown>(`${base}/clientes/exportar`, {}).then((r) => {
    if (typeof r.data !== "string") throw new Error("Resposta inesperada da exportação.");
    return r.data;
  });
