import "reflect-metadata";
import "express-async-errors";
import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { env } from "./env";
import { routes } from "./shared/http/routes";
import { stripeWebhookRoutes } from "./core/billing/webhookRoutes";
import { stripeConnectWebhookRoutes } from "./core/recebimentos/webhookRoutes";
import { errorHandler } from "./shared/http/errorHandler";
import { corsPorOrigem } from "./shared/http/cors";
import { exigeCabecalhoProprio } from "./shared/http/middlewares/exigeCabecalhoProprio";
import "./container";

export interface OpcoesApp {
  /**
   * O processo está desligando? (core/0024). A partir daí toda resposta sai com `Connection: close`: o
   * `server.close()` não fecha conexão keep-alive EM USO, e o túnel reusa as dele — sem isto a etapa HTTP do
   * desligamento poderia não acabar. Só o `server.ts` passa; os testes não.
   */
  desligando?: () => boolean;
}

/** Monta a aplicação Express (sem escutar porta — facilita testes). */
export function createApp(opcoes: OpcoesApp = {}) {
  const app = express();

  if (opcoes.desligando) {
    const desligando = opcoes.desligando;
    app.use((_req, res, next) => {
      if (desligando()) res.setHeader("Connection", "close");
      next();
    });
  }

  // Atrás de proxy reverso (Cloudflare tunnel/CDN), o IP real do cliente vem no
  // X-Forwarded-For. Sem isto, `req.ip` seria o IP do proxy e o rate-limit por IP
  // (INVARIANTE 3) ficaria errado/inútil. Valor vem do env (nº de saltos) — não `true`.
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(helmet());
  // CORS POR ORIGEM (core/0022): credenciais (cookie httpOnly de sessão) só para `CORS_ORIGINS`
  // (painel + agendar) e fora de `/admin`; `/admin` é exclusivo de `CORS_ORIGINS_ADMIN`, SEM
  // credenciais — o admin usa bearer em memória. ⚠️ Não volte a um `cors({ credentials: true })`
  // global: ele dá à origem do admin o direito de mandar o cookie do LOJISTA. Ver `shared/http/cors.ts`.
  app.use(corsPorOrigem);

  /**
   * ⚠️ POSIÇÃO OBRIGATÓRIA do webhook do Stripe (0005): DEPOIS de helmet/cors, ANTES do
   * `express.json()`. As duas metades importam e por motivos diferentes.
   *
   * **Antes do json:** a verificação de assinatura do Stripe é sobre os BYTES EXATOS do corpo.
   * O parser JSON global consome o stream e entrega um objeto — a assinatura nunca fecharia.
   * E montar o `express.raw` lá dentro do router NÃO resolve: o `express.json` já teria
   * marcado `req._body`, então o `raw` viraria no-op e entregaria um objeto onde o handler
   * espera `Buffer`. Se um dia esta linha parecer fora de lugar, é porque ela é: mover para
   * junto das outras rotas quebra a cobrança silenciosamente (400 em todo evento).
   *
   * **Depois de helmet/cors:** é superfície pública e não abre mão do endurecimento que o
   * resto da API tem. Montar antes deles faria a única rota anônima nova nascer sem
   * cabeçalhos de segurança.
   *
   * O teto de 1mb é anti-abuso (invariante 3); os eventos do Stripe ficam muito abaixo disso.
   */
  app.use(
    "/webhooks/stripe",
    express.raw({ type: "application/json", limit: "1mb" }),
    stripeWebhookRoutes
  );

  /**
   * Webhook CONNECT (core/0020) — eventos das contas de recebimento dos lojistas. Mesma montagem e
   * pelos mesmos motivos do de cima (corpo cru ANTES do json, depois de helmet/cors, teto de 1mb).
   *
   * ⚠️ O `app.use` casa por SEGMENTO: `/webhooks/stripe` não captura `/webhooks/stripe-connect`,
   * então cada evento cai no verificador do SEU segredo. Há teste afirmando nos dois sentidos
   * (`webhookConnect.http.spec.ts`) — errar aqui seria 400 em todo evento, sem nada acusar.
   */
  app.use(
    "/webhooks/stripe-connect",
    express.raw({ type: "application/json", limit: "1mb" }),
    stripeConnectWebhookRoutes
  );

  /**
   * CSRF de requisição simples (core/0034, #158): mutação com cookie sem o header `x-aurea-cliente`
   * ⇒ 403. ⚠️ POSIÇÃO OBRIGATÓRIA: depois do CORS (o 403 sai legível para o painel) e dos webhooks
   * (o Stripe não manda cookie nem o header), ANTES do `express.json()` (recusa sem parsear corpo) e
   * de qualquer rota — é a posição que cobre toda rota presente e futura. Travado por
   * `shared/http/requisicaoPropria.gate.spec.ts`.
   */
  app.use(exigeCabecalhoProprio);

  app.use(express.json());
  app.use(cookieParser());

  app.use(routes);
  app.use(errorHandler);

  return app;
}
