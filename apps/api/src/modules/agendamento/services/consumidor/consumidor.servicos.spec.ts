import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  DIAS_MAXIMOS_SESSAO_CONSUMIDOR,
  MAX_ENTRADAS_POR_EMAIL_DIA,
  MAX_TENTATIVAS_CODIGO,
  SEGUNDOS_ENTRE_CODIGOS
} from "@aurea/contracts";
import { env } from "../../../../env";
import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { EnviarEmailService } from "../../../../shared/infra/email/EnviarEmailService";
import type { CanalNotificacao, ConteudoNotificacao } from "../../../../shared/infra/email/CanalNotificacao";
import { hashToken } from "../../../../shared/infra/tokens/tokenOpaco";
import { AppError } from "../../../../shared/errors/AppError";
import { criarPrismaConsumidorFake } from "./prismaConsumidorFake";
import { SolicitarCodigoConsumidorService } from "./SolicitarCodigoConsumidorService";
import { EntrarConsumidorService } from "./EntrarConsumidorService";
import { LerSessaoConsumidorService } from "./LerSessaoConsumidorService";
import { SairConsumidorService } from "./SairConsumidorService";
import { ExcluirContaConsumidorService } from "./ExcluirContaConsumidorService";
import { LimiteEmVoo } from "./semaforo";
import { hashCodigo } from "./codigoAcesso";

/**
 * Serviços do acesso do consumidor (agendamento/0023) — regras, tetos e corridas.
 * A cadeia HTTP (rate-limit, portões, cookie, uniformidade da resposta) está em
 * `consumidor.http.spec.ts`.
 */

const T1 = "tenant-1";
const T2 = "tenant-2";
const EMAIL = "ana@exemplo.com";
const DIA_MS = 24 * 60 * 60 * 1000;

function montar(opcoes: { contadores?: HoldStore } = {}) {
  const banco = criarPrismaConsumidorFake();
  const contadores = opcoes.contadores ?? new HoldStoreMemoria();
  let agora = new Date("2026-09-24T12:00:00Z");
  const relogio = { agora: () => agora };
  const enviados: { destino: string; conteudo: ConteudoNotificacao }[] = [];
  const canal: CanalNotificacao = {
    tipo: "email",
    enviar: vi.fn(async (destino: string, conteudo: ConteudoNotificacao) => {
      enviados.push({ destino, conteudo });
    })
  };
  const prisma = banco.prisma as unknown as PrismaClient;
  const email = new EnviarEmailService(canal, contadores);
  return {
    ...banco,
    contadores,
    enviados,
    avancar: (ms: number) => {
      agora = new Date(agora.getTime() + ms);
    },
    agora: () => agora,
    solicitar: new SolicitarCodigoConsumidorService(prisma, contadores, relogio, email),
    entrar: new EntrarConsumidorService(prisma, contadores, relogio),
    ler: new LerSessaoConsumidorService(prisma, relogio),
    sair: new SairConsumidorService(prisma),
    excluir: new ExcluirContaConsumidorService(prisma),
    /** O código do último e-mail enviado para `destino`. */
    ultimoCodigo: (destino = EMAIL) => {
      const e = [...enviados].reverse().find((x) => x.destino === destino);
      return e?.conteudo.texto.match(/\b\d{6}\b/)?.[0];
    }
  };
}

async function falhaComCodigoInvalido(p: Promise<unknown>) {
  const erro = await p.then(
    () => null,
    (e: unknown) => e
  );
  expect(erro).toBeInstanceOf(AppError);
  expect(erro).toMatchObject({
    statusCode: 400,
    code: "CODIGO_INVALIDO",
    message: "Código inválido ou expirado. Peça um novo."
  });
}

