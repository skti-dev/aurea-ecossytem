# Plano — [0036] Contadores e respostas da reserva pública

Spec: `spec.md` (D1–D5, rodada 2). Só api; sem contrato, rota ou migration (os códigos de erro não são enumerados em
`@aurea/contracts`, e o `agendar`/painel mostram a mensagem do servidor para código desconhecido).

> O T1 está escrito para a opção **(a)** do D1 (recomendada). Com (b): `grupoDoIp` passa a /56 e não há balde agregado.
> Com (c): T1 sem o agregado. O resto do plano não depende da escolha.

## Verificação de premissas

| Premissa | Evidência | ✅/❌ |
|----------|-----------|-------|
| Os 4 limitadores sem `keyGenerator` usam `req.ip` | `express-rate-limit` 7.5.1; `rateLimitPublico.ts:11-63` | ✅ |
| Rate-limits em memória (troca de chave sem migração) | nenhum `store:` em `rateLimitPublico.ts` | ✅ |
| `keyGenerator` próprio pula as validações do gerador padrão | `express-rate-limit/dist/index.cjs:655-660` (CR6) | ✅ (registrado) |
| `grupoDoIp` devolve o IPv4 inteiro e tira o `::ffff:` | `ipAnonimo.ts:18-25`; `ipAnonimo.spec.ts:5` | ✅ |
| `hashIpAgrupado(ipv4) === hashIp(ipv4)` | `ipAnonimo.ts:14-16` | ✅ |
| O `holdsip` sobe antes da transação e não volta no 409 | `CriarHoldService.ts:213-222` × `:269-278` | ✅ |
| `OcupacaoIndisponivel`/`EmDisputa` nascem antes do `create`; o laço repete a transação inteira e lança uma vez | `ocupacao.ts:116-139`, `:159-176` | ✅ |
| Redis fora ⇒ `MaxRetriesPerRequestError` sem `code`, ~1 s | medido (script com as opções do `RedisHoldStore`) | ✅ |
| `ehErroDeConexao` não o reconhece | `conexaoRedis.ts:35-42` | ✅ |
| `MaxRetriesPerRequestError` importável de `ioredis/built/errors` | CommonJS/`moduleResolution: Node`, ioredis 5.11.1 sem `exports`, `built/errors/index.d.ts` exporta; build `tsc` | ✅ |
| A fila de notificações espera o Redis voltar | `BullMqFilaNotificacoes.ts:22-25` (`maxRetriesPerRequest: null`), `retryStrategy` nunca `null` (`conexaoRedis.ts:128-132`) | ✅ (CR1) |
| O ioredis anexa `command.args` ao `ReplyError` | `ioredis/built/DataHandler.js:40` | ✅ (guard A6) |
| Testes da 0035 injetam `Error` cru e esperam 503 | `IniciarPagamentoService.spec.ts:813`, `:823`, `:860` | ✅ (mudam — A5) |
| Mock de `contadores.spec.ts` sem `ReplyError`, `set`, `get` | `:15-26` | ✅ (muda — A1) |
| `resetKey` por endereço em 3 suítes HTTP | `pagamento.http.spec.ts:219-222`, `consumidor.http.spec.ts:90`, `minhasReservas.http.spec.ts:83` | ✅ (mudam — A8) |
| `ipAnonimo.spec.ts:17` trava o `hashIp` do hold | lido | ✅ (muda de propósito — A8) |

## Design técnico

### T1 — Chave agrupada nos limitadores (D1, #170)

`http/ipAnonimo.ts`:

```ts
/** Rede /64 (IPv6) ou o IPv4 inteiro. */
export function grupoDoIp(ip, prefixo: 64 | 56 = 64): string | undefined   // /56: 3½ grupos ⇒ zera o último byte do 4º
export function chaveDoIp(req: { ip?: string }): string        // grupoDoIp(req.ip) ?? "desconhecido"
export function chaveDoIp56(req: { ip?: string }): string      // grupoDoIp(req.ip, 56) ?? "desconhecido"
```

`http/rateLimitPublico.ts`: `keyGenerator: chaveDoIp` nos quatro + situação (`${chaveDoIp(req)}|${reserva}`); e quatro
limitadores agregados (`…Agregado`, `keyGenerator: chaveDoIp56`, `max` 4×), montados logo depois do de /64 em cada
rota que usa o de /64 (`publicRoutes.ts`: o `use` do router e cada rota com `Criacao`/`Codigo`/`Entrar`). No IPv4 o
agregado é o próprio endereço com teto 4× — inócuo. O `publicRoutes.gate` ganha: "toda rota com um limitador de /64 tem o
agregado em seguida" e "todo `rateLimit({` de `rateLimitPublico.ts` tem `keyGenerator`".

`publicRoutes.ts:152`: o hold recebe `ipHash: hashIpAgrupado(req.ip)` e `ipHash56: hashIp(grupoDoIp(req.ip, 56))`; o
import de `hashIp` cru sai da rota (o helper fica em `ipAnonimo.ts`).

