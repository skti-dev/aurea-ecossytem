import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { DateTime } from "luxon";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "./services/notificacoes/FilaNotificacoes";
import { ReagendarItemService } from "./services/reservas/ReagendarItemService";
import { HorariosReagendamentoService } from "./services/reservas/HorariosReagendamentoService";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { TRAVA_DE_NEGOCIO } from "../../shared/infra/contadores/comTrava";
import { AppError } from "../../shared/errors/AppError";
import { instalarOcupacaoFake } from "./services/reservas/transacaoOcupacaoFake";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const TZ = "America/Sao_Paulo";
const NOVO_INICIO = "2026-07-10T09:00:00.000-03:00";
const NOVO_INICIO_MS = DateTime.fromISO(NOVO_INICIO).toMillis();
const DIA_CIVIL = "2026-07-10";
const CHAVE = `hold:t1:p1:${NOVO_INICIO_MS}`;

function itemBase() {
  return {
    id: "i1",
    tenantId: "t1",
    reservaId: "r1",
    servicoId: "s1",
    profissionalId: "p1",
    inicio: new Date("2026-07-10T18:00:00.000Z"),
    fim: new Date("2026-07-10T19:00:00.000Z"),
    duracaoMin: 60,
    valorCentavos: 5000,
    ordem: 0
  };
}

function reservaConfirmada() {
  return {
    id: "r1",
    tenantId: "t1",
    status: "confirmada",
    consumidorNome: "João",
    consumidorTelefone: "+5511999998888",
    consumidorEmail: null,
    token: "tok",
    itens: [itemBase()]
  };
}

/** Motor que devolve UM slot livre exatamente em NOVO_INICIO. */
function calcularComSlotLivre() {
  return {
    execute: vi.fn().mockResolvedValue({
      timezone: TZ,
      dias: [{ dia: DIA_CIVIL, slots: [{ inicio: NOVO_INICIO, fim: NOVO_INICIO }] }]
    })
  };
}

const obterConfig = { execute: vi.fn().mockResolvedValue({ timezone: TZ }) };
const relogio = { agora: () => new Date("2026-07-01T00:00:00Z") };

// Fachada de notificação (0006) — no-op nos testes de reagendamento (o gancho é fail-open).
const notificacoes = { aoReagendar: vi.fn(), aoConfirmar: vi.fn(), aoCancelar: vi.fn() };

function prismaBase() {
  // 0034: a gravação é numa transação, sob a trava da ocupação (concedida e livre por padrão).
  return instalarOcupacaoFake({
    $queryRaw: vi.fn().mockResolvedValue([{ ok: true }]),
    // 0043: o reagendar limpa a falta na mesma transação (`reserva.updateMany`).
    reserva: {
      findFirst: vi.fn().mockResolvedValue(reservaConfirmada()),
      updateMany: vi.fn().mockResolvedValue({ count: 0 })
    },
    reservaServico: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue(null)
    },
    servico: { findFirst: vi.fn().mockResolvedValue({ nome: "Corte" }) },
    profissional: { findFirst: vi.fn().mockResolvedValue({ nome: "Ana" }) },
    // 0029: a resposta do painel lê o pagamento online da reserva (nenhum aqui).
    pagamentoReserva: { findFirst: vi.fn().mockResolvedValue(null) }
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  obterConfig.execute.mockResolvedValue({ timezone: TZ });
});

