import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelarReserva,
  declararReembolsoManual,
  devolverCortesia,
  listarPagamentos,
  listarReservas,
  marcarFalta,
  obterHistoricoPagamento,
  obterPendenciasPagamento,
  reagendarItem,
  type ListarReservasParams
} from "../lib/api/agendamento";
import type { FiltroPagamentos } from "@aurea/contracts";
import { recusadaPorJaComecou } from "../lib/cancelamentoReserva";
import { codigoErro } from "../lib/erros";

const RESERVAS_KEY = ["agendamento", "reservas"] as const;
/** Reembolsos que o Stripe não conseguiu fazer (agendamento/0029). */
const PENDENCIAS_PAGAMENTO_KEY = ["agendamento", "pagamentos", "pendencias"] as const;
/** 0030: prefixo de tudo que é pagamento (pendências e a lista) — cancelar e o reembolso manual refazem todos. */
const PAGAMENTOS_KEY = ["agendamento", "pagamentos"] as const;

/**
 * Agenda do assinante (0004). A queryKey usa primitivas estáveis (não o objeto de params) para
 * não invalidar o cache a cada render. Habilita com a janela `de/ate` definida — `profissionalId`
 * é opcional: ausente = TODOS os profissionais (0012). A `queryKey` inclui `profissionalId ?? null`,
 * então "todos" e cada profissional têm caches distintos.
 */
export function useReservas(params: ListarReservasParams) {
  return useQuery({
    queryKey: [
      ...RESERVAS_KEY,
      params.de,
      params.ate,
      params.profissionalId ?? null,
      params.status ?? "confirmada"
    ] as const,
    queryFn: () => listarReservas(params),
    enabled: !!(params.de && params.ate)
  });
}

export function useReservaMutations() {
  const qc = useQueryClient();
  const invalidar = () => qc.invalidateQueries({ queryKey: RESERVAS_KEY });

  // Cancelar uma reserva paga pede o reembolso (0029): se ele falhar na hora, o aviso da Agenda
  // precisa aparecer — por isso as pendências também são refeitas (sempre com filtro: G6).
  const cancelar = useMutation({
    mutationFn: (reservaId: string) => cancelarReserva(reservaId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: PAGAMENTOS_KEY });
      return invalidar();
    },
    // 0039: a reserva começou enquanto a tela estava aberta ⇒ relê, e o botão some (o `jaComecou` vem do servidor).
    onError: (e) => (recusadaPorJaComecou(e) ? invalidar() : undefined)
  });

  const reagendar = useMutation({
    mutationFn: ({
      reservaId,
      itemId,
      novoInicio
    }: {
      reservaId: string;
      itemId: string;
      novoInicio: string;
    }) => reagendarItem(reservaId, itemId, novoInicio),
    onSuccess: invalidar
  });

  // 0043: marcar/desfazer falta. Sem dinheiro nem aviso: só refaz a agenda (e, pelo prefixo, a área de clientes). Uma
  // recusa (começou para o aparelho e não para o servidor, outro cancelou ou reagendou) também relê — o botão velho some.
  const falta = useMutation({
    mutationFn: ({ reservaId, falta: marcar }: { reservaId: string; falta: boolean }) =>
      marcarFalta(reservaId, marcar),
    onSuccess: invalidar,
    onError: (e) => (recusaDaFalta(e) ? invalidar() : undefined)
  });

  return { cancelar, reagendar, falta };
}

/** Os códigos da api em que a tela da falta está desatualizada (0043): relê em vez de só avisar. */
const CODIGOS_RECUSA_FALTA = new Set(["RESERVA_NAO_COMECOU", "RESERVA_NAO_CONFIRMADA", "RESERVA_NOT_FOUND"]);
export const recusaDaFalta = (e: unknown) => CODIGOS_RECUSA_FALTA.has(codigoErro(e) ?? "");

/**
 * Contagem de reembolsos com falha (0029) — o aviso no topo da Agenda. Os itens só vêm para o dono
 * (a api decide). Refaz no foco (padrão): o lojista resolve no Stripe e volta para a aba.
 */
export function usePendenciasPagamento() {
  return useQuery({ queryKey: PENDENCIAS_PAGAMENTO_KEY, queryFn: obterPendenciasPagamento });
}

/** "Já devolvi pelo Stripe" (só o dono). Refaz as pendências e as reservas (a linha do detalhe muda). */
export function useReembolsoManual() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessaoId: string) => declararReembolsoManual(sessaoId),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: PAGAMENTOS_KEY });
      void qc.invalidateQueries({ queryKey: RESERVAS_KEY });
    }
  });
}

/**
 * 0050 — devolução de cortesia (só o dono). Refaz pagamentos (lista, pendências) e reservas (detalhe, histórico e o
 * detalhe do cliente moram sob `RESERVAS_KEY`) — também no erro: a recusa diz que a tela estava velha.
 */
export function useDevolverCortesia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ reservaId, valorCentavos }: { reservaId: string; valorCentavos: number }) =>
      devolverCortesia(reservaId, valorCentavos),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: PAGAMENTOS_KEY });
      void qc.invalidateQueries({ queryKey: RESERVAS_KEY });
    }
  });
}

/**
 * 0030 — lista de pagamentos online (só o dono; a api responde 403 aos outros). Chave PRIMITIVA, como a Agenda, e
 * `placeholderData` para a página anterior não piscar ao trocar de filtro/página.
 */
export function usePagamentos(filtro: FiltroPagamentos, pagina: number, habilitado: boolean) {
  return useQuery({
    queryKey: [...PAGAMENTOS_KEY, "lista", filtro, pagina] as const,
    queryFn: () => listarPagamentos(filtro, pagina),
    placeholderData: (anterior) => anterior,
    enabled: habilitado
  });
}

/**
 * 0030 — histórico do pagamento de uma reserva (só o dono). Sob a chave das reservas, para o `invalidar` da Agenda
 * (cancelar, reagendar) também refazê-lo.
 */
export function useHistoricoPagamento(reservaId: string | null, habilitado: boolean) {
  return useQuery({
    queryKey: [...RESERVAS_KEY, reservaId, "pagamento"] as const,
    queryFn: () => obterHistoricoPagamento(reservaId!),
    enabled: habilitado && !!reservaId
  });
}
