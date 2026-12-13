import { Navigate, Outlet } from "react-router-dom";
import { estadoLiberado } from "@aurea/contracts";
import { useAssinatura } from "../hooks/useAssinatura";
import { Esqueleto } from "@aurea/ui";

/**
 * PAYWALL (0004). Guarda as rotas do módulo: sem assinatura valendo, o lojista não entra —
 * cai na tela de Assinatura, que explica a situação e diz o que fazer.
 *
 * Por que uma guarda de rota e não só o interceptor de 402: o interceptor reage a uma
 * requisição que já falhou, então o lojista veria a tela piscar antes de ser redirecionado.
 * Aqui ele nem chega a montar a tela bloqueada. O interceptor continua existindo como rede
 * para o caso de o acesso cair no meio de uma sessão já aberta.
 *
 * Duas decisões sobre estados incertos:
 * - **carregando** ⇒ não decide nada ainda. Redirecionar antes de saber produziria um pulo
 *   para o paywall em toda navegação de quem está em dia.
 * - **erro ao consultar** ⇒ deixa passar. A API é a autoridade sobre o acesso e vai devolver
 *   402 nas rotas do módulo se for o caso; trancar o painel por causa de uma falha de rede
 *   nossa puniria o lojista por um problema que não é dele.
 */
export function ExigeAssinatura() {
  const { data: assinatura, isLoading, isError } = useAssinatura();

  if (isLoading) {
    return <Esqueleto linhas={3} altura={80} className="p-6" />;
  }

  if (isError || !assinatura) {
    return <Outlet />;
  }

  // core/0039: a lista de estados liberados mora no contrato (`estadoLiberado`), a mesma que a
  // api usa no recurso por plano — duas listas à mão divergiriam.
  return !estadoLiberado(assinatura.estado) ? <Navigate to="/assinatura" replace /> : <Outlet />;
}

/** O módulo está liberado? Usado pelo layout para não oferecer navegação sem saída. */
export function useModuloLiberado(): boolean {
  const { data: assinatura } = useAssinatura();
  if (!assinatura) {
    return true;
  }
  return estadoLiberado(assinatura.estado);
}
