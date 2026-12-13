import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * BLOQUEIO POR CONTA NO SEGUNDO FATOR INTEIRO (core/0022, item #55) — teste HTTP.
 *
 * Antes, só `/admin/login/totp` escrevia o contador; `/admin/totp/ativar` e
 * `/admin/login/recuperacao` liam o bloqueio mas erravam de graça. E as três contavam DEPOIS do
 * palpite, o que deixava palpites concorrentes passarem do teto (achado A1 do `invariantes-guard`).
 *
 * O que trava:
 * 1. **As três rotas reservam no mesmo contador**, antes de conferir — errar na ativação e na
 *    recuperação também bloqueia, e bloqueio de uma rota fecha as outras.
 * 2. **Concorrência:** 10 palpites simultâneos ⇒ exatamente 5 conferidos.
 * 3. **Nada fica preso:** reserva órfã vira bloqueio; bloqueio expirado libera.
 * 4. **O rate-limit por IP não mudou** (10/15 min, compartilhado pelas três rotas).
 *
 * ⚠️ Arquivo PRÓPRIO, não um bloco do `admin.http.spec.ts`: o `adminDesafioRateLimiter` é
 * singleton de módulo e aquele arquivo já gasta 9 das 10 requisições da janela. Aqui cada teste
 * zera a chave do IP com `resetKey`.
 *
 * O `updateMany` do mock **aplica a condição** sobre um estado em memória (`conta`), de forma
 * síncrona — o equivalente, no event loop, ao `UPDATE … WHERE` reavaliado sob trava de linha. É
 * isso que faz os testes de teto e de concorrência valerem pelo COMPORTAMENTO, e não por qual
 * função foi chamada. A atomicidade real é do Postgres (registrado no plano, R2-2).
 */

interface EstadoConta {
  falhasTotp: number;
  bloqueadoAte: Date | null;
}

const { prismaMock, conta } = vi.hoisted(() => {
  const conta: EstadoConta = { falhasTotp: 0, bloqueadoAte: null };

  /** Avalia o `where` que `contaDoDesafio.ts` monta — só os operadores que ele usa. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function casa(where: any): boolean {
    const f = where.falhasTotp ?? {};
    if (f.lt !== undefined && !(conta.falhasTotp < f.lt)) return false;
    if (f.gte !== undefined && !(conta.falhasTotp >= f.gte)) return false;
    if (where.OR) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const algum = where.OR.some((c: any) =>
        c.bloqueadoAte === null
          ? conta.bloqueadoAte === null
          : conta.bloqueadoAte !== null && conta.bloqueadoAte.getTime() <= c.bloqueadoAte.lte.getTime()
      );
      if (!algum) return false;
    }
    return true;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function aplicar(data: any) {
    if (data.falhasTotp?.increment) conta.falhasTotp += data.falhasTotp.increment;
    else if (typeof data.falhasTotp === "number") conta.falhasTotp = data.falhasTotp;
    if ("bloqueadoAte" in data) conta.bloqueadoAte = data.bloqueadoAte;
  }

  const tx = {
    platformAdmin: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      update: vi.fn(async ({ data }: any) => {
        aplicar(data);
        return {};
      })
    },
    codigoRecuperacaoAdmin: { deleteMany: vi.fn(), createMany: vi.fn() }
  };

  return {
    conta,
    prismaMock: {
      __tx: tx,
      platformAdmin: {
        findUnique: vi.fn(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        update: vi.fn(async ({ data }: any) => {
          aplicar(data);
          return {};
        }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (!casa(where)) return { count: 0 };
          aplicar(data);
          return { count: 1 };
        })
      },
      codigoRecuperacaoAdmin: { deleteMany: vi.fn(), createMany: vi.fn() },
      auditoriaAdmin: { create: vi.fn(async () => ({})) },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      $transaction: vi.fn(async (cb: (t: typeof tx) => any) => cb(tx))
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";
import { env } from "../../env";
import { gerarCodigoTotp, gerarSegredoTotp } from "../../shared/infra/totp/totp";
import { cifrar } from "../../shared/infra/cripto/cifraSimetrica";
import { ADMIN, adminDaSessao } from "../../shared/testing/sessaoAdmin";
import { reiniciarLimitadoresAdminParaTestes } from "./http/adminRateLimiter";
import { senhas } from "../../shared/infra/cripto/senha";
import { MAX_FALHAS_TOTP } from "./services/auth/contaDoDesafio";

const app = createApp();
const SEGREDO_ADMIN = env.ADMIN_JWT_SECRET!;
const segredo = gerarSegredoTotp();

/** `req.ip` do supertest (sem `trust proxy` nos testes); a chave do limitador é o GRUPO dele (core/0026). */
const IP_DO_SUPERTEST = "::ffff:127.0.0.1";

const CODIGO_ERRADO = "000000";

type Rota = "/admin/login/totp" | "/admin/totp/ativar" | "/admin/login/recuperacao";

/**
 * A linha que `contaDoDesafio` lê. Por padrão reflete o estado ATUAL; `snapshot` congela o estado
 * de um instante — é como as requisições concorrentes enxergam a conta (todas leem antes de
 * qualquer uma escrever).
 */
function linhaDaConta(extra: Record<string, unknown> = {}, snapshot?: EstadoConta) {
  prismaMock.platformAdmin.findUnique.mockImplementation(async () => ({
    ...adminDaSessao(),
    senhaHash: "x",
    totpAtivadoEm: new Date(),
    totpSecretCifrado: cifrar(segredo, env.ADMIN_TOTP_KEY!),
    ...(snapshot ?? conta),
    ...extra
  }));
}

function desafio() {
  return jwt.sign({ typ: "desafio" }, SEGREDO_ADMIN, { subject: ADMIN.id });
}

function tentar(rota: Rota, codigo = CODIGO_ERRADO) {
  const corpo =
    rota === "/admin/login/recuperacao"
      ? { desafioToken: desafio(), codigo: codigo === CODIGO_ERRADO ? "codigo-que-nao-existe-1" : codigo }
      : { desafioToken: desafio(), codigo };
  return request(app).post(rota).send(corpo);
}

/** Reservas de tentativa — o `updateMany` com `falhasTotp: { lt: 5 }`. */
function reservas() {
  return prismaMock.platformAdmin.updateMany.mock.calls.filter(
    ([arg]) => arg.where.falhasTotp?.lt !== undefined
  ).length;
}

function auditoriasDeBloqueio() {
  return prismaMock.auditoriaAdmin.create.mock.calls.filter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ([arg]: any[]) => arg.data.acao === "admin.bloqueado"
  ).length;
}

beforeEach(async () => {
  vi.clearAllMocks();
  conta.falhasTotp = 0;
  conta.bloqueadoAte = null;
  await reiniciarLimitadoresAdminParaTestes([IP_DO_SUPERTEST]);
  prismaMock.codigoRecuperacaoAdmin.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany.mockResolvedValue({ count: 0 });
  linhaDaConta();
});

// ---------------------------------------------------------------------------

describe("[0022] ativação do TOTP conta falha", () => {
  it("S1 código errado: 401 e uma reserva no contador da conta", async () => {
    linhaDaConta({ totpAtivadoEm: null });

    const res = await tentar("/admin/totp/ativar");

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("CODIGO_INVALIDO");
    expect(res.body.token).toBeUndefined();
    expect(reservas()).toBe(1);
    expect(conta.falhasTotp).toBe(1);
  });

  it("S2 sem segredo é ESTADO, não palpite: 401 e nenhuma reserva", async () => {
    linhaDaConta({ totpAtivadoEm: null, totpSecretCifrado: null });

    const res = await tentar("/admin/totp/ativar");

    expect(res.status).toBe(401);
    expect(reservas()).toBe(0);
    expect(conta.falhasTotp).toBe(0);
  });

  it("S3 conta JÁ ativada também conta — senão a ativação seria um oráculo de TOTP sem teto", async () => {
    const res = await tentar("/admin/totp/ativar");

    expect(res.status).toBe(401);
    expect(conta.falhasTotp).toBe(1);
  });

  it("S4 a 5ª falha na ativação BLOQUEIA a conta e audita uma vez", async () => {
    linhaDaConta({ totpAtivadoEm: null });

    for (let i = 0; i < MAX_FALHAS_TOTP; i++) {
      expect((await tentar("/admin/totp/ativar")).status).toBe(401);
    }

    expect(conta.bloqueadoAte).not.toBeNull();
    expect(conta.bloqueadoAte!.getTime()).toBeGreaterThan(Date.now());
    expect(auditoriasDeBloqueio()).toBe(1);

    const depois = await tentar("/admin/totp/ativar", gerarCodigoTotp(segredo, new Date()));
    expect(depois.status).toBe(429);
    expect(depois.body.code).toBe("ADMIN_BLOQUEADO");
  });

  it("acerto na ativação zera o contador", async () => {
    linhaDaConta({ totpAtivadoEm: null });
    await tentar("/admin/totp/ativar");
    expect(conta.falhasTotp).toBe(1);

    const res = await tentar("/admin/totp/ativar", gerarCodigoTotp(segredo, new Date()));

    expect(res.status).toBe(200);
    expect(conta.falhasTotp).toBe(0);
  });
});

describe("[0022] código de recuperação conta falha", () => {
  it("S5 código inexistente: 401 e a falha fica gravada FORA da transação", async () => {
    const res = await tentar("/admin/login/recuperacao");

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    // A reserva é no prisma RAIZ — dentro do `tx` o rollback a desfaria.
    expect(reservas()).toBe(1);
    expect(prismaMock.__tx.platformAdmin.update).not.toHaveBeenCalled();
    expect(conta.falhasTotp).toBe(1);
  });

  it("S6 a 5ª falha na recuperação BLOQUEIA a conta e audita uma vez", async () => {
    for (let i = 0; i < MAX_FALHAS_TOTP; i++) {
      expect((await tentar("/admin/login/recuperacao")).status).toBe(401);
    }

    expect(conta.bloqueadoAte).not.toBeNull();
    expect(auditoriasDeBloqueio()).toBe(1);
  });

  it("S7 código válido: 200 e o contador zera DENTRO da transação que consome o código", async () => {
    await tentar("/admin/login/recuperacao");
    prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany.mockResolvedValue({ count: 1 });

    const res = await tentar("/admin/login/recuperacao", "codigo-de-recuperacao-valido");

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(prismaMock.__tx.platformAdmin.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { falhasTotp: 0, bloqueadoAte: null } })
    );
    expect(conta.falhasTotp).toBe(0);
  });
});

