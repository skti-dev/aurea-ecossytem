# [0024] Encerramento gracioso dos workers do BullMQ

- Status: concluída (aprovada em 2026-10-05 — rodada 2; testada pelo Augusto e mergeada em `staging` em 2026-10-05)
- Tipo: melhoria (robustez de infraestrutura + tooling de dev)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#161** do roadmap (seção AN). Branch `feat/0024-encerramento-gracioso-dos-workers`, saindo de
> `staging`. Sem rota nova, sem mudança de contrato, sem migration.
>
> **Rodada 2** (2026-10-05): incorpora o `spec-critique` (CR-A1–A13, CR-B1–B11) e o `invariantes-guard`
> (G1–G4). Mudanças principais: só **sinal** conta como segundo pedido (D4); o runner não manda IPC no Ctrl+C
> (D7); o IPC só é ouvido com `AUREA_RUNNER_DEV=1` (D8); o HTTP fecha conexões keep-alive em uso (D2).

## Eixo: por que core

O que nasce é infra de plataforma: um registro do que precisa ser fechado e uma rotina de desligamento em
`apps/api/src/shared/infra/`, mais o runner de dev em `apps/api/scripts/`. Os workers e filas do agendamento
(notificações, pagamentos) só passam a se registrar, pelo mesmo ponto obrigatório que já usam (`vigiarWorker`).
Nenhuma regra de negócio muda.

## Problema / motivação

A `core/0023` subiu a trava dos workers para 120 s. O custo registrado: um job cujo processo morreu leva até
`PIOR_RETOMADA_MS` = 150 s para voltar, e o stall gasta um `maxStalledCount` (2). O `server.ts` não trata
nenhum sinal: todo deploy ou restart com job ativo vira stall.

### O achado que mudou o escopo: no dev (Windows), nenhum sinal chega

O `dev:server` roda `ts-node-dev --respawn --transpile-only --exit-child`. Conferido no ts-node-dev 2.0.0:

- o restart chama `child.disconnect()` e, **na mesma volta**, `child.kill("SIGTERM")`
  (`node_modules/ts-node-dev/lib/index.js:188-211`). Não há espera nem prazo;
- **no Windows, `kill("SIGTERM")` é `TerminateProcess`**: o filho morre sem rodar ouvinte nenhum. Provado no
  scratchpad (Node 26.10): filho com `process.on("SIGTERM")` e `process.on("disconnect")` gravando arquivo; pai
  com `disconnect()` + `kill("SIGTERM")` ⇒ `exit null SIGTERM` e **nenhum** arquivo gravado. O mesmo vale para
  `kill("SIGINT")` (CR-B10);
- o `--exit-child` registra, num `-r` carregado **antes** do `server.ts`, `SIGTERM ⇒ process.exit()`
  (`lib/child-require-hook.js:134-139`). Em POSIX ele passaria na frente de qualquer ouvinte nosso.

Só tratar sinais resolveria o deploy (que ainda não existe — `context-map.md` §7) e **não** o restart do dev, que
é onde o stall aparece hoje. Decisão do Augusto (2026-10-05): a spec inclui **um runner de dev próprio** que pede o
desligamento ao filho por IPC e espera, antes de matar.

### O segundo achado: o `server.ts` não tem as referências

- `iniciarWorkerNotificacoes` devolve o `Worker`, mas o `server.ts` descarta;
- `iniciarWorkerPagamentos` é chamado com `void`;
- `iniciarWorkerReconciliacao` devolve `Worker | null` num `.then`, e **`null` não quer dizer "sem worker"**:
  sem Redis no arranque, os dois repetíveis devolvem `null` **com o `Worker` já criado**, reconectando em
  segundo plano — quando o Redis volta, ele processa jobs (`pagamentos/worker.ts:65-72`,
  `reconciliacao/worker.ts:118-127`). Coletar o retorno no `server.ts` perderia exatamente esse worker.

## Decisões

