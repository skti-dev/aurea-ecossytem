# Plano — [0006] Notificações do agendamento

## Design técnico

### Visão geral (fila BullMQ sobre o Redis existente)

Cada evento vira um **job** numa fila **BullMQ** (Redis já usado pelo hold). O request de
confirmar/cancelar/reagendar apenas **enfileira** (barato) e responde — o envio roda num
**worker** à parte. O lembrete é um **job atrasado** (`delay = inicioMaisCedo − lembreteHorasAntes`),
com `jobId` determinístico (`lembrete:{reservaId}`) para poder ser **cancelado** (no cancelamento)
ou **recalculado** (no reagendamento) por `remove(jobId)` + `add`. Retry/backoff são nativos do
BullMQ (`attempts` + `backoff`).

Fluxo:
```
rota (confirmar/cancelar/reagendar)  →  AgendarNotificacaoService (enfileira/agenda/remove)
                                              │  (fila BullMQ no Redis — try/catch fail-open)
                                              ▼
                          Worker BullMQ  →  ProcessarNotificacaoService
                                              │  1) revalida entitlement (assertAtiva, try/catch)
                                              │  2) teto por destino/tenant (INCR Redis)
                                              │  3) RenderizarNotificacaoService (tudo por tenantId do job)
                                              ▼
                                          CanalNotificacao.enviar  →  e-mail (Ethereal/SES) | log
```

### Componentes (api)

1. **Adapter de canal** `CanalNotificacao` (interface + DI token `"CanalNotificacao"`), espelha
   `FeriadosProvider`:
   ```ts
   export interface CanalNotificacao {
     readonly tipo: TipoCanal;                       // "email"
     enviar(destino: string, msg: ConteudoNotificacao): Promise<void>; // lança em erro real
   }
   export interface ConteudoNotificacao { assunto: string; texto: string; html: string; }
   ```
2. **Canal e-mail** `EmailCanal` — usa um `nodemailer.Transporter` criado por
   `criarTransporteEmail(env)`: `ethereal` (conta de teste; loga a URL de preview) | `ses`
   (`@aws-sdk/client-ses`, credenciais pelo ambiente/role) | `log` (`LogCanal`, sem rede). Sem
   `EMAIL_TRANSPORTE` → `log` (fail-open, a API sobe offline).
3. **Adapter de fila** `FilaNotificacoes` (interface + DI token `"FilaNotificacoes"`), espelha
   `HoldStore` (impl real + fake em memória):
   ```ts
   export interface NotificacaoJob { tenantId: string; reservaId: string; tipo: TipoEventoNotificacao; }
   export interface FilaNotificacoes {
     enfileirar(job: NotificacaoJob): Promise<void>;               // imediato
     agendar(job: NotificacaoJob, delayMs: number, jobId: string): Promise<void>; // atrasado, deduped
     remover(jobId: string): Promise<void>;                         // cancela um agendado
   }
   ```
   - `BullMqFilaNotificacoes` — Queue BullMQ, conexão ioredis dedicada
     (`maxRetriesPerRequest: null`, exigência do BullMQ) a partir de `REDIS_URL`.
   - `FilaNotificacoesMemoria` — fake para testes (registra/consulta jobs; sem Redis).
4. **Enfileirar (fachada)** `AgendarNotificacaoService` — injetado nos 4 serviços de reserva:
   - `aoConfirmar(tenantId, reservaId)`: `enfileirar(confirmacao)` + se `lembreteHorasAntes>0` e o
     início mais cedo for futuro → `agendar(lembrete, delay, "lembrete:"+reservaId)`.
   - `aoCancelar(tenantId, reservaId)`: `enfileirar(cancelamento)` + `remover("lembrete:"+reservaId)`.
   - `aoReagendar(tenantId, reservaId)`: `enfileirar(reagendamento)` + recalcula o lembrete
     (`remover` + `agendar` com o novo início mais cedo).
   Lê reserva/itens+config **com o tenantId** para achar o início mais cedo e a antecedência.
5. **Renderizar** `RenderizarNotificacaoService` — monta `ConteudoNotificacao` por `tipo`, lendo
   reserva+itens+tenant+personalização **sempre com o `tenantId` do job**; usa
   `montarReservaPublica` para o snapshot e formata horários no fuso do tenant; link self-service
   = `APP_AGENDAR_URL` + slug + token.
6. **Processar (handler do job)** `ProcessarNotificacaoService.execute(job)` — (a) revalida
   entitlement via `EntitlementsService.assertAtiva` **em try/catch** (lança 402 → descarta o job,
   sem retry); (b) **teto por destino e por tenant/janela** via `INCR` Redis (reusa o padrão de
   `incrementarPorIp`); acima do teto → descarta; (c) resolve destino (`consumidorEmail`); vazio →
   descarta; (d) renderiza e chama `canal.enviar`. Erro do canal → **lança** (BullMQ re-tenta por
   `attempts`/backoff).
