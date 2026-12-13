import {
  AdminDesafio,
  AdminSessao,
  type AdminCodigoInput,
  type AdminLoginInput,
  type AdminRecuperacaoInput
} from "@aurea/contracts";
import { api } from "../api.js";
import { ROTAS_ADMIN } from "../rotasAdmin.js";

/**
 * As quatro rotas anônimas do login. Nenhuma delas emite sessão sem o segundo fator.
 *
 * ⚠️ **Toda resposta passa por `.parse()`** — ver o docstring de `tenants.ts`, onde a razão
 * (as datas) fica visível. Aqui o `parse` ainda vale por outro motivo: `AdminSessao` traz
 * `codigosRecuperacao` **só** na ativação do TOTP, e o schema é quem diz isso.
 */

/** Passo 1: senha ⇒ **desafio**, nunca sessão. Rate-limit de 5 por IP a cada 15 minutos. */
export async function entrarComSenha(input: AdminLoginInput) {
  const res = await api.post(ROTAS_ADMIN.login, input);
  return AdminDesafio.parse(res.data);
}

/** Passo 2: código do app autenticador ⇒ sessão. */
export async function concluirComTotp(input: AdminCodigoInput) {
  const res = await api.post(ROTAS_ADMIN.loginTotp, input);
  return AdminSessao.parse(res.data);
}

/**
 * Primeiro acesso: ativa o TOTP e devolve os 10 códigos de recuperação — **uma única vez**.
 *
 * ⚠️ Não há rota que os liste de novo: o servidor guarda apenas o hash. Quem recebe esta
 * resposta é a última parte do sistema que os vê.
 */
export async function ativarTotp(input: AdminCodigoInput) {
  const res = await api.post(ROTAS_ADMIN.totpAtivar, input);
  return AdminSessao.parse(res.data);
}

/** Quebra-vidro: código de recuperação ⇒ sessão. **Ainda exige a senha** (via desafio). */
export async function entrarComRecuperacao(input: AdminRecuperacaoInput) {
  const res = await api.post(ROTAS_ADMIN.loginRecuperacao, input);
  return AdminSessao.parse(res.data);
}
