import { randomBytes } from "crypto";

/**
 * Gera um token opaco e inadivinhável (base64url, 24 bytes = 192 bits). Usado tanto para o
 * `token` self-service da reserva quanto para o `segredoHold` (dono da trava no Redis).
 */
export function gerarTokenOpaco(): string {
  return randomBytes(24).toString("base64url");
}
