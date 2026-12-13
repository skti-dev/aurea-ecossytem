# Plano — [0032] Avisos por e-mail para o estabelecimento: nova reserva e cancelamento pelo cliente

> Rev. 3 — incorpora a 2ª passada do `invariantes-guard.md` (R2-B1, R2-B2, R2-A1–A3). Rev. 2 — incorpora `critique.md` (api A1–A7, painel A1–A6) e `invariantes-guard.md` (B1, B2, E1, S3).

## Design técnico

### Fluxo

```
confirmar / no-local (posConfirmacao) ─┐
webhook/job pago (aposConfirmar) ──────┴─► AgendarNotificacaoService.aoConfirmar
                                              ├─ enfileira "confirmacao" (cliente)                [como hoje]
                                              ├─ reprograma lembretes                              [como hoje]
                                              └─ AGENDA "aviso_nova_reserva", 2 min,               [NOVO, bloco
                                                 jobId aviso-nova-<reservaId>                       independente]

CancelarReservaPorTokenService (cancelou) ─► aoCancelarPeloCliente
                                              ├─ aoCancelar (cliente + remove lembretes)           [como hoje]
                                              └─ removerSePendente(aviso-nova-<reservaId>)?        [NOVO, bloco
                                                   sim ⇒ nada ao dono (C3b)                         independente]
                                                   não ⇒ enfileira "aviso_cancelamento_cliente"
CancelarReservaPainelService ──────────────► aoCancelar                                            [inalterado]

worker ─► ProcessarNotificacaoService.execute(job.data, { id, criadoEm })
   1. tenant ativo? (todos)
   2. entitlement — aviso: `!situacao?.liberado` ⇒ "sem_entitlement" · cliente: carve-out (como hoje)
   3. render — aviso: RenderizarAvisoEstabelecimentoService ⇒ "desligado" | "reserva_cancelada" | null | {destino, conteudo}
               cliente: RenderizarNotificacaoService (inalterado)
   4. marca  SET NX notif:enviado:<id>:<criadoEm> PX 24h — já marcada ⇒ "ja_enviada"
   ── daqui em diante, qualquer erro ⇒ libera a marca e relança ──
   5. tetos — aviso: n = INCR notif:aviso:tenant:<t>
                       n > 40 ⇒ e-mail de pausa (uma vez por janela, SET NX notif:aviso:pausa:<t>) + log, "throttle"
                       n > 10 ⇒ INCR notif:aviso:global; > 3000 ⇒ "throttle" + log de alerta
                       (o global só conta DEPOIS de passar o tenant e só além do 10º — um tenant não cala os outros)
              cliente: notif:destino + notif:tenant (como hoje)
   6. envia ⇒ "enviada"
```

### Pontos de design

- **Blocos independentes no enfileiramento (api A7).** Em `aoConfirmar`, o aviso fica num `try/finally`
  em volta dos lembretes (ou em bloco próprio depois de um `try/catch` dos lembretes): um erro ao reprogramar
  lembretes não impede o aviso, e um erro no aviso não impede nada do cliente (só loga). Idem em
  `aoCancelarPeloCliente` com `removerLembretes`. Os chamadores continuam com o `try/catch` fail-open.
- **Atraso que corta o ciclo (guard B2).** `FilaNotificacoes.agendar(job, ATRASO_AVISO_NOVA_RESERVA_MS =
  120_000, jobIdAvisoNovaReserva(reservaId))`, com `jobIdAvisoNovaReserva = "aviso-nova-<reservaId>"` (sem
  `:` — regra do BullMQ 6, `FilaNotificacoes.ts:44-49`). Método novo `FilaNotificacoes.removerSePendente(jobId):
  Promise<boolean>`: `true` **só** se o job existe, está em `delayed`/`waiting`/`prioritized` (`job.getState()`)
  **e** `Queue.remove` devolveu 1. Job concluído (a fila retém por 1 h, `removeOnComplete`), ativo (lança) ou
  inexistente ⇒ `false` — sem isso, cancelar 30 min depois de um aviso já enviado calaria o cancelamento (guard
  R2-A3). O fake em memória modela os estados (agendado × concluído) para o teste pegar esse caso. `remover`
  segue como está.
- **`aoCancelarPeloCliente(tenantId, reservaId)`** = `aoCancelar` + (`removerSePendente(aviso-nova-…)` ? nada :
  enfileira `aviso_cancelamento_cliente`). Só o `CancelarReservaPorTokenService` chama.
