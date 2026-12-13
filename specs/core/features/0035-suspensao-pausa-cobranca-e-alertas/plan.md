# Plano — [0035] Suspensão que pausa a cobrança, aviso ao lojista, contestação e alertas à SeabraTech

## Design técnico

### 1. O espelho ganha `cobrancaPausada` (D2)

- Migration `*_0035_cobranca_pausada_e_categoria`:
  - `ALTER TABLE subscriptions ADD COLUMN "cobrancaPausada" BOOLEAN NOT NULL DEFAULT false`;
  - `ALTER TABLE auditoria_admin ADD COLUMN "categoria" TEXT`. É `ADD COLUMN` anulável sem default, sem reescrita de
    linha. Os triggers da 0034 são `BEFORE UPDATE/DELETE/TRUNCATE` **de linha** e não disparam em DDL.
- `AplicarAssinaturaStripeService.execute` (`core/billing/services/AplicarAssinaturaStripeService.ts:107-123`) passa a
  gravar `cobrancaPausada: assinatura.pause_collection !== null` no mesmo `update`. Continua sendo o escritor único:
  webhook, ressincronização e convergência chegam por ele.
- ⚠️ `pause_collection` **não muda** o `status` da assinatura (continua `active`). O `paused` do `STATUS_STRIPE`
  (`packages/contracts/src/core/assinatura.ts:328`) é outra coisa: o fim de trial do Stripe sem forma de pagamento,
  que não usamos. Nada muda em `traduzirStatusStripe`, e `cobrancaPausada` **não entra** em `derivarEstadoAssinatura`.

### 2. `ConvergirCobrancaDoTenantService` (D3, D4), em `core/billing/services/`

```
execute(tenantId): Promise<ResultadoCobrancaSuspensao>
  se !cobrancaConfigurada()                                   → "sem_cobranca"
  tenant  = tenant.findUnique({ id: tenantId }) { status, stripeCustomerId }
  linha   = subscription.findUnique(PK tenantId+"agendamento") { stripeSubscriptionId, sincronizadoEm }
  se !tenant || !linha?.stripeSubscriptionId || !tenant.stripeCustomerId → "sem_cobranca"
  enviadoEm = Date.now(); sub = stripe.subscriptions.retrieve(linha.stripeSubscriptionId)
  dono = idDoCustomer(sub.customer); se dono === null || dono !== tenant.stripeCustomerId
       → lança Error("customer_divergente") — sem escrever no Stripe; o alerta é de quem chama (a rodada)
  se sub.status ∉ {active, trialing, past_due}               → "sem_cobranca"
  quer = tenant.status === "suspenso"; esta = sub.pause_collection !== null
  se quer === esta → aplicador.execute(sub, carimboDaResposta(sub, enviadoEm)) ; → "inalterada"
  nova = stripe.subscriptions.update(id, { pause_collection: quer ? { behavior: "void" } : "" })
  aplicador.execute({ tenantId, moduleKey, linha, assinatura: nova, carimbo: carimboDaResposta(nova, enviadoEm) })
  → quer ? "pausada" : "retomada"
```

- O serviço **lança** em falha do Stripe e em dono divergente. Quem chama decide: a alavanca traduz para `"pendente"`
  e a rodada conta a falha e alerta.
- Sem chave de idempotência. As duas escritas são idempotentes por valor (pausar o pausado não muda nada), e a chave
  fixa repetiria o erro antigo por 24 h (memória "Idempotência do Stripe guarda erro").
- `sub.status` vem cru do Stripe (`Stripe.Subscription.Status`), sem a tradução nossa. `incomplete` (checkout
  abandonado) e as mortas caem em `sem_cobranca`.

### 3. A alavanca (`core/admin/services/escrita/AlterarStatusTenantService.ts`)

- A entrada ganha `categoria?: CategoriaSuspensao`. A rota de suspender passa `SuspenderTenantInput.parse(body)` e a
  de reativar passa `AlterarStatusTenantInput.parse(body)`, ambos **estritos**.
- A trilha (`registrar`/`registrarNa`) grava `categoria`. Isso exige `EntradaAuditoria.categoria?` em
  `RegistrarAuditoriaService` (`:17-26`, `:99`).
- Depois do commit, **inclusive no `semEfeito`**:
  `cobranca = await this.convergir.execute(tenantId).catch(e => { console.error("[admin:cobranca] …"); return "pendente" })`.
