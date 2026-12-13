import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UnrecoverableError } from "bullmq";

const { criarConexaoRedis } = vi.hoisted(() => ({ criarConexaoRedis: vi.fn((..._args: unknown[]) => ({})) }));
vi.mock("../../shared/infra/redis/conexaoRedis", () => ({ criarConexaoRedis, vigiarFila: vi.fn() }));
vi.mock("bullmq", async (original) => {
  const real = await original<typeof import("bullmq")>();
  return { ...real, Queue: class { add = vi.fn(); } };
});

import { AvisarSenhaAlteradaService } from "../auth/services/AvisarSenhaAlteradaService";
import { BullMqFilaAvisosConta } from "./BullMqFilaAvisosConta";
import { FilaAvisosContaMemoria } from "./FilaAvisosContaMemoria";
import { ProcessarAvisoContaService } from "./ProcessarAvisoContaService";
import { descreverAvisoConta, type AvisoContaJob } from "./FilaAvisosConta";
import { TENTATIVAS_AVISO } from "./tentativas";
import { alertaDeAvisoPerdido, desfechoDoAviso, falhouDeVez } from "./worker";

const SENHA: AvisoContaJob = { tipo: "senha_alterada", tenantId: "t1", userId: "u1", via: "troca" };
const STATUS: AvisoContaJob = {
  tipo: "status_tenant",
  tenantId: "t1",
  userId: "u2",
  novoStatus: "suspenso",
  categoria: "termos"
};

/** O `execute` é destacado: espera a microfila esvaziar. */
async function drenarMicrofila() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

describe("BullMqFilaAvisosConta (CR1)", () => {
  it("a conexão da fila NÃO usa `lazyConnect` (com ele, a fila que nasce sem Redis morre até o restart)", () => {
    new BullMqFilaAvisosConta();
    expect(criarConexaoRedis).toHaveBeenCalledWith("avisos-conta", { maxRetriesPerRequest: null });
    const opcoes = criarConexaoRedis.mock.calls.at(-1)![1] as Record<string, unknown>;
    expect(opcoes).not.toHaveProperty("lazyConnect");
  });
});

describe("desfecho de uma execução no worker (CR2/G3)", () => {
  it("throttle na 1ª tentativa termina sem lançar (é o teto segurando abuso)", () => {
    expect(desfechoDoAviso("throttle", 0)).toBe("throttle");
  });

  it("throttle numa retentativa ⇒ UnrecoverableError (o teto foi gasto pelas próprias tentativas)", () => {
    expect(() => desfechoDoAviso("throttle", 1)).toThrow(UnrecoverableError);
    expect(() => desfechoDoAviso("throttle", TENTATIVAS_AVISO - 1)).toThrow(UnrecoverableError);
  });

  it.each(["enviada", "ausente", "desatualizado"] as const)("%s passa como está em qualquer tentativa", (r) => {
    expect(desfechoDoAviso(r, 0)).toBe(r);
    expect(desfechoDoAviso(r, 3)).toBe(r);
  });

  it("falhou de vez: esgotou as tentativas, ou irrecuperável em qualquer tentativa", () => {
    expect(falhouDeVez({ attemptsMade: TENTATIVAS_AVISO }, new Error("x"))).toBe(true);
    expect(falhouDeVez({ attemptsMade: TENTATIVAS_AVISO - 1 }, new Error("x"))).toBe(false);
    expect(falhouDeVez({ attemptsMade: 2 }, new UnrecoverableError("teto"))).toBe(true);
  });
});

describe("alerta de aviso perdido (CR3)", () => {
  it("chave por tipo e tenant; o usuário vai nas linhas; nada pessoal", () => {
    const alerta = alertaDeAvisoPerdido(STATUS, "Error: SES recusou <destino>");
    expect(alerta.chave).toBe("aviso-conta:status_tenant:t1");
    expect(alerta.linhas.join("\n")).toContain("u2");
    expect(JSON.stringify(alerta)).not.toMatch(/@/);
  });

  it("tenants diferentes não dividem o dedupe", () => {
    const outro = { ...SENHA, tenantId: "t9" };
    expect(alertaDeAvisoPerdido(SENHA, "m").chave).not.toBe(alertaDeAvisoPerdido(outro, "m").chave);
  });

  it("o contexto do log tem só ids e o tipo", () => {
    expect(descreverAvisoConta(SENHA)).toBe("tenant t1, tipo senha_alterada, usuário u1");
  });
});

