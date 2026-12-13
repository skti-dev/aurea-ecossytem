import type {
  AlterarNomeEstabelecimentoInput,
  Estabelecimento,
  HistoricoNomeEstabelecimento
} from "@aurea/contracts";
import { api } from "../api";

/**
 * Dados de conta do estabelecimento (core/0016). Rotas de CORE, fora do portão de entitlement
 * (como `/assinatura`): o nome é dado da conta, não recurso de módulo.
 */
export async function obterEstabelecimento(): Promise<Estabelecimento> {
  const { data } = await api.get<Estabelecimento>("/estabelecimento");
  return data;
}

/** Só o dono consegue — a api responde `403 PAPEL_INSUFICIENTE` para os outros papéis. */
export async function alterarNomeEstabelecimento(
  input: AlterarNomeEstabelecimentoInput
): Promise<Estabelecimento> {
  const { data } = await api.put<Estabelecimento>("/estabelecimento/nome", input);
  return data;
}

/** Histórico do nome (core/0040). Só o dono — a api responde `403 PAPEL_INSUFICIENTE` para os outros papéis. */
export async function obterHistoricoNome(): Promise<HistoricoNomeEstabelecimento> {
  const { data } = await api.get<HistoricoNomeEstabelecimento>("/estabelecimento/nome/historico");
  return data;
}
