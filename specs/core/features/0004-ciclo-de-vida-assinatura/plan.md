# Plano — [0004] Ciclo de vida da assinatura

## Design técnico

### 1. Uma função pura decide tudo (contracts)

O erro a evitar é ter **duas verdades**: a api decidindo o 402 com uma regra e o painel
rotulando a tela com outra. Por isso o estado é derivado por uma função **pura**, em
`@aurea/contracts`, consumida pelos dois lados — o mesmo padrão de `corTextoSobre` (0003).

```ts
// packages/contracts/src/core/assinatura.ts
export const EstadoAssinatura = z.enum([
  "ativa",      // status "ativa" — futuro: Stripe manda
  "em_teste",   // trial dentro do prazo
  "em_graca",   // trial vencido, dentro dos 7 dias de graça
  "vencida",    // trial + graça esgotados
  "encerrada"   // status "suspensa" | "cancelada"
]);

export const DIAS_TRIAL = 14;
export const DIAS_GRACA = 7;

export function derivarEstadoAssinatura(entrada: {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  agora: Date;
}): { estado: EstadoAssinatura; liberado: boolean; fimDoAcesso: Date | null };
```

Regras (uma tabela, sem ramo escondido):

| `status` | `trialEndsAt` | condição | estado | liberado |
|---|---|---|---|---|
| `ativa` | — | — | `ativa` | ✅ |
| `suspensa`/`cancelada` | — | — | `encerrada` | ❌ |
| `trial` | `null` | — | `em_teste` | ✅ **fail-open deliberado** (risco 2 da spec) |
| `trial` | data | `agora ≤ fim` | `em_teste` | ✅ |
| `trial` | data | `fim < agora ≤ fim+7d` | `em_graca` | ✅ |
| `trial` | data | `agora > fim+7d` | `vencida` | ❌ |

`fimDoAcesso` = `trialEndsAt + DIAS_GRACA` no trial; `null` em `ativa`/`encerrada`.
A função **não** faz `new Date()` internamente — `agora` entra por parâmetro, para os testes
não dependerem de relógio.

### 2. `assertAtiva` passa a derivar (api)

`EntitlementsService.assertAtiva` troca o `if (status === "ativa" || status === "trial")` por
`derivarEstadoAssinatura(...).liberado`, com o kill-switch por fora:

```ts
if (!env.ASSINATURA_ENFORCEMENT) return;      // válvula até a 0005 (#16b) existir
```

O 402 e o code `ENTITLEMENT_REQUIRED` **não mudam** — todo consumidor existente (agendar,
worker, testes HTTP) segue funcionando. Isso mantém o diff pequeno e o blast radius contido.

### 3. O gate certo para cada superfície

Hoje há **um** gate (`assertAtiva`) usado em três contextos com necessidades diferentes.
O plano separa os dois eixos que já existiam misturados:

| Contexto | Gate | Porquê |
|---|---|---|
| Rotas de módulo (painel, público de reserva) | `ensureEntitlement` (assinatura) | cria/edita ocupação — é o produto |
| Notificação de reserva existente | `TenantAtivoService` (tenant) **+ teto de 90d** | compromisso já assumido; não cria ocupação |
| Token: consultar/cancelar a própria reserva | `withTenant` **+ teto de 90d** | idem; cancelar *reduz* uso |
| `GET /assinatura` | `withTenant` só | explica o bloqueio — não pode ser bloqueada |

`ProcessarNotificacaoService` deixa de injetar `EntitlementsService` e passa a injetar
`TenantAtivoService` (novo, `core/tenants/services/`, um `findUnique` por PK). O resultado
`"sem_entitlement"` vira `"tenant_suspenso"` — mesma mecânica de descarte-sem-retry, motivo novo.
O throttle anti-abuso por destino/tenant **permanece intacto**: ele é que segura e-mail-bombing,
não o entitlement.