### T2 — Contadores com janela (D2.1, D2.3)

`shared/infra/contadores/HoldStore.ts` — dois métodos novos (os antigos ficam para os outros chamadores):

```ts
/** Como `incrementarPorIp`, e diz a janela: o instante absoluto (ms, relógio do Redis) em que a chave expira. */
incrementarNaJanela(chave: string, ttlMs: number, incremento: number): Promise<{ n: number; janela: number }>;
/** Desconta `min(quantidade, valor)` num comando só, apenas se a chave expira em `janela` (±1 s). Não cria chave. */
devolverNaJanela(chave: string, quantidade: number, janela: number): Promise<void>;
```

`RedisHoldStore.ts`:

```lua
-- INCREMENTAR_NA_JANELA
local n = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
local t = redis.call('TIME')
return { n, t[1] * 1000 + math.floor(t[2] / 1000) + redis.call('PTTL', KEYS[1]) }

-- DEVOLVER_NA_JANELA
local v = tonumber(redis.call('GET', KEYS[1]) or '0')
if v <= 0 then return 0 end
local t = redis.call('TIME')
local fim = t[1] * 1000 + math.floor(t[2] / 1000) + redis.call('PTTL', KEYS[1])
if math.abs(fim - tonumber(ARGV[2])) > 1000 then return 0 end
redis.call('DECRBY', KEYS[1], math.min(v, tonumber(ARGV[1])))
return 1
```

`HoldStoreMemoria.ts`: a mesma semântica com `expiraEm` do registro como `janela`.

### T3 — `RedisIndisponivel` na fronteira do store (D3.1)

`shared/infra/redis/conexaoRedis.ts`: `RedisIndisponivel extends Error` (`name`, `cause`, mensagem `Redis indisponível:
<causa>`) e `ehRedisIndisponivel(erro) = erro instanceof MaxRetriesPerRequestError || ehErroDeConexao(erro)` (import de
`ioredis/built/errors`). `RedisHoldStore`: todos os métodos (os 6 de hoje + os 2 do T2) por `rodar(comando)`, que só
troca o que `ehRedisIndisponivel` reconhece. Doc do `HoldStore.ts`: "Redis fora ⇒ `RedisIndisponivel` (0036); outro erro
sobe como veio".

### T4 — `errorHandler` (D3.2)

- Ramo `RedisIndisponivel` ⇒ `503 SERVICO_INDISPONIVEL` com a mensagem leiga. Aviso `[redis] ⚠️ requisições recusadas com
  503 (Redis indisponível)` no máximo 1×/min, com `(+N suprimidas)`; estado no módulo (`ultimoAvisoMs`, `suprimidas`),
  com `reiniciarAvisoRedisParaTestes()`.
- Ramo genérico: se `err` tem `command` (o `ReplyError` do ioredis), loga uma cópia sem ele: `const { command, ...resto }
  = err` não serve (propriedades de `Error` não são enumeráveis) ⇒ `console.error(err.name, err.message, err.stack)`
  quando `"command" in err`; senão `console.error(err)` como hoje.

### T5 — Iniciar (D3.3, D3.4, D5)

`IniciarPagamentoService.ts`:

- `execute` vira invólucro: `try { return await this.executar(entrada) } catch (e) { if (e instanceof RedisIndisponivel)
  throw indisponivel(); throw e; }`.
- Contadores com janela: `const tenant = await this.holds.incrementarNaJanela(chaveTenant, JANELA_DISJUNTOR_MS, 1)`;
  depois `const ip = await this.holds.incrementarNaJanela(chaveIp, JANELA_IP_MS, itens.length)` — se este lança, devolve o
  `tenant` (melhor-esforço) e relança. `devolverTudo` = `devolverNaJanela(chaveTenant, 1, tenant.janela)` +
  `devolverNaJanela(chaveIp, itens.length, ip.janela)`, **melhor-esforço** (try, aviso, para na 1ª falha) — vale para
  `:235`, `:240`, `:307`, `falhaNoCreate` e o `compensar` (que já engole).
- `prolongarTravas` devolve `"ok" | "negou" | { lancou: unknown }`; chamador: `compensar` sempre; `"negou"` ⇒
  `holdExpirado()`; `RedisIndisponivel` ⇒ `indisponivel()`; outro ⇒ relança.

### T6 — Pós-commit (D4)

- Novo `shared/infra/comPrazo.ts`: `comPrazo<T>(promessa, ms, aoEstourar: () => void): Promise<T | "estourou">` —
  `Promise.race` com `setTimeout(...).unref()`, e `promessa.catch(() => {})` anexado para não virar rejeição solta.
- `confirmarReservaDoHold.ts`: `liberarTravas` em `try` (aviso com ids); `aoConfirmar` por `comPrazo(…, 3_000, aviso)`
  dentro do `try` que já existe.
