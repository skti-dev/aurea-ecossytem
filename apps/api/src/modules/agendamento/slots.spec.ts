import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { CalcularSlotsService } from "./services/slots/CalcularSlotsService";
import { ResolverExpedienteEfetivoService } from "./services/slots/ResolverExpedienteEfetivoService";
import { ObterConfigService } from "./services/config/ObterConfigService";
import { AppError } from "../../shared/errors/AppError";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrisma = any;

const CONFIG_PADRAO = {
  timezone: "America/Sao_Paulo",
  antecedenciaMinHoras: 0,
  antecedenciaMaxDias: 60,
  bufferPadraoMin: 0,
  atendeFeriadosNacionais: false
};

const relogio = { agora: () => new Date("2024-01-01T00:00:00-03:00") };
const feriadosVazio = { doAno: vi.fn().mockResolvedValue(new Set<string>()) };
const reservasNoOp = { ocupados: vi.fn().mockResolvedValue([]) };

/** Monta o serviço com um Prisma mockado configurável. */
function montar(prisma: AnyPrisma) {
  const obterConfig = new ObterConfigService(prisma);
  const resolver = new ResolverExpedienteEfetivoService(prisma);
  return new CalcularSlotsService(
    prisma,
    obterConfig,
    resolver,
    relogio,
    feriadosVazio,
    reservasNoOp
  );
}

const CONSULTA = {
  tenantId: "t1",
  profissionalId: "p1",
  servicoId: "s1",
  de: "2024-01-01",
  ate: "2024-01-01"
};

describe("CalcularSlotsService (0002) — isolamento, par e config", () => {
  it("profissional de outro tenant → 404 (findFirst com {id, tenantId})", async () => {
    const prisma = {
      profissional: { findFirst: vi.fn().mockResolvedValue(null) }
    } as AnyPrisma;

    await expect(montar(prisma).execute(CONSULTA)).rejects.toMatchObject({
      code: "PROFISSIONAL_NOT_FOUND"
    });
    expect(prisma.profissional.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", tenantId: "t1" } })
    );
  });

  it("serviço de outro tenant → 404 (não vaza duração/buffer alheios)", async () => {
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: { findFirst: vi.fn().mockResolvedValue(null) }
    } as AnyPrisma;

    await expect(montar(prisma).execute(CONSULTA)).rejects.toBeInstanceOf(AppError);
    expect(prisma.servico.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "s1", tenantId: "t1" } })
    );
  });

  it("par prof×serviço inválido → devolve dias vazios (não gera slots)", async () => {
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", ativo: true, duracaoMin: 60, valorCentavos: 0, bufferMin: 0, tipos: [] })
      },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue(CONFIG_PADRAO) },
      profissionalServico: { findFirst: vi.fn().mockResolvedValue(null) }
    } as AnyPrisma;

    const out = await montar(prisma).execute(CONSULTA);
    expect(out).toEqual({ timezone: "America/Sao_Paulo", dias: [] });
    expect(prisma.profissionalServico.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: "t1", profissionalId: "p1", servicoId: "s1" }
      })
    );
  });

  it("(C2) config ausente → usa defaults (não quebra) e o fuso default", async () => {
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", ativo: true, duracaoMin: 60, valorCentavos: 0, bufferMin: 0, tipos: [] })
      },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue(null) }, // sem linha
      profissionalServico: { findFirst: vi.fn().mockResolvedValue(null) }
    } as AnyPrisma;

    const out = await montar(prisma).execute(CONSULTA);
    expect(out.timezone).toBe("America/Sao_Paulo");
  });

  it("caminho feliz: usa expediente efetivo e consulta reservas (no-op) — where sempre com tenantId", async () => {
    const disponibilidade = { findMany: vi.fn().mockResolvedValue([
      { diaSemana: "segunda", horaInicio: "08:00", horaFim: "09:00" }
    ]) };
    const bloqueio = { findMany: vi.fn().mockResolvedValue([]) };
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", ativo: true, duracaoMin: 60, valorCentavos: 0, bufferMin: 0, tipos: [] })
      },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue(CONFIG_PADRAO) },
      profissionalServico: { findFirst: vi.fn().mockResolvedValue({ profissionalId: "p1" }) },
      disponibilidadeSemanal: disponibilidade,
      bloqueio
    } as AnyPrisma;

    const out = await montar(prisma).execute(CONSULTA);

    // 2024-01-01 é segunda; faixa 08:00–09:00, dur 60 → 1 slot.
    expect(out.dias).toHaveLength(1);
    expect(out.dias[0]?.slots[0]?.inicio).toBe("2024-01-01T08:00:00.000-03:00");

    // INVARIANTE 1: expediente específico lido com {tenantId, profissionalId}.
    expect(disponibilidade.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1", profissionalId: "p1" } })
    );
    // Bloqueios: sempre com tenantId (profissional OU estabelecimento).
    expect(bloqueio.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: "t1", OR: [{ profissionalId: "p1" }, { profissionalId: null }] }
      })
    );
    // No-op de reservas foi consultado (ponto de extensão da 0003).
    expect(reservasNoOp.ocupados).toHaveBeenCalled();
  });

  it("expediente geral (segueExpedienteGeral) lido com {tenantId, profissionalId: null}", async () => {
    const disponibilidade = { findMany: vi.fn().mockResolvedValue([]) };
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: true })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", ativo: true, duracaoMin: 60, valorCentavos: 0, bufferMin: 0, tipos: [] })
      },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue(CONFIG_PADRAO) },
      profissionalServico: { findFirst: vi.fn().mockResolvedValue({ profissionalId: "p1" }) },
      disponibilidadeSemanal: disponibilidade,
      bloqueio: { findMany: vi.fn().mockResolvedValue([]) }
    } as AnyPrisma;

    await montar(prisma).execute(CONSULTA);
    expect(disponibilidade.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1", profissionalId: null } })
    );
  });
});

