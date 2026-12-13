import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../../../shared/errors/AppError";
import { cifrar } from "../../../../shared/infra/cripto/cifraSimetrica";
import { senhas } from "../../../../shared/infra/cripto/senha";
import { gerarCodigoTotp, gerarSegredoTotp } from "../../../../shared/infra/totp/totp";
import { segredosAdmin } from "../../http/exigeConfiguracaoAdmin";
import type { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import { AlterarContaAdminService } from "./AlterarContaAdminService";
import { CriarAdminService } from "./CriarAdminService";
import { ListarAdminsService } from "./ListarAdminsService";

/**
 * core/0044 — os serviços de gestão das contas de super-admin, com o Prisma dublado.
 *
 * O que estes testes travam, por decisão da spec:
 * - **D2** toda escrita reautentica por TOTP no contador por conta do login; código errado é 401 `CODIGO_INVALIDO`,
 *   conta a falha e fica na trilha; conta bloqueada é 429 sem conferir nada;
 * - **D3** ninguém desativa a si mesmo — e a recusa vem ANTES de gastar tentativa de TOTP;
 * - **D4** redefinir/reativar não toca o segundo fator;
 * - **D5** o ator é relido sob a trava: desativado por outra transação enquanto esperava ⇒ não age;
 * - **D6** reativar gera senha nova e carimba `senhaAlteradaEm`;
 * - a trilha é gravada NA transação, com quem agiu e o alvo.
 */

const ATOR_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ALVO_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SEGREDO = gerarSegredoTotp();

function contaAtor(overrides: Record<string, unknown> = {}) {
  return {
    id: ATOR_ID,
    email: "ator@seabratech.com",
    nome: "Ator",
    ativo: true,
    totpAtivadoEm: new Date("2026-01-01"),
    totpSecretCifrado: cifrar(SEGREDO, segredosAdmin().totp),
    falhasTotp: 0,
    bloqueadoAte: null,
    ...overrides
  };
}

function linhaProjetada(overrides: Record<string, unknown> = {}) {
  return {
    id: ALVO_ID,
    nome: "Alvo",
    email: "alvo@seabratech.com",
    ativo: true,
    totpAtivadoEm: new Date("2026-02-01"),
    bloqueadoAte: null,
    criadoEm: new Date("2026-02-01"),
    ...overrides
  };
}

function montar({
  ator = contaAtor(),
  travadas = [
    { id: ATOR_ID, email: "ator@seabratech.com", ativo: true },
    { id: ALVO_ID, email: "alvo@seabratech.com", ativo: true }
  ],
  reservaOk = true,
  passoJaUsado = false
}: {
  ator?: unknown;
  travadas?: Array<{ id: string; email: string; ativo: boolean }>;
  reservaOk?: boolean;
  /** O passo do código já foi consumido por outra escrita (anti-replay). */
  passoJaUsado?: boolean;
} = {}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(travadas),
    platformAdmin: {
      create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(linhaProjetada({ email: data.email, nome: data.nome, totpAtivadoEm: null }))
      ),
      update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(linhaProjetada({ ativo: data.ativo ?? true }))
      )
    }
  };
  const prisma = {
    platformAdmin: {
      findUnique: vi.fn().mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === ATOR_ID ? ator : { email: "alvo@seabratech.com" })
      ),
      findMany: vi.fn(),
      // A reserva (incrementa), o consumo do passo (grava `totpUltimoPasso`) e o bloqueio no teto (count 0 aqui).
      updateMany: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        if ("falhasTotp" in data && typeof data.falhasTotp === "object") return Promise.resolve({ count: reservaOk ? 1 : 0 });
        if ("totpUltimoPasso" in data) return Promise.resolve({ count: passoJaUsado ? 0 : 1 });
        return Promise.resolve({ count: 0 });
      })
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    $transaction: vi.fn(async (cb: (t: typeof tx) => any) => cb(tx))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
  const registrar = vi.fn().mockResolvedValue(undefined);
  const registrarNa = vi.fn().mockResolvedValue(undefined);
  const auditoria = { registrar, registrarNa } as unknown as RegistrarAuditoriaService;
  return {
    prisma,
    tx,
    registrar,
    registrarNa,
    alterar: new AlterarContaAdminService(prisma, auditoria),
    criar: new CriarAdminService(prisma, auditoria)
  };
}

