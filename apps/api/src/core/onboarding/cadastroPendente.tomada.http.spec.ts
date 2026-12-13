import "reflect-metadata";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * TOMADA DE CONTA PELO CADASTRO PENDENTE (core/0027, #186), de ponta a ponta pela HTTP.
 *
 * Diferente do `onboarding.http.spec.ts`, que mocka chamada a chamada, aqui o Prisma é um fake COM ESTADO: o
 * pendente que o `POST /onboarding` grava é o mesmo que a confirmação lê, e o `User` que a confirmação cria é o mesmo
 * que o login procura. É o que permite escrever o ataque como ele acontece — vítima, atacante, clique, login — sem
 * combinar o resultado de antemão em cada mock.
 *
 * O E1 nasceu VERMELHO (ver `notas-implementacao.md` da 0027): com a confirmação de antes, o link do e-mail criava a
 * conta com a senha do atacante e o login dele dava 200.
 *
 * ⚠️ O fake recusa `undefined` em qualquer `where` (G4 do `invariantes-guard`): o Prisma real IGNORA a chave nesse
 * caso, e um `senhaHash: undefined` no `deleteMany` da confirmação passaria verde aqui e consumiria qualquer pendente
 * lá.
 */

type Linha = Record<string, unknown> & { id: string };

const { banco, fake } = vi.hoisted(() => {
  const banco = {
    pendentes: [] as Array<Record<string, unknown> & { id: string }>,
    usuarios: [] as Array<Record<string, unknown> & { id: string }>,
    tenants: [] as Array<Record<string, unknown> & { id: string }>,
    assinaturas: [] as Array<Record<string, unknown> & { id: string }>,
    seq: 0
  };

  function p2002(alvo: string): Error {
    const e = new Error(`Unique constraint failed on ${alvo}`) as Error & {
      code: string;
      meta: unknown;
      clientVersion: string;
    };
    e.code = "P2002";
    e.meta = { target: [alvo] };
    e.clientVersion = "fake";
    // A confirmação testa `instanceof Prisma.PrismaClientKnownRequestError` (o cadastro, desde a core/0032, só o código
    // e o alvo); o fake troca o protótipo na hora de lançar.
    return e;
  }

  function casa(linha: Record<string, unknown>, where: Record<string, unknown>): boolean {
    for (const [campo, esperado] of Object.entries(where)) {
      if (esperado === undefined) {
        throw new Error(`fake: \`${campo}: undefined\` no where — o Prisma real ignoraria a condição`);
      }
      const valor = linha[campo];
      if (esperado !== null && typeof esperado === "object" && !(esperado instanceof Date)) {
        // Número ou `Date` (core/0032: o teto `envios: { lt }` e o intervalo `ultimoEnvioEm: { lte }` moram no `where`).
        // Operador desconhecido lança: ignorá-lo deixaria a condição passar em silêncio, como o `undefined` acima.
        const n = (v: unknown) => (v instanceof Date ? v.getTime() : (v as number));
        for (const [operador, limite] of Object.entries(esperado as Record<string, unknown>)) {
          if (limite === undefined) throw new Error(`fake: \`${campo}.${operador}: undefined\` no where`);
          const [a, b] = [n(valor), n(limite)];
          const ok =
            operador === "lt" ? a < b : operador === "lte" ? a <= b : operador === "gt" ? a > b : operador === "gte" ? a >= b : null;
          if (ok === null) throw new Error(`fake: operador \`${operador}\` não suportado`);
          if (!ok) return false;
        }
        continue;
      }
      if (esperado instanceof Date) {
        if (!(valor instanceof Date) || valor.getTime() !== esperado.getTime()) return false;
        continue;
      }
      if (valor !== esperado) return false;
    }
    return true;
  }

  function aplicar(linha: Record<string, unknown>, data: Record<string, unknown>): void {
    for (const [campo, v] of Object.entries(data)) {
      if (v !== null && typeof v === "object" && !(v instanceof Date)) {
        const op = v as { increment?: number; decrement?: number };
        if (op.increment !== undefined) linha[campo] = (linha[campo] as number) + op.increment;
        if (op.decrement !== undefined) linha[campo] = (linha[campo] as number) - op.decrement;
        continue;
      }
      linha[campo] = v;
    }
  }

  function selecionar(linha: Record<string, unknown> | undefined): Record<string, unknown> | null {
    return linha ? { ...linha } : null;
  }

  let erroP2002: (alvo: string) => Error = p2002;

  const cadastroPendente = {
    findUnique: async ({ where }: { where: Record<string, unknown> }) =>
      selecionar(banco.pendentes.find((l) => casa(l, where))),
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      const antes = banco.pendentes.length;
      banco.pendentes = banco.pendentes.filter((l) => !casa(l, where));
      return { count: antes - banco.pendentes.length };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      if (banco.pendentes.some((l) => l.email === data.email)) throw erroP2002("email");
      if (banco.pendentes.some((l) => l.tokenHash === data.tokenHash)) throw erroP2002("tokenHash");
      const agora = new Date();
      const linha = {
        id: `cp${++banco.seq}`,
        envios: 1,
        ultimoEnvioEm: agora,
        criadoEm: agora,
        ...data
      };
      banco.pendentes.push(linha);
      return { ...linha };
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const alvo = banco.pendentes.filter((l) => casa(l, where));
      for (const l of alvo) aplicar(l, data);
      return { count: alvo.length };
    }
  };

  const fake = {
    cadastroPendente,
    user: {
      findUnique: async ({
        where,
        include
      }: {
        where: Record<string, unknown>;
        include?: { tenant?: boolean };
      }) => {
        const u = banco.usuarios.find((l) => casa(l, where));
        if (!u) return null;
        return include?.tenant ? { ...u, tenant: banco.tenants.find((t) => t.id === u.tenantId) ?? null } : { ...u };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (banco.usuarios.some((l) => l.email === data.email)) throw erroP2002("email");
        const linha = { id: `u${++banco.seq}`, ...data };
        banco.usuarios.push(linha);
        return { ...linha };
      }
    },
    tenant: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) =>
        selecionar(banco.tenants.find((l) => casa(l, where))),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        // `status` tem default "ativo" no banco — sem ele o login dá 401 pelo motivo errado (N4 do critique).
        const linha = { id: `t${++banco.seq}`, status: "ativo", ...data };
        banco.tenants.push(linha);
        return { ...linha };
      }
    },
    subscription: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const linha = { id: `s${++banco.seq}`, ...data };
        banco.assinaturas.push(linha);
        return { ...linha };
      }
    },
    // Sequencial e sem rollback: os cenários daqui não dependem de desfazer uma transação pela metade.
    $transaction: async (cb: (tx: unknown) => unknown) => cb(fake),
    __trocarErroP2002(f: (alvo: string) => Error) {
      erroP2002 = f;
    }
  };

  return { banco, fake };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: fake }));