| # | Pergunta | Decisão |
|---|----------|---------|
| D1 | Quem guarda as referências | **Registro central** em `shared/infra/desligamento/registro.ts`, alimentado nos pontos que já são obrigatórios: `vigiarWorker` (workers), `vigiarFila` (novo, substitui o `vigiarErrosRedis` nas `Queue`) e `criarConexaoRedis` (toda conexão). Nada de `process.on` nos módulos |
| D2 | Ordem | 1) **HTTP ∥ workers** (em paralelo) → 2) **filas** → 3) **conexões Redis** → 4) **Prisma** → sair. O HTTP fecha também as conexões keep-alive em uso |
| D3 | Prazo | `DESLIGAMENTO_PRAZO_MS`, padrão **8 000**, entre 1 000 e 60 000. Estourado: loga as etapas pendentes e sai com código 1, sem `close(true)` |
| D4 | Segundo pedido | Só um segundo **sinal** (`SIGTERM`/`SIGINT`/`SIGHUP`) força a saída na hora (código 1). IPC e `disconnect` durante o desligamento são ignorados |
| D5 | Sem Redis | Worker cuja conexão não está `ready` fecha com `close(true)`; conexão `ready` ⇒ `quit()`, senão `disconnect()`. Nada espera o Redis |
| D6 | Logs | Prefixo `[desligamento]`: uma linha no início, uma por etapa, uma no fim. A partir do pedido, quedas de conexão ficam mudas, inclusive nos `registro.then` dos repetíveis |
| D7 | Dev | `scripts/dev-servidor.mjs` substitui o `ts-node-dev`: vigia, pede o desligamento por IPC no **restart**, espera `prazo + 2 s`, só então mata |
| D8 | Gatilhos | `SIGTERM`, `SIGINT`, `SIGHUP`; e, **só com `AUREA_RUNNER_DEV=1`** (que o runner põe no ambiente do filho), mensagem IPC `{ tipo: "aurea:desligar" }` e `disconnect`. Instalados num arquivo só |

### D1. Registro central, e por que nos pontos obrigatórios

O `vigiarWorker` já é exigido de todo `new Worker(` pelo `workers.gate.spec.ts` (0023). Registrar ali faz o
gate existente garantir o registro de graça, e pega o worker no **momento em que nasce**, inclusive o que o
iniciador devolve como `null`. Para as filas nasce `vigiarFila(fila, rótulo)` (sentinela + registro) com o mesmo
tipo de gate. Conexões: o `criarConexaoRedis` é a fábrica única (o próprio arquivo diz isso), então ela registra
toda conexão, inclusive a do hold (`RedisHoldStore`), que de outro modo ficaria de fora.

O registro é um objeto de módulo (como o mapa de sentinelas do `conexaoRedis.ts`), com uma fábrica
`criarRegistro()` para os testes. A rotina de desligamento o recebe por parâmetro, sem ler o singleton.

### D2. Ordem, e por que HTTP e workers em paralelo

| Etapa | Por que nessa posição |
|-------|-----------------------|
| 1a. HTTP | Para de aceitar e espera as requisições em voo. Elas usam Prisma, o hold e a fila de notificações ⇒ tudo isso fecha **depois** |
| 1b. Workers: `close()` (espera o job ativo) | Independente do HTTP: fechar em série somaria as duas esperas. O job em andamento também usa Prisma, o hold e **enfileira** notificação (pagamentos ⇒ `FilaNotificacoes`) ⇒ filas depois |
| 2. Filas: `close()` | Ninguém mais enfileira |
| 3. Conexões Redis | As filas e workers sobre elas já fecharam. Com conexão passada como instância, o BullMQ não fecha a principal (`create-backend.js:37`, `shared`); a duplicata bloqueante ele fecha sozinho |
| 4. Prisma: `$disconnect()` | Último usuário do banco já saiu |

