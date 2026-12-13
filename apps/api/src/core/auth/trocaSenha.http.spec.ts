import "reflect-metadata";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { senhas } from "../../shared/infra/cripto/senha";
import jwt from "jsonwebtoken";
import { HEADER_SESSAO_ESPERADA, MAX_FALHAS_TROCA_SENHA } from "@aurea/contracts";

/**
 * Teste HTTP da troca de senha logado (core/0021, #41) e do aviso no caminho da troca (#42),
 * exercendo a cadeia REAL `ensureAuthenticated → withTenant → limiter → zod → serviço`.
 *
 * O que trava, em ordem de importância:
 * (a) INVARIANTE 1 — só a senha do usuário da SESSÃO muda; o corpo não escolhe alvo (`.strict()`);
 *     a sessão esperada (0018) recusa antes de tudo; tenant suspenso para tudo;
 * (b) o ORÁCULO fechado (A2/CR1): nenhuma resposta diz "a senha atual está certa" sem trocar;
 * (c) os tetos: falhas por usuário reservadas antes do bcrypt (inclusive em rajada), requisições
 *     por usuário (não por IP — A1);
 * (d) a SESSÃO: quem trocou continua (cookie novo passa), as outras caem (`SESSAO_REVOGADA`);
 * (e) o AVISO: para o e-mail da linha, sem token no link, e nada nele derruba a resposta (A3);
 * (f) gestão de conta fora do portão de entitlement.
 */
const { prismaMock, montador } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    tenant: { findUnique: vi.fn() }
  },
  montador: { explodir: false }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));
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
import { env } from "../../env";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
import { FilaAvisosContaMemoria } from "../avisos/FilaAvisosContaMemoria";
import { ProcessarAvisoContaService } from "../avisos/ProcessarAvisoContaService";
import type {
  CanalNotificacao,
  ConteudoNotificacao
} from "../../shared/infra/email/CanalNotificacao";

const enviados: Array<{ destino: string; conteudo: ConteudoNotificacao }> = [];
let falharEnvio = false;
let emCurso = 0;

