import "reflect-metadata";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { ServerResponse } from "node:http";
import { MAX_ENVIOS_REDEFINICAO, SEGUNDOS_ENTRE_ENVIOS } from "@aurea/contracts";

/**
 * Teste HTTP da SUPERFÍCIE PÚBLICA da recuperação de senha (0007), exercendo a cadeia REAL
 * `rate-limit → zod → serviço`. Duas rotas anônimas, e o que cada bloco trava:
 *
 * - `POST /auth/senha/esquecida` — **202 idêntico em todo desfecho** (a decisão do Augusto
 *   sobre enumeração) e — o que é fácil esquecer — **idêntico também no tempo**: a resposta
 *   não espera o envio (ajuste A3 do `invariantes-guard` da 0007) nem, desde a core/0029,
 *   consulta nenhuma — o trabalho inteiro roda numa tarefa depois dela. Por isso os casos
 *   negativos ESPERAM a tarefa antes de afirmar: sem isso, "nada foi gravado" passaria no vazio;
 * - `POST /auth/senha/redefinir` — **nunca** emite sessão (precedente A2 da 0006), token de
 *   uso único, e a política de senha da 0006 valendo INTEIRA, incluindo a regra de contexto
 *   que só o servidor consegue aplicar.
 */
const { prismaMock } = vi.hoisted(() => {
  const tx = {
    tokenRedefinicaoSenha: { deleteMany: vi.fn() },
    user: { update: vi.fn() }
  };
  return {
    prismaMock: {
      __tx: tx,
      user: { findUnique: vi.fn(), findFirst: vi.fn() },
      tokenRedefinicaoSenha: {
        findUnique: vi.fn(),
        deleteMany: vi.fn(),
        updateMany: vi.fn(),
        create: vi.fn()
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      $transaction: vi.fn(async (cb: (t: typeof tx) => any) => cb(tx))
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

/**
 * Montador do aviso de senha alterada (core/0021) com uma chave para LANÇAR — prova que um erro
 * síncrono do aviso não vira 500 depois do commit (ajuste A3 do `invariantes-guard` da 0021).
 */
const montador = vi.hoisted(() => ({ explodir: false }));
vi.mock("./emails/montarEmailSenhaAlterada", async (original) => {
  const real = await original<typeof import("./emails/montarEmailSenhaAlterada")>();
  return {
    ...real,
    montarEmailSenhaAlterada: (...args: Parameters<typeof real.montarEmailSenhaAlterada>) => {
      if (montador.explodir) throw new Error("montador quebrado");
      return real.montarEmailSenhaAlterada(...args);
    }
  };
});

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaAvisosContaMemoria } from "../avisos/FilaAvisosContaMemoria";
import { ProcessarAvisoContaService } from "../avisos/ProcessarAvisoContaService";
import type {
  CanalNotificacao,
  ConteudoNotificacao
} from "../../shared/infra/email/CanalNotificacao";

const enviados: Array<{ destino: string; conteudo: ConteudoNotificacao }> = [];

/**
 * Canal fake com uma trava opcional. A trava existe para um teste só — o que prova que a
 * resposta HTTP **não espera** o envio — e é a única forma de afirmar isso sem cronometrar.
 */
let segurarEnvio = false;
let falharEnvio = false;
let liberar: (() => void) | null = null;
/** Envios em curso no canal — o `afterEach` espera zerar (o aviso da 0021 é destacado). */
let emCurso = 0;

const canalFake: CanalNotificacao = {
  tipo: "email",
  enviar: async (destino, conteudo) => {
    emCurso += 1;
    try {
      if (segurarEnvio) {
        await new Promise<void>((resolve) => {
          liberar = resolve;
        });
      }
      if (falharEnvio) {
        throw new Error("SMTP fora do ar");
      }
      enviados.push({ destino, conteudo });
    } finally {
      emCurso -= 1;
    }
  }
};
container.registerInstance("CanalNotificacao", canalFake);
container.registerInstance("HoldStore", new HoldStoreMemoria());
// core/0037: o aviso de senha alterada passa pela fila; aqui o fake faz o papel do worker, na hora.
container.registerInstance(
  "FilaAvisosConta",
  new FilaAvisosContaMemoria((job) => container.resolve(ProcessarAvisoContaService).execute(job))
);

import { EnviarEmailService } from "../../shared/infra/email/EnviarEmailService";
import { RedisIndisponivel } from "../../shared/infra/redis/conexaoRedis";
import { CONCORRENCIA_POS_RESPOSTA } from "../../shared/infra/posResposta/tarefasPosResposta";
import { createApp } from "../../app";
import { reiniciarLimitadoresAuthParaTestes } from "./http/authRateLimiter";
import { tarefasRedefinicao } from "./services/SolicitarRedefinicaoSenhaService";

const app = createApp();

const EMAIL = "ze@barbearia.com";
const SENHA_NOVA = "cavalo bateria grampo";

const USER = {
  id: "u1",
  nome: "José da Silva",
  email: EMAIL,
  tenantId: "t1",
  senhaHash: "$2a$10$hashfalsohashfalsohashfalso"
};

const TOKEN_ROW = {
  id: "tk1",
  userId: "u1",
  tenantId: "t1",
  tokenHash: "irrelevante-o-servico-recalcula",
  expiraEm: new Date(Date.now() + 60 * 60 * 1000),
  envios: 1,
  ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000),
  criadoEm: new Date(),
  // ⚠️ `status` é OBRIGATÓRIO no fixture desde a 0008: o `RedefinirSenhaService` recusa reset de
  // tenant não-ativo (item #45), e a checagem é allowlist (`!== "ativo"`). Sem este campo, o
  // `undefined` cai na recusa e ~10 testes deste arquivo passam a receber 403 — todos pela mesma
  // causa e nenhum deles falando de suspensão. Achado CR2 do `critique.md` da 0008.
  user: {
    ...USER,
    tenant: { id: "t1", nome: "Barbearia do Zé", slug: "barbearia-do-ze", status: "ativo" }
  }
};

/**
 * A linha de antes, para os casos "com linha" (core/0031). ⚠️ Todo mock da leitura do token leva `tokenHash`: sem ele,
 * o `where` da rotação recebe `tokenHash: undefined`, que o Prisma IGNORA — a guarda some e os testes seguiriam verdes.
 */
const ANTERIOR = {
  tokenHash: "hash-do-link-anterior",
  expiraEm: new Date(Date.now() + 30 * 60 * 1000)
};

/** Extrai o token do link que foi para o e-mail — o único lugar onde ele existe em claro. */
function tokenDoUltimoEmail(): string {
  const texto = enviados.at(-1)!.conteudo.texto;
  return decodeURIComponent(/token=([^\s&]+)/.exec(texto)![1]!);
}

function contaExiste() {
  prismaMock.user.findUnique.mockResolvedValue(USER);
  prismaMock.tokenRedefinicaoSenha.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);
  prismaMock.tokenRedefinicaoSenha.create.mockResolvedValue(TOKEN_ROW);
  prismaMock.tokenRedefinicaoSenha.updateMany.mockResolvedValue({ count: 1 });
}

function contaNaoExiste() {
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.tokenRedefinicaoSenha.deleteMany.mockResolvedValue({ count: 0 });
}

function redefinicaoFeliz() {
  prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(TOKEN_ROW);
  prismaMock.__tx.tokenRedefinicaoSenha.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.__tx.user.update.mockResolvedValue(USER);
}

/** Os limitadores são singletons de módulo com contador em memória — ver `onboarding.http.spec.ts`. */
async function zerarLimitadores() {
  // core/0026: a chave é o GRUPO do IP e cada limitador tem o agregado do /56 — zerar pelo endereço não basta.
  await reiniciarLimitadoresAuthParaTestes();
}

/** Estoura a janela do teto por destino (NOTIF_DESTINO_LIMITE default = 5): o envio seguinte devolve `"throttle"`. */
function queimarTetoPorDestino() {
  const store = new HoldStoreMemoria();
  container.registerInstance("HoldStore", store);
  for (let i = 0; i < 6; i++) void store.incrementarPorIp(`email:core:destino:${EMAIL}`, 60_000);
}

/** O erro de unicidade do Prisma, no formato do Postgres (alvo como array de colunas). */
function p2002(alvo: string[] | string) {
  return Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target: alvo } });
}

