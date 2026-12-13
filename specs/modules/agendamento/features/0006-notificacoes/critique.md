# Crítica — [0006] Notificações do agendamento

- Confiança: **alta**
- Veredito: **GO com ajustes** (ajustes aplicados nesta revisão; nenhum furo bloqueante restante)

Validadores: `invariantes-guard` + `spec-critique` (leitores adversariais independentes por
app: api e painel).

## Invariantes (invariantes-guard)

| Invariante | Veredito | Nota |
|-----------|----------|------|
| Isolamento por tenant | **GO** | Outbox com `tenantId`; tick processa por linha com o `tenantId` da própria linha; `montarReservaPublica` já exige tenantId; teste dedicado de isolamento no tick. Caveat: varredura cross-tenant do tick é job interno, nunca alcançável por request. |
| Entitlement | **GO com ajuste** | Enfileiramento atrás de `ensureEntitlement`; tick revalida via `assertAtiva`. **Ajuste:** `assertAtiva` **lança 402** — tick precisa `try/catch` e marcar a linha, não estourar o loop. |
| Superfície pública | **GO com ajuste** | Nenhuma rota pública nova; disparos saem de rotas já endurecidas. **Ajuste:** e-mail-bombing (mesma vítima across N tenants) não é fechado por teto só por-tenant → somar **teto por destino/janela** no tick. |

## Dimensões (spec-critique)

**Produto** — resolve as 3 pontas soltas (confirmação sem aviso, painel 0004 sem notificar,
sem lembrete). ✅

**Direção cross-app** — `contracts → api → painel` coerente; contrato mínimo (campo de config +
enums). ✅ com ajuste de **ordem de build** (ver furo D).

**Padrões** — segue o padrão de adapter/DI (`FeriadosProvider`/`HoldStore`/`StorageProvider`,
`container.ts:21-30`), fakes em memória por construtor (`HoldStoreMemoria`), migrations SQL
aditivas hand-written, `createApp` sem side-effects. ✅

## Furos encontrados e correção aplicada

- **A (entitlement, invariantes-guard + api#6):** `EntitlementsService.assertAtiva` lança 402 em
  vez de retornar boolean (`EntitlementsService.ts:22-28`). → **plan/tasks:** o tick trata a
  exceção (try/catch) e marca a linha (`cancelada`), sem derrubar o loop. **Aplicado.**
- **B (superfície, invariantes-guard):** teto por-tenant não fecha o e-mail-bombing da mesma
  vítima em vários tenants. → **spec/plan/tasks:** somar **teto por destino (e-mail) por janela**
  no `ProcessarNotificacoesPendentesService`. **Aplicado.**
- **C (api#2 — FURO REAL):** `ReagendarItemService` tem 5 instanciações diretas por construtor
  em `reagendarItem.spec.ts:77,123,138,152,163`; adicionar um `@inject` quebra esses testes. Os
  outros 3 serviços só têm teste via HTTP (transparente). → **tasks:** item explícito de
  atualizar `reagendarItem.spec.ts` ao mexer no construtor. **Aplicado.**
- **D (painel#5 — FURO REAL):** o painel/api consomem `@aurea/contracts` pelo `dist` compilado
  (sem `paths` para o source); editar o `.ts` sem `pnpm --filter @aurea/contracts build`
  deixa o typecheck vermelho. → **tasks/DoD:** rebuild do contracts como pré-requisito do
  typecheck de api/painel. **Aplicado.**

## Ressalvas menores (não bloqueantes, registradas)

- `obterConfig` no painel é **cast**, não parse zod (`agendamento.ts:96-97`) → `.default(24)` não
  se aplica no cliente; se a API omitir o campo, o `diffConfig` acusa alteração-fantasma.
  Mitigação: API sempre devolve o campo (`selects.ts` na task) + `diffConfig` compara com
  fallback `?? 24`. **Aplicado** na task do painel.
- `selects.ts` (`configSelect`) precisa incluir `lembreteHorasAntes` — já previsto na task de
  config.
- `PUT /config` que omita o campo grava o default por cima — mesmo risco já existente dos demais
  campos; mitigado pelo painel enviar o objeto completo. Sem ação nova.

## Conclusão

Nenhuma premissa ❌ remanescente após os ajustes; nenhuma invariante insustentável. **GO** para
o gate humano.

## Addendum pós-gate (decisão do Augusto)

No gate o Augusto travou duas decisões que **substituem** o desenho original:
- **Fila real (BullMQ sobre o Redis existente)** no lugar do tick in-process + tabela outbox — o
  request só enfileira; worker à parte envia. Menos código nosso (delay/retry/backoff nativos) e
  **destrava** o escalonamento horizontal (BullMQ é multi-worker-safe). A tabela `NotificacaoAgendada`
  **sai**; o único item de schema é a coluna `lembreteHorasAntes`.
- **E-mail:** Ethereal (dev/teste) + SES (produção) via nodemailer, por env.

Reavaliação das invariantes sob o novo desenho: **isolamento** (job carrega `tenantId`, worker lê
tudo por ele) e **entitlement** (worker revalida `assertAtiva`) **inalterados**. **Superfície:** o
teto anti-abuso por destino/tenant passa a ser um `INCR` Redis no worker (o limiter do BullMQ OSS é
por-fila, não por-chave). Veredito mantém-se **GO**. spec/plan/tasks atualizados.
