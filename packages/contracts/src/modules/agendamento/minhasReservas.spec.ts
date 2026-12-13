import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito: um nome que colidisse entre `core` e `agendamento` ficaria
// ambíguo e sumiria daqui.
import {
  AbrirMinhaReservaResponse,
  ConfirmarReservaInput,
  DIAS_MAXIMOS_SESSAO_CONSUMIDOR,
  DIAS_SESSAO_CONSUMIDOR,
  ListarMinhasReservasQuery,
  MAX_MINHAS_RESERVAS_POR_PAGINA,
  MAX_PAGINA_MINHAS_RESERVAS,
  MAX_RESERVAS_LIDAS_CONSUMIDOR,
  MESES_HISTORICO_CONSUMIDOR,
  MINHAS_RESERVAS_POR_PAGINA,
  MinhasReservasResponse,
  ReservaResumida
} from "../../index.js";

const RESUMIDA = {
  id: "5f0c7c1e-8a52-4b8e-9d1f-2f1a6a3c9b10",
  status: "confirmada",
  inicio: "2026-10-01T10:00:00.000-03:00",
  fim: "2026-10-01T11:00:00.000-03:00",
  servicos: ["Corte"],
  profissionais: ["Zé"],
  valorTotalCentavos: 5000,
  pagamento: null
};

describe("Minhas reservas (0024) — contrato", () => {
  it("as constantes chegam pelo barril raiz e a página máxima deriva do teto de leitura", () => {
    expect(DIAS_MAXIMOS_SESSAO_CONSUMIDOR).toBe(180);
    expect(DIAS_MAXIMOS_SESSAO_CONSUMIDOR).toBeGreaterThan(DIAS_SESSAO_CONSUMIDOR);
    expect(MESES_HISTORICO_CONSUMIDOR).toBe(12);
    expect(MINHAS_RESERVAS_POR_PAGINA).toBe(20);
    expect(MAX_MINHAS_RESERVAS_POR_PAGINA).toBe(50);
    expect(MAX_RESERVAS_LIDAS_CONSUMIDOR).toBe(200);
    expect(MAX_PAGINA_MINHAS_RESERVAS).toBe(10);
  });

  it("a query aplica os padrões e aceita números como texto (query string)", () => {
    expect(ListarMinhasReservasQuery.parse({ secao: "proximas" })).toEqual({
      secao: "proximas",
      pagina: 1,
      porPagina: 20
    });
    expect(
      ListarMinhasReservasQuery.parse({ secao: "anteriores", pagina: "3", porPagina: "50" })
    ).toEqual({ secao: "anteriores", pagina: 3, porPagina: 50 });
  });

  it.each([
    ["seção ausente", {}],
    ["seção inválida", { secao: "todas" }],
    ["página zero", { secao: "proximas", pagina: 0 }],
    ["página acima do teto (#97)", { secao: "proximas", pagina: 11 }],
    ["página não inteira", { secao: "proximas", pagina: 1.5 }],
    ["tamanho acima do teto", { secao: "proximas", porPagina: 51 }],
    ["tamanho zero", { secao: "proximas", porPagina: 0 }],
    // O dono é SEMPRE o da sessão: pedir o e-mail ou o tenant de outra pessoa é 400, não ignorado.
    ["chave extra: email", { secao: "proximas", email: "outra@x.com" }],
    ["chave extra: tenantId", { secao: "proximas", tenantId: "t2" }]
  ])("a query recusa %s", (_caso, entrada) => {
    expect(ListarMinhasReservasQuery.safeParse(entrada).success).toBe(false);
  });

  it("a reserva resumida não carrega token, tenant nem dados pessoais (strict)", () => {
    expect(ReservaResumida.parse(RESUMIDA)).toEqual(RESUMIDA);
    for (const extra of [
      { token: "a".repeat(32) },
      { tenantId: "t1" },
      { consumidor: { nome: "Ana", telefone: "+5511999998888", email: "a@b.com" } },
      { consumidorEmail: "a@b.com" }
    ]) {
      expect(ReservaResumida.safeParse({ ...RESUMIDA, ...extra }).success).toBe(false);
    }
  });

  it("a reserva resumida nunca é um hold e tem ao menos um serviço", () => {
    expect(ReservaResumida.safeParse({ ...RESUMIDA, status: "hold" }).success).toBe(false);
    expect(ReservaResumida.safeParse({ ...RESUMIDA, servicos: [] }).success).toBe(false);
  });

  it("a resposta da lista é exatamente { itens, temMais }", () => {
    expect(MinhasReservasResponse.parse({ itens: [RESUMIDA], temMais: false })).toEqual({
      itens: [RESUMIDA],
      temMais: false
    });
  });

  it("abrir devolve só um token no formato opaco", () => {
    const token = "A".repeat(32);
    expect(AbrirMinhaReservaResponse.parse({ token })).toEqual({ token });
    expect(AbrirMinhaReservaResponse.safeParse({ token: "curto" }).success).toBe(false);
  });

  it("o e-mail da reserva é gravado aparado e em minúsculas (#112a)", () => {
    const r = ConfirmarReservaInput.parse({
      nome: "Ana Souza",
      telefone: "+5511999998888",
      email: "  Ana.Souza@Exemplo.COM ",
      segredoHold: "B".repeat(32)
    });
    expect(r.email).toBe("ana.souza@exemplo.com");
  });
});
