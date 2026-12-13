import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import {
  COR_PRIMARIA_PADRAO,
  CorHex,
  ICONE_PRESET_PADRAO,
  PersonalizacaoInput,
  ROTULOS_PADRAO,
  RotulosInput,
  resolverRotulos
} from "@aurea/contracts";
import { ObterPersonalizacaoService } from "./services/personalizacao/ObterPersonalizacaoService";
import { AtualizarPersonalizacaoService } from "./services/personalizacao/AtualizarPersonalizacaoService";
import { ObterPersonalizacaoPublicaService } from "./services/personalizacao/ObterPersonalizacaoPublicaService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrisma = any;

const inputValido = {
  corPrimaria: "#FF8800",
  iconePreset: "ondas" as const,
  servicoGenero: "f" as const,
  profissionalGenero: "m" as const,
  rotulos: { servico: "consulta" }
};

describe("Personalização — contrato (0008)", () => {
  it("(f) CorHex aceita #RRGGBB e rejeita valor fora do padrão (anti-injeção)", () => {
    expect(CorHex.safeParse("#6366F1").success).toBe(true);
    expect(CorHex.safeParse("#abc123").success).toBe(true);
    expect(CorHex.safeParse("red").success).toBe(false);
    expect(CorHex.safeParse("#12").success).toBe(false);
    expect(CorHex.safeParse("url(javascript:1)").success).toBe(false);
  });

  it("(e) RotulosInput.strict() rejeita chave desconhecida (set fechado)", () => {
    expect(RotulosInput.safeParse({ servico: "consulta" }).success).toBe(true);
    expect(RotulosInput.safeParse({ desconhecida: "x" }).success).toBe(false);
  });

  it("(g) resolverRotulos mescla PADRÃO ⊕ overrides", () => {
    expect(resolverRotulos({})).toEqual(ROTULOS_PADRAO);
    expect(resolverRotulos(undefined)).toEqual(ROTULOS_PADRAO);
    const r = resolverRotulos({ servico: "consulta" });
    expect(r.servico).toBe("consulta");
    expect(r.profissional).toBe(ROTULOS_PADRAO.profissional);
  });

  it("(h-contrato) PersonalizacaoInput.strict() rejeita tenantId injetado no corpo", () => {
    expect(PersonalizacaoInput.safeParse(inputValido).success).toBe(true);
    expect(
      PersonalizacaoInput.safeParse({ ...inputValido, tenantId: "EVIL" }).success
    ).toBe(false);
  });
});

