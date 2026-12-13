# Tarefas — [0035] Suspensão que pausa a cobrança, aviso ao lojista, contestação e alertas à SeabraTech

> Branch: `feat/0035-suspensao-pausa-cobranca-e-alertas` a partir de `staging` (não existe `sprint-NN`: memória
> "Branch de integração"). Commits pequenos, Conventional Commits em PT-BR, com o prefixo `(core/0035)` e o número
> da tarefa.

## contracts (@aurea/contracts)

- [x] **T1**: `CategoriaSuspensao`, `SuspenderTenantInput` (estrito), `AlterarStatusTenantInput` estrito,
  `ResultadoCobrancaSuspensao`, `AlterarStatusTenantSaida.cobranca`, `TenantAdminDetalhe.cobranca.cobrancaPausada`,
  `categoria` no item da trilha, com testes em `admin.spec.ts`. Aceite: sem categoria ⇒ falha; categoria fora do
  enum ⇒ falha; reativar com `categoria` ⇒ falha (estrito); saída sem `cobranca` ⇒ falha. `pnpm --filter
  @aurea/contracts build` verde.

## api

- [x] **T2**: migration (`cobrancaPausada`, `categoria`), schema e `prisma generate`. O `AplicarAssinaturaStripeService`
  espelha `pause_collection !== null`. Aceite: teste do aplicador (pausada ⇒ `true`, `null` ⇒ `false`);
  `subscriptionWriters.gate.spec.ts` e `trilhasAppendOnly.gate.spec.ts` verdes sem mudança na allowlist. Invariante:
  isolamento (PK composta).
- [x] **T3**: `ConvergirCobrancaDoTenantService` com spec unitária (Prisma e Stripe simulados). Aceite: pausa
  (`update` com `{ behavior: "void" }`), retoma (`""`), `inalterada` sem `update` (mas aplica), `sem_cobranca` (sem
  Stripe configurado, sem `sub_`, sem customer, `canceled`/`incomplete`), dono divergente ou `customer` nulo ⇒ lança
  **sem** chamar `update`, a falha do `update` propaga; `metadata.tenantId` divergente recusa (I4); retomar com `latest_invoice` `void` manda `billing_cycle_anchor: "now"` + `proration_behavior: "none"` e com fatura paga não manda (E1); morta com espelho `ativa` aplica (C3); `timeout` de 10 s nas chamadas (C7). Invariante: isolamento (dono conferido antes da escrita
  externa).
- [x] **T4**: `ConteudoNotificacao.responderPara`, `replyTo` no `EmailCanal` e a linha no `LogCanal`;
  `ORCAMENTO_AVISO_CONTA` e `ORCAMENTO_ALERTA_OPERACAO`; envs `SUPORTE_EMAIL`/`ALERTA_OPERACAO_EMAIL` com a exigência
  em produção, `.env.example`/`.env.prod.example` e `env.email.spec.ts` atualizado (C6). Aceite: teste de env (produção sem cada uma ⇒ não sobe; dev sem elas ⇒ sobe);
  `EnviarEmailService.spec` continua verde.
- [x] **T5**: `montarEmailSuspensao`/`montarEmailReativacao` (puras) com specs. Aceite: a frase de cada categoria;
  nenhum motivo livre (o tipo de entrada nem o aceita); sem horário; nome/estabelecimento escapados no HTML;
  `responderPara` = suporte; o endereço de suporte no texto.
- [x] **T6**: `AvisarStatusTenantService` (destacado) com spec. Aceite: um envio por `owner` do tenant (operador e admin
  não recebem); consulta por `{ tenantId, role: "owner" }`; falha de leitura, montagem ou envio não lança (só log sem
  destino).
- [x] **T7**: `AlertarOperacaoService` + `montarEmailAlerta` com spec. Aceite: o primeiro da chave envia; o segundo em
  24 h não envia; sem `ALERTA_OPERACAO_EMAIL` ⇒ `console.warn` e nada lança; o contador lançando (Redis fora) ⇒
  `console.warn`; o envio lançando ou `throttle` ⇒ `console.warn` **e a chave devolvida** (C1); `executeAguardando` propaga a falha de envio; sem Redis envia sem dedupe; as linhas não levam o nome do estabelecimento (I3).
