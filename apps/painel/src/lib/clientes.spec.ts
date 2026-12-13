import { describe, expect, it } from "vitest";
import {
  buscaEfetiva,
  pilulasCliente,
  plural,
  resumoCliente,
  rotuloDataCliente,
  rotuloAnotacoes,
  rotuloDataHoraCliente,
  seloReservaCliente,
  textoTotalClientes
} from "./clientes";

const HOJE = new Date(2026, 10, 10, 12, 0, 0); // 10/11/2026, hora local

describe("[0042] área de clientes — textos", () => {
  it("selo: cancelada vence; confirmada que já começou é realizada; senão, próxima", () => {
    expect(seloReservaCliente({ status: "cancelada", jaComecou: true, falta: false })).toBe("cancelada");
    expect(seloReservaCliente({ status: "cancelada", jaComecou: false, falta: false })).toBe("cancelada");
    expect(seloReservaCliente({ status: "confirmada", jaComecou: true, falta: false })).toBe("realizada");
    expect(seloReservaCliente({ status: "confirmada", jaComecou: false, falta: false })).toBe("proxima");
  });

  it("singular e plural", () => {
    expect(plural(1, "realizada", "realizadas")).toBe("1 realizada");
    expect(plural(0, "realizada", "realizadas")).toBe("0 realizadas");
    expect(textoTotalClientes(1)).toBe("1 cliente");
    expect(textoTotalClientes(37)).toBe("37 clientes");
  });

  it("data com o ano só quando não é o atual (A8)", () => {
    expect(rotuloDataCliente("2026-10-15T14:20:00.000-03:00", HOJE)).not.toMatch(/2026/);
    expect(rotuloDataCliente("2024-07-10T14:20:00.000-03:00", HOJE)).toMatch(/de 2024$/);
    expect(rotuloDataHoraCliente("2026-11-12T10:00:00.000-03:00", HOJE)).toMatch(/· 10:00$/);
  });

  it("resumo: próxima tem prioridade; sem próxima, a última visita; sem nenhuma, avisa", () => {
    const base = { realizadas: 1, canceladas: 2, faltas: 0, proximaReserva: null, ultimaVisita: null };
    expect(resumoCliente(base, HOJE)).toEqual({
      contagens: "1 realizada · 2 canceladas",
      quando: "Nenhuma visita ainda"
    });
    expect(
      resumoCliente({ ...base, ultimaVisita: "2025-03-01T09:00:00.000-03:00" }, HOJE).quando
    ).toMatch(/^Última visita: .*de 2025$/);
    expect(
      resumoCliente(
        {
          ...base,
          ultimaVisita: "2025-03-01T09:00:00.000-03:00",
          proximaReserva: "2026-11-12T10:00:00.000-03:00"
        },
        HOJE
      ).quando
    ).toMatch(/^Próxima: .*· 10:00$/);
  });
});

describe("[0043] falta e busca — textos", () => {
  it("selo: cancelada vence a falta; a falta vence a realizada", () => {
    expect(seloReservaCliente({ status: "cancelada", jaComecou: true, falta: true })).toBe("cancelada");
    expect(seloReservaCliente({ status: "confirmada", jaComecou: true, falta: true })).toBe("falta");
    expect(seloReservaCliente({ status: "confirmada", jaComecou: true, falta: false })).toBe("realizada");
  });

  it("resumo: as faltas só entram quando existem, com singular e plural", () => {
    const base = { realizadas: 3, canceladas: 0, faltas: 0, proximaReserva: null, ultimaVisita: null };
    expect(resumoCliente(base, HOJE).contagens).toBe("3 realizadas · 0 canceladas");
    expect(resumoCliente({ ...base, faltas: 1 }, HOJE).contagens).toBe("3 realizadas · 0 canceladas · 1 falta");
    expect(resumoCliente({ ...base, faltas: 2 }, HOJE).contagens).toBe("3 realizadas · 0 canceladas · 2 faltas");
  });

  it("busca efetiva: aparada; abaixo de 2 caracteres, nenhuma; cortada no teto do contrato", () => {
    expect(buscaEfetiva("")).toBeNull();
    expect(buscaEfetiva("  a  ")).toBeNull();
    expect(buscaEfetiva("  an ")).toBe("an");
    expect(buscaEfetiva("x".repeat(150))).toHaveLength(100);
  });
});

describe("[0047] notas na lista de clientes", () => {
  it("sem nota, nada; com nota, singular e plural", () => {
    expect(rotuloAnotacoes(0)).toBeNull();
    expect(rotuloAnotacoes(1)).toBe("1 anotação");
    expect(rotuloAnotacoes(3)).toBe("3 anotações");
  });
});

describe("[core/0048] pilulasCliente", () => {
  const base = { proximas: 0, realizadas: 0, canceladas: 0, faltas: 0, anotacoes: 0 };

  it("só as realizadas quando não há mais nada (zero também aparece)", () => {
    expect(pilulasCliente(base)).toEqual([{ texto: "0 realizadas", destaque: false }]);
  });

  it("as próximas vêm primeiro e em destaque; o resto só quando existe, com singular e plural", () => {
    expect(pilulasCliente({ proximas: 1, realizadas: 1, canceladas: 1, faltas: 1, anotacoes: 1 })).toEqual([
      { texto: "1 próxima", destaque: true },
      { texto: "1 realizada", destaque: false },
      { texto: "1 cancelada", destaque: false },
      { texto: "1 falta", destaque: false },
      { texto: "1 anotação", destaque: false }
    ]);
    expect(pilulasCliente({ proximas: 2, realizadas: 9, canceladas: 0, faltas: 3, anotacoes: 2 }).map((p) => p.texto)).toEqual([
      "2 próximas",
      "9 realizadas",
      "3 faltas",
      "2 anotações"
    ]);
  });
});
