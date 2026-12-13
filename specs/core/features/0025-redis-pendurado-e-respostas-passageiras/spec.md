# [0025] Redis pendurado e respostas passageiras

- Status: concluída (aprovada em 2026-10-06 — rodada 2; mergeada em `staging` em 2026-10-06; testada no browser em 2026-10-07)
- Tipo: correção (robustez de infraestrutura)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Itens **#174** e **#180** do roadmap (seção AS). Branch `feat/0025-redis-pendurado-e-respostas-passageiras`,
> saindo de `staging`. Sem rota nova, sem mudança de contrato, sem migration.
>
> **Rodada 2** (2026-10-06): incorpora o `spec-critique` (16 achados, sem bloqueante) e o `invariantes-guard`
> (G1–G6, GO com ajustes). Entram o `socketTimeout` para a rede zumbi (D11), o desfazer enfileirado de uma vez (D12),
> o `disconnect` no desligamento (D13), a tabela de pior caso por rota e os gates por regex sem comentários.

## Eixo: por que core

O que muda é a fronteira da api com o Redis: a fábrica de conexões e o detector de indisponibilidade
(`shared/infra/redis/conexaoRedis.ts`) e o `RedisHoldStore` (`shared/infra/contadores/`). Do módulo de agendamento
só mudam três chamadas pós-commit à fila de notificações, que passam a usar o `comPrazo`, como o `aoConfirmar`
já usa desde a 0036. Nenhuma regra de negócio muda.

## Problema / motivação

A `agendamento/0036` cobriu o Redis **fora**. Um comando com a conexão recusada ou caída recebe
`MaxRetriesPerRequestError` em ~1 s, o `rodar` do `RedisHoldStore` o troca por `RedisIndisponivel` e o
`errorHandler` responde `503`. Dois casos de Redis **doente** ficaram de fora.

1. **#174 — pendurado.** Um Redis que aceita o TCP e não responde (`CLIENT PAUSE`, `DEBUG SLEEP`, processo
   travado, rede zumbi) não fecha a conexão. O `criarConexaoRedis` não define `commandTimeout`
   (`conexaoRedis.ts:146-166`), então o comando espera sem prazo e a requisição pública também (hold, confirmar,
   pagamento, travas, contadores). O mesmo acontece na fila de notificações: o `aoCancelar` do painel
   (`CancelarReservaPainelService.ts:269`), o `aoCancelarPeloCliente` do token
   (`CancelarReservaPorTokenService.ts:82`) e o `aoReagendar` (`ReagendarItemService.ts:86`) fazem `await` direto,
   numa conexão com `maxRetriesPerRequest: null`. Só o `aoConfirmar` tem prazo (0036).
2. **#180 — `ReplyError` passageiro.** Redis carregando o dataset (`LOADING`) ou réplica somente-leitura depois de um
   failover (`READONLY`) é indisponibilidade passageira. Mas não é erro de conexão, então a 0036 o deixa sair como
   `500`.

### Fatos provados (spike de 2026-10-06, ioredis 5.11.1 / BullMQ 6.1.0 / Redis 7.4.9 descartável na porta 6390)

