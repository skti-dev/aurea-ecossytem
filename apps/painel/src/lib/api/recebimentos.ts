import type {
  ConfirmarVinculoRecebimentoInput,
  ContaRecebimentoPainel,
  SessaoCadastroRecebimento,
  SessaoVinculoRecebimento
} from "@aurea/contracts";
import { api } from "../api";

/**
 * Estado da conta de recebimento (core/0020). Como `/assinatura`, NÃO passa pelo portão de
 * entitlement: a conta é do estabelecimento, e dá para acompanhá-la com a assinatura vencida.
 * Os `detalhes` só vêm para o dono.
 */
export async function obterRecebimentos(): Promise<ContaRecebimentoPainel> {
  const { data } = await api.get<ContaRecebimentoPainel>("/recebimentos");
  return data;
}

/**
 * Link do cadastro hospedado pelo Stripe. Só o dono (403 para os outros). O link expira em minutos,
 * então é gerado a cada clique e usado na hora — nunca guardado. Corpo vazio: o servidor sabe de
 * quem é a conta.
 */
export async function iniciarCadastroRecebimento(): Promise<SessaoCadastroRecebimento> {
  const { data } = await api.post<SessaoCadastroRecebimento>("/recebimentos/cadastro", {});
  return data;
}

/**
 * Vínculo da conta Stripe que o lojista JÁ TEM (core/0041). Só o dono. Devolve a URL de autorização do Stripe, montada
 * pela api (corpo vazio: o servidor sabe de quem é o pedido).
 */
export async function iniciarVinculoRecebimento(): Promise<SessaoVinculoRecebimento> {
  const { data } = await api.post<SessaoVinculoRecebimento>("/recebimentos/vinculo", {});
  return data;
}

/**
 * O que o Stripe devolveu na volta. UMA vez por código: a api consome o pedido antes de falar com o Stripe, e trocar o
 * mesmo código duas vezes revogaria a conexão.
 */
export async function confirmarVinculoRecebimento(
  input: ConfirmarVinculoRecebimentoInput
): Promise<ContaRecebimentoPainel> {
  const { data } = await api.post<ContaRecebimentoPainel>("/recebimentos/vinculo/confirmar", input);
  return data;
}
