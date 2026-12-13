import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DIAS_GRACA, DIAS_TRIAL } from "@aurea/contracts";
import { EntitlementsService } from "./EntitlementsService";
import { AppError } from "../../../shared/errors/AppError";

const DIA_MS = 24 * 60 * 60 * 1000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA_MS);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

function montar(sub: unknown) {
  const prisma = { subscription: { findUnique: vi.fn().mockResolvedValue(sub) } };
  return { service: new EntitlementsService(prisma as Any), prisma };
}

/** Executa `assertAtiva` e devolve o código do erro, ou "ok" se passou. */
async function tentar(service: EntitlementsService): Promise<string> {
  try {
    await service.assertAtiva("t1", "agendamento");
    return "ok";
  } catch (e) {
    return e instanceof AppError ? (e.code ?? `${e.statusCode}`) : "erro";
  }
}

beforeEach(() => {
  vi.clearAllMocks();
});

/**
 * INVARIANTE 2 (0004). Antes desta spec o portão existia mas nunca fechava: qualquer linha
 * `trial` liberava para sempre, porque `trialEndsAt` não era lido. Estes testes travam o
 * ciclo de vida completo — e, principalmente, que o corte de fato acontece.
 */
describe("EntitlementsService — o portão que agora fecha (0004)", () => {
  it("assinatura ativa libera", async () => {
    const { service } = montar({ status: "ativa", trialEndsAt: null });
    await expect(tentar(service)).resolves.toBe("ok");
  });

  it("teste dentro do prazo libera", async () => {
    const { service } = montar({ status: "trial", trialEndsAt: daqui(3) });
    await expect(tentar(service)).resolves.toBe("ok");
  });

  it("teste vencido, dentro da graça, AINDA libera (graça é aviso, não bloqueio)", async () => {
    const { service } = montar({ status: "trial", trialEndsAt: daqui(-(DIAS_GRACA - 1)) });
    await expect(tentar(service)).resolves.toBe("ok");
  });

  it("teste + graça esgotados ⇒ 402 ENTITLEMENT_REQUIRED", async () => {
    const { service } = montar({ status: "trial", trialEndsAt: daqui(-(DIAS_GRACA + 1)) });
    await expect(tentar(service)).resolves.toBe("ENTITLEMENT_REQUIRED");
  });

  it.each(["suspensa", "cancelada"] as const)("%s ⇒ 402", async (status) => {
    const { service } = montar({ status, trialEndsAt: daqui(30) });
    await expect(tentar(service)).resolves.toBe("ENTITLEMENT_REQUIRED");
  });

  it("sem assinatura nenhuma ⇒ 402", async () => {
    const { service } = montar(null);
    await expect(tentar(service)).resolves.toBe("ENTITLEMENT_REQUIRED");
  });

  /**
   * Fail-open DELIBERADO (risco 2 da 0004): linha `trial` sem prazo só existe por falha nossa
   * de backfill, e este é um portão de cobrança — cortar o lojista por um dado que NÓS não
   * gravamos seria puni-lo por erro alheio.
   */
  it("teste SEM prazo libera (fail-open deliberado, não descuido)", async () => {
    const { service } = montar({ status: "trial", trialEndsAt: null });
    await expect(tentar(service)).resolves.toBe("ok");
  });

  it("INVARIANTE 1: lê pela PK composta (tenantId + moduleKey)", async () => {
    const { service, prisma } = montar({ status: "ativa", trialEndsAt: null });
    await service.assertAtiva("t1", "agendamento");
    expect(prisma.subscription.findUnique).toHaveBeenCalledWith({
      where: { tenantId_moduleKey: { tenantId: "t1", moduleKey: "agendamento" } }
    });
  });
});

describe("EntitlementsService.situacao — o que o painel mostra", () => {
  it("devolve estado, liberação e os dois prazos", async () => {
    const fimTeste = daqui(5);
    const { service } = montar({ status: "trial", trialEndsAt: fimTeste });

    const s = await service.situacao("t1", "agendamento");

    expect(s).toMatchObject({ status: "trial", estado: "em_teste", liberado: true });
    expect(s!.trialEndsAt).toEqual(fimTeste);
    expect(s!.fimDoAcesso).toEqual(new Date(fimTeste.getTime() + DIAS_GRACA * DIA_MS));
  });

  it("sem assinatura devolve null (quem traduz em 404/402 é quem chama)", async () => {
    const { service } = montar(null);
    await expect(service.situacao("t1", "agendamento")).resolves.toBeNull();
  });

  it("o teste padrão da casa são 14 dias", () => {
    expect(DIAS_TRIAL).toBe(14);
  });
});

/**
 * 0005 — a separação entre AVISO e ACESSO, e o teto do período pago.
 *
 * Estes testes existem para uma refatoração futura não confundir as duas coisas. A tentação é
 * óbvia: "a cobrança falhou, então corta". Mas quem tem calendário de retentativa é o Stripe,
 * e cortar na primeira falha de cartão puniria o lojista por um problema que ele ainda pode
 * resolver — enquanto NÃO cortar nunca daria acesso grátis eterno. O equilíbrio é: o aviso não
 * corta, e o fim do período pago corta.
 */