describe("ReagendarItemService (0004)", () => {
  it("reagenda: revalida excluindo o próprio item e move o horário sob a trava da ocupação", async () => {
    const prisma = prismaBase();
    const calcular = calcularComSlotLivre();
    const holds = new HoldStoreMemoria();

    const service = new ReagendarItemService(
      prisma as Any,
      obterConfig as Any,
      calcular as Any,
      holds,
      relogio as Any,
      notificacoes as Any
    );

    await service.execute({
      tenantId: "t1",
      reservaId: "r1",
      itemId: "i1",
      novoInicio: NOVO_INICIO
    });

    // Motor chamado com DATA CIVIL do novo início + exclusão do próprio item.
    expect(calcular.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "t1",
        profissionalId: "p1",
        servicoId: "s1",
        de: DIA_CIVIL,
        ate: DIA_CIVIL,
        excluirReservaServicoId: "i1"
      })
    );
    // Item movido para o novo instante (fim = inicio + duracaoMin).
    // Item movido para o novo instante (fim = inicio + duracaoMin), com tenant e reserva no where (0034, guard A6).
    expect(prisma.reservaServico.updateMany).toHaveBeenCalledWith({
      where: { id: "i1", tenantId: "t1", reservaId: "r1" },
      data: {
        inicio: new Date(NOVO_INICIO_MS),
        fim: new Date(NOVO_INICIO_MS + 60 * 60 * 1000)
      }
    });
    // 0034: releu a ocupação do profissional por INTERVALO, com o próprio item fora, sob a trava.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.reservaServico.findFirst.mock.calls[0]![0].where).toMatchObject({
      tenantId: "t1",
      profissionalId: "p1",
      inicio: { lt: new Date(NOVO_INICIO_MS + 60 * 60 * 1000) },
      fim: { gt: new Date(NOVO_INICIO_MS) },
      id: { not: "i1" }
    });
    // A chave Redis do instante não é mais usada no reagendar (0034).
    expect(await holds.dono(CHAVE)).toBeNull();
    // 0043 (D3): "faltou e remarquei" — a falta sai na mesma transação, presa ao tenant.
    expect(prisma.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: "t1", faltaEm: { not: null } },
      data: { faltaEm: null }
    });
  });

  it("409 SLOT_INDISPONIVEL quando o novo instante não é um slot livre", async () => {
    const prisma = prismaBase();
    const calcular = {
      execute: vi.fn().mockResolvedValue({
        timezone: TZ,
        dias: [{ dia: DIA_CIVIL, slots: [{ inicio: "2026-07-10T10:00:00.000-03:00", fim: "x" }] }]
      })
    };
    const holds = new HoldStoreMemoria();
    const service = new ReagendarItemService(prisma as Any, obterConfig as Any, calcular as Any, holds, relogio as Any, notificacoes as Any);

    await expect(
      service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO })
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_INDISPONIVEL" });
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();
  });

  it("[0034] 409 SLOT_INDISPONIVEL quando outro atendimento sobreposto aparece na releitura (fail-closed)", async () => {
    const prisma = prismaBase();
    // Um hold de OUTRA duração, gravado depois que o motor leu (outra chave do instante, a mesma agenda).
    prisma.reservaServico.findFirst.mockResolvedValue({ id: "de-outro" });
    const holds = new HoldStoreMemoria();
    // A chave Redis do instante tomada por outro não importa mais: a exclusão é por intervalo, no banco.
    await holds.tentarSegurar(CHAVE, "outro-dono", 60_000);
    const service = new ReagendarItemService(prisma as Any, obterConfig as Any, calcularComSlotLivre() as Any, holds, relogio as Any, notificacoes as Any);

    await expect(
      service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO })
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_INDISPONIVEL" });
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();
    expect(await holds.dono(CHAVE)).toBe("outro-dono");
  });

  it("[0034] 409 SLOT_EM_HOLD quando a trava da ocupação fica com outra transação nas 3 tentativas", async () => {
    const prisma = prismaBase();
    prisma.$queryRaw.mockResolvedValue([{ ok: false }]);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const service = new ReagendarItemService(prisma as Any, obterConfig as Any, calcularComSlotLivre() as Any, new HoldStoreMemoria(), relogio as Any, notificacoes as Any);

    await expect(
      service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO })
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_EM_HOLD" });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
    expect(prisma.reservaServico.findFirst).not.toHaveBeenCalled();
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith("[ocupacao:disputa-esgotada] tenant=t1 profissionais=p1");
    aviso.mockRestore();
  });

  it("[0034] count 0 no update (item fora da reserva/tenant) ⇒ 409 RESERVA_NAO_EDITAVEL", async () => {
    const prisma = prismaBase();
    prisma.reservaServico.updateMany.mockResolvedValue({ count: 0 });
    const service = new ReagendarItemService(prisma as Any, obterConfig as Any, calcularComSlotLivre() as Any, new HoldStoreMemoria(), relogio as Any, notificacoes as Any);

    await expect(
      service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO })
    ).rejects.toMatchObject({ statusCode: 409, code: "RESERVA_NAO_EDITAVEL" });
    // 0043: o item não gravou ⇒ a falta fica.
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("409 RESERVA_NAO_EDITAVEL para reserva não confirmada", async () => {
    const prisma = prismaBase();
    prisma.reserva.findFirst.mockResolvedValue({ ...reservaConfirmada(), status: "cancelada" });
    const calcular = calcularComSlotLivre();
    const service = new ReagendarItemService(prisma as Any, obterConfig as Any, calcular as Any, new HoldStoreMemoria(), relogio as Any, notificacoes as Any);

    await expect(
      service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO })
    ).rejects.toMatchObject({ statusCode: 409, code: "RESERVA_NAO_EDITAVEL" });
    expect(calcular.execute).not.toHaveBeenCalled();
  });

  it("404 RESERVA_NOT_FOUND quando a reserva não é do tenant (ISOLAMENTO)", async () => {
    const prisma = prismaBase();
    prisma.reserva.findFirst.mockResolvedValue(null);
    const service = new ReagendarItemService(prisma as Any, obterConfig as Any, calcularComSlotLivre() as Any, new HoldStoreMemoria(), relogio as Any, notificacoes as Any);

    await expect(
      service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO })
    ).rejects.toBeInstanceOf(AppError);
    expect(prisma.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: "t1" },
      include: { itens: true }
    });
  });
});

