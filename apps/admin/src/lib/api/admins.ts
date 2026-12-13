import {
  AdminConta,
  AdminContaSaida,
  SenhaGeradaAdminSaida,
  type CriarAdminInput,
  type GerirAdminInput
} from "@aurea/contracts";
import { z } from "zod";
import { api } from "../api.js";
import { ROTAS_ADMIN } from "../rotasAdmin.js";

/**
 * Gestão das contas de super-admin (core/0044, #49/#59) — **G1 a G5**.
 *
 * Não é leitura cross-tenant: `PlatformAdmin` não tem `tenantId`. Toda resposta passa pelo `.parse()` do contrato,
 * pelo mesmo motivo do resto do app (datas como `Date`; chave desconhecida descartada).
 *
 * ⚠️ As escritas pedem o **código atual do autenticador** de quem age (`codigoTotp`). Três delas devolvem uma
 * **senha gerada** — a única vez que ela existe em claro. Quem chama a mostra e a esquece: nada de cache de query,
 * storage ou log (ver `useGerirAdmin`).
 */

export async function listarAdmins() {
  const res = await api.get(ROTAS_ADMIN.admins);
  return z.array(AdminConta).parse(res.data);
}

export async function criarAdmin(input: CriarAdminInput) {
  const res = await api.post(ROTAS_ADMIN.criarAdmin, input);
  return SenhaGeradaAdminSaida.parse(res.data);
}

export async function redefinirSenhaAdmin(adminId: string, input: GerirAdminInput) {
  const res = await api.post(ROTAS_ADMIN.redefinirSenhaAdmin(adminId), input);
  return SenhaGeradaAdminSaida.parse(res.data);
}

export async function desativarAdmin(adminId: string, input: GerirAdminInput) {
  const res = await api.post(ROTAS_ADMIN.desativarAdmin(adminId), input);
  return AdminContaSaida.parse(res.data);
}

export async function reativarAdmin(adminId: string, input: GerirAdminInput) {
  const res = await api.post(ROTAS_ADMIN.reativarAdmin(adminId), input);
  return SenhaGeradaAdminSaida.parse(res.data);
}
