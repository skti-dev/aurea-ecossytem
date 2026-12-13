import { AuditoriaItem, paginaDe, type ListarAuditoriaQuery } from "@aurea/contracts";
import { api } from "../api.js";
import { ROTAS_ADMIN } from "../rotasAdmin.js";

/**
 * **L4** — a trilha.
 *
 * ⚠️ O `tenantId` do filtro é **alvo, nunca escopo**: ele diz "sobre qual estabelecimento foi a
 * ação", e não delimita dado de tenant nenhum. Os eventos que mais importam — tentativa de
 * login com e-mail que não existe — têm `tenantId: null` e `adminId: null` justamente por não
 * terem alvo nem conta atrás deles.
 */
export async function listarAuditoria(query: ListarAuditoriaQuery) {
  const res = await api.get(ROTAS_ADMIN.auditoria, { params: query });
  return paginaDe(AuditoriaItem).parse(res.data);
}