- Só com efeito real: `this.avisar.execute({ tenantId, novoStatus, categoria })`, destacado (`void`, sem `await`).
- Retorno: `{ tenantId, status, semEfeito, cobranca }`.
- Docstrings reescritos (o "⚠️ Para que esta alavanca NÃO serve: pausar a cobrança" vira o comportamento novo), e
  também os da rota (`core/admin/routes.ts:150-156`), do `TenantAtivoService` e do `scripts/admin.ts` (`:22`,
  `:178-181`).

### 4. Aviso ao dono (D5, D6): `core/tenants/services/AvisarStatusTenantService.ts` + `core/tenants/emails/`

- `execute({ tenantId, novoStatus, categoria }): void`. O corpo inteiro roda dentro de `Promise.resolve().then(...)`
  e `.catch(e => console.warn("[aviso-conta] falha no envio", semDestino(e, …)))`, como o `AvisarSenhaAlteradaService`.
  Lê `tenant.nome` por id e `user.findMany({ where: { tenantId, role: "owner" }, select: { nome, email } })`. Envia
  um por dono, por `EnviarEmailService` com `ORCAMENTO_AVISO_CONTA` (novo, em `EnviarEmailService.ts`, junto dos
  outros três).
- `montarEmailSuspensao({ nome, estabelecimento, categoria, suporte })` e `montarEmailReativacao({ nome,
  estabelecimento, suporte })` são **funções puras**. O texto é o da D6 e o HTML segue o padrão de
  `montarEmailSenhaAlterada` (`COR_PRIMARIA_PADRAO`, escape do nome e do estabelecimento). Os dois devolvem
  `responderPara: suporte`.
- `suporte = env.SUPORTE_EMAIL ?? "suporte@aurea.app"` (D9).
- `ConteudoNotificacao` (`shared/infra/email/CanalNotificacao.ts:7`) ganha `responderPara?: string`. O
  `EmailCanal.enviar` (`:24-30`) passa `replyTo`. O `LogCanal` imprime a linha `reply-to`.

### 5. Alerta à operação (D7): `shared/infra/alertas/AlertarOperacaoService.ts`

```
execute({ chave, assunto, linhas }): void      // destacado, corpo inteiro protegido
  n = await contadores.incrementarPorIp(`alerta:operacao:${chave}`, 24h)   // HoldStore
  se n > 1 → return (dedupe)
  destino = env.ALERTA_OPERACAO_EMAIL; se ausente → console.warn("[alerta-operacao] " + assunto + linhas)
  senão → email.execute(destino, montarEmailAlerta(assunto, linhas), ORCAMENTO_ALERTA_OPERACAO)
  catch (Redis fora, SES fora) → console.warn("[alerta-operacao] (sem envio) " + assunto + linhas)
```

- `incrementarPorIp` é o contador atômico que já existe (`HoldStore.ts:35`). Não é `tentarSegurar`, que o
  `travas.gate.spec.ts` restringe.
- As `linhas` são texto **nosso**: slug, ids, valores e o motivo do Stripe. Nunca o e-mail do lojista (dado pessoal
  num e-mail interno é desnecessário, e o slug basta para achar no admin).
- `ORCAMENTO_ALERTA_OPERACAO`: `limite: () => 50` por janela (o destino é nosso, e o dedupe já é o freio real; o
  orçamento é só a rede de segurança contra um laço).

### 6. Contestação (D8): `ProcessarEventoStripeService`

- `case "charge.dispute.created": return this.daContestacao(evento.data.object)`.
- `daContestacao(d)`: `chargeId = typeof d.charge === "string" ? d.charge : d.charge.id` e `cobranca =
  stripe.charges.retrieve(chargeId)`. Uma falha aqui **propaga**, o router devolve a reivindicação e o Stripe
  reentrega. Depois vem `alvo = resolverAlvo(cobranca.customer, null)`. O tenant do alerta é lido por id (`nome`,
  `slug`), e o alerta usa a chave `contestacao:<d.id>` com valor (`d.amount`/`d.currency`), `d.reason`, `due_by`
  (data ISO, UTC declarado) e o link do Dashboard. O retorno é `{ resultado: "contestacao", tenantId }`, ou `sem_tenant`
  (sem tenant, com alerta do mesmo jeito).
- `ResultadoEvento` ganha `"contestacao"`.
- Recusas: em `daAssinatura` e `daFatura`, quando o desfecho for `tenant_divergente` ou `sub_de_outra_linha`, o
  alerta usa a chave `webhook:<resultado>:<tenantId>`.