/** Contador novo por caso: senão o teto por destino acopla os testes entre si. */
function zerarTetoPorDestino() {
  container.registerInstance("HoldStore", new HoldStoreMemoria());
}

/** O envio é destacado da resposta, então o teste espera por ele explicitamente. */
async function aguardarEnvio(n = 1) {
  await vi.waitFor(() => expect(enviados).toHaveLength(n));
}

/**
 * Desde a core/0021 a redefinição bem-sucedida dispara o aviso "sua senha foi alterada", DESTACADO
 * da resposta. Sem esperar, ele cairia no `enviados` do teste seguinte (achado CR5 da crítica).
 */
afterEach(async () => {
  liberar?.();
  await new Promise((r) => setTimeout(r, 0));
  await vi.waitFor(() => expect(emCurso).toBe(0));
  montador.explodir = false;
});

beforeEach(async () => {
  // core/0029: o trabalho do pedido roda depois da resposta. O de um caso que não esperou não pode cair nos mocks do
  // seguinte. Teto de tempo porque alguns casos penduram a tarefa de propósito.
  await Promise.race([tarefasRedefinicao.aguardarParaTestes(), new Promise((r) => setTimeout(r, 1000))]);
  tarefasRedefinicao.reiniciarParaTestes();
  vi.clearAllMocks();
  enviados.length = 0;
  segurarEnvio = false;
  falharEnvio = false;
  liberar = null;
  contaExiste();
  redefinicaoFeliz();
  // core/0037: o worker do aviso relê a conta por `{ id, tenantId }`.
  prismaMock.user.findFirst.mockImplementation(async ({ where }: { where: { id: string; tenantId: string } }) =>
    where.id === USER.id && where.tenantId === USER.tenantId ? { nome: USER.nome, email: USER.email } : null
  );
  zerarTetoPorDestino();
  await zerarLimitadores();
});

