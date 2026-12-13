import { useCallback, useState } from "react";
import type { AgendamentoAfetado } from "@aurea/contracts";
import { useImpactoExpediente } from "./useDisponibilidade";
import type { FaixaPayload } from "../lib/api/agendamento";

/** O expediente proposto cujo impacto está sendo resolvido. `profissionalId` null = geral. */
export interface AlvoExpediente {
  profissionalId: string | null;
  faixas: FaixaPayload[];
}

/**
 * Estado do fluxo de conflitos de expediente (0017), compartilhado pelas duas portas que
 * podem tomar `AGENDAMENTO_AFETADO`: salvar as faixas e voltar a seguir o expediente geral.
 *
 * A lista NUNCA é editada localmente — `recarregar()` reconsulta o servidor a cada resolução,
 * que é o que mantém o loop correto quando entra reserva nova no meio do caminho.
 */
export function useConflitosExpediente() {
  const impacto = useImpactoExpediente();
  const [alvo, setAlvo] = useState<AlvoExpediente | null>(null);
  const [afetados, setAfetados] = useState<AgendamentoAfetado[]>([]);

  const consultar = useCallback(
    async (a: AlvoExpediente) => {
      const { afetados: lista } = await impacto.mutateAsync(a);
      setAfetados(lista);
      return lista;
    },
    [impacto]
  );

  /** Abre o fluxo para um expediente proposto (chamado quando o servidor devolve 409). */
  const abrir = useCallback(
    async (a: AlvoExpediente) => {
      setAlvo(a);
      await consultar(a);
    },
    [consultar]
  );

  /** Reconsulta o que ainda falta resolver. */
  const recarregar = useCallback(() => {
    if (alvo) void consultar(alvo);
  }, [alvo, consultar]);

  const fechar = useCallback(() => setAlvo(null), []);

  return {
    alvo,
    afetados,
    aberto: alvo !== null,
    recarregando: impacto.isPending,
    abrir,
    recarregar,
    fechar
  };
}
