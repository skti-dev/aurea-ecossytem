import { describe, expect, it } from "vitest";
import { montarAbasDesktop } from "./abasDesktop";

/** Menu de cima (agendamento/0054): Pagamentos depois de Configurações, antes de Recebimentos e Assinatura. */

const aba = (to: string) => ({ to });
const MODULO = [
  "/agendamento/agenda",
  "/agendamento/servicos",
  "/agendamento/clientes",
  "/agendamento/disponibilidade",
  "/agendamento/promocoes",
  "/agendamento/profissionais",
  "/agendamento/personalizacao",
  "/agendamento/config"
];
const CONTA = ["/recebimentos", "/assinatura"];
const PAGAMENTOS = aba("/agendamento/pagamentos");

const montar = (dono: boolean, moduloLiberado: boolean) =>
  montarAbasDesktop({
    abas: (moduloLiberado ? [...MODULO, ...CONTA] : CONTA).map(aba),
    pagamentos: PAGAMENTOS,
    dono,
    moduloLiberado,
    rotasDeConta: CONTA
  }).map((a) => a.to);

describe("montarAbasDesktop", () => {
  it("dono com o acesso liberado: Pagamentos logo depois de Configurações, antes de Recebimentos", () => {
    expect(montar(true, true)).toEqual([...MODULO, "/agendamento/pagamentos", ...CONTA]);
  });

  it("não-dono: sem Pagamentos (a api responde 403)", () => {
    expect(montar(false, true)).toEqual([...MODULO, ...CONTA]);
  });

  it("acesso bloqueado: só as abas de conta, sem Pagamentos", () => {
    expect(montar(true, false)).toEqual(CONTA);
  });
});