describe("SolicitarCodigoConsumidorService (0023, D2)", () => {
  it("envia um código de 6 dígitos e grava só o HMAC, amarrado ao tenant", async () => {
    const s = montar();
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    const codigo = s.ultimoCodigo();
    expect(codigo).toMatch(/^\d{6}$/);
    expect(s.codigos).toHaveLength(1);
    expect(s.codigos[0]!.tenantId).toBe(T1);
    expect(s.codigos[0]!.codigoHash).toBe(hashCodigo(T1, EMAIL, codigo!));
    expect(JSON.stringify(s.codigos)).not.toContain(codigo);
    // C11: pedir código não cria consumidor.
    expect(s.consumidores).toHaveLength(0);
  });

  it("pedir de novo em menos de 60 s não envia, não grava e não gasta teto nenhum", async () => {
    const s = montar();
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });
    const hash = s.codigos[0]!.codigoHash;
    s.avancar(SEGUNDOS_ENTRE_CODIGOS * 1000 - 1);
    const incr = vi.spyOn(s.contadores, "incrementarPorIp");

    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.enviados).toHaveLength(1);
    expect(s.codigos[0]!.codigoHash).toBe(hash);
    expect(incr).not.toHaveBeenCalled();
  });

  it("depois de 60 s, um código novo SUBSTITUI o anterior e zera as tentativas", async () => {
    const s = montar();
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });
    s.codigos[0]!.tentativas = 3;
    s.avancar(SEGUNDOS_ENTRE_CODIGOS * 1000);

    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.codigos).toHaveLength(1);
    expect(s.codigos[0]!.tentativas).toBe(0);
    expect(s.codigos[0]!.codigoHash).toBe(hashCodigo(T1, EMAIL, s.ultimoCodigo()!));
  });

  it("teto do tenant barra NOVOS sem gravar nem enviar", async () => {
    const s = montar();
    for (let i = 0; i < env.NOTIF_TENANT_LIMITE; i++) {
      await s.contadores.incrementarPorIp(`consumidor:codigo:tenant:${T1}`, 60_000);
    }
    const deleteMany = vi.spyOn(s.prisma.codigoAcessoConsumidor, "deleteMany");

    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.enviados).toHaveLength(0);
    expect(s.codigos).toHaveLength(0);
    // Requisição barrada não escreve — nem a limpeza.
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it("quem já é consumidor do tenant NÃO é barrado nem gasta o teto do tenant (S1)", async () => {
    const s = montar();
    s.consumidores.push({
      id: "c1",
      tenantId: T1,
      email: EMAIL,
      nome: null,
      telefone: null,
      criadoEm: new Date()
    });
    for (let i = 0; i < env.NOTIF_TENANT_LIMITE; i++) {
      await s.contadores.incrementarPorIp(`consumidor:codigo:tenant:${T1}`, 60_000);
    }

    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.enviados).toHaveLength(1);
    expect(await s.contadores.incrementarPorIp(`consumidor:codigo:tenant:${T1}`, 60_000)).toBe(
      env.NOTIF_TENANT_LIMITE + 1
    );
  });

  it("esgotar o balde global dos NOVOS não barra quem já é consumidor (N1)", async () => {
    const s = montar();
    s.consumidores.push({
      id: "c1",
      tenantId: T1,
      email: EMAIL,
      nome: null,
      telefone: null,
      criadoEm: new Date()
    });
    for (let i = 0; i < env.CONSUMIDOR_CODIGO_GLOBAL_LIMITE; i++) {
      await s.contadores.incrementarPorIp("consumidor:codigo:global:novos", 60_000);
    }

    await s.solicitar.execute({ tenantId: T1, email: "novo@exemplo.com" });
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.enviados.map((e) => e.destino)).toEqual([EMAIL]);
  });

  it("o balde dos conhecidos também tem teto", async () => {
    const s = montar();
    s.consumidores.push({
      id: "c1",
      tenantId: T1,
      email: EMAIL,
      nome: null,
      telefone: null,
      criadoEm: new Date()
    });
    for (let i = 0; i < env.CONSUMIDOR_CODIGO_CONHECIDOS_LIMITE; i++) {
      await s.contadores.incrementarPorIp("consumidor:codigo:global:conhecidos", 60_000);
    }

    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.enviados).toHaveLength(0);
  });

  it("a limpeza só apaga códigos vencidos do PRÓPRIO tenant (invariante 1)", async () => {
    const s = montar();
    const vencido = new Date(s.agora().getTime() - 1);
    s.codigos.push(
      { id: "a", tenantId: T1, email: "x@y.com", codigoHash: "h", expiraEm: vencido, tentativas: 0, ultimoEnvioEm: vencido },
      { id: "b", tenantId: T2, email: "x@y.com", codigoHash: "h", expiraEm: vencido, tentativas: 0, ultimoEnvioEm: vencido }
    );

    await s.solicitar.execute({ tenantId: T1, email: EMAIL });

    expect(s.codigos.map((c) => c.id)).toContain("b");
    expect(s.codigos.map((c) => c.id)).not.toContain("a");
  });

  it("usa o orçamento de envio PRÓPRIO do consumidor (S2)", async () => {
    const s = montar();
    const incr = vi.spyOn(s.contadores, "incrementarPorIp");
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });
    expect(incr.mock.calls.map((c) => c[0])).toContain(`email:consumidor:destino:${EMAIL}`);
    expect(incr.mock.calls.map((c) => c[0])).not.toContain(`email:core:destino:${EMAIL}`);
  });
});

