# Tarefas — [0039] Recurso por plano — a base do Premium

> Branch: `feat/0039-recurso-por-plano` a partir de `staging` (não existe `sprint-NN`). Commits Conventional em PT-BR,
> pequenos. Revisadas depois da 1ª rodada de validação (ver "Ajustes da validação" no `plan.md`).

## contracts (@aurea/contracts)
- [x] T1 — `ESTADOS_LIBERADOS` + `estadoLiberado` em `core/assinatura.ts` — teste: em cada ramo de
  `derivarEstadoAssinatura` (ativa, teste, graça do teste, graça do pago, vencida, encerrada, pago no teto),
  `estadoLiberado(r.estado) === r.liberado`.
- [x] T2 — `planoAtendeMinimo` fail-closed (plano ou mínimo fora da escada ⇒ `false`), `NOME_PLANO`, `STATUS_COM_PLANO`
  — testes da escada inteira e dos valores inválidos.
- [x] T3 — `DefinicaoRecurso`, `RECURSOS_DE_PLANO` (`promocoes` → agendamento/premium, `moduleKey: ModuleKey`),
  `RecursoPlano`, `recursoLiberado` em `core/index.ts` — testes: básico/standard ⇒ falso, premium ⇒ verdadeiro; premium
  `vencida`/`encerrada` ⇒ falso; premium `em_graca` ⇒ verdadeiro; `"__proto__"`, `"constructor"`, `"x"` ⇒ falso.
- [x] T4 — `FluxoPortal` + `PortalInput` (estrito) — teste: `{}` e `{ fluxo: "trocar_plano" }` passam; campo extra e
  fluxo desconhecido falham. Build do `contracts`.

## api
- [x] T5a — D4: `AplicarAssinaturaStripeService` só grava `planoKey` com `assinatura.status` em `STATUS_COM_PLANO` —
  testes em `webhook.http.spec.ts`: `incomplete` + preço Premium mantém `basico`; `active`, `trialing` e `past_due` +
  Premium gravam; status desconhecido não grava; teste de contrato `STATUS_COM_PLANO` = status que `STATUS_STRIPE`
  traduz para `ativa` (H3) — invariante: entitlement.
- [x] T5 — `EntitlementsService.recursoLiberado` e `assertRecurso` (sem assinatura/não liberado ⇒ 402
  `ENTITLEMENT_REQUIRED`; plano abaixo ⇒ 402 `PLANO_INSUFICIENTE` com o nome do plano mínimo; recurso fora do enum ⇒
  não liberado) + casos no `EntitlementsService.spec.ts`/`.gate.spec.ts` — invariante: entitlement; isolamento (lê por
  `tenantId_moduleKey`, `moduleKey` do catálogo).
- [x] T6 — `shared/http/middlewares/ensureRecurso.ts` devolvendo `portaoRecurso` nomeada; docstring com "só em router
  privado, por rota" e a convenção leitura × escrita × uso efetivo — invariante: entitlement, superfície.
- [x] T7 — `ensureRecurso.http.spec.ts`: app mínimo com `express-async-errors` importado antes do router e o
  `errorHandler`; router de teste `[ensureAuthenticated, withTenant, portaoEntitlement]` + rota com
  `ensureRecurso("promocoes")`; os 7 casos do plano.
- [x] T8 — `recursos.gate.spec.ts` (G1–G4) sobre o `createApp()` pelo `layer.name`, cada caminho de montagem sem
  memoizar: G1 com índice e `use` sem caminho (`fast_slash`); G2 nunca no `use`; G3 positivo (`ensureAuthenticated`
  antes); G4 sanidades (privado com `portaoEntitlement` e público alcançado) + 6 fixtures que reprovam — invariante:
  entitlement, superfície.
- [x] T9a — *(feito: o erro real do portal conferido no Stripe de teste em 2026-11-11 e fixado em `cobranca.http.spec.ts` — `deploy.md`, linha da core/0039, item (a))* mover `errosStripe.ts` para `shared/infra/stripe/` (9 importadores; comportamento igual) e acrescentar
  `erroDeFluxoDoPortalIndisponivel` por duck typing (`param` em `flow_data` **e** mensagem de configuração, nunca
  `resource_missing`). Conferir no Stripe de teste o erro real do portal sem troca de plano configurada e fixá-lo como
  fixture.