const ADMIN = { id: ATOR_ID, email: "ator@seabratech.com" };
const codigoCerto = () => gerarCodigoTotp(SEGREDO, new Date());
const codigoErrado = () => (codigoCerto() === "000000" ? "111111" : "000000");

async function erroDe(p: Promise<unknown>): Promise<AppError> {
  const r = await p.then(
    () => null,
    (e: unknown) => e
  );
  expect(r).toBeInstanceOf(AppError);
  return r as AppError;
}

beforeEach(() => {
  vi.restoreAllMocks();
  // bcrypt de verdade é lento e irrelevante aqui; o que importa é que o hash venha do pool e não seja a senha.
  vi.spyOn(senhas, "gerarHash").mockImplementation(async (s: string) => `hash(${s})`);
});

describe("[core/0044] D3 — ninguém desativa a si mesmo", () => {
  it("409 AUTO_DESATIVACAO, auditado, sem abrir transação — e DEPOIS do código (a trilha não vira canal sem custo)", async () => {
    const m = montar();
    const erro = await erroDe(
      m.alterar.execute({
        operacao: "desativar",
        alvoId: ATOR_ID,
        motivo: "teste",
        codigoTotp: codigoCerto(),
        admin: ADMIN
      })
    );
    expect(erro).toMatchObject({ statusCode: 409, code: "AUTO_DESATIVACAO" });
    // CR5/G7: a recusa só chega à trilha depois da reautenticação, que é limitada pelo contador por conta.
    expect(m.prisma.platformAdmin.updateMany).toHaveBeenCalled();
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
    expect(m.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: "admin.desativado", resultado: "recusado", alvoAdminEmail: ADMIN.email })
    );
  });

  it("redefinir a PRÓPRIA senha é permitido (suspeita de vazamento)", async () => {
    const m = montar({ travadas: [{ id: ATOR_ID, email: ADMIN.email, ativo: true }] });
    const saida = await m.alterar.execute({
      operacao: "senha",
      alvoId: ATOR_ID,
      motivo: "suspeita",
      codigoTotp: codigoCerto(),
      admin: ADMIN
    });
    expect(saida.senha).toEqual(expect.any(String));
  });
});