**O HTTP precisa de mais que `server.close()` (CR-A3).** Medido no Node 26: depois de `close()` +
`closeIdleConnections()`, um socket keep-alive que estava **em uso** respondeu `Connection: keep-alive` e
atendeu um pedido novo; o `close` só concluiu no `keepAliveTimeout` (5 s). Pelo túnel, o cloudflared reusa
conexões: com tráfego contínuo a etapa poderia não acabar. Por isso, a partir do pedido:

- um middleware no topo do `createApp` responde com `Connection: close` (o socket fecha ao fim da resposta);
- `closeIdleConnections()` logo após o `close()`;
- **sub-prazo do HTTP = metade do prazo** (4 s): passou disso, `closeAllConnections()` corta o que restou e a
  etapa conclui com uma linha de aviso. Requisição cortada aí é a mesma coisa que um crash: o cliente refaz.

Um erro numa etapa é logado em uma linha (só `erro.message`, nunca o objeto — G3) e a próxima segue. O código de
saída é 0 só se tudo fechou limpo.

### D3. O prazo, e como ele se relaciona com a trava de 120 s

**Durante a espera, a trava não corre risco.** No `Worker.close()` do BullMQ 6.1, a limpeza é em série:
primeiro espera os jobs em andamento, **depois** fecha o `lockManager` e o backend (`classes/worker.js:748-754`).
Enquanto o job roda, a trava continua sendo renovada a cada ≤ 30 s, como em operação normal. Prazo e trava não
interagem durante a espera.

**A trava só pesa quando o prazo estoura.** Sair com o job ainda rodando é o mesmo que um processo morto: o job
volta em até `saída + PIOR_RETOMADA_MS` (150 s) e gasta um `maxStalledCount`. É o comportamento de hoje, só que
limitado aos jobs que passam do prazo.

**Por que não `close(true)` no estouro.** Com `force`, o backend entra em `closing` sem esperar o job; quando o
job termina, o `handleCompleted` pula o `moveToCompleted` (`worker.js:598`: `if (!this.backend.closing)`). O job
fica ativo, sem renovação, e vira stall do mesmo jeito. Não ganha nada e esconde a decisão. Além disso, `close(true)`
depois de um `close()` devolve a mesma promessa (`worker.js:733-735`): não dá para escalar.

**Por que 8 s.** É a folga dentro do padrão de 10 s do `docker stop`. O deploy está "a definir"; quando existir,
a carência do orquestrador tem de ser ≥ prazo + 2 s, e isso fica no README. Um e-mail leva ~1–3 s.

**Uma rodada de pagamentos com pendências tende a passar de 8 s** (CR-A8). Cada chamada ao Stripe tem até 8 s
(`TIMEOUT_JOB_MS`, `constantes.ts:42`), em lotes de até 50 por tipo. Cortada, a rodada vira stall do repetível,
o que é inofensivo: a próxima rodada refaz tudo (0023). **Residual:** a trava `pagamento:<id>` da rodada cortada
fica presa até 60 s (`TRAVA_PAGAMENTO_MS`). Nesse intervalo, o webhook e a tela de retorno **daquele** pagamento
falham fechado e são refeitos (o Stripe retenta o webhook; o job seguinte fecha). É o mesmo efeito de um crash.

O teto de 60 s do prazo fica abaixo da tolerância da trava (90 s) por clareza, não por necessidade.

### D4. Segundo pedido: só sinal conta

O primeiro desenho tratava "qualquer segundo pedido" como saída imediata, e os três validadores derrubaram isso
(CR-A1, CR-B1, G2). Provado com Ctrl+C real (`GenerateConsoleCtrlEvent`): o filho divide o console com o runner e
recebe o `SIGINT` direto. Em seguida, o IPC do runner chegava como segundo pedido e saía com `exit 1`, sem
desligamento. Em POSIX, o grupo de foreground do tty dá o mesmo efeito.

