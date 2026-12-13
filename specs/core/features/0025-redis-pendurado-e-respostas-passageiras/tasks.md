# Tarefas — [0025] Redis pendurado e respostas passageiras

> Branch `feat/0025-redis-pendurado-e-respostas-passageiras`, a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
Nada.

## api

- [x] **T1 — Detector (D4).** Criar `ehComandoSemResposta` e `ehRespostaPassageira` e ampliar o `ehRedisIndisponivel`.
  Aceite em `conexaoRedis.spec.ts`:
  - o erro gerado pela classe `Command` **real** do ioredis (`new Command("get", ["k"])`, `setTimeout(1)`, aguardar a
    rejeição) é reconhecido;
  - `ReplyError` real com `LOADING …`, `READONLY …` (inclusive com o sufixo `script: …`) e `MASTERDOWN …` ⇒ `true`;
  - `NOSCRIPT …`, `WRONGTYPE …`, `ERR …`, `BUSY …`, `Error("Command timed out!")`, um `Error` com
    `"Command timed out"` **e** `code` definido, `TypeError` ⇒ `false`;
  - o `ehErroDeConexao` dá `false` para todos os casos novos (critério intacto);
  - `Socket timeout. Expecting data, but didn't receive any in 3000ms.` sem `code` ⇒ `true`; `OOM …`/`NOREPLICAS …` ⇒ `false`;
  - antes, os mocks do "ioredis" em `conexaoRedis.spec.ts` e `contadores.spec.ts` passam a `importOriginal` (a
    suíte inteira segue verde).
  — invariante: superfície.
- [x] **T2 — Sentinela (D5).** Estouro de prazo **ou socket timeout** no evento `error` ⇒ um `console.warn`, sem `console.error`; o
  segundo ⇒ silêncio; `ready` ⇒ "de volta"; com `encerrando` ⇒ silêncio. `ReplyError` no `error` segue `console.error`.
- [x] **T3 — `RedisHoldStore` (D1, D8).** `commandTimeout: PRAZO_COMANDO_HOLD_MS` (1 000) na conexão; `SCRIPT_LIBERAR`
  compartilhado; compensação no `tentarSegurar`. Aceite em `redisIndisponivel.spec.ts`:
  - cada um dos 8 métodos com o erro de prazo real, com `LOADING` e com `READONLY` ⇒ `RedisIndisponivel` (`cause` preservada);
  - `NOSCRIPT`/`WRONGTYPE` e `TypeError` sobem intactos;
  - `tentarSegurar` com `RedisIndisponivel` ⇒ um `eval` do `SCRIPT_LIBERAR` com **a mesma chave e o mesmo segredo**,
    disparado **antes** de o método rejeitar e não esperado. Se o `eval` rejeitar, não há `unhandledRejection`;
  - `tentarSegurar` com `ReplyError` não passageiro ⇒ **sem** compensação;
  - a conexão é criada com `commandTimeout: 1000`, `socketTimeout: 3000`, `maxRetriesPerRequest: 1` e `lazyConnect`.
    O construtor do mock do ioredis passa a **capturar as opções**, como no `conexaoRedis.spec` (critique 13);
  - `eval` da compensação que devolve `undefined` (mock resetado) não troca o `RedisIndisponivel`.
- [x] **T3b — Desfazer de uma vez (D12).** Specs do `CriarHoldService`, do `IniciarPagamentoService` e do
  `comTrava`. Aceite:
  - carrinho de 3 itens, as travas tomadas, o teto estoura ⇒ os 3 `liberar` são **chamados** mesmo com o 1º
    rejeitando, e o log sai uma vez;
  - `prolongar` da chave 2 estoura ⇒ o `restaurar` chama `prolongar`/`liberar` para **todas** as chaves;
  - `soltar` com 3 chaves rejeitando ⇒ as 3 chamadas saem antes da 1ª rejeição (sem `await` em série).
  (guard G1–G3)
- [x] **T3c — Desligamento (D13).** `quit` que rejeita ⇒ `disconnect` chamado e a etapa reporta a falha.
  — invariante: superfície.