describe("[core/0044] D2 — reautenticação por TOTP no contador por conta", () => {
  it("código errado ⇒ 401 CODIGO_INVALIDO, falha contada, trilha `recusado`, nada escrito", async () => {
    const m = montar();
    const erro = await erroDe(
      m.alterar.execute({
        operacao: "desativar",
        alvoId: ALVO_ID,
        motivo: "teste",
        codigoTotp: codigoErrado(),
        admin: ADMIN
      })
    );
    expect(erro).toMatchObject({ statusCode: 401, code: "CODIGO_INVALIDO" });
    // A reserva incrementou o contador antes de conferir (o mesmo do login).
    expect(m.prisma.platformAdmin.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: ATOR_ID },
      data: { falhasTotp: { increment: 1 } }
    });
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
    expect(m.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: "admin.desativado",
        resultado: "recusado",
        alvoAdminEmail: "alvo@seabratech.com"
      })
    );
  });

  it("auto-desativação com código ERRADO ⇒ 401 do código, não 409 (sem oráculo de nada, sem trilha de graça)", async () => {
    const m = montar();
    const erro = await erroDe(
      m.alterar.execute({ operacao: "desativar", alvoId: ATOR_ID, motivo: "teste", codigoTotp: codigoErrado(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 401, code: "CODIGO_INVALIDO" });
  });

  it("anti-replay: código certo mas com o passo já consumido ⇒ 401 CODIGO_JA_USADO, falha contada, nada escrito", async () => {
    const m = montar({ passoJaUsado: true });
    const erro = await erroDe(
      m.alterar.execute({ operacao: "desativar", alvoId: ALVO_ID, motivo: "teste", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 401, code: "CODIGO_JA_USADO" });
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
    expect(m.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ resultado: "recusado", motivo: "código do autenticador já usado" })
    );
  });

  it("sem vaga no contador ⇒ 429 ADMIN_BLOQUEADO sem conferir o código", async () => {
    const m = montar({ reservaOk: false });
    const erro = await erroDe(
      m.criar.execute({
        nome: "Nova",
        email: "nova@seabratech.com",
        motivo: "entrou",
        codigoTotp: codigoCerto(),
        admin: ADMIN
      })
    );
    expect(erro).toMatchObject({ statusCode: 429, code: "ADMIN_BLOQUEADO" });
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("conta já bloqueada ⇒ 429 sem nem reservar", async () => {
    const m = montar({ ator: contaAtor({ bloqueadoAte: new Date(Date.now() + 60_000) }) });
    const erro = await erroDe(
      m.alterar.execute({ operacao: "senha", alvoId: ALVO_ID, motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 429 });
    expect(m.prisma.platformAdmin.updateMany).not.toHaveBeenCalled();
  });

  it("código certo consome o passo e devolve a vaga, numa escrita condicional", async () => {
    const m = montar();
    await m.alterar.execute({
      operacao: "senha",
      alvoId: ALVO_ID,
      motivo: "esqueceu",
      codigoTotp: codigoCerto(),
      admin: ADMIN
    });
    expect(m.prisma.platformAdmin.updateMany).toHaveBeenCalledWith({
      where: { id: ATOR_ID, OR: [{ totpUltimoPasso: null }, { totpUltimoPasso: { lt: expect.any(Number) } }] },
      data: { falhasTotp: 0, totpUltimoPasso: expect.any(Number) }
    });
  });

  it("ator desativado entre o portão e o serviço ⇒ 401 UNAUTHENTICATED (sessão morta)", async () => {
    const m = montar({ ator: contaAtor({ ativo: false }) });
    const erro = await erroDe(
      m.alterar.execute({ operacao: "senha", alvoId: ALVO_ID, motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 401, code: "UNAUTHENTICATED" });
  });
});

describe("[core/0044] D5 — o último admin, sob a trava", () => {
  it("trava ator e alvo com FOR UPDATE ordenado por id", async () => {
    const m = montar();
    await m.alterar.execute({
      operacao: "desativar",
      alvoId: ALVO_ID,
      motivo: "saiu",
      codigoTotp: codigoCerto(),
      admin: ADMIN
    });
    const sql = m.tx.$queryRaw.mock.calls[0]![0] as { strings: string[]; values: unknown[] };
    expect(sql.strings.join("?")).toMatch(/FROM platform_admins WHERE id IN \(.*\) ORDER BY id FOR UPDATE$/);
    expect(sql.values.sort()).toEqual([ATOR_ID, ALVO_ID].sort());
  });

  it("ator desativado por OUTRA transação enquanto esperava a trava ⇒ 401, nada escrito", async () => {
    // A desativa B enquanto B desativa A: esta transação esperou a outra e relê o ator já desligado.
    const m = montar({
      travadas: [
        { id: ATOR_ID, email: "ator@seabratech.com", ativo: false },
        { id: ALVO_ID, email: "alvo@seabratech.com", ativo: true }
      ]
    });
    const erro = await erroDe(
      m.alterar.execute({ operacao: "desativar", alvoId: ALVO_ID, motivo: "saiu", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 401, code: "UNAUTHENTICATED" });
    expect(m.tx.platformAdmin.update).not.toHaveBeenCalled();
    expect(m.registrarNa).not.toHaveBeenCalled();
  });

  it("desativa o outro e grava a trilha NA transação, com quem agiu e o alvo", async () => {
    const m = montar();
    const saida = await m.alterar.execute({
      operacao: "desativar",
      alvoId: ALVO_ID,
      motivo: "saiu da equipe",
      codigoTotp: codigoCerto(),
      admin: ADMIN,
      ip: "203.0.113.7"
    });
    expect(m.tx.platformAdmin.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ALVO_ID }, data: { ativo: false } })
    );
    expect(m.registrarNa).toHaveBeenCalledWith(m.tx, {
      adminId: ATOR_ID,
      adminEmail: "ator@seabratech.com",
      acao: "admin.desativado",
      resultado: "aplicado",
      motivo: "saiu da equipe",
      alvoAdminEmail: "alvo@seabratech.com",
      ip: "203.0.113.7"
    });
    expect(saida).not.toHaveProperty("senha");
    expect(saida.admin.ativo).toBe(false);
  });

  it("alvo inexistente ⇒ 404; alvo já desativado ⇒ 409", async () => {
    const semAlvo = montar({ travadas: [{ id: ATOR_ID, email: "ator@seabratech.com", ativo: true }] });
    expect(
      await erroDe(
        semAlvo.alterar.execute({ operacao: "desativar", alvoId: ALVO_ID, motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
      )
    ).toMatchObject({ statusCode: 404, code: "ADMIN_NAO_ENCONTRADO" });

    const jaInativo = montar({
      travadas: [
        { id: ATOR_ID, email: "ator@seabratech.com", ativo: true },
        { id: ALVO_ID, email: "alvo@seabratech.com", ativo: false }
      ]
    });
    for (const operacao of ["desativar", "senha"] as const) {
      expect(
        await erroDe(
          jaInativo.alterar.execute({ operacao, alvoId: ALVO_ID, motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
        )
      ).toMatchObject({ statusCode: 409, code: "ADMIN_INATIVO" });
    }
  });
});

describe("[core/0044] G3/G5 — senha gerada, e o segundo fator intocado (D4, D6)", () => {
  it("redefinir: hash novo + `senhaAlteradaEm` (derruba as sessões), sem tocar TOTP nem `ativo`", async () => {
    const m = montar();
    const antes = Date.now();
    const saida = await m.alterar.execute({
      operacao: "senha",
      alvoId: ALVO_ID,
      motivo: "esqueceu",
      codigoTotp: codigoCerto(),
      admin: ADMIN
    });
    const { data } = m.tx.platformAdmin.update.mock.calls[0]![0];
    expect(Object.keys(data).sort()).toEqual(["senhaAlteradaEm", "senhaHash"]);
    expect(data.senhaHash).toBe(`hash(${saida.senha})`);
    expect(data.senhaAlteradaEm.getTime()).toBeGreaterThanOrEqual(antes);
    expect(saida.senha).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("reativar: volta ATIVO e com senha nova — a credencial antiga não volta a valer", async () => {
    const m = montar({
      travadas: [
        { id: ATOR_ID, email: "ator@seabratech.com", ativo: true },
        { id: ALVO_ID, email: "alvo@seabratech.com", ativo: false }
      ]
    });
    const saida = await m.alterar.execute({
      operacao: "reativar",
      alvoId: ALVO_ID,
      motivo: "voltou",
      codigoTotp: codigoCerto(),
      admin: ADMIN
    });
    const { data } = m.tx.platformAdmin.update.mock.calls[0]![0];
    expect(Object.keys(data).sort()).toEqual(["ativo", "senhaAlteradaEm", "senhaHash"]);
    expect(data.ativo).toBe(true);
    expect(saida.senha).toEqual(expect.any(String));
    expect(m.registrarNa).toHaveBeenCalledWith(m.tx, expect.objectContaining({ acao: "admin.reativado" }));
  });

  it("reativar conta já ativa ⇒ 409 ADMIN_ATIVO, sem gerar nada", async () => {
    const m = montar();
    const erro = await erroDe(
      m.alterar.execute({ operacao: "reativar", alvoId: ALVO_ID, motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 409, code: "ADMIN_ATIVO" });
    expect(m.tx.platformAdmin.update).not.toHaveBeenCalled();
  });
});

describe("[core/0044] G2 — criar", () => {
  it("senha gerada só na resposta; banco recebe o hash e o relógio da aplicação; trilha na transação", async () => {
    const m = montar({ travadas: [{ id: ATOR_ID, email: "ator@seabratech.com", ativo: true }] });
    const saida = await m.criar.execute({
      nome: "Nova Pessoa",
      email: "nova@seabratech.com",
      motivo: "entrou no suporte",
      codigoTotp: codigoCerto(),
      admin: ADMIN
    });
    const { data } = m.tx.platformAdmin.create.mock.calls[0]![0];
    expect(Object.keys(data).sort()).toEqual(["email", "nome", "senhaAlteradaEm", "senhaHash"]);
    expect(data.senhaHash).toBe(`hash(${saida.senha})`);
    expect(data).not.toHaveProperty("totpSecretCifrado"); // o primeiro login obriga a ativar
    expect(saida.admin.totpAtivado).toBe(false);
    expect(m.registrarNa).toHaveBeenCalledWith(
      m.tx,
      expect.objectContaining({
        adminId: ATOR_ID,
        acao: "admin.criado",
        alvoAdminEmail: "nova@seabratech.com",
        motivo: "entrou no suporte"
      })
    );
    // A senha não vai à trilha em campo nenhum.
    expect(JSON.stringify(m.registrarNa.mock.calls)).not.toContain(saida.senha);
  });

  it("e-mail já cadastrado ⇒ 409 EMAIL_EM_USO", async () => {
    const m = montar({ travadas: [{ id: ATOR_ID, email: "ator@seabratech.com", ativo: true }] });
    m.tx.platformAdmin.create.mockRejectedValue(
      Object.assign(new Error("unique"), { code: "P2002", meta: { target: ["email"] } })
    );
    const erro = await erroDe(
      m.criar.execute({ nome: "Ana", email: "ator@seabratech.com", motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 409, code: "EMAIL_EM_USO" });
  });

  it("ator desativado sob a trava não cria", async () => {
    const m = montar({ travadas: [{ id: ATOR_ID, email: "ator@seabratech.com", ativo: false }] });
    const erro = await erroDe(
      m.criar.execute({ nome: "Ana", email: "ana@x.co", motivo: "x y z", codigoTotp: codigoCerto(), admin: ADMIN })
    );
    expect(erro).toMatchObject({ statusCode: 401 });
    expect(m.tx.platformAdmin.create).not.toHaveBeenCalled();
  });
});

describe("[core/0044] G1 — listar", () => {
  it("o `select` não pede hash, segredo nem contador, e a saída tem só booleanos derivados", async () => {
    const findMany = vi.fn().mockResolvedValue([
      linhaProjetada({ totpAtivadoEm: null, bloqueadoAte: new Date(Date.now() + 60_000) })
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const servico = new ListarAdminsService({ platformAdmin: { findMany } } as any);
    const [conta] = await servico.execute();
    const { select } = findMany.mock.calls[0]![0];
    expect(Object.keys(select).sort()).toEqual(
      ["ativo", "bloqueadoAte", "criadoEm", "email", "id", "nome", "totpAtivadoEm"].sort()
    );
    expect(conta).toEqual({
      id: ALVO_ID,
      nome: "Alvo",
      email: "alvo@seabratech.com",
      ativo: true,
      totpAtivado: false,
      bloqueado: true,
      criadoEm: new Date("2026-02-01")
    });
  });
});
