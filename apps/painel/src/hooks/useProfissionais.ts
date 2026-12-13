import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ProfissionalInput } from "@aurea/contracts";
import {
  atualizarProfissional,
  criarProfissional,
  definirServicosDoProfissional,
  listarProfissionais
} from "../lib/api/agendamento";

const KEY = ["agendamento", "profissionais"] as const;

export function useProfissionais() {
  return useQuery({ queryKey: KEY, queryFn: listarProfissionais });
}

export function useProfissionalMutations() {
  const qc = useQueryClient();
  const invalidar = () => qc.invalidateQueries({ queryKey: KEY });

  const criar = useMutation({ mutationFn: criarProfissional, onSuccess: invalidar });
  const atualizar = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ProfissionalInput }) =>
      atualizarProfissional(id, input),
    onSuccess: invalidar
  });
  const definirServicos = useMutation({
    mutationFn: ({ id, servicoIds }: { id: string; servicoIds: string[] }) =>
      definirServicosDoProfissional(id, servicoIds),
    onSuccess: invalidar
  });

  return { criar, atualizar, definirServicos };
}
