import Redis, { ReplyError, type RedisOptions } from "ioredis";
// Caminho interno do ioredis (sem `exports` no pacote): o teste do store usa a classe REAL, e uma mudança quebra o build.
import { MaxRetriesPerRequestError } from "ioredis/built/errors";
import type { Queue } from "bullmq";
import { env } from "../../../env";
import { registroDoProcesso } from "../desligamento/registro";

/**
 * Fábrica ÚNICA de conexões ioredis da api.
 *
 * ## Por que existe
 *
 * "A api sobe sem Redis" é cenário suportado (dev offline, túnel caído). Só que o ioredis,
 * sozinho, tenta reconectar a cada ≤2s para sempre, e o BullMQ imprime cada falha com
 * `console.error` quando o Worker/Queue não tem listener de `error` — o log vira uma cascata de
 * `ECONNREFUSED` que esconde tudo o que importa.
 *
 * A resposta não é desistir de reconectar (o Redis pode voltar, e aí tudo tem de voltar junto
 * sem restart). É:
 *
 * 1. **backoff exponencial** até um teto (30s por padrão) — ninguém martela a porta;
 * 2. **log só na MUDANÇA de estado**: um aviso quando cai, uma linha quando volta. Erros de
 *    conexão repetidos durante a mesma queda são engolidos; qualquer outro erro passa.
 */

const CODIGOS_DE_CONEXAO = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "EAI_AGAIN",
  "EPIPE"
]);

/** O erro é "não consegui falar com o Redis" (e não um erro de comando/negócio)? */
export function ehErroDeConexao(erro: unknown): boolean {
  if (!(erro instanceof Error)) return false;
  const codigo = (erro as NodeJS.ErrnoException).code;
  if (codigo && CODIGOS_DE_CONEXAO.has(codigo)) return true;
  // `AggregateError` do happy-eyeballs (::1 e 127.0.0.1) às vezes vem sem `code` no topo.
  if (erro instanceof AggregateError) return erro.errors.some(ehErroDeConexao);
  return /Connection is closed|connect ECONNREFUSED/.test(erro.message);
}

/**
 * O Redis não respondeu: conexão recusada ou caída, ou o pedido esgotou as tentativas (agendamento/0036, #173); ou não
 * respondeu a tempo, ou respondeu "agora não" (core/0025, #174/#180). Um `ReplyError` de comando ou um bug nosso nunca
 * vira isto. O `errorHandler` responde `503`.
 */
export class RedisIndisponivel extends Error {
  constructor(causa: unknown) {
    super(`Redis indisponível: ${causa instanceof Error ? causa.message : String(causa)}`, { cause: causa });
    this.name = "RedisIndisponivel";
  }
}

function semCodigo(erro: Error): boolean {
  return (erro as NodeJS.ErrnoException).code === undefined;
}

/**
 * core/0025 (D4a): o comando estourou o `commandTimeout` (`ioredis/built/Command.js` — `Error` puro, sem `code`). O
 * resultado é DESCONHECIDO: o comando segue na fila do ioredis e pode ser aplicado quando o Redis responder.
 * Mensagem e `code` são testados ANTES do `instanceof ReplyError` (specs que mockam o "ioredis" sem o export não chegam
 * a lê-lo). O texto é travado por um teste que gera o erro com a classe `Command` real.
 */
export function ehComandoSemResposta(erro: unknown): boolean {
  return (
    erro instanceof Error && erro.message === "Command timed out" && semCodigo(erro) && !(erro instanceof ReplyError)
  );
}

/** core/0025 (D4c, D11): o `socketTimeout` destruiu o stream — nenhum dado com comando pendente (rede zumbi). */
export function ehSocketSemResposta(erro: unknown): boolean {
  return erro instanceof Error && semCodigo(erro) && erro.message.startsWith("Socket timeout. Expecting data");
}

/**
 * core/0025 (D4b, #180): o Redis respondeu "agora não" — carregando o dataset, réplica somente-leitura, mestre fora.
 * `BUSY` fica de fora de propósito: um script NOSSO em laço faria os outros receberem `BUSY`, e um `503` esconderia o
 * bug. `NOSCRIPT`, `WRONGTYPE`, `ERR`, `OOM` e `NOREPLICAS` também seguem `500`.
 */
const RESPOSTAS_PASSAGEIRAS = /^(LOADING|READONLY|MASTERDOWN) /;

export function ehRespostaPassageira(erro: unknown): boolean {
  return erro instanceof ReplyError && RESPOSTAS_PASSAGEIRAS.test((erro as Error).message);
}

/**
 * O erro é "o Redis não respondeu"? Além dos de conexão, o `MaxRetriesPerRequestError` — é ele que um comando recebe com
 * o Redis fora desde o início (medido na 0036: ~1 s com `maxRetriesPerRequest: 1`), e ele vem SEM `code`. Desde a
 * core/0025, também o prazo estourado (do comando ou do socket) e as respostas passageiras.
 * Não mexe no `ehErroDeConexao`.
 */
export function ehRedisIndisponivel(erro: unknown): boolean {
  return (
    erro instanceof MaxRetriesPerRequestError ||
    ehErroDeConexao(erro) ||
    ehComandoSemResposta(erro) ||
    ehSocketSemResposta(erro) ||
    ehRespostaPassageira(erro)
  );
}

/**
 * O que a sentinela trata como "caiu": a queda de conexão e, desde a core/0025 (D5), o prazo estourado que o ioredis
 * emite no `error` — a checagem de prontidão (INFO) estourada e o `socketTimeout`. Sem isso, um Redis pendurado
 * imprimiria um `console.error` a cada ciclo de reconexão.
 */