- O `charges.retrieve` roda só para evento verificado e reivindicado (o ledger impede o replay). O webhook de Connect
  não é tocado.

### 7. Reconciliação (D3 passo 2, D7)

- `ReconciliarAssinaturasService.execute` ganha um passo **antes** do rodízio, `convergirCobrancas(resumo)`:
  ```
  findMany subscription where { moduleKey, stripeSubscriptionId: { not: null }, status: "ativa",
     OR: [ { cobrancaPausada: false, tenant: { status: "suspenso" } },
           { cobrancaPausada: true,  tenant: { status: "ativo" } } ] }
     select { tenantId }  take RECONCILIACAO_TETO
  para cada: try convergir.execute(tenantId) → resumo.convergidas++
             catch → resumo.falhasDeConvergencia++ ; alerta("convergencia:<tenantId>")
  ```
  `ResumoRodada` e `linhaDeLog` ganham os dois contadores. O comentário "Um tenant suspenso por fraude não tem a
  assinatura mexida por nós" (`:173`) é reescrito: o rodízio de ressincronização continua pulando o suspenso, e a
  pausa é o passo próprio.
- No loop do rodízio, quando `desfecho.resultado` for `customer_divergente` ou `sub_de_outra_linha`, o alerta usa a
  chave `reconciliacao:<resultado>:<tenantId>`.
- Worker (`reconciliacao/worker.ts`):
  - junto do `console.warn` do silêncio (`:73-83`), o alerta `silencio`;
  - depois da rodada, se `resumo.erros >= ERROS_PARA_ALERTAR` (= 3), o alerta `erros`;
  - no `failed` com tentativas esgotadas (`:87-95`), o alerta `erros`.
  A rodada lê o `AlertarOperacaoService` pelo `container`, que já está ali.

### 8. Env (D9), em `env.ts`

- `SUPORTE_EMAIL: vazioComoAusente(z.string().email().optional())` e `ALERTA_OPERACAO_EMAIL` (igual).
- No `superRefine` (junto do `EMAIL_TRANSPORTE`, `:252-263`): em produção, cada um ausente ⇒ issue com mensagem que
  diz para que serve.
- `.env.example` documenta as duas.

### 9. Admin (app)

- `MotivoModal` recebe `pedirCategoria?: boolean`. Quando ligado, mostra um `fieldset` com três rádios (rótulos para
  o operador: "A pedido do lojista", "Pendência na conta", "Uso em desacordo com os termos") e uma linha "o lojista lê:
  …" com a frase do e-mail. Valida com `SuspenderTenantInput.safeParse`, e sem `pedirCategoria` com
  `AlterarStatusTenantInput`. `onConfirmar` passa `{ motivo, categoria? }`.
- `TenantDetalhePage`:
  - botão "Suspender estabelecimento";
  - o `aviso` do modal vira "A cobrança no Stripe é pausada enquanto durar a suspensão, e o dono recebe um e-mail com
    a categoria escolhida (o motivo fica só na trilha).";
  - toast por `cobranca` (`pausada`, "Cobrança pausada no Stripe."; `retomada`; `pendente`, toast de aviso "Não
    conseguimos falar com o Stripe agora. A cobrança será ajustada automaticamente na próxima verificação.";
    `sem_cobranca`/`inalterada`, sem frase extra);
  - no `semEfeito`, o toast "já estava…" ganha a frase da cobrança quando ela mudou (reparo dos antigos);
  - card de cobrança: linha "Cobrança pausada: Sim/Não".
- `ListaAuditoria`: categoria (rótulo do operador) ao lado do motivo, quando houver.
- `lib/api/tenants.ts`: `suspenderTenant(id, input: SuspenderTenantInput)`. `useAlterarStatus` tipa por variante.
  Nenhuma rota nova (o gate das 10 `ROTAS_ADMIN` continua).

## Mudanças no contrato (@aurea/contracts) — `packages/contracts/src/core/admin.ts`

```ts
export const CategoriaSuspensao = z.enum(["a_pedido", "pendencia", "termos"]);
export type CategoriaSuspensao = z.infer<typeof CategoriaSuspensao>;

export const AlterarStatusTenantInput = z.object({ motivo: z.string().trim().min(3).max(500) }).strict();
export const SuspenderTenantInput = AlterarStatusTenantInput.extend({ categoria: CategoriaSuspensao }).strict();

export const ResultadoCobrancaSuspensao = z.enum(["pausada", "retomada", "inalterada", "sem_cobranca", "pendente"]);

AlterarStatusTenantSaida = z.object({ tenantId, status, semEfeito, cobranca: ResultadoCobrancaSuspensao });
TenantAdminDetalhe.cobranca  += cobrancaPausada: z.boolean()
// item da trilha (:370 região) += categoria: CategoriaSuspensao.nullable()
```