describe("POST /auth/senha/esquecida — não enumera, nem pelo corpo nem pelo relógio", () => {
  it("202 e manda o link quando a conta existe", async () => {
    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });

    expect(res.status).toBe(202);
    await aguardarEnvio();
    expect(enviados[0]!.destino).toBe(EMAIL);
    expect(enviados[0]!.conteudo.texto).toContain("/redefinir-senha?token=");
  });

  /**
   * ⚠️ A TRAVA CENTRAL da decisão sobre enumeração. Se alguém introduzir um 404 para
   * "não existe" ou um 429 para "estourou o limite", este teste cai.
   */
  it("resposta IDÊNTICA (status e corpo) para conta que existe e conta que não existe", async () => {
    const comConta = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await aguardarEnvio();

    vi.clearAllMocks();
    enviados.length = 0;
    contaNaoExiste();
    const semConta = await request(app)
      .post("/auth/senha/esquecida")
      .send({ email: "ninguem@lugar-nenhum.com" });

    expect(semConta.status).toBe(comConta.status);
    expect(semConta.body).toEqual(comConta.body);
    expect(semConta.status).toBe(202);
  });

  it("sem conta: NADA é gravado e NENHUM e-mail sai", async () => {
    contaNaoExiste();

    const res = await request(app)
      .post("/auth/senha/esquecida")
      .send({ email: "ninguem@lugar-nenhum.com" });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(res.status).toBe(202);
    // A tarefa rodou (sem isto, as negativas abaixo passariam no vazio)…
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(1);
    // …e parou na leitura do User.
    expect(prismaMock.tokenRedefinicaoSenha.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.tokenRedefinicaoSenha.create).not.toHaveBeenCalled();
    expect(prismaMock.tokenRedefinicaoSenha.updateMany).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
  });

  /**
   * ⚠️ O TESTE DO AJUSTE A3, e o único que pega o erro que importa aqui.
   *
   * Se o serviço voltar a fazer `await` no envio, o corpo e o status continuam idênticos —
   * a suíte inteira segue verde — mas o caminho "tem conta" passa a demorar o round-trip do
   * SMTP contra ~1ms do caminho "não tem conta". Duas a três ordens de grandeza: o relógio
   * desfaz a decisão do 202 sem nenhum teste reclamar. Este aqui reclama.
   */
  it("RESPONDE ANTES do envio terminar — senão o tempo denuncia quem tem conta", async () => {
    segurarEnvio = true;

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });

    // A resposta chegou com o canal ainda travado dentro do `enviar`.
    expect(res.status).toBe(202);
    expect(enviados).toHaveLength(0);

    // Desde a core/0029 o envio só começa depois da tarefa (limpeza, leituras, escrita): espera ele chegar ao canal (C5).
    await vi.waitFor(() => expect(liberar).not.toBeNull());
    liberar!();
    await aguardarEnvio();
  });

  /**
   * Falha de envio **não propaga**, e o motivo é o mesmo do resto do bloco: propagar seria a
   * enumeração por outra porta. Um 500 só aconteceria para endereços COM conta — o caminho
   * "sem conta" nem chega a tentar enviar.
   */
  it("transporte quebrado: ainda 202, e o erro não escapa nem derruba o processo", async () => {
    falharEnvio = true;
    const rejeicoes: unknown[] = [];
    const onRejeicao = (e: unknown) => rejeicoes.push(e);
    process.on("unhandledRejection", onRejeicao);

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});

    // Dá tempo de a promessa destacada rejeitar e o `.catch` engolir. Sem o `.catch`, isto
    // seria uma unhandledRejection — que no Node derruba o processo.
    await new Promise((r) => setTimeout(r, 30));
    expect(rejeicoes).toHaveLength(0);
    process.off("unhandledRejection", onRejeicao);
  });

  it("o teto por conta impede o envio, e a resposta continua 202", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
      ...ANTERIOR,
      envios: MAX_ENVIOS_REDEFINICAO,
      ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
    });

    const envio = vi.spyOn(EnviarEmailService.prototype, "execute");
    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(prismaMock.tokenRedefinicaoSenha.findUnique).toHaveBeenCalledTimes(1);
    // O teto vem ANTES da escrita e do envio: um pedido barrado não toca o contador por destino da vítima.
    expect(prismaMock.tokenRedefinicaoSenha.updateMany).not.toHaveBeenCalled();
    expect(envio).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
    envio.mockRestore();
  });

  it("o intervalo mínimo entre envios vale, e a resposta continua 202", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
      ...ANTERIOR,
      envios: 1,
      ultimoEnvioEm: new Date(Date.now() - (SEGUNDOS_ENTRE_ENVIOS - 5) * 1000)
    });
    const envio = vi.spyOn(EnviarEmailService.prototype, "execute");

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(res.status).toBe(202);
    expect(prismaMock.tokenRedefinicaoSenha.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.tokenRedefinicaoSenha.updateMany).not.toHaveBeenCalled();
    expect(envio).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
    envio.mockRestore();
  });

  /**
   * O teto por destino pode ter sido consumido por um TERCEIRO atacando este endereço.
   * Responder diferente contaria a quem ataca que ele acertou o alvo.
   */
  it("teto por DESTINO estourado: nenhum e-mail sai, e a resposta continua 202", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null); // primeiro pedido: ramo de criação
    const store = new HoldStoreMemoria();
    container.registerInstance("HoldStore", store);
    // Queima a janela do destino (NOTIF_DESTINO_LIMITE default = 5).
    for (let i = 0; i < 6; i++) {
      await store.incrementarPorIp(`email:core:destino:${EMAIL}`, 60_000);
    }

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });

    expect(res.status).toBe(202);
    await tarefasRedefinicao.aguardarParaTestes();
    expect(prismaMock.tokenRedefinicaoSenha.create).toHaveBeenCalledTimes(1);
    expect(enviados).toHaveLength(0);
    // core/0031: o teto por destino segurou ⇒ a linha criada por este pedido é desfeita (o canal nem foi chamado).
    expect(prismaMock.tokenRedefinicaoSenha.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER.id, tokenHash: expect.any(String) }
    });
  });

  it("`envios` é INCREMENTADO no re-pedido, nunca recriado (achado A1 da 0006)", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
      ...ANTERIOR,
      envios: 1,
      ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
    });

    await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ envios: { increment: 1 } })
      })
    );
  });

  it("INVARIANTE 1: o tenantId gravado vem do usuário, não do corpo da requisição", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null); // primeiro pedido: ramo de criação
    await request(app)
      .post("/auth/senha/esquecida")
      .send({ email: EMAIL, tenantId: "tenant-do-atacante" });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(prismaMock.tokenRedefinicaoSenha.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tenantId: USER.tenantId })
      })
    );
  });

  it("400 com e-mail inválido (validação forte)", async () => {
    const res = await request(app).post("/auth/senha/esquecida").send({ email: "nao-e-email" });
    expect(res.status).toBe(400);
  });

  it("honeypot: `website` preenchido é rejeitado antes do serviço", async () => {
    const res = await request(app)
      .post("/auth/senha/esquecida")
      .send({ email: EMAIL, website: "bot" });

    expect(res.status).toBe(400);
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("o corpo da resposta não carrega o token nem dado da conta", async () => {
    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await aguardarEnvio();

    const corpo = JSON.stringify(res.body);
    expect(corpo).not.toContain(tokenDoUltimoEmail());
    expect(corpo).not.toContain(USER.nome);
    expect(res.body).toEqual({});
  });

  it("tem rate-limit por IP", async () => {
    for (let i = 0; i < 5; i++) {
      await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    }
    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });

    expect(res.status).toBe(429);
  });
});

/**
 * core/0029 (#198): até aqui a resposta esperava o banco — sem conta, limpeza + leitura do `User`; com conta, +a leitura
 * do token e, quando enviava, +o `upsert`. Corpo e status iguais, relógio não. Agora NADA roda antes do `202`: o serviço
 * só normaliza o e-mail e dispara a tarefa. Estes casos medem a ordem no SERVIDOR (o `end` da resposta contra cada
 * chamada ao Prisma e ao envio), sem cronometrar.
 */
