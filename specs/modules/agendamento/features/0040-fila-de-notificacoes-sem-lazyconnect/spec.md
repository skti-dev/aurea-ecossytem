# [0040] Fila de notificações sem `lazyConnect`: uma fila que nasce com o Redis fora não pode morrer até o restart

- Status: concluída (mergeada em `staging` em 2026-11-10; dada como testada pelo Augusto — critique GO com ajustes — CR1 incorporado, CR2–CR5 aceitos; guard GO/GO/GO com ajustes —
  A1/A2 incorporados; sem NO-GO, segue direto pela regra dos gates)
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Origem: achado **CR1** do `critique.md` da `core/0037` (branch `feat/0037-avisos-com-retentativa-limpeza-e-deploy`,
> ainda não mergeada). A 0037 corrigiu o defeito só na fila nova (`core/avisos/BullMqFilaAvisosConta.ts`) e apontou a
> fila de notificações como "fora do escopo, mas é o mesmo defeito — sugiro uma tarefa separada (eixo agendamento)".
> Número: `specs/modules/agendamento/features` termina na `0039`, e nenhuma branch local ou remota tem `0040`. Branch
> `fix/0040-fila-de-notificacoes-sem-lazyconnect`, a partir de `staging`. **Regra do congelamento:** achado de validador
> abaixo de severidade média vai para "Riscos aceitos" — não vira item novo no roadmap.

## Problema / motivação

`BullMqFilaNotificacoes` (`apps/api/src/modules/agendamento/services/notificacoes/BullMqFilaNotificacoes.ts:23-26`)
cria a conexão com `criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null, lazyConnect: true })`.

Com `lazyConnect: true` a conexão nasce no estado `wait`. O `new Queue` chama `init()` →
`RedisConnection.waitUntilReady`, que, no estado `wait`, faz `return client.connect()`
(`bullmq@6.1.0/dist/cjs/classes/redis-connection.js:191-193`). Esse `connect()` do ioredis **rejeita** no primeiro
`close` (`ioredis@5.11.1/built/Redis.js:218-221`, `reject(new Error(CONNECTION_CLOSED_ERROR_MSG))`). O `initializing`
fica rejeitado para sempre (`redis-connection.js:153`), e o `get client()` devolve essa mesma promessa (`:237-238`).
Daí em diante todo `fila.add`/`remove`/`getJob` falha com `Connection is closed.` — **mesmo depois de o ioredis
reconectar**. Só o restart da api cura.

**Medido nesta spec** (Redis do dev atrás de uma porta que só passa a encaminhar 1,5 s depois de a fila nascer; mesmas
opções da classe, `retryStrategy` sempre reconectando):

```
lazyConnect=true  | add durante a queda: rejeitou: Connection is closed. | add depois que voltou: rejeitou: Connection is closed.
lazyConnect=false | add durante a queda: ok (esperou o Redis)           | add depois que voltou: ok
```

**Quando acontece em produção:** a fila é um singleton do tsyringe (`container.ts:48`), construído na primeira
resolução (a primeira reserva confirmada, cancelada ou reagendada, ou a primeira rodada da reconciliação de pagamentos
do processo). Se nesse instante o Redis estiver fora (deploy com o Redis reiniciando, túnel caído no dev), **toda**
notificação do processo — confirmação, lembretes, cancelamento, reagendamento, aviso ao dono, devolução — vira só a
linha `[notificacao] falha ao enfileirar …` até o próximo restart. Silencioso para o cliente e para o dono.

**Premissa da 0036 que hoje é falsa num caso.** A `agendamento/0036` (CR1) pôs o `comPrazo` nos ganchos pós-commit
porque "a fila espera o Redis voltar (`maxRetriesPerRequest: null`)" (`0036/plan.md:23`). Isso só vale se a fila nasceu
com o Redis no ar. Com esta correção passa a valer sempre.

**O comentário da classe está errado** (`:17-20`, core/0024 CR-A10): diz que o `lazyConnect` "não adia nada na
prática". Ele de fato não adia o socket — mas **muda o comportamento** quando o Redis está fora na construção.

## Decisões técnicas

- **D1 — tirar o `lazyConnect`.** `criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null })`, a mesma forma da
  `BullMqFilaAvisosConta` da 0037. A conexão abre na construção do singleton (o que já acontecia — CR-A10) e o ioredis
  reconecta sozinho pela `retryStrategy` da fábrica (`conexaoRedis.ts:201`, nunca `null`); o `add` feito durante a
  queda espera na fila offline do ioredis e completa quando o Redis volta.