describe("CalcularSlotsService (0002) — anti-abuso / recorte da janela", () => {
  /** Mocks mínimos até o ponto do recorte (par válido). */
  function prismaLiberado(config: typeof CONFIG_PADRAO) {
    return {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", ativo: true, duracaoMin: 60, valorCentavos: 0, bufferMin: 0, tipos: [] })
      },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue(config) },
      profissionalServico: { findFirst: vi.fn().mockResolvedValue({ profissionalId: "p1" }) },
      disponibilidadeSemanal: { findMany: vi.fn().mockResolvedValue([]) },
      bloqueio: { findMany: vi.fn().mockResolvedValue([]) }
    } as AnyPrisma;
  }

  /**
   * 0021 — falha fechada ANTES de qualquer consulta. As rotas validam pelo contrato, mas o hold e o
   * reagendamento chamam o motor com datas calculadas por dentro: uma data que não existe virava
   * `Invalid Date` no Prisma (`500`) e uma largura `NaN` (que escapava do teto).
   */
  it.each([
    ["de impossível", { de: "2024-02-30" }],
    ["ate impossível", { ate: "2024-13-01" }],
    ["ano negativo (hold com offset extremo)", { de: "-0001-12-30", ate: "-0001-12-30" }],
    ["lixo", { de: "Invalid DateTime" }]
  ])("%s → 400 DATA_INVALIDA, sem nenhuma consulta", async (_rotulo, datas) => {
    const prisma = prismaLiberado(CONFIG_PADRAO);
    await expect(montar(prisma).execute({ ...CONSULTA, ...datas })).rejects.toMatchObject({
      statusCode: 400,
      code: "DATA_INVALIDA"
    });
    expect(prisma.profissional.findFirst).not.toHaveBeenCalled();
    expect(prisma.agendamentoConfig.findUnique).not.toHaveBeenCalled();
  });

  it("janela maior que 62 dias → 422 JANELA_MUITO_LONGA", async () => {
    // Horizonte largo (antMax 400) para o recorte não mascarar a largura pedida.
    const prisma = prismaLiberado({ ...CONFIG_PADRAO, antecedenciaMaxDias: 400 });
    await expect(
      montar(prisma).execute({ ...CONSULTA, de: "2024-01-01", ate: "2024-04-01" })
    ).rejects.toMatchObject({ code: "JANELA_MUITO_LONGA" });
  });

  it("recorta ao horizonte: ate além de antecedenciaMaxDias → dias vazios", async () => {
    // agora = 2024-01-01; horizonte = +1 dia (2024-01-02). Pedir 2024-06-01 é além.
    const prisma = prismaLiberado({ ...CONFIG_PADRAO, antecedenciaMaxDias: 1 });
    const out = await montar(prisma).execute({
      ...CONSULTA,
      de: "2024-06-01",
      ate: "2024-06-01"
    });
    expect(out.dias).toEqual([]);
    // Nem chegou a ler o expediente (recorte antes do cálculo).
    expect(prisma.disponibilidadeSemanal.findMany).not.toHaveBeenCalled();
  });
});