Regra: durante o desligamento, `message`/`disconnect` do IPC não fazem nada. Um segundo **sinal** sai na hora:
é a pessoa apertando Ctrl+C de novo, ou o orquestrador insistindo. O runner, por sua vez, não manda IPC no Ctrl+C
(D7).

### D5. Sem Redis o desligamento não pode travar

Provado no scratchpad, contra `redis://127.0.0.1:1` com `maxRetriesPerRequest: null` (conexão `reconnecting`):

| Chamada | Resultado |
|---------|-----------|
| `worker.close()` | **trava** (> 3 s; espera o `end` do cliente bloqueante, que nunca vem) |
| `worker.close(true)` | ok na hora |
| `queue.close()` | ok na hora |
| `conexao.disconnect()` | ok na hora (cancela a reconexão) |
| `conexao.quit()` | enfileira no offline queue para sempre; em `wait`, ainda **conectaria** (`Redis.js:340-341,379`) |

Daí a regra: worker com conexão fora de `ready` ⇒ `close(true)`. Não há conclusão de job a perder: sem conexão,
ele não conseguiria registrá-la. A conexão é lida de `worker.opts.connection`, a instância ioredis que os três
passam (`queue-base.js:27`). Conexões fora de `ready` ⇒ `disconnect()`.

**Residual aceito (CR-A6):** quem trava o `close()` é a conexão **bloqueante** (a duplicata), não a principal.
Logo depois de uma queda, a principal pode voltar a `ready` antes dela. Aí o `close()` sem força pendura até o
prazo, e o prazo é a rede de segurança. Ler o estado da bloqueante exigiria API interna do BullMQ.

**Residual aceito (G4):** com `close(true)`, o processador de um job em andamento continua rodando enquanto as
etapas 2–4 fecham as conexões. Ele falha fechado: o hold e os contadores rejeitam, e o Prisma reconecta na próxima
query ou faz rollback da transação cortada. O `sair` final equivale a um crash, caso coberto pela 0023.

### D6. Logs: uma linha por etapa

```
[desligamento] SIGTERM recebido — encerrando (prazo de 8 s).
[desligamento] HTTP fechado.
[desligamento] workers fechados: notificacoes, pagamentos, reconciliacao.
[desligamento] filas fechadas (3).
[desligamento] conexões Redis fechadas (5).
[desligamento] banco desconectado.
[desligamento] concluído em 1,4 s.
```

Estouro: `[desligamento] ⚠️ prazo de 8 s estourado em "workers" — saindo assim mesmo; job em andamento volta à fila
pela trava (até 150 s).` Segundo sinal: `[desligamento] segundo sinal (SIGINT) — saindo agora.`

**Sem cascata:**

- no pedido, o `conexaoRedis.ts` entra em modo `encerrando`. Erros **de conexão** (`ehErroDeConexao`, que já
  reconhece `Connection is closed`) passam a ser engolidos por todas as sentinelas; os outros continuam saindo.
  Os erros que o `Worker.close()` emite por `emit("error")` caem no `vigiarWorker` ⇒ sentinela ⇒ mudos se forem
  de conexão;
- os `registro.then(…, erro => console.error(…))` pendentes dos repetíveis (sem Redis no arranque) rejeitam no
  `disconnect()` (`redis-connection.js:205-219`, CR-A4). Eles consultam `estaEncerrando()` e se calam.

**As últimas linhas não se perdem (CR-A12):** stdout em TTY no Windows é assíncrono. Por isso o `sair` grava
`process.exitCode` e só chama `process.exit` no callback de um `process.stdout.write("")`.

### D7. O runner de dev

`apps/api/scripts/dev-servidor.mjs` (Node puro, sem dependência nova de runtime) substitui
`ts-node-dev --respawn --transpile-only --exit-child`:

- **compilação:** sobe o filho com `node -r ts-node/register/transpile-only <abs>/src/server.ts`, canal IPC e
  `AUREA_RUNNER_DEV=1` no ambiente. É o mesmo compilador e o mesmo modo de hoje. Conferido no Node 26 (CR-B7): a
  metadata de decorators sai igual, e o tsconfig real resolve `isolatedModules`, `emitDecoratorMetadata` e
  CommonJS. O `tsx`/esbuild está fora porque não emite `emitDecoratorMetadata`, de que o tsyringe depende. O
  `ts-node` vira devDependency direta: hoje ele não resolve a partir de `apps/api` (pnpm estrito);
- **vigia** (caminhos absolutos a partir do próprio script, CR-B9):
  - `src/` recursivo, ignorando `*.spec.ts`/`*.test.ts`;
  - `tsconfig.json`;
  - só `packages/contracts/dist/index.cjs` (CR-B4). Era o único arquivo dali que o ts-node-dev vigiava, porque o
    filho só carrega esse. Vigiar o `dist` inteiro reiniciaria duas vezes a cada salvamento (o tsup grava o
    `.d.ts` segundos depois);
  - espera 300 ms de calmaria. Erro do vigia (pasta apagada) é logado e o vigia é recriado quando a pasta volta;
- **restart por mudança:** loga o arquivo que mudou, manda `{ tipo: "aurea:desligar" }`, espera o `exit` por
  `prazo + 2 000` e só então `kill()`. Mudanças durante a espera viram **um** restart. Antes de enviar, confere
  `filho.connected`; o `error` do `ChildProcess` tem ouvinte. Sem isso, `ERR_IPC_CHANNEL_CLOSED` derrubaria o
  runner e, com ele, o túnel (`-k`) (CR-B3);
- **prazo:** o runner lê `DESLIGAMENTO_PRAZO_MS` do `apps/api/.env` com `dotenv.parse` (o mesmo arquivo da api;
  `process.env` tem precedência, como no `dotenv/config`). Sem isso, um prazo maior no `.env` faria o runner
  matar antes da hora (CR-B5);
- **filho sai sozinho** (crash): `[dev] api saiu (código N) — esperando mudança para subir de novo.` (o mesmo
  `--respawn` de hoje);
- **Ctrl+C / `SIGHUP` no runner** (CR-B1/B2): o runner **não** manda IPC, porque o filho já recebeu o sinal do
  console. Ele só espera o `exit` do filho (até `prazo + 2 s`) e então sai. Segundo Ctrl+C: `kill()` e sai. O
  runner **nunca** sai antes do filho: no Windows, a morte do runner leva o filho junto (job object do libuv),
  no meio do desligamento.

**O que o Ctrl+C entrega, de verdade (CR-B2):**

| Como roda | Ctrl+C |
|-----------|--------|
| `pnpm --filter @aurea/api dev:server` (runner sozinho) | desligamento gracioso |
| `pnpm dev` (`concurrently -k` com o túnel) | **à força, como hoje**: o concurrently reage ao sinal com `tree-kill` (`taskkill /T /F`) |

O ganho no dia a dia é o **restart por mudança de arquivo**, que é onde o stall acontecia. O Ctrl+C no stack
completo continua abrupto. Mexer no `concurrently` está fora de escopo.

**"Matar só o filho" (memória `seabratech-dev-env-migrations`) continua valendo, com outra assinatura:** o filho
é o `node` cuja linha de comando tem `ts-node/register/transpile-only` e o caminho absoluto de `src/server.ts`
(distingue worktrees); o pai é o que tem `scripts/dev-servidor.mjs`. Matar o filho à força deixa o runner em
`parado`, sem derrubar o túnel. O `touch src/server.ts` do procedimento sobe de novo.

**Custos aceitos:**

- **restart ~2 s mais lento** (CR-B7). O ts-node-dev compilava no pai, com cache entre restarts. O ts-node puro
  recompila a frio no filho: ~2,2 s medidos para os 216 arquivos;
- com job ativo, o restart espera o fim do job, limitado a 8 s. Só acontece quando há trabalho em andamento;
- perde-se o `rs` + Enter do ts-node-dev. Ele só valia com o `dev:server` isolado, porque o concurrently não
  repassa o stdin.

