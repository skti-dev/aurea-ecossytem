import { useQuery } from "@tanstack/react-query";
import { diasAte, type AssinaturaPainel } from "@aurea/contracts";
import { listarPlanos, obterAssinatura } from "../lib/api/assinatura";

const KEY = ["assinatura"] as const;

/** De quanto em quanto tempo reconsultar enquanto esperamos o webhook (0005). */
const INTERVALO_CONFIRMACAO_MS = 2000;

export function useAssinatura() {
  return useQuery({ queryKey: KEY, queryFn: obterAssinatura });
}

/**
 * Planos vendáveis (0005). Cacheados por bastante tempo: preço muda raramente, e a API já
 * serve de um cache curto do Stripe.
 */
export function usePlanos() {
  return useQuery({
    queryKey: ["assinatura", "planos"] as const,
    queryFn: listarPlanos,
    staleTime: 5 * 60 * 1000
  });
}

/**
 * Igual à `useAssinatura`, mas reconsultando enquanto a assinatura ainda não virou paga (0005).
 *
 * Serve ao retorno do checkout. O pagamento é confirmado pelo WEBHOOK, não pelo navegador do
 * lojista voltando — então há uma janela de alguns segundos em que ele já pagou e a tela ainda
 * mostra o estado antigo. Sem isto, ele veria o paywall depois de pagar e concluiria que deu
 * errado.
 *
 * A reconsulta se desliga sozinha quando o estado vira `ativa`. Se o webhook demorar mais que
 * isso, quem decide o que dizer é a tela — e o que ela diz não é "erro", porque o pagamento
 * foi feito.
 */
export function useAssinaturaAguardandoPagamento(aguardando: boolean) {
  return useQuery({
    queryKey: KEY,
    queryFn: obterAssinatura,
    refetchInterval: (query) =>
      aguardando && query.state.data?.estado !== "ativa" ? INTERVALO_CONFIRMACAO_MS : false
  });
}

/**
 * Quantos dias faltam até o acesso acabar. Calculado AQUI, no navegador, e não no servidor:
 * "faltam X dias" depende do fuso de quem olha, e quem sabe disso é a máquina do lojista.
 * `null` quando não há prazo (assinatura paga).
 */
export function diasRestantes(assinatura: AssinaturaPainel | undefined): number | null {
  if (!assinatura?.fimDoAcesso) {
    return null;
  }
  return diasAte(new Date(), new Date(assinatura.fimDoAcesso));
}

/** Dias até o fim do TESTE (antes da graça) — `null` se não há teste em curso. */
export function diasDeTesteRestantes(
  assinatura: AssinaturaPainel | undefined
): number | null {
  if (!assinatura?.trialEndsAt) {
    return null;
  }
  return diasAte(new Date(), new Date(assinatura.trialEndsAt));
}