- **D2 — o comentário passa a dizer o porquê** (com o CR1 da core/0037 e a medição desta spec), substituindo a nota do
  CR-A10.
- **D3 — o `comPrazo` não muda.** Os cinco ganchos pós-commit (`confirmarReservaDoHold.ts:73`,
  `FinalizarPagamentoService.ts:362`, `CancelarReservaPainelService.ts:280`, `CancelarReservaPorTokenService.ts:92`,
  `ReagendarItemService.ts:89`) já envolvem o enfileiramento em `comPrazo(…, PRAZO_ENFILEIRAR_POS_COMMIT_MS = 3 s)`
  com `try/catch`. Antes: fila morta ⇒ rejeição imediata ⇒ `catch` loga "falha ao enfileirar" e a notificação some.
  Depois: o `add` espera ⇒ o prazo estoura em 3 s ⇒ `aoEstourar` loga "ainda enfileirando após o prazo", a resposta
  sai, e o job entra quando o Redis voltar (o `comPrazo` engole uma rejeição tardia — `comPrazo.ts:10`). É exatamente
  o desenho da 0036 para o caso "fila nascida com o Redis no ar", agora estendido ao outro caso. O `comPrazo.ts` e os
  ganchos não são tocados; o docblock do `comPrazo` já descreve o comportamento correto.
- **D4 — três camadas de teste** (critique CR1/CR3, guard A1):
  - (a) **K8** em `shared/infra/redis/workers.spec.ts` (que já constrói a `BullMqFilaNotificacoes` com o
    `criarConexaoRedis` falso): a fila chama `criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null })`, uma
    vez, sem `lazyConnect` — no espírito do teste da 0037. O K6 da `:128` (as quatro peças fixas) ganha
    `not.toHaveProperty("lazyConnect")`.
  - (b) **Gate de lista fechada** `shared/infra/redis/lazyConnect.gate.spec.ts`, irmão do `commandTimeout.gate.spec.ts`
    (mesmo recorte `TOCA_O_REDIS`, sem comentários, `src/` e `scripts/`): só o `RedisHoldStore.ts` pode definir
    `lazyConnect:`. É o que pega a **fila futura** — o defeito chegou à 0037 por cópia desta classe, e o K6/K8 só veem
    as peças que constroem.
  - (c) **Comportamento com a biblioteca real, sem Redis** `shared/infra/redis/lazyConnect.bullmq.spec.ts`: `Queue` e
    ioredis reais apontados para uma porta fechada. Com `lazyConnect`, o `add` rejeita com `Connection is closed.`;
    sem ele, o `add` segue pendente (espera o Redis). Trava a premissa contra uma atualização do BullMQ/ioredis. A
    metade "e completa quando o Redis volta" precisa de Redis e fica na medição acima (refeita no T3).

## Resultado esperado (critérios de aceite)

1. `BullMqFilaNotificacoes` cria a conexão sem `lazyConnect`; nenhuma outra opção muda (`maxRetriesPerRequest: null`,
   sem `commandTimeout`/`socketTimeout` — o `commandTimeout.gate.spec.ts` e o K6 seguem verdes).
2. Com a fila construída com o Redis fora, um enfileiramento feito durante a queda completa quando o Redis volta, e
   um feito depois também (medição acima, refeita com a classe corrigida).
3. Os ganchos pós-commit continuam respondendo em ≤ ~3 s com o Redis fora (`comPrazo` inalterado).
4. O comentário da classe descreve o motivo correto.
5. `pnpm --filter @aurea/api test`, `typecheck` e `lint` verdes.

## Escopo

- **Dentro:** `BullMqFilaNotificacoes.ts` (opções + comentário), `workers.spec.ts` (K8 + K6), o gate
  `lazyConnect.gate.spec.ts` e o `lazyConnect.bullmq.spec.ts`.
- **Fora:** `RedisHoldStore` (`lazyConnect` com comandos diretos do ioredis, sem BullMQ — o ioredis conecta sozinho no
  primeiro comando no estado `wait` e o `maxRetriesPerRequest: 1` falha rápido de propósito; a 0036 mediu esse
  comportamento). Os workers BullMQ já nascem sem `lazyConnect`. A `BullMqFilaAvisosConta` é da core/0037.

## Invariantes (obrigatório — ver system/invariantes.md)