import { Prisma } from "@prisma/client";
import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import type { CanalNotificacao, ConteudoNotificacao } from "../../shared/infra/email/CanalNotificacao";
import { createApp } from "../../app";
import { reiniciarLimitadoresCadastroParaTestes } from "./http/onboardingRateLimiter";
import { reiniciarLimitadoresAuthParaTestes } from "../auth/http/authRateLimiter";
import { tarefasCadastro } from "./services/IniciarCadastroService";

// O `ConfirmarCadastroService` reconhece o conflito de e-mail por `instanceof PrismaClientKnownRequestError`.
fake.__trocarErroP2002(
  (alvo) =>
    new Prisma.PrismaClientKnownRequestError(`Unique constraint failed on ${alvo}`, {
      code: "P2002",
      clientVersion: "fake",
      meta: { target: [alvo] }
    })
);

const enviados: Array<{ destino: string; conteudo: ConteudoNotificacao }> = [];
let canalSegura = false;
const canalFake: CanalNotificacao = {
  tipo: "email",
  enviar: async (destino, conteudo) => {
    if (canalSegura) throw new Error("SMTP recusou");
    enviados.push({ destino, conteudo });
  }
};
container.registerInstance("CanalNotificacao", canalFake);

const app = createApp();

const EMAIL = "vitima@exemplo.com";
const SENHA_VITIMA = "cavalo bateria grampo";
const SENHA_ATACANTE = "girafa trombone pepino";

function cadastro(senha: string, nome = "Maria Souza", nomeEstabelecimento = "Salão da Maria") {
  return { nomeEstabelecimento, nome, email: EMAIL, senha, confirmacaoSenha: senha };
}

/** O trabalho e o envio saem depois da resposta (core/0027, D5; no `tarefasCadastro` desde a core/0033). */
async function esperarEnvio() {
  await tarefasCadastro.aguardarParaTestes();
}

function tokenDoUltimoEmail(): string {
  const texto = enviados.at(-1)!.conteudo.texto;
  return decodeURIComponent(/token=([^\s&]+)/.exec(texto)![1]!);
}