- [x] **T4 — Ganchos pós-commit (D6).** `comPrazo` + aviso com reserva e tenant em `CancelarReservaPainelService`,
  `CancelarReservaPorTokenService` e `ReagendarItemService`. Aceite nos specs de cada serviço: fila que nunca
  resolve ⇒ o serviço resolve em ≤ prazo (timers falsos), com a mutação feita e o aviso logado; fila que rejeita ⇒
  o `console.error` de hoje. No cancelar pelo token, o aviso **não contém o token**, só reserva e tenant (G4).
- [x] **T5 — Gate pós-commit.** `notificacoesPosCommit.gate.spec.ts`, como no plano §4: sem comentários, regex
  em várias linhas e os 5 arquivos afirmados. O Reconciliar fica na exceção nomeada. Prova de que pega: uma fonte
  sintética sem `comPrazo` reprova.
- [x] **T6 — Gate do `commandTimeout` (D2).** `commandTimeout.gate.spec.ts`, como no plano §4 (`semComentarios`,
  `src` + `scripts`, `commandTimeout|socketTimeout` seguido de `:` só em `RedisHoldStore.ts`). Mais a asserção em
  tempo de execução no `workers.spec.ts`. Uma fonte sintética com a opção num worker reprova; um comentário que só
  cita a palavra passa.
- [x] **T7 — HTTP com o Redis mudo** (`redisPendurado.http.spec.ts`). Montagem:
  - um `net.createServer` numa porta efêmera, com dois modos: **(i)** mudo desde o accept; **(ii)** responde o
    handshake (`CLIENT SETINFO` ⇒ `+OK`, `INFO` ⇒ bulk com `loading:0`, `SELECT` ⇒ `+OK`) e só depois emudece.
    O modo (ii) exercita a `commandQueue` e o F3;
  - o `env.REDIS_URL` é setado depois do `listen` e antes da 1ª resolução do `HoldStore`;
  - `RedisHoldStore` **real** e `FilaNotificacoesMemoria` registrados (para não conectar no `aurea-redis`);
  - Prisma mockado, como nos outros `*.http.spec`.
  Aceite, nos dois modos:
  - `POST` hold ⇒ `503 SERVICO_INDISPONIVEL` em < 6 s, nenhum `create`/`$transaction` de reserva;
  - `POST` iniciar pagamento ⇒ `503 PAGAMENTO_INDISPONIVEL`, nenhuma sessão criada;
  - `afterAll` desconecta pelo `registroDoProcesso.conexoes()` e dá `socket.destroy()` nos sockets aceitos, sem
    handle aberto.
  — invariante: superfície.
- [x] **T8 — Medição real.** Script no scratchpad contra um Redis **descartável** (container próprio, porta 6390;
  não o `aurea-redis`, para não pausar os workers do dev). Passos:
  - `CLIENT PAUSE 4000 ALL` ⇒ `RedisHoldStore.tentarSegurar` rejeita com `RedisIndisponivel` em ~1 s;
  - depois da pausa a chave **não existe** (D8);
  - `incrementarNaJanela` estourado ⇒ o contador fica inflado e **não** é devolvido;
  - `REPLICAOF 127.0.0.1 9` ⇒ `RedisIndisponivel`;
  - `DEBUG SLEEP 8` (container com `--enable-debug-command yes`) ⇒ `socketTimeout` recicla a conexão e ela volta sozinha;
  - arranque a frio: tempo do primeiro comando de uma conexão nova (risco 4).
  O `CLIENT PAUSE` serve só como sinal, não como prova: o relógio da VM do Docker o encerra cedo (spike 4).
  Resultado registrado em `notas-implementacao.md`.
- [x] **T9 — Roadmap.** #174 e #180 ▶ (✅ só depois do merge); seção **AU** (conferir as branches abertas antes de
  numerar): #183 caixa de saída durável das notificações (D7); #184 `reconnectOnError` no failover (D10); #185
  reenvio após reconexão e D8 com várias instâncias (riscos 1 e 6). O G6 já é o #177 (sem item novo).

## painel
Nada.

## agendar
Nada.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (inclusive os gates travas, ocupação, publicRoutes, pagamentoWriters, workers, desligamento)
- [x] Medição real (T8) registrada
- [x] Fluxo manual (Augusto): congelar o Redis do dev (`docker pause aurea-redis`, depois `docker unpause`),
  pedir um horário no `agendar` ⇒ aviso de indisponível em ~1 s; ao fim da pausa, o mesmo horário segue livre