const canalFake: CanalNotificacao = {
  tipo: "email",
  enviar: async (destino, conteudo) => {
    emCurso += 1;
    try {
      if (falharEnvio) throw new Error("SMTP fora do ar");
      enviados.push({ destino, conteudo });
    } finally {
      emCurso -= 1;
    }
  }
};
container.registerInstance("CanalNotificacao", canalFake);
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
// core/0037: o aviso de senha alterada passa pela fila; aqui o fake faz o papel do worker, na hora.
container.registerInstance(
  "FilaAvisosConta",
  new FilaAvisosContaMemoria((job) => container.resolve(ProcessarAvisoContaService).execute(job))
);
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { SESSAO, tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";
import { trocarSenhaRateLimiter } from "./http/authRateLimiter";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();

const SENHA_ATUAL = "senha antiga do ze";
const SENHA_NOVA = "cavalo bateria grampo";
const HASH_ATUAL = bcrypt.hashSync(SENHA_ATUAL, 4);
const ALTERADA_EM = new Date("2026-01-01T00:00:00.000Z");

/** A linha que o `TrocarSenhaService` lê (`findFirst` por `{ id, tenantId }`). */
function linha(id = "u1") {
  return {
    id,
    nome: "José da Silva",
    email: `${id}@barbearia.com`,
    role: "owner",
    senhaHash: HASH_ATUAL,
    senhaAlteradaEm: ALTERADA_EM,
    tenant: { nome: "Barbearia do Zé" }
  };
}

let store: HoldStoreMemoria;

function trocar(corpo: unknown, opcoes: { userId?: string; cookie?: string; header?: string } = {}) {
  const cookie = opcoes.cookie ?? tokenDeSessao({ userId: opcoes.userId ?? "u1" });
  const req = request(app).post("/auth/senha/trocar").set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${cookie}`);
  if (opcoes.header !== undefined) req.set(HEADER_SESSAO_ESPERADA, opcoes.header);
  return req.send(corpo as object);
}

const ok = { senhaAtual: SENHA_ATUAL, senha: SENHA_NOVA, confirmacaoSenha: SENHA_NOVA };
const errada = { ...ok, senhaAtual: "nao e esta" };

/** Um JWT de sessão emitido há uma hora — o "outro aparelho" que tem de cair. */
function tokenAntigo(userId = "u1") {
  return jwt.sign(
    { tenantId: SESSAO.tenantId, role: "owner", iat: Math.floor(Date.now() / 1000) - 3600 },
    env.JWT_SECRET,
    { subject: userId }
  );
}

const avisos = () => enviados.filter((e) => e.conteudo.assunto === "Sua senha do Aurea foi alterada");

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  enviados.length = 0;
  falharEnvio = false;
  store = new HoldStoreMemoria();
  container.registerInstance("HoldStore", store);
  for (const k of ["u1", "u2", "::ffff:127.0.0.1", "127.0.0.1", "::1"]) {
    await trocarSenhaRateLimiter.resetKey(k);
  }
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.tenant.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    slug: `slug-${where.id}`,
    nome: "Barbearia do Zé",
    status: "ativo"
  }));
  prismaMock.user.findFirst.mockImplementation(
    async ({ where }: { where: { id: string } }) => linha(where.id)
  );
  prismaMock.user.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 0));
  await vi.waitFor(() => expect(emCurso).toBe(0));
  montador.explodir = false;
});

describe("POST /auth/senha/trocar — portões (invariante 1)", () => {
  it("401 sem sessão", async () => {
    const res = await request(app).post("/auth/senha/trocar").send(ok);
    expect(res.status).toBe(401);
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });

  it("404 com o tenant suspenso, sem tocar na senha", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "s", status: "suspenso" });
    const res = await trocar(ok);
    expect(res.status).toBe(404);
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });

  it("409 SESSAO_DIVERGENTE quando a tela é de outro usuário (0018), antes de tudo", async () => {
    const res = await trocar(ok, { header: "u2" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SESSAO_DIVERGENTE");
    expect(prismaMock.user.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });

  it("corpo com userId ou tenantId é RECUSADO (.strict), e nada é gravado", async () => {
    for (const extra of [{ userId: "u2" }, { tenantId: "t2" }]) {
      const res = await trocar({ ...ok, ...extra });
      expect(res.status).toBe(400);
    }
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });

  it("lê e escreve SÓ a linha { id da sessão, tenant da sessão }", async () => {
    const res = await trocar(ok);

    expect(res.status).toBe(200);
    expect(prismaMock.user.findFirst.mock.calls[0]![0].where).toEqual({ id: "u1", tenantId: "t1" });
    const { where, data } = prismaMock.user.updateMany.mock.calls[0]![0];
    expect(where).toEqual({ id: "u1", tenantId: "t1", senhaAlteradaEm: ALTERADA_EM });
    expect(data.senhaAlteradaEm).toBeInstanceOf(Date);
    expect(data.senhaHash).not.toBe(SENHA_NOVA);
    expect(await bcrypt.compare(SENHA_NOVA, data.senhaHash)).toBe(true);
  });

  it("gestão de conta: não consulta assinatura (funciona com ela vencida)", async () => {
    // O mock nem tem `subscription`: se a rota passasse pelo portão de entitlement, quebraria.
    const res = await trocar(ok);
    expect(res.status).toBe(200);
  });
});

describe("POST /auth/senha/trocar — a senha atual e o oráculo (A2/CR1)", () => {
  it("senha atual errada ⇒ 400 SENHA_ATUAL_INCORRETA, sem cookie e sem escrita", async () => {
    const res = await trocar(errada);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("SENHA_ATUAL_INCORRETA");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });

  it("nova IGUAL à atual digitada: a MESMA resposta com a atual certa e errada, sem bcrypt", async () => {
    const compare = vi.spyOn(senhas, "conferir");

    const certa = await trocar({
      senhaAtual: SENHA_ATUAL,
      senha: SENHA_ATUAL,
      confirmacaoSenha: SENHA_ATUAL
    });
    const palpite = "palpite errado longo";
    const errado = await trocar({ senhaAtual: palpite, senha: palpite, confirmacaoSenha: palpite });

    expect(certa.status).toBe(400);
    expect(errado.status).toBe(400);
    expect(certa.body).toEqual(errado.body);
    expect(certa.body.code).toBe("SENHA_IGUAL_A_ATUAL");
    expect(compare).not.toHaveBeenCalled();
    expect(await store.incrementarPorIp("auth:senha:troca:u1", 60_000)).toBe(1); // teto intocado
  });

  it("regra de CONTEXTO: a mesma resposta com a atual certa e errada, sem bcrypt", async () => {
    const compare = vi.spyOn(senhas, "conferir");
    const fraca = "barbeariadoze1";

    const certa = await trocar({ senhaAtual: SENHA_ATUAL, senha: fraca, confirmacaoSenha: fraca });
    const errado = await trocar({ senhaAtual: "outra coisa", senha: fraca, confirmacaoSenha: fraca });

    expect(certa.status).toBe(400);
    expect(certa.body).toEqual(errado.body);
    expect(certa.body.code).toBe("SENHA_FRACA");
    expect(compare).not.toHaveBeenCalled();
  });
});

describe("POST /auth/senha/trocar — tetos (D4)", () => {
  it(`a ${MAX_FALHAS_TROCA_SENHA + 1}ª tentativa é 429 SEM bcrypt — inclusive com a senha CERTA`, async () => {
    for (let i = 0; i < MAX_FALHAS_TROCA_SENHA; i++) {
      expect((await trocar(errada)).status).toBe(400);
    }
    const compare = vi.spyOn(senhas, "conferir");

    const res = await trocar(ok);

    expect(res.status).toBe(429);
    expect(res.body.message).toContain("Esqueci minha senha");
    expect(compare).not.toHaveBeenCalled();
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });

  it("acerto NÃO consome o teto: 4 falhas + acerto + 1 falha ainda compara", async () => {
    for (let i = 0; i < MAX_FALHAS_TROCA_SENHA - 1; i++) await trocar(errada);
    expect((await trocar(ok)).status).toBe(200);

    const res = await trocar(errada);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("SENHA_ATUAL_INCORRETA");
  });

  it("rajada PARALELA: no máximo o teto chega ao bcrypt", async () => {
    const compare = vi.spyOn(senhas, "conferir");

    const respostas = await Promise.all(Array.from({ length: 9 }, () => trocar(errada)));

    expect(compare.mock.calls.length).toBeLessThanOrEqual(MAX_FALHAS_TROCA_SENHA);
    expect(respostas.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(
      9 - MAX_FALHAS_TROCA_SENHA
    );
  });

  it("o teto de requisições é por USUÁRIO: u1 esgotado não trava u2 do mesmo IP (A1)", async () => {
    for (let i = 0; i < 10; i++) await trocar(errada);
    expect((await trocar(errada)).status).toBe(429);

    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
    const outro = await trocar(ok, { userId: "u2" });

    expect(outro.status).toBe(200);
  });
});

describe("POST /auth/senha/trocar — a sessão (D1)", () => {
  it("200 {} com Set-Cookie httpOnly de uma sessão nova do MESMO usuário", async () => {
    const res = await trocar(ok);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    const cookie = res.headers["set-cookie"]?.[0] ?? "";
    expect(cookie).toContain("aurea.token=");
    expect(cookie.toLowerCase()).toContain("httponly");
    const token = /aurea\.token=([^;]+)/.exec(cookie)![1]!;
    const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
    expect(payload.sub).toBe("u1");
    expect(payload.tenantId).toBe("t1");
  });

  it("o cookie NOVO passa; uma sessão anterior recebe 401 SESSAO_REVOGADA", async () => {
    const res = await trocar(ok);
    const gravado = prismaMock.user.updateMany.mock.calls[0]![0].data.senhaAlteradaEm as Date;
    const novo = /aurea\.token=([^;]+)/.exec(res.headers["set-cookie"]![0]!)![1]!;

    // Daqui em diante o banco tem o carimbo da troca.
    prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ senhaAlteradaEm: gravado }));
    prismaMock.user.findFirst.mockResolvedValue({ id: "u1", nome: "Zé", email: "z@b.com", role: "owner" });

    const comNovo = await request(app).get("/auth/me").set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${novo}`);
    const comAntigo = await request(app)
      .get("/auth/me")
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${tokenAntigo()}`);

    expect(comNovo.status).toBe(200);
    expect(comAntigo.status).toBe(401);
    expect(comAntigo.body.code).toBe("SESSAO_REVOGADA");
  });

  it("corrida: outra troca gravou primeiro ⇒ 409 SENHA_ALTERADA_AGORA, sem cookie e sem aviso", async () => {
    prismaMock.user.updateMany.mockResolvedValue({ count: 0 });

    const res = await trocar(ok);
    await new Promise((r) => setTimeout(r, 10));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SENHA_ALTERADA_AGORA");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(avisos()).toHaveLength(0);
  });
});

describe("POST /auth/senha/trocar — o aviso (#42)", () => {
  it("sai para o e-mail da LINHA, na variação da troca, com link sem token", async () => {
    await trocar(ok);
    await vi.waitFor(() => expect(avisos()).toHaveLength(1));

    const [aviso] = avisos();
    expect(aviso!.destino).toBe("u1@barbearia.com");
    expect(aviso!.conteudo.texto).toContain("pela tela Conta do painel");
    const links = aviso!.conteudo.texto.match(/https?:\/\/\S+/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/\/esqueci-senha$/);
  });

  it("senha errada não avisa", async () => {
    await trocar(errada);
    await new Promise((r) => setTimeout(r, 10));
    expect(avisos()).toHaveLength(0);
  });

  it("canal falhando: a troca continua 200 com cookie", async () => {
    falharEnvio = true;
    const res = await trocar(ok);
    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]?.[0]).toContain("aurea.token=");
  });

  it("montador do aviso LANÇANDO: a troca continua 200 com cookie (A3)", async () => {
    montador.explodir = true;
    const res = await trocar(ok);
    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]?.[0]).toContain("aurea.token=");
  });
});

describe("POST /auth/senha/trocar — segredos", () => {
  it("nenhuma senha vai para log, em sucesso nem em erro", async () => {
    const espioes = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {})
    );
    falharEnvio = true; // força o caminho que loga

    await trocar(ok);
    await trocar(errada);
    await new Promise((r) => setTimeout(r, 10));

    const tudo = espioes.flatMap((e) => e.mock.calls.flat().map((a) => String(a))).join("\n");
    expect(tudo).not.toContain(SENHA_ATUAL);
    expect(tudo).not.toContain(SENHA_NOVA);
  });
});