O rótulo do operador e a frase do lojista **não** vão para o contrato. A frase é do e-mail (api) e o rótulo é do admin.
São públicos diferentes, e juntar os dois num mapa só convidaria a mostrar ao lojista o texto do operador.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Convergência por `tenantId` recebido. A assinatura é lida pelo `sub_` **da nossa linha**, com o dono conferido (não-nulo) antes de escrever no Stripe. A escrita local vai só pelo `AplicarAssinaturaStripeService` com a PK composta. A varredura nova seleciona só `{ tenantId }` (mesma exceção declarada da 0013). A contestação acha o tenant por `stripeCustomerId` no nosso banco (`resolverAlvo`). Os e-mails vão aos `owner` por `{ tenantId, role }`. | `ProcessarEventoStripeService.ts:216-245` (resolverAlvo); `RessincronizarAssinaturaService.ts:115-139` (passo 0 + dono, o padrão copiado); `AplicarAssinaturaStripeService.ts:107` (PK composta); `invariantes.md` §1 "Varreduras de sistema" |
| Entitlement | Nenhuma rota de módulo nova. A alavanca é conta e plataforma (fora do portão, como hoje). `cobrancaPausada` não entra em `derivarEstadoAssinatura`. Suspenso continua cortado pelo `withTenant` antes do portão. | `AlterarStatusTenantService.ts:23-28`; `packages/contracts/src/core/assinatura.ts:183` (derivar não muda) |
| Superfície pública endurecida | Webhook de Billing: um `case` a mais **depois** de `constructEvent` + descarte de `account` + `reivindicar`. Mesmo limitador, mesmo corpo de resposta (`{ recebido: true }`). O `charges.retrieve` só para evento verificado e reivindicado. O alerta tem dedupe por id de disputa. As rotas do admin são as mesmas (ensureAdmin + 2FA + limitador), e o corpo passa a estrito. | `webhookRoutes.ts:108-150`; `core/admin/routes.ts:157-184`; gate `core/limitadoresAnonimos.gate.spec.ts` (webhooks na lista, sem mudança) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O SDK aceita `pause_collection: ""` para limpar | ✅ | `stripe@22.5.0` `cjs/resources/Subscriptions.d.ts:1846` (`Emptyable<…PauseCollection>`); objeto `:223` (`PauseCollection \| null`) |
| `pause_collection` não muda `status` | ✅ | Comportamento documentado do Stripe (a assinatura segue `active`, as faturas novas nascem e são anuladas com `void`). `STATUS_STRIPE.paused` é o pause de trial, não este |
| O webhook recebe `customer.subscription.updated` na pausa | ✅ | Já é tratado (`ProcessarEventoStripeService.ts:69-72`). O espelho chega por ele **e** pelo `aplicador` direto na convergência |
| A disputa da plataforma é sempre da assinatura | ✅ | O Billing descarta evento com `account` (`webhookRoutes.ts:108`). A cobrança da reserva é **direta** na conta conectada (context-map §3), então a disputa dela chega com `account` |
| `charge.dispute.created` chega ao endpoint de Billing | ⚠️ operacional | Precisa estar em `enabled_events` do endpoint (Dashboard/CLI). É tarefa T-op e entra no checklist do deploy. No dev, `stripe listen` encaminha todos os tipos |
| O admin pode chamar serviço de `core/billing` | ✅ | O gate do admin proíbe só `subscription.update/create/upsert/delete` em `core/admin` (`routes.gate.spec.ts:151-153`). A convergência escreve pelo `aplicador` em `core/billing`, que já está na allowlist de `subscriptionWriters.gate.spec.ts` |
| Coluna nova em `auditoria_admin` não briga com os triggers | ✅ | Os triggers da 0034 são de linha (`UPDATE/DELETE/TRUNCATE`). `ADD COLUMN` é DDL. A migration da 0034 é a referência |
| Há contador atômico com TTL sem usar `tentarSegurar` | ✅ | `HoldStore.incrementarPorIp` (`HoldStore.ts:35`), o mesmo do `EnviarEmailService.ts:96` |
| `role = owner` identifica o dono | ✅ | `UserRole { owner admin operador }` (`schema.prisma:27-31`). `DetalharTenantService` já usa `role: "owner"` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/core/admin.ts` (schemas acima) e `admin.spec.ts` (categoria obrigatória, estrito, saída
  com `cobranca`, detalhe com `cobrancaPausada`, trilha com `categoria`).

### api
- `prisma/schema.prisma` (`Subscription.cobrancaPausada`, `AuditoriaAdmin.categoria`) e
  `prisma/migrations/2026101100000_0035_cobranca_pausada_e_categoria/migration.sql`.
- `src/env.ts`, `.env.example`.
- `src/shared/infra/email/CanalNotificacao.ts`, `EmailCanal.ts`, `LogCanal.ts`, `EnviarEmailService.ts` (dois
  orçamentos).
- `src/shared/infra/alertas/AlertarOperacaoService.ts` (+ `montarEmailAlerta.ts`) e spec.
- `src/core/billing/services/AplicarAssinaturaStripeService.ts` (+ spec do campo).
- `src/core/billing/services/ConvergirCobrancaDoTenantService.ts` (novo) e spec.
- `src/core/billing/services/ProcessarEventoStripeService.ts` (contestação e alertas de recusa) e
  `webhook.http.spec.ts`.
- `src/core/subscriptions/services/ReconciliarAssinaturasService.ts`, `reconciliacao/worker.ts` e spec da rodada.
- `src/core/admin/services/escrita/AlterarStatusTenantService.ts`, `RegistrarAuditoriaService.ts`, `routes.ts`,
  `leitura/DetalharTenantService.ts`, `leitura/ListarAuditoriaService.ts` e `admin.http.spec.ts`.
- `src/core/tenants/services/AvisarStatusTenantService.ts`, `src/core/tenants/emails/montarEmailSuspensao.ts` e
  `montarEmailReativacao.ts` (+ specs). `TenantAtivoService.ts` (docstring).
- `src/container.ts`, se a casa registra serviços explicitamente (conferir; `@injectable` resolve sozinho).
- `scripts/admin.ts` (`--help`).

### admin
- `src/components/MotivoModal.tsx`, `src/pages/TenantDetalhePage.tsx`, `src/components/ListaAuditoria.tsx`,
  `src/lib/api/tenants.ts`, `src/hooks/useAlterarStatus.ts`.

### painel / agendar
- Nada.

## Ordem de execução

contracts → api (migration + espelho → convergência → e-mail/alerta → alavanca → webhook → reconciliação → env)
→ admin → docs (roadmap, invariantes.md se couber, context-map).

## Ajustes dos validadores (ver spec §Ajustes)

Convergência revista:
```
retrieve(sub, { expand: ["latest_invoice"] }, { timeout: 10_000 })
dono/metadata.tenantId conferidos (I4) → senão lança, sem escrita
status morto/incomplete → aplicar(sub) e devolver "sem_cobranca" (C3)
quer === esta → aplicar(sub) → "inalterada"
quer pausar → update({ pause_collection: { behavior: "void" } })
quer retomar → update({ pause_collection: "",
                        ...(latest_invoice.status === "void" && status ∈ {active, past_due}
                            ? { billing_cycle_anchor: "now", proration_behavior: "none" } : {}) })   (E1)
reler sincronizadoEm → aplicar(nova); resultado ≠ "aplicado" ⇒ console.warn (C2)
```
Alerta: `execute` (destacado) devolve a chave na falha/throttle; `executeAguardando` (contestação) propaga a falha de
envio e também devolve a chave (C1/S1). Redis fora ⇒ sem dedupe, envia. Linhas do alerta: slug e ids, nunca o nome
(I3). Gate novo em `core/admin` sobre imports de `core/billing` (I1). `env.email.spec.ts`, `.env.prod.example` (C6).

## Riscos / rollback

- **Rollback:** a migration só acrescenta colunas (reverter = `DROP COLUMN`, mas `auditoria_admin` tem trigger de
  `TRUNCATE`/`DELETE`, não de DDL, então funciona). Reverter o código deixa assinaturas **pausadas** no Stripe para
  os tenants suspensos, que é o estado correto. Para quem foi reativado no meio, a pausa já foi removida.
- **Pausa em produção sem webhook:** a convergência aplica o objeto devolvido pelo `update` direto pelo `aplicador`, e
  o espelho não depende do webhook chegar.
- Riscos aceitos: ver a spec (R-1 a R-8).
