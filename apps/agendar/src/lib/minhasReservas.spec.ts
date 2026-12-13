import { describe, expect, it } from "vitest";
import type { ReservaResumida } from "@aurea/contracts";
import { juntarPaginas, resumoReserva } from "./minhasReservas";
import { classesPilulaStatus, rotuloStatus } from "./statusReserva";

const base: ReservaResumida = {
  id: "5f0c7c1e-8a52-4b8e-9d1f-2f1a6a3c9b10",
  status: "confirmada",
  inicio: "2026-09-27T12:00:00.000-03:00",
  fim: "2026-09-27T14:00:00.000-03:00",
  servicos: ["Corte"],
  profissionais: ["Zé"],
  valorTotalCentavos: 5000,
  pagamento: null // 0029
};

const semNbsp = (s: string) => s.replace(/\u00a0/g, " ");

describe("resumoReserva (0024)", () => {
  it("um serviço, um profissional", () => {
    const r = resumoReserva(base);
    expect(r.hora).toBe("12:00");
    expect(r.servicos).toBe("Corte");
    expect(r.profissionais).toBe("com Zé");
    expect(semNbsp(r.valor)).toBe("R$ 50,00");
    expect(r.dia).toMatch(/27/);
  });

  it("carrinho: serviços com +, profissionais com vírgula e 'e'", () => {
    const r = resumoReserva({
      ...base,
      servicos: ["Corte", "Barba", "Sobrancelha"],
      profissionais: ["Zé", "Lu", "Bia"]
    });
    expect(r.servicos).toBe("Corte + Barba + Sobrancelha");
    expect(r.profissionais).toBe("com Zé, Lu e Bia");
  });

  it("o dia é o do ISO (fuso do estabelecimento), não o do navegador", () => {
    // 23:30 em São Paulo = 02:30Z do dia seguinte: o dia mostrado é 27, não 28.
    const r = resumoReserva({ ...base, inicio: "2026-09-27T23:30:00.000-03:00" });
    expect(r.dia).toMatch(/27/);
    expect(r.hora).toBe("23:30");
  });

  it("nome apagado (serviço/profissional removido) não vira texto vazio estranho", () => {
    const r = resumoReserva({ ...base, servicos: [""], profissionais: [""] });
    expect(r.servicos).toBe("Serviço");
    expect(r.profissionais).toBe("");
  });
});

describe("juntarPaginas (0024)", () => {
  it("concatena as páginas e tira o item repetido entre elas", () => {
    const outro = { ...base, id: "6f0c7c1e-8a52-4b8e-9d1f-2f1a6a3c9b10" };
    const lista = juntarPaginas([
      { itens: [base, outro], temMais: true },
      { itens: [outro], temMais: false }
    ]);
    expect(lista.map((r) => r.id)).toEqual([base.id, outro.id]);
  });

  it("sem páginas → lista vazia", () => {
    expect(juntarPaginas(undefined)).toEqual([]);
  });
});

describe("statusReserva (0024)", () => {
  it("rótulos e cores de uma fonte só", () => {
    expect(rotuloStatus("confirmada")).toBe("Confirmada");
    expect(rotuloStatus("cancelada")).toBe("Cancelada");
    expect(classesPilulaStatus("confirmada")).toContain("bg-green-100");
    expect(classesPilulaStatus("cancelada")).toContain("bg-gray-200");
    expect(classesPilulaStatus("hold")).toContain("bg-amber-100");
  });
});

describe("origem da tela da reserva (0024)", () => {
  it("só a marca de Minhas reservas conta", async () => {
    const { ORIGEM_MINHAS_RESERVAS, veioDeMinhasReservas } = await import("./origemReserva");
    expect(veioDeMinhasReservas(ORIGEM_MINHAS_RESERVAS)).toBe(true);
    expect(veioDeMinhasReservas(null)).toBe(false);
    expect(veioDeMinhasReservas(undefined)).toBe(false);
    expect(veioDeMinhasReservas({ origem: "outra" })).toBe(false);
  });
});
