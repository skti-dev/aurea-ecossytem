import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  alternarModoExpediente,
  criarBloqueio,
  definirDisponibilidade,
  definirExpedienteGeral,
  impactoExpediente,
  listarBloqueios,
  listarDisponibilidade,
  obterExpedienteGeral,
  removerBloqueio,
  type BloqueioPayload,
  type FaixaPayload
} from "../lib/api/agendamento";

const dispKey = (profissionalId: string) =>
  ["agendamento", "disponibilidade", profissionalId] as const;
const geralKey = ["agendamento", "disponibilidade-geral"] as const;
const profissionaisKey = ["agendamento", "profissionais"] as const;
const bloqueiosKey = ["agendamento", "bloqueios"] as const;

export function useDisponibilidade(profissionalId: string | null) {
  return useQuery({
    queryKey: dispKey(profissionalId ?? ""),
    queryFn: () => listarDisponibilidade(profissionalId!),
    enabled: !!profissionalId
  });
}

export function useDefinirDisponibilidade(profissionalId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (faixas: FaixaPayload[]) =>
      definirDisponibilidade(profissionalId!, faixas),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: dispKey(profissionalId ?? "") })
  });
}

export function useExpedienteGeral() {
  return useQuery({ queryKey: geralKey, queryFn: obterExpedienteGeral });
}

export function useDefinirExpedienteGeral() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (faixas: FaixaPayload[]) => definirExpedienteGeral(faixas),
    onSuccess: () => qc.invalidateQueries({ queryKey: geralKey })
  });
}

/**
 * Prévia do impacto de um expediente PROPOSTO (0017). É `useMutation` (não `useQuery`) porque
 * é uma pergunta pontual com corpo — e porque cada resolução de conflito precisa reconsultar
 * do zero, sem cache no meio.
 */
export function useImpactoExpediente() {
  return useMutation({
    mutationFn: ({
      profissionalId,
      faixas
    }: {
      profissionalId: string | null;
      faixas: FaixaPayload[];
    }) => impactoExpediente(profissionalId, faixas)
  });
}

/** Alterna o modo de expediente do profissional (seguir o geral ⇄ específico). */
export function useAlternarModoExpediente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      profissionalId,
      segueGeral
    }: {
      profissionalId: string;
      segueGeral: boolean;
    }) => alternarModoExpediente(profissionalId, segueGeral),
    onSuccess: (_data, { profissionalId }) => {
      qc.invalidateQueries({ queryKey: profissionaisKey });
      qc.invalidateQueries({ queryKey: dispKey(profissionalId) });
    }
  });
}

export function useBloqueios() {
  return useQuery({ queryKey: bloqueiosKey, queryFn: listarBloqueios });
}

export function useBloqueioMutations() {
  const qc = useQueryClient();
  const invalidar = () => qc.invalidateQueries({ queryKey: bloqueiosKey });

  const criar = useMutation({
    mutationFn: (input: BloqueioPayload) => criarBloqueio(input),
    onSuccess: invalidar
  });
  const remover = useMutation({
    mutationFn: (id: string) => removerBloqueio(id),
    onSuccess: invalidar
  });

  return { criar, remover };
}