### D8. Gatilhos num lugar só

`escutarPedidosDeDesligamento(processo, ambiente, pedir)` em `shared/infra/desligamento/` instala os ouvintes.
`processo` e `ambiente` são injetados (`EventEmitter` falso nos testes). O `server.ts` chama uma vez. Um gate
garante que `process.on(`/`process.once(` não aparece em nenhum outro arquivo de `src/` fora dos `*.spec.ts`.
Hoje só existe um, em `senha.http.spec.ts:269`.

**Por que a flag e não `typeof process.send` (G1).** O `process.send` existe sempre que o lançador cria canal IPC:
PM2 (fork e cluster), o `cluster` do Node, alguns PaaS. Sob o PM2, um `disconnect` (daemon reiniciado ou
atualizado) desligaria todas as instâncias. Com a flag, o IPC só é ouvido quando o nosso runner subiu o processo.

**`disconnect` só serve em POSIX** (CR-B2). No Windows, o filho morre junto com o runner. Em POSIX, um runner que
morra sem pedir deixaria o filho órfão segurando a porta 3333, e o `disconnect` evita isso.

## Pagamentos e notificações: interromper continua seguro

- **Caminho normal:** o desligamento **espera** o job terminar. Nenhuma transição fica pela metade. É
  estritamente melhor que hoje, em que o processo morre no meio.
- **Prazo estourado / segundo sinal / kill do runner:** igual a um crash, que é o cenário que a `core/0023`
  já conferiu linha a linha (seção "Pagamentos: reprocessar a varredura continua idempotente"). Conferido de novo
  nesta rodada (CR-A, sem divergência):
  - transições por `updateMany` condicional no status de origem (`EscritorPagamentoReserva.ts`);
  - reembolso com listagem-antes-de-criar e chave `aurea-reembolso:<sessão>:<tentativas>`
    (`ReembolsarSessaoService.ts:109`);
  - tarifa com chave fixa `aurea-taxa:<sessão>`;
  - finalização sob `comTravaDoPagamento`.

  **Nenhum caminho devolve dinheiro duas vezes.** O residual da trava de 60 s está no D3.
- **Notificações:** o residual R5 da `agendamento/0032` **diminui**. O R5 é a queda entre marcar
  `notif:enviado:*` e enviar, que perde aquele e-mail. O caminho normal agora deixa o envio terminar; o residual
  continua só no estouro do prazo. No job retomado, o processador reconfere tenant, entitlement e tetos
  (`ProcessarNotificacaoService.ts:101-166`, guard).
- **Trabalho disparado sem `await` (CR-A9):** o e-mail de redefinição de senha sai **depois** do 202, com
  `void this.email.execute(...)` (`SolicitarRedefinicaoSenhaService.ts`). Esse `void` é proposital, contra
  enumeração. O HTTP fecha sem esperá-lo, e o envio corre contra o fechamento do hold e o `exit`, podendo se
  perder. A pessoa pede de novo. É residual aceito e não muda nesta spec.

## As 3 invariantes — não mudam

1. **Isolamento por tenant:** nenhuma query nova. O desligamento não lê dado de negócio. Os logs listam só
   rótulos de fila e contagens; a linha de erro de etapa usa só `erro.message`. Um job retomado reconfere tudo
   por `tenantId`.
2. **Entitlement:** nenhum recurso de módulo novo. Workers e filas não passam por HTTP (como hoje). A notificação
   reconfere entitlement ao processar, não ao enfileirar.
3. **Superfície pública:** nenhuma rota nasce ou muda. Nenhum caminho de rede dispara o desligamento. O IPC só
   existe com `AUREA_RUNNER_DEV=1` e só entre o runner e o filho. Ele aceita uma única mensagem, que só pode
   desligar, e quem a manda (o pai) já podia matar o filho. Durante o desligamento nada fica fail-open:
   - as etapas são em série, e conexões só fecham depois que o HTTP termina;
   - o hold é fail-closed;
   - os rate-limits vivem em memória (`MemoryStore`).