describe("[core/0029 · #198] POST /auth/senha/esquecida — nada antes da resposta", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Nenhum argumento de nenhum `console.warn` cita o endereço, em caixa nenhuma. */
  function logSemEndereco() {
    const tudo = warn.mock.calls.flat().map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a)));
    for (const linha of tudo) expect(linha.toLowerCase()).not.toContain("barbearia");
  }

  /** Registra, em ordem, a resposta e cada chamada ao Prisma e ao envio. */
  function registrarOrdem(): string[] {
    const ordem: string[] = [];
    const espiar = (nome: string, fn: { getMockImplementation(): unknown; mockImplementation(f: unknown): unknown }) => {
      const original = fn.getMockImplementation() as ((...a: unknown[]) => unknown) | undefined;
      fn.mockImplementation((...a: unknown[]) => {
        ordem.push(nome);
        return original?.(...a);
      });
    };
    espiar("limpeza", prismaMock.tokenRedefinicaoSenha.deleteMany);
    espiar("user", prismaMock.user.findUnique);
    espiar("token", prismaMock.tokenRedefinicaoSenha.findUnique);
    espiar("criacao", prismaMock.tokenRedefinicaoSenha.create);
    espiar("rotacao", prismaMock.tokenRedefinicaoSenha.updateMany);
    vi.spyOn(EnviarEmailService.prototype, "execute").mockImplementation(async () => {
      ordem.push("envio");
      return "enviada";
    });
    const fim = ServerResponse.prototype.end;
    vi.spyOn(ServerResponse.prototype, "end").mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      ordem.push("resposta");
      return (fim as (...a: unknown[]) => ServerResponse).apply(this, args);
    });
    return ordem;
  }

  const RAMOS: Array<[string, () => void, string[]]> = [
    ["sem conta", () => contaNaoExiste(), ["resposta", "limpeza", "user"]],
    [
      "conta no intervalo",
      () =>
        prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
          ...ANTERIOR,
          envios: 1,
          ultimoEnvioEm: new Date(Date.now() - (SEGUNDOS_ENTRE_ENVIOS - 5) * 1000)
        }),
      ["resposta", "limpeza", "user", "token"]
    ],
    [
      "conta no teto",
      () =>
        prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
          ...ANTERIOR,
          envios: MAX_ENVIOS_REDEFINICAO,
          ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
        }),
      ["resposta", "limpeza", "user", "token"]
    ],
    [
      "conta que cria",
      () => prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null),
      ["resposta", "limpeza", "user", "token", "criacao", "envio"]
    ],
    [
      "conta que rotaciona",
      () =>
        prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
          ...ANTERIOR,
          envios: 1,
          ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
        }),
      ["resposta", "limpeza", "user", "token", "rotacao", "envio"]
    ]
  ];

  it.each(RAMOS)("%s: a resposta sai antes de QUALQUER consulta e do envio", async (_nome, preparar, esperado) => {
    preparar();
    const ordem = registrarOrdem();

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(res.status).toBe(202);
    expect(ordem).toEqual(esperado);
  });

  /** Status, corpo e o CONJUNTO de cabeçalhos — os valores do `RateLimit-*` e da data variam pelo contador e pelo relógio. */
  function forma(res: request.Response) {
    return { status: res.status, corpo: res.body, cabecalhos: Object.keys(res.headers).sort() };
  }

  it("resposta idêntica em todo desfecho: sem conta, envia, intervalo, teto, Redis fora, escrita e limpeza falhando, throttle, SMTP, corrida", async () => {
    const cenarios: Array<[string, () => void]> = [
      ["sem conta", () => contaNaoExiste()],
      ["envia", () => undefined],
      [
        "intervalo",
        () =>
          prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({ ...ANTERIOR, envios: 1, ultimoEnvioEm: new Date() })
      ],
      [
        "teto",
        () =>
          prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
            ...ANTERIOR,
            envios: MAX_ENVIOS_REDEFINICAO,
            ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
          })
      ],
      [
        "Redis fora",
        () => {
          const holdFora = new HoldStoreMemoria();
          vi.spyOn(holdFora, "incrementarPorIp").mockRejectedValue(
            new RedisIndisponivel(new Error("Connection is closed."))
          );
          container.registerInstance("HoldStore", holdFora);
        }
      ],
      ["criação falhando", () => prismaMock.tokenRedefinicaoSenha.create.mockRejectedValue(new Error("deadlock"))],
      [
        "rotação falhando",
        () => {
          prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
            ...ANTERIOR,
            envios: 1,
            ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
          });
          prismaMock.tokenRedefinicaoSenha.updateMany.mockRejectedValue(new Error("deadlock"));
        }
      ],
      // core/0031: o desfazer e as corridas também não mudam a resposta.
      ["throttle (desfaz)", () => queimarTetoPorDestino()],
      ["SMTP recusando (desfaz)", () => vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("550"))],
      ["P2002 na criação", () => prismaMock.tokenRedefinicaoSenha.create.mockRejectedValue(p2002(["userId"]))],
      [
        "rotação perdida (count 0)",
        () => {
          prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
            ...ANTERIOR,
            envios: 1,
            ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000)
          });
          prismaMock.tokenRedefinicaoSenha.updateMany.mockResolvedValue({ count: 0 });
        }
      ],
      ["limpeza falhando", () => prismaMock.tokenRedefinicaoSenha.deleteMany.mockRejectedValue(new Error("banco fora"))]
    ];

    const formas: Array<ReturnType<typeof forma>> = [];
    for (const [, preparar] of cenarios) {
      vi.clearAllMocks();
      contaExiste();
      zerarTetoPorDestino();
      await zerarLimitadores();
      preparar();
      formas.push(forma(await request(app).post("/auth/senha/esquecida").send({ email: EMAIL })));
      // A tarefa deste pedido lê os mocks: termina antes de o próximo cenário trocá-los (C11 da crítica).
      await tarefasRedefinicao.aguardarParaTestes();
    }

    for (const f of formas) expect(f).toEqual(formas[0]);
    expect(formas[0]).toEqual(expect.objectContaining({ status: 202, corpo: {} }));
    logSemEndereco();
  });

  it("banco falhando: 202 {}, e a falha vai ao log sem o endereço", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);
    prismaMock.tokenRedefinicaoSenha.create.mockRejectedValue(new Error("deadlock em ze@barbearia.com"));

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(warn).toHaveBeenCalledWith("[senha:redefinicao] falha", "Error: deadlock em <destino>");
    expect(enviados).toHaveLength(0);
    logSemEndereco();
  });

  it("SMTP recusando com o endereço na mensagem: log sem o endereço", async () => {
    vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("550 5.1.1 <ZE@BARBEARIA.COM>: Recipient address rejected"));

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();

    expect(res.status).toBe(202);
    expect(warn).toHaveBeenCalledWith("[senha:redefinicao] falha no envio", expect.stringContaining("<destino>"));
    logSemEndereco();
  });

  it(`freio: com ${CONCORRENCIA_POS_RESPOSTA} tarefas presas, o pedido seguinte responde 202 igual e espera sem consultar nada`, async () => {
    // Cada pedido fica preso no PRIMEIRO passo da tarefa (a limpeza): ocupa uma vaga e não sai dela (C1 da crítica).
    const presas: Array<() => void> = [];
    prismaMock.tokenRedefinicaoSenha.deleteMany.mockImplementation(
      () => new Promise((r) => presas.push(() => r({ count: 0 })))
    );
    for (let i = 0; i < CONCORRENCIA_POS_RESPOSTA; i++) {
      await zerarLimitadores();
      await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    }
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    expect(presas).toHaveLength(CONCORRENCIA_POS_RESPOSTA);
    const limpezasAntes = prismaMock.tokenRedefinicaoSenha.deleteMany.mock.calls.length;
    const leiturasAntes = prismaMock.user.findUnique.mock.calls.length;

    await zerarLimitadores();
    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(prismaMock.tokenRedefinicaoSenha.deleteMany.mock.calls.length).toBe(limpezasAntes);
    expect(prismaMock.user.findUnique.mock.calls.length).toBe(leiturasAntes);
    expect(tarefasRedefinicao.estado()).toEqual(expect.objectContaining({ naFila: 1, descartados: 0 }));

    // Uma vaga abre: o pedido que esperava roda (admitido, nunca descartado).
    presas[0]!();
    await vi.waitFor(() =>
      expect(prismaMock.tokenRedefinicaoSenha.deleteMany.mock.calls.length).toBe(limpezasAntes + 1)
    );
    presas.forEach((soltar) => soltar());
    await tarefasRedefinicao.aguardarParaTestes();
  });
});

