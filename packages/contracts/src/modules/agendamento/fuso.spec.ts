import { describe, expect, it } from "vitest";
import { AgendamentoConfigInput, MAX_FUSO, agoraNoFuso, canonicalizarFuso, fusoValido } from "./index.js";

/** core/0048 — o "agora" no fuso do estabelecimento (linha do agora e "hoje" da faixa de dias). */
describe("[core/0048] agoraNoFuso", () => {
  // 2026-11-16T17:20:00Z = 14:20 em São Paulo (UTC-3) = 02:20 do dia 17 em Tóquio (UTC+9).
  const instante = new Date("2026-11-16T17:20:00Z");

  it("dá o dia e os minutos no fuso pedido", () => {
    expect(agoraNoFuso("America/Sao_Paulo", instante)).toEqual({ dia: "2026-11-16", minutos: 14 * 60 + 20 });
  });

  it("vira o dia conforme o fuso", () => {
    expect(agoraNoFuso("Asia/Tokyo", instante)).toEqual({ dia: "2026-11-17", minutos: 2 * 60 + 20 });
  });

  it("logo depois da meia-noite e no último minuto do dia", () => {
    expect(agoraNoFuso("America/Sao_Paulo", new Date("2026-11-17T03:05:00Z"))).toEqual({
      dia: "2026-11-17",
      minutos: 5
    });
    expect(agoraNoFuso("America/Sao_Paulo", new Date("2026-11-17T02:59:00Z"))).toEqual({
      dia: "2026-11-16",
      minutos: 1439
    });
  });

  it.each([["Lua/Base"], [""], [undefined], [123], [null]])("fuso inválido %j ⇒ null", (tz) => {
    expect(agoraNoFuso(tz, instante)).toBeNull();
  });

  it("os minutos ficam sempre em [0, 1439]", () => {
    for (let h = 0; h < 48; h += 1) {
      const r = agoraNoFuso("Asia/Kolkata", new Date(Date.UTC(2026, 10, 16, h, 7)));
      expect(r).not.toBeNull();
      expect(r!.minutos).toBeGreaterThanOrEqual(0);
      expect(r!.minutos).toBeLessThanOrEqual(1439);
    }
  });
});

/**
 * 0028 — o fuso da config é validado ao SALVAR, pela mesma regra que o motor aplica ao servir o
 * link público. Antes, qualquer texto passava e o link parava com `422 FUSO_INVALIDO`.
 */
describe("[0028] fuso da configuração", () => {
  it.each(["America/Sao_Paulo", "Europe/Lisbon", "Asia/Kolkata", "Asia/Calcutta", "America/Buenos_Aires"])(
    "reconhece %s (inclusive os ids antigos que o Chrome lista)",
    (tz) => expect(fusoValido(tz)).toBe(true)
  );

  it.each(["Marte/Olympus_Mons", "", "America/Sao Paulo", "Sao_Paulo"])(
    "recusa %j",
    (tz) => expect(fusoValido(tz)).toBe(false)
  );

  it("toda zona que o runtime lista é reconhecida (a lista do painel nunca oferece fuso recusado)", () => {
    expect(Intl.supportedValuesOf("timeZone").every(fusoValido)).toBe(true);
  });

  it("o contrato recusa fuso desconhecido e fuso longo demais, e aceita o de fora do Brasil", () => {
    expect(AgendamentoConfigInput.safeParse({ timezone: "Marte/Olympus_Mons" }).success).toBe(false);
    expect(AgendamentoConfigInput.safeParse({ timezone: "A".repeat(MAX_FUSO + 1) }).success).toBe(false);
    expect(AgendamentoConfigInput.safeParse({ timezone: "Europe/Lisbon" }).success).toBe(true);
  });

  it("a recusa aponta o campo — é o que o painel usa para explicar", () => {
    const r = AgendamentoConfigInput.safeParse({ timezone: "Marte/Olympus_Mons" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path).toEqual(["timezone"]);
  });

  it("o default continua válido e continua sendo o de Brasília", () => {
    expect(AgendamentoConfigInput.parse({}).timezone).toBe("America/Sao_Paulo");
  });

  describe("[0051] grafia canônica (#131)", () => {
    it.each([
      ["america/sao_paulo", "America/Sao_Paulo"],
      ["AMERICA/SAO_PAULO", "America/Sao_Paulo"],
      ["Etc/UTC", "UTC"],
      ["etc/utc", "UTC"],
      ["GMT", "UTC"],
      ["Zulu", "UTC"],
      ["UTC", "UTC"],
      ["asia/kolkata", "Asia/Calcutta"],
      ["us/eastern", "America/New_York"]
    ])("%s → %s", (entrada, saida) => {
      expect(canonicalizarFuso(entrada)).toBe(saida);
      expect(AgendamentoConfigInput.parse({ timezone: entrada }).timezone).toBe(saida);
    });

    it.each(["Asia/Kolkata", "Asia/Calcutta", "Europe/Lisbon", "Etc/GMT+3", "America/Argentina/Salta", "US/Eastern"])(
      "alias ou id bem grafado fica como veio: %s",
      (tz) => {
        expect(canonicalizarFuso(tz)).toBe(tz);
        expect(AgendamentoConfigInput.parse({ timezone: tz }).timezone).toBe(tz);
      }
    );

    it("toda zona que o runtime lista sai inalterada (o seletor do painel nunca vê o valor trocado)", () => {
      const mudadas = Intl.supportedValuesOf("timeZone").filter((tz) => canonicalizarFuso(tz) !== tz);
      expect(mudadas).toEqual([]);
    });

    it("o fuso inválido continua recusado no campo, sem passar pela canonicalização", () => {
      const r = AgendamentoConfigInput.safeParse({ timezone: "marte/olympus_mons" });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues[0]?.path).toEqual(["timezone"]);
    });
  });

  it("o teto cabe com folga no id mais longo do runtime", () => {
    const maior = Math.max(...Intl.supportedValuesOf("timeZone").map((z) => z.length));
    expect(maior).toBeLessThan(MAX_FUSO);
  });
});
