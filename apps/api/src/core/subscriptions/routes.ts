import { Router } from "express";
import { CheckoutInput, ModuleKey, PortalInput } from "@aurea/contracts";
import { container } from "../../container";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { rateLimitAssinatura } from "./http/rateLimitAssinatura";
import { rateLimitCobranca } from "./http/rateLimitCobranca";
import { ObterAssinaturaService } from "./services/ObterAssinaturaService";
import { PlanosService } from "./services/PlanosService";
import { CriarCheckoutSessionService } from "./services/CriarCheckoutSessionService";
import { CriarPortalSessionService } from "./services/CriarPortalSessionService";

/**
 * Assinatura do estabelecimento (0004/0005) — superfície PRIVADA do painel.
 *
 * INVARIANTES:
 * 1) Isolamento — `ensureAuthenticated → withTenant`, então o `tenantId` sai do usuário
 *    autenticado e nunca de header/param. A leitura é pela PK composta.
 * 2) Entitlement — ⚠️ EXCEÇÃO DELIBERADA em TODAS as rotas deste router, e é o ponto todo.
 *    O núcleo já tem duas exceções pela mesma razão estrutural, e estas são a terceira:
 *      - onboarding  → *cria* o entitlement;
 *      - GET /       → *explica* o entitlement (0004);
 *      - checkout,
 *        portal      → *resolvem* o entitlement (0005).
 *    Trancar o caixa atrás da catraca que só o pagamento abre é o mesmo beco sem saída que a
 *    0004 evitou para a tela: o 402 mandaria o painel para uma rota que também devolve 402.
 *    Nenhuma delas serve recurso de módulo — devolvem o estado da própria cobrança ou uma URL
 *    hospedada do Stripe.
 *    ⚠️ Ao adicionar rota aqui, note que ela nasce FORA do portão. Se servir recurso de
 *    módulo, o lugar dela é outro. `assinatura.http.spec.ts` trava isso afirmando que estas
 *    rotas respondem com a assinatura VENCIDA — se alguém pendurar o gate, quebra.
 * 3) Superfície — privada; nada de anônimo alcança este router. O `rateLimitCobranca` nas
 *    rotas de cobrança não é invariante 3: é custo (cada chamada cria objeto no Stripe).
 *
 * Montado FORA do prefixo `/modules/*` de propósito: não é recurso de módulo.
 */
const subscriptionsRoutes = Router();

/**
 * v1 tem um módulo só. O `moduleKey` é constante do SERVIDOR, nunca do corpo do request —
 * quando houver mais, isto vira `:moduleKey` validado pelo enum E conferido contra o que o
 * tenant tem direito de assinar. Aceitar do cliente permitiria pedir checkout de um módulo e
 * gravar assinatura em outro (invariante 1).
 */
const MODULO = ModuleKey.parse("agendamento");

/**
 * Situação da assinatura (0004) — e, desde a 0013, o gatilho da ressincronização oportunista.
 *
 * ⚠️ **ORDEM:** `ensureAuthenticated → withTenant → rateLimitAssinatura`. O limiter vem por
 * ÚLTIMO de propósito, ao contrário de `checkout` e `portal` — ver o docstring de
 * `rateLimitAssinatura`. Em resumo: a conta é por **tenant**, e para existir um tenant a sessão
 * já precisa ter sido resolvida. Montado antes, ele contaria por IP, um anônimo debitaria o
 * balde de todo mundo, e um 429 fecharia a única tela alcançável com o acesso vencido.
 */
subscriptionsRoutes.get(
  "/",
  ensureAuthenticated,
  withTenant,
  rateLimitAssinatura,
  async (req, res) => {
    const out = await container
      .resolve(ObterAssinaturaService)
      .execute({ tenantId: req.tenant!.id, moduleKey: MODULO });

    res.json(out);
  }
);

/**
 * Planos que o lojista pode assinar, com o preço lido do Stripe (0005).
 *
 * Sem `rateLimitCobranca`: é leitura, não cria objeto no Stripe, e o preço é servido de cache.
 * Precisa ser alcançável com o acesso VENCIDO — é a vitrine do paywall.
 */
subscriptionsRoutes.get("/planos", ensureAuthenticated, withTenant, async (_req, res) => {
  res.json(await container.resolve(PlanosService).disponiveis(MODULO));
});

/** Inicia a assinatura: devolve a URL do checkout hospedado do Stripe (0005). */
subscriptionsRoutes.post(
  "/checkout",
  rateLimitCobranca,
  ensureAuthenticated,
  withTenant,
  async (req, res) => {
    // Única entrada de cliente da rota. O enum barra o que não é plano; o CATÁLOGO (no
    // serviço) barra o que não é vendável neste módulo. Enum sozinho diria só que a palavra
    // existe, não que nós a vendemos.
    const { planoKey } = CheckoutInput.parse(req.body);

    const out = await container.resolve(CriarCheckoutSessionService).execute({
      tenantId: req.tenant!.id,
      moduleKey: MODULO,
      planoKey,
      // Só o id: o e-mail é lido no serviço, e lá a busca é escopada por tenant. O JWT não
      // carrega e-mail, e não é o caso de passar a carregar por causa disto.
      userId: req.user!.id
    });

    res.json(out);
  }
);

/**
 * Gerencia a cobrança (cartão, faturas, cancelamento) no portal do Stripe (0005).
 *
 * core/0039: corpo opcional `{ fluxo: "trocar_plano" }` abre direto na troca de plano (o convite do
 * recurso travado). O corpo só ESCOLHE o fluxo; customer e assinatura saem do tenant da sessão, e o
 * módulo é o `MODULO` do servidor.
 */
subscriptionsRoutes.post(
  "/portal",
  rateLimitCobranca,
  ensureAuthenticated,
  withTenant,
  async (req, res) => {
    const { fluxo, retorno } = PortalInput.parse(req.body ?? {});
    const out = await container
      .resolve(CriarPortalSessionService)
      .execute({ tenantId: req.tenant!.id, moduleKey: MODULO, fluxo, retorno });

    res.json(out);
  }
);

export { subscriptionsRoutes };
