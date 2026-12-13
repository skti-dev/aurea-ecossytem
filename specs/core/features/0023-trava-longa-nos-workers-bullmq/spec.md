# [0023] Trava mais longa nos workers do BullMQ

- Status: concluída (aprovada em 2026-10-05 — rodada 2: critique GO com ajustes incorporados, guard GO; testada no browser pelo Augusto e mergeada em `staging` em 2026-10-05)
- Tipo: melhoria (robustez de infraestrutura)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#156** do roadmap (seção AK). Branch `feat/0023-trava-longa-nos-workers-bullmq`, saindo de
> `staging`. Sem rota nova, sem mudança de contrato, sem migration.
>
> **Rodada 2** (2026-10-05): incorpora o `spec-critique` (GO com ajustes, CR1–CR12). Ver D6, a seção do
> pagamento e "Tolerância real".

## Eixo: por que core

Toca workers dos dois eixos (notificações e pagamentos do `module:agendamento`; reconciliação de
assinaturas do core), mas o que muda é **uma** configuração compartilhada e **um** vigia de eventos, que
moram em `apps/api/src/shared/infra/redis/` — infra de plataforma. Os três workers só passam a
consumi-la. Nenhuma regra de negócio do agendamento muda.

## Problema / motivação

Os três workers usam os padrões do BullMQ 6.1 (`node_modules/bullmq/dist/esm/classes/worker.js:28`):
`lockDuration` 30 s, `lockRenewTime` = metade (15 s), `stalledInterval` 30 s, `maxStalledCount` 1.

A trava de um job ativo é uma chave Redis com `PX`. A renovação roda num timer a cada `lockRenewTime/2`
e estende quem não foi estendido há mais de `lockRenewTime/2` (`classes/lock-manager.js:58-80`): a trava
é renovada, na prática, a cada 7,5–15 s, e a folga mínima entre a renovação e a expiração é de ~15 s.

No dev, o relógio da VM do Docker Desktop salta ~31 s. O Redis conta o `PX` pelo próprio relógio: um
salto de 31 s expira na hora uma trava com ≤ 31 s restantes — ou seja, **toda** trava de 30 s. O
verificador de travados (`moveStalledJobsToWait-9.lua`) encontra o job ativo sem trava, devolve-o à
fila e o reprocessa enquanto a execução original ainda roda. Efeitos vistos:

- `Missing lock for job N. moveToFinished` (`classes/finished-errors.js:17`) quando a execução original
  termina — hoje cai no `error` genérico do `vigiarErrosRedis` (`console.error` cru);
- e-mail em dobro — já resolvido pelo #157 (marca `notif:enviado:<jobId>:<criadoEm>`, 24 h);
- confirmação **nunca** enviada: no 2º stall o Lua grava `defa = "job stalled more than allowable
  limit"` e o job falha quando é pego de novo.

A causa é do ambiente, mas uma pausa longa do event loop (GC, CPU saturada, `await` síncrono pesado)
produz o mesmo efeito em produção.

## Decisões

| # | Pergunta | Decisão |
|---|----------|---------|
| D1 | `lockDuration` | **120 s** |
| D2 | `lockRenewTime` | **30 s** (¼ da trava, explícito). Renovação efetiva a cada 15–30 s ⇒ **tolerância ≥ 90 s** a salto de relógio ou pausa |
| D3 | `stalledInterval` | **30 s** (o valor de hoje, agora explícito). Não protege nada contra o salto; só define a demora para achar um job morto. Regra: `stalledInterval < lockDuration` |
| D4 | `maxStalledCount` | **2** (hoje 1). Vale só para notificações: jobs de agendador repetível nunca falham por stall no BullMQ 6.1 |
| D5 | Onde mora | **Constante** em `shared/infra/redis/workerBullMq.ts` (`TRAVA_DOS_WORKERS`) + `opcoesDoWorker()`. **Não** é env |
| D6 | Logs | `vigiarWorker(worker, rótulo, descrever?)` substitui o `vigiarErrosRedis` **nos workers** (as `Queue` seguem com ele): `lockRenewalFailed`, `stalled` e `Missing lock` viram aviso com contexto; o `could not renew lock` duplicado é engolido |
| D7 | Prova | Teste unitário com `bullmq` mockado nos três `iniciarWorker*` + gate estrutural sobre todo `new Worker(` de `src/` |

### D1/D2. Por que 120 s e ¼, e não a metade recomendada