| # | Fato | Evidência |
|---|------|-----------|
| F1 | O estouro do `commandTimeout` rejeita com `Error("Command timed out")`: classe `Error` pura, **sem `code`**, em ~1 002 ms com 1 000 ms configurados. | `node_modules/ioredis/built/Command.js:191-199`; spike 1 |
| F2 | O prazo vale para **todo** comando, inclusive os bloqueantes (`BZPOPMIN`), e já corre enquanto o comando espera na offline queue. | `Redis.js:352-354`, antes do teste de `writable` |
| F3 | O comando estourado **continua na fila** e é aplicado quando o Redis responde. Um `SET … PX 600000 NX` estourado durante um `CLIENT PAUSE 3000 ALL` deixou a chave gravada com o prazo cheio, ou seja, um hold **fantasma**. | spike 1b (`fantasma h2 = meu`) |
| F4 | Um compare-and-delete (o script do `liberar`) enfileirado **logo depois**, na mesma conexão, chega ao Redis depois do `SET` e apaga o fantasma. | spike 1 (`depois da pausa, h = null`) |
| F5 | Numa conexão nova com o Redis pendurado, o INFO da checagem de prontidão também estoura. O ioredis emite `error` com `Command timed out`, rejeita a fila com o mesmo erro e reconecta. A conexão crua **se recupera sozinha** quando o Redis volta. | `redis/event_handler.js:82-90`, `Redis.js:560-564`; spike 3 |
| F6 | O mesmo cenário **quebra de vez** um `Queue` do BullMQ: o `init` da `RedisConnection` rejeita e todo `add` posterior falha com `Connection is closed.`, mesmo depois de o Redis voltar. | `bullmq/dist/cjs/classes/redis-connection.js:253-290`; spike 2 |
| F7 | `READONLY` chega como `ReplyError` (instância de `ioredis.ReplyError`), com a mensagem começando por `READONLY ` tanto no comando quanto no `EVAL` (`READONLY You can't write against a read only replica. script: …`). `NOSCRIPT`, `ERR …` e `WRONGTYPE` têm prefixos próprios. | spike 1 (`REPLICAOF 127.0.0.1 9`) |
| F8 | O `commandTimeout` **não recicla o socket**: só rejeita o comando. Numa rede zumbi (o par morreu sem RST), a conexão `ready` ficaria de pé até o SO desistir (`keepAlive: 0` = padrão do SO; ~15 min no Linux), e todo hold daria 503 enquanto isso. O `socketTimeout` resolve: sem dado nenhum em X ms com comando pendente, ele destrói o stream e o ioredis reconecta. O erro emitido é `"Socket timeout. Expecting data, but didn't receive any in 3000ms."`, sem `code`. Depois do `DEBUG SLEEP 8` a conexão volta sozinha, sem fantasma. | `Redis.js:430-431,486-498`; spike 4 (`DEBUG SLEEP 8`; `CLIENT PAUSE` não serve como prova, porque o relógio da VM do Docker o encerra cedo) |

## Decisões