/**
 * core/0031 (#201, #204) — o esqueci-senha desfaz quando o e-mail não sai e o teto por conta não cede à concorrência.
 *
 * O desfazer distingue se o envio GASTOU o teto por destino: `"throttle"` e `RedisIndisponivel` não gastam (devolvem
 * token, prazo e `envios`; no ramo de criação, apagam a linha); qualquer outro erro veio do canal e gasta (devolve só
 * token e prazo; no ramo de criação, a linha fica). Tudo depois da resposta e fora da vaga.
 */
describe("[core/0031 · #201, #204] POST /auth/senha/esquecida — desfazer e teto atômico", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const DEZ_MIN_ATRAS = () => new Date(Date.now() - 10 * 60 * 1000);

  function comLinha(envios = 1) {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
      ...ANTERIOR,
      envios,
      ultimoEnvioEm: DEZ_MIN_ATRAS()
    });
  }

  function semLinha() {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);
  }

  function redisFora() {
    const holdFora = new HoldStoreMemoria();
    vi.spyOn(holdFora, "incrementarPorIp").mockRejectedValue(new RedisIndisponivel(new Error("Connection is closed.")));
    container.registerInstance("HoldStore", holdFora);
  }

  async function pedir() {
    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await tarefasRedefinicao.aguardarParaTestes();
    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    return res;
  }

  /** O `tokenHash` que a rotação ou a criação gravou — o "novo", que o desfazer usa como filtro. */
  function hashNovo(): string {
    const rotacao = prismaMock.tokenRedefinicaoSenha.updateMany.mock.calls[0]?.[0] as
      | { data: { tokenHash: string } }
      | undefined;
    const criacao = prismaMock.tokenRedefinicaoSenha.create.mock.calls[0]?.[0] as
      | { data: { tokenHash: string } }
      | undefined;
    return (rotacao ?? criacao)!.data.tokenHash;
  }

  /** As chamadas de `deleteMany` do DESFAZER — o mock é o mesmo da limpeza, então separa pelo argumento. */
  function deletesDoDesfazer() {
    return prismaMock.tokenRedefinicaoSenha.deleteMany.mock.calls.filter(
      (c) => (c[0] as { where: Record<string, unknown> }).where.userId !== undefined
    );
  }

  function logSemEndereco() {
    const tudo = warn.mock.calls.flat().map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a)));
    for (const linha of tudo) expect(linha.toLowerCase()).not.toContain("barbearia");
  }

  describe("E6 — a rotação é um updateMany condicional", () => {
    it("o where leva userId, o tokenHash LIDO (string definida), envios < MAX e o intervalo", async () => {
      comLinha();
      const antes = Date.now();
      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(1);
      const { where, data } = prismaMock.tokenRedefinicaoSenha.updateMany.mock.calls[0]![0] as {
        where: { userId: string; tokenHash: unknown; envios: unknown; ultimoEnvioEm: { lte: Date } };
        data: Record<string, unknown>;
      };
      expect(where.userId).toBe(USER.id);
      // ⚠️ `undefined` aqui o Prisma ignoraria e a guarda sumiria.
      expect(where.tokenHash).toBe(ANTERIOR.tokenHash);
      expect(where.envios).toEqual({ lt: MAX_ENVIOS_REDEFINICAO });
      const limite = where.ultimoEnvioEm.lte.getTime();
      expect(limite).toBeGreaterThanOrEqual(antes - SEGUNDOS_ENTRE_ENVIOS * 1000);
      expect(limite).toBeLessThanOrEqual(Date.now() - SEGUNDOS_ENTRE_ENVIOS * 1000);
      expect(data).toEqual(
        expect.objectContaining({ envios: { increment: 1 }, ultimoEnvioEm: expect.any(Date) })
      );
      expect(data.tokenHash).not.toBe(ANTERIOR.tokenHash);
      expect(prismaMock.tokenRedefinicaoSenha.create).not.toHaveBeenCalled();
      expect(enviados).toHaveLength(1);
    });

    it("count 0 (outro pedido rotacionou, ou a linha sumiu): nenhum envio, nada a desfazer", async () => {
      comLinha();
      prismaMock.tokenRedefinicaoSenha.updateMany.mockResolvedValue({ count: 0 });
      const envio = vi.spyOn(EnviarEmailService.prototype, "execute");

      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(1);
      expect(envio).not.toHaveBeenCalled();
      expect(enviados).toHaveLength(0);
      expect(deletesDoDesfazer()).toHaveLength(0);
    });

    it("E8: dois pedidos simultâneos para a mesma conta ⇒ um e-mail só", async () => {
      comLinha();
      // O banco reavalia o WHERE do segundo UPDATE sobre a linha já rotacionada: o tokenHash lido não casa mais.
      prismaMock.tokenRedefinicaoSenha.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      const [a, b] = await Promise.all([
        request(app).post("/auth/senha/esquecida").send({ email: EMAIL }),
        request(app).post("/auth/senha/esquecida").send({ email: EMAIL })
      ]);
      await tarefasRedefinicao.aguardarParaTestes();

      expect(a.status).toBe(202);
      expect(b.status).toBe(202);
      expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(2);
      expect(enviados).toHaveLength(1);
    });
  });

  describe("E7 — a criação é separada", () => {
    it("P2002 em userId (outro pedido criou antes): sem envio, sem log de falha", async () => {
      semLinha();
      prismaMock.tokenRedefinicaoSenha.create.mockRejectedValue(p2002(["userId"]));

      await pedir();

      expect(enviados).toHaveLength(0);
      expect(warn).not.toHaveBeenCalled();
    });

    it("P2002 pelo nome do índice também é a corrida", async () => {
      semLinha();
      prismaMock.tokenRedefinicaoSenha.create.mockRejectedValue(p2002("TokenRedefinicaoSenha_userId_key"));

      await pedir();

      expect(enviados).toHaveLength(0);
      expect(warn).not.toHaveBeenCalled();
    });

    it("P2002 em tokenHash NÃO é a corrida: vai ao log `falha`, sem o endereço", async () => {
      semLinha();
      prismaMock.tokenRedefinicaoSenha.create.mockRejectedValue(p2002(["tokenHash"]));

      await pedir();

      expect(enviados).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith("[senha:redefinicao] falha", expect.any(String));
      logSemEndereco();
    });

    it("a criação grava envios 1 e o intervalo de agora, com o tenantId do User", async () => {
      semLinha();
      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: USER.id,
          tenantId: USER.tenantId,
          envios: 1,
          ultimoEnvioEm: expect.any(Date),
          tokenHash: expect.any(String),
          expiraEm: expect.any(Date)
        })
      });
      expect(enviados).toHaveLength(1);
    });
  });

  describe("E1–E5 — o e-mail não saiu ⇒ a linha volta", () => {
    it("E1: throttle com linha ⇒ token, prazo e envios de antes, filtrando pelo token NOVO", async () => {
      comLinha();
      queimarTetoPorDestino();

      await pedir();

      expect(enviados).toHaveLength(0);
      expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(2);
      expect(prismaMock.tokenRedefinicaoSenha.updateMany.mock.calls[1]![0]).toEqual({
        where: { userId: USER.id, tokenHash: hashNovo() },
        data: { tokenHash: ANTERIOR.tokenHash, expiraEm: ANTERIOR.expiraEm, envios: { decrement: 1 } }
      });
    });

    it("E1b: Redis fora com linha ⇒ o mesmo desfazer completo, log sem o endereço", async () => {
      comLinha();
      redisFora();

      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.updateMany.mock.calls[1]![0]).toEqual({
        where: { userId: USER.id, tokenHash: hashNovo() },
        data: { tokenHash: ANTERIOR.tokenHash, expiraEm: ANTERIOR.expiraEm, envios: { decrement: 1 } }
      });
      expect(warn).toHaveBeenCalledWith("[senha:redefinicao] falha no envio", expect.stringContaining("RedisIndisponivel"));
      logSemEndereco();
    });

    it("E2: SMTP recusando com linha ⇒ token e prazo de antes, mas o envios FICA somado", async () => {
      comLinha();
      vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("550 <ze@barbearia.com>: recusado"));

      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.updateMany.mock.calls[1]![0]).toEqual({
        where: { userId: USER.id, tokenHash: hashNovo() },
        data: { tokenHash: ANTERIOR.tokenHash, expiraEm: ANTERIOR.expiraEm }
      });
      expect(warn).toHaveBeenCalledWith("[senha:redefinicao] falha no envio", expect.stringContaining("<destino>"));
      logSemEndereco();
    });

    it("E3: throttle sem linha ⇒ a linha criada por este pedido é apagada, pelo token novo", async () => {
      semLinha();
      queimarTetoPorDestino();

      await pedir();

      expect(deletesDoDesfazer()).toEqual([[{ where: { userId: USER.id, tokenHash: hashNovo() } }]]);
      expect(prismaMock.tokenRedefinicaoSenha.updateMany).not.toHaveBeenCalled();
    });

    it("E3: Redis fora sem linha ⇒ também apaga", async () => {
      semLinha();
      redisFora();

      await pedir();

      expect(deletesDoDesfazer()).toEqual([[{ where: { userId: USER.id, tokenHash: hashNovo() } }]]);
    });

    it("E3: SMTP recusando sem linha ⇒ a linha FICA (envios 1 e o intervalo contam)", async () => {
      semLinha();
      vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("SMTP fora do ar"));

      await pedir();

      expect(deletesDoDesfazer()).toHaveLength(0);
      expect(prismaMock.tokenRedefinicaoSenha.updateMany).not.toHaveBeenCalled();
    });

    it("E3b: erro desconhecido do envio (nem throttle nem RedisIndisponivel) conta como destino gasto", async () => {
      comLinha();
      vi.spyOn(EnviarEmailService.prototype, "execute").mockRejectedValue(new TypeError("algo inesperado"));

      await pedir();

      const desfazer = prismaMock.tokenRedefinicaoSenha.updateMany.mock.calls[1]![0] as { data: object };
      expect(desfazer.data).not.toHaveProperty("envios");
    });

    it("E4: o desfazer não acha a linha com o token novo (outro pedido ou o uso mexeu): não faz mais nada", async () => {
      comLinha();
      queimarTetoPorDestino();
      prismaMock.tokenRedefinicaoSenha.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(2);
      expect(deletesDoDesfazer()).toHaveLength(0);
      expect(warn).not.toHaveBeenCalledWith("[senha:redefinicao] falha ao desfazer", expect.anything());
    });

    it("E5: desfazer falhando ⇒ um log `falha ao desfazer`, sem o endereço, sem segunda tentativa", async () => {
      comLinha();
      queimarTetoPorDestino();
      prismaMock.tokenRedefinicaoSenha.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockRejectedValueOnce(new Error("deadlock em ze@barbearia.com"));

      await pedir();

      expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(2);
      const falhas = warn.mock.calls.filter((c) => c[0] === "[senha:redefinicao] falha ao desfazer");
      expect(falhas).toEqual([["[senha:redefinicao] falha ao desfazer", "Error: deadlock em <destino>"]]);
      logSemEndereco();
    });
  });

  it("G1: envio que nunca termina não segura vaga — a rotação já aconteceu e emAndamento volta a 0", async () => {
    comLinha();
    segurarEnvio = true;

    await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await vi.waitFor(() => expect(liberar).not.toBeNull());

    expect(prismaMock.tokenRedefinicaoSenha.updateMany).toHaveBeenCalledTimes(1);
    expect(tarefasRedefinicao.estado().emAndamento).toBe(0);
    liberar!();
    await tarefasRedefinicao.aguardarParaTestes();
  });

  /**
   * Banco de tokens em memória com a semântica que importa: o `where` do `updateMany` é conferido inteiro, o `create`
   * colide no `userId`, e o `deleteMany` apaga vencidos (limpeza) ou pelo `{ userId, tokenHash }` (desfazer).
   */
  function bancoDeTokens() {
    type Linha = { tokenHash: string; expiraEm: Date; envios: number; ultimoEnvioEm: Date };
    const linhas = new Map<string, Linha>();
    const t = prismaMock.tokenRedefinicaoSenha;
    t.findUnique.mockImplementation(async ({ where }: { where: { userId: string } }) => {
      const l = linhas.get(where.userId);
      return l ? { ...l } : null;
    });
    t.create.mockImplementation(async ({ data }: { data: Linha & { userId: string } }) => {
      if (linhas.has(data.userId)) throw p2002(["userId"]);
      linhas.set(data.userId, {
        tokenHash: data.tokenHash,
        expiraEm: data.expiraEm,
        envios: data.envios,
        ultimoEnvioEm: data.ultimoEnvioEm
      });
      return data;
    });
    t.updateMany.mockImplementation(
      async ({
        where,
        data
      }: {
        where: { userId: string; tokenHash: string; envios?: { lt: number }; ultimoEnvioEm?: { lte: Date } };
        data: {
          tokenHash: string;
          expiraEm: Date;
          envios?: { increment?: number; decrement?: number };
          ultimoEnvioEm?: Date;
        };
      }) => {
        const l = linhas.get(where.userId);
        if (
          !l ||
          l.tokenHash !== where.tokenHash ||
          (where.envios && !(l.envios < where.envios.lt)) ||
          (where.ultimoEnvioEm && !(l.ultimoEnvioEm.getTime() <= where.ultimoEnvioEm.lte.getTime()))
        ) {
          return { count: 0 };
        }
        l.tokenHash = data.tokenHash;
        l.expiraEm = data.expiraEm;
        l.envios += (data.envios?.increment ?? 0) - (data.envios?.decrement ?? 0);
        if (data.ultimoEnvioEm) l.ultimoEnvioEm = data.ultimoEnvioEm;
        return { count: 1 };
      }
    );
    t.deleteMany.mockImplementation(
      async ({ where }: { where: { expiraEm?: { lt: Date }; userId?: string; tokenHash?: string } }) => {
        let count = 0;
        for (const [userId, l] of linhas) {
          const vencida = where.expiraEm && l.expiraEm < where.expiraEm.lt;
          const doDesfazer = where.userId === userId && where.tokenHash === l.tokenHash;
          if (vencida || doDesfazer) {
            linhas.delete(userId);
            count += 1;
          }
        }
        return { count };
      }
    );
    /** Empurra o último envio para trás, como se o intervalo tivesse passado. */
    const passarIntervalo = () => {
      for (const l of linhas.values()) l.ultimoEnvioEm = new Date(l.ultimoEnvioEm.getTime() - 2 * 60 * 1000);
    };
    return { linhas, passarIntervalo };
  }

  it("E1 de ponta a ponta: throttle ⇒ a linha volta ao token anterior, e ele redefine a senha", async () => {
    const banco = bancoDeTokens();
    banco.linhas.set(USER.id, { ...ANTERIOR, envios: 1, ultimoEnvioEm: DEZ_MIN_ATRAS() });
    queimarTetoPorDestino();

    await pedir();

    expect(banco.linhas.get(USER.id)).toEqual(
      expect.objectContaining({ tokenHash: ANTERIOR.tokenHash, expiraEm: ANTERIOR.expiraEm, envios: 1 })
    );
  });

  it("R4/G2: SMTP que ENTREGA e lança, pedido após pedido ⇒ o canal é chamado no máximo MAX vezes pela conta", async () => {
    const banco = bancoDeTokens();
    let chamadas = 0;
    vi.spyOn(canalFake, "enviar").mockImplementation(async () => {
      chamadas += 1;
      throw new Error("timeout depois do DATA");
    });

    for (let i = 0; i < MAX_ENVIOS_REDEFINICAO + 3; i++) {
      await zerarLimitadores();
      await pedir();
      banco.passarIntervalo();
    }

    expect(chamadas).toBe(MAX_ENVIOS_REDEFINICAO);
    expect(banco.linhas.get(USER.id)!.envios).toBe(MAX_ENVIOS_REDEFINICAO);
  });

  it("Redis fora pedido após pedido ⇒ o teto por conta não é gasto e a linha não fica", async () => {
    const banco = bancoDeTokens();
    redisFora();

    for (let i = 0; i < MAX_ENVIOS_REDEFINICAO + 1; i++) {
      await zerarLimitadores();
      await pedir();
      banco.passarIntervalo();
    }

    expect(banco.linhas.has(USER.id)).toBe(false);
    expect(enviados).toHaveLength(0);
  });
});

