import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { ObterExpedienteGeralService } from "./services/disponibilidade/ObterExpedienteGeralService";
import { DefinirExpedienteGeralService } from "./services/disponibilidade/DefinirExpedienteGeralService";
import { DefinirDisponibilidadeService } from "./services/disponibilidade/DefinirDisponibilidadeService";
import { AlternarModoExpedienteService } from "./services/profissionais/AlternarModoExpedienteService";
import { CriarProfissionalService } from "./services/profissionais/CriarProfissionalService";
import { VerificarAgendamentosAfetadosService } from "./services/guard/VerificarAgendamentosAfetadosService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrisma = any;

// Stub do guard: estes testes (0007) focam nas where-clauses, não no guard real (0003) —
// cujo comportamento é coberto por guard.spec.ts. O stub apenas não bloqueia.
const guard = () =>
  ({ execute: vi.fn().mockResolvedValue(undefined) }) as unknown as VerificarAgendamentosAfetadosService;
const faixa = { diaSemana: "segunda", horaInicio: "08:00", horaFim: "12:00" } as const;

describe("expediente geral + por profissional (0007)", () => {
  // (g) — a where-clause do geral SEMPRE inclui tenantId (nunca só profissionalId:null,
  // que apagaria/leria o geral de todos os tenants).
  it("(g) DefinirExpedienteGeral: delete/create/find com where { tenantId, profissionalId: null }", async () => {
    const prisma = {
      disponibilidadeSemanal: {
        deleteMany: vi.fn(),
        createMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([])
      },
      $transaction: vi.fn().mockResolvedValue([])
    } as AnyPrisma;

    await new DefinirExpedienteGeralService(prisma, guard()).execute({
      tenantId: "t1",
      faixas: [faixa]
    });

    expect(prisma.disponibilidadeSemanal.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", profissionalId: null }
    });
    expect(prisma.disponibilidadeSemanal.createMany).toHaveBeenCalledWith({
      data: [{ tenantId: "t1", profissionalId: null, ...faixa }]
    });
    expect(prisma.disponibilidadeSemanal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1", profissionalId: null } })
    );
  });

  it("(g) ObterExpedienteGeral: find com where { tenantId, profissionalId: null }", async () => {
    const prisma = {
      disponibilidadeSemanal: { findMany: vi.fn().mockResolvedValue([]) }
    } as AnyPrisma;

    await new ObterExpedienteGeralService(prisma).execute({ tenantId: "t1" });

    expect(prisma.disponibilidadeSemanal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1", profissionalId: null } })
    );
  });

  // (a) — definir o geral não toca em faixas de profissionais (o delete é só do geral).
  it("(a) DefinirExpedienteGeral não afeta específicos (delete restrito a profissionalId: null)", async () => {
    const prisma = {
      disponibilidadeSemanal: {
        deleteMany: vi.fn(),
        createMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([])
      },
      $transaction: vi.fn().mockResolvedValue([])
    } as AnyPrisma;

    await new DefinirExpedienteGeralService(prisma, guard()).execute({
      tenantId: "t1",
      faixas: [faixa]
    });

    const arg = prisma.disponibilidadeSemanal.deleteMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ profissionalId: null });
  });

  // (b) — criar profissional devolve segueExpedienteGeral (nasce true pelo default do DB).
  it("(b) CriarProfissional seleciona/retorna segueExpedienteGeral", async () => {
    const prisma = {
      profissional: {
        create: vi.fn().mockResolvedValue({
          id: "p1",
          nome: "Ana",
          ativo: true,
          segueExpedienteGeral: true,
          servicos: []
        })
      }
    } as AnyPrisma;

    const out = await new CriarProfissionalService(prisma).execute({
      tenantId: "t1",
      input: { nome: "Ana", ativo: true }
    });

    expect(prisma.profissional.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tenantId: "t1" }) })
    );
    expect(out.segueExpedienteGeral).toBe(true);
  });

  // (c) + (h) — virar específico: lê o geral COM tenantId (seed isolado) e semeia p/ o prof.
  it("(c)(h) AlternarModo(false): semeia com cópia do geral lido por tenantId e marca específico", async () => {
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1" }),
        update: vi.fn(),
        findFirstOrThrow: vi.fn().mockResolvedValue({
          id: "p1",
          nome: "Ana",
          ativo: true,
          segueExpedienteGeral: false,
          servicos: []
        })
      },
      disponibilidadeSemanal: {
        findMany: vi.fn().mockResolvedValue([faixa]),
        deleteMany: vi.fn(),
        createMany: vi.fn()
      },
      $transaction: vi.fn().mockResolvedValue([])
    } as AnyPrisma;

    const out = await new AlternarModoExpedienteService(prisma, guard()).execute({
      tenantId: "t1",
      profissionalId: "p1",
      segueGeral: false
    });

    // (h) leitura do geral no seed filtra por tenantId
    expect(prisma.disponibilidadeSemanal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1", profissionalId: null } })
    );
    // seed grava as faixas do geral no profissional, com tenantId
    expect(prisma.disponibilidadeSemanal.createMany).toHaveBeenCalledWith({
      data: [{ tenantId: "t1", profissionalId: "p1", ...faixa }]
    });
    // delete do específico inclui tenantId
    expect(prisma.disponibilidadeSemanal.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", profissionalId: "p1" }
    });
    expect(prisma.profissional.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { segueExpedienteGeral: false } })
    );
    expect(out.segueExpedienteGeral).toBe(false);
  });

  // (d) — voltar ao geral: apaga faixas próprias e marca seguindo o geral. Agora (0003/C5)
  // o geral É lido ANTES do guard (o efetivo do profissional passa a ser o geral, então o
  // guard precisa compará-lo contra as reservas marcadas) — mas SEMPRE com tenantId.
  it("(d) AlternarModo(true): descarta o específico e marca segueExpedienteGeral=true", async () => {
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1" }),
        update: vi.fn(),
        findFirstOrThrow: vi.fn().mockResolvedValue({
          id: "p1",
          nome: "Ana",
          ativo: true,
          segueExpedienteGeral: true,
          servicos: []
        })
      },
      disponibilidadeSemanal: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn()
      },
      $transaction: vi.fn().mockResolvedValue([])
    } as AnyPrisma;

    const out = await new AlternarModoExpedienteService(prisma, guard()).execute({
      tenantId: "t1",
      profissionalId: "p1",
      segueGeral: true
    });

    expect(prisma.disponibilidadeSemanal.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", profissionalId: "p1" }
    });
    expect(prisma.profissional.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { segueExpedienteGeral: true } })
    );
    // lê o geral (p/ o guard), mas SEMPRE com tenantId (invariante 1).
    expect(prisma.disponibilidadeSemanal.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", profissionalId: null },
      select: { diaSemana: true, horaInicio: true, horaFim: true }
    });
    expect(out.segueExpedienteGeral).toBe(true);
  });

  it("(c/d) AlternarModo de profissional de outro tenant → 404", async () => {
    const prisma = {
      profissional: { findFirst: vi.fn().mockResolvedValue(null) }
    } as AnyPrisma;

    await expect(
      new AlternarModoExpedienteService(prisma, guard()).execute({
        tenantId: "t1",
        profissionalId: "p1",
        segueGeral: false
      })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // (e) — definir disponibilidade específica marca segueExpedienteGeral=false.
  it("(e) DefinirDisponibilidade força modo específico e delete com tenantId", async () => {
    const prisma = {
      profissional: { findFirst: vi.fn().mockResolvedValue({ id: "p1" }), update: vi.fn() },
      disponibilidadeSemanal: {
        deleteMany: vi.fn(),
        createMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([])
      },
      $transaction: vi.fn().mockResolvedValue([])
    } as AnyPrisma;

    await new DefinirDisponibilidadeService(prisma, guard()).execute({
      tenantId: "t1",
      profissionalId: "p1",
      faixas: [faixa]
    });

    expect(prisma.disponibilidadeSemanal.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", profissionalId: "p1" }
    });
    expect(prisma.profissional.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { segueExpedienteGeral: false } })
    );
  });

  // (f) — o guard NÃO bloqueia quando não há reserva afetada (comportamento real, 0003).
  it("(f) VerificarAgendamentosAfetados não lança sem reservas afetadas", async () => {
    const prisma = {
      profissional: { findMany: vi.fn().mockResolvedValue([]) },
      reserva: { findMany: vi.fn().mockResolvedValue([]) }
    } as AnyPrisma;
    const obterConfig = { execute: vi.fn() } as AnyPrisma;
    const relogio = { agora: () => new Date() } as AnyPrisma;

    await expect(
      new VerificarAgendamentosAfetadosService(prisma, obterConfig, relogio).execute({
        tenantId: "t1",
        mudanca: { tipo: "faixas", profissionalId: null, faixas: [] }
      })
    ).resolves.toBeUndefined();
  });
});