describe("[0022] um contador só — as três rotas", () => {
  it("falhas MISTURADAS somam: 2 no TOTP + 2 na ativação + 1 na recuperação bloqueiam", async () => {
    const rotas: Rota[] = [
      "/admin/login/totp",
      "/admin/login/totp",
      "/admin/totp/ativar",
      "/admin/totp/ativar",
      "/admin/login/recuperacao"
    ];
    for (const rota of rotas) {
      expect((await tentar(rota)).status).toBe(401);
    }

    expect(conta.bloqueadoAte).not.toBeNull();
    expect(auditoriasDeBloqueio()).toBe(1);
  });

  it("S8 bloqueio aplicado pela ativação/recuperação fecha o LOGIN por TOTP — sem tocar na chave", async () => {
    for (let i = 0; i < 3; i++) await tentar("/admin/totp/ativar");
    for (let i = 0; i < 2; i++) await tentar("/admin/login/recuperacao");
    expect(conta.bloqueadoAte).not.toBeNull();

    // Segredo ilegível: se a rota chegasse a decifrar, daria 500 — o 429 prova que parou antes.
    linhaDaConta({ totpSecretCifrado: "nao-e-um-segredo-cifrado" });
    const res = await tentar("/admin/login/totp", gerarCodigoTotp(segredo, new Date()));

    expect(res.status).toBe(429);
    expect(res.body.code).toBe("ADMIN_BLOQUEADO");
  });

  it("S9 reserva NEGADA recusa sem conferir — mesmo quando a leitura inicial não viu o bloqueio", async () => {
    // A linha lida é de ANTES do bloqueio (como numa corrida); o estado real já está bloqueado.
    conta.bloqueadoAte = new Date(Date.now() + 60_000);
    linhaDaConta({}, { falhasTotp: 0, bloqueadoAte: null });

    const recuperacao = await tentar("/admin/login/recuperacao", "codigo-de-recuperacao-valido");
    expect(recuperacao.status).toBe(429);
    expect(prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany).not.toHaveBeenCalled();

    linhaDaConta({ totpSecretCifrado: "nao-e-um-segredo-cifrado" }, { falhasTotp: 0, bloqueadoAte: null });
    const totp = await tentar("/admin/login/totp", gerarCodigoTotp(segredo, new Date()));
    expect(totp.status).toBe(429);
  });
});