| # | Pergunta | Decisão |
|---|----------|---------|
| D1 | `commandTimeout` em qual conexão | **Só na do hold** (`RedisHoldStore`), com **1 000 ms** (`PRAZO_COMANDO_HOLD_MS`, constante, sem env). Um comando normal leva ~1-2 ms. 1 s cobre picos de fork/GC com folga e é a mesma ordem do "fora" medido na 0036 (~1 s). Valor fixo em código: um ajuste por ambiente não se paga na v1. |
| D2 | Fila de notificações e workers | **Sem `commandTimeout`, provado.** Workers: o prazo derrubaria o `BZPOPMIN` (F2), e a renovação de trava da core/0023 viraria falha espúria. Producer da fila (`BullMqFilaNotificacoes`): F6. Um INFO estourado no arranque mata a `Queue` até o restart, ou seja, troca "espera" por "nunca mais notifica". O prazo da fila fica no **chamador**, com o `comPrazo` (D6). |
| D3 | `connectTimeout` | **Não muda.** O padrão do ioredis (10 s) só vale para o handshake TCP. O `commandTimeout` de D1 já limita a requisição, porque o comando na offline queue estoura em 1 s (F2, spike 3). Fila e workers continuam esperando o Redis voltar, como hoje. |
| D4 | Detector do 503 | O `ehRedisIndisponivel` passa a reconhecer, além do de hoje (`MaxRetriesPerRequestError` ou `ehErroDeConexao`): **(a)** o estouro de prazo: `Error` que não é `ReplyError`, sem `code`, com mensagem **exatamente** `"Command timed out"`; **(b)** `ReplyError` cuja mensagem começa por `LOADING `, `READONLY ` ou `MASTERDOWN `. **(c)** o `socketTimeout` (D11): `Error` sem `code`, com a mensagem começando por `Socket timeout. Expecting data`. Ficam `500`, como hoje: `NOSCRIPT`, `WRONGTYPE`, `ERR …`, `OOM`, `NOREPLICAS`, **`BUSY`** (um script nosso em laço faria os outros receberem `BUSY`; 503 esconderia o nosso bug) e qualquer outro erro. Ordem do teste: mensagem e `code` **antes** do `instanceof ReplyError` (critique 1). A mensagem do (a) é travada por um teste que gera o erro com a classe `Command` **real** do ioredis: um upgrade que mude o texto quebra o teste, não a produção. O `ehErroDeConexao` **não muda**. |
| D5 | Sentinela de log | O `ehErroDeConexao` continua o critério do 503 de conexão. **Mas a `Sentinela` também passa a tratar o estouro de prazo (D4a) e o `socketTimeout` (D4c) recebidos no evento `error` como "caiu".** Sem isso, a checagem de prontidão estourada (F5) imprime um `console.error` a cada ciclo de reconexão (≤ 2 s na do hold): a cascata que a sentinela existe para evitar. Um aviso quando cai, uma linha quando volta, como para a queda de conexão. `LOADING`/`READONLY` não passam pelo evento `error` (são resposta de comando), então a sentinela fica como está para eles. ⚠️ **Desvio do pedido** ("sem trocar o critério da sentinela"): a função `ehErroDeConexao` fica intacta, e a sentinela ganha um segundo critério, explícito. |
| D6 | Fila pós-commit com prazo | `aoCancelar` (painel), `aoCancelarPeloCliente` (token) e `aoReagendar` (painel) passam pelo `comPrazo(…, PRAZO_ENFILEIRAR_POS_COMMIT_MS = 3 s, aviso)`, como o `aoConfirmar` (0036). O aviso cita reserva e tenant. Um gate (`notificacoesPosCommit.gate.spec.ts`) trava que **toda** chamada `notificacoes.ao*(` nos serviços passa por `comPrazo`. A exceção é o `ReconciliarPagamentosService.ts:238` (`fila.agendar` direto, num worker, sem resposta esperando), listada no gate (critique 8). |
| D7 | Notificação que estourou o prazo | **Perde, se o processo reiniciar antes de o Redis voltar. Aceito e registrado.** O `comPrazo` não cancela nada: o comando segue na offline queue e sai quando o Redis voltar (o mesmo modelo de F3). Só um restart no meio da queda o perde. Recuperar exigiria uma caixa de saída durável no banco (migration + varredura): custo alto para um evento que pede Redis doente **e** restart na mesma janela. A linha do `console.warn` (reserva + tenant) permite reenviar à mão. Vira o item **#183** do roadmap. |
| D8 | `tentarSegurar` com resultado desconhecido | Quando o `SET NX` termina em `RedisIndisponivel` (prazo, conexão ou retentativas esgotadas), o `RedisHoldStore` **enfileira, sem esperar, o compare-and-delete da mesma chave com o mesmo segredo** e relança. Por F4, ele chega depois do `SET` na mesma conexão e apaga o fantasma, se houver. Se não houver, não faz nada, porque só apaga o que tem o nosso segredo. A rejeição dele é engolida (`Promise.resolve(…)`, para um retorno síncrono estranho nunca trocar o erro). ⚠️ No `IniciarPagamentoService:531`, o segredo é o `segredoHold` do **próprio cliente**, repetido entre requisições dele (serializadas pela `comTravaDoPagamento`). Ali o D8 pode apagar a prova do hold no Redis, e o fluxo cai na prova pelo hash. É restrito ao próprio cliente, e a ocupação segue no banco (guard, critique 6). Isso cobre de uma vez os quatro chamadores diretos travados pelo `travas.gate`: o hold (fantasma de 5 min), o `comTrava` (a chave que lançou nunca era solta: fantasma de 120 s), a marca `notif:enviado` (24 h, e o retry diria `ja_enviada`: **notificação perdida**) e a pausa de avisos. |
| D9 | Os outros métodos com resultado desconhecido | **Sem mudança: o desfazer de hoje continua certo com "desconhecido" no lugar de "falhou".** A revisão por chamador está no plano (§2). `incrementar*` desconhecido **não é devolvido** (regra da 0036): o contador talvez inflado só deixa mais restritivo, por no máximo a janela. `liberar` e `devolver*` aplicados tarde são inofensivos (compare-and-delete, piso zero, mesma janela ±1 s). Um `prolongar` aplicado tarde é seguido, na mesma conexão, pelo `restaurar` que o `IniciarPagamentoService` já faz (0035/0037). `dono` só lê. |
| D10 | `READONLY` com `reconnectOnError` | **Fora.** Reconectar e reenviar no failover depende da topologia de produção, que ainda não existe (`context-map.md` §7). Fica como residual. |
| D11 | Rede zumbi (F8) | **`socketTimeout: 3 000` na conexão do hold**, maior que o `commandTimeout` (um comando lento sozinho não recicla) e curto o bastante para trocar um socket morto em segundos. Só na do hold, pelo mesmo motivo do D2. Na reconexão, o `prevCommandQueue` reenvia o comando estourado **e** a compensação do D8, na ordem. |
| D12 | Desfazer que para na primeira falha | **Enfileira todos de uma vez.** O `liberarTodas`/`devolverTetos` do `CriarHoldService`, o `restaurar`/`devolverTudo` do `IniciarPagamentoService` e o `soltar` do `comTrava` paravam na 1ª exceção (ou esperavam um por um) porque "cada comando esperaria a reconexão". Com o prazo de 1 s, isso deixava N-1 chaves fantasmas, ou custava N s. Agora `Promise.allSettled` sobre todas: o `sendCommand` é síncrono, então a ordem FIFO se mantém. O custo total é ~1 s e nenhuma chave fica de fora. Mesmo log, uma vez, se alguma falhar (guard G1/G2). |
| D13 | Desligamento com o Redis pendurado | O `quit()` (`desligamento.ts:175`) passa a rejeitar em 1 s na conexão do hold. Quando rejeitar, `disconnect()` fecha o socket e o erro segue para a etapa, como hoje (critique 10). |