/**
 * 0022 — o item reagendado não pode cair em cima de OUTRO item da mesma reserva, de qualquer
 * profissional: o cliente é uma pessoa só. A checagem roda antes do motor e da trava; desde a 0049, o mesmo
 * profissional também antes da config, e outro profissional lê a config (só ela) para decidir.
 */
describe("ReagendarItemService — outros itens da mesma reserva (0022)", () => {
  /** Outro item da reserva, em horário LOCAL do tenant (-03:00). */
  function outroItem(inicioLocal: string, fimLocal: string, profissionalId = "p2") {
    return {
      ...itemBase(),
      id: "i2",
      servicoId: "s2",
      profissionalId,
      inicio: new Date(`2026-07-10T${inicioLocal}:00.000-03:00`),
      fim: new Date(`2026-07-10T${fimLocal}:00.000-03:00`),
      ordem: 1
    };
  }

  function montar(itens: ReturnType<typeof itemBase>[]) {
    const prisma = prismaBase();
    prisma.reserva.findFirst.mockResolvedValue({ ...reservaConfirmada(), itens });
    const calcular = calcularComSlotLivre();
    const holds = new HoldStoreMemoria();
    const service = new ReagendarItemService(
      prisma as Any,
      obterConfig as Any,
      calcular as Any,
      holds,
      relogio as Any,
      notificacoes as Any
    );
    return { service, prisma, calcular, holds };
  }

  const mover = (service: ReagendarItemService) =>
    service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO });

  it("409 ITEM_CONFLITA_NA_RESERVA sobre outro item do MESMO profissional — sem config, motor nem trava", async () => {
    // i1 vai para 09:00–10:00; o outro item (p1) está em 09:30–10:30. A opção da 0049 nunca libera o mesmo
    // profissional, então a config nem é lida (AJ-2).
    const { service, prisma, calcular, holds } = montar([itemBase(), outroItem("09:30", "10:30", "p1")]);

    await expect(mover(service)).rejects.toMatchObject({
      statusCode: 409,
      code: "ITEM_CONFLITA_NA_RESERVA"
    });
    expect(obterConfig.execute).not.toHaveBeenCalled();
    expect(calcular.execute).not.toHaveBeenCalled();
    expect(await holds.dono(CHAVE)).toBeNull();
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();
  });

  it("409 ITEM_CONFLITA_NA_RESERVA sobre outro item de OUTRO profissional sem a opção — lê só a config", async () => {
    // Desde a 0049 a sobreposição com outro profissional depende da opção do estabelecimento, então a config é lida
    // (e só ela): sem a opção, a regra é a da 0022.
    const { service, prisma, calcular, holds } = montar([itemBase(), outroItem("09:30", "10:30", "p2")]);

    await expect(mover(service)).rejects.toMatchObject({
      statusCode: 409,
      code: "ITEM_CONFLITA_NA_RESERVA"
    });
    expect(obterConfig.execute).toHaveBeenCalledWith({ tenantId: "t1" });
    expect(calcular.execute).not.toHaveBeenCalled();
    expect(await holds.dono(CHAVE)).toBeNull();
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();
  });

  it("encostado no outro item (10:00) não é sobrepor: reagenda", async () => {
    const { service, prisma } = montar([itemBase(), outroItem("10:00", "11:00")]);

    await mover(service);

    expect(prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
  });

  it("o PRÓPRIO item não conta: movê-lo por dentro do horário atual reagenda", async () => {
    // i1 está hoje em 08:30–09:30 e vai para 09:00–10:00: sobrepõe o horário antigo DELE. Passa
    // porque a comparação exclui o próprio item (`outro.id !== item.id`), e não por um filtro de
    // horário.
    const i1 = {
      ...itemBase(),
      inicio: new Date("2026-07-10T08:30:00.000-03:00"),
      fim: new Date("2026-07-10T09:30:00.000-03:00")
    };
    const { service, prisma } = montar([i1]);

    await mover(service);

    expect(prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
  });
});