describe("[0022] concorrência e estados-limite", () => {
  it("S10 🔴 10 palpites SIMULTÂNEOS: exatamente 5 conferidos, 5 recusados sem conferir", async () => {
    // Todas as requisições leem a conta "limpa" — é o cenário do achado A1, em que a leitura
    // inicial não protege nada. Mistura as duas rotas de 6 dígitos.
    linhaDaConta({}, { falhasTotp: 0, bloqueadoAte: null });

    const respostas = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        tentar(i % 2 === 0 ? "/admin/login/totp" : "/admin/totp/ativar")
      )
    );
    const status = respostas.map((r) => r.status);

    expect(status.filter((s) => s === 401)).toHaveLength(MAX_FALHAS_TOTP);
    expect(status.filter((s) => s === 429)).toHaveLength(10 - MAX_FALHAS_TOTP);
    expect(respostas.every((r) => r.body.code !== "RATE_LIMITED")).toBe(true);
    expect(respostas.every((r) => r.body.token === undefined)).toBe(true);
    expect(conta.bloqueadoAte).not.toBeNull();
    expect(auditoriasDeBloqueio()).toBe(1);
  });

  it("S11 reserva ÓRFÃ (contador no teto sem bloqueio) vira bloqueio — nada fica preso", async () => {
    conta.falhasTotp = MAX_FALHAS_TOTP;
    linhaDaConta();

    const res = await tentar("/admin/login/totp", gerarCodigoTotp(segredo, new Date()));

    expect(res.status).toBe(429);
    expect(conta.bloqueadoAte).not.toBeNull();
    expect(conta.falhasTotp).toBe(0);
    expect(auditoriasDeBloqueio()).toBe(1);
  });

  it("S12 bloqueio EXPIRADO libera a reserva de novo", async () => {
    conta.bloqueadoAte = new Date(Date.now() - 1000);
    linhaDaConta();

    const res = await tentar("/admin/login/totp", gerarCodigoTotp(segredo, new Date()));

    expect(res.status).toBe(200);
    expect(conta.bloqueadoAte).toBeNull();
    expect(conta.falhasTotp).toBe(0);
  });

  it("S14 regressão: o login por TOTP continua bloqueando na 5ª falha", async () => {
    for (let i = 0; i < MAX_FALHAS_TOTP; i++) {
      expect((await tentar("/admin/login/totp")).status).toBe(401);
    }

    expect(conta.bloqueadoAte).not.toBeNull();
    expect((await tentar("/admin/login/totp", gerarCodigoTotp(segredo, new Date()))).status).toBe(429);
  });
});

