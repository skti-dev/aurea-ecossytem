import rateLimit from "express-rate-limit";
import type { Request } from "express";

/**
 * Teto de consultas à situação da assinatura, POR TENANT (0013).
 *
 * ⚠️ NÃO é a invariante 3 — `GET /assinatura` é rota PRIVADA, atrás de sessão. O motivo é o
 * mesmo do `rateLimitCobranca`: **custo**. Até a 0013 essa rota era barata (um `findUnique` e
 * uma função pura); com a disparada oportunista ela passou a poder chamar o Stripe, e uma tela
 * que convida ao F5 — "estamos confirmando seu pagamento" — é exatamente a que não pode virar
 * um laço contra o gateway.
 *
 * ## Por que a montagem aqui é DIFERENTE do resto da casa
 *
 * `checkout` e `portal` montam o limiter **antes** do `ensureAuthenticated`. Copiar isso aqui
 * somaria três coisas num beco sem saída, e as três são verificáveis:
 *
 * 1. **a conta seria por IP.** Nenhum limiter do projeto define `keyGenerator`, então o default
 *    do `express-rate-limit` é o IP — e antes do `ensureAuthenticated` até um anônimo que vai
 *    levar 401 debita o balde;
 * 2. **`TRUST_PROXY` tem default `"false"`** e a api roda atrás de túnel. Com a env não
 *    configurada, `req.ip` é o IP do túnel para todo mundo: **um balde global para todos os
 *    lojistas**;
 * 3. **esta é a única tela alcançável com o acesso vencido.** O router explica que o 402 manda
 *    o painel para cá, e que recusar aqui seria "mandar o painel para uma rota que também
 *    devolve 402" — o beco que a 0004 existiu para matar. Um **429** refaz o mesmo beco com
 *    outro código, e desta vez fechando a porta do pagamento.
 *
 * Daí a ordem `ensureAuthenticated → withTenant → rateLimitAssinatura` e a chave por
 * `req.tenant.id`: um lojista em laço só prejudica a si mesmo, e nenhum anônimo consome cota
 * de ninguém.
 *
 * 60/h é folgadíssimo para uso humano (a tela é consultada ao abrir o painel e no retorno do
 * checkout) e ainda assim corta um laço automatizado. O cooldown por linha já limita quantas
 * dessas viram chamada ao Stripe; isto é a segunda camada.
 */
export const rateLimitAssinatura = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  /**
   * ⚠️ Por TENANT, não por IP. Sem isto, lojistas atrás do mesmo NAT — ou todos, quando o
   * `TRUST_PROXY` não está configurado — dividiriam o mesmo balde.
   *
   * O `!` é seguro por construção: o middleware é montado DEPOIS do `withTenant`, e o router
   * tem teste afirmando essa ordem. O fallback para o IP existe só para o caso de alguém mover
   * o middleware para antes — nesse dia o limite degrada para o comportamento antigo em vez de
   * derrubar a rota com um `undefined` na chave.
   */
  keyGenerator: (req: Request) => req.tenant?.id ?? req.ip ?? "desconhecido",
  message: {
    status: "error",
    message: "Muitas consultas seguidas. Aguarde alguns instantes e recarregue a página.",
    code: "RATE_LIMITED"
  }
});
