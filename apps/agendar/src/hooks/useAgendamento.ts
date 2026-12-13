import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CancelarReservaPorTokenInput,
  ConfirmarReservaInput,
  CriarHoldInputEntrada,
  IniciarPagamentoInput,
  SituacaoPagamento
} from "@aurea/contracts";
import * as apiAg from "../lib/api/agendamento";
import { tokenReservaValido } from "../lib/token";
import { codigoErro } from "../lib/format";

/**
 * Janela de dias consultada de uma vez (agendamento/0051, #101). `de`/`ate` são dias civis no fuso do TENANT, que o
 * cliente não sabe — e não precisa: o servidor recorta `de` para cima até o hoje do tenant e `ate` ao horizonte.
 * Basta nunca pedir `de` depois desse hoje. Como todo fuso civil fica entre UTC−12 e UTC+14, o hoje do tenant é
 * sempre o dia UTC −1, o próprio ou +1; então pedimos de UTC−1 até UTC+`dias`+1 (23 dias, longe do teto de 62).
 *
 * Antes era `toISOString()` sobre o agora: depois das 21h em Brasília o `de` já era amanhã e sumiam os horários
 * restantes de hoje. Tudo em UTC (meio-dia, sem salto de horário de verão), sem depender do fuso do aparelho.
 * A janela é recalculada a cada busca, na `queryFn`; as datas ficam FORA da chave para a grade não voltar a
 * "Carregando" na virada do dia UTC (21h em Brasília).
 */
export function janela(agora: Date = new Date(), dias = 21): { de: string; ate: string } {
  const diaUTC = (n: number) =>
    new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate() + n, 12))
      .toISOString()
      .slice(0, 10);
  return { de: diaUTC(-1), ate: diaUTC(dias + 1) };
}

export function usePersonalizacao(slug: string) {
  return useQuery({
    queryKey: ["personalizacao", slug],
    queryFn: () => apiAg.obterPersonalizacao(slug),
    // Branding muda pouco; evita reflicker ao navegar entre passos.
    staleTime: 5 * 60 * 1000
  });
}

export function useServicos(slug: string) {
  return useQuery({
    queryKey: ["servicos", slug],
    queryFn: () => apiAg.listarServicos(slug)
  });
}

export function useProfissionais(slug: string, servicoId?: string) {
  return useQuery({
    queryKey: ["profissionais", slug, servicoId],
    queryFn: () => apiAg.listarProfissionais(slug, servicoId),
    enabled: !!servicoId
  });
}

export function useSlots(
  slug: string,
  profissionalId?: string,
  servicoId?: string,
  /** Opções escolhidas (0025): mudam a duração e, por isso, os horários — entram na chave. */
  opcoes: readonly string[] = []
) {
  return useQuery({
    queryKey: ["slots", slug, profissionalId, servicoId, [...opcoes].sort().join(",")],
    queryFn: () =>
      apiAg.consultarSlots(slug, {
        profissionalId: profissionalId!,
        servicoId: servicoId!,
        opcoes,
        ...janela()
      }),
    enabled: !!profissionalId && !!servicoId
  });
}

export function useCriarHold(slug: string) {
  return useMutation({
    mutationFn: (input: CriarHoldInputEntrada) => apiAg.criarHold(slug, input)
  });
}

export function useConfirmarReserva(slug: string) {
  return useMutation({
    mutationFn: (vars: { reservaId: string; input: ConfirmarReservaInput }) =>
      apiAg.confirmarReserva(slug, vars.reservaId, vars.input)
  });
}

export function useReservaPorToken(slug: string, token: string) {
  return useQuery({
    queryKey: ["reserva", slug, token],
    queryFn: () => apiAg.consultarReservaPorToken(slug, token),
    // 0021: só busca token no formato exato; o resto nem sai do navegador.
    enabled: tokenReservaValido(token)
  });
}

export function useCancelarReserva(slug: string, token: string) {
  const qc = useQueryClient();
  return useMutation({
    // 0030: com pagamento online, o valor que a tela mostrou (só comparado pelo servidor).
    mutationFn: (input: CancelarReservaPorTokenInput = {}) => apiAg.cancelarReservaPorToken(slug, token, input),
    onSuccess: (reserva) => {
      qc.setQueryData(["reserva", slug, token], reserva);
      // 0024 (C6): voltando para "Minhas reservas", a reserva já aparece como cancelada.
      void qc.invalidateQueries({ queryKey: ["minhasReservas", slug] });
    },
    onError: (erro) => {
      // 0030 (H5): a prévia do servidor mudou (o prazo venceu, chegou uma contestação) — relê a reserva para a tela
      // mostrar a prévia nova antes de uma nova confirmação. 0039: a reserva começou com a página aberta — relê, e o
      // botão dá lugar ao "fale com o estabelecimento".
      if (
        codigoErro(erro) === "CONDICAO_DE_REEMBOLSO_MUDOU" ||
        codigoErro(erro) === "REEMBOLSO_NAO_CONFIRMADO" ||
        codigoErro(erro) === "RESERVA_JA_COMECOU"
      ) {
        void qc.invalidateQueries({ queryKey: ["reserva", slug, token] });
      }
    }
  });
}

// --- Pagamento online na reserva (0029) ---
// Escritas: `retry: 0` do `QueryClient` (POST não idempotente). O corpo sai parseado em `lib/api`.

export function useIniciarPagamento(slug: string) {
  return useMutation({
    mutationFn: (vars: { reservaId: string; input: IniciarPagamentoInput }) =>
      apiAg.iniciarPagamento(slug, vars.reservaId, vars.input)
  });
}

export function usePagarNoLocal(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { reservaId: string; segredoHold: string }) =>
      apiAg.pagarNoLocal(slug, vars.reservaId, { segredoHold: vars.segredoHold }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["minhasReservas", slug] })
  });
}

/**
 * A situação do pagamento, como QUERY (a tela de retorno pergunta em intervalo). O `intervalo` é a
 * política pura de `lib/pagamento.ts` (`intervaloPolling`); aba em segundo plano não pergunta. O segredo
 * NÃO entra na chave (ele é a prova de posse; a chave vira cache e devtools).
 */
export function useSituacaoPagamento(
  slug: string,
  reservaId: string,
  segredoHold: string | null,
  intervalo: (dados: SituacaoPagamento | undefined, erro: unknown) => number | false
) {
  return useQuery({
    queryKey: ["situacaoPagamento", slug, reservaId],
    queryFn: () => apiAg.consultarSituacaoPagamento(slug, reservaId, { segredoHold: segredoHold! }),
    enabled: !!segredoHold,
    refetchInterval: (query) => intervalo(query.state.data, query.state.error),
    refetchIntervalInBackground: false
  });
}
