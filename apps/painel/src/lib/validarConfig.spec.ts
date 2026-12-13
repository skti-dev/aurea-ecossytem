import { describe, expect, it } from "vitest";
import { AgendamentoConfigInput, MENSAGEM_ANTECEDENCIA_ENGOLIDA } from "@aurea/contracts";
import { MENSAGEM_FUSO_DESCONHECIDO, erroDaConfig, mensagemErroConfig } from "./validarConfig";

/** Config válida (os padrões do contrato) — cada teste estraga UM campo por vez. */
const base = AgendamentoConfigInput.parse({});
const com = (parcial: Partial<AgendamentoConfigInput>) => erroDaConfig({ ...base, ...parcial });

describe("erroDaConfig — janela de agendamento (0019)", () => {
  it("os padrões passam", () => {
    expect(erroDaConfig(base)).toBeNull();
  });

  it.each([
    ["antecedenciaMaxDias", 1, 365, "A antecedência máxima vai de 1 a 365 dias."],
    ["antecedenciaMinHoras", 0, 720, "A antecedência mínima vai de 0 a 720 horas."],
    ["bufferPadraoMin", 0, 1440, "O intervalo entre atendimentos vai de 0 a 1440 minutos."]
  ] as const)("%s: aceita %i e %i; recusa fora, vazio e decimal", (campo, min, max, texto) => {
    expect(com({ [campo]: min })).toBeNull();
    expect(com({ [campo]: max })).toBeNull();
    expect(com({ [campo]: max + 1 })).toBe(texto);
    expect(com({ [campo]: min - 1 })).toBe(texto);
    // Campo vazio: o `valueAsNumber` entrega `NaN`, que escapa do `min`/`max` nativo.
    expect(com({ [campo]: Number.NaN })).toBe(texto);
    expect(com({ [campo]: min + 0.5 })).toBe(texto);
  });

  it("recusa o valor que antes estourava o Int de 32 bits", () => {
    expect(com({ antecedenciaMaxDias: 3_000_000_000 })).toBe(
      "A antecedência máxima vai de 1 a 365 dias."
    );
  });

  // O contrato é a barreira real: o que a função aceita, o servidor aceita também.
  it.each([
    { antecedenciaMaxDias: 365 },
    { antecedenciaMinHoras: 720 },
    { bufferPadraoMin: 1440 }
  ])("o que passa aqui passa no contrato (%o)", (parcial) => {
    expect(com(parcial)).toBeNull();
    expect(AgendamentoConfigInput.safeParse({ ...base, ...parcial }).success).toBe(true);
  });
});

describe("erroDaConfig — a mínima não engole a máxima (core/0042, #80)", () => {
  it("recusa a janela vazia com o texto do contrato", () => {
    expect(com({ antecedenciaMinHoras: 48, antecedenciaMaxDias: 2 })).toBe(MENSAGEM_ANTECEDENCIA_ENGOLIDA);
    expect(com({ antecedenciaMinHoras: 720, antecedenciaMaxDias: 30 })).toBe(MENSAGEM_ANTECEDENCIA_ENGOLIDA);
  });

  it("aceita o limite (47 h com 2 dias), como o contrato", () => {
    const parcial = { antecedenciaMinHoras: 47, antecedenciaMaxDias: 2 };
    expect(com(parcial)).toBeNull();
    expect(AgendamentoConfigInput.safeParse({ ...base, ...parcial }).success).toBe(true);
  });

  it("campo vazio continua dando a mensagem da faixa, não a nova", () => {
    expect(com({ antecedenciaMaxDias: Number.NaN })).toBe("A antecedência máxima vai de 1 a 365 dias.");
  });
});

describe("erroDaConfig — lembretes (0014, movidos do `onSubmit` sem mudar texto nem ordem)", () => {
  it("mais de 3", () => {
    expect(com({ lembretesMinutosAntes: [10, 20, 30, 40] })).toBe("No máximo 3 lembretes.");
  });

  it.each([[9], [43201], [Number.NaN], [15.5]])("fora de 10..43200 min (%s)", (m) => {
    expect(com({ lembretesMinutosAntes: [m] })).toBe(
      "Cada lembrete deve ter de 10 minutos a 720 horas."
    );
  });

  it("repetidos", () => {
    expect(com({ lembretesMinutosAntes: [60, 60] })).toBe(
      "Há lembretes repetidos — use tempos diferentes."
    );
  });

  it("lista vazia (desligado) e ausente passam", () => {
    expect(com({ lembretesMinutosAntes: [] })).toBeNull();
    // `obterConfig` é cast, não parse: o campo pode chegar ausente.
    expect(
      com({ lembretesMinutosAntes: undefined as unknown as number[] })
    ).toBeNull();
  });

  it("a ordem é a de antes: lembrete ruim é apontado antes da janela ruim", () => {
    expect(com({ lembretesMinutosAntes: [9], antecedenciaMaxDias: 999 })).toBe(
      "Cada lembrete deve ter de 10 minutos a 720 horas."
    );
  });
});

describe("mensagemErroConfig — fuso recusado pelo servidor (0028)", () => {
  const erroHttp = (data: unknown) => ({ response: { status: 400, data } });

  it("issue em `timezone` vira o texto que diz o que fazer", () => {
    const e = erroHttp({
      message: "Dados inválidos.",
      code: "VALIDATION_ERROR",
      issues: [{ path: ["timezone"], message: "Fuso horário desconhecido." }]
    });
    expect(mensagemErroConfig(e)).toBe(MENSAGEM_FUSO_DESCONHECIDO);
  });

  it("outra recusa de schema segue a mensagem do servidor", () => {
    const e = erroHttp({
      message: "Dados inválidos.",
      code: "VALIDATION_ERROR",
      issues: [{ path: ["antecedenciaMaxDias"] }]
    });
    expect(mensagemErroConfig(e)).toBe("Dados inválidos.");
  });

  it("erro que não é de schema, ou sem resposta, segue o caminho de sempre", () => {
    expect(
      mensagemErroConfig(erroHttp({ message: "Assinatura necessária.", code: "ENTITLEMENT_REQUIRED" }))
    ).toBe("Assinatura necessária.");
    expect(mensagemErroConfig(new Error("Network Error"))).toBe("Network Error");
  });
});