describe("EntitlementsService — falha de cobrança e teto do período (0005)", () => {
  it("pagamento pendente NÃO corta: é aviso, não bloqueio", async () => {
    const { service } = montar({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: daqui(20),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: true
    });

    await expect(tentar(service)).resolves.toBe("ok");

    const s = await service.situacao("t1", "agendamento");
    expect(s).toMatchObject({ estado: "ativa", liberado: true, pagamentoPendente: true });
  });

  /**
   * O cenário que o `critique.md` construiu (ajuste A1): o Stripe pode ficar em `past_due`
   * para sempre se a conta estiver configurada para "deixar como está" — e aí nenhum evento
   * novo chega. Sem este teto, `status = "ativa"` significaria acesso gratuito indeterminado.
   */
  it("período pago vencido além da tolerância CORTA, mesmo com status ativa", async () => {
    const { service } = montar({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: daqui(-(DIAS_GRACA + 1)),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: true
    });

    await expect(tentar(service)).resolves.toBe("ENTITLEMENT_REQUIRED");
  });

  it("dentro da tolerância o acesso continua (dá tempo de trocar o cartão)", async () => {
    const { service } = montar({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: daqui(-(DIAS_GRACA - 2)),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: true
    });

    await expect(tentar(service)).resolves.toBe("ok");
    const s = await service.situacao("t1", "agendamento");
    expect(s).toMatchObject({ estado: "em_graca", liberado: true });
  });

  it("assinatura cancelada expõe o fim do período como âncora da carve-out", async () => {
    const fim = daqui(-10);
    const { service } = montar({
      status: "cancelada",
      trialEndsAt: null,
      fimDoPeriodo: fim,
      cancelaNoFimDoPeriodo: true,
      pagamentoPendente: false
    });

    const s = await service.situacao("t1", "agendamento");

    expect(s).toMatchObject({ estado: "encerrada", liberado: false });
    expect(s!.fimDoAcesso).toEqual(fim);
  });
});

/**
 * Recurso por plano (core/0039). O portão (`assertRecurso`) e a checagem do uso efetivo
 * (`recursoLiberado`) usam a MESMA regra do contrato.
 */
describe("EntitlementsService — recurso por plano (core/0039)", () => {
  async function codigoDoRecurso(service: EntitlementsService): Promise<string> {
    try {
      await service.assertRecurso("t1", "promocoes");
      return "ok";
    } catch (e) {
      return e instanceof AppError ? (e.code ?? `${e.statusCode}`) : "erro";
    }
  }

  it("lê a assinatura do MÓDULO DO RECURSO, pelo tenant recebido", async () => {
    const { service, prisma } = montar({ status: "ativa", trialEndsAt: null, planoKey: "premium" });
    await expect(service.recursoLiberado("t1", "promocoes")).resolves.toBe(true);
    expect(prisma.subscription.findUnique).toHaveBeenCalledWith({
      where: { tenantId_moduleKey: { tenantId: "t1", moduleKey: "agendamento" } }
    });
  });

  it("premium ativo: liberado e o portão passa", async () => {
    const { service } = montar({ status: "ativa", trialEndsAt: null, planoKey: "premium" });
    await expect(service.recursoLiberado("t1", "promocoes")).resolves.toBe(true);
    await expect(codigoDoRecurso(service)).resolves.toBe("ok");
  });

  it("básico (o do teste): travado ⇒ PLANO_INSUFICIENTE", async () => {
    const { service } = montar({ status: "trial", trialEndsAt: daqui(3), planoKey: "basico" });
    await expect(service.recursoLiberado("t1", "promocoes")).resolves.toBe(false);
    await expect(codigoDoRecurso(service)).resolves.toBe("PLANO_INSUFICIENTE");
  });

  it("premium vencido: a carve-out nunca vira recurso ⇒ ENTITLEMENT_REQUIRED", async () => {
    const { service } = montar({
      status: "trial",
      trialEndsAt: daqui(-(DIAS_TRIAL + DIAS_GRACA + 5)),
      planoKey: "premium"
    });
    await expect(service.recursoLiberado("t1", "promocoes")).resolves.toBe(false);
    await expect(codigoDoRecurso(service)).resolves.toBe("ENTITLEMENT_REQUIRED");
  });

  it("sem assinatura: não liberado ⇒ ENTITLEMENT_REQUIRED", async () => {
    const { service } = montar(null);
    await expect(service.recursoLiberado("t1", "promocoes")).resolves.toBe(false);
    await expect(codigoDoRecurso(service)).resolves.toBe("ENTITLEMENT_REQUIRED");
  });

  it("recurso fora da lista ⇒ falso, sem ir ao banco (trava na dúvida)", async () => {
    const { service, prisma } = montar({ status: "ativa", trialEndsAt: null, planoKey: "premium" });
    for (const recurso of ["__proto__", "constructor", "inexistente"]) {
      await expect(service.recursoLiberado("t1", recurso)).resolves.toBe(false);
    }
    expect(prisma.subscription.findUnique).not.toHaveBeenCalled();
  });
});