- `FinalizarPagamentoService.ts:358-362` (`aposConfirmar`): o enfileiramento pelo mesmo `comPrazo`.
- `SituacaoPagamentoService.ts:101`: `liberarTravas` em `try`.
- Constante `PRAZO_ENFILEIRAR_POS_COMMIT_MS = 3_000` em `services/notificacoes/` (um lugar só).

### T7 — CriarHold (D2)

```ts
const travadas: string[] = [];
const contados: { chave: string; n: number; janela: number }[] = [];
const desfazer = async (devolver: boolean) => {          // nunca lança; um ponto só
  await this.liberarTodas(travadas, segredoHold);           // try por dentro; para na 1ª falha
  if (devolver) await this.devolverTeto(contados, tenantId); // try por dentro; para na 1ª falha
};
```

- Laço NX: `travadas.push(chave)` **antes** do `await tentarSegurar` (a chave que lançar também é solta; compare-and-
  delete) e retirada se `segurou === false`; `false` ⇒ `desfazer(false)` + `SLOT_EM_HOLD`; exceção ⇒ `desfazer(false)` +
  relança.
- Teto: `/64` primeiro, depois o agregado (opção (a)); cada `incrementarNaJanela` que **devolve** entra em `contados`.
  Exceção num deles ⇒ `desfazer(true)` (devolve só o que está em `contados`, ou seja, os conhecidos) + relança.
  `n > MAX` em qualquer um ⇒ `desfazer(true)` + `429`.
- Transação: `catch` ⇒ `desfazer(erro instanceof OcupacaoIndisponivel || erro instanceof OcupacaoEmDisputa)` e o mapa de
  erros de hoje.

## Verificação das invariantes

| Invariante | Onde | Como fica garantida | Teste |
|------------|------|---------------------|-------|
| 1 — tenant | `holdsip:<tenantId>:<hash>`, `holdsip56:<tenantId>:<hash>` (T7) | chave montada com o `tenantId` do `req.tenant`; devolução pela MESMA chave | `hold.spec` |
| 1 — tenant | logs (T4, T6, T7) | só ids; nenhum hash de IP, segredo ou e-mail | `errorHandler.spec` (sem `command`) |
| 2 — entitlement | rotas | `publicRoutes.gate` intocado nas listas; `503` só no handler | `redisFora.http.spec`: vencida + Redis fora ⇒ 402 |
| 3 — superfície | T1 | chave agrupada em todos; guarda estrutural | `rateLimitPublico.http.spec`, `publicRoutes.gate` |
| 3 — sem crédito | T2, T7 | devolução só do incremento conhecido, da mesma janela, num comando | `contadores.spec`, `hold.spec` |
| 3 — fail-closed | T3–T5 | Redis fora recusa antes de escrever | `redisFora.http.spec` |
| 3 — exposição | T4 | mensagem genérica; log sem `args` | `errorHandler.spec` |

## Arquivos

| Arquivo | Mudança |
|---------|---------|
| `apps/api/src/modules/agendamento/http/ipAnonimo.ts` | `grupoDoIp(ip, prefixo)`, `chaveDoIp`, `chaveDoIp56` |
| `…/http/rateLimitPublico.ts`, `…/publicRoutes.ts` | T1 |
| `apps/api/src/shared/infra/contadores/{HoldStore,RedisHoldStore,HoldStoreMemoria}.ts` | T2, T3 |
| `apps/api/src/shared/infra/redis/conexaoRedis.ts` | T3 |
| `apps/api/src/shared/http/errorHandler.ts` | T4 |
| `apps/api/src/shared/infra/comPrazo.ts` (novo) | T6 |
| `…/services/pagamentos/{IniciarPagamentoService,FinalizarPagamentoService,SituacaoPagamentoService}.ts` | T5, T6 |
| `…/services/reservas/{CriarHoldService,confirmarReservaDoHold}.ts` | T7, T6 |
| `…/services/consumidor/EntrarConsumidorService.ts` | comentário `:49-50` |
| testes | ver tasks |
| `specs/system/roadmap.md` | #170, #171, #173 ▶; seção nova com R1–R7 |

## Ordem de execução

T3 → T4 → T2 → T6 → T5 → T7 → T1 → testes HTTP → roadmap.

## Riscos

- **RK1:** `ioredis/built/errors` é caminho interno. Mitigação: o teste do store usa a classe REAL.
- **RK2:** o `TIME` dentro de script exige Redis ≥ 3.2 com replicação por efeitos (padrão desde o 5). Mitigação: o
  `docker compose` e o Redis de produção já são ≥ 6 (conferir na implementação; se não, `PEXPIRETIME`/fallback).
- **RK3:** opção (a) dobra os limitadores em memória por rota — custo de memória desprezível (MemoryStore por chave).
- **RK4:** promessas do `comPrazo` acumuladas durante uma queda longa — limitadas pelo rate-limit de criação.