describe("ProcessarAvisoContaService", () => {
  it("despacha pelo tipo, com os campos do job", async () => {
    const senha = { enviar: vi.fn().mockResolvedValue("enviada") };
    const status = { enviar: vi.fn().mockResolvedValue("desatualizado") };
    const p = new ProcessarAvisoContaService(senha as never, status as never);

    expect(await p.execute(SENHA)).toBe("enviada");
    expect(senha.enviar).toHaveBeenCalledWith({ tenantId: "t1", userId: "u1", via: "troca" });

    expect(await p.execute(STATUS)).toBe("desatualizado");
    expect(status.enviar).toHaveBeenCalledWith({
      tenantId: "t1",
      userId: "u2",
      novoStatus: "suspenso",
      categoria: "termos"
    });
  });

  it("erro do envio propaga (é o que faz o BullMQ tentar de novo)", async () => {
    const senha = { enviar: vi.fn().mockRejectedValue(new Error("SES fora")) };
    const p = new ProcessarAvisoContaService(senha as never, {} as never);
    await expect(p.execute(SENHA)).rejects.toThrow("SES fora");
  });
});

describe("AvisarSenhaAlteradaService (core/0037)", () => {
  const prisma = { user: { findFirst: vi.fn() } };
  const email = { execute: vi.fn() };
  let fila: FilaAvisosContaMemoria;
  const servico = () => new AvisarSenhaAlteradaService(prisma as never, email as never, fila);

  beforeEach(() => {
    vi.clearAllMocks();
    fila = new FilaAvisosContaMemoria();
    prisma.user.findFirst.mockResolvedValue({ nome: "Zé", email: "ze@b.co" });
    email.execute.mockResolvedValue("enviada");
  });

  it("execute enfileira só os ids, sem e-mail nem nome, e não envia", async () => {
    expect(servico().execute({ tenantId: "t1", userId: "u1", via: "redefinicao" })).toBeUndefined();
    await drenarMicrofila();

    expect(fila.enfileirados).toEqual([{ tipo: "senha_alterada", tenantId: "t1", userId: "u1", via: "redefinicao" }]);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(email.execute).not.toHaveBeenCalled();
  });

  it("falha ao enfileirar não lança (só log, sem o objeto do erro)", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    fila.falharCom = new Error("Connection is closed.");

    expect(() => servico().execute({ tenantId: "t1", userId: "u1", via: "troca" })).not.toThrow();
    await drenarMicrofila();

    expect(aviso).toHaveBeenCalledWith("[senha:aviso] falha ao enfileirar", "Connection is closed.");
    aviso.mockRestore();
  });

  it("enviar relê por { id, tenantId } e manda com o orçamento do aviso de senha", async () => {
    expect(await servico().enviar({ tenantId: "t1", userId: "u1", via: "troca" })).toBe("enviada");

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: "u1", tenantId: "t1" },
      select: { nome: true, email: true }
    });
    const [destino, conteudo, orcamento] = email.execute.mock.calls[0]!;
    expect(destino).toBe("ze@b.co");
    expect(conteudo.texto).toContain("pela tela Conta do painel");
    expect(orcamento.rotulo).toBe("email:aviso-senha");
  });

  it("ISOLAMENTO: usuário de outro tenant (findFirst ⇒ null) ⇒ 'ausente', nada enviado", async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    expect(await servico().enviar({ tenantId: "t2", userId: "u1", via: "troca" })).toBe("ausente");
    expect(email.execute).not.toHaveBeenCalled();
  });

  it("throttle volta como desfecho, sem lançar", async () => {
    email.execute.mockResolvedValue("throttle");
    expect(await servico().enviar({ tenantId: "t1", userId: "u1", via: "troca" })).toBe("throttle");
  });

  it("falha do canal LANÇA sem o endereço e sem `cause` (G2)", async () => {
    email.execute.mockRejectedValue(new Error("550 5.1.1 <ZE@B.CO>: Recipient address rejected"));

    const erro = (await servico()
      .enviar({ tenantId: "t1", userId: "u1", via: "troca" })
      .catch((e: Error) => e)) as Error;
    expect(erro.message).toBe("Error: 550 5.1.1 <<destino>>: Recipient address rejected");
    expect(erro.cause).toBeUndefined();
  });
});