async function cadastrar(senha: string, nome?: string) {
  const res = await request(app).post("/onboarding").send(cadastro(senha, nome));
  await esperarEnvio();
  return res;
}

function confirmar(token: string, senha: string) {
  return request(app).post("/onboarding/confirmar").send({ token, senha });
}

function login(senha: string) {
  return request(app).post("/auth/login").send({ email: EMAIL, senha });
}

let relogio = Date.now();
function avancar(segundos: number) {
  relogio += segundos * 1000;
  vi.setSystemTime(relogio);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  relogio = Date.now();
  vi.setSystemTime(relogio);
  banco.pendentes = [];
  banco.usuarios = [];
  banco.tenants = [];
  banco.assinaturas = [];
  enviados.length = 0;
  canalSegura = false;
  tarefasCadastro.reiniciarParaTestes();
  container.registerInstance("HoldStore", new HoldStoreMemoria());
  await reiniciarLimitadoresCadastroParaTestes();
  await reiniciarLimitadoresAuthParaTestes();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("#186 — tomada de conta pela sobrescrita do cadastro pendente", () => {
  it("E1 — o atacante sobrescreve o pendente da vítima: o link dela NÃO cria a conta com a senha dele", async () => {
    // 1. A vítima se cadastra.
    expect((await cadastrar(SENHA_VITIMA)).status).toBe(202);

    // 2. Mais de 60 s depois, o atacante repete o cadastro com o MESMO e-mail e a senha dele.
    avancar(61);
    expect((await cadastrar(SENHA_ATACANTE, "Atacante")).status).toBe(202);

    // 3. O link que chega à caixa da vítima é o do POST do atacante (o único vivo). Ela clica e digita a senha DELA.
    const res = await confirmar(tokenDoUltimoEmail(), SENHA_VITIMA);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("SENHA_CADASTRO_INCORRETA");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(banco.usuarios).toHaveLength(0);
    expect(banco.tenants).toHaveLength(0);

    // 4. O atacante tenta entrar com o e-mail da vítima e a senha dele.
    expect((await login(SENHA_ATACANTE)).status).toBe(401);
  });

  it("E2 — pré-sequestro: o atacante cadastra antes; a vítima não confirma a conta dele, descarta e faz a dela", async () => {
    await cadastrar(SENHA_ATACANTE, "Atacante");
    const linkDoAtacante = tokenDoUltimoEmail();

    expect((await confirmar(linkDoAtacante, SENHA_VITIMA)).status).toBe(400);

    const descarte = await request(app).post("/onboarding/descartar").send({ token: linkDoAtacante });
    expect(descarte.status).toBe(204);
    expect(banco.pendentes).toHaveLength(0);

    expect((await cadastrar(SENHA_VITIMA)).status).toBe(202);
    const ok = await confirmar(tokenDoUltimoEmail(), SENHA_VITIMA);
    expect(ok.status).toBe(200);
    expect(ok.headers["set-cookie"]).toBeDefined();

    expect((await login(SENHA_ATACANTE)).status).toBe(401);
    expect((await login(SENHA_VITIMA)).status).toBe(200);
  });

  it("E2b — o atacante congela o pendente no teto de envios; a vítima sai pelo descarte", async () => {
    // Cinco gravações do atacante, uma a cada 61 s: o pendente chega a `envios = 5` com a senha dele.
    // De redes diferentes: o limitador por rede (5/h) não o segura — por isso ele é zerado entre os pedidos.
    await cadastrar(SENHA_ATACANTE, "Atacante");
    for (let i = 0; i < 4; i++) {
      avancar(61);
      await reiniciarLimitadoresCadastroParaTestes();
      await cadastrar(SENHA_ATACANTE, "Atacante");
    }
    expect(banco.pendentes[0]!.envios).toBe(5);
    const ultimoLink = tokenDoUltimoEmail();
    const emailsAntes = enviados.length;

    // O cadastro da vítima agora é silencioso: 202 igual, nada gravado, nada enviado.
    avancar(61);
    await reiniciarLimitadoresCadastroParaTestes();
    const silencio = await cadastrar(SENHA_VITIMA);
    expect(silencio.status).toBe(202);
    expect(silencio.body).toEqual({ email: EMAIL });
    expect(enviados).toHaveLength(emailsAntes);

    // Pelo último link que chegou à caixa dela, descarta — sem saber a senha do atacante.
    expect((await request(app).post("/onboarding/descartar").send({ token: ultimoLink })).status).toBe(204);

    // Resíduo R1, à vista: os cinco e-mails do atacante gastaram o teto POR DESTINO da caixa dela (5/h). O recadastro
    // logo em seguida é segurado pelo teto e desfeito — nada chega, nada fica gravado. É o teto funcionando, e ele
    // não se negocia: sem ele, o mesmo laço viraria e-mail-bombing.
    await reiniciarLimitadoresCadastroParaTestes();
    const enviadosAntes = enviados.length;
    await cadastrar(SENHA_VITIMA);
    expect(enviados).toHaveLength(enviadosAntes);
    expect(banco.pendentes).toHaveLength(0);

    // Passada a janela do teto, ela refaz do zero.
    avancar(3601);
    await reiniciarLimitadoresCadastroParaTestes();
    await cadastrar(SENHA_VITIMA);
    expect(banco.pendentes[0]!.envios).toBe(1);
    expect((await confirmar(tokenDoUltimoEmail(), SENHA_VITIMA)).status).toBe(200);
    expect((await login(SENHA_ATACANTE)).status).toBe(401);
  });

  it("o e-mail que chega à vítima não carrega nada do que o atacante escreveu (D9)", async () => {
    await request(app)
      .post("/onboarding")
      .send(cadastro(SENHA_ATACANTE, "Sua senha provisoria XPTO-1234", "Use a senha XPTO-1234"));
    await esperarEnvio();

    const { conteudo } = enviados.at(-1)!;
    for (const corpo of [conteudo.assunto, conteudo.texto, conteudo.html]) {
      expect(corpo).not.toContain("XPTO");
      expect(corpo).not.toContain("provisoria");
    }
    expect(conteudo.texto).toContain("Nunca enviamos senha por e-mail");
  });

  it("uma sobrescrita cujo e-mail o teto por destino segurou não fica — o link da vítima segue valendo com a senha dela", async () => {
    await cadastrar(SENHA_VITIMA);
    const linkDaVitima = tokenDoUltimoEmail();

    // O envio do POST do atacante não sai (aqui, o SMTP recusa; o `throttle` do teto por destino faz o mesmo caminho
    // para senha, nome e token).
    avancar(61);
    canalSegura = true;
    expect((await cadastrar(SENHA_ATACANTE, "Atacante")).status).toBe(202);
    canalSegura = false;

    expect(banco.pendentes[0]!.nome).toBe("Maria Souza");
    // core/0032 (#208): o SMTP recusando conta como destino GASTO — o `envios` fica somado (com o `throttle`, voltaria).
    expect(banco.pendentes[0]!.envios).toBe(2);
    expect((await confirmar(linkDaVitima, SENHA_VITIMA)).status).toBe(200);
  });
});

describe("o caso legítimo continua funcionando", () => {
  it("E3 (i) — cadastra e confirma com a senha que criou: estabelecimento criado e sessão aberta", async () => {
    await cadastrar(SENHA_VITIMA);
    const res = await confirmar(tokenDoUltimoEmail(), SENHA_VITIMA);

    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]).toBeDefined();
    expect(banco.usuarios).toHaveLength(1);
    expect(banco.tenants).toHaveLength(1);
    expect(banco.assinaturas).toHaveLength(1);
  });

  it("E3 (ii) — esqueceu a senha e refez o cadastro com outro nome: vale o último", async () => {
    await cadastrar("primeira senha comprida", "Nome Errado");
    avancar(61);
    await cadastrar("segunda senha comprida", "Nome Certo");
    const link = tokenDoUltimoEmail();

    // A senha antiga no link novo: recusada ANTES — depois da confirmação daria TOKEN_INVALIDO (N4 do critique).
    expect((await confirmar(link, "primeira senha comprida")).body.code).toBe("SENHA_CADASTRO_INCORRETA");

    const ok = await confirmar(link, "segunda senha comprida");
    expect(ok.status).toBe(200);
    expect(ok.body.user.nome).toBe("Nome Certo");
  });

  it("E3 (iii) — errar a senha não gasta o link", async () => {
    await cadastrar(SENHA_VITIMA);
    const link = tokenDoUltimoEmail();

    expect((await confirmar(link, "não é essa")).status).toBe(400);
    expect((await confirmar(link, SENHA_VITIMA)).status).toBe(200);
  });
});

// Usado só para o tipo do fake não ficar `any` solto no arquivo.
export type { Linha };