describe("EntrarConsumidorService (0023, D4)", () => {
  async function comCodigo(s: ReturnType<typeof montar>, tenantId = T1, email = EMAIL) {
    await s.solicitar.execute({ tenantId, email });
    return s.ultimoCodigo(email)!;
  }

  it("código certo: cria o consumidor, a sessão de 30 dias e gasta o código", async () => {
    const s = montar();
    const codigo = await comCodigo(s);

    const out = await s.entrar.execute({ tenantId: T1, email: EMAIL, codigo });

    expect(out.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(out.consumidor).toEqual({ email: EMAIL, nome: null, telefone: null });
    expect(s.consumidores).toHaveLength(1);
    expect(s.consumidores[0]!.tenantId).toBe(T1);
    expect(s.sessoes).toHaveLength(1);
    expect(s.sessoes[0]!.tokenHash).toBe(hashToken(out.token));
    expect(s.sessoes[0]!.tenantId).toBe(T1);
    expect(s.sessoes[0]!.expiraEm.getTime() - s.agora().getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(s.codigos).toHaveLength(0);
    // Uso único (C8).
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo }));
  });

  it("na segunda vez, reusa o mesmo consumidor", async () => {
    const s = montar();
    await s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: await comCodigo(s) });
    s.avancar(SEGUNDOS_ENTRE_CODIGOS * 1000);
    await s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: await comCodigo(s) });

    expect(s.consumidores).toHaveLength(1);
    expect(s.sessoes).toHaveLength(2);
  });

  it("vencido, inexistente, errado e esgotado dão o MESMO erro (C9)", async () => {
    const s = montar();
    // inexistente
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: "123456" }));
    // errado
    const codigo = await comCodigo(s);
    const errado = codigo === "000000" ? "000001" : "000000";
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: errado }));
    // vencido
    s.avancar(10 * 60 * 1000);
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo }));
  });

  it("na 5ª tentativa errada o código morre — nem o certo entra depois", async () => {
    const s = montar();
    const codigo = await comCodigo(s);
    const errado = codigo === "000000" ? "000001" : "000000";
    for (let i = 0; i < MAX_TENTATIVAS_CODIGO; i++) {
      await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: errado }));
    }
    expect(s.codigos).toHaveLength(0);
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo }));
    expect(s.sessoes).toHaveLength(0);
  });

  it("CORRIDA: 7 palpites simultâneos — só 5 reservam tentativa; o certo, 7º, não entra (A1)", async () => {
    const s = montar();
    const codigo = await comCodigo(s);
    const errados = ["111111", "222222", "333333", "444444", "555555", "666666"].filter(
      (c) => c !== codigo
    ).slice(0, 6);
    const reservas: number[] = [];
    const original = s.prisma.codigoAcessoConsumidor.updateMany;
    s.prisma.codigoAcessoConsumidor.updateMany = async (args) => {
      const r = await original(args);
      reservas.push(r.count);
      return r;
    };

    const resultados = await Promise.allSettled(
      [...errados, codigo].map((c) => s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: c }))
    );

    // Todos leram `tentativas = 0` ao mesmo tempo; sem a reserva antes de comparar, o 7º (certo)
    // entraria. Com ela, só 5 reservam e o resto nem compara.
    expect(reservas.filter((n) => n === 1)).toHaveLength(MAX_TENTATIVAS_CODIGO);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(0);
    expect(s.sessoes).toHaveLength(0);
  });

  it("CORRIDA acima do teto diário: 20 palpites simultâneos, só 10 passam do INCR (C10)", async () => {
    const s = montar();
    await comCodigo(s);
    const leituras = vi.spyOn(s.prisma.codigoAcessoConsumidor, "findUnique");
    const palpites = Array.from({ length: 20 }, (_, i) => String(100000 + i));

    await Promise.allSettled(
      palpites.map((c) => s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: c }))
    );

    expect(leituras).toHaveBeenCalledTimes(MAX_ENTRADAS_POR_EMAIL_DIA);
  });

  it("CORRIDA: duas entradas simultâneas com o código certo → uma sessão só (C8)", async () => {
    const s = montar();
    const codigo = await comCodigo(s);

    const r = await Promise.allSettled([
      s.entrar.execute({ tenantId: T1, email: EMAIL, codigo }),
      s.entrar.execute({ tenantId: T1, email: EMAIL, codigo })
    ]);

    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(s.sessoes).toHaveLength(1);
    expect(s.consumidores).toHaveLength(1);
  });

  it("o código do tenant A não entra no tenant B (invariante 1)", async () => {
    const s = montar();
    const codigo = await comCodigo(s, T1);
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: T2, email: EMAIL, codigo }));
    expect(s.sessoes).toHaveLength(0);
  });

  it("teto de 10 ERRADAS por e-mail em 24 h, somando estabelecimentos (C10)", async () => {
    const s = montar();
    for (let i = 0; i < MAX_ENTRADAS_POR_EMAIL_DIA; i++) {
      await falhaComCodigoInvalido(
        s.entrar.execute({ tenantId: i % 2 ? T1 : T2, email: EMAIL, codigo: "000000" })
      );
    }
    // Agora nem o código certo, em outro estabelecimento, passa.
    const codigo = await comCodigo(s, "tenant-3");
    await falhaComCodigoInvalido(s.entrar.execute({ tenantId: "tenant-3", email: EMAIL, codigo }));
    // O código não foi consumido: o teto barrou antes de olhar.
    expect(s.codigos).toHaveLength(1);
  });

  it("entradas CERTAS devolvem a tentativa: 11 no mesmo dia passam (A5 do agendar)", async () => {
    const s = montar();
    // Códigos plantados direto: pedir 11 pelo serviço esbarraria (de propósito) no orçamento de
    // envio por destino, que não é o que este teste mede.
    for (let i = 0; i <= MAX_ENTRADAS_POR_EMAIL_DIA; i++) {
      const tenant = `tenant-${i}`;
      s.codigos.push({
        id: `cod-${i}`,
        tenantId: tenant,
        email: EMAIL,
        codigoHash: hashCodigo(tenant, EMAIL, "424242"),
        expiraEm: new Date(s.agora().getTime() + 60_000),
        tentativas: 0,
        ultimoEnvioEm: s.agora()
      });
      await s.entrar.execute({ tenantId: tenant, email: EMAIL, codigo: "424242" });
    }
    expect(s.sessoes).toHaveLength(MAX_ENTRADAS_POR_EMAIL_DIA + 1);
  });

  it("CORRIDA: duas entradas certas simultâneas devolvem a tentativa UMA vez só", async () => {
    const s = montar();
    const codigo = await comCodigo(s);
    const devolver = vi.spyOn(s.contadores, "devolver");

    await Promise.allSettled([
      s.entrar.execute({ tenantId: T1, email: EMAIL, codigo }),
      s.entrar.execute({ tenantId: T1, email: EMAIL, codigo })
    ]);

    expect(devolver).toHaveBeenCalledTimes(1);
  });

  it("falha do Redis ao devolver a tentativa não derruba a entrada", async () => {
    const contadores = new HoldStoreMemoria();
    vi.spyOn(contadores, "devolver").mockRejectedValue(new Error("redis fora"));
    const s = montar({ contadores });
    const out = await s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: await comCodigo(s) });
    expect(out.consumidor.email).toBe(EMAIL);
  });

  it("Redis fora no teto por e-mail: falha FECHADA, antes de ler qualquer código", async () => {
    const contadores = new HoldStoreMemoria();
    const s = montar({ contadores });
    const codigo = await comCodigo(s);
    vi.spyOn(contadores, "incrementarPorIp").mockRejectedValue(new Error("redis fora"));
    s.chamadas.length = 0;

    await expect(s.entrar.execute({ tenantId: T1, email: EMAIL, codigo })).rejects.toThrow(
      "redis fora"
    );
    expect(s.chamadas).toEqual([]);
  });
});