- [x] T9 — `CriarPortalSessionService({ tenantId, moduleKey, fluxo })`: `stripeSubscriptionId` por `tenantId_moduleKey`
  do tenant da sessão; `flow_data.subscription_update` + `after_completion` redirect; fallback **só** no erro de fluxo
  indisponível (`console.warn("[portal] …")`); outros erros sobem; sem assinatura no Stripe ⇒ portal comum —
  invariante: isolamento.
- [x] T10 — rota `POST /assinatura/portal`: `PortalInput.parse(req.body ?? {})`, `moduleKey: MODULO`; ordem de
  middlewares inalterada, sem portão de entitlement (rota de CONTA).
- [x] T11 — testes do portal em `cobranca.http.spec.ts`: sem corpo = comportamento de hoje (sem `flow_data`); com fluxo
  ⇒ `flow_data` com a assinatura do tenant da sessão; erro de fluxo indisponível ⇒ portal comum + warn; `resource_missing`
  com `param` em `flow_data` (assinatura inexistente/de outro customer, na forma real) **sobe**; outro erro sobe; campo extra ⇒ 400; sem `stripeSubscriptionId` ⇒ portal comum.
- [ ] T12 — *(pendente: precisa do Stripe de teste — `deploy.md`, linha da core/0039)* R-5: no Stripe de teste, subir de Básico para Premium pelo portal com cartão que recusa; anotar no
  `deploy.md` o que acontece com o preço e o status (e se o webhook grava `premium`).
- [x] T13 — `pnpm --filter @aurea/api test` verde (inclui os gates existentes: `cobranca`, `publicRoutes`,
  `admin/routes`, `sessaoEsperada`, `requisicaoPropria`).

## painel
- [x] T14 — `criarPortal(fluxo?)` em `lib/api/assinatura.ts` (manda corpo só com fluxo).
- [x] T15 — `ExigeAssinatura.tsx`: guarda e `useModuloLiberado` com `estadoLiberado` (mesmo resultado).
- [x] T16 — `hooks/useIrParaOStripe.ts` extraído da `AssinaturaPage` (comportamento e toast iguais); a página usa o hook.
- [x] T17 — `hooks/useRecurso.ts` (carregando/erro ⇒ não liberado; `nomePlanoMinimo` com fallback `NOME_PLANO`).
- [x] T18 — `SeloPlano` e `RecursoTravado` (nada ao carregar; sem falar de plano com assinatura não liberada; texto
  leigo da D2; classes `primaria-*`) + `acaoDoConvite` pura em `lib/recursoTravado.ts` com teste dos três ramos.
- [x] T19 — `ehPlanoInsuficiente` em `lib/erros.ts`; `lib/planoInsuficiente.ts` (`invalidateQueries({ queryKey:
  ["assinatura"], exact: true })`) ligado a `QueryCache`/`MutationCache` no `main.tsx` — teste do helper; caso de
  controle em `api.sessao.spec.ts`: 402 `PLANO_INSUFICIENTE` não chama `location.assign`.
- [x] T20 — `pnpm --filter painel typecheck`, `lint` e `test` sem erros novos.

## docs
- [x] T21 — `invariantes.md` §2 (portão de recurso: segundo portão, só privado, por rota, nunca no `use`; convenção
  leitura × escrita × uso efetivo; D4; gate) e a ordem dos middlewares (`… → ensureEntitlement → ensureRecurso? →
  handler`, só na privada).
- [x] T22 — `glossario.md` ("Recurso de plano", "Plano insuficiente"), `context-map.md` (§4 e §6), `deploy.md` (portal com
  troca entre os três preços e `always_invoice`, em teste e produção; resultado da T12), `roadmap.md` (Trilha 3; item
  novo para o R-7 `incomplete_expired → cancelada`).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados (contracts, api, painel)
- [x] `pnpm --filter @aurea/contracts test`, `pnpm --filter @aurea/api test` e o teste do painel verdes — api 2917/2918: a única falha (`reservasPainel.http.spec.ts`, 503 em vez de 409) é anterior, também falha em `staging` (#218)
- [x] Fluxo manual *(feito no teste no browser da `agendamento/0044`, 2026-11-11)*: **limitado** — nenhuma tela usa o `RecursoTravado` ainda. O Augusto confere que `/assinatura` e o
  "Gerenciar assinatura" seguem iguais; o recurso travado e o "Mudar para o Premium" são provados no browser no #212.