function caiu(erro: unknown): boolean {
  return ehErroDeConexao(erro) || ehComandoSemResposta(erro) || ehSocketSemResposta(erro);
}

/**
 * Modo `encerrando` (core/0024, D6). Ligado no pedido de desligamento: a partir daí, fechar as conexões gera
 * `Connection is closed` e afins em todo canto — erro de conexão passa a ser esperado e é engolido por todas as
 * sentinelas. Erro de outro tipo continua saindo.
 */
let encerrando = false;

/** Liga o modo `encerrando`. Chamado pela rotina de desligamento antes de fechar qualquer coisa. */
export function entrarEmEncerramento(): void {
  encerrando = true;
}

/** O processo está desligando? Para quem loga erro do Redis fora da sentinela (ex.: o `registro.then` dos repetíveis). */
export function estaEncerrando(): boolean {
  return encerrando;
}

/** Só para testes: a flag vive no módulo e vazaria entre testes do mesmo arquivo. */
export function sairDoEncerramentoParaTestes(): void {
  encerrando = false;
}

/**
 * Estado de disponibilidade de UM rótulo (ex.: "notificacoes"). Compartilhado entre a conexão
 * e os Workers/Queues que andam sobre ela — o BullMQ duplica a conexão para o cliente
 * bloqueante e reporta a queda pelos dois lados; sem estado comum, cada queda sairia dobrada.
 */
class Sentinela {
  private fora = false;

  constructor(private readonly rotulo: string) {}

  falhou(erro: unknown): void {
    if (encerrando && caiu(erro)) return;
    if (!caiu(erro)) {
      console.error(`[redis:${this.rotulo}]`, erro);
      return;
    }
    if (this.fora) return;
    this.fora = true;
    console.warn(
      `[redis:${this.rotulo}] ⚠️  Redis indisponível (${descrever(erro)}). ` +
        "Tentando reconectar em segundo plano, com espera crescente — sem mais avisos até voltar."
    );
  }

  voltou(): void {
    if (!this.fora) return;
    this.fora = false;
    console.log(`[redis:${this.rotulo}] ✅ Redis de volta.`);
  }
}

const sentinelas = new Map<string, Sentinela>();

function sentinela(rotulo: string): Sentinela {
  let s = sentinelas.get(rotulo);
  if (!s) {
    s = new Sentinela(rotulo);
    sentinelas.set(rotulo, s);
  }
  return s;
}

function descrever(erro: unknown): string {
  if (erro instanceof AggregateError && erro.errors[0] instanceof Error) {
    return descrever(erro.errors[0]);
  }
  return erro instanceof Error ? erro.message : String(erro);
}

export interface OpcoesConexaoRedis extends RedisOptions {
  /** Teto da espera entre tentativas de reconexão. */
  esperaMaximaMs?: number;
}

/**
 * Cria uma conexão ioredis sobre `REDIS_URL` com backoff exponencial e log por mudança de
 * estado. `rotulo` agrupa os avisos (uma conexão e os Workers sobre ela usam o mesmo).
 */
export function criarConexaoRedis(rotulo: string, opcoes: OpcoesConexaoRedis = {}): Redis {
  const { esperaMaximaMs = 30_000, ...resto } = opcoes;
  const s = sentinela(rotulo);

  const conexao = new Redis(env.REDIS_URL, {
    // 1s, 2s, 4s, … até o teto. Nunca `null`: desistir exigiria restart quando o Redis voltar.
    retryStrategy: (tentativa) => Math.min(1000 * 2 ** (tentativa - 1), esperaMaximaMs),
    ...resto
  });

  // Sem listener, o ioredis imprime "[ioredis] Unhandled error event" a cada tentativa.
  conexao.on("error", (erro) => s.falhou(erro));
  conexao.on("ready", () => s.voltou());

  // core/0024: toda conexão da api é fechada no desligamento (inclusive a do hold).
  registroDoProcesso.registrarConexao(rotulo, conexao);

  return conexao;
}

/**
 * Pendura no Worker/Queue do BullMQ o listener de `error` que ele exige — sem ele o BullMQ faz
 * `console.error` de cada falha de reconexão. Erros de conexão caem na sentinela do rótulo;
 * o resto é logado normalmente.
 */
export function vigiarErrosRedis(
  emissor: { on(evento: "error", ouvinte: (erro: Error) => void): unknown },
  rotulo: string
): void {
  const s = sentinela(rotulo);
  emissor.on("error", (erro) => s.falhou(erro));
}

/**
 * Vigia uma `Queue` do BullMQ (sentinela do rótulo, como o `vigiarErrosRedis`) e a registra para o desligamento
 * (core/0024). Toda `new Queue(` da api passa por aqui — o `desligamento.gate.spec.ts` trava.
 */
export function vigiarFila(fila: Queue, rotulo: string): void {
  vigiarErrosRedis(fila, rotulo);
  registroDoProcesso.registrarFila(rotulo, fila);
}

/**
 * Espera a conexão ficar `ready` por até `ms`. Não lança: devolve se conseguiu. Usado no
 * arranque para decidir o aviso sem pendurar o boot numa fila que espera o Redis para sempre.
 */
export function aguardarRedis(conexao: Redis, ms: number): Promise<boolean> {
  if (conexao.status === "ready") return Promise.resolve(true);
  return new Promise((resolve) => {
    const pronto = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      conexao.off("ready", pronto);
      resolve(false);
    }, ms);
    conexao.once("ready", pronto);
  });
}