A grandeza que importa é a **tolerância**: `lockDuration − lockRenewTime` (a menor sobra de trava logo
antes de uma renovação, descontado o atraso do timer). Com a metade (60 s), a tolerância seria ~60 s —
basta para 31 s, mas com margem de 2×. Com ¼ (30 s), ~90 s: **3×** o salto observado. O preço é uma
chamada `extendLocks` por job ativo a cada ~30 s — irrelevante (concorrência 5 + 1 + 1).

A doc do BullMQ desaconselha mexer em `lockRenewTime`; a razão é que ela já vem proporcional por padrão.
Fixá-la explicitamente **e** amarrada à trava pela própria constante (e pelo teste de coerência) preserva
essa proporção — só muda o fator.

### D3. Por que o `stalledInterval` não sobe junto

O roadmap sugeria "acompanhando". Conferido no Lua: o verificador só move job **sem trava**; o intervalo
não interage com o salto (um salto que expire a `stalled-check` só antecipa uma verificação, inofensivo).
Subi-lo só atrasaria a retomada de um job morto. Fica em 30 s, explícito, com a regra
`stalledInterval < lockDuration` testada (garante que um job morto é marcado ainda com a trava viva e
movido na primeira verificação após ela expirar).

### D4. Por que `maxStalledCount` 2

Com tolerância de 90 s, um stall passa a significar quase sempre **processo morto** (restart do
`ts-node-dev`, deploy, crash). No dev, dois restarts seguidos no meio de um envio derrubariam uma
confirmação. Um a mais de chance custa pouco: um job "veneno" que derruba o processo rodaria 3× em vez
de 2× — limitado — e, se já tiver enviado, a marca do #157 impede o e-mail repetido.

Nos repetíveis (pagamentos, assinaturas), o Lua do 6.1 só aplica o limite quando o job **não** é de
agendador (`isRepeatableJob`): o valor é indiferente lá, mas fica o mesmo por uniformidade.

### D5. Por que constante e não env

Não há motivo para os valores variarem por ambiente (o problema aparece no dev e a proteção vale para
prod), e env abriria a combinação incoerente (`lockRenewTime ≥ lockDuration`) sem ninguém validar. Um
objeto `as const` num lugar só, consumido por `opcoesDoWorker({ connection, concurrency })`; os três
arquivos não repetem número nenhum. Se um dia precisar variar, vira env com `superRefine` — decisão
para quando houver o caso.

### D6. Logs com contexto

| Evento do BullMQ | Hoje | Depois |
|------------------|------|--------|
| `lockRenewalFailed(jobIds)` | ninguém ouve | `warn` por job: `[fila:<rótulo>] ⚠️ trava do job <id> não renovada (<contexto>) — o job pode ser reprocessado` |
| `error` "could not renew lock for job X" (emitido logo depois do de cima, `lock-manager.js:40`) | `console.error` genérico | **engolido** (já logado com contexto) |
| `stalled(jobId)` | ninguém ouve | `warn`: `job <id> estava sem trava e voltou à fila (<contexto>)`; com `deferredFailure` no job lido, `… e vai falhar: estourou o limite de travamentos` |
| `error` "Missing lock for job N. <cmd>", "Lock mismatch for job N. Cmd <cmd> …" ou "Missing key for job N. <cmd>" (`finished-errors.js:14-29`) | `console.error` genérico | `warn`: `execução antiga do job <id> terminou depois de perder a trava (<contexto>); vale o reprocessamento` |
| qualquer outro `error` | sentinela | **sentinela** (inalterado) |

`Lock mismatch` é o caso mais provável na rodada de pagamentos (B ainda rodando quando A termina, CR1);
`Missing key`, quando o job já foi podado (`removeOnComplete`). Filtro por **prefixo exato** das mensagens
do 6.1 — regex frouxa esconderia erro operacional (G1 do guard).

**Volume esperado por incidente (aceito, CR2):** até ~4 linhas `warn`, todas com o mesmo id —
`lockRenewalFailed`, `stalled` e, na execução antiga, o erro do `moveToFinished` seguido do erro do
`moveToDelayed`/`retryJob` (o `handleFailed` tenta retentar depois de o `moveToFinished` falhar,
`worker.js:566-577`). Os comandos diferentes no texto contam a história; sem dedupe.

`<contexto>` vem de `descrever(job.data)`, lido por `Job.fromId(worker, id)` **best-effort** (falhou ou o
job sumiu ⇒ só o id). Notificações: `tenant <id>, tipo <tipo>, reserva <id>`. Reconciliações: sem
`descrever` (a varredura é global, não há tenant) ⇒ `rodada`. Só ids e o tipo — nenhum dado pessoal no
log, igual ao resto da casa.

### Tolerância real (CR9, CR10)