describe("LerSessaoConsumidorService (0023, D6)", () => {
  async function comSessao(s: ReturnType<typeof montar>, tenantId = T1) {
    await s.solicitar.execute({ tenantId, email: EMAIL });
    return (await s.entrar.execute({ tenantId, email: EMAIL, codigo: s.ultimoCodigo()! })).token;
  }

  it("sessão válida do mesmo tenant → consumidor", async () => {
    const s = montar();
    const token = await comSessao(s);
    const lida = await s.ler.execute({ tenantId: T1, token, renovar: true });
    expect(lida?.consumidor.email).toBe(EMAIL);
    expect(lida?.renovada).toBe(false);
  });

  it("sessão de OUTRO tenant → anônimo, sem erro (C13)", async () => {
    const s = montar();
    const token = await comSessao(s, T1);
    expect(await s.ler.execute({ tenantId: T2, token, renovar: true })).toBeNull();
  });

  it("consumidor de outro tenant na mesma sessão (linha inconsistente) → anônimo (I-3)", async () => {
    const s = montar();
    const token = await comSessao(s, T1);
    s.consumidores[0]!.tenantId = T2;
    expect(await s.ler.execute({ tenantId: T1, token, renovar: true })).toBeNull();
  });

  it("token malformado não consulta o banco; vencido vira anônimo", async () => {
    const s = montar();
    const token = await comSessao(s);
    s.chamadas.length = 0;
    expect(await s.ler.execute({ tenantId: T1, token: "lixo", renovar: true })).toBeNull();
    expect(s.chamadas).toEqual([]);

    s.avancar(30 * 24 * 60 * 60 * 1000);
    expect(await s.ler.execute({ tenantId: T1, token, renovar: true })).toBeNull();
  });

  it("renova depois de 24 h (mais 30 dias), no máximo uma vez por dia, e nunca no SemRenovar", async () => {
    const s = montar();
    const token = await comSessao(s);
    s.avancar(23 * 60 * 60 * 1000);
    expect((await s.ler.execute({ tenantId: T1, token, renovar: true }))?.renovada).toBe(false);

    s.avancar(60 * 60 * 1000);
    expect((await s.ler.execute({ tenantId: T1, token, renovar: false }))?.renovada).toBe(false);

    const lida = await s.ler.execute({ tenantId: T1, token, renovar: true });
    expect(lida?.renovada).toBe(true);
    expect(s.sessoes[0]!.expiraEm.getTime() - s.agora().getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect((await s.ler.execute({ tenantId: T1, token, renovar: true }))?.renovada).toBe(false);
  });

  it("a entrada grava `criadoEm` do relógio (âncora do teto absoluto, 0024 D5)", async () => {
    const s = montar();
    await comSessao(s);
    expect(s.sessoes[0]!.criadoEm.getTime()).toBe(s.agora().getTime());
  });

  it("teto absoluto de 180 dias: usada todo dia, a sessão morre no limite (0024, C12)", async () => {
    const s = montar();
    const token = await comSessao(s);
    const entrada = s.agora().getTime();
    const limite = entrada + DIAS_MAXIMOS_SESSAO_CONSUMIDOR * DIA_MS;

    // Uso diário até perto do teto: a validade nunca passa do limite.
    for (let dia = 1; dia < DIAS_MAXIMOS_SESSAO_CONSUMIDOR; dia++) {
      s.avancar(DIA_MS);
      expect(await s.ler.execute({ tenantId: T1, token, renovar: true })).not.toBeNull();
      expect(s.sessoes[0]!.expiraEm.getTime()).toBeLessThanOrEqual(limite);
    }

    s.avancar(DIA_MS); // dia 180
    expect(s.sessoes[0]!.expiraEm.getTime()).toBe(limite);
    expect(await s.ler.execute({ tenantId: T1, token, renovar: true })).toBeNull();
  });

  it("a 170 dias, renovar leva ao limite (não +30 d); encostada nele, não escreve mais", async () => {
    const s = montar();
    const token = await comSessao(s);
    const limite = s.agora().getTime() + DIAS_MAXIMOS_SESSAO_CONSUMIDOR * DIA_MS;
    // Estado no dia 170: renovada pela última vez há 25 dias (vale mais 5).
    s.avancar(170 * DIA_MS);
    s.sessoes[0]!.expiraEm = new Date(s.agora().getTime() + 5 * DIA_MS);
    s.sessoes[0]!.renovadaEm = new Date(s.agora().getTime() - 25 * DIA_MS);

    const lida = await s.ler.execute({ tenantId: T1, token, renovar: true });
    expect(lida?.renovada).toBe(true);
    expect(s.sessoes[0]!.expiraEm.getTime()).toBe(limite);

    s.avancar(DIA_MS);
    s.chamadas.length = 0;
    const deNovo = await s.ler.execute({ tenantId: T1, token, renovar: true });
    expect(deNovo?.renovada).toBe(false);
    expect(s.chamadas).not.toContain("sessaoConsumidor.updateMany");
  });

  it("com `expiraEm` no futuro, passar do teto já vira anônimo", async () => {
    const s = montar();
    const token = await comSessao(s);
    s.sessoes[0]!.expiraEm = new Date(s.agora().getTime() + 400 * DIA_MS);
    s.avancar(DIAS_MAXIMOS_SESSAO_CONSUMIDOR * DIA_MS);
    expect(await s.ler.execute({ tenantId: T1, token, renovar: false })).toBeNull();
  });
});

describe("SairConsumidorService (0023; 0024 C14 — todos os aparelhos)", () => {
  function sessao(id: string, tenantId: string, consumidorId: string) {
    return {
      id,
      tenantId,
      consumidorId,
      tokenHash: `h-${id}`,
      expiraEm: new Date(),
      renovadaEm: new Date(),
      criadoEm: new Date()
    };
  }

  it("apaga TODAS as sessões do consumidor no tenant — e só elas (S1 do guard)", async () => {
    const s = montar();
    s.sessoes.push(
      sessao("celular", T1, "c1"),
      sessao("notebook", T1, "c1"),
      sessao("outra-pessoa", T1, "c2"),
      // O mesmo e-mail em outro estabelecimento é outro consumidor (P1), com outro id.
      sessao("outro-estabelecimento", T2, "c1-t2")
    );
    await s.sair.execute({ tenantId: T1, consumidorId: "c1" });
    expect(s.sessoes.map((x) => x.id).sort()).toEqual(["outra-pessoa", "outro-estabelecimento"]);
  });

  it("o tenant filtra: o id do consumidor com o tenant errado não apaga nada (invariante 1)", async () => {
    const s = montar();
    s.sessoes.push(sessao("s1", T1, "c1"));
    await s.sair.execute({ tenantId: T2, consumidorId: "c1" });
    expect(s.sessoes).toHaveLength(1);
  });

  it("depois do Sair num aparelho, a sessão do outro aparelho vira anônima", async () => {
    const s = montar();
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });
    const celular = (await s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: s.ultimoCodigo()! }))
      .token;
    s.avancar(61 * 1000);
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });
    const notebook = (
      await s.entrar.execute({ tenantId: T1, email: EMAIL, codigo: s.ultimoCodigo()! })
    ).token;

    const lida = await s.ler.execute({ tenantId: T1, token: celular, renovar: false });
    await s.sair.execute({ tenantId: T1, consumidorId: lida!.consumidor.id });

    expect(await s.ler.execute({ tenantId: T1, token: notebook, renovar: true })).toBeNull();
    expect(await s.ler.execute({ tenantId: T1, token: celular, renovar: true })).toBeNull();
  });
});

