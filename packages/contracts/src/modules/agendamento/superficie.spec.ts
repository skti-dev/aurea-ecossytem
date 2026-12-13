import { describe, it, expect } from "vitest";
import {
  AgendamentoConfigInput,
  ConfirmarReservaInput,
  ConsultarSlotsQuery,
  DataISO,
  MAX_BUFFER_MIN,
  MAX_DURACAO_MIN,
  MAX_VALOR_CENTAVOS,
  MIN_DURACAO_MIN,
  ServicoInput,
  TOKEN_OPACO_TAMANHO,
  TokenOpaco
} from "./index.js";

/**
 * Endurecimento da superfície pública (0021): o que o contrato passa a recusar.
 *
 * Nos casos de recusa, só `success` é conferido: no zod 3 o `refine` do `DataISO` roda também
 * quando o regex já falhou, e a recusa pode vir com dois issues de mesma mensagem.
 */

describe("DataISO — só dia que existe no calendário (#82)", () => {
  it.each([
    "2026-02-29", // ano comum
    "2027-02-29",
    "1900-02-29", // divisível por 100, não por 400
    "2100-02-29",
    "2026-13-01",
    "2026-00-10",
    "2026-09-31",
    "2026-04-31",
    "2026-09-00",
    "2026-09-99",
    "2026-9-1",
    "26-09-01",
    "2026-09-01T00:00",
    "ab",
    ""
  ])("recusa %j", (valor) => {
    expect(DataISO.safeParse(valor).success).toBe(false);
  });

  it.each(["2028-02-29", "2000-02-29", "2026-12-31", "2026-01-01", "2026-09-30"])(
    "aceita %j",
    (valor) => {
      expect(DataISO.safeParse(valor).success).toBe(true);
    }
  );

  it("vale dentro da consulta de horários, nos dois lados da janela", () => {
    const base = {
      profissionalId: "11111111-1111-1111-1111-111111111111",
      servicoId: "22222222-2222-2222-2222-222222222222"
    };
    expect(ConsultarSlotsQuery.safeParse({ ...base, de: "2026-09-99", ate: "2026-09-99" }).success).toBe(false);
    expect(ConsultarSlotsQuery.safeParse({ ...base, de: "2026-09-01", ate: "2026-09-31" }).success).toBe(false);
    expect(ConsultarSlotsQuery.safeParse({ ...base, de: "2026-09-01", ate: "2026-09-30" }).success).toBe(true);
  });
});

describe("TokenOpaco — formato exato do gerador da api (#84)", () => {
  const valido = "AbCdEfGhIjKlMnOpQrStUvWxYz01_-89";

  it("o exemplo tem o tamanho do contrato", () => {
    expect(valido).toHaveLength(TOKEN_OPACO_TAMANHO);
    expect(TOKEN_OPACO_TAMANHO).toBe(32);
  });

  it("aceita 32 caracteres de base64url", () => {
    expect(TokenOpaco.safeParse(valido).success).toBe(true);
  });

  it.each([
    ["31 caracteres", valido.slice(1)],
    ["33 caracteres", `${valido}A`],
    ["ponto", `${valido.slice(1)}.`],
    ["barra", `${valido.slice(1)}/`],
    ["percent-encoding", `${valido.slice(3)}%2F`],
    ["padding", `${valido.slice(1)}=`],
    ["espaço", `${valido.slice(1)} `],
    ["base64 comum (+)", `${valido.slice(1)}+`],
    ["vazio", ""]
  ])("recusa %s", (_rotulo, valor) => {
    expect(TokenOpaco.safeParse(valor).success).toBe(false);
  });

  it("o segredoHold do confirmar usa o mesmo formato", () => {
    const dados = {
      nome: "João",
      telefone: "+5511999998888",
      email: "joao@exemplo.com"
    };
    expect(ConfirmarReservaInput.safeParse({ ...dados, segredoHold: valido }).success).toBe(true);
    const curto = ConfirmarReservaInput.safeParse({ ...dados, segredoHold: "abc" });
    expect(curto.success).toBe(false);
    expect(curto.error?.issues.map((i) => i.path.join("."))).toEqual(["segredoHold"]);
    const gigante = ConfirmarReservaInput.safeParse({ ...dados, segredoHold: "a".repeat(10_000) });
    expect(gigante.success).toBe(false);
  });
});

describe("ServicoInput — tetos e piso (#81)", () => {
  const base = { nome: "Corte", valorCentavos: 5000, duracaoMin: 30 };
  const aceita = (extra: Record<string, unknown>) =>
    ServicoInput.safeParse({ ...base, ...extra }).success;

  it("os limites são os da spec", () => {
    expect(MIN_DURACAO_MIN).toBe(5);
    expect(MAX_DURACAO_MIN).toBe(720);
    expect(MAX_VALOR_CENTAVOS).toBe(100_000_000);
    expect(MAX_BUFFER_MIN).toBe(1440);
  });

  it("aceita os limites exatos", () => {
    expect(aceita({ duracaoMin: MIN_DURACAO_MIN })).toBe(true);
    expect(aceita({ duracaoMin: MAX_DURACAO_MIN })).toBe(true);
    expect(aceita({ valorCentavos: 0 })).toBe(true);
    expect(aceita({ valorCentavos: MAX_VALOR_CENTAVOS })).toBe(true);
    expect(aceita({ bufferMin: 0 })).toBe(true);
    expect(aceita({ bufferMin: MAX_BUFFER_MIN })).toBe(true);
    expect(aceita({ bufferMin: undefined })).toBe(true);
  });

  it("recusa um passo além de cada limite", () => {
    expect(aceita({ duracaoMin: MIN_DURACAO_MIN - 1 })).toBe(false);
    expect(aceita({ duracaoMin: MAX_DURACAO_MIN + 1 })).toBe(false);
    expect(aceita({ valorCentavos: -1 })).toBe(false);
    expect(aceita({ valorCentavos: MAX_VALOR_CENTAVOS + 1 })).toBe(false);
    expect(aceita({ bufferMin: -1 })).toBe(false);
    expect(aceita({ bufferMin: MAX_BUFFER_MIN + 1 })).toBe(false);
  });

  it("recusa acima de 2³¹ em cada campo (antes virava 500 no Int do Prisma)", () => {
    expect(aceita({ duracaoMin: 3_000_000_000 })).toBe(false);
    expect(aceita({ valorCentavos: 3_000_000_000 })).toBe(false);
    expect(aceita({ bufferMin: 3_000_000_000 })).toBe(false);
  });

  it("as mensagens citam o limite, em PT-BR", () => {
    const r = ServicoInput.safeParse({ ...base, duracaoMin: 1 });
    expect(r.error?.issues[0]?.message).toBe("A duração mínima é de 5 minutos.");
    const v = ServicoInput.safeParse({ ...base, valorCentavos: MAX_VALOR_CENTAVOS + 1 });
    expect(v.error?.issues[0]?.message).toBe("O valor vai até R$ 1.000.000,00.");
  });

  it("a config continua com o mesmo teto de intervalo", () => {
    expect(AgendamentoConfigInput.safeParse({ bufferPadraoMin: MAX_BUFFER_MIN }).success).toBe(true);
    expect(AgendamentoConfigInput.safeParse({ bufferPadraoMin: MAX_BUFFER_MIN + 1 }).success).toBe(false);
  });
});
