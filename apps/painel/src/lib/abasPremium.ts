import {
  estadoLiberado,
  recursoLiberado,
  type AssinaturaPainel,
  type RecursoPlano
} from "@aurea/contracts";

/**
 * A aba leva o ícone do Premium? (core/0053, D1)
 *
 * Só quando a tela da aba é um recurso de plano que o estabelecimento NÃO tem: módulo liberado e plano abaixo do
 * mínimo. Sem assinatura (carregando ou erro) ⇒ falso, para o ícone não piscar; módulo bloqueado ⇒ falso (aí as abas
 * do módulo nem aparecem). A regra é a mesma função pura da api (`recursoLiberado`), então painel e api não
 * discordam — e o ícone é só sinalização: quem barra é o `portaoRecurso`.
 */
export function abaTravadaPorPlano(
  aba: { recurso?: RecursoPlano },
  assinatura: Pick<AssinaturaPainel, "estado" | "planoKey"> | undefined
): boolean {
  if (!aba.recurso || !assinatura) return false;
  if (!estadoLiberado(assinatura.estado)) return false;
  return !recursoLiberado(assinatura, aba.recurso);
}
