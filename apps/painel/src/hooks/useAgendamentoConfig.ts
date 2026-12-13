import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgendamentoConfig } from "@aurea/contracts";
import { atualizarConfig, definirPagamentoOnline, obterConfig } from "../lib/api/agendamento";

const KEY = ["agendamento", "config"] as const;

export function useAgendamentoConfig() {
  return useQuery({ queryKey: KEY, queryFn: obterConfig });
}

export function useAtualizarConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: atualizarConfig,
    onSuccess: (data) => qc.setQueryData(KEY, data)
  });
}

/**
 * Modo de cobrança (agendamento/0029). A api devolve SÓ `{ pagamentoOnline }`, e o cache recebe SÓ esse
 * campo, mesclado no que já existe: os campos gerais do objeto seguem os mesmos, e a `ConfigPage` (cujo
 * efeito de `reset` depende de uma chave SEM o `pagamentoOnline`) não descarta a edição em andamento.
 */
export function useDefinirPagamentoOnline() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: definirPagamentoOnline,
    // 0030: o prazo de devolução vem junto, e entra no cache do mesmo jeito (só os campos do card).
    onSuccess: ({ pagamentoOnline, prazoReembolsoHoras }) =>
      qc.setQueryData<AgendamentoConfig>(KEY, (atual) =>
        atual ? { ...atual, pagamentoOnline, prazoReembolsoHoras } : atual
      )
  });
}