// 0049 — atendimento simultâneo: com a opção do estabelecimento, sobrepor com OUTRO profissional passa; com o MESMO,
// nunca (C6/C7).
describe("ReagendarItemService — atendimento simultâneo (0049)", () => {
  function outroItem(inicioLocal: string, fimLocal: string, profissionalId: string) {
    return {
      ...itemBase(),
      id: "i2",
      servicoId: "s2",
      profissionalId,
      inicio: new Date(`2026-07-10T${inicioLocal}:00.000-03:00`),
      fim: new Date(`2026-07-10T${fimLocal}:00.000-03:00`),
      ordem: 1
    };
  }

  function montar(itens: ReturnType<typeof itemBase>[]) {
    obterConfig.execute.mockResolvedValue({ timezone: TZ, permiteAtendimentoSimultaneo: true });
    const prisma = prismaBase();
    prisma.reserva.findFirst.mockResolvedValue({ ...reservaConfirmada(), itens });
    const calcular = calcularComSlotLivre();
    const service = new ReagendarItemService(
      prisma as Any,
      obterConfig as Any,
      calcular as Any,
      new HoldStoreMemoria(),
      relogio as Any,
      notificacoes as Any
    );
    return { service, prisma, calcular };
  }

  const mover = (service: ReagendarItemService) =>
    service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO });

  it("com a opção, sobre outro item de OUTRO profissional: reagenda (motor e trava como sempre)", async () => {
    const { service, prisma, calcular } = montar([itemBase(), outroItem("09:00", "10:00", "p2")]);

    await mover(service);

    expect(calcular.execute).toHaveBeenCalledTimes(1);
    expect(prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
    // A config foi lida uma vez só (a mesma serve para o fuso).
    expect(obterConfig.execute).toHaveBeenCalledTimes(1);
  });

  it("com a opção, sobre outro item do MESMO profissional: 409, sem config", async () => {
    const { service, prisma, calcular } = montar([itemBase(), outroItem("09:30", "10:30", "p1")]);

    await expect(mover(service)).rejects.toMatchObject({ statusCode: 409, code: "ITEM_CONFLITA_NA_RESERVA" });
    expect(obterConfig.execute).not.toHaveBeenCalled();
    expect(calcular.execute).not.toHaveBeenCalled();
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();
  });

  it("com a opção, o mesmo profissional com uma sobreposição de outro também: 409 (o mesmo prevalece)", async () => {
    const i3 = { ...outroItem("09:15", "09:45", "p1"), id: "i3", ordem: 2 };
    const { service } = montar([itemBase(), outroItem("09:00", "10:00", "p2"), i3]);

    await expect(mover(service)).rejects.toMatchObject({ statusCode: 409, code: "ITEM_CONFLITA_NA_RESERVA" });
  });
});

