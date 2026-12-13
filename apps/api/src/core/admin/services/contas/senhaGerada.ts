import { randomBytes } from "node:crypto";

/**
 * Senha de super-admin: **gerada, nunca escolhida** (core/0044, D7 — a regra do CLI desde a 0008).
 *
 * 24 bytes em base64url (32 caracteres) — muito acima do piso de 10 da 0006, e sem a chance de alguém digitar
 * `Senha@123` na conta mais poderosa do sistema. Ela existe em claro **só** na resposta que a mostra uma vez; o banco
 * guarda o hash. Um lugar só para o CLI e a interface: duas cópias do tamanho divergiriam.
 */
export function gerarSenhaAdmin(): string {
  return randomBytes(24).toString("base64url");
}
