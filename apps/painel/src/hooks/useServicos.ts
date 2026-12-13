import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ServicoInput } from "@aurea/contracts";
import {
  alternarAtivoServico,
  atualizarServico,
  criarServico,
  listarServicos
} from "../lib/api/agendamento";

const KEY = ["agendamento", "servicos"] as const;

export function useServicos() {
  return useQuery({ queryKey: KEY, queryFn: listarServicos });
}

export function useServicoMutations() {
  const qc = useQueryClient();
  const invalidar = () => qc.invalidateQueries({ queryKey: KEY });

  const criar = useMutation({ mutationFn: criarServico, onSuccess: invalidar });
  const atualizar = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ServicoInput }) =>
      atualizarServico(id, input),
    onSuccess: invalidar
  });
  const alternarAtivo = useMutation({
    mutationFn: ({ id, ativo }: { id: string; ativo: boolean }) =>
      alternarAtivoServico(id, ativo),
    onSuccess: invalidar
  });

  return { criar, atualizar, alternarAtivo };
}
