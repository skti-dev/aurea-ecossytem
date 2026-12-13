import { describe, it, expect } from "vitest";
import { TipoInput, type Tipo } from "@aurea/contracts";
import {
  TIPO_VAZIO,
  descreverAcrescimo,
  diffTipo,
  erroDoTipo,
  formDoTipo,
  paraTipoInput,
  type TipoForm
} from "./validarTipo";
import { moedaBRL } from "./horario";

// O `Intl` põe espaço NÃO separável depois do "R$": o esperado sai do mesmo formatador.
const R = (centavos: number) => moedaBRL(centavos);

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const valido: TipoForm = {
  nome: " Cor ",
  multipla: false,
  opcoes: [
    { nome: "Loiro", acrescimoReais: 40, acrescimoMin: 30, observacao: "desligada" },
    { nome: "Castanho", acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" }
  ]
};

const gravado: Tipo = {
  id: U(1),
  nome: "Cor",
  multipla: false,
  opcoes: [
    { id: U(10), nome: "Loiro", acrescimoCentavos: 4000, acrescimoMin: 30, observacao: "desligada" },
    { id: U(11), nome: "Castanho", acrescimoCentavos: 0, acrescimoMin: 0, observacao: "obrigatoria" }
  ]
};

describe("erroDoTipo (0025) — texto leigo", () => {
  it("um tipo válido passa, e o que ele gera o contrato aceita", () => {
    expect(erroDoTipo(valido)).toBeNull();
    expect(TipoInput.safeParse(paraTipoInput(valido)).success).toBe(true);
  });

  it.each<[string, TipoForm, RegExp]>([
    ["nome vazio", { ...valido, nome: "  " }, /Dê um nome ao tipo/],
    ["sem opções", { ...valido, opcoes: [] }, /ao menos uma opção/],
    ["opção sem nome", { ...valido, opcoes: [{ nome: " ", acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" }] }, /1ª opção/],
    [
      "opção repetida",
      {
        ...valido,
        opcoes: [
          { nome: "Loiro", acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" },
          { nome: "loiro ", acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" }
        ]
      },
      /duas opções chamadas/
    ],
    ["acréscimo negativo", { ...valido, opcoes: [{ nome: "A", acrescimoReais: -1, acrescimoMin: 0, observacao: "desligada" }] }, /acréscimo de valor/],
    ["centavo fracionado", { ...valido, opcoes: [{ nome: "A", acrescimoReais: 1.005, acrescimoMin: 0, observacao: "desligada" }] }, /duas casas/],
    ["tempo acima do teto", { ...valido, opcoes: [{ nome: "A", acrescimoReais: 0, acrescimoMin: 481, observacao: "desligada" }] }, /0 a 480 minutos/],
    ["tempo vazio (NaN)", { ...valido, opcoes: [{ nome: "A", acrescimoReais: 0, acrescimoMin: Number.NaN, observacao: "desligada" }] }, /acréscimo de tempo/],
    [
      "21 opções",
      { ...valido, opcoes: Array.from({ length: 21 }, (_, i) => ({ nome: `O${i}`, acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" })) },
      /no máximo 20 opções/
    ]
  ])("%s", (_r, form, esperado) => {
    expect(erroDoTipo(form)).toMatch(esperado);
  });

  it("o formulário vazio pede o nome", () => {
    expect(erroDoTipo(TIPO_VAZIO)).toMatch(/Dê um nome/);
  });
});

describe("paraTipoInput / formDoTipo (0025)", () => {
  it("apara nomes, converte reais em centavos e só manda id da opção gravada", () => {
    expect(paraTipoInput({ ...valido, opcoes: [{ id: U(10), nome: " Loiro ", acrescimoReais: 0.29, acrescimoMin: 5, observacao: "desligada" }, { nome: "Nova", acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" }] })).toEqual({
      nome: "Cor",
      multipla: false,
      opcoes: [
        { id: U(10), nome: "Loiro", acrescimoCentavos: 29, acrescimoMin: 5, observacao: "desligada" },
        { nome: "Nova", acrescimoCentavos: 0, acrescimoMin: 0, observacao: "desligada" }
      ]
    });
  });

  it("ida e volta sem mudança não gera diff", () => {
    expect(diffTipo(gravado, formDoTipo(gravado))).toEqual([]);
  });
});

describe("diffTipo (0025) — o que o modal mostra", () => {
  it("nome, forma, opção renomeada, acréscimo alterado, adicionada e removida", () => {
    const f: TipoForm = {
      nome: "Coloração",
      multipla: true,
      opcoes: [
        { id: U(10), nome: "Loiro claro", acrescimoReais: 50, acrescimoMin: 30, observacao: "desligada" },
        { nome: "Ruivo", acrescimoReais: 0, acrescimoMin: 15, observacao: "desligada" }
      ]
    };
    expect(diffTipo(gravado, f)).toEqual([
      { rotulo: "Nome", de: "Cor", para: "Coloração" },
      { rotulo: "Escolha", de: "Uma opção", para: "Várias opções" },
      { rotulo: "Opção", de: "Loiro", para: "Loiro claro" },
      { rotulo: "Acréscimo de Loiro claro", de: `+ ${R(4000)} · + 30 min`, para: `+ ${R(5000)} · + 30 min` },
      { rotulo: "Opção Ruivo", de: "—", para: "adicionada (+ 15 min)" },
      { rotulo: "Opção Castanho", de: "existe", para: "removida" }
    ]);
  });

  it("só a ordem mudou: aparece como mudança de ordem", () => {
    const f = formDoTipo(gravado);
    f.opcoes.reverse();
    expect(diffTipo(gravado, f)).toEqual([
      { rotulo: "Ordem das opções", de: "Loiro, Castanho", para: "Castanho, Loiro" }
    ]);
  });
});

describe("descreverAcrescimo (0025)", () => {
  it("mostra só o que soma", () => {
    expect(descreverAcrescimo({ acrescimoCentavos: 0, acrescimoMin: 0 })).toBe("");
    expect(descreverAcrescimo({ acrescimoCentavos: 4000, acrescimoMin: 0 })).toBe(`+ ${R(4000)}`);
    expect(descreverAcrescimo({ acrescimoCentavos: 0, acrescimoMin: 30 })).toBe("+ 30 min");
  });
});

describe("modo de observação (0025, C12)", () => {
  it("renomear preserva o modo gravado (A-1): ida e volta leva `obrigatoria` de volta à api", () => {
    const f = formDoTipo(gravado);
    f.nome = "Coloração";
    expect(paraTipoInput(f).opcoes[1]).toMatchObject({ id: U(11), observacao: "obrigatoria" });
    expect(diffTipo(gravado, f)).toEqual([{ rotulo: "Nome", de: "Cor", para: "Coloração" }]);
  });

  it("o diff mostra a mudança de modo", () => {
    const f = formDoTipo(gravado);
    f.opcoes[0]!.observacao = "opcional";
    expect(diffTipo(gravado, f)).toEqual([
      { rotulo: "Observação de Loiro", de: "Sem observação", para: "Observação opcional" }
    ]);
  });
});