describe("POST /auth/senha/redefinir — troca a senha e NÃO autentica", () => {
  it("200 troca a senha com token válido", async () => {
    await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await aguardarEnvio();
    const token = tokenDoUltimoEmail();

    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token, senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(res.status).toBe(200);
    expect(prismaMock.__tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ senhaAlteradaEm: expect.any(Date) })
      })
    );
  });

  /**
   * ⚠️ A TRAVA do precedente A2 da 0006. Emitir sessão aqui seria um login sem senha por rota
   * anônima — e pior que lá, porque a conta EXISTE e tem agenda, dados de consumidor final e
   * portal de cobrança dentro.
   */
  it("NENHUM Set-Cookie sai — no sucesso E no erro", async () => {
    const ok = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });
    expect(ok.headers["set-cookie"]).toBeUndefined();

    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);
    const erro = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(erro.status).toBe(400);
    expect(erro.headers["set-cookie"]).toBeUndefined();
  });

  it("a resposta não devolve nada da conta", async () => {
    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(res.body).toEqual({});
  });

  it("`senhaAlteradaEm` é gravado — sem ele, a troca não derruba sessão nenhuma", async () => {
    await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    const dados = prismaMock.__tx.user.update.mock.calls[0]![0].data;
    expect(dados.senhaAlteradaEm).toBeInstanceOf(Date);
    expect(dados.senhaHash).toEqual(expect.any(String));
    expect(dados.senhaHash).not.toBe(SENHA_NOVA); // hash, nunca a senha em claro
  });

  it("token de USO ÚNICO: a deleção condicional vem antes do update, na mesma transação", async () => {
    await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(prismaMock.__tx.tokenRedefinicaoSenha.deleteMany).toHaveBeenCalled();
    const ordemDelete =
      prismaMock.__tx.tokenRedefinicaoSenha.deleteMany.mock.invocationCallOrder[0]!;
    const ordemUpdate = prismaMock.__tx.user.update.mock.invocationCallOrder[0]!;
    expect(ordemDelete).toBeLessThan(ordemUpdate);
  });

  it("segundo uso do mesmo token falha — e a senha NÃO é trocada de novo", async () => {
    prismaMock.__tx.tokenRedefinicaoSenha.deleteMany.mockResolvedValue({ count: 0 });

    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(res.status).toBe(400);
    expect(prismaMock.__tx.user.update).not.toHaveBeenCalled();
  });

  it("token inválido, expirado e já usado dão a MESMA resposta", async () => {
    const corpo = { token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA };

    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);
    const inexistente = await request(app).post("/auth/senha/redefinir").send(corpo);

    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
      ...TOKEN_ROW,
      expiraEm: new Date(Date.now() - 1000)
    });
    const expirado = await request(app).post("/auth/senha/redefinir").send(corpo);

    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(TOKEN_ROW);
    prismaMock.__tx.tokenRedefinicaoSenha.deleteMany.mockResolvedValue({ count: 0 });
    const jaUsado = await request(app).post("/auth/senha/redefinir").send(corpo);

    expect(expirado.status).toBe(inexistente.status);
    expect(jaUsado.status).toBe(inexistente.status);
    expect(expirado.body.message).toBe(inexistente.body.message);
    expect(jaUsado.body.message).toBe(inexistente.body.message);
  });

  it("aplica o PISO de senha da 0006 (senha curta é recusada)", async () => {
    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: "curta12", confirmacaoSenha: "curta12" });

    expect(res.status).toBe(400);
    expect(prismaMock.__tx.user.update).not.toHaveBeenCalled();
  });

  it("recusa par divergente (a confirmação atravessa a borda, como no cadastro)", async () => {
    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: "outra coisa aqui" });

    expect(res.status).toBe(400);
  });

  /**
   * ⚠️ A TRAVA da regra de CONTEXTO. Ela não cabe no schema — a requisição é anônima e não
   * carrega nome, e-mail nem estabelecimento —, então roda no serviço. Sem ela,
   * `barbeariadoze1` seria recusada no cadastro e ACEITA no reset: uma porta para rebaixar a
   * política de senha da 0006 por uma rota que ninguém olharia de novo.
   */
  it("aplica a regra de CONTEXTO: senha com o nome do estabelecimento é recusada", async () => {
    const derivada = "barbeariadoze1";

    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: derivada, confirmacaoSenha: derivada });

    expect(res.status).toBe(400);
    expect(prismaMock.__tx.user.update).not.toHaveBeenCalled();
  });

  it("400 com token curto demais (validação forte antes do serviço)", async () => {
    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "curto", senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(res.status).toBe(400);
    expect(prismaMock.tokenRedefinicaoSenha.findUnique).not.toHaveBeenCalled();
  });

  it("o token não volta no corpo da resposta, em desfecho nenhum", async () => {
    const token = "a".repeat(43);

    const ok = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token, senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });
    expect(JSON.stringify(ok.body)).not.toContain(token);

    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);
    const erro = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token, senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });
    expect(JSON.stringify(erro.body)).not.toContain(token);
  });

  it("tem rate-limit por IP", async () => {
    const corpo = { token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA };
    for (let i = 0; i < 10; i++) {
      await request(app).post("/auth/senha/redefinir").send(corpo);
    }
    const res = await request(app).post("/auth/senha/redefinir").send(corpo);

    expect(res.status).toBe(429);
  });
});

