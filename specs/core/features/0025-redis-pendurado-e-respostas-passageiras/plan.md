# Plano — [0025] Redis pendurado e respostas passageiras

## Design técnico

### 1. `conexaoRedis.ts`

```ts
import { ReplyError } from "ioredis";

/** D4(a): o estouro do `commandTimeout` do ioredis (`Command.js:191-199`) — `Error` puro, sem `code`. */
export function ehComandoSemResposta(erro: unknown): boolean {
  // Mensagem e `code` ANTES do `instanceof ReplyError`: specs que mockam o "ioredis" sem o export não chegam a lê-lo.
  return erro instanceof Error && erro.message === "Command timed out" &&
    (erro as NodeJS.ErrnoException).code === undefined && !(erro instanceof ReplyError);
}

/** D4(c)/D11: o `socketTimeout` destruiu o stream (`Redis.js:486-498`) — `Error` sem `code`. */
export function ehSocketSemResposta(erro: unknown): boolean {
  return erro instanceof Error && (erro as NodeJS.ErrnoException).code === undefined &&
    erro.message.startsWith("Socket timeout. Expecting data");
}

/** D4(b): o Redis respondeu "agora não" — carregando, réplica somente-leitura, mestre fora. `BUSY` NÃO entra. */
const PASSAGEIROS = /^(LOADING|READONLY|MASTERDOWN) /;
export function ehRespostaPassageira(erro: unknown): boolean {
  return erro instanceof ReplyError && PASSAGEIROS.test((erro as Error).message);
}

export function ehRedisIndisponivel(erro: unknown): boolean {
  return erro instanceof MaxRetriesPerRequestError || ehErroDeConexao(erro) ||
    ehComandoSemResposta(erro) || ehSocketSemResposta(erro) || ehRespostaPassageira(erro);
}
```

- `ehErroDeConexao` **intacto**.
- `Sentinela.falhou` (D5): `const caiu = ehErroDeConexao(erro) || ehComandoSemResposta(erro) || ehSocketSemResposta(erro)`. Esse `caiu` substitui
  o `ehErroDeConexao` nos três testes do método (encerrando, outro erro, já fora). O texto do aviso não muda.
- O comentário do `RedisIndisponivel` passa a citar a 0025 (prazo e respostas passageiras).

### 2. `RedisHoldStore.ts`

```ts
/** 0025 (D1): prazo de cada comando do hold. A superfície pública não espera um Redis que não responde. */
export const PRAZO_COMANDO_HOLD_MS = 1_000;
/** 0025 (D11): sem dado nenhum por isto, com comando pendente ⇒ o socket é trocado (rede zumbi). */
export const PRAZO_SOCKET_HOLD_MS = 3_000;

private readonly redis = criarConexaoRedis("hold", {
  lazyConnect: true, maxRetriesPerRequest: 1, esperaMaximaMs: 2_000,
  commandTimeout: PRAZO_COMANDO_HOLD_MS, socketTimeout: PRAZO_SOCKET_HOLD_MS
});

async tentarSegurar(chave, segredo, ttlMs) {
  try {
    return (await this.rodar(() => this.redis.set(chave, segredo, "PX", ttlMs, "NX"))) === "OK";
  } catch (erro) {
    // D8: resultado DESCONHECIDO — o SET pode ter sido aplicado (ou sê-lo quando o Redis responder). O
    // compare-and-delete vai logo atrás, na mesma conexão, e chega depois dele. Sem `await`: a resposta não espera.
    if (erro instanceof RedisIndisponivel)
      Promise.resolve(this.redis.eval(SCRIPT_LIBERAR, 1, chave, segredo)).catch(() => undefined);
    throw erro;
  }
}
```

- O script de `liberar` vira a constante `SCRIPT_LIBERAR`, usada pelo `liberar` e pela compensação. Mesmo texto,
  sem mudar a semântica.
- O `rodar` não muda: ele já troca `ehRedisIndisponivel` ⇒ `RedisIndisponivel`, e o novo detector faz o resto.
  Por isso o `IniciarPagamentoService` (`:116-121`, `:284`) passa a dar `503 PAGAMENTO_INDISPONIVEL` no estouro,
  sem mexer nele.

