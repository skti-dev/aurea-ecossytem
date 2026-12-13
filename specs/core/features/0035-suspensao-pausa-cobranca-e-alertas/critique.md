# spec-critique — [0035] (plano, antes de implementar)

**Veredito: GO com ajustes** · confiança alta (~0,8). Leitura adversarial da api (billing, subscriptions, admin,
email, contadores, env, gates), do admin (MotivoModal, cliente, gates) e do `stripe@22.5.0` instalado. Nenhuma
premissa ❌ e nenhuma invariante descoberta. Há **um achado médio** (C1, o dedupe do alerta engole a falha de envio),
com ajuste pequeno. Os demais são baixos e, pela **regra do congelamento**, vão para "Riscos aceitos"/ajustes de
texto e de tarefa, **sem** item novo no roadmap.

## Premissas conferidas (tentativas de falsificar que falharam)

- **`pause_collection: ""` limpa a pausa.** `node_modules/stripe/cjs/resources/Subscriptions.d.ts:1846`
  (`Emptyable<…PauseCollection>`); objeto `:223` (`PauseCollection | null`). `Dispute.charge: string | Charge`
  (`Disputes.d.ts:50`). ✅
- **A seleção por `status: "ativa"` cobre os três status pausáveis.** `STATUS_STRIPE` traduz `active`, `trialing` e
  `past_due` para `ativa` (`packages/contracts/src/core/assinatura.ts:319-322`). O enum local é só `trial | ativa |
  suspensa | cancelada` (`schema.prisma:20-25`). ✅
- **O carimbo da resposta do `update` não é descartado nem atropela o webhook no caso normal.** `carimboDaResposta`
  lê o header `date` (relógio do Stripe, em segundos) com o fallback no instante do envio (`StripeClient.ts:190-197`).
  `foraDeOrdem` é não-estrita (`AplicarAssinaturaStripeService.ts:154-159`). O `customer.subscription.updated` da
  própria pausa nasce com `created ≤ date`: ou empata e reaplica o mesmo estado, ou fica `fora_de_ordem` no ledger com
  conteúdo idêntico. Nos dois casos é inofensivo. A janela estreita que sobra está em C2. ✅
- **A escrita local continua num caminho só.** A convergência só lê `subscription` e escreve pelo `aplicador`. O gate
  do admin proíbe `subscription.update|create|upsert|delete` só em `core/admin` (`routes.gate.spec.ts:149-160`), e
  a convergência mora em `core/billing`. `subscriptionWriters.gate.spec.ts` não ganha escritor novo. ✅
- **O rodízio pula suspenso** (`ReconciliarAssinaturasService.ts:186-190`), e por isso um passo próprio é necessário.
  O passo novo fica depois do `cobrancaConfigurada()` (`:145`), e o worker só sobe com cobrança configurada
  (`worker.ts:56`). ✅
- **Webhook.** `account` é descartado antes de `reivindicar` (`webhookRoutes.ts:108-119`). Uma falha no serviço
  devolve a reivindicação e propaga (`:127-142`). `resolverAlvo(customer, null)` só devolve `sem_tenant` ou o alvo
  (`ProcessarEventoStripeService.ts:202-245`). O `resultado` do ledger é `String` (`schema.prisma:574`), e
  `contestacao` não pede migration. As disputas de Connect já são do outro processador
  (`core/recebimentos/ProcessadorPagamentoConnect.ts:19-37`). ✅
- **O contador do dedupe existe e não é trava.** `HoldStore.incrementarPorIp` (`HoldStore.ts:35`) é INCRBY+PEXPIRE
  atômico com janela fixa (`RedisHoldStore.ts:68-75`), e o `travas.gate.spec.ts` só restringe `tentarSegurar`. ✅
- **E-mail.** `EmailCanal.enviar` (`EmailCanal.ts:22-30`) e `LogCanal` (`LogCanal.ts:17-21`) aceitam o `replyTo`
  sem mexer na interface do canal além do campo opcional. `OrcamentoEnvio` usa a janela global
  (`EnviarEmailService.ts:13-18,105`). O padrão destacado vem do `AvisarSenhaAlteradaService` (`:43-60`). ✅
