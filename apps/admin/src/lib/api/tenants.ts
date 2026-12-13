import {
  AlterarStatusTenantSaida,
  RessincronizarAssinaturaSaida,
  TenantAdminDetalhe,
  TenantAdminResumo,
  paginaDe,
  type AlterarStatusTenantInput,
  type ListarTenantsQuery,
  type SuspenderTenantInput
} from "@aurea/contracts";
import { api } from "../api.js";
import { ROTAS_ADMIN } from "../rotasAdmin.js";

/**
 * **L1 e L2** — as duas leituras cross-tenant sobre estabelecimentos, e a alavanca.
 *
 * ## Por que TODA resposta passa por `.parse()`
 *
 * ⚠️ **Não é zelo — é o conserto de um bug que o TypeScript não pega.** As datas destas
 * projeções são `z.coerce.date()` (`packages/contracts/src/core/admin.ts:186,211,212`), então
 * `z.infer` diz **`Date`** — mas o que atravessa o `res.json()` da api é **string ISO**. Sem o
 * parse, `tenant.criadoEm.toLocaleDateString("pt-BR")` lança `TypeError` **em runtime**, com o
 * typecheck e o build verdes. O `coerce` faz exatamente essa conversão; é para isso que ele
 * existe.
 *
 * (`admin.ts` é o único schema de saída do monorepo que atravessa a borda com `Date` — o resto
 * usa `z.string().datetime()`. Alinhar o contrato mexeria no `return` da api; validar aqui não
 * mexe em nada.)
 *
 * ## O efeito colateral, que é o melhor da coisa
 *
 * O zod **descarta chave desconhecida**. Com o parse, a projeção fechada deixa de ser uma
 * promessa escrita na spec e vira **barreira de runtime**: se a api um dia passar a devolver um
 * campo a mais — por alguém alargando um `select` sem passar por spec — ele **não chega à
 * tela**. É a invariante 1 sendo aplicada aqui, não só afirmada.
 */

export async function listarTenants(query: ListarTenantsQuery) {
  const res = await api.get(ROTAS_ADMIN.tenants, { params: query });
  return paginaDe(TenantAdminResumo).parse(res.data);
}

export async function detalharTenant(tenantId: string) {
  const res = await api.get(ROTAS_ADMIN.tenant(tenantId));
  return TenantAdminDetalhe.parse(res.data);
}

/**
 * A alavanca — suspender.
 *
 * Desde a core/0035 serve também ao pedido do próprio lojista: a api pausa a cobrança no Stripe e
 * avisa o dono por e-mail com a **categoria pública** (o `motivo` fica só na trilha). A saída diz o
 * que aconteceu com a cobrança (`cobranca`).
 */
export async function suspenderTenant(tenantId: string, input: SuspenderTenantInput) {
  const res = await api.post(ROTAS_ADMIN.suspender(tenantId), input);
  return AlterarStatusTenantSaida.parse(res.data);
}

export async function reativarTenant(tenantId: string, input: AlterarStatusTenantInput) {
  const res = await api.post(ROTAS_ADMIN.reativar(tenantId), input);
  return AlterarStatusTenantSaida.parse(res.data);
}

/**
 * **E2** — ressincronizar a assinatura com o Stripe (core/0043, #72). Pede ao Stripe o estado atual e o
 * aplica pelo caminho único do billing; não muda nada no Stripe. O motivo vai para a trilha.
 */
export async function ressincronizarTenant(tenantId: string, input: AlterarStatusTenantInput) {
  const res = await api.post(ROTAS_ADMIN.ressincronizar(tenantId), input);
  return RessincronizarAssinaturaSaida.parse(res.data);
}