- [x] **T8**: alavanca. `AlterarStatusTenantService` com categoria na trilha (`RegistrarAuditoriaService`),
  convergência depois do commit (inclusive no `semEfeito`), aviso só com efeito real e `cobranca` na saída. As rotas
  usam `SuspenderTenantInput`/`AlterarStatusTenantInput`. `DetalharTenantService` (`cobrancaPausada`) e
  `ListarAuditoriaService` (`categoria`). Aceite em `admin.http.spec.ts`: suspender sem categoria ⇒ 400; reativar com
  categoria ⇒ 400; resposta com `cobranca: "pausada"`; o Stripe lançando ⇒ 200 `pendente` com status e trilha
  gravados; `semEfeito` chama a convergência e não avisa; com efeito real avisa; a trilha tem `categoria`; o detalhe
  tem `cobrancaPausada`. `routes.gate.spec.ts` (admin) verde, mais o gate novo "`core/admin` só importa `ConvergirCobrancaDoTenantService` de `core/billing`" (I1). Os testes espiam o Stripe sem depender do `.env` (C5). Invariante: isolamento (o alvo é o id do path, nas
  rotas de escrita já listadas).
- [x] **T9**: contestação e alertas de recusa no `ProcessarEventoStripeService`. Aceite em `webhook.http.spec.ts`:
  `charge.dispute.created` ⇒ `charges.retrieve` com o id da cobrança; ledger `contestacao` + `tenantId` do dono do
  `customer` da **cobrança**; alerta **aguardado** com a chave `contestacao:<dp_id>` (falha do alerta ⇒ 500 + reivindicação devolvida); customer desconhecido ⇒ `sem_tenant` + alerta;
  `charges.retrieve` lançando ⇒ 500 e a reivindicação devolvida (reentrega). `tenant_divergente` alerta. O evento com
  `account` continua descartado antes de tudo. Invariante: superfície (só depois da verificação e da reivindicação) e
  isolamento (o tenant do nosso banco).
- [x] **T10**: reconciliação. Passo `convergirCobrancas` antes do rodízio, contadores no resumo e no log, alertas
  `reconciliacao:*`, `convergencia:*`, `silencio` e `erros` (rodada e `failed` final no worker). Aceite em spec da
  rodada: seleciona só os divergentes (suspenso não pausado, ativo pausado) com `select { tenantId }`; uma falha
  alerta e não interrompe as outras; `customer_divergente` no rodízio alerta. Invariante: isolamento (varredura de
  sistema declarada).
- [x] **T11**: docstrings e `--help` (`AlterarStatusTenantService`, `routes.ts`, `TenantAtivoService`,
  `scripts/admin.ts`, comentário do rodízio). Aceite: nenhuma ocorrência de "não interrompe a cobrança" que ainda
  descreva o comportamento atual (`grep`).

## admin

- [x] **T12**: `MotivoModal` com `pedirCategoria`, `TenantDetalhePage` (botão, aviso, toasts por `cobranca`,
  "Cobrança pausada"), `ListaAuditoria` (categoria), `lib/api/tenants.ts` e `useAlterarStatus`. Aceite: typecheck,
  lint e `guardas.gate.spec.ts` verdes; nenhuma rota nova em `rotasAdmin.ts`; respostas pelo `.parse()` do contrato.

## docs e operação

- [x] **T13**: roadmap (#47, #48, #29 e #73 como ✅ com a spec; a linha 1b como "0035 + 0036"), `invariantes.md` (uma
  linha em §1 "Varreduras de sistema": a convergência da cobrança) e `context-map.md` §6 (o Billing trata
  `charge.dispute.created`). Fecho da spec (Status).
- [ ] **T-op** (fora do código, para o deploy e o checklist do #118): habilitar `charge.dispute.created` no endpoint de
  Billing do Stripe; configurar `SUPORTE_EMAIL` e `ALERTA_OPERACAO_EMAIL`. Registrado no fecho da spec.

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros (contracts, api, admin)
- [x] `pnpm --filter @aurea/api test` verde
- [ ] Fluxo manual (Augusto, no browser, com Stripe de teste): suspender um tenant pagante ⇒ assinatura pausada no
  Dashboard + e-mail de suspensão; reativar ⇒ pausa removida + e-mail de reativação; `stripe trigger
  charge.dispute.created` ⇒ alerta no log/e-mail.
