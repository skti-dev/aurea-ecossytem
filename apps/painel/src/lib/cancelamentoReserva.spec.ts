import { describe, expect, it } from "vitest";
import { AxiosError, type AxiosResponse } from "axios";
import {
  CODIGO_RESERVA_JA_COMECOU,
  cancelavelNoPainel,
  comecouNoPainel,
  recusadaPorJaComecou
} from "./cancelamentoReserva";

describe("[0043] comecouNoPainel — o servidor ou o relógio do aparelho", () => {
  const agora = new Date("2026-11-10T15:00:00Z");
  const itens = (...inicios: string[]) => inicios.map((inicio) => ({ inicio })) as never;

  it("o servidor disse que começou: começou", () => {
    expect(comecouNoPainel({ jaComecou: true, itens: itens("2026-11-10T16:00:00Z") }, agora)).toBe(true);
  });

  it("dado velho do servidor, mas o primeiro início já passou no aparelho (o instante exato conta): começou", () => {
    expect(comecouNoPainel({ jaComecou: false, itens: itens("2026-11-10T15:00:00Z") }, agora)).toBe(true);
    expect(comecouNoPainel({ jaComecou: false, itens: itens("2026-11-10T17:00:00Z", "2026-11-10T11:50:00-03:00") }, agora)).toBe(
      true
    );
  });

  it("nenhum início passou e o servidor diz que não: não começou", () => {
    expect(comecouNoPainel({ jaComecou: false, itens: itens("2026-11-10T15:00:01Z") }, agora)).toBe(false);
  });
});

/** O "Cancelar reserva" do painel (agendamento/0039): some quando o servidor diz que a reserva já começou. */
function erroDaApi(status: number, code: string): AxiosError {
  const resposta = { status, data: { status: "error", message: "x", code } } as AxiosResponse;
  return new AxiosError("x", "ERR_BAD_REQUEST", undefined, undefined, resposta);
}

describe("[0039] cancelar no painel", () => {
  it("confirmada que não começou: cancela", () => {
    expect(cancelavelNoPainel({ status: "confirmada", jaComecou: false })).toBe(true);
  });

  it("já começou: não cancela — nem confirmada, nem provisória", () => {
    expect(cancelavelNoPainel({ status: "confirmada", jaComecou: true })).toBe(false);
    expect(cancelavelNoPainel({ status: "hold", jaComecou: true })).toBe(false);
  });

  it("cancelada: não oferece de novo", () => {
    expect(cancelavelNoPainel({ status: "cancelada", jaComecou: false })).toBe(false);
  });

  it("reconhece a recusa da api pelo code, e só ela", () => {
    expect(recusadaPorJaComecou(erroDaApi(409, CODIGO_RESERVA_JA_COMECOU))).toBe(true);
    expect(recusadaPorJaComecou(erroDaApi(409, "PAGAMENTO_EM_ANDAMENTO"))).toBe(false);
    expect(recusadaPorJaComecou(new Error("rede"))).toBe(false);
  });
});