/**
 * ITEM #45 (spec 0008) — o acoplamento que a alavanca de suspensão torna real.
 *
 * A 0007 decidiu não conferir `Tenant.status` na recuperação de senha, e registrou que isso era
 * inofensivo **só** porque nenhuma linha de produção escrevia aquela coluna. A 0008 entrega o
 * `AlterarStatusTenantService`, que escreve — então este bloco é o que impede a spec de entregar
 * a alavanca junto com a armadilha.
 */
describe("[0008 · #45] recuperação de senha × tenant suspenso", () => {
  /** Um `TOKEN_ROW` com o tenant no status pedido. */
  function tokenDeTenantCom(status: string) {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue({
      ...TOKEN_ROW,
      user: { ...TOKEN_ROW.user, tenant: { ...TOKEN_ROW.user.tenant, status } }
    });
  }

  it("403 ESTABELECIMENTO_SUSPENSO em vez de trocar a senha e o login recusar depois", async () => {
    // Sem isto, o desfecho seria: a pessoa redefine com sucesso, comemora, e o
    // `AutenticarAssinanteService` recusa com "Credenciais inválidas" — sem ela nunca descobrir
    // por quê.
    tokenDeTenantCom("suspenso");

    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ESTABELECIMENTO_SUSPENSO");
    // A mensagem ENCERRA o assunto em vez de mandar tentar de novo.
    expect(res.body.message).toMatch(/suspenso/i);
  });

  it("o token NÃO é consumido na recusa — a checagem vem antes da transação", async () => {
    tokenDeTenantCom("suspenso");

    await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    // Depois da transação, o link teria sido gasto por uma requisição que não fez nada.
    expect(prismaMock.__tx.tokenRedefinicaoSenha.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.__tx.user.update).not.toHaveBeenCalled();
  });

  it("ALLOWLIST: um status que não é `ativo` nem `suspenso` também recebe 403", async () => {
    // ⚠️ É o ÚNICO teste que distingue `!== "ativo"` (allowlist, fail-closed) de
    // `=== "suspenso"` (denylist, fail-open). Com dois valores no enum as duas formas se
    // comportam igual, e é isso que tornaria a troca invisível — dez testes vermelhos apontando
    // para a linha nova são exatamente a pressão que produz a inversão. Achado CR2 da 0008.
    tokenDeTenantCom("inadimplente");

    const res = await request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ESTABELECIMENTO_SUSPENSO");
  });

  it("o PEDIDO do link não muda: segue 202 e segue enviando para tenant suspenso", async () => {
    // ⚠️ Decisão D6 da 0008, e este teste é a trava dela. Barrar no passo 1 pareceria mais
    // "limpo" e faria duas coisas ruins: criaria um beco sem saída (a pessoa pede, nada chega,
    // pede de novo) e acrescentaria um desvio numa rota que a 0007 desenhou justamente para não
    // ter desfechos distinguíveis — nem no corpo, nem no relógio.
    contaExiste();

    const res = await request(app).post("/auth/senha/esquecida").send({ email: EMAIL });
    await aguardarEnvio();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(enviados.length).toBe(1);
  });
});

