import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito (como `clientes.spec.ts`): um nome que colidisse sumiria daqui.
import {
  CONFIRMACAO_ELIMINAR_CLIENTE,
  EliminacaoBloqueada,
  EliminarClienteInput,
  MotivoBloqueioEliminacao,
  ReservaPainel
} from "../../index.js";

const chave = { tipo: "email", email: "Ana@Exemplo.com " } as const;

describe("EliminarClienteInput (agendamento/0046)", () => {
  it("aceita a chave e a confirmação literal, com o e-mail normalizado", () => {
    expect(EliminarClienteInput.parse({ chave, confirmacao: "ELIMINAR" })).toEqual({
      chave: { tipo: "email", email: "ana@exemplo.com" },
      confirmacao: CONFIRMACAO_ELIMINAR_CLIENTE,
      contatos: []
    });
    expect(
      EliminarClienteInput.parse({ chave: { tipo: "telefone", telefone: "+5511999990000" }, confirmacao: "ELIMINAR" })
        .chave
    ).toEqual({ tipo: "telefone", telefone: "+5511999990000" });
  });

  it.each([["eliminar"], ["ELIMINAR "], [""], [true], [undefined]])("confirmação %j ⇒ recusa", (confirmacao) => {
    expect(EliminarClienteInput.safeParse({ chave, confirmacao }).success).toBe(false);
  });

  it("0048: aceita os contatos juntados mostrados no modal, com teto de 4", () => {
    const c = (i: number) => ({ tipo: "email", email: `c${i}@x.com` }) as const;
    expect(EliminarClienteInput.parse({ chave, confirmacao: "ELIMINAR", contatos: [c(1)] }).contatos).toEqual([c(1)]);
    expect(
      EliminarClienteInput.safeParse({ chave, confirmacao: "ELIMINAR", contatos: [c(1), c(2), c(3), c(4), c(5)] }).success
    ).toBe(false);
  });

  it("é estrito: campo a mais (tenantId) ⇒ recusa", () => {
    expect(EliminarClienteInput.safeParse({ chave, confirmacao: "ELIMINAR", tenantId: "t2" }).success).toBe(false);
    expect(
      EliminarClienteInput.safeParse({ chave: { ...chave, tenantId: "t2" }, confirmacao: "ELIMINAR" }).success
    ).toBe(false);
  });

  it("chave inválida ⇒ recusa", () => {
    expect(EliminarClienteInput.safeParse({ chave: { tipo: "email", email: "" }, confirmacao: "ELIMINAR" }).success).toBe(
      false
    );
    expect(EliminarClienteInput.safeParse({ chave: { tipo: "cpf", cpf: "1" }, confirmacao: "ELIMINAR" }).success).toBe(
      false
    );
    expect(EliminarClienteInput.safeParse({ confirmacao: "ELIMINAR" }).success).toBe(false);
  });
});

describe("EliminacaoBloqueada (agendamento/0046)", () => {
  const corpo = {
    status: "error",
    message: "Este cliente tem pendências.",
    code: "ELIMINACAO_COM_PENDENCIAS",
    motivos: ["reserva_futura", "contestacao_aberta"]
  };

  it("aceita o envelope com motivos da lista", () => {
    expect(EliminacaoBloqueada.parse(corpo).motivos).toEqual(["reserva_futura", "contestacao_aberta"]);
  });

  it("motivo fora da lista, lista vazia ou outro código ⇒ recusa", () => {
    expect(EliminacaoBloqueada.safeParse({ ...corpo, motivos: ["outro"] }).success).toBe(false);
    expect(EliminacaoBloqueada.safeParse({ ...corpo, motivos: [] }).success).toBe(false);
    expect(EliminacaoBloqueada.safeParse({ ...corpo, code: "CONFLICT" }).success).toBe(false);
  });

  it("a lista de motivos é fechada", () => {
    expect(MotivoBloqueioEliminacao.options).toEqual([
      "reserva_futura",
      "pagamento_em_andamento",
      "devolucao_pendente",
      "contestacao_aberta"
    ]);
  });
});

describe("ReservaPainel.clienteRemovido (agendamento/0046)", () => {
  it("é opcional (tolera uma api anterior) e, quando vem, é booleano", () => {
    expect(ReservaPainel.shape.clienteRemovido.safeParse(undefined).success).toBe(true);
    expect(ReservaPainel.shape.clienteRemovido.safeParse(true).success).toBe(true);
    expect(ReservaPainel.shape.clienteRemovido.safeParse("sim").success).toBe(false);
  });
});