#### Revisão por chamador (D9): o desfazer de hoje com "desconhecido"

Auditoria completa: 30 pontos de chamada. Resumo do que importa (`F3`: o comando estourado pode ser aplicado depois):

| Chamador | Método | Com "desconhecido" | Muda? |
|---|---|---|---|
| `CriarHoldService:216-221` | `tentarSegurar` (hold, 5 min) | A chave já entra em `travadas` antes do `SET` e o `desfazer` a libera, na ordem certa. Com o D8, a compensação sai também do store. | Não (o D8 reforça) |
| `CriarHoldService:244` | `incrementarNaJanela` (10 min) | `desfazer(true)` só devolve o que voltou número (`contados`, `:203-204`). Inflado ⇒ 429 mais cedo. | Não |
| `comTrava.ts:64` | `tentarSegurar` (trava, 120 s) | O `catch :70-72` solta só as `tomadas`, e a chave que lançou ficava **fantasma 120 s** (409 em cascata). | **Coberto pelo D8** |
| `comTrava.ts:85/133` | `prolongar`/`liberar` | Já são melhor-esforço com aviso. Tardio é inofensivo: compare pelo segredo. | Não |
| `IniciarPagamentoService:252/261` | `incrementarNaJanela` (1 h) | O `devolverTudo` só devolve o contador conhecido (0036). | Não |
| `IniciarPagamentoService:529-531` | `prolongar` / `tentarSegurar` NX | Toca o Redis antes do banco (0035): o banco fica intacto. O `compensar` → `restaurar` vai depois, na mesma conexão, e espelha o prazo do banco. O NX usa o `segredoHold` do cliente, então o D8 pode apagar a prova dele no Redis e o fluxo cai na prova pelo hash. | Não (nota no D8) |
| `IniciarPagamentoService:575-576` (`restaurar`, 0037) | `prolongar`/`liberar` | Nunca encurta abaixo do banco. Mas **para na 1ª exceção**: a chave k+1.. fica com o prazo longo aplicado tarde (até ~75 min) (G2). | **Sim (D12)** |
| `CriarHoldService:336-350` (`liberarTodas`/`devolverTetos`) | `liberar`/`devolverNaJanela` | **Param na 1ª exceção**: carrinho de N, pendurou no teto ⇒ N-1 holds fantasmas por 5 min (G1). | **Sim (D12)** |
| `comTrava.ts:125-140` (`soltar`) | `liberar` | Não para, mas espera um por um: N × 1 s. | **Sim (D12)** |
| `conferirDonoDoHold:25` | `dono` | Só lê e propaga antes de qualquer escrita. | Não |
| `ProcessarNotificacaoService:183` | `tentarSegurar` (marca, 24 h) | Aplicado + retry ⇒ `ja_enviada` ⇒ **notificação perdida**. | **Coberto pelo D8** |
| `ProcessarNotificacaoService:214` | `tentarSegurar` (pausa) | A pausa ficava marcada sem o e-mail enviado. | **Coberto pelo D8** |
| `EntrarConsumidorService:67`, `SolicitarCodigoConsumidorService:107`, `EnviarEmailService:105`, `TrocarSenhaService:113`, `ProcessarNotificacaoService:153-204` | `incrementarPorIp` | Propagam antes de qualquer efeito. Inflado ⇒ mais restritivo. | Não |
| `devolver*` em todos | `devolver`/`devolverNaJanela` | Melhor-esforço, piso zero, mesma janela. | Não |

Nenhum caminho cria reserva, sessão de pagamento ou prazo no banco depois de uma falha do store. A ocupação é decidida
por `comTransacaoDeOcupacao` + `garantirOcupacaoLivre` (`ocupacao.ts:102,152`, 0034): um fantasma no Redis custa
disponibilidade (409), nunca overbooking.

### 3. Ganchos pós-commit da fila (D6)

Nos três serviços, o mesmo molde do `confirmarReservaDoHold.ts:72-78`:

```ts
try {
  await comPrazo(this.notificacoes.aoCancelar(tenantId, reservaId), PRAZO_ENFILEIRAR_POS_COMMIT_MS, () =>
    console.warn(`[notificacao] cancelamento ainda enfileirando após o prazo (reserva ${reservaId}, tenant ${tenantId}).`)
  );
} catch (e) { console.error(…) }   // o catch de hoje fica
```

- `CancelarReservaPainelService.ts:269` (`aoCancelar`);
- `CancelarReservaPorTokenService.ts:82` (`aoCancelarPeloCliente`);
- `ReagendarItemService.ts:86` (`aoReagendar`).

### 3b. Desfazer enfileirado de uma vez (D12)

`liberarTodas`, `devolverTetos` (`CriarHoldService`), o laço do `restaurar` e o `devolverTudo`
(`IniciarPagamentoService`) e o `soltar` (`comTrava`) passam de `for … await` para
`Promise.allSettled(chaves.map(…))`. Os comandos entram na fila na ordem do `map`, porque o `sendCommand` é
síncrono. O log continua um só ("não liberadas/restauradas"), emitido se algum resultado for `rejected`. No `soltar`,
o aviso por chave fica como está. O comentário "para na 1ª falha (cada comando esperaria a reconexão)" sai, porque
a 0025 tira o motivo.

### 3c. Desligamento (D13)

`desligamento.ts:175`: `await conexao.quit().catch((e) => { conexao.disconnect(); throw e; })`. O socket fecha, e
a etapa continua reportando a falha. O `desligamento.gate` não muda.

### 4. Gates

- **`commandTimeout.gate.spec.ts`** (novo, `shared/infra/redis/`): reusa o `semComentarios` e as
  `RAIZES = [src, scripts]` dos gates existentes (`travas.gate.spec.ts:22,36-38`). Fora os `*.spec.ts`, o padrão
  `/\b(commandTimeout|socketTimeout)\s*:/` só pode casar em `RedisHoldStore.ts`. Um teste em tempo de execução
  (no `workers.spec.ts`) afirma ainda que as opções de `criarConexaoRedis` para `"notificacoes"`, `"pagamentos"` e
  `"reconciliacao"` vêm sem as duas chaves (D2, F6).
- **`notificacoesPosCommit.gate.spec.ts`** (novo, `modules/agendamento/services/`): em
  `services/**/*.ts` (fora spec e sem comentários), toda ocorrência de `notificacoes.ao\w+(` precisa casar
  `/comPrazo\(\s*(this\.)?notificacoes\.ao\w+\(/` (várias linhas). Os 5 arquivos esperados são afirmados, e o
  `ReconciliarPagamentosService` fica na exceção nomeada (worker, `fila.agendar` direto). Uma fonte sintética sem
  `comPrazo` reprova.