- **Renderizador separado** (`RenderizarAvisoEstabelecimentoService`) — regra oposta à do cliente sobre dado
  digitado (D12 × 0021). O layout comum (faixa 0015, botão 0031, link em texto, `escapar`, `corSegura`) sai de
  `RenderizarNotificacaoService.ts` para `layoutEmail.ts`. **Antes** da extração, um teste de
  **caracterização** grava o HTML e o texto **exatos** de cada tipo do cliente (confirmação, lembrete,
  cancelamento, reagendamento, reembolso; cor padrão, branca e quase branca) — os testes da 0015/0031 só
  casam fragmentos (api A4). Ele fica verde, sem edição, depois da extração.
- **Ordem do render do aviso:** config (`"desligado"`) → reserva `{ id, tenantId }` (`null`) → no aviso de
  nova reserva, `status !== "confirmada"` ⇒ `"reserva_cancelada"` → dono → itens, cliente, pagamento,
  personalização.
- **Dono**: `prisma.user.findFirst({ where: { tenantId, role: "owner" }, orderBy: { createdAt: "asc" },
  select: { email: true } })`. Sem dono ⇒ `destino: null` ⇒ `sem_destino`.
- **Itens**: `descreverServicoComEscolhas(nome, escolhas)` **sem** `comObservacao` (padrão `false`,
  `tipos.ts:278-290`) — teste prova que a observação não entra (guard S3).
- **Bloco "Cliente" (D12, guard B1, api A6)** — função pura `blocoCliente({ nome, telefone })`:
  - `limparTextoExibivel` (novo helper em `@aurea/contracts/texto.ts`, reusa `PROIBIDOS`) + `replace(/\s+/g, " ").trim()`;
  - `pareceEndereco(nome)`: sobre `nome.normalize("NFKC")`, casa `/:\/\//`, `/www\./i`, `/@/` ou o domínio
    `/[\p{L}\p{N}-]+[.。．｡][\p{L}]{2,}(?![\p{L}\p{N}])/u` ⇒ texto fixo. O que protege "J. Silva" é o **espaço**
    depois do ponto (o TLD precisa vir colado), não um mínimo antes dele; pega `t.ly/abc`, `x.io`, pontos
    homógrafos e `golpe.рф clique` (lookahead Unicode no lugar do `\b`, que não reconhece letra não ASCII).
    Falso positivo aceito: `Maria.Clara`;
  - telefone: o gravado, limpo; `null` (impossível pós-0016, defensivo) ⇒ "não informado";
  - **sem e-mail do cliente**, sem `mailto:`/`tel:`.
- **Pagamento (D10)** — função pura `paragrafoPagamentoAviso({ sessao, contestado })`, reaproveitando
  `reais()`; leitura: `pagamentoReserva.findFirst({ where: { reservaId, tenantId }, select: { sessaoPagaId } })`
  → `sessaoPagamento.findFirst({ where: { id: sessaoPagaId, tenantId }, select: { status, totalCentavos,
  motivoReembolso, reembolsoValorCentavos } })` → `contestacaoPagamento.count({ where: { tenantId, sessaoId,
  situacao: { in: CONTESTACAO_BLOQUEIA_PARCIAL } } })` só quando `status === "paga"`. Ramos exatamente os de
  D10 (ramos 2 e 3 exigem `status === "paga"`; taxa só se `> 0`; `reembolsoValorCentavos` nulo com motivo do
  cliente não acontece, mas cai em "sem parágrafo").
- **Links**: nova reserva `${APP_PAINEL_URL}/agendamento/agenda?dia=${dia}&reserva=${reservaId}`; cancelamento
  `…/agendamento/agenda?dia=${dia}`; `dia` = `DateTime.fromJSDate(primeiroInicio, { zone: tz }).toISODate()`.
  Rodapé: `${APP_PAINEL_URL}/agendamento/config`.
- **Assunto**: `Nova reserva — sáb., 12/10 às 14:00 — <estabelecimento>` (luxon `ccc, dd/LL 'às' HH:mm`,
  pt-BR, fuso do tenant). Nada do cliente. Sem `Reply-To` (o `CanalNotificacao` nem o aceita — fica assim).