## Resultado esperado (critérios de aceite)

1. Com o Redis do hold **pendurado** (desde a conexão ou depois de `ready`), toda rota que usa o `HoldStore`
   responde **`503`** em tempo limitado (hold: `SERVICO_INDISPONIVEL`; iniciar pagamento: `PAGAMENTO_INDISPONIVEL`)
   e **nada é criado** no banco. Pior caso nominal, com o D12 (cada passo de desfazer é ~1 s, em paralelo):

   | Rota | Pior caso | Composição |
   |---|---|---|
   | hold | ~3 s | comando que estoura (1) + liberar todas (1) + devolver tetos (1) |
   | confirmar / pagar no local | ~2 s | `dono` (1) + soltar a trava (1) |
   | iniciar pagamento | ~4 s | `prolongar` (1) + `restaurar` (1) + `devolverTudo` (1) + soltar a trava (1) |
   | trava sozinha (cancelar/reagendar no painel) | ~2 s | `SET` (1) + soltar (1) |

   O teste HTTP afirma < 6 s, com folga para o CI.
8. Rede zumbi: o socket morto é trocado em ~3 s (D11), e a conexão volta a atender sem restart.
2. `ReplyError` `LOADING`/`READONLY`/`MASTERDOWN` vindo do `HoldStore` ⇒ `RedisIndisponivel` ⇒ `503`. `NOSCRIPT`,
   `WRONGTYPE`, `ERR`, `BUSY` e bug seguem **`500`**, intactos.
3. Um `tentarSegurar` que estoura não deixa chave fantasma quando o Redis volta (D8). Isso vale para o hold, a trava
   de negócio e a marca de notificação.
4. Cancelar no painel, cancelar pelo token e reagendar no painel respondem em ≤ ~3 s com a fila de notificações
   pendurada ou fora. A mutação vale (fail-open da notificação) e o aviso cita reserva e tenant.
5. Fila e workers seguem **sem** `commandTimeout`, e um gate trava isso.
6. Com o Redis pendurado, a conexão do hold não gera cascata de log: um aviso quando cai, uma linha quando volta.
7. Nenhum gate afrouxa: travas, ocupação, publicRoutes, pagamentoWriters, workers e desligamento. A ocupação continua
   decidida no banco (0034): nenhum overbooking possível pelo Redis.

## Escopo

- **Dentro:** `commandTimeout` da conexão do hold; detector (D4); sentinela (D5); compensação do `tentarSegurar`
  (D8); `comPrazo` nos três ganchos pós-commit (D6) e o gate deles; o gate do `commandTimeout`; testes de unidade,
  HTTP e medição real.