describe("ExcluirContaConsumidorService (0041, #109)", () => {
  async function entrarComo(s: ReturnType<typeof montar>, tenantId: string, email = EMAIL) {
    await s.solicitar.execute({ tenantId, email });
    const { token } = await s.entrar.execute({ tenantId, email, codigo: s.ultimoCodigo(email)! });
    const lida = await s.ler.execute({ tenantId, token, renovar: false });
    return { token, consumidor: lida!.consumidor };
  }

  it("apaga as sessões (todos os aparelhos), o código vivo e o cadastro — numa transação", async () => {
    const s = montar();
    const celular = await entrarComo(s, T1);
    s.avancar(61 * 1000);
    const notebook = await entrarComo(s, T1);
    // Um código vivo pedido depois (ainda não usado).
    s.avancar(61 * 1000);
    await s.solicitar.execute({ tenantId: T1, email: EMAIL });
    expect(s.codigos.some((c) => c.tenantId === T1 && c.email === EMAIL)).toBe(true);

    await s.excluir.execute({ tenantId: T1, consumidorId: celular.consumidor.id, email: EMAIL });

    expect(s.consumidores.filter((c) => c.tenantId === T1)).toHaveLength(0);
    expect(s.sessoes.filter((x) => x.tenantId === T1)).toHaveLength(0);
    expect(s.codigos.filter((c) => c.tenantId === T1)).toHaveLength(0);
    expect(s.chamadas).toContain("consumidor.deleteMany");
    expect(await s.ler.execute({ tenantId: T1, token: notebook.token, renovar: true })).toBeNull();
    expect(await s.ler.execute({ tenantId: T1, token: celular.token, renovar: true })).toBeNull();
  });

  it("o mesmo e-mail em OUTRO estabelecimento e outras pessoas do mesmo não são tocados (C5, invariante 1)", async () => {
    const s = montar();
    const ana = await entrarComo(s, T1);
    const anaNoOutro = await entrarComo(s, T2);
    const bia = await entrarComo(s, T1, "bia@exemplo.com");

    await s.excluir.execute({ tenantId: T1, consumidorId: ana.consumidor.id, email: EMAIL });

    expect(s.consumidores.map((c) => `${c.tenantId}:${c.email}`).sort()).toEqual([
      `${T1}:bia@exemplo.com`,
      `${T2}:${EMAIL}`
    ]);
    expect(await s.ler.execute({ tenantId: T2, token: anaNoOutro.token, renovar: false })).not.toBeNull();
    expect(await s.ler.execute({ tenantId: T1, token: bia.token, renovar: false })).not.toBeNull();
  });

  it("o tenant filtra: o id e o e-mail certos com o tenant errado não apagam nada (invariante 1)", async () => {
    const s = montar();
    const ana = await entrarComo(s, T1);
    await s.excluir.execute({ tenantId: T2, consumidorId: ana.consumidor.id, email: EMAIL });
    expect(s.consumidores).toHaveLength(1);
    expect(s.sessoes).toHaveLength(1);
  });

  it("repetir (dois aparelhos ao mesmo tempo) não erra: a segunda apaga zero linhas", async () => {
    const s = montar();
    const ana = await entrarComo(s, T1);
    const entrada = { tenantId: T1, consumidorId: ana.consumidor.id, email: EMAIL };
    await Promise.all([s.excluir.execute(entrada), s.excluir.execute(entrada)]);
    expect(s.consumidores).toHaveLength(0);
  });

  it("depois de excluir, entrar de novo pelo código nasce um cadastro novo e vazio (C9)", async () => {
    const s = montar();
    const ana = await entrarComo(s, T1);
    s.consumidores[0]!.nome = "Ana";
    s.consumidores[0]!.telefone = "+5511999999999";
    await s.excluir.execute({ tenantId: T1, consumidorId: ana.consumidor.id, email: EMAIL });

    s.avancar(61 * 1000);
    const deNovo = await entrarComo(s, T1);
    expect(deNovo.consumidor.id).not.toBe(ana.consumidor.id);
    expect(s.consumidores).toEqual([expect.objectContaining({ email: EMAIL, nome: null, telefone: null })]);
  });
});

