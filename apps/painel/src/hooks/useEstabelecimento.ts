import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  alterarNomeEstabelecimento,
  obterEstabelecimento,
  obterHistoricoNome
} from "../lib/api/estabelecimento";

const KEY = ["estabelecimento"] as const;
const KEY_HISTORICO = ["estabelecimento", "historico-nome"] as const;

/**
 * Nome e link público do estabelecimento (core/0016) — a FONTE do nome no painel.
 *
 * Substitui o `tenant` do `AuthContext` como fonte do nome: aquele só é preenchido no login, e
 * depois de um F5 fica `null` (o `/auth/me` não devolve tenant) — as mensagens de WhatsApp saíam
 * sem o nome. Na troca de sessão esta chave é descartada junto com todo o resto (core/0014).
 */
export function useEstabelecimento() {
  return useQuery({ queryKey: KEY, queryFn: obterEstabelecimento });
}

export function useAlterarNomeEstabelecimento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: alterarNomeEstabelecimento,
    // ⚠️ Síncrono até o `setQueryData` — premissa da época de sessão (`lib/sessao.ts`).
    // Corpo de BLOCO, sem `return` (core/0040): no TanStack v5 a promise devolvida pelo `onSuccess` é aguardada, e o
    // toast e o `isPending` do card esperariam o refetch do histórico.
    onSuccess: (data) => {
      qc.setQueryData(KEY, data);
      void qc.invalidateQueries({ queryKey: KEY_HISTORICO });
    }
  });
}

/**
 * Histórico do nome (core/0040) — só o dono; quem monta é o `HistoricoNome`, e só para o dono. Na troca de sessão
 * esta chave é descartada junto com todo o resto (`limparDadosDaSessao`).
 */
export function useHistoricoNome() {
  return useQuery({ queryKey: KEY_HISTORICO, queryFn: obterHistoricoNome });
}
