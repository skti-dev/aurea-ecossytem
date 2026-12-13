import { Router } from "express";
import { authRoutes } from "../../core/auth/routes";
import { onboardingRoutes } from "../../core/onboarding/routes";
import { subscriptionsRoutes } from "../../core/subscriptions/routes";
import { estabelecimentoRoutes } from "../../core/tenants/routes";
import { recebimentosRoutes } from "../../core/recebimentos/routes";
import { agendamentoRoutes } from "../../modules/agendamento/routes";
import { agendamentoPublicRoutes } from "../../modules/agendamento/publicRoutes";
import { adminRoutes } from "../../core/admin/routes";
import { PREFIXO_ADMIN } from "./cors";

const routes = Router();

routes.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "aurea-api" });
});

// Núcleo: autenticação do assinante.
routes.use("/auth", authRoutes);

// Núcleo PÚBLICO: cadastro self-serve do estabelecimento (anônimo, endurecido).
// ⚠️ 0006 — `POST /onboarding` NÃO cria mais tenant: grava um cadastro pendente e manda o link
// de confirmação. Quem cria tenant+owner+trial e emite a sessão é `POST /onboarding/confirmar`,
// e é para lá que MIGROU a exceção de entitlement (a rota que *cria* o direito). A exceção não
// se multiplicou — o passo 1 ficou ainda mais longe do portão, porque não cria direito nenhum.
routes.use("/onboarding", onboardingRoutes);

// Núcleo PRIVADO: situação da assinatura do estabelecimento (0004). Fora do prefixo de
// módulo e SEM `ensureEntitlement` de propósito — é a tela que explica o bloqueio, então
// não pode ser bloqueada por ele. Justificativa completa em `core/subscriptions/routes.ts`.
routes.use("/assinatura", subscriptionsRoutes);

// Núcleo PRIVADO: dados de conta do estabelecimento (core/0016) — ler o nome (qualquer papel),
// alterá-lo e ler o histórico (só o dono; core/0040). Sem `ensureEntitlement`, pelo mesmo motivo do de cima.
routes.use("/estabelecimento", estabelecimentoRoutes);

// Núcleo PRIVADO: conta de recebimento do estabelecimento (core/0020) — a conta Stripe Connect em
// que o lojista RECEBE dos clientes. Ler o estado (qualquer papel; detalhes só o dono) e iniciar o
// cadastro (só o dono). Sem `ensureEntitlement`, pelo mesmo motivo dos dois de cima: a conta é do
// estabelecimento, não de um módulo. Justificativa completa em `core/recebimentos/routes.ts`.
routes.use("/recebimentos", recebimentosRoutes);

/**
 * ÁREA ADMINISTRATIVA DA PLATAFORMA (0008) — super-admin cross-tenant.
 *
 * ⚠️ Montada FORA de `/modules/*` e com portão PRÓPRIO (`ensureAdmin`), não o do assinante.
 * É a única superfície que quebra a invariante 1 de propósito, e a exceção é uma lista fechada
 * de seis leituras nomeadas (L1–L4, E1, E2 — core/0043) — não "um router que não passa por `withTenant`". Ver
 * `core/admin/routes.ts` e `specs/core/features/0008-area-administrativa/spec.md`.
 *
 * Sem `ADMIN_JWT_SECRET`/`ADMIN_TOTP_KEY` (ou com o primeiro igual ao `JWT_SECRET`), o prefixo
 * inteiro responde 503 — fail-closed, mesmo padrão do Stripe e do R2.
 */
// O prefixo é o mesmo que a política de CORS (`./cors.ts`) reserva às origens do admin — uma
// constante só, para os dois não divergirem (core/0022).
routes.use(PREFIXO_ADMIN, adminRoutes);

// ⚠️ ORDEM (C1): a superfície PÚBLICA é montada ANTES da privada. O router privado aplica
// `ensureAuthenticated` a TODO o prefixo `/modules/agendamento`; se a pública viesse depois,
// `/modules/agendamento/public/*` cairia nele e devolveria 401. O path público é mais
// específico (`/public/:tenantSlug`), então é resolvido aqui e nunca chega ao privado.
routes.use("/modules/agendamento/public/:tenantSlug", agendamentoPublicRoutes);
routes.use("/modules/agendamento", agendamentoRoutes);

export { routes };