// 0025 — a escolha congelada: o reagendamento usa a duração DO ITEM (com os acréscimos) e não toca
// nas escolhas.
describe("Reagendamento com duração congelada (0025, R4)", () => {
  it("o motor recebe a duração congelada do item, e o update grava só inicio e fim", async () => {
    const prisma = prismaBase();
    const comEscolha = {
      ...reservaConfirmada(),
      itens: [
        {
          ...itemBase(),
          duracaoMin: 90, // 60 do serviço + 30 da opção, congelados no hold
          escolhas: [{ tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 0, acrescimoMin: 30 }] }]
        }
      ]
    };
    prisma.reserva.findFirst.mockResolvedValue(comEscolha);
    const calcular = calcularComSlotLivre();
    const service = new ReagendarItemService(
      prisma as Any,
      obterConfig as Any,
      calcular as Any,
      new HoldStoreMemoria(),
      relogio as Any,
      notificacoes as Any
    );

    await service.execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", novoInicio: NOVO_INICIO });

    const chamada = calcular.execute.mock.calls[0]![0];
    expect(chamada.duracaoMin).toBe(90);
    expect(chamada).not.toHaveProperty("opcoes");
    const data = prisma.reservaServico.updateMany.mock.calls[0]![0].data;
    expect(Object.keys(data).sort()).toEqual(["fim", "inicio"]);
    expect(data.fim.getTime() - data.inicio.getTime()).toBe(90 * 60_000);
  });

  it("os horários de reagendamento também usam a duração congelada, com o item por {id, reservaId, tenantId}", async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValue({ profissionalId: "p1", servicoId: "s1", duracaoMin: 90 });
    const calcular = { execute: vi.fn().mockResolvedValue({ timezone: TZ, dias: [] }) };
    await new HorariosReagendamentoService(
      { reservaServico: { findFirst } } as Any,
      calcular as Any
    ).execute({ tenantId: "t1", reservaId: "r1", itemId: "i1", de: DIA_CIVIL, ate: DIA_CIVIL });

    expect(findFirst.mock.calls[0]![0].where).toEqual({ id: "i1", reservaId: "r1", tenantId: "t1" });
    expect(calcular.execute).toHaveBeenCalledWith(
      expect.objectContaining({ duracaoMin: 90, excluirReservaServicoId: "i1" })
    );
  });
});

/**
 * 0027 — a trava da RESERVA. A do slot é por profissional e instante; sem esta, dois operadores
 * movendo ao mesmo tempo dois itens da mesma reserva (profissionais diferentes) para o mesmo
 * horário liam a reserva antes de qualquer gravação e gravavam os dois — o conflito da 0022 nunca
 * era visto. A trava é tomada ANTES da leitura e solta logo depois da gravação.
 */