describe("[0022] o rate-limit por IP NÃO mudou para o ERRO", () => {
  it("S13 10 erros por IP a cada 15 min, COMPARTILHADOS pelas rotas de desafio: o 11º é RATE_LIMITED", async () => {
    // core/0043 (D3, CR3): desde que o acerto deixou de contar, o S13 mede só ERRO. O bloqueio por conta não
    // pode entrar no caminho: conta sem segredo, em que TOTP e ativação recusam por ESTADO, sem reservar.
    linhaDaConta({ totpAtivadoEm: null, totpSecretCifrado: null });

    const rotas: Rota[] = ["/admin/login/totp", "/admin/totp/ativar"];
    for (let i = 0; i < 10; i++) {
      const res = await tentar(rotas[i % 2]!);
      expect(res.status).toBe(401);
    }

    const decima_primeira = await tentar("/admin/login/recuperacao");
    expect(decima_primeira.status).toBe(429);
    expect(decima_primeira.body.code).toBe("RATE_LIMITED");
    expect(reservas()).toBe(0);
  });
});

describe("[core/0043] o acerto não gasta a cota (#57, D3)", () => {
  it("12 códigos de recuperação CERTOS seguidos, da mesma rede: nenhum 429", async () => {
    // Recarregar a área administrativa desloga (D1 da 0008) e cada recarga é um login inteiro. Contando o
    // acerto, o operador se trancava fora sozinho.
    linhaDaConta({ totpAtivadoEm: null, totpSecretCifrado: null });
    prismaMock.__tx.codigoRecuperacaoAdmin.deleteMany.mockResolvedValue({ count: 1 });

    for (let i = 0; i < 12; i++) {
      const res = await tentar("/admin/login/recuperacao", "codigo-de-recuperacao-valido");
      expect(res.status, `tentativa ${i + 1}`).toBe(200);
    }
  });

  it("6 senhas CERTAS seguidas no `POST /admin/login`: nenhum 429; 5 erradas + 1: 429", async () => {
    const conferir = vi.spyOn(senhas, "conferir").mockResolvedValue(true);
    for (let i = 0; i < 6; i++) {
      const res = await request(app).post("/admin/login").send({ email: ADMIN.email, senha: "certa" });
      expect(res.status, `login ${i + 1}`).toBe(200);
      expect(res.body.desafio).toBe("totp");
    }

    conferir.mockResolvedValue(false);
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post("/admin/login").send({ email: ADMIN.email, senha: "errada" });
      expect(res.status, `erro ${i + 1}`).toBe(401);
    }
    const sexto = await request(app).post("/admin/login").send({ email: ADMIN.email, senha: "errada" });
    expect(sexto.status).toBe(429);
    conferir.mockRestore();
  });
});