`≥ 90 s` é a fórmula nominal. Na prática: 90 s menos a latência do `extendLocks` e o atraso do timer —
irrelevante contra 31 s. O Node roda no host Windows (o salto é da VM, só o Redis o vê). Se o **host**
recuar S segundos, a comparação por `Date.now()` do `lock-manager.js:71` atrasa a renovação até S e a
tolerância cai para ~90 − S; avançar só antecipa. Suspender/hibernar o host pode fazer a VM saltar mais
de 90 s — residual do dev, aceito.

## O custo: job realmente morto demora mais a ser retomado

Pelo Lua: um job ativo entra no conjunto `stalled` a cada verificação e sai a cada renovação; é movido
na primeira verificação em que está no conjunto **e** a trava não existe. Morto o processo em `t`, a
trava expira em ≤ `t + lockDuration` e a retomada acontece em ≤ `t + lockDuration + stalledInterval`
(**se** houver um worker vivo verificando — com uma réplica só, o próprio processo reiniciado).

| | Hoje | Depois | Extra |
|---|---|---|---|
| Pior caso de retomada | 30 + 30 = **60 s** | 120 + 30 = **150 s** | **+90 s** |

O extra só existe quando o processo volta **antes** da trava expirar (restart rápido). Processo fora por
mais de 2 min: a trava já expirou, e a retomada é na 1ª ou 2ª verificação após o boot, igual a hoje.

| Worker | Cadência | Aceitável? |
|--------|----------|------------|
| Notificações (confirmação, cancelamento, aviso ao dono) | imediato | **Sim.** E-mail não é tempo real; 2,5 min no pior caso, só em queda real. Lembretes ficam no `delayed` (horas antes) — a trava não os toca |
| Pagamentos (0029) | a cada 5 min (`PAGAMENTOS_RECONCILIACAO_MIN`) | **Sim.** A próxima rodada do agendador refaz tudo de qualquer jeito; a varredura é repetível por desenho |
| Assinaturas (0013) | a cada 60 min (`RECONCILIACAO_INTERVALO_MIN`) | **Sim.** Idem, com folga maior ainda |

Ganho do outro lado: um salto ou pausa de até ~90 s deixa de gerar reprocessamento.

## Coerência com a marca do #157 (24 h)

A marca protege um único caminho: **envio bem-sucedido seguido de reprocessamento**. Retentativa por
falha não precisa dela — qualquer erro depois de marcar **libera** a marca
(`ProcessarNotificacaoService.ts:180-185`), então o backoff (10 s, 20 s… com `NOTIF_MAX_TENTATIVAS`)
não entra na conta. Reprocessar depois de sucesso só acontece por stall, e a chave usa `job.timestamp`
(criação), que o stall **não** muda.

Janela entre marcar e o último reprocessamento legítimo, com worker vivo:
`maxStalledCount × (lockDuration + stalledInterval)` = 2 × 150 s = **5 min** ≪ 24 h. A trava nova soma
+90 s por stall — não aproxima a marca de expirar. O teste de coerência trava essa desigualdade com folga
de 100× (`5 min × 100 < 24 h`).

Residual **pré-existente e inalterado**: processo morre depois de enviar e antes do `moveToFinished`, e a
api fica **mais de 24 h** fora; ao voltar, o job retoma, a marca expirou, o e-mail sai de novo. Só muda
em +90 s.

Outro residual do #157, que a trava nova **reduz** (não zera): execução A marca e está enviando quando
perde a trava; B pula (`ja_enviada`) e conclui; o envio de A falha, A libera a marca e relança, e o
`moveToFailed` de A dá `Missing lock` — o e-mail se perde. Exige perder a trava, que passa a exigir
pausa > ~90 s.

## Pagamentos: reprocessar a varredura continua idempotente

Reprocessar uma rodada inclui o caso ruim: **duas execuções simultâneas** (A perdeu a trava e segue; B
começou). A trava maior torna isso mais raro; as garantias que já existem cobrem o caso:

- **Reembolso** (`ReembolsarSessaoService.ts:72-120`): relê a sessão com `status: "reembolso_pendente"`;
  com `reembolsoId`, só **lê** o reembolso; sem ele, primeiro **lista** os existentes
  (`reembolsoExistente`) e só cria com a chave `aurea-reembolso:<sessão>:<tentativas>` — A e B leem o
  mesmo contador ⇒ **mesma chave** ⇒ o Stripe devolve o mesmo reembolso ou recusa o concorrente (409
  de chave em uso, sem `idempotent-replayed` — o `comChaveDeIdempotencia` **não** retenta com chave nova,
  `shared/infra/stripe/idempotencia.ts:33-37`). O tipo exato do erro não foi comprovado (CR7), e os dois
  ramos são seguros: como `idempotency_error` ⇒ `falhaGenerica` (adiada) e a próxima rodada **adota** o
  reembolso pela listagem; como `invalid_request_error` ⇒ `ReembolsarSessaoService.ts:153-166` lista de
  novo e adota já, com `externo = true`.
