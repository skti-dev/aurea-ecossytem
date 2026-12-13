import { injectable } from "tsyringe";
import { RedisIndisponivel, criarConexaoRedis, ehRedisIndisponivel } from "../redis/conexaoRedis";
import type { HoldStore } from "./HoldStore";

/** core/0025 (D1): prazo de cada comando do hold. Um comando normal leva ~1-2 ms. */
export const PRAZO_COMANDO_HOLD_MS = 1_000;
/** core/0025 (D11): sem dado nenhum por isto, com comando pendente ⇒ o socket é destruído e refeito. */
export const PRAZO_SOCKET_HOLD_MS = 3_000;

/**
 * Impl Redis do `HoldStore` (0003). Conexão PREGUIÇOSA (`lazyConnect`): a api sobe sem
 * Redis; o socket só abre no primeiro comando. Logo o hold é **fail-closed** — se o Redis
 * estiver fora, `tentarSegurar` rejeita e o agendamento não acontece às cegas (evita
 * overbooking). `maxRetriesPerRequest: 1` faz a falha ser rápida em vez de pendurar — e por
 * isso o teto do backoff aqui é curto (2s): um teto longo deixaria o pedido esperando a próxima
 * tentativa de reconexão antes de falhar.
 *
 * 0036 (#173): todo comando passa pelo `rodar`, que troca SÓ o erro de "Redis não respondeu" por `RedisIndisponivel`
 * (`503` no `errorHandler`). `ReplyError` (script, `WRONGTYPE`) e bug sobem como vieram — continuam `500`.
 *
 * core/0025 (#174): todo comando tem prazo (`PRAZO_COMANDO_HOLD_MS`) — um Redis que aceita o TCP e não responde não
 * pendura a superfície pública; e o socket que fica mudo é trocado (`PRAZO_SOCKET_HOLD_MS`, rede zumbi). SÓ esta
 * conexão: na do BullMQ um prazo derrubaria os comandos bloqueantes e pode matar a `Queue` de vez (spec, F6) — o gate
 * `commandTimeout.gate.spec.ts` trava. Comando estourado tem resultado DESCONHECIDO: pode ser aplicado depois.
 */
@injectable()
export class RedisHoldStore implements HoldStore {
  private readonly redis = criarConexaoRedis("hold", {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    esperaMaximaMs: 2_000,
    commandTimeout: PRAZO_COMANDO_HOLD_MS,
    socketTimeout: PRAZO_SOCKET_HOLD_MS
  });

  async tentarSegurar(chave: string, segredo: string, ttlMs: number): Promise<boolean> {
    try {
      const r = await this.rodar(() => this.redis.set(chave, segredo, "PX", ttlMs, "NX"));
      return r === "OK";
    } catch (erro) {
      // core/0025 (D8): o SET pode ter sido aplicado — ou sê-lo quando o Redis responder — e ninguém saberia do
      // segredo: um hold/trava/marca fantasma até o TTL. O compare-and-delete vai logo atrás, na MESMA conexão, e chega
      // depois dele; sem fantasma, não faz nada. Sem `await`: a resposta não espera. `Promise.resolve` para que um
      // retorno estranho nunca troque o erro que sobe.
      if (erro instanceof RedisIndisponivel) {
        Promise.resolve(this.redis.eval(SCRIPT_LIBERAR, 1, chave, segredo)).catch(() => undefined);
      }
      throw erro;
    }
  }

  async dono(chave: string): Promise<string | null> {
    return this.rodar(() => this.redis.get(chave));
  }

  async liberar(chave: string, segredo: string): Promise<boolean> {
    // Compare-and-delete atômico: só apaga se ainda somos o dono (evita apagar o hold de
    // outro pedido que pegou a chave após o nosso expirar). 1 = apagou; 0 = não era mais nosso.
    const r = await this.rodar(() => this.redis.eval(SCRIPT_LIBERAR, 1, chave, segredo));
    return Number(r) === 1;
  }

  async prolongar(chave: string, segredo: string, ttlMs: number): Promise<boolean> {
    const r = await this.rodar(() => this.redis.eval(SCRIPT_PROLONGAR, 1, chave, segredo, ttlMs));
    return Number(r) === 1;
  }

  async incrementarPorIp(chaveIp: string, ttlMs: number, incremento = 1): Promise<number> {
    // 0023 (D2c): INCRBY + PEXPIRE num script só. Antes eram dois comandos, e uma queda de
    // conexão entre eles deixava a chave SEM PRAZO — o teto virava bloqueio permanente. `PTTL < 0`
    // cobre a chave nova (-1 logo depois do INCRBY) e CONSERTA uma chave antiga que tenha ficado
    // sem prazo; quem já tem prazo não é renovado (a janela continua fixa).
    const n = await this.rodar(() => this.redis.eval(SCRIPT_INCREMENTAR, 1, chaveIp, incremento, ttlMs));
    return Number(n);
  }

  async devolver(chave: string): Promise<void> {
    await this.rodar(() => this.redis.eval(SCRIPT_DEVOLVER, 1, chave));
  }

  async incrementarNaJanela(chave: string, ttlMs: number, incremento: number): Promise<{ n: number; janela: number }> {
    const r = (await this.rodar(() =>
      this.redis.eval(SCRIPT_INCREMENTAR_NA_JANELA, 1, chave, incremento, ttlMs)
    )) as [number | string, number | string];
    return { n: Number(r[0]), janela: Number(r[1]) };
  }

  async devolverNaJanela(chave: string, quantidade: number, janela: number): Promise<void> {
    await this.rodar(() => this.redis.eval(SCRIPT_DEVOLVER_NA_JANELA, 1, chave, quantidade, janela));
  }

  private async rodar<T>(comando: () => Promise<T>): Promise<T> {
    try {
      return await comando();
    } catch (erro) {
      throw ehRedisIndisponivel(erro) ? new RedisIndisponivel(erro) : erro;
    }
  }
}

const SCRIPT_LIBERAR = `
if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end
`;

// 0029: compare-and-PEXPIRE — só quem é dono muda o prazo.
const SCRIPT_PROLONGAR = `
if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end
`;

const SCRIPT_INCREMENTAR = `
local n = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return n
`;

// Piso zero e sem criar a chave: devolver a um contador que expirou não vira crédito.
const SCRIPT_DEVOLVER = `
local v = tonumber(redis.call('GET', KEYS[1]) or '0')
if v > 0 then redis.call('DECR', KEYS[1]) end
return 0
`;

// 0036: o instante absoluto em que a chave expira, no relógio do Redis (`TIME` + `PTTL`). Estável entre chamadas: o
// Redis guarda a expiração como instante absoluto, e um salto do relógio dele move `TIME` e `PTTL` juntos.
const FIM_DA_JANELA = `
local t = redis.call('TIME')
local fim = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000) + redis.call('PTTL', KEYS[1])
`;

// O mesmo incremento atômico do SCRIPT_INCREMENTAR, devolvendo também a janela.
const SCRIPT_INCREMENTAR_NA_JANELA = `
local n = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
${FIM_DA_JANELA}
return { n, fim }
`;

// Desconta min(quantidade, valor) num comando só, e só na MESMA janela (±1 s). Sem criar a chave, sem mexer no prazo.
const SCRIPT_DEVOLVER_NA_JANELA = `
local v = tonumber(redis.call('GET', KEYS[1]) or '0')
if v <= 0 then return 0 end
${FIM_DA_JANELA}
if math.abs(fim - tonumber(ARGV[2])) > 1000 then return 0 end
redis.call('DECRBY', KEYS[1], math.min(v, tonumber(ARGV[1])))
return 1
`;