describe("CalcularSlotsService (0019) — teto do horizonte, mesmo com linha antiga acima dele", () => {
  const TODO_DIA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"].map(
    (diaSemana) => ({ diaSemana, horaInicio: "09:00", horaFim: "18:00" })
  );

  /** Linha de config gravada ANTES do teto (o contrato não a deixaria entrar hoje). */
  function prismaComHorizonte(antecedenciaMaxDias: number) {
    return {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", ativo: true, duracaoMin: 60, valorCentavos: 0, bufferMin: 0, tipos: [] })
      },
      agendamentoConfig: {
        findUnique: vi.fn().mockResolvedValue({ ...CONFIG_PADRAO, antecedenciaMaxDias })
      },
      profissionalServico: { findFirst: vi.fn().mockResolvedValue({ profissionalId: "p1" }) },
      disponibilidadeSemanal: { findMany: vi.fn().mockResolvedValue(TODO_DIA) },
      bloqueio: { findMany: vi.fn().mockResolvedValue([]) }
    } as AnyPrisma;
  }

  const slotsDe = (out: { dias: Array<{ dia: string; slots: unknown[] }> }, dia: string) =>
    out.dias.find((d) => d.dia === dia)?.slots ?? [];

  // O furo que existia: com `1e8` dias o Luxon devolvia data inválida, o horizonte virava a string
  // "Invalid DateTime", e `ate > "Invalid DateTime"` é falso por texto — o recorte desligava e um
  // anônimo reservava no ano 9999. O maior `Int` do Postgres cobre esse caminho e o do estouro.
  it.each([100_000_000, 2_147_483_647])(
    "antecedenciaMaxDias = %i: um dia no ano 9999 vem vazio (o recorte não desliga)",
    async (dias) => {
      const prisma = prismaComHorizonte(dias);
      const out = await montar(prisma).execute({ ...CONSULTA, de: "9999-12-01", ate: "9999-12-31" });
      expect(out.dias).toEqual([]);
      expect(prisma.disponibilidadeSemanal.findMany).not.toHaveBeenCalled();
    }
  );

  it("400 dias gravados valem 365: um dia além de hoje + 365 vem vazio", async () => {
    // agora = 2024-01-01T00:00-03:00; hoje + 365 = 2024-12-31 (2024 é bissexto).
    const out = await montar(prismaComHorizonte(400)).execute({
      ...CONSULTA,
      de: "2025-01-01",
      ate: "2025-01-02"
    });
    expect(out.dias).toEqual([]);
  });

  // A metade "por instante": o `gerarSlots` precisa receber o valor RECORTADO. O último dia civil
  // (2024-12-31) passa pelo recorte por data, mas todo slot dele começa depois de `agora + 365 d`
  // (2024-12-31T00:00-03:00) — só some se o `gerarSlots` recebeu 365, e não o valor gravado.
  it.each([400, 2_147_483_647])(
    "antecedenciaMaxDias = %i: o último dia do horizonte não tem slot; o anterior tem",
    async (dias) => {
      const out = await montar(prismaComHorizonte(dias)).execute({
        ...CONSULTA,
        de: "2024-12-30",
        ate: "2024-12-31"
      });
      expect(slotsDe(out, "2024-12-30").length).toBeGreaterThan(0);
      expect(slotsDe(out, "2024-12-31")).toEqual([]);
    }
  );

  it("controle: com o valor no teto (365) o comportamento é o mesmo do recortado", async () => {
    const out = await montar(prismaComHorizonte(365)).execute({
      ...CONSULTA,
      de: "2024-12-30",
      ate: "2024-12-31"
    });
    expect(slotsDe(out, "2024-12-30").length).toBeGreaterThan(0);
    expect(slotsDe(out, "2024-12-31")).toEqual([]);
  });
});