- **Transições** (`EscritorPagamentoReserva.ts:545,562,578`): `updateMany` condicional em
  `status: "reembolso_pendente"` — só uma execução conclui/falha; a outra vê `count 0`, e a devolução da
  tarifa só é pedida com `n === 1`.
- **Tarifa da plataforma** (`DevolverTarifaPlataformaService.ts:65`): chave fixa `aurea-taxa:<sessão>`.
- **Finalização** (`FinalizarPagamentoService.ts:74`): sob `comTravaDoPagamento` (trava por pagamento).

**Nenhum caminho devolve dinheiro duas vezes.** Residual pré-existente, que a trava maior torna mais
raro: se A e B passam pela listagem antes de qualquer um criar, **e** a sessão está na última tentativa
(`reembolsoTentativas + 1 ≥ MAX_TENTATIVAS_REEMBOLSO`), a recusa concorrente de B leva ao
`falharReembolso("sem_resposta")` (`ReembolsarSessaoService.ts:259-261`), que pode vencer o
`concluirReembolso` de A: o estado fica **pessimista** (`reembolso_falhou`, aviso ao lojista) com o
reembolso feito no Stripe. O lojista vê o reembolso no dashboard e o Stripe recusa um segundo sobre a
mesma cobrança. Não muda nesta spec.

Residual do ramo `invalid_request_error` (CR7): a sessão adotada fica `reembolsoExterno = true`, e o
`reembolsoFalhouDepois` (`EscritorPagamentoReserva.ts:592`, filtro `reembolsoExterno: false`) passa a
ignorar uma falha **posterior** desse reembolso (raríssima: falha de reembolso já `succeeded`). Nenhum
dinheiro em dobro; pré-existente; mais raro com a trava maior.

Nada disso depende de `lockDuration`. **Fora de escopo, registrado:** a `TRAVA_PAGAMENTO_MS` (60 s,
`SET NX PX` no Redis) sofre do mesmo salto de relógio — vira ~29 s efetivos, abaixo do orçamento de
timeouts que ela promete cobrir. Item novo no roadmap (#162).

## As 3 invariantes — não mudam

1. **Isolamento por tenant:** nenhuma query nova. O `Job.fromId` lê o job da própria fila; o `tenantId`
   lido só vai para o log. O processador continua relendo tudo por `tenantId` (`FilaNotificacoes.ts`).
2. **Entitlement:** nenhum recurso novo de módulo; o worker não passa por HTTP (como hoje).
3. **Superfície pública:** nenhuma rota nasce ou muda.

## Critérios de aceite

- [ ] CA1 Os três `new Worker(...)` recebem `lockDuration` 120 000, `lockRenewTime` 30 000,
  `stalledInterval` 30 000 e `maxStalledCount` 2, vindos de `TRAVA_DOS_WORKERS` — sem número literal nos
  três arquivos; a concorrência de cada um (5, 1, 1) é preservada.
- [ ] CA2 Teste de coerência: `lockRenewTime < lockDuration`; tolerância `≥ 90 s`; `stalledInterval <
  lockDuration`; `maxStalledCount ≥ 1`; janela do #157 com folga de 100×.
- [ ] CA3 `lockRenewalFailed`, `stalled` e `Missing lock`/`Lock mismatch`/`Missing key` saem como `warn` com o contexto do job
  (notificações: tenant, tipo, reserva); `could not renew lock` não sai duplicado; os demais erros seguem
  a sentinela; falha do `Job.fromId` não derruba nada e loga só o id.
- [ ] CA4 Gate estrutural: todo `new Worker(` em `apps/api/src` e `apps/api/scripts` está na lista nomeada de três arquivos e
  usa `opcoesDoWorker(` e `vigiarWorker(`.
- [ ] CA5 Nenhum teste sobe Redis; `@aurea/api` test, typecheck e lint verdes.

## Fora de escopo (vira roadmap)

- **#161** Encerramento gracioso dos workers (`worker.close()` no `SIGTERM`/`SIGINT`): hoje cada restart
  do `ts-node-dev` ou deploy com job ativo **é** um stall.
- **#162** Travas `SET NX PX` de negócio (trava do pagamento, 60 s) sob salto de relógio do Redis.