- **Fora:** o oráculo do `/onboarding/reenviar` (guard G6 — já é o #177); caixa de saída durável das notificações (D7 ⇒ #183); `reconnectOnError` (D10); `commandTimeout` na fila
  e nos workers (D2); duplo efeito de um `INCRBY`/`DECRBY` reenviado após reconexão (§Riscos); os itens #175–#179.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nada muda. Nenhuma consulta nova. As chaves do Redis são as de hoje, e a compensação
  (D8) usa a mesma chave e o mesmo segredo do `SET` que falhou.
- **Entitlement:** nada muda. Nenhum recurso novo de módulo.
- **Superfície pública endurecida:** **reforçada.** A superfície pública passa a ser fail-closed **com prazo**:
  Redis pendurado ou passageiro ⇒ `503` rápido, e nada criado. Os tetos anônimos continuam no Redis: um incremento
  desconhecido conta contra quem pediu (D9), nunca a favor. Nenhuma chave ou contador some por causa da mudança.
  O D8 apaga **só** uma chave com o segredo desta requisição. A exceção é o NX do iniciar pagamento, com o
  `segredoHold` do próprio cliente (D8): o efeito fica restrito a ele e é coberto pela prova pelo hash.

## Impacto por app

- **api:** `conexaoRedis.ts` (detector, sentinela), `RedisHoldStore.ts` (prazo, compensação),
  `CancelarReservaPainelService.ts`, `CancelarReservaPorTokenService.ts`, `ReagendarItemService.ts` (`comPrazo`),
  testes e gates.
- **painel / agendar / contracts:** nada. O `503` já existe, com os códigos `SERVICO_INDISPONIVEL` e
  `PAGAMENTO_INDISPONIVEL` (0036), e os clientes já o tratam.

## Contratos de API envolvidos

Nenhum novo. Respostas que hoje penduram ou saem `500` passam a sair `503` com os códigos que já existem.

## Notificações (WhatsApp / e-mail)

Cancelamento e reagendamento passam a ter prazo de enfileiramento de 3 s (D6). Se o prazo estoura, o envio fica
para quando o Redis voltar e se perde com um restart no meio da queda (D7). A compensação da marca `notif:enviado`
(D8) fecha um caminho em que a notificação **se perdia em silêncio** com um retry.

## Riscos / questões em aberto

1. **Reenvio após reconexão** (ioredis `autoResendUnfulfilledCommands`). Um comando já escrito no socket quando a
   conexão cai é reenviado. Duas consequências:
   - um `INCRBY`/`DECRBY` pode ser aplicado duas vezes. O contador fica mais restritivo, ou ganha um crédito pequeno
     na mesma janela;
   - a compensação do D8, se ainda estava na offline queue, pode ser descartada pelo `MaxRetriesPerRequestError`
     enquanto o `SET` original é reenviado. Fica um fantasma até o TTL: hold 5 min, trava 120 s, marca 24 h.
   Os dois afetam só a disponibilidade, nunca a ocupação, e exigem uma queda **no meio** de um comando já escrito.
   Aceito.
2. **Prazo apertado demais em pico de latência.** Um comando legítimo de 1+ s vira `503` e um provável fantasma
   compensado. Preferimos o `503` honesto a pendurar a superfície pública.
3. **Texto do erro do ioredis.** O D4(a) e o (c) dependem do texto. O (a) é travado por teste com a classe real
   (D4). O (c) é medido no T8.
4. **Arranque a frio e event loop parado.** No `lazyConnect`, o prazo do primeiro comando já corre durante o TCP, o
   TLS, o `CLIENT SETINFO` e o INFO (`event_handler.js:58-80`). Num Redis gerenciado com TLS, isso pode chegar perto
   de 1 s, e aí sai um 503 espúrio logo depois do boot ou de uma reconexão. Um event loop parado ≥ 1 s faz o mesmo.
   Medido no T8 (local). Em produção, revisitar o valor junto com a topologia.
5. **Tetos inflam mais durante a queda** (guard G5). Antes, o pendurado segurava as 20 vagas do
   `pedidosDeCodigoEmVoo` (`semaforo.ts:51`), e o excedente era descartado sem incremento. Agora cada pedido falha
   em 1 s, solta a vaga, e o INCR é aplicado depois (F3). O efeito vale para os tetos globais e por e-mail entre
   tenants. É no sentido restritivo e limitado pelos tetos por IP e /56. Aceito.
6. **D8 com mais de uma instância da api.** Noutra conexão, a retentativa da marca `notif:enviado` pode chegar antes
   da compensação. Hoje só existe uma instância. Registrado junto do #185.
7. **Offline queue da fila sem teto** numa queda longa (`maxRetriesPerRequest: null`): um conjunto de comandos e
   promessas por notificação. Aceitável na v1.
