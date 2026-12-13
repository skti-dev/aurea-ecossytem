import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TipoImagemPersonalizacao } from "@aurea/contracts";
import {
  atualizarPersonalizacao,
  obterPersonalizacao,
  removerImagemPersonalizacao,
  subirImagemPersonalizacao
} from "../lib/api/agendamento";

const KEY = ["agendamento", "personalizacao"] as const;

export function usePersonalizacao() {
  return useQuery({ queryKey: KEY, queryFn: obterPersonalizacao });
}

export function useAtualizarPersonalizacao() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: atualizarPersonalizacao,
    onSuccess: (data) => qc.setQueryData(KEY, data)
  });
}

export function useSubirImagem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { tipo: TipoImagemPersonalizacao; arquivo: File }) =>
      subirImagemPersonalizacao(vars.tipo, vars.arquivo),
    onSuccess: (data) => qc.setQueryData(KEY, data)
  });
}

export function useRemoverImagem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tipo: TipoImagemPersonalizacao) => removerImagemPersonalizacao(tipo),
    onSuccess: (data) => qc.setQueryData(KEY, data)
  });
}
