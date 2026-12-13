import { createHmac, hkdfSync, randomInt, timingSafeEqual } from "node:crypto";
import { CODIGO_ACESSO_DIGITOS } from "@aurea/contracts";
import { env } from "../../../../env";

/**
 * O código de acesso do consumidor (agendamento/0023, D3).
 *
 * ## Por que HMAC e não o `hashToken` de `shared/infra/tokens`
 *
 * O `hashToken` é SHA-256 sem sal, e isso é certo para um token de 256 bits: não há dicionário a
 * construir. Um código de 6 dígitos tem só 10⁶ valores — o SHA-256 dele se inverte em
 * milissegundos a partir de um dump. Por isso o código em repouso é um **HMAC** com chave que não
 * está no banco, e a mensagem amarra `tenantId` e e-mail: o mesmo código em outro estabelecimento,
 * ou para outro endereço, dá outro hash.
 *
 * ## A chave
 *
 * Derivada do `JWT_SECRET` por HKDF, com um rótulo próprio. Não pede env nova e fica
 * criptograficamente separada da assinatura dos JWTs (conhecer uma não dá a outra). Girar o
 * `JWT_SECRET` só invalida os códigos em voo, que vivem 10 minutos.
 *
 * ⚠️ O código em claro existe só no e-mail enviado. Nunca em log, erro ou resposta.
 */

// `hkdfSync` devolve `ArrayBuffer`, que `createHmac` não aceita como chave: `Buffer.from`.
const CHAVE = Buffer.from(
  hkdfSync("sha256", env.JWT_SECRET, "", "aurea:consumidor:codigo", 32)
);

const LIMITE = 10 ** CODIGO_ACESSO_DIGITOS;

/** Código novo, com zeros à esquerda (`000123` é um código válido). */
export function gerarCodigo(): string {
  return randomInt(0, LIMITE).toString().padStart(CODIGO_ACESSO_DIGITOS, "0");
}

/** O que vai para `CodigoAcessoConsumidor.codigoHash`. */
export function hashCodigo(tenantId: string, email: string, codigo: string): string {
  return createHmac("sha256", CHAVE).update(`${tenantId}:${email}:${codigo}`).digest("hex");
}

/**
 * Compara em tempo constante. `timingSafeEqual` LANÇA com tamanhos diferentes, então o tamanho é
 * conferido antes: um hash gravado malformado vira "não confere", nunca um 500.
 */
export function codigoConfere(
  hashGravado: string,
  tenantId: string,
  email: string,
  codigo: string
): boolean {
  const esperado = Buffer.from(hashCodigo(tenantId, email, codigo), "hex");
  const gravado = Buffer.from(hashGravado, "hex");
  return gravado.length === esperado.length && timingSafeEqual(gravado, esperado);
}