**Teto temporal da carve-out (A1).** A exceção não vale "até a agenda esvaziar" — vale
`fimDoAcesso + DIAS_CARVE_OUT (90)`. Passado isso, worker e rotas de token voltam a exigir
entitlement. A regra entra na **mesma função pura** (`derivarEstadoAssinatura` ganha um irmão
`carveOutAtiva({ estado, fimDoAcesso, agora })`), para não haver uma segunda verdade sobre datas
espalhada pelo worker. Sem esse teto a duração da cauda seria refém de `antecedenciaMaxDias`,
que não tem máximo no contrato (`modules/agendamento/index.ts:180`) — cenário completo no
`critique.md`.

### 4. Split do router público (api)

`publicRoutes.ts` passa a ter dois grupos, nomeados e comentados:

```
[grupo COM entitlement]  personalizacao · servicos · profissionais · slots
                         · reservas/hold · reservas/:id/confirmar
[grupo SEM entitlement]  reservas/token/:token (GET) · reservas/token/:token/cancelar (POST)
```

Ambos mantêm `rateLimitPublicoLeitura`/`Criacao` + `withTenant`. O `mergeParams: true` e a
ordem de montagem antes do router privado ficam como estão.

### 5. Painel

- `GET /assinatura` novo consumidor em `lib/api/assinatura.ts` + hook React Query.
- `AssinaturaPage` em `/assinatura`, **dentro** do `AppLayout` (é tela logada) — mostra estado,
  data-limite, dias restantes e o texto de contato. Sem preço.
- Faixa no `AppLayout`: aparece se `em_graca` (sempre) ou `em_teste` com ≤3 dias.
- **402:** interceptor de resposta no axios de `lib/api.ts` → `ENTITLEMENT_REQUIRED` redireciona
  para `/assinatura`. Sem loop, porque `/assinatura` é a rota que **não** tem entitlement.
- "Dias restantes" calculado por **data local** (risco 5 da spec), não por diferença de ms.

### 6. Agendar

