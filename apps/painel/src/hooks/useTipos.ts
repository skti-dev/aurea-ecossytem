import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TipoInputEntrada, VinculoTipo } from "@aurea/contracts";
import {
  atualizarTipo,
  criarTipo,
  definirTiposDoServico,
  excluirTipo,
  listarTipos
} from "../lib/api/agendamento";

const KEY = ["agendamento", "tipos"] as const;
const KEY_SERVICOS = ["agendamento", "servicos"] as const;

/** Tipos que complementam o serviço (0025). */
export function useTipos() {
  return useQuery({ queryKey: KEY, queryFn: listarTipos });
}

export function useTipoMutations() {
  const qc = useQueryClient();
  const invalidarTipos = () => qc.invalidateQueries({ queryKey: KEY });
  // Excluir um tipo leva os vínculos junto (cascade): os serviços mudam também.
  const invalidarTudo = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: KEY }),
      qc.invalidateQueries({ queryKey: KEY_SERVICOS })
    ]);

  const criar = useMutation({ mutationFn: criarTipo, onSuccess: invalidarTipos });
  const atualizar = useMutation({
    mutationFn: ({ id, input }: { id: string; input: TipoInputEntrada }) => atualizarTipo(id, input),
    onSuccess: invalidarTipos
  });
  const excluir = useMutation({ mutationFn: excluirTipo, onSuccess: invalidarTudo });
  const definirDoServico = useMutation({
    mutationFn: ({ id, tipos }: { id: string; tipos: VinculoTipo[] }) =>
      definirTiposDoServico(id, tipos),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY_SERVICOS })
  });

  return { criar, atualizar, excluir, definirDoServico };
}
