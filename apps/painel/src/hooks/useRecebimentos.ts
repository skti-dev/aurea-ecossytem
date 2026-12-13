import { useQuery } from "@tanstack/react-query";
import { obterRecebimentos } from "../lib/api/recebimentos";
import { INTERVALO_RETORNO_MS, deveReconsultar } from "../lib/recebimentos";

export const KEY_RECEBIMENTOS = ["recebimentos"] as const;

/**
 * Estado da conta de recebimento (core/0020).
 *
 * `voltouDoCadastroEm` liga uma reconsulta CURTA depois da volta do Stripe (5 s, por no máximo
 * 60 s, só em análise/cadastro pendente), no molde de `useAssinaturaAguardandoPagamento`. Ela relê
 * o NOSSO banco — o cooldown do servidor segura o Stripe — para pegar o webhook que chega
 * segundos depois da volta.
 *
 * O `refetchOnWindowFocus` padrão é inofensivo aqui pelo mesmo motivo: cada foco é um GET, e quem
 * decide se vale ir ao Stripe é o servidor.
 */
export function useRecebimentos(voltouDoCadastroEm: number | null = null) {
  return useQuery({
    queryKey: KEY_RECEBIMENTOS,
    queryFn: obterRecebimentos,
    refetchInterval: (query) =>
      deveReconsultar(query.state.data?.estado, voltouDoCadastroEm, Date.now())
        ? INTERVALO_RETORNO_MS
        : false
  });
}
