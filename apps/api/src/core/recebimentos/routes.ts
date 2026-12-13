import { Router } from "express";
import { container } from "tsyringe";
import {
  ConfirmarVinculoRecebimentoInput,
  IniciarCadastroRecebimentoInput,
  IniciarVinculoRecebimentoInput
} from "@aurea/contracts";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { ensurePapel } from "../../shared/http/middlewares/ensurePapel";
import {
  rateLimitCadastroRecebimento,
  rateLimitConfirmarVinculo,
  rateLimitIniciarVinculo,
  rateLimitRecebimentos
} from "./http/rateLimitRecebimentos";
import { ObterContaRecebimentoService } from "./services/ObterContaRecebimentoService";
import { IniciarCadastroRecebimentoService } from "./services/IniciarCadastroRecebimentoService";
import { IniciarVinculoRecebimentoService } from "./services/IniciarVinculoRecebimentoService";
import { ConfirmarVinculoRecebimentoService } from "./services/ConfirmarVinculoRecebimentoService";

/**
 * CONTA DE RECEBIMENTO (core/0020). Superfície PRIVADA.
 *
 * ⚠️ **Sem `ensureEntitlement`, de propósito** — como `/assinatura` e `/estabelecimento` (spec 0020
 * § Invariantes 2). A conta é do ESTABELECIMENTO, não de um módulo, e sozinha não serve recurso
 * nenhum: não cobra, não mostra dado de consumidor. Um estabelecimento com a assinatura vencida
 * consegue conectar e acompanhar a conta, e isso é desejado: quem vai reativar não perde um
 * cadastro do Stripe que pode levar dias. Cobrar (18b) continua atrás de
 * `ensureEntitlement("agendamento")` **e** de `podeCobrar` — dois portões.
 *
 * A ausência é travada duas vezes: pelo gate estrutural (`recebimentos.gate.spec.ts`) e por teste
 * de COMPORTAMENTO (GET e POST passam com a assinatura vencida). Quem pendurar o portão "por
 * segurança" quebra os dois e precisa ler este parágrafo primeiro.
 *
 * Tenant suspenso continua barrado pelo `withTenant` (`404`).
 */
export const recebimentosRoutes = Router();

/**
 * Qualquer papel lê o ESTADO; os `detalhes` saem só para o dono (exposição mínima). O papel vem da
 * linha do banco (`ensureAuthenticated`), nunca do token.
 *
 * ORDEM: `ensureAuthenticated → withTenant → rateLimitRecebimentos` — o limiter por último, porque a
 * chave é por tenant (ver o docstring dele).
 */
recebimentosRoutes.get("/", ensureAuthenticated, withTenant, rateLimitRecebimentos, async (req, res) => {
  const out = await container.resolve(ObterContaRecebimentoService).execute({
    tenantId: req.tenant!.id,
    dono: req.user!.role === "owner"
  });
  res.json(out);
});

/**
 * Só o DONO conecta: dinheiro é decisão dele, e só ele tem login no Stripe da conta.
 *
 * ORDEM: `ensureAuthenticated → withTenant → ensurePapel → rateLimitCadastroRecebimento → parse`.
 * - `ensurePapel` depois do `withTenant`: suspenso responde o `404` de sempre;
 * - o limiter depois do papel: um `operador` que leva 403 não consome a cota do dono.
 *
 * O corpo é `z.object({}).strict()`: um `tenantId` ou `account` é RECUSADO (400), não ignorado.
 */
recebimentosRoutes.post(
  "/cadastro",
  ensureAuthenticated,
  withTenant,
  ensurePapel("owner"),
  rateLimitCadastroRecebimento,
  async (req, res) => {
    IniciarCadastroRecebimentoInput.parse(req.body ?? {});
    const out = await container
      .resolve(IniciarCadastroRecebimentoService)
      .execute({ tenantId: req.tenant!.id });
    res.json(out);
  }
);

/**
 * VÍNCULO da conta Stripe que o lojista JÁ TEM (core/0041, #132), pelo OAuth do Connect. Só o DONO — dinheiro é
 * decisão dele, e só ele entra no Stripe da conta. Fora do portão de entitlement, como o resto deste router.
 *
 * ORDEM (pilha exata, travada por `recebimentos.gate.spec.ts`):
 * `ensureAuthenticated → withTenant → ensurePapel("owner") → limitador da rota → parse`.
 *
 * - `POST /vinculo` (corpo `{}` estrito) ⇒ `{ url }` de autorização do Stripe, montada com dado de env e um `state`
 *   novo, preso ao estabelecimento e ao usuário da sessão;
 * - `POST /vinculo/confirmar` (`{ code, state }` estrito) ⇒ o estado da conta. O `acct_…` nunca vem daqui: sai da
 *   resposta do Stripe à troca do código. O retorno do Stripe chega a uma PÁGINA do painel (nunca a um GET daqui, que
 *   mudaria estado sem a proteção de CSRF da core/0034), e ela manda este POST uma vez só.
 */
recebimentosRoutes.post(
  "/vinculo",
  ensureAuthenticated,
  withTenant,
  ensurePapel("owner"),
  rateLimitIniciarVinculo,
  async (req, res) => {
    IniciarVinculoRecebimentoInput.parse(req.body ?? {});
    const out = await container
      .resolve(IniciarVinculoRecebimentoService)
      .execute({ tenantId: req.tenant!.id, userId: req.user!.id });
    res.json(out);
  }
);

recebimentosRoutes.post(
  "/vinculo/confirmar",
  ensureAuthenticated,
  withTenant,
  ensurePapel("owner"),
  rateLimitConfirmarVinculo,
  async (req, res) => {
    const { code, state } = ConfirmarVinculoRecebimentoInput.parse(req.body);
    const out = await container.resolve(ConfirmarVinculoRecebimentoService).execute({
      tenantId: req.tenant!.id,
      userId: req.user!.id,
      code,
      state
    });
    res.json(out);
  }
);
