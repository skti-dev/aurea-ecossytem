import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChaveCliente } from "@aurea/contracts";
import {
  criarAnotacao,
  editarAnotacao,
  excluirAnotacao,
  listarAnotacoes,
  listarAnotacoesDaReserva,
  resumoAnotacoesReserva
} from "../lib/api/agendamento";
import { codigoErro } from "../lib/erros";
import { valorDaChave } from "../lib/anotacoesCliente";

/**
 * Anotações do cliente (agendamento/0045). Prefixo PRÓPRIO, fora de `["agendamento", "reservas"]`: escrever uma nota
 * refaz a lista do cliente e o quadro da agenda juntos, sem refazer a agenda nem a lista de clientes. A chave do cliente
 * vive só aqui (memória), nunca na URL.
 */
const ANOTACOES_KEY = ["agendamento", "anotacoes"] as const;

/** Códigos em que o estado mudou por baixo (nota sumiu, cliente sumiu, teto): refazer a lista depois do toast. */
const RELER_EM = new Set(["ANOTACAO_NAO_ENCONTRADA", "CLIENTE_NAO_ENCONTRADO", "LIMITE_ANOTACOES"]);

export function useAnotacoesCliente(chave: ChaveCliente | null) {
  return useQuery({
    queryKey: [...ANOTACOES_KEY, "cliente", chave?.tipo ?? null, chave ? valorDaChave(chave) : null] as const,
    queryFn: () => listarAnotacoes(chave!),
    enabled: !!chave
  });
}

export function useResumoAnotacoesReserva(reservaId: string) {
  return useQuery({
    queryKey: [...ANOTACOES_KEY, "reserva", reservaId] as const,
    queryFn: () => resumoAnotacoesReserva(reservaId)
  });
}

/** Todas as notas do cliente da reserva — só quando o "Ver todas" do quadro da agenda é tocado (`ativo`). */
export function useAnotacoesDaReserva(reservaId: string, ativo: boolean) {
  return useQuery({
    queryKey: [...ANOTACOES_KEY, "reserva", reservaId, "todas"] as const,
    queryFn: () => listarAnotacoesDaReserva(reservaId),
    enabled: ativo
  });
}

export function useAnotacaoMutations() {
  const qc = useQueryClient();
  // 0047 (P4 da crítica): a lista de clientes mostra quantas notas cada um tem e a busca procura no texto delas —
  // escrever uma nota refaz também a LISTA (só ela; nem o detalhe nem a agenda).
  const invalidar = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ANOTACOES_KEY }),
      qc.invalidateQueries({ queryKey: ["agendamento", "reservas", "clientes", "lista"] })
    ]);
  const aoErrar = (e: unknown) => {
    const codigo = codigoErro(e);
    if (codigo && RELER_EM.has(codigo)) void invalidar();
  };

  const criar = useMutation({
    mutationFn: ({ chave, texto }: { chave: ChaveCliente; texto: string }) => criarAnotacao(chave, texto),
    onSuccess: invalidar,
    onError: aoErrar
  });
  const editar = useMutation({
    mutationFn: ({ id, texto }: { id: string; texto: string }) => editarAnotacao(id, texto),
    onSuccess: invalidar,
    onError: aoErrar
  });
  const excluir = useMutation({
    mutationFn: (id: string) => excluirAnotacao(id),
    onSuccess: invalidar,
    onError: aoErrar
  });
  return { criar, editar, excluir };
}