`AgendarPage` detecta `ENTITLEMENT_REQUIRED` nas próprias queries e renderiza
`AgendamentoIndisponivel` — tela neutra, sem mencionar assinatura/pagamento (invariante 3).
`TemaTenant` **não muda**: ele já cai em `PERSONALIZACAO_PADRAO` no erro por design ("a tela nunca
quebra"), e transformá-lo em guard quebraria a `ReservaTokenPage`, que precisa seguir viva.

### 7. Migration / backfill

```sql
UPDATE subscriptions SET "trialEndsAt" = NOW() + INTERVAL '14 days'
WHERE status = 'trial' AND "trialEndsAt" IS NULL;
```
Contado de `NOW()` (data da migration) e **não** de `createdAt` — critério A4. A coluna segue
nullable: `ativa` (Stripe, 0005) não terá prazo de trial.

## Mudanças no contrato (@aurea/contracts)

Arquivo novo `src/core/assinatura.ts`, reexportado por `src/core/index.ts` (mesmo padrão de
`slug.js`/`cor.js`):

```ts
export const EstadoAssinatura = z.enum([...]);
export const DIAS_TRIAL = 14;
export const DIAS_GRACA = 7;
export const DIAS_CARVE_OUT = 90;          // teto da exceção (A1 do critique)
export function derivarEstadoAssinatura(...): {...}
export function carveOutAtiva(...): boolean;

export const AssinaturaPainel = z.object({
  moduleKey: ModuleKey,
  status: SubscriptionStatus,
  estado: EstadoAssinatura,
  trialEndsAt: z.string().datetime().nullable(),
  fimDoAcesso: z.string().datetime().nullable()
});
// Implementado SEM `diasRestantes`: "quantos dias faltam" depende do fuso de quem olha, e o
// servidor não conhece o do lojista. Viajam as datas; o painel deriva com `diasAte`.
```

Exposição mínima: a resposta **não** carrega `id`, `createdAt` nem `tenantId` — o painel não
precisa e nada que não seja necessário atravessa a borda.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|---|---|---|
| Isolamento por tenant | `GET /assinatura` lê pela PK composta com `tenantId` de `req.tenant`, que em rota privada vem do usuário autenticado | `withTenant.ts:19` (usa `req.user.tenantId`, nunca header/param); ordem `ensureAuthenticated → withTenant` em `shared/http/routes.ts` |
| | Worker de notificação relê tudo por `tenantId` do job; `TenantAtivoService` consulta por PK | `ProcessarNotificacaoService.ts:50-52` (já hoje); serviço novo é `findUnique({ where: { id } })` |
| | Nenhum modelo novo, nenhuma query nova sem `tenantId` | — |
| Entitlement | Gate deixa de ser sempre-verdadeiro: `assertAtiva` passa a derivar prazo+graça | `EntitlementsService.ts:18-22` (ponto único de mudança; todos os consumidores passam por ele) |
| | Rotas de módulo seguem **todas** sob `ensureEntitlement` — hold e confirmar inclusive | `publicRoutes.ts` grupo COM entitlement; `routes.ts:85` (privado) intacto |
| | **Exceção 1** — `GET /assinatura` sem entitlement, como o onboarding já é | precedente: `CriarEstabelecimentoService.ts:44` e `core/onboarding/routes.ts:14` |
| | **Exceção 2** — token + notificação sob `TenantStatus`. Limite provado: não há reagendar por token; só consultar e cancelar | `publicRoutes.ts:118-137` (as duas únicas rotas de token existentes) |
| | **Exceção 2 é limitada no tempo** (`fimDoAcesso + 90d`), não pelo esvaziamento da agenda | ajuste A1 do `critique.md`; sem isso a duração fica refém de `antecedenciaMaxDias` sem teto (`modules/agendamento/index.ts:180`) |
| | Erosão futura barrada por teste que enumera o **stack real** do router contra allowlist | tarefa api-8 (ajuste A3) |
| | Não-enforcement deixa de ser silencioso (log de arranque + teste do backfill) | tarefa api-1/api-11 (ajuste A2) |
| Superfície pública endurecida | Rate-limit e validação zod **inalterados** nos dois grupos | `publicRoutes.ts:42-45` mantém `rateLimitPublicoLeitura` no `use`; `rateLimitPublicoCriacao` segue nas rotas de escrita |
| | Exposição mínima: tela pública de indisponibilidade não revela motivo comercial | critério C10; texto neutro fixado na tarefa agendar-2 |
| | Nenhuma rota pública nova; a mudança **remove** uma barreira, então o teste tem de provar que `withTenant` (404 de suspenso) continua na frente | tarefa api-10 |

## Verificação de premissas

| # | Premissa consumida | Veredito | Evidência |
|---|---|---|---|
| 1 | `Subscription.trialEndsAt` existe e é nullable | ✅ | `schema.prisma:285` — `trialEndsAt DateTime?` |
| 2 | `assertAtiva` é o **ponto único** por onde todo entitlement passa | ✅ | único chamador de fato: `ensureEntitlement.ts:22` e `ProcessarNotificacaoService.ts:42`; grep de `assertAtiva` não retorna outros |
| 3 | ~~`TenantStatus` não é checado em lugar nenhum~~ | ❌ **REFUTADA** | `withTenant.ts:22` checa e devolve 404; testado em `reservas.http.spec.ts:65` e `AutenticarAssinanteService.spec.ts:66`. **Escopo reduzido**: vira teste de trava, não implementação |
| 4 | Não existe reagendar por token (a carve-out não cria ocupação) | ✅ | `publicRoutes.ts:118-137` — só `GET token` e `POST token/cancelar` |
| 5 | Painel não trata 402 hoje | ✅ | grep de `402`/`ENTITLEMENT_REQUIRED` em `apps/painel/src` = 0 ocorrências |
| 6 | `TemaTenant` tolera erro sem quebrar (pode ficar intacto) | ✅ | `TemaTenant.tsx:26` — `data ?? PERSONALIZACAO_PADRAO` |
| 7 | Há `env.ts` central para o kill-switch | ✅ | achado da 0015/spike 0017: `env.ts` é único da API, não por módulo |
| 8 | Existe rota privada montada fora do prefixo de módulo para pendurar `/assinatura` | ✅ | `shared/http/routes.ts:17` — o onboarding já vive fora do prefixo |
| 9 | ~~`ModuleCatalog` tem preço~~ | ❌ **REFUTADA / fora de escopo** | `schema.prisma:68-77` — só `key/nome/descricao/ativo`. Por isso a tela não mostra preço (critério B5) |

## Arquivos por app (criar/alterar)

### contracts
- **criar** `src/core/assinatura.ts` — `EstadoAssinatura`, `DIAS_TRIAL`, `DIAS_GRACA`,
  `derivarEstadoAssinatura`, `AssinaturaPainel`
- **alterar** `src/core/index.ts` — reexport

### api
- **alterar** `prisma/schema.prisma` — sem mudança de coluna; migration só de dados
- **criar** `prisma/migrations/<ts>_backfill_trial_ends_at/migration.sql`
- **alterar** `src/env.ts` — `ASSINATURA_ENFORCEMENT` (bool, default `true`)
- **alterar** `src/core/onboarding/services/CriarEstabelecimentoService.ts` — grava `trialEndsAt`
- **alterar** `src/core/subscriptions/services/EntitlementsService.ts` — deriva estado
- **criar** `src/core/subscriptions/services/ObterAssinaturaService.ts`
- **criar** `src/core/subscriptions/routes.ts` — `GET /assinatura`
- **criar** `src/core/tenants/services/TenantAtivoService.ts`
- **alterar** `src/shared/http/routes.ts` — monta o router de assinatura
- **alterar** `src/modules/agendamento/services/notificacoes/ProcessarNotificacaoService.ts`
- **alterar** `src/modules/agendamento/publicRoutes.ts` — split em dois grupos
- **criar/alterar** specs: `EntitlementsService.spec.ts`, `assinatura.http.spec.ts`,
  `ProcessarNotificacaoService.spec.ts`, `reservas.http.spec.ts`, `CriarEstabelecimentoService.spec.ts`

### painel
- **criar** `src/lib/api/assinatura.ts`, `src/pages/AssinaturaPage.tsx`,
  `src/components/FaixaAssinatura.tsx`
- **alterar** `src/lib/api.ts` (interceptor 402), `src/routes.tsx`, `src/components/AppLayout.tsx`

### agendar
- **criar** `src/components/AgendamentoIndisponivel.tsx`
- **alterar** `src/pages/AgendarPage.tsx`

## Ordem de execução

contracts (função pura + schema + testes dela) → api (env → onboarding → `assertAtiva` →
`/assinatura` → carve-out → split do router → migration → testes) → painel → agendar.

A função pura vem primeiro de propósito: ela é a especificação executável da regra, e os testes
dela (tabela do § 1) valem mais que qualquer teste de integração aqui.

## Riscos / rollback

- **Rollback do enforcement:** `ASSINATURA_ENFORCEMENT=false` desarma tudo sem deploy de código.
  É o rollback de 1 linha que a ausência de pipeline (context-map §7) exige.
- **Rollback da migration:** o backfill é idempotente e só preenche `NULL`. Reverter =
  `UPDATE ... SET "trialEndsAt" = NULL WHERE status = 'trial'`, que devolve o fail-open.
- **Risco de regressão maior:** o split do router público. Um erro ali expõe rota de escrita sem
  entitlement. Mitigado pelo teste que enumera as rotas (api-9) — escrito **antes** do split.
- **Risco de UX:** o interceptor de 402 no painel pode sequestrar navegação em erro transitório.
  Mitigado por só redirecionar no code `ENTITLEMENT_REQUIRED`, nunca em 402 genérico.
