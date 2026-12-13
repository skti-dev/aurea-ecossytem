import { describe, expect, it } from "vitest";
import { erroReservaJaComecou, primeiroInicio, reservaJaComecou } from "./inicioDaReserva";

/** "Começou" (agendamento/0039): `agora >= menor inicio` — o mesmo corte da 0038. */
const t = (iso: string) => new Date(iso);

describe("[0039] reserva já começou", () => {
  it("sem itens: nunca começou", () => {
    expect(primeiroInicio([])).toBeNull();
    expect(reservaJaComecou([], t("2030-01-01T12:00:00Z"))).toBe(false);
  });

  it("1 ms antes do início: não começou", () => {
    expect(reservaJaComecou([{ inicio: t("2030-01-01T12:00:00.000Z") }], t("2030-01-01T11:59:59.999Z"))).toBe(false);
  });

  it("no instante exato do início: começou", () => {
    expect(reservaJaComecou([{ inicio: t("2030-01-01T12:00:00Z") }], t("2030-01-01T12:00:00Z"))).toBe(true);
  });

  it("carrinho: conta o MENOR início, não o primeiro do array", () => {
    const itens = [{ inicio: t("2030-01-08T12:00:00Z") }, { inicio: t("2030-01-01T12:00:00Z") }];
    expect(primeiroInicio(itens)).toEqual(t("2030-01-01T12:00:00Z"));
    // O primeiro atendimento começou, o segundo é na semana seguinte: a reserva inteira já começou.
    expect(reservaJaComecou(itens, t("2030-01-01T12:30:00Z"))).toBe(true);
  });

  it("a recusa é 409 RESERVA_JA_COMECOU", () => {
    const erro = erroReservaJaComecou();
    expect(erro.statusCode).toBe(409);
    expect(erro.code).toBe("RESERVA_JA_COMECOU");
  });
});