describe("ReagendarItemService — trava da reserva (0027)", () => {
  const CHAVE_RESERVA = "reagendar:t1:r1";

  function adiado<T>() {
    let resolver!: (v: T) => void;
    const promessa = new Promise<T>((r) => (resolver = r));
    return { promessa, resolver };
  }

  const respostaComSlotLivre = {
    timezone: TZ,
    dias: [{ dia: DIA_CIVIL, slots: [{ inicio: NOVO_INICIO, fim: NOVO_INICIO }] }]
  };

  /** A Barba (i2, Bruno/p2), longe de 09:00. O Corte é o `itemBase` (i1, Ana/p1). */
  function barba() {
    return {
      ...itemBase(),
      id: "i2",
      servicoId: "s2",
      profissionalId: "p2",
      inicio: new Date("2026-07-10T20:00:00.000Z"),
      fim: new Date("2026-07-10T21:00:00.000Z"),
      ordem: 1
    };
  }

  /** Prisma com ESTADO: o `update` muda o item que o `findFirst` devolve depois. */
  function prismaComEstado() {
    const itens = [itemBase(), barba()];
    const prisma = prismaBase();
    prisma.reserva.findFirst.mockImplementation(async () => ({
      ...reservaConfirmada(),
      itens: itens.map((i) => ({ ...i }))
    }));
    prisma.reservaServico.updateMany.mockImplementation(
      async ({ where, data }: { where: { id: string }; data: { inicio: Date; fim: Date } }) => {
        const item = itens.find((i) => i.id === where.id)!;
        item.inicio = data.inicio;
        item.fim = data.fim;
        return { count: 1 };
      }
    );
    return prisma;
  }

  function montar(prisma = prismaBase(), holds = new HoldStoreMemoria()) {
    const calcular = calcularComSlotLivre();
    const service = new ReagendarItemService(
      prisma as Any,
      obterConfig as Any,
      calcular as Any,
      holds,
      relogio as Any,
      notificacoes as Any
    );
    return { service, prisma, calcular, holds };
  }

  const mover = (
    service: ReagendarItemService,
    itemId = "i1",
    extra: Partial<{ tenantId: string; reservaId: string; novoInicio: string }> = {}
  ) =>
    service.execute({
      tenantId: "t1",
      reservaId: "r1",
      itemId,
      novoInicio: NOVO_INICIO,
      ...extra
    });

  it("corrida: o segundo recebe 409 RESERVA_EM_ALTERACAO sem ler a reserva nem gravar", async () => {
    const { service, prisma, calcular } = montar(prismaComEstado());
    const motorDeA = adiado<typeof respostaComSlotLivre>();
    calcular.execute.mockImplementationOnce(() => motorDeA.promessa);

    const a = mover(service, "i1");
    await vi.waitFor(() => expect(calcular.execute).toHaveBeenCalledTimes(1));

    await expect(mover(service, "i2")).rejects.toMatchObject({
      statusCode: 409,
      code: "RESERVA_EM_ALTERACAO"
    });
    expect(prisma.reserva.findFirst).toHaveBeenCalledTimes(1); // só a leitura de A
    expect(prisma.reservaServico.updateMany).not.toHaveBeenCalled();

    motorDeA.resolver(respostaComSlotLivre);
    await a;
    expect(prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
  });

  it("o cenário do #95: quem tenta de novo depois lê a gravação do outro e recebe o conflito", async () => {
    // A move o Corte (Ana) para 09:00; B, a Barba (Bruno) para 09:00. As travas de SLOT têm chaves
    // diferentes (p1 ≠ p2): sem a trava da reserva, as duas gravações passariam.
    const { service, prisma, calcular } = montar(prismaComEstado());
    const motorDeA = adiado<typeof respostaComSlotLivre>();
    calcular.execute.mockImplementationOnce(() => motorDeA.promessa);

    const a = mover(service, "i1");
    await vi.waitFor(() => expect(calcular.execute).toHaveBeenCalledTimes(1));
    await expect(mover(service, "i2")).rejects.toMatchObject({ code: "RESERVA_EM_ALTERACAO" });

    motorDeA.resolver(respostaComSlotLivre);
    await a;

    await expect(mover(service, "i2")).rejects.toMatchObject({
      statusCode: 409,
      code: "ITEM_CONFLITA_NA_RESERVA"
    });
    expect(prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (m: ReturnType<typeof montar>) => unknown, string, string]>([
    [
      "reserva inexistente",
      (m) => m.prisma.reserva.findFirst.mockResolvedValue(null),
      "i1",
      "RESERVA_NOT_FOUND"
    ],
    ["item inexistente", () => {}, "x", "RESERVA_ITEM_NOT_FOUND"],
    [
      "reserva cancelada",
      (m) =>
        m.prisma.reserva.findFirst.mockResolvedValue({
          ...reservaConfirmada(),
          status: "cancelada"
        }),
      "i1",
      "RESERVA_NAO_EDITAVEL"
    ],
    [
      "conflito com outro item",
      (m) =>
        m.prisma.reserva.findFirst.mockResolvedValue({
          ...reservaConfirmada(),
          itens: [
            itemBase(),
            {
              ...barba(),
              inicio: new Date(NOVO_INICIO_MS),
              fim: new Date(NOVO_INICIO_MS + 3_600_000)
            }
          ]
        }),
      "i1",
      "ITEM_CONFLITA_NA_RESERVA"
    ],
    [
      "horário indisponível",
      (m) => m.calcular.execute.mockResolvedValue({ timezone: TZ, dias: [] }),
      "i1",
      "SLOT_INDISPONIVEL"
    ],
    [
      "horário sobreposto na releitura (0034)",
      (m) => m.prisma.reservaServico.findFirst.mockResolvedValue({ id: "de-outro" }),
      "i1",
      "SLOT_INDISPONIVEL"
    ]
  ])("a trava é solta quando o desfecho é %s", async (_rotulo, preparar, itemId, code) => {
    const m = montar();
    await preparar(m);
    await expect(mover(m.service, itemId)).rejects.toMatchObject({ code });
    expect(await m.holds.dono(CHAVE_RESERVA)).toBeNull();
  });

  it("a trava é solta quando o instante é inválido", async () => {
    const m = montar();
    await expect(mover(m.service, "i1", { novoInicio: "lixo" })).rejects.toMatchObject({
      code: "INICIO_INVALIDO"
    });
    expect(await m.holds.dono(CHAVE_RESERVA)).toBeNull();
  });

  it("a trava é solta quando a gravação lança", async () => {
    const m = montar();
    m.prisma.reservaServico.updateMany.mockRejectedValue(new Error("banco fora"));
    await expect(mover(m.service)).rejects.toThrow("banco fora");
    expect(await m.holds.dono(CHAVE_RESERVA)).toBeNull();
  });

  it("o aviso roda FORA da trava: fila lenta não tranca a reserva, e falha dele não a prende", async () => {
    const m = montar();
    const aviso = adiado<void>();
    notificacoes.aoReagendar.mockImplementationOnce(() => aviso.promessa);

    const a = mover(m.service);
    await vi.waitFor(() => expect(notificacoes.aoReagendar).toHaveBeenCalled());
    expect(await m.holds.dono(CHAVE_RESERVA)).toBeNull();
    aviso.resolver();
    await a;

    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    notificacoes.aoReagendar.mockRejectedValueOnce(new Error("fila fora"));
    await expect(mover(m.service)).resolves.toBeDefined();
    expect(await m.holds.dono(CHAVE_RESERVA)).toBeNull();
    erro.mockRestore();
  });

  it("[core/0025] fila pendurada ⇒ o reagendar responde no prazo (D6), com o aviso de reserva e tenant", async () => {
    const m = montar();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      notificacoes.aoReagendar.mockImplementationOnce(() => new Promise(() => undefined));
      const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
      let respondeu = false;
      const a = mover(m.service).then((r) => {
        respondeu = true;
        return r;
      });
      await vi.advanceTimersByTimeAsync(PRAZO_ENFILEIRAR_POS_COMMIT_MS - 1);
      expect(respondeu).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(a).resolves.toBeDefined();
      expect(m.prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
      const linha = aviso.mock.calls.map((c) => String(c[0])).find((l) => l.includes("ainda enfileirando"));
      expect(linha).toContain("reagendamento");
      expect(linha).toContain("tenant t1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("soltar a trava da reserva que falha não troca o desfecho (avisa; o prazo limpa)", async () => {
    const m = montar();
    const liberarOriginal = m.holds.liberar.bind(m.holds);
    vi.spyOn(m.holds, "liberar").mockImplementation(async (chave, segredo) => {
      if (chave.startsWith("reagendar:")) throw new Error("redis fora");
      return liberarOriginal(chave, segredo);
    });
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(mover(m.service)).resolves.toBeDefined();
    expect(m.prisma.reservaServico.updateMany).toHaveBeenCalledTimes(1);
    expect(aviso).toHaveBeenCalledWith(`[trava:reagendar-reserva] ⚠️ falha ao soltar (${CHAVE_RESERVA}): redis fora`);
    aviso.mockRestore();
  });

  it("é por (tenant, reserva): outra reserva e outro tenant seguem em paralelo", async () => {
    const m = montar();
    await m.holds.tentarSegurar(CHAVE_RESERVA, "de-outro-operador", 30_000);

    await expect(mover(m.service, "i1", { reservaId: "r2" })).resolves.toBeDefined();
    await expect(mover(m.service, "i1", { tenantId: "t2" })).resolves.toBeDefined();

    m.prisma.reserva.findFirst.mockClear();
    await expect(mover(m.service)).rejects.toMatchObject({ code: "RESERVA_EM_ALTERACAO" });
    expect(m.prisma.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("fail-closed: store da trava fora → nada é lido nem gravado", async () => {
    const m = montar();
    vi.spyOn(m.holds, "tentarSegurar").mockRejectedValue(new Error("redis fora"));
    await expect(mover(m.service)).rejects.toThrow("redis fora");
    expect(m.prisma.reserva.findFirst).not.toHaveBeenCalled();
    expect(m.prisma.reservaServico.updateMany).not.toHaveBeenCalled();
  });

  it("a trava da reserva é a ÚNICA no Redis, com o prazo da trava de negócio (0033: renovada; 0034: o horário é no banco)", async () => {
    const m = montar();
    const espia = vi.spyOn(m.holds, "tentarSegurar");
    await mover(m.service);
    expect(espia.mock.calls).toEqual([[CHAVE_RESERVA, expect.any(String), TRAVA_DE_NEGOCIO.duracaoMs]]);
  });
});