- **E-mail de pausa**: conteúdo fixo montado no próprio processador (ou num `montarEmailPausaAvisos(tenantId)`
  que lê só nome, cor e fuso do tenant): "Os avisos por e-mail foram pausados até HH:mm por excesso de
  movimento. Suas reservas continuam chegando normalmente — confira a agenda." + botão da agenda. Marca
  `tentarSegurar("notif:aviso:pausa:<t>", uuid, NOTIF_DESTINO_JANELA_MS)`; não conta em teto nenhum; o
  "HH:mm" é o fim da janela, aproximado por `agora + janela` (janela fixa começa no 1º INCR — texto diz "até
  cerca de"). Loga `[notificacao:aviso-pausa] tenant=<id>` (sem e-mail).
- **Marca idempotente (D9, api A1)**: `tentarSegurar(chave, segredo, 24h)` / `liberar(chave, segredo)`; tudo
  depois da marca num `try { … } catch (e) { await liberar; throw e }`. Sem `meta.id` (testes) não marca. Redis
  fora ⇒ `tentarSegurar` lança ⇒ o job falha e re-tenta (nada sai sem marca).
- **`ResultadoProcessamento`** ganha `"aviso_desligado" | "reserva_cancelada" | "sem_entitlement" | "ja_enviada"`.
- **Deep link (painel, painel A1–A3/A6/N1)** — funções puras em `lib/linkAgenda.ts`:
  - `lerLinkAgenda(params, hoje)` ⇒ `{ dia?, reservaId? }` (dia AAAA-MM-DD real a ±400 dias; UUID);
  - `janelaParaDia(dia, hoje)` ⇒ `{ diasAntes, diasDepois }` = `max(DIAS_*, diff + 1)` — **folga de 1 dia** nas
    pontas, porque a janela é em meia-noite do navegador e o dia é civil do tenant;
  - `resolverPendente(pendenteId, respostaDaJanelaAlvo)` ⇒ `"abrir" | "descartar" | "esperar"` — descarta na
    **primeira resposta resolvida** da janela-alvo, ache ou não (um refetch posterior não abre a gaveta do nada).
  Na `AgendaPage`: os parâmetros são lidos nos **inicializadores lazy** de `useState` (`dia`, `diasAntes`,
  `diasDepois`, `pendenteId`) — primeira busca já é a janela certa, sem piscar, seguro no `StrictMode`; um
  efeito separado limpa a URL (`setSearchParams(..., { replace: true })`); ao abrir, posiciona `dia` em
  `diaCivilDoISO(reserva.itens[0].inicio)` (reserva reagendada depois do e-mail).
- **ConfigPage (painel A4/A5)**: os dois checkboxes ficam **dentro** do `<form>` do card geral, antes do
  Salvar; `avisoNovaReserva ?? true` / `avisoCancelamentoCliente ?? true` normalizados **num ponto só** (no
  objeto que alimenta `reset` **e** a `base` do `diffConfig`); rótulos do diff fixos: "Avisar nova reserva por
  e-mail" e "Avisar cancelamento pelo cliente por e-mail".

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/modules/agendamento/index.ts`:

```ts
// em AgendamentoConfigInput (0032): avisos por e-mail ao DONO do estabelecimento. Padrão ligado.
avisoNovaReserva: z.boolean().default(true),
avisoCancelamentoCliente: z.boolean().default(true),

// junto do TipoEventoNotificacao: eventos que avisam o ESTABELECIMENTO (0032), não o cliente.
export const TipoAvisoEstabelecimento = z.enum(["aviso_nova_reserva", "aviso_cancelamento_cliente"]);
export type TipoAvisoEstabelecimento = z.infer<typeof TipoAvisoEstabelecimento>;
```

`packages/contracts/src/texto.ts`: `export function limparTextoExibivel(s: string): string` — remove os
caracteres de `PROIBIDOS` (controle, bidi, invisíveis) para **leitura** de linhas antigas; a escrita continua
recusando com `nomeExibivel`.

Testes: em `apps/api/src/modules/agendamento/contracts.spec.ts` / `config.spec.ts` (onde já moram os de config)
e no spec de `texto.ts` do contracts.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Job só com chaves; `tenantId` vem de quem já o resolvia (slug via `withTenant`; webhook pela conta do evento no nosso banco). Worker relê reserva `{id, tenantId}`, dono `{tenantId, role}`, config/personalização por PK, pagamento `{reservaId, tenantId}`, sessão `{id, tenantId}`, contestação com `tenantId`. `jobId` do aviso embute o `reservaId` (UUID do servidor). Deep link só seleciona em `reservas.data`, já filtrada por `req.tenant`. | `FilaNotificacoes.ts:10-16`; `publicRoutes.ts:80`; `ProcessarEventoConnectService.ts:68-92`; `FinalizarPagamentoService.ts:70-87,345`; `DetalharTenantService.ts:19,57-61`; `schema.prisma:57-64,310-311`; `AgendaPage.tsx:233`; `routes.ts:414-424`. Testes T13: `where` de cada leitura; dono **mais antigo de outro tenant** não é escolhido; reserva de outro tenant ⇒ `null`. |
| Entitlement | Aviso só com `situacao?.liberado` (nulo ⇒ descarta), checado no worker antes do render; cliente mantém a carve-out. `PUT /config` atrás do `router.use(ensureAuthenticated, withTenant, ensureEntitlement)`. | `ProcessarNotificacaoService.ts:63-72`; `EntitlementsService.ts:96-110`; `routes.ts:98-102,310-316`. Testes T12: sem assinatura ⇒ `sem_entitlement`; vencida na carve-out ⇒ aviso `sem_entitlement` e cliente `enviada`. |
| Superfície pública endurecida | Nenhuma rota nova; rota de token só muda o pós-transição (fail-open, sem Stripe). Volume: atraso de 2 min que zera o ciclo hold→confirmar→cancelar, 40/h por tenant com 1 e-mail de pausa, 3000/h global incrementado só depois do teto do tenant e só além do 10º aviso do tenant. Conteúdo: nome neutralizado (endereço ⇒ texto fixo; invisíveis removidos), sem e-mail do cliente, sem observação, sem `Reply-To`, nada no assunto. | `publicRoutes.ts:255-283`; `rateLimitPublico.ts:24-34`; `CriarHoldService.ts:54-55,203-213`; `texto.ts:36-59`; `tipos.ts:278-290`; `cobranca.gate.spec.ts`. Testes T12/T13/T14: ciclo em < 2 min ⇒ zero aviso; 41º ⇒ pausa uma vez + `throttle`; nome com `.com.br`/`www.`/`http://`/`@` ⇒ fixo, "J. Silva" passa; aviso não conta `notif:destino`. |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Os três caminhos de confirmação passam por `aoConfirmar`, uma vez por reserva | ✅ | `confirmarReservaDoHold.ts:63` (após transições condicionais, `ConfirmarReservaService.ts:105-117`); `FinalizarPagamentoService.ts:276,295` → `:345`; no-local sobre pagamento já entrado usa `posConfirmacaoSemEfeitos` (sem notificar) |
| Únicos chamadores de `aoCancelar`: token e painel | ✅ | `CancelarReservaPorTokenService.ts:82`, `CancelarReservaPainelService.ts:269` |
| "Minhas reservas" cancela pela rota de token | ✅ | `publicRoutes.ts:390-404` só lê; `agendar` só chama `…/token/:token/cancelar` (`agendar/src/lib/api/agendamento.ts:132-138`, `ReservaTokenPage.tsx:43,57`) |
| `job.timestamp` estável em retentativa/reprocessamento e novo ao recriar | ✅ | bullmq 6.1.0 `storeJob.lua:29-30` (só na criação); `retryJob`/`moveToDelayed`/`moveStalledJobsToWait` não reescrevem; `job.js:92` (`Date.now()` no produtor) |
| `Queue.remove` informa se removeu | ✅ (insuficiente sozinho) | `bullmq/dist/esm/classes/queue.d.ts:302-304` (`Promise<number>`) — remove também job **concluído** (retido 1 h, `BullMqFilaNotificacoes.ts:28`) ⇒ `removerSePendente` confere `getState()` antes |
| `HoldStore` tem SET NX + compare-and-delete | ✅ | `HoldStore.ts:10,14`; `RedisHoldStore.ts:57-75`; `HoldStoreMemoria.ts:18-33` |
| Campos de reserva/sessão/contestação existem | ✅ | `schema.prisma:374-378,1034,1043`; `CONTESTACAO_BLOQUEIA_PARCIAL` (`EscritorPagamentoReserva.ts:23`) |
| A Agenda do painel lista canceladas | ❌ (desenho ajustado) | `useReservas` e `ListarReservasPainelService` usam `status ?? "confirmada"` ⇒ link do cancelamento só com `?dia=` (D11) |
| O login do painel preserva o destino | ❌ (fora) | `routes.tsx:29-37` — item novo no roadmap |
| Config sem linha devolve os padrões | ✅ | `ObterConfigService.ts:15-20`; `DefinirPagamentoOnlineService.ts:58-66` espalha `parse({})` (ganha os `true`) |
| `APP_PAINEL_URL` existe | ✅ | `env.ts:134` |
| Só há o dono por tenant hoje | ✅ | único `user.create` em `ConfirmarCadastroService.ts:101,118` |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/index.ts` — campos + `TipoAvisoEstabelecimento`.
- `src/texto.ts` (+ spec) — `limparTextoExibivel`.

### api
- `prisma/schema.prisma` + migration `…_avisos_estabelecimento` — `avisoNovaReserva`, `avisoCancelamentoCliente`
  `Boolean @default(true)`.
- `src/env.ts` + `.env.example` — `NOTIF_AVISO_TENANT_LIMITE` (40), `NOTIF_AVISO_GLOBAL_LIMITE` (3000).
- `src/modules/agendamento/services/selects.ts` — `configSelect`.
- `services/notificacoes/FilaNotificacoes.ts` — tipo do job, `jobIdAvisoNovaReserva`, `removerSePendente`,
  `ATRASO_AVISO_NOVA_RESERVA_MS`.
- `services/notificacoes/BullMqFilaNotificacoes.ts`, `FilaNotificacoesMemoria.ts` — `removerSePendente` (fake com estados).
- `services/notificacoes/AgendarNotificacaoService.ts` — aviso no `aoConfirmar`; `aoCancelarPeloCliente`.
- `services/reservas/CancelarReservaPorTokenService.ts` — chama `aoCancelarPeloCliente`.
- `services/notificacoes/layoutEmail.ts` (novo) e `RenderizarNotificacaoService.ts` (importa do layout).
- `services/notificacoes/RenderizarAvisoEstabelecimentoService.ts` (novo) com `blocoCliente`,
  `pareceEndereco`, `paragrafoPagamentoAviso` (exportadas para teste).
- `services/notificacoes/ProcessarNotificacaoService.ts` — ramos, tetos, pausa, marca; docstring.
- `services/notificacoes/worker.ts` — passa `{ id: job.id, criadoEm: job.timestamp }`.
- Testes: `notificacoes.spec.ts` (caracterização + processador) e `avisosEstabelecimento.spec.ts` (novo).

### painel
- `src/lib/linkAgenda.ts` (novo) + `linkAgenda.spec.ts`.
- `src/pages/agendamento/AgendaPage.tsx` — deep link.
- `src/pages/agendamento/ConfigPage.tsx` — seção + diff + normalização.
- `src/pages/agendamento/configPage.campos.spec.ts` — os campos de aviso seguem em `camposGerais`.

### agendar
- Nenhum.

### docs
- `specs/system/roadmap.md` — #151, #152, #157 ▶ (spec 0032); seção nova a partir do #159: voltar ao destino
  depois do login; o ciclo hold→confirmar→cancelar queimando `notif:tenant:*` do cliente.
- `specs/system/glossario.md` — "Aviso ao estabelecimento".
- `specs/system/invariantes.md` §2 — o aviso ao dono não usa a carve-out.

## Ordem de execução

contracts (campos, enum, helper + testes) → build do contracts → api: migration + select + env → fila
(`removerSePendente`, jobId, atraso) → teste de caracterização do HTML do cliente → extração do layout (verde) →
renderizador do aviso → processador + worker → agendar/cancelar → testes → painel: `linkAgenda` → Agenda →
Config → docs.

## Riscos / rollback

- **Rollback**: as colunas têm padrão; reverter o código deixa-as órfãs e inofensivas. Um job `aviso_*` pego
  pelo processador antigo vai ao renderizador do cliente, cuja `abertura()` não tem `default` e devolve
  `undefined`; o `escapar(undefined)` lança, o job falha depois das tentativas e **nada é enviado** (nem ao
  cliente). Essa segurança depende de o `switch` continuar sem `default` — manter assim, com um comentário.
- **Extração do layout**: protegida pelo teste de caracterização (HTML exato).
- **Atraso de 2 min**: o dono recebe o aviso de nova reserva ~2 min depois — aceito pelo ganho anti-abuso.
- R1–R6 da spec.