describe("Personalização — serviços (0008)", () => {
  it("(a) Obter sem linha devolve os PADRÕES (aurea) e filtra por tenantId", async () => {
    const prisma = {
      personalizacaoAgendamento: { findUnique: vi.fn().mockResolvedValue(null) }
    } as AnyPrisma;

    const out = await new ObterPersonalizacaoService(prisma).execute({ tenantId: "t1" });

    expect(prisma.personalizacaoAgendamento.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1" } })
    );
    expect(out).toEqual({
      corPrimaria: COR_PRIMARIA_PADRAO,
      iconePreset: ICONE_PRESET_PADRAO,
      servicoGenero: "m",
      profissionalGenero: "m",
      rotulos: ROTULOS_PADRAO,
      logoUrl: null,
      iconeFundoUrl: null,
      forma: "suave"
    });
  });

  it("(b+h) Atualizar faz upsert por tenantId e fixa o tenantId da SESSÃO (não o do corpo)", async () => {
    const prisma = {
      personalizacaoAgendamento: {
        upsert: vi.fn().mockResolvedValue({
          corPrimaria: "#FF8800",
          iconePreset: "ondas",
          rotulos: { servico: "consulta" },
          logoKey: null,
          iconeFundoKey: null
        })
      }
    } as AnyPrisma;

    // tenantId injetado no corpo (burlando o tipo) deve ser IGNORADO.
    const out = await new AtualizarPersonalizacaoService(prisma).execute({
      tenantId: "t1",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      input: { ...inputValido, tenantId: "EVIL" } as any
    });

    const arg = prisma.personalizacaoAgendamento.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ tenantId: "t1" });
    expect(arg.create.tenantId).toBe("t1"); // pinado após o spread
    expect(arg.update).not.toHaveProperty("tenantId");
    expect(arg.create.rotulos).toEqual({ servico: "consulta" }); // só overrides
    expect(arg.create.servicoGenero).toBe("f"); // gênero persistido
    // Saída já resolvida (rótulos com padrão preenchido).
    expect(out.rotulos.servico).toBe("consulta");
    expect(out.rotulos.profissional).toBe(ROTULOS_PADRAO.profissional);
    // core/0047: sem `forma` na entrada, nem o update nem o create a tocam (a gravada fica; a nova nasce no default).
    expect(arg.update).not.toHaveProperty("forma");
    expect(arg.create).not.toHaveProperty("forma");
    expect(out.forma).toBe("suave"); // a linha do mock não tem o campo ⇒ padrão
  });

  it("(0047) Atualizar com forma grava nas duas pontas do upsert, presa ao tenant da sessão", async () => {
    const prisma = {
      personalizacaoAgendamento: {
        upsert: vi.fn().mockResolvedValue({
          corPrimaria: "#FF8800",
          iconePreset: "ondas",
          servicoGenero: "f",
          profissionalGenero: "m",
          rotulos: {},
          forma: "redonda",
          logoKey: null,
          iconeFundoKey: null
        })
      }
    } as AnyPrisma;

    const out = await new AtualizarPersonalizacaoService(prisma).execute({
      tenantId: "t1",
      input: { ...inputValido, forma: "redonda" }
    });

    const arg = prisma.personalizacaoAgendamento.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ tenantId: "t1" });
    expect(arg.create).toMatchObject({ tenantId: "t1", forma: "redonda" });
    expect(arg.update).toMatchObject({ forma: "redonda" });
    expect(arg.select.forma).toBe(true);
    expect(out.forma).toBe("redonda");
  });

  it("(0047) forma gravada fora do conjunto sai como suave", async () => {
    const prisma = {
      personalizacaoAgendamento: {
        findUnique: vi.fn().mockResolvedValue({
          corPrimaria: "#FF8800",
          iconePreset: "ondas",
          servicoGenero: "m",
          profissionalGenero: "m",
          rotulos: {},
          forma: "quadrada; color: red",
          logoKey: null,
          iconeFundoKey: null
        })
      }
    } as AnyPrisma;
    const out = await new ObterPersonalizacaoService(prisma).execute({ tenantId: "t1" });
    expect(out.forma).toBe("suave");
  });

  it("(0049) leitura pública sem linha de config: a opção vale false; cada tenant lê só a própria", async () => {
    const porTenant: Record<string, { permiteAtendimentoSimultaneo: boolean } | null> = {
      tA: { permiteAtendimentoSimultaneo: true },
      tB: null
    };
    const prisma = {
      personalizacaoAgendamento: { findUnique: vi.fn().mockResolvedValue(null) },
      tenant: { findUnique: vi.fn().mockResolvedValue({ nome: "X" }) },
      agendamentoConfig: {
        findUnique: vi.fn(async ({ where }: { where: { tenantId: string } }) => porTenant[where.tenantId] ?? null)
      }
    } as AnyPrisma;
    const servico = new ObterPersonalizacaoPublicaService(prisma);

    expect((await servico.execute({ tenantId: "tA" })).permiteAtendimentoSimultaneo).toBe(true);
    expect((await servico.execute({ tenantId: "tB" })).permiteAtendimentoSimultaneo).toBe(false);
  });

  it("(c+d) Leitura pública filtra por tenantId e NÃO vaza tenantId/logoKey (exposição mínima)", async () => {
    const prisma = {
      personalizacaoAgendamento: {
        findUnique: vi.fn().mockResolvedValue({
          corPrimaria: "#FF8800",
          iconePreset: "ondas",
          rotulos: { servico: "consulta" },
          logoKey: "personalizacao/opaco/logo-abc.png",
          iconeFundoKey: null
        })
      },
      tenant: { findUnique: vi.fn().mockResolvedValue({ nome: "Barbearia do Zé" }) },
      // 0049: a única regra de funcionamento exposta, lida com o select de UM campo.
      agendamentoConfig: {
        findUnique: vi.fn().mockResolvedValue({ permiteAtendimentoSimultaneo: true })
      }
    } as AnyPrisma;

    const out = await new ObterPersonalizacaoPublicaService(prisma).execute({
      tenantId: "t1"
    });

    expect(prisma.personalizacaoAgendamento.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1" } })
    );
    // Exposição mínima: só a forma pública.
    expect(Object.keys(out).sort()).toEqual(
      [
        "corPrimaria",
        "iconePreset",
        "servicoGenero",
        "profissionalGenero",
        "iconeFundoUrl",
        "logoUrl",
        "forma",
        "nome",
        "rotulos",
        "permiteAtendimentoSimultaneo"
      ].sort()
    );
    expect(out).not.toHaveProperty("tenantId");
    expect(out).not.toHaveProperty("logoKey");
    expect(out.nome).toBe("Barbearia do Zé");
    // 0049: a config lida por { tenantId } e só o campo da opção (nunca a config inteira).
    expect(prisma.agendamentoConfig.findUnique).toHaveBeenCalledWith({
      where: { tenantId: "t1" },
      select: { permiteAtendimentoSimultaneo: true }
    });
    expect(out.permiteAtendimentoSimultaneo).toBe(true);
    // R2 configurado: a leitura pública resolve a URL pública do logo a partir da logoKey
    // (a key crua nunca vaza — é convertida em URL). A base vem de R2_PUBLIC_URL.
    expect(out.logoUrl).not.toBeNull();
    expect(out.logoUrl?.endsWith("/personalizacao/opaco/logo-abc.png")).toBe(true);
    expect(out.rotulos.servico).toBe("consulta");
  });
});