7. **Worker** `iniciarWorkerNotificacoes(container)` — cria o `Worker` BullMQ (concurrency modesta,
   `attempts`/`backoff`), delega ao `ProcessarNotificacaoService`. **Start em `server.ts`**, nunca
   em `createApp` (testes não sobem worker).

### Ganchos nos serviços de reserva (existentes)

| Serviço | Chamada |
|--------|---------|
| `ConfirmarReservaService` (público 0003) | `agendar.aoConfirmar(tenantId, reservaId)` |
| `CancelarReservaPorTokenService` (público 0003) | `agendar.aoCancelar(...)` |
| `CancelarReservaPainelService` (painel 0004) | `agendar.aoCancelar(...)` |
| `ReagendarItemService` (painel 0004) | `agendar.aoReagendar(...)` |

`@inject(AgendarNotificacaoService)` no construtor; a chamada é **envolta em try/catch** (falha de
enfileirar/Redis fora **não** derruba a mutação — fail-open). ⚠️ `ReagendarItemService` é
instanciado por `new` posicional em `reagendarItem.spec.ts` (5 call sites) → atualizar esses `new`.

### Config e env

- `AgendamentoConfig.lembreteHorasAntes Int @default(24)` (0 = sem lembrete).
- env (todas opcionais/`default`; a API sobe sem nada novo):
  - `EMAIL_TRANSPORTE` (`log` | `ethereal` | `ses`, default `log`), `EMAIL_FROM`.
  - `AWS_REGION` (SES; credenciais pelo ambiente/role — não colocar segredo no repo).
  - `APP_AGENDAR_URL` (base do link self-service).
  - `NOTIF_MAX_TENTATIVAS` (default 3), `NOTIF_DESTINO_LIMITE` + `NOTIF_DESTINO_JANELA_MS`
    (teto anti-abuso por destino), reusa `REDIS_URL`.

### Dependências novas (apps/api)

- `bullmq` (fila sobre o ioredis já presente).
- `nodemailer` + `@types/nodemailer` (dev); `@aws-sdk/client-ses` (transporte SES; o SDK v3 já
  está no projeto via `@aws-sdk/client-s3`).

## Mudanças no contrato (@aurea/contracts)

Definir PRIMEIRO:

```ts
// agendamento/index.ts
export const AgendamentoConfigInput = z.object({
  // ...campos atuais...
  lembreteHorasAntes: z.number().int().min(0).max(720).default(24)
});

export const TipoEventoNotificacao =
  z.enum(["confirmacao", "lembrete", "cancelamento", "reagendamento"]);
export type TipoEventoNotificacao = z.infer<typeof TipoEventoNotificacao>;

export const CanalNotificacao = z.enum(["email"]); // "whatsapp" entra no futuro
export type CanalNotificacao = z.infer<typeof CanalNotificacao>;
```

`AgendamentoConfig` (resposta) herda o campo novo. Sem novos schemas de rota (os disparos reusam
os contratos existentes de confirmar/cancelar/reagendar). **Após editar: `pnpm --filter
@aurea/contracts build`** (o painel/api leem o `dist`, não o `src`).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Job carrega `tenantId`; enfileirar roda em rota escopada (`req.tenant`); o worker processa **por job** e toda leitura derivada filtra pelo `tenantId` do job; `montarReservaPublica` já é tenant-scoped | `publicRoutes.ts:107` (confirmar usa `req.tenant`), `routes.ts:292` (cancelar painel), `montarReservaPublica.ts:29-36` |
| Entitlement | Enfileiramento atrás de rotas com `ensureEntitlement("agendamento")`; o worker **revalida** via `EntitlementsService.assertAtiva` (try/catch, descarta se 402) antes de enviar | `publicRoutes.ts:41-45`, `routes.ts:80-84`, `EntitlementsService.ts:14` (por args, sem `req`) |
| Superfície pública endurecida | **Nenhuma rota pública nova**; disparos saem de rotas já endurecidas (rate-limit em `hold`/`confirmar`/`token/cancelar`); anti-abuso extra = **teto por destino e por tenant/janela** (INCR Redis) no worker; o worker é interno | `publicRoutes.ts:91,101,128` (rateLimitPublicoCriacao); `RedisHoldStore.ts:39-44` (padrão `incrementarPorIp` reusado) |

## Verificação de premissas