## Critérios de aceite

- [ ] CA1 `SIGTERM`, `SIGINT` e `SIGHUP` disparam o desligamento. Com `AUREA_RUNNER_DEV=1`, também a mensagem IPC
  `{ tipo: "aurea:desligar" }` e o `disconnect`; mensagem de outro formato é ignorada. Sem a flag, com
  `process.send` presente, nenhum ouvinte de IPC.
- [ ] CA2 Ordem: HTTP e workers começam juntos; filas só depois dos dois; conexões depois das filas; Prisma por
  último (teste com fakes que registra a sequência).
- [ ] CA3 Worker com conexão `ready` ⇒ `close()`; fora de `ready` (ou sem `status`, tratado como pronta) conforme
  D5. Conexão `ready` ⇒ `quit()`, senão `disconnect()`.
- [ ] CA4 Prazo estourado (relógio falso) ⇒ uma linha com as etapas pendentes e `sair(1)`, sem esperar a etapa
  pendurada.
- [ ] CA5 Segundo **sinal** ⇒ `sair(1)` imediato. `SIGINT` seguido de IPC (o Ctrl+C real) ⇒ **um** desligamento,
  sem saída antecipada.
- [ ] CA6 Erro numa etapa ⇒ uma linha só com a mensagem, as etapas seguintes rodam, `sair(1)`. Tudo limpo ⇒ `sair(0)`.
- [ ] CA7 A partir do pedido, erros de conexão do Redis não saem no log (sentinelas e `registro.then` dos
  repetíveis); erros de outro tipo saem.
- [ ] CA8 HTTP: a partir do pedido, respostas com `Connection: close`; sub-prazo de metade do prazo ⇒
  `closeAllConnections()` e uma linha de aviso.
- [ ] CA9 Os três `iniciarWorker*` registram o worker **também** quando devolvem `null` por falta de Redis no
  arranque. As três `Queue` de `src/` usam `vigiarFila`. Toda conexão de `criarConexaoRedis` se registra.
- [ ] CA10 Gates: `new Queue(` só nos três arquivos listados, todos com `vigiarFila(`; `process.on(`/`process.once(`
  em `src/` (fora de `*.spec.ts`) só no arquivo dos gatilhos.
- [ ] CA11 Runner (fakes de filho, vigia e relógio):
  - restart pede por IPC e espera; mata só depois do prazo;
  - rajada de mudanças ⇒ um restart;
  - filho que sai sozinho ⇒ espera mudança;
  - Ctrl+C não manda IPC, espera o `exit` e só então sai; segundo Ctrl+C mata;
  - canal fechado (evento `error` assíncrono) não derruba o runner;
  - o prazo vem do `.env`.
- [ ] CA12 Nenhum teste sobe Redis nem processo real. `@aurea/api` test, typecheck e lint verdes (inclusive o
  `.mjs` do runner).
- [ ] CA13 Verificação no dev (Augusto):
  - restart por `touch` com a api ociosa ⇒ as sete linhas e a api de volta, com o túnel de pé;
  - notificação em andamento durante um restart ⇒ e-mail único, sem `stalled`/`Missing lock` no log;
  - Redis parado ⇒ desligamento < 1 s.

## Fora de escopo

- Devolução ativa do job no estouro do prazo (`job.moveToWait` com o token): exigiria ler o estado interno do
  `Worker`. Estouro continua virando stall.
- Ctrl+C gracioso no `pnpm dev` (exigiria trocar o `-k` do `concurrently`).
- Pipeline de deploy e carência do orquestrador: anotados no README como requisito para quando o deploy existir.
- Retomada de jobs órfãos no boot: descartada na escolha do escopo (presume um processo por Redis).
- Cache de compilação no runner (recupera os ~2 s): só se o restart mais lento incomodar.
