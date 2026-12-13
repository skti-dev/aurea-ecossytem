import type { RedefinirSenhaInput, TrocarSenhaInput } from "@aurea/contracts";
import { api } from "../api";

/**
 * Passo 1 da recuperação de senha (0007): pede o link.
 *
 * ⚠️ A API responde **202 em todo desfecho** — exista ou não conta para o endereço. A tela
 * não tem como (nem deve) saber qual foi o caso, e a copy precisa refletir isso: "se existir
 * uma conta, enviamos", nunca "enviamos".
 */
export async function esqueciSenha(email: string): Promise<void> {
  await api.post("/auth/senha/esquecida", { email });
}

/**
 * Passo 2: grava a senha nova.
 *
 * ⚠️ **Não estabelece sessão** — e é a diferença central em relação a `confirmarCadastro`.
 * A resposta não traz user nem tenant, e nenhum cookie é gravado: a pessoa termina na tela de
 * login e entra com a senha nova. Ver `RedefinirSenhaPage`.
 */
export async function redefinirSenha(input: RedefinirSenhaInput): Promise<void> {
  await api.post("/auth/senha/redefinir", input);
}

/**
 * Trocar a senha estando logado (core/0021). Privada.
 *
 * A resposta traz um `Set-Cookie` com a sessão NOVA do mesmo usuário — as outras sessões caem, esta
 * continua. ⚠️ **Não é troca de sessão**: o usuário é o mesmo, então nada de `aplicarSessao` nem de
 * limpar o cache (core/0014).
 */
export async function trocarSenha(input: TrocarSenhaInput): Promise<void> {
  await api.post("/auth/senha/trocar", input);
}