- **Triggers da 0034 × `ADD COLUMN`.** O gate da 0034 proíbe `DROP/DISABLE TRIGGER`, menção à função, `DROP TABLE` e
  `RENAME` (`trilhasAppendOnly.gate.spec.ts:67-75`), e `ADD COLUMN "categoria"` não casa nenhum deles. ✅
- **Contrato estrito.** O único consumidor de `AlterarStatusTenantInput` fora da api é o `MotivoModal`, que manda só
  `{ motivo }` (`MotivoModal.tsx:82`, `useAlterarStatus.ts:18-19`). `zod ^3.23` mantém o `strict` no `.extend`. ✅
- **Admin.** As respostas passam pelo `.parse()` (`lib/api/tenants.ts:55-62`), e nenhuma rota nova entra (gate das 10,
  `guardas.gate.spec.ts:109-131`). ✅

## Ajustes

- **C1 (média) — o dedupe consome a chave antes do envio.** No pseudo-código (plano §5), `incrementarPorIp` devolve
  `1`, o envio falha (SES fora) ou volta `"throttle"` (`EnviarEmailService.ts:106-110`), e a chave fica gasta por
  24 h. Para `convergencia`, `silencio` e `erros` o próximo disparo vem um dia depois. Para a **contestação** (chave
  `contestacao:<dp_id>`, evento único e ledger idempotente) o alerta **se perde para sempre**, e o prazo de evidência
  é justamente o que o #29 quer proteger. **Ajuste:** em falha de envio ou `throttle`, `contadores.devolver(chave)`
  (`HoldStore.ts:41`, que não cria a chave nem mexe no prazo), com teste no T7. Registrar na spec que o fallback da
  contestação é o e-mail de disputa que o próprio Stripe manda à conta (R-6/R-7). Se o Augusto preferir mais forte,
  aguardar o alerta da contestação no webhook e deixar a falha propagar (reentrega com o ledger devolvido).
- **C2 (baixa) — a guarda de ordem usa `sincronizadoEm` velho e o resultado do aplicador é ignorado.** A linha é lida
  antes de **duas** idas ao Stripe e passada ao `aplicador` (plano §2). Um webhook aplicado nessa janela com `created`
  maior que o `date` do `update` seria sobrescrito, e `sincronizadoEm` regrediria. É o mesmo padrão da
  `RessincronizarAssinaturaService.ts:91-152`, aceito na 0013, e a janela é de milissegundos. O plano também descarta
  `fora_de_ordem`/`sub_de_outra_linha` e devolve `"pausada"` mesmo assim. **Ajuste:** reler `sincronizadoEm` logo
  antes de aplicar e logar `[cobranca]` quando o aplicador não devolver `aplicado`. Risco aceito.
- **C3 (baixa) — linha que a convergência não tira da seleção.** A linha com espelho `ativa` e Stripe morto ou
  `incomplete` (webhook perdido) volta `sem_cobranca` **sem aplicar** e continua divergente. A rodada a seleciona
  sempre, faz um `retrieve` por rodada, conta em `convergidas` e, sem `orderBy`, pode ocupar o teto. O rodízio não a
  conserta porque o tenant está suspenso. **Ajuste:** com o dono conferido, aplicar o objeto lido também no
  `sem_cobranca` (o espelho vira `cancelada` e a linha sai da seleção), contar à parte e pôr `orderBy: { tenantId }`.
- **C4 (baixa) — tenant suspenso com espelho `trial`/`cancelada` e assinatura viva no Stripe** (checkout perdido)
  não é selecionado nem visitado pelo rodízio, e segue cobrado. Exige dois defeitos juntos. Risco aceito; o
  `ressincronizar` manual cobre.
- **C5 (baixa) — `admin.http.spec.ts` depende da máquina.** O `apps/api/.env` local tem `STRIPE_SECRET_KEY` (só a
  presença foi conferida). O `vitest.config.ts` não a fixa, e `cobrancaConfigurada()` muda entre a máquina do Augusto
  e uma worktree. O `tenant.findUnique` usa `mockResolvedValue` (`admin.http.spec.ts:598`), e a releitura da
  convergência veria o status **anterior** ao commit. **Ajuste no T8:** içar `STRIPE_SECRET_KEY` e espiar
  `obterStripe().subscriptions.retrieve/update`, como `webhook.http.spec.ts:31-33,147`. Usar `mockResolvedValueOnce`
  em sequência e citar a atualização dos testes atuais (`:601-713`: `categoria` e `toEqual` com `cobranca`).
