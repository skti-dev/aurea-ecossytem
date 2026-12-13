import { describe, it, expect } from "vitest";
import type { ReservaPainel } from "@aurea/contracts";
import { mensagensDaReserva, mensagensDoCliente } from "./mensagensWhatsApp";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function reserva(escolhas: ReservaPainel["itens"][number]["escolhas"]): ReservaPainel {
  return {
    id: U(1),
    status: "confirmada",
    consumidor: { nome: "João Silva", telefone: "+5511999998888", email: null },
    itens: [
      {
        id: U(2),
        servico: { id: U(3), nome: "Pintar o cabelo", duracaoMin: 60, valorCentavos: 9000, valorCheioCentavos: null },
        promocaoNome: null,
        profissional: { id: U(4), nome: "Ana" },
        inicio: "2026-10-01T09:00:00.000-03:00",
        fim: "2026-10-01T10:00:00.000-03:00",
        ordem: 0,
        escolhas
      }
    ],
    duracaoTotalMin: 60,
    valorTotalCentavos: 9000,
    descontoCentavos: 0,
    pagamento: null,
    jaComecou: false,
    falta: false
  };
}

describe("mensagensDaReserva (0025) — a escolha do cliente no texto", () => {
  it("leva o serviço com a escolha nas três mensagens", () => {
    const msgs = mensagensDaReserva(
      reserva([{ tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 0, acrescimoMin: 30 }] }]),
      "Salão X"
    );
    expect(msgs).toHaveLength(3);
    for (const m of msgs) expect(m.texto).toContain("Pintar o cabelo (Cor: Loiro)");
  });

  it("sem escolha, o texto de sempre", () => {
    const [lembrete] = mensagensDaReserva(reserva([]), "Salão X");
    expect(lembrete!.texto).toContain("Pintar o cabelo com Ana");
  });

  it("NÃO leva a observação que o cliente escreveu (0025, G-2)", () => {
    const msgs = mensagensDaReserva(
      reserva([
        {
          tipo: "Cor",
          opcoes: [
            { nome: "Colorido", acrescimoCentavos: 0, acrescimoMin: 0, observacao: "veja golpe.example" }
          ]
        }
      ]),
      "Salão X"
    );
    for (const m of msgs) {
      expect(m.texto).toContain("Pintar o cabelo (Cor: Colorido)");
      expect(m.texto).not.toContain("golpe");
    }
  });
});

describe("mensagensDoCliente (0043) — saudação da área de clientes", () => {
  it("primeiro nome e o estabelecimento na assinatura", () => {
    expect(mensagensDoCliente("João Pedro da Silva", "Barbearia do Zé")).toEqual([
      { rotulo: "Saudação", texto: "Olá, João!\n\nBarbearia do Zé" }
    ]);
  });
  it("sem estabelecimento carregado, sem buraco no texto", () => {
    expect(mensagensDoCliente("Ana", null)[0]!.texto).toBe("Olá, Ana!");
  });
  it("sem nome, só o Olá", () => {
    expect(mensagensDoCliente("  ")[0]!.texto).toBe("Olá!");
  });
});

describe("primeiro nome que parece endereço vira só \"Olá!\" (core/0042, #100) e nome limpo (#86)", () => {
  // Os caracteres especiais vão como ESCAPE, nunca literais.
  const RLO = "\u202E";
  const ZWJ = "\u200D";
  const PONTO_IDEOGRAFICO = "\u3002";
  const saudacao = (nome: string) => mensagensDoCliente(nome)[0]?.texto;

  it.each([
    "https://golpe.example Silva",
    "www.golpe.com",
    "golpe.example",
    "bit.ly/x",
    `golpe${PONTO_IDEOGRAFICO}example`,
    `golpe${ZWJ}.example`
  ])("%j → Olá!", (nome) => {
    expect(saudacao(nome)).toBe("Olá!");
  });

  it("nome comum segue com o primeiro nome", () => {
    expect(saudacao("João Pedro")).toBe("Olá, João!");
  });

  it("o controle bidi sai da saudação", () => {
    expect(saudacao(`Ana${RLO} Maria`)).toBe("Olá, Ana!");
  });

  it("vale também para a mensagem da reserva", () => {
    const r = reserva([]);
    r.consumidor = { ...r.consumidor!, nome: "https://golpe.example" };
    expect(mensagensDaReserva(r, "Barbearia")[0]?.texto.startsWith("Olá! ")).toBe(true);
  });
});
