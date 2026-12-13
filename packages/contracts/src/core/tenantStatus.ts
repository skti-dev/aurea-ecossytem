import { z } from "zod";

/**
 * Situação do tenant (estabelecimento assinante) — o **freio da plataforma**.
 *
 * ⚠️ Não confundir com `SubscriptionStatus`. São dois freios independentes, e a diferença é
 * a razão de existirem dois (ver `TenantAtivoService` na api):
 *
 * - `SubscriptionStatus` — questão de **cobrança**. Vence, entra em graça, corta.
 * - `TenantStatus` — questão de **plataforma**: abuso, fraude, pedido do próprio lojista.
 *
 * `suspenso` tem **precedência** sobre a assinatura, e de graça: o `withTenant` aplica este
 * freio antes do `ensureEntitlement`, pela ordem obrigatória de `invariantes.md`.
 *
 * ## Por que mora em arquivo próprio (0008)
 *
 * Estava dentro de `core/index.ts`. Saiu porque `core/admin.ts` precisa dele, e um
 * `import` de `index.js` a partir de um arquivo que o próprio `index.js` reexporta cria ciclo
 * — com zod isso não é teórico: os schemas são construídos na carga do módulo, e um ciclo
 * entrega `undefined` para o `z.object` do lado errado da aresta.
 *
 * ⚠️ Quem acrescentar valor a este enum: o `RedefinirSenhaService` recusa reset com
 * `!== "ativo"` (**allowlist**, de propósito — ver o achado CR2 da 0008). Um valor novo é
 * recusado por padrão, que é o lado certo para errar.
 */
export const TenantStatus = z.enum(["ativo", "suspenso"]);
export type TenantStatus = z.infer<typeof TenantStatus>;
