import { Router } from "express";
import { container } from "tsyringe";
import { AlterarNomeEstabelecimentoInput } from "@aurea/contracts";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { ensurePapel } from "../../shared/http/middlewares/ensurePapel";
import { rateLimitNome } from "./http/rateLimitNome";
import { ObterEstabelecimentoService } from "./services/ObterEstabelecimentoService";
import { AlterarNomeEstabelecimentoService } from "./services/AlterarNomeEstabelecimentoService";
import { ObterHistoricoNomeService } from "./services/ObterHistoricoNomeService";

/**
 * Dados de CONTA do estabelecimento (core/0016). Superfície PRIVADA.
 *
 * **Sem `ensureEntitlement`, de propósito** — como `/assinatura`: é dado da conta, não recurso de
 * módulo, e o nome não destrava nada. Tenant suspenso continua barrado pelo `withTenant` (`404`).
 *
 * Invariante 1: o tenant vem de `withTenant` ← `req.user` (linha do banco). O corpo do `PUT` é
 * `.strict()` só com `nome` — um `tenantId` nele é recusado, não ignorado.
 *
 * Papéis: o nome atual (`GET /`) qualquer papel lê; alterá-lo (`PUT /nome`) e ler o histórico
 * (`GET /nome/historico`, core/0040) é só do dono.
 */
export const estabelecimentoRoutes = Router();

/** Qualquer papel lê — é a fonte do nome no painel (inclusive depois de um F5). */
estabelecimentoRoutes.get("/", ensureAuthenticated, withTenant, async (req, res) => {
  const out = await container.resolve(ObterEstabelecimentoService).execute(req.tenant!.id);
  res.json(out);
});

/**
 * Só o DONO altera.
 *
 * ⚠️ **ORDEM:** `ensureAuthenticated → withTenant → ensurePapel → rateLimitNome → parse`.
 * - `ensurePapel` depois do `withTenant`: suspenso responde o `404` de sempre;
 * - o limiter depois do papel e do tenant: a chave é por tenant, e um `operador` não consome a
 *   cota do dono. Travado por `estabelecimento.gate.spec.ts`.
 */
estabelecimentoRoutes.put(
  "/nome",
  ensureAuthenticated,
  withTenant,
  ensurePapel("owner"),
  rateLimitNome,
  async (req, res) => {
    const { nome } = AlterarNomeEstabelecimentoInput.parse(req.body);
    const out = await container.resolve(AlterarNomeEstabelecimentoService).execute({
      tenantId: req.tenant!.id,
      userId: req.user!.id,
      nome
    });
    res.json(out);
  }
);

/**
 * Histórico do nome (core/0040, #77a) — só o DONO lê: é a trilha de quem da equipe mexeu na identidade pública da
 * conta. Rota de CONTA, fora do portão de entitlement (como o resto deste router): funciona com a assinatura vencida.
 *
 * ⚠️ **ORDEM (pilha exata, travada por `estabelecimento.gate.spec.ts`):**
 * `ensureAuthenticated → withTenant → ensurePapel("owner") → handler`. Papel depois do tenant: suspenso responde o
 * `404` de sempre. Sem entrada nenhuma (nem query, nem corpo): o tenant é só o da sessão.
 *
 * `no-store`: a resposta tem nomes da equipe e a trilha de auditoria.
 */
estabelecimentoRoutes.get(
  "/nome/historico",
  ensureAuthenticated,
  withTenant,
  ensurePapel("owner"),
  async (req, res) => {
    const out = await container.resolve(ObterHistoricoNomeService).execute(req.tenant!.id);
    res.setHeader("Cache-Control", "no-store");
    res.json(out);
  }
);
