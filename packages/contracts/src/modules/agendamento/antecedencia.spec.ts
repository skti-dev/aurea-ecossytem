import { describe, expect, it } from "vitest";
import {
  AgendamentoConfig,
  AgendamentoConfigInput,
  MAX_ANTECEDENCIA_MIN_HORAS,
  MENSAGEM_ANTECEDENCIA_ENGOLIDA,
  antecedenciaDeixaJanela
} from "./index.js";

/**
 * core/0042 (#80) — a antecedência mínima não pode engolir a máxima. Com `min ≥ max × 24` o motor não acha horário
 * nenhum (`gerarSlots.ts`: `minInstante = agora + min h`, `maxInstante = agora + max × 24 h`) e o link público mostra a
 * agenda vazia sem aviso.
 */
describe("[0042] antecedência mínima × máxima", () => {
  it("a conta é a do motor: deixa janela só com min < max × 24", () => {
    expect(antecedenciaDeixaJanela(47, 2)).toBe(true);
    expect(antecedenciaDeixaJanela(48, 2)).toBe(false);
    expect(antecedenciaDeixaJanela(0, 1)).toBe(true);
  });

  it("recusa a janela engolida, com a issue no campo da mínima", () => {
    const r = AgendamentoConfigInput.safeParse({ antecedenciaMinHoras: 48, antecedenciaMaxDias: 2 });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues).toHaveLength(1);
    expect(r.error.issues[0]).toMatchObject({
      path: ["antecedenciaMinHoras"],
      message: MENSAGEM_ANTECEDENCIA_ENGOLIDA
    });
  });

  it("aceita o limite (47 h com 2 dias) e os padrões", () => {
    expect(AgendamentoConfigInput.safeParse({ antecedenciaMinHoras: 47, antecedenciaMaxDias: 2 }).success).toBe(true);
    expect(AgendamentoConfigInput.parse({})).toMatchObject({ antecedenciaMinHoras: 0, antecedenciaMaxDias: 60 });
  });

  it("fora da faixa, só a issue da faixa (o refine não duplica a mensagem)", () => {
    const r = AgendamentoConfigInput.safeParse({
      antecedenciaMinHoras: MAX_ANTECEDENCIA_MIN_HORAS + 80,
      antecedenciaMaxDias: 2
    });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues).toHaveLength(1);
    expect(r.error.issues[0]?.message).not.toBe(MENSAGEM_ANTECEDENCIA_ENGOLIDA);
  });

  it("a LEITURA continua tolerante: uma config gravada engolida carrega", () => {
    expect(AgendamentoConfig.safeParse({ antecedenciaMinHoras: 48, antecedenciaMaxDias: 2 }).success).toBe(true);
  });

  it("a entrada continua descartando campo desconhecido (strip)", () => {
    const v = AgendamentoConfigInput.parse({ pagamentoOnline: "obrigatorio" }) as Record<string, unknown>;
    expect("pagamentoOnline" in v).toBe(false);
  });
});