- **C6 (baixa) — env em produção.** `env.email.spec.ts:40-41` ("produção com `ses` sobe") **quebra** quando as duas
  envs passarem a ser exigidas. O T4 precisa acrescentá-las ao caso. Documentar também em `.env.prod.example`, e o
  T-op precisa vir **antes** do deploy (sem as envs a api não sobe).
- **C7 (baixa) — latência da alavanca.** A rota espera até duas chamadas ao Stripe sem prazo curto (o SDK espera
  80 s por padrão). **Ajuste:** passar `{ timeout: ~10_000 }` nas chamadas da convergência. O timeout cai em
  `pendente`, e a rodada converge depois.
- **C8 (baixa) — texto do e-mail × R-1.** "nada é cobrado da sua assinatura" não vale para a fatura `past_due` já
  aberta (R-1) nem para a janela do `pendente`. Suavizar ("nenhuma nova cobrança") ou citar no R-1.
- **C9 (baixa, texto) — a exceção do admin.** A alavanca passa a disparar duas leituras pelo id do alvo fora das cinco
  nomeadas: a convergência (tenant + assinatura + Stripe) e os `owner` do aviso. Nenhuma devolve dado ao admin (só o
  enum `cobranca`). Dizer isso em §Invariantes e no T13 (`invariantes.md`), para a "lista fechada" não parecer
  furada.
- **C10 (baixa, cosmético).** O nome da migration `2026101100000_…` tem 13 dígitos. Gerar com `migrate dev
  --create-only` (14 dígitos, como `20261010202104_0034_…`). O plano §9 fala em `onConfirmar`, e a prop é
  `aoConfirmar` (`MotivoModal.tsx:15`). O `scripts/admin.ts` precisa mostrar `categoria` no exemplo de `curl`.

## Dimensões

- **Produto:** fecha #47 (pausa derivada de `Tenant.status`, convergência na alavanca e na rodada), #48 (e-mail ao
  `owner` com categoria pública e `Reply-To`), #29 (contestação no ledger com alerta, sem corte automático) e #73
  (alerta só para o que exige gente). O C1 é o que falta para o #29 cumprir a promessa.
- **Direção cross-app:** `contracts` (categoria, entradas estritas, saída com `cobranca`) → api → admin. Painel e
  agendar não mudam. Os rótulos ficam fora do contrato (decisão certa: públicos diferentes).
- **Invariantes:** (1) convergência por `tenantId` recebido, `sub_` da nossa linha, dono não-nulo conferido antes da
  escrita externa, varredura `select { tenantId }` sob a exceção declarada da 0013; contestação por `resolverAlvo`.
  (2) `cobrancaPausada` fora de `derivarEstadoAssinatura`, e o corte do suspenso continua no `withTenant`. (3) webhook
  com um `case` depois de `constructEvent` + descarte de `account` + `reivindicar`, sem rota nova; admin com as mesmas
  rotas e o corpo estrito. Garantidas.
- **Padrões:** serviço por ação, `@injectable`, PT-BR, destacado como a 0021 e envio pelo `EnviarEmailService` com
  orçamento próprio, conforme `apps/api/CLAUDE.md`. Admin com `.parse()` e modal local (`apps/admin/CLAUDE.md:65,75`).
- **Escopo / tasks ↔ plano:** T1–T13 cobrem os critérios 1–12. A DoD tem o fluxo manual do Augusto. Faltam nas
  tarefas os ajustes de teste do C5/C6.
- **Riscos / rollback:** a migration só acrescenta colunas (`DROP COLUMN` é DDL e o trigger não pega). Reverter o
  código deixa os suspensos pausados, que é o estado certo. Um tenant reativado depois do revert, com a pausa ainda
  ativa, ficaria sem cobrança até alguém retomar à mão. Acrescentar ao rollback: "antes de reverter, reativar ou
  retomar pelo Dashboard".