describe("LimiteEmVoo (0023, N3)", () => {
  it("cheio, descarta sem rodar o trabalho; a vaga volta no finally, mesmo com erro", async () => {
    const limite = new LimiteEmVoo(2, "teste");
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    let liberar!: () => void;
    const pendente = new Promise<void>((r) => (liberar = r));
    const trabalho = vi.fn(() => pendente);
    const falhou = vi.fn();

    expect(limite.disparar(trabalho, falhou)).toBe(true);
    expect(limite.disparar(async () => Promise.reject(new Error("x")), falhou)).toBe(true);
    await vi.waitFor(() => expect(falhou).toHaveBeenCalledTimes(1));
    expect(limite.estado().emVoo).toBe(1);

    expect(limite.disparar(trabalho, falhou)).toBe(true);
    const descartado = vi.fn(async () => {});
    expect(limite.disparar(descartado, falhou)).toBe(false);
    expect(descartado).not.toHaveBeenCalled();
    expect(limite.estado().descartados).toBe(1);
    expect(aviso.mock.calls[0]![0]).not.toContain("@");

    liberar();
    await vi.waitFor(() => expect(limite.estado().emVoo).toBe(0));
    aviso.mockRestore();
  });
});

beforeEach(() => {
  vi.restoreAllMocks();
});