/**
 * core/0021 (#42) — a redefinição dispara o aviso "sua senha foi alterada", e a rota da 0007 NÃO
 * muda em nada que alguém de fora veja: mesmo status, mesmo corpo, sem cookie, sem esperar o envio.
 */
describe("[0021 · #42] aviso de senha alterada no caminho da redefinição", () => {
  const AVISO = "Sua senha do Aurea foi alterada";
  const avisos = () => enviados.filter((e) => e.conteudo.assunto === AVISO);

  async function redefinir() {
    return request(app)
      .post("/auth/senha/redefinir")
      .send({ token: "a".repeat(43), senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA });
  }

  it("sucesso: o aviso sai para o e-mail da CONTA, pela variação da redefinição", async () => {
    const res = await redefinir();

    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(avisos()).toHaveLength(1));
    const [aviso] = avisos();
    expect(aviso!.destino).toBe(EMAIL);
    expect(aviso!.conteudo.texto).toContain("por um link de redefinição");
    expect(aviso!.conteudo.texto).toContain("troque a senha do seu e-mail antes");
  });

  it("o link do aviso é a página de pedir redefinição, SEM token e sem parâmetro", async () => {
    await redefinir();
    await vi.waitFor(() => expect(avisos()).toHaveLength(1));

    const links = avisos()[0]!.conteudo.texto.match(/https?:\/\/\S+/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/\/esqueci-senha$/);
    expect(links[0]).not.toContain("?");
  });

  it("a resposta NÃO espera o aviso: 200 {} sem cookie com o envio travado", async () => {
    segurarEnvio = true;

    const res = await redefinir();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(avisos()).toHaveLength(0);
  });

  it("canal falhando: a resposta continua 200 {}", async () => {
    falharEnvio = true;

    const res = await redefinir();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
  });

  it("montador do aviso LANÇANDO: a senha já foi trocada e a resposta continua 200 {} (A3)", async () => {
    montador.explodir = true;

    const res = await redefinir();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(prismaMock.__tx.user.update).toHaveBeenCalledTimes(1);
  });

  it("token inválido: nenhum aviso", async () => {
    prismaMock.tokenRedefinicaoSenha.findUnique.mockResolvedValue(null);

    const res = await redefinir();
    await new Promise((r) => setTimeout(r, 10));

    expect(res.status).toBe(400);
    expect(avisos()).toHaveLength(0);
  });
});
