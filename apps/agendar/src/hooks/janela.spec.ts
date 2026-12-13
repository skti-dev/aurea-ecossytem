import { describe, expect, it } from "vitest";
import { janela } from "./useAgendamento";

/**
 * agendamento/0051 (#101) — a janela pedida ao `/slots` público tem que começar no hoje do TENANT ou antes (o servidor
 * só recorta `de` para cima) e cobrir pelo menos 21 dias a partir dele, qualquer que seja o fuso do tenant.
 */

/** Hoje civil "YYYY-MM-DD" de um instante num fuso. */
const hojeNoFuso = (agora: Date, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);

const somarDias = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);

describe("[0051] janela de horários do link público", () => {
  it.each([
    // 21h30 em Brasília: em UTC já é o dia seguinte — o caso do #101.
    ["2026-11-14T00:30:00Z", "America/Sao_Paulo", "2026-11-13"],
    // 00:01 em UTC+14: em UTC ainda é a véspera (hoje do tenant = UTC+1).
    ["2026-11-12T10:01:00Z", "Pacific/Kiritimati", "2026-11-13"],
    // 23:59 em UTC−12: em UTC já é o dia seguinte (hoje do tenant = UTC−1).
    ["2026-11-14T11:59:00Z", "Etc/GMT+12", "2026-11-13"],
    // Meio do dia em Brasília e em Lisboa.
    ["2026-11-13T15:00:00Z", "America/Sao_Paulo", "2026-11-13"],
    ["2026-07-15T23:30:00Z", "Europe/Lisbon", "2026-07-16"]
  ])("%s em %s: começa no hoje do tenant ou antes e cobre 21 dias", (iso, tz, hojeEsperado) => {
    const agora = new Date(iso);
    const hoje = hojeNoFuso(agora, tz);
    expect(hoje).toBe(hojeEsperado);

    const { de, ate } = janela(agora);
    expect(de <= hoje).toBe(true);
    expect(ate >= somarDias(hoje, 21)).toBe(true);
  });

  it("pede 23 dias — bem abaixo do teto de 62 do servidor", () => {
    const { de, ate } = janela(new Date("2026-11-13T15:00:00Z"));
    expect({ de, ate }).toEqual({ de: "2026-11-12", ate: "2026-12-05" });
    expect(diasEntre(de, ate)).toBe(23);
  });

  it("vira o mês e o ano sem perder dia", () => {
    expect(janela(new Date("2026-12-31T23:00:00Z"))).toEqual({ de: "2026-12-30", ate: "2027-01-22" });
    expect(janela(new Date("2027-01-01T00:30:00Z"))).toEqual({ de: "2026-12-31", ate: "2027-01-23" });
  });
});
