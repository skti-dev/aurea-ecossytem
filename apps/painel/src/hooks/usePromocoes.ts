import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PromocaoInputEntrada } from "@aurea/contracts";
import {
  atualizarPromocao,
  criarPromocao,
  excluirPromocao,
  listarPromocoes,
  pausarPromocao,
  retomarPromocao
} from "../lib/api/promocoes";

const KEY = ["agendamento", "promocoes"] as const;

export function usePromocoes() {
  return useQuery({ queryKey: KEY, queryFn: listarPromocoes });
}

export function usePromocaoMutations() {
  const qc = useQueryClient();
  const invalidar = () => qc.invalidateQueries({ queryKey: KEY });

  const criar = useMutation({ mutationFn: criarPromocao, onSuccess: invalidar });
  const atualizar = useMutation({
    mutationFn: ({ id, input }: { id: string; input: PromocaoInputEntrada }) => atualizarPromocao(id, input),
    onSuccess: invalidar
  });
  const alternar = useMutation({
    mutationFn: ({ id, ativa }: { id: string; ativa: boolean }) => (ativa ? retomarPromocao(id) : pausarPromocao(id)),
    onSuccess: invalidar
  });
  const excluir = useMutation({ mutationFn: excluirPromocao, onSuccess: invalidar });

  return { criar, atualizar, alternar, excluir };
}
