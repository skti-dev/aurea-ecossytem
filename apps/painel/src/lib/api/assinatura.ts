import type {
  AssinaturaPainel,
  FluxoPortal,
  PlanoDisponivel,
  PlanoKey,
  PortalInput,
  RetornoPortal,
  SessaoCobranca
} from "@aurea/contracts";
import { api } from "../api";

/**
 * Situação da assinatura do estabelecimento (0004).
 *
 * Esta rota é a única do painel que NÃO passa pelo portão de entitlement — de propósito:
 * é ela que explica ao lojista por que as outras pararam de responder. Por isso continua
 * funcionando com o acesso vencido, que é justamente quando ela importa.
 */
export async function obterAssinatura(): Promise<AssinaturaPainel> {
  const { data } = await api.get<AssinaturaPainel>("/assinatura");
  return data;
}

/**
 * Inicia a assinatura (0005): devolve a URL do checkout hospedado do Stripe.
 *
 * Como a rota de leitura acima, esta NÃO passa pelo portão de entitlement — e pelo motivo
 * simétrico: é ela que resolve o bloqueio. Tem que funcionar justamente com o acesso vencido.
 */
export async function criarCheckout(planoKey: PlanoKey): Promise<SessaoCobranca> {
  const { data } = await api.post<SessaoCobranca>("/assinatura/checkout", { planoKey });
  return data;
}

/**
 * Planos vendáveis, com o preço lido do Stripe (0005).
 *
 * Plano sem preço configurado simplesmente não vem na lista — a API não oferece o que não
 * conseguiria cobrar. Se a lista voltar vazia, é configuração faltando, não erro do lojista.
 */
export async function listarPlanos(): Promise<PlanoDisponivel[]> {
  const { data } = await api.get<PlanoDisponivel[]>("/assinatura/planos");
  return data;
}

/**
 * Portal de cobrança do Stripe (0005): trocar cartão, ver faturas, cancelar.
 *
 * core/0039: com `fluxo: "trocar_plano"`, abre direto na troca de plano (o convite do recurso
 * travado). Sem fluxo, nenhum corpo — o portal comum de sempre.
 */
export async function criarPortal(fluxo?: FluxoPortal, retorno?: RetornoPortal): Promise<SessaoCobranca> {
  // agendamento/0044: `retorno` escolhe a tela de volta (lista fechada; a api monta a URL).
  const corpo: PortalInput = { ...(fluxo ? { fluxo } : {}), ...(retorno ? { retorno } : {}) };
  const { data } = await api.post<SessaoCobranca>(
    "/assinatura/portal",
    Object.keys(corpo).length ? corpo : undefined
  );
  return data;
}