// 0025 — tipos que complementam o serviço: a duração do slot com os acréscimos das opções, e a
// duração congelada do reagendamento.
describe("CalcularSlotsService (0025) — duração com opções e duração congelada", () => {
  const OPCAO = "00000000-0000-4000-8000-000000000001";

  /** Faixa 08:00–10:00 de segunda; serviço de 30 min, sem intervalo. */
  function prismaComTipo({ obrigatorio = false, ativo = true } = {}) {
    return {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", ativo: true, segueExpedienteGeral: false })
      },
      servico: {
        findFirst: vi.fn().mockResolvedValue({
          id: "s1",
          ativo,
          duracaoMin: 30,
          valorCentavos: 1000,
          bufferMin: 0,
          tipos: [
            {
              obrigatorio,
              tipo: {
                id: "cor",
                tenantId: "t1",
                nome: "Cor",
                multipla: false,
                opcoes: [
                  {
                    id: OPCAO,
                    tenantId: "t1",
                    nome: "Loiro",
                    acrescimoCentavos: 0,
                    acrescimoMin: 30,
                    // 0025 (C16): a consulta de horários não carrega texto e não cobra a observação.
                    observacao: "obrigatoria"
                  }
                ]
              }
            }
          ]
        })
      },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue(CONFIG_PADRAO) },
      profissionalServico: { findFirst: vi.fn().mockResolvedValue({ profissionalId: "p1" }) },
      disponibilidadeSemanal: {
        findMany: vi.fn().mockResolvedValue([
          { diaSemana: "segunda", horaInicio: "08:00", horaFim: "10:00" }
        ])
      },
      bloqueio: { findMany: vi.fn().mockResolvedValue([]) }
    } as AnyPrisma;
  }

  const inicios = (out: { dias: { slots: { inicio: string }[] }[] }) =>
    out.dias.flatMap((d) => d.slots.map((s) => s.inicio.slice(11, 16)));

  it("observação obrigatória não trava a consulta de horários (o texto só vem no hold)", async () => {
    const out = await montar(prismaComTipo()).execute({ ...CONSULTA, opcoes: [OPCAO] });
    expect(out.dias[0]!.slots.length).toBeGreaterThan(0);
  });

  it("sem escolha: slots de 30 min em passos de 30", async () => {
    const out = await montar(prismaComTipo()).execute(CONSULTA);
    expect(inicios(out)).toEqual(["08:00", "08:30", "09:00", "09:30"]);
  });

  it("com a opção de +30 min: slots de 60 min, e o passo muda junto", async () => {
    const out = await montar(prismaComTipo()).execute({ ...CONSULTA, opcoes: [OPCAO] });
    expect(inicios(out)).toEqual(["08:00", "09:00"]);
    expect(out.dias[0]!.slots[0]!.fim).toBe("2024-01-01T09:00:00.000-03:00");
  });

  it("o serviço é lido com os tipos no mesmo findFirst, com tenantId nas relações", async () => {
    const prisma = prismaComTipo();
    await montar(prisma).execute(CONSULTA);
    const args = prisma.servico.findFirst.mock.calls[0]![0];
    expect(args.where).toEqual({ id: "s1", tenantId: "t1" });
    expect(args.select.tipos.where).toEqual({ tenantId: "t1", tipo: { tenantId: "t1" } });
  });

  // Achado S1 do guard: a consulta sem escolha não devolve a grade com a duração base.
  it("SEM opcoes num serviço com tipo obrigatório → 400 OPCAO_OBRIGATORIA", async () => {
    await expect(
      montar(prismaComTipo({ obrigatorio: true })).execute(CONSULTA)
    ).rejects.toMatchObject({ statusCode: 400, code: "OPCAO_OBRIGATORIA" });
  });

  it("opção que não vale → 400 OPCAO_INVALIDA", async () => {
    await expect(
      montar(prismaComTipo()).execute({ ...CONSULTA, opcoes: ["00000000-0000-4000-8000-000000000099"] })
    ).rejects.toMatchObject({ statusCode: 400, code: "OPCAO_INVALIDA" });
  });

  it("serviço inativo → vazio SEM resolver a escolha (sem oráculo de opções — guard A-S5)", async () => {
    const out = await montar(prismaComTipo({ obrigatorio: true, ativo: false })).execute({
      ...CONSULTA,
      opcoes: ["00000000-0000-4000-8000-000000000099"]
    });
    expect(out.dias).toEqual([]);
  });

  it("duracaoMin congelada substitui a do serviço e ignora as opções", async () => {
    const out = await montar(prismaComTipo({ obrigatorio: true })).execute({
      ...CONSULTA,
      duracaoMin: 90
    });
    expect(inicios(out)).toEqual(["08:00"]);
  });

  it("duracaoMin acima de 720 (item anterior à 0021) passa", async () => {
    const out = await montar(prismaComTipo()).execute({ ...CONSULTA, duracaoMin: 721 });
    expect(out.dias.flatMap((d) => d.slots)).toEqual([]);
  });

  it.each([0, 1.5, Number.NaN, -30])(
    "duracaoMin %s → erro antes de gerar (o passo 0 travaria o laço)",
    async (d) => {
      const prisma = prismaComTipo();
      await expect(montar(prisma).execute({ ...CONSULTA, duracaoMin: d })).rejects.toBeInstanceOf(
        AppError
      );
      expect(prisma.profissional.findFirst).not.toHaveBeenCalled();
    }
  );

  it("opcoes e duracaoMin juntos → erro de programação", async () => {
    await expect(
      montar(prismaComTipo()).execute({ ...CONSULTA, opcoes: [], duracaoMin: 30 })
    ).rejects.toMatchObject({ statusCode: 500 });
  });
});
