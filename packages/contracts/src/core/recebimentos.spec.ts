import { describe, expect, it } from "vitest";
import {
  ContaRecebimentoPainel,
  EstadoContaRecebimento,
  ConfirmarVinculoRecebimentoInput,
  IniciarCadastroRecebimentoInput,
  IniciarVinculoRecebimentoInput,
  derivarEstadoContaRecebimento,
  podeCobrar,
  type EntradaEstadoContaRecebimento
} from "./recebimentos.js";

/** Conta "em análise": enviada, sem cobrança, sem pendência. Cada caso muda só o que importa. */
const base: EntradaEstadoContaRecebimento = {
  desconectada: false,
  recusada: false,
  cadastroEnviado: true,
  cobrancasHabilitadas: false,
  pendenciasAbertas: 0
};
const estado = (mudanca: Partial<EntradaEstadoContaRecebimento>) =>
  derivarEstadoContaRecebimento({ ...base, ...mudanca });

describe("derivarEstadoContaRecebimento (core/0020) — um caso por estado", () => {
  it("sem linha ⇒ nao_conectada", () => {
    expect(derivarEstadoContaRecebimento(null)).toBe("nao_conectada");
  });
  it("formulário não enviado ⇒ cadastro_pendente", () => {
    expect(estado({ cadastroEnviado: false })).toBe("cadastro_pendente");
  });
  it("enviado, sem cobrança e sem pendência ⇒ em_analise", () => {
    expect(estado({})).toBe("em_analise");
  });
  it("cobranças habilitadas ⇒ ativa", () => {
    expect(estado({ cobrancasHabilitadas: true })).toBe("ativa");
  });
  it("enviado com pendência e sem cobrança ⇒ com_pendencias", () => {
    expect(estado({ pendenciasAbertas: 2 })).toBe("com_pendencias");
  });
  it("recusada ⇒ recusada", () => {
    expect(estado({ recusada: true })).toBe("recusada");
  });
  it("desconectada ⇒ desconectada", () => {
    expect(estado({ desconectada: true })).toBe("desconectada");
  });
});

describe("derivarEstadoContaRecebimento — a ORDEM dos ramos é a regra", () => {
  it("desconectada vence cobranças habilitadas (sem acesso, nada mais é confiável)", () => {
    expect(estado({ desconectada: true, cobrancasHabilitadas: true })).toBe("desconectada");
  });
  it("cobranças habilitadas vencem pendência (pendência com prazo futuro é AVISO)", () => {
    expect(estado({ cobrancasHabilitadas: true, pendenciasAbertas: 3 })).toBe("ativa");
  });
  it("cobranças habilitadas vencem recusada", () => {
    expect(estado({ cobrancasHabilitadas: true, recusada: true })).toBe("ativa");
  });
  it("recusada vence cadastro pendente e pendência", () => {
    expect(estado({ recusada: true, cadastroEnviado: false, pendenciasAbertas: 1 })).toBe("recusada");
  });
  it("cadastro pendente vence pendência (o formulário nem foi enviado)", () => {
    expect(estado({ cadastroEnviado: false, pendenciasAbertas: 5 })).toBe("cadastro_pendente");
  });
});

describe("podeCobrar — verdadeiro SÓ em `ativa`", () => {
  it.each(EstadoContaRecebimento.options)("%s", (e) => {
    expect(podeCobrar(e)).toBe(e === "ativa");
  });
});

describe("IniciarCadastroRecebimentoInput — corpo vazio e estrito (invariante 1)", () => {
  it("aceita {}", () => {
    expect(IniciarCadastroRecebimentoInput.safeParse({}).success).toBe(true);
  });
  it.each([[{ tenantId: "t-outro" }], [{ account: "acct_x" }]])("recusa %j", (corpo) => {
    expect(IniciarCadastroRecebimentoInput.safeParse(corpo).success).toBe(false);
  });
});

describe("ContaRecebimentoPainel — sem chave extra (exposição mínima)", () => {
  const detalhes = {
    repassesHabilitados: true,
    pixAtivo: false,
    pendenciasAbertas: 0,
    prazoPendencias: null,
    sincronizadoEm: "2026-09-25T12:00:00.000Z"
  };

  it("aceita com e sem detalhes", () => {
    expect(ContaRecebimentoPainel.safeParse({ estado: "ativa", podeCobrar: true, detalhes, origem: "criada", podeVincular: false }).success).toBe(true);
    expect(
      ContaRecebimentoPainel.safeParse({ estado: "ativa", podeCobrar: true, detalhes: null, origem: null, podeVincular: false }).success
    ).toBe(true);
  });
  it("recusa um acct_ vazado na raiz", () => {
    expect(
      ContaRecebimentoPainel.safeParse({
        estado: "ativa",
        podeCobrar: true,
        detalhes: null,
        origem: null,
        podeVincular: false,
        stripeContaId: "acct_x"
      }).success
    ).toBe(false);
  });
  it("recusa chave extra dentro de detalhes", () => {
    expect(
      ContaRecebimentoPainel.safeParse({
        estado: "ativa",
        podeCobrar: true,
        detalhes: { ...detalhes, codigosPendencia: ["individual.id_number"] },
        origem: "criada",
        podeVincular: false
      }).success
    ).toBe(false);
  });
});

describe("vínculo da conta Stripe existente (core/0041)", () => {
  const ok = { code: "ac_ABC123def456", state: "Zm9vYmFyLWJhel9xdXV4LTEyMzQ1Njc4OTAxMjM0NTY3OA" };

  it("a origem é obrigatória e só aceita criada, vinculada ou null", () => {
    const base = { estado: "nao_conectada", podeCobrar: false, detalhes: null, podeVincular: true };
    expect(ContaRecebimentoPainel.safeParse({ ...base, origem: null }).success).toBe(true);
    expect(ContaRecebimentoPainel.safeParse({ ...base, origem: "vinculada" }).success).toBe(true);
    expect(ContaRecebimentoPainel.safeParse({ ...base, origem: "importada" }).success).toBe(false);
    expect(ContaRecebimentoPainel.safeParse({ estado: "nao_conectada", podeCobrar: false, detalhes: null }).success).toBe(
      false
    );
  });

  it("iniciar: corpo vazio e estrito", () => {
    expect(IniciarVinculoRecebimentoInput.safeParse({}).success).toBe(true);
    expect(IniciarVinculoRecebimentoInput.safeParse({ tenantId: "t2" }).success).toBe(false);
  });

  it("confirmar: só code e state, no alfabeto e no tamanho", () => {
    expect(ConfirmarVinculoRecebimentoInput.safeParse(ok).success).toBe(true);
    expect(ConfirmarVinculoRecebimentoInput.safeParse({ ...ok, code: "" }).success).toBe(false);
    expect(ConfirmarVinculoRecebimentoInput.safeParse({ ...ok, code: "a".repeat(257) }).success).toBe(false);
    expect(ConfirmarVinculoRecebimentoInput.safeParse({ ...ok, state: "a".repeat(129) }).success).toBe(false);
    expect(ConfirmarVinculoRecebimentoInput.safeParse({ ...ok, code: "ac_x&y=z" }).success).toBe(false);
    expect(ConfirmarVinculoRecebimentoInput.safeParse({ ...ok, state: "a b" }).success).toBe(false);
  });

  it.each(["account", "stripeContaId", "tenantId"])("confirmar: `%s` a mais é recusado", (campo) => {
    expect(ConfirmarVinculoRecebimentoInput.safeParse({ ...ok, [campo]: "acct_x" }).success).toBe(false);
  });
});