- [x] **Isolamento por tenant** — não toca query, job nem payload; os jobs continuam carregando `tenantId` e o render
  relê por ele.
- [x] **Entitlement** — nenhuma rota nova nem alterada; nenhum caminho de recurso de módulo muda.
- [x] **Superfície pública endurecida** — nenhuma rota `public/*` muda. O efeito sobre a rota anônima de confirmar:
  com o Redis fora, a resposta continua limitada pelo `comPrazo` de 3 s (já era assim com a fila nascida no ar);
  nada novo é observável pelo anônimo.

## Impacto por app

- **api:** uma opção a menos e o comentário em `BullMqFilaNotificacoes.ts`; um teste novo e uma asserção a mais.
- **contracts / painel / agendar:** nenhum.

## Contratos de API envolvidos

Nenhum.

## Notificações (WhatsApp / e-mail)

Nenhuma mudança de conteúdo. Muda só a entrega: com a fila nascida durante uma queda do Redis, as notificações deixam
de ser perdidas até o restart e passam a entrar quando o Redis volta.

## Riscos / questões em aberto

- **R1 — entrega atrasada depois de uma queda longa** (aceito; já era o comportamento da fila nascida no ar). Um job
  enfileirado durante a queda entra quando o Redis volta. E-mail de reserva que já começou é descartado no envio
  (`agendamento/0038`, `descarteNoEnvio.ts`).
- **R2 — promessas pendentes durante uma queda longa** (aceito, baixo; idem). Cada `add` em espera fica na fila offline
  do ioredis até o Redis voltar. O volume é o de reservas confirmadas/canceladas durante a queda, e o anônimo não o
  infla (guard A2): criar reserva com o Redis fora falha rápido no hold (`maxRetriesPerRequest: 1`, 503); cancelar
  pelo token notifica uma vez por transição real (cancelar de novo é idempotente, sem aviso); e os limitadores
  públicos usam `MemoryStore`, sem depender do Redis.
- **R4 — `add` pendente no desligamento** (critique CR4, baixo). Com o Redis fora, o `disconnect()` da etapa 3 faz o
  `add` em espera rejeitar: nos ganchos o `comPrazo` engole; no `avisarDevolucao` sai um `console.warn` e o aviso se
  perde (antes se perdia sempre, com a fila morta).
- **R5 — confirmação anônima ~3 s durante a queda** (critique CR5, baixo), contra a rejeição imediata da fila morta.
  É o desenho da 0036; o hold, fail-closed com prazo próprio, decide antes.
- **R3 — `avisarDevolucao` da reconciliação de pagamentos** (`ReconciliarPagamentosService.ts:238`, baixo). Chama
  `fila.agendar` sem `comPrazo`, dentro de um job do worker. Se o Redis cair no meio da rodada, o `await` passa a
  esperar o Redis em vez de rejeitar na hora — o mesmo que já acontecia com a fila nascida no ar. O próprio worker
  depende do Redis para a trava, e a marca de "devolução avisada" é gravada antes (perder um aviso é preferível a
  mandar dois). Sem mudança aqui.

## Fechamento da implementação (2026-11-10)

- **T1** `BullMqFilaNotificacoes.ts`: conexão `{ maxRetriesPerRequest: null }`; docblock com o motivo (no lugar do CR-A10).
  `comPrazo.ts` e os ganchos intocados (D3).
- **T2** K8 + K6 em `workers.spec.ts`, `lazyConnect.gate.spec.ts` e `lazyConnect.bullmq.spec.ts`. Com a classe antiga,
  K6, K8 e o gate ficaram **vermelhos**; com a nova, verdes. O comportamental passa nas duas (descreve a biblioteca) e
  foi rodado 5× seguidas sem oscilar.
- **T3** Medição refeita com as opções da classe corrigida (Redis do dev atrás de porta tardia):
  `lazyConnect=false | add durante a queda: ok | add depois: ok | ioredis: ready`. A medição usa a classe `Queue` com
  as mesmas opções, não a `BullMqFilaNotificacoes` instanciada (que exige o `env` completo).
- `pnpm --filter @aurea/api typecheck` e `lint` verdes. `test`: 2720/2721 — a única falha é
  `motor.spec.ts > DST fall-back: hora ambígua…`, **pré-existente** (falha igual na linha de base desta branch antes de
  qualquer mudança; não toca Redis). Suíte rodada com `R2_PUBLIC_URL` e `APP_AGENDAR_URL` de teste (worktree sem `.env`).