- Os gates existentes ficam como estão: travas, ocupação, publicRoutes, pagamentoWriters, workers e desligamento.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma consulta nova. A compensação usa a chave e o segredo do próprio `SET` (que já carregam o tenant onde têm). | D8; `RedisHoldStore.tentarSegurar` |
| Entitlement | Inalterado: nenhuma rota e nenhum recurso novos. | — |
| Superfície pública endurecida | Fail-closed **com prazo**: pendurado ou passageiro ⇒ `503` em ≤ ~3 s, nada criado. Os tetos anônimos não são devolvidos no desconhecido. O D8 só apaga chave com o segredo desta requisição. A ocupação segue no banco (0034). | D1, D4, D8, D9; `errorHandler.ts:53-60`; `ocupacao.ts:102,152`; teste HTTP (tasks) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| ioredis aplica `commandTimeout` a todo comando, inclusive os bloqueantes e os da offline queue | ✅ | `Redis.js:352-354` |
| O erro do prazo é `Error("Command timed out")` sem `code` | ✅ | `Command.js:191-199`; spike 1 (1 002 ms) |
| O comando estourado é aplicado depois | ✅ | spike 1b (fantasma com o PX cheio) |
| Um compare-and-delete enfileirado depois apaga o fantasma | ✅ | spike 1 |
| A conexão crua se recupera depois de uma checagem de prontidão estourada | ✅ | spike 3 (`get` volta a responder em 2 ms) |
| `commandTimeout` no `Queue` do BullMQ 6.1.0 pode matá-lo de vez | ✅ | spike 2 (`add` → `Connection is closed.` depois da pausa); `redis-connection.js:253-290` |
| O `Queue` (producer) não exige `maxRetriesPerRequest: null` e não usa comandos bloqueantes | ✅ | `redis-connection.js:113-121,166-175` (`blocking` só no Worker) — informativo, porque o D2 não toca a fila |
| `READONLY` é `ReplyError` com prefixo, também no `EVAL` | ✅ | spike 1 |
| O `socketTimeout` destrói o stream, emite `Socket timeout. Expecting data…` sem `code` e a conexão volta sozinha | ✅ | spike 4 (`DEBUG SLEEP 8`): `close` em 3,4 s, `ready` em 9,4 s, chave final `null` |
| `ReplyError` de "ioredis" é a classe do parser | ✅ | `ioredis/built/index.js:38` (único `redis-errors@1.2.0`) |
| `LOADING`/`MASTERDOWN` têm a mesma forma (`<PREFIXO> <texto>`) | ⚠️ não reproduzido no spike | documentação do Redis (`LOADING Redis is loading the dataset in memory`, `MASTERDOWN Link with MASTER is down…`). O teste de unidade usa `ReplyError` real com essas mensagens |
| A conexão do hold é única por processo (singleton), e a ordem FIFO vale para o D8 | ✅ | `container.ts:30` |
| Nenhum chamador cria dado no banco depois de uma falha do store | ✅ | auditoria por chamador (§2) |

## Arquivos por app (criar/alterar)

### api
- `src/shared/infra/redis/conexaoRedis.ts`: `ehComandoSemResposta`, `ehRespostaPassageira`, `ehRedisIndisponivel`, sentinela.
- `src/shared/infra/redis/conexaoRedis.spec.ts` e `src/shared/infra/contadores/contadores.spec.ts`: o mock do
  "ioredis" passa a `importOriginal` + exports reais (critique 1). No primeiro, os casos do detector e da sentinela.
- `src/shared/infra/contadores/comTrava.ts`, `src/modules/agendamento/services/reservas/CriarHoldService.ts`,
  `src/modules/agendamento/services/pagamentos/IniciarPagamentoService.ts`: D12 + specs.
- `src/shared/infra/desligamento/desligamento.ts` (+ spec): D13.
- `src/shared/infra/redis/commandTimeout.gate.spec.ts`: **novo**.
- `src/shared/infra/contadores/RedisHoldStore.ts`: prazo, `SCRIPT_LIBERAR`, compensação.
- `src/shared/infra/contadores/redisIndisponivel.spec.ts`: estouro, passageiros e compensação.
- `src/modules/agendamento/services/reservas/CancelarReservaPainelService.ts`, `CancelarReservaPorTokenService.ts`, `ReagendarItemService.ts`: `comPrazo`.
- `src/modules/agendamento/services/notificacoesPosCommit.gate.spec.ts`: **novo**.
- `src/modules/agendamento/redisPendurado.http.spec.ts`: **novo**, rota com o Redis mudo (ioredis real).
- Testes dos três serviços: prazo da fila.
- `specs/system/roadmap.md`: #174 e #180 ▶/✅; seção AU com o #183 (D7) e os residuais.

### painel / agendar / contracts
Nada.

## Ordem de execução

1. Detector + sentinela + testes (sem efeito sozinhos: nenhum erro de prazo existe ainda).
2. `RedisHoldStore`: prazo + `socketTimeout` + compensação + testes. A partir daqui o pendurado vira 503.
2b. D12 (desfazer de uma vez) e D13 (desligamento).
3. `comPrazo` nos três ganchos + testes + gate.
4. Gate do `commandTimeout`.
5. Teste HTTP com o Redis mudo.
6. Medição real (Redis descartável, `CLIENT PAUSE`) → `notas-implementacao.md`.
7. Roadmap.

## Riscos / rollback

- Rollback: reverter o merge. Sem migration e sem contrato, nada fica para trás.
- Riscos: os da spec (reenvio após reconexão, prazo apertado, texto do erro).