| Premissa | Existe? | Evidência |
|---------|---------|-----------|
| Contato do consumidor persistido (e-mail/telefone) | ✅ | `schema.prisma:236-238` (`consumidorEmail`, `consumidorTelefone`) |
| Instante do atendimento para ancorar o lembrete | ✅ | `ReservaServico.inicio` `schema.prisma:262`; itens carregados no confirmar |
| Nome do estabelecimento para o corpo/remetente | ✅ | `Tenant.nome` `schema.prisma:36` |
| Link de self-service reconstruível (slug + token) | ✅ | `Tenant.slug` `schema.prisma:37` + `Reserva.token` `schema.prisma:239`; base via `APP_AGENDAR_URL` |
| Redis disponível + padrão ioredis para reusar | ✅ | `RedisHoldStore.ts:14` (`new Redis(env.REDIS_URL)`); BullMQ usa conexão dedicada com `maxRetriesPerRequest: null` |
| AWS SDK v3 já no projeto (p/ SES) | ✅ | `package.json:28` (`@aws-sdk/client-s3`); SES = `@aws-sdk/client-ses` (mesma família) |
| Padrão de adapter/DI + fake por construtor | ✅ | `HoldStore`/`HoldStoreMemoria` (`hold.spec.ts:51`), `container.ts:21-30`; fila espelha isso |
| `EntitlementsService` chamável fora de middleware | ✅ | `EntitlementsService.ts:14` `assertAtiva(tenantId, moduleKey)` — por args, `@injectable`; nuance: **lança 402** (worker usa try/catch) |
| Fuso do tenant para formatar horários | ✅ | `AgendamentoConfig.timezone` + `instanteISO`/`montarReservaPublica` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — `lembreteHorasAntes` +
  `TipoEventoNotificacao` + `CanalNotificacao`. → **rebuild do pacote**.

### api
- `package.json` — deps `bullmq`, `nodemailer` (+ `@types/nodemailer`), `@aws-sdk/client-ses`.
- `prisma/schema.prisma` — campo `lembreteHorasAntes` em `AgendamentoConfig`; **migration
  aditiva** (só a coluna; **sem tabela nova**).
- `services/config/{AtualizarConfigService,ObterConfigService}.ts` + `selects.ts` — incluir o campo.
- `services/notificacoes/CanalNotificacao.ts` (interface + tipos).
- `services/notificacoes/transporteEmail.ts` (factory nodemailer: ethereal/ses).
- `services/notificacoes/EmailCanal.ts` + `LogCanal.ts`.
- `services/notificacoes/FilaNotificacoes.ts` (interface + `NotificacaoJob`).
- `services/notificacoes/BullMqFilaNotificacoes.ts` + `FilaNotificacoesMemoria.ts`.
- `services/notificacoes/AgendarNotificacaoService.ts` (fachada enfileirar/agendar/remover).
- `services/notificacoes/RenderizarNotificacaoService.ts` (+ templates PT-BR).
- `services/notificacoes/ProcessarNotificacaoService.ts` (handler do job).
- `services/notificacoes/worker.ts` (`iniciarWorkerNotificacoes`).
- `container.ts` — registrar `"CanalNotificacao"` e `"FilaNotificacoes"` (singletons por env).
- `server.ts` — iniciar o worker (não em `app.ts`).
- `env.ts` — `EMAIL_TRANSPORTE`, `EMAIL_FROM`, `AWS_REGION`, `APP_AGENDAR_URL`,
  `NOTIF_MAX_TENTATIVAS`, `NOTIF_DESTINO_LIMITE`, `NOTIF_DESTINO_JANELA_MS`.
- Ganchos: `ConfirmarReservaService.ts`, `CancelarReservaPorTokenService.ts`,
  `CancelarReservaPainelService.ts`, `ReagendarItemService.ts` (+ atualizar `reagendarItem.spec.ts`).
- Testes: enfileiramento por evento (fila fake); dedupe/cancelamento/recálculo do lembrete por
  `jobId`; processamento (canal fake: sucesso, erro→retry, destino vazio→descarta); **isolamento
  no worker** (job de outro tenant não vaza dados); **entitlement no worker** (sem assinatura →
  descarta); teto por destino; fail-open (fila fora → gancho não quebra a mutação).

### painel
- `src/pages/agendamento/ConfigPage.tsx` — campo `lembreteHorasAntes` (número + copy) + entrada no
  `diffConfig` (com fallback `?? 24`, pois `obterConfig` é cast, não parse zod).

### agendar
- Sem alteração de código na v1.

## Ordem de execução

contracts → **`pnpm --filter @aurea/contracts build`** (painel/api leem o `dist`) → api (deps +
migration + canal + fila + serviços + ganchos + worker + testes) → painel (campo de config). O
worker é validado por teste do `ProcessarNotificacaoService` + `AgendarNotificacaoService` com
fila fake, **sem** subir Redis/BullMQ real nos testes.

## Riscos / rollback

- **Rollback:** feature isolável. Reverter = não iniciar o worker em `server.ts` (jobs param de
  ser processados; enfileirar continua inócuo) e/ou registrar `LogCanal`. A migration é aditiva
  (coluna com default) — reverter o código não perde dado.
- **Redis dependência:** enfileirar é fail-open (try/catch no gancho). Worker fora → jobs ficam
  duráveis no Redis e drenam depois. BullMQ é multi-worker-safe → escala horizontal liberada.
- **Provedor real ausente:** `EMAIL_TRANSPORTE=log`/`ethereal` mantém tudo verde; produção liga
  `ses` por env (sem segredo no repo).
- **Migração de dados:** nenhuma; reservas antigas não têm lembrete agendado (sem retroativo).
