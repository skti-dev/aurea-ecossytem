import { describe, it, expect } from "vitest";
import type { Promocao } from "@aurea/contracts";
import {
  descreverPromocao,
  diffPromocao,
  formDaPromocao,
  formVazio,
  inputDoForm,
  textoDias,
  textoParaCentavos
} from "./promocoes";
import { erroDaPromocao } from "./validarPromocao";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const nomes = new Map([
  [S1, "Corte"],
  [S2, "Barba"]
]);

const P: Promocao = {
  id: "33333333-3333-4333-8333-333333333333",
  nome: "Tarde",
  desconto: { tipo: "percentual", valor: 20 },
  todosServicos: false,
  servicoIds: [S1, S2],
  dataInicio: "2026-11-01",
  dataFim: "2026-11-30",
  diasSemana: ["terca", "quarta"],
  faixa: { inicio: "14:00", fim: "16:00" },
  ativa: true,
  situacao: "valendo",
  criadaEm: "2026-10-01T12:00:00.000Z"
};

describe("descrição leiga (0044)", () => {
  it("uma linha com desconto, serviços, período, dias e horário", () => {
    expect(descreverPromocao(P, nomes)).toBe(
      "20% de desconto · Corte, Barba · 01/11/2026 a 30/11/2026 · ter, qua · das 14:00 às 16:00"
    );
  });

  it("todos, dia único, todos os dias, sem faixa, valor fixo", () => {
    const p: Promocao = {
      ...P,
      desconto: { tipo: "valor", centavos: 1500 },
      todosServicos: true,
      dataFim: "2026-11-01",
      diasSemana: ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"],
      faixa: null
    };
    expect(descreverPromocao(p, nomes).replace(/\s/g, " ")).toBe(
      "R$ 15,00 de desconto · Todos os serviços · 01/11/2026 · todos os dias · o dia todo"
    );
  });

  it("dias úteis", () => {
    expect(textoDias(["sexta", "segunda", "terca", "quarta", "quinta"])).toBe("dias úteis");
  });
});

describe("formulário (0044)", () => {
  it("ida e volta: a promoção salva vira o mesmo corpo", () => {
    expect(inputDoForm(formDaPromocao(P))).toEqual({
      nome: "Tarde",
      desconto: { tipo: "percentual", valor: 20 },
      servicos: { todos: false, ids: [S1, S2] },
      dataInicio: "2026-11-01",
      dataFim: "2026-11-30",
      diasSemana: ["terca", "quarta"],
      faixa: { inicio: "14:00", fim: "16:00" }
    });
  });

  it("reais digitados viram centavos", () => {
    expect(textoParaCentavos("12,50")).toBe(1250);
    expect(textoParaCentavos("12.5")).toBe(1250);
    expect(textoParaCentavos("1.234,56")).toBe(123456);
    expect(textoParaCentavos("12")).toBe(1200);
    expect(textoParaCentavos("abc")).toBeNaN();
    expect(textoParaCentavos("1,234")).toBeNaN();
  });

  it("diff só com o que mudou; nenhum quando nada mudou", () => {
    const f = formDaPromocao(P);
    expect(diffPromocao(P, f, nomes)).toEqual([]);
    const mudado = { ...f, percentual: "30", comFaixa: false };
    expect(diffPromocao(P, mudado, nomes)).toEqual([
      { rotulo: "Desconto", de: "20% de desconto", para: "30% de desconto" },
      { rotulo: "Horário", de: "das 14:00 às 16:00", para: "o dia todo" }
    ]);
  });
});

describe("erroDaPromocao — a regra do contrato com texto leigo (0044)", () => {
  const base = () => ({ ...formVazio("2026-11-01"), nome: "Tarde", percentual: "20" });

  it("um formulário válido passa", () => {
    expect(erroDaPromocao(inputDoForm(base()))).toBeNull();
  });

  it("desconto vazio, acima de 90% e valor abaixo de R$ 1,00", () => {
    expect(erroDaPromocao(inputDoForm({ ...base(), percentual: "" }))).toBe("Informe o desconto.");
    expect(erroDaPromocao(inputDoForm({ ...base(), percentual: "95" }))).toBe("O desconto vai até 90%.");
    expect(erroDaPromocao(inputDoForm({ ...base(), tipo: "valor", valorReais: "0,50" }))).toBe(
      "O desconto é de ao menos R$ 1,00."
    );
  });

  it("nome vazio, sem serviço, sem dia, faixa invertida, fim antes do início", () => {
    expect(erroDaPromocao(inputDoForm({ ...base(), nome: "" }))).toMatch(/nome/);
    expect(erroDaPromocao(inputDoForm({ ...base(), todos: false, servicoIds: [] }))).toBe("Escolha ao menos um serviço.");
    expect(erroDaPromocao(inputDoForm({ ...base(), diasSemana: [] }))).toBe("Escolha ao menos um dia da semana.");
    expect(erroDaPromocao(inputDoForm({ ...base(), comFaixa: true, horaInicio: "16:00", horaFim: "14:00" }))).toBe(
      "O horário final precisa ser depois do inicial."
    );
    expect(erroDaPromocao(inputDoForm({ ...base(), dataFim: "2026-10-01" }))).toBe(
      "A data final precisa ser igual ou depois da inicial."
    );
    expect(erroDaPromocao(inputDoForm({ ...base(), dataInicio: "" }))).toBe("Informe as datas da promoção.");
  });
});
