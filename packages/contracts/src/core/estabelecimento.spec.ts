import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AlteracaoNomeEstabelecimento,
  AlterarNomeEstabelecimentoInput,
  HistoricoNomeEstabelecimento,
  NomeEstabelecimento
} from "./estabelecimento.js";
import { OnboardingInput } from "./index.js";

/**
 * A regra do nome do estabelecimento (core/0016). O nome é exibido ao público anônimo e vai em
 * e-mails — ver o docstring de `estabelecimento.ts`.
 *
 * ⚠️ Os caracteres de teste são montados com `String.fromCodePoint`, NUNCA escritos literais:
 * um bidi literal neste arquivo seria o mesmo "Trojan Source" que a regra existe para barrar.
 */
const cp = (n: number) => String.fromCodePoint(n);

const valido = (v: string) => NomeEstabelecimento.safeParse(v).success;

describe("NomeEstabelecimento — tamanho, medido DEPOIS do trim", () => {
  it("Z1: tira os espaços das pontas (é o texto gravado)", () => {
    expect(NomeEstabelecimento.parse("  Barbearia do Zé  ")).toBe("Barbearia do Zé");
  });

  it("Z2: 2 e 120 passam; 1 e 121 não", () => {
    expect(valido("Zé")).toBe(true);
    expect(valido("a".repeat(120))).toBe(true);
    expect(valido("Z")).toBe(false);
    expect(valido("a".repeat(121))).toBe(false);
  });

  it("Z2: espaços em volta não contam para o mínimo", () => {
    expect(valido("   Z   ")).toBe(false);
  });
});

describe("NomeEstabelecimento — o que vai para o público não pode disfarçar nada", () => {
  it.each([
    ["quebra de linha (LF)", 0x0a],
    ["retorno de carro (CR)", 0x0d],
    ["tabulação", 0x09],
    ["NUL", 0x00],
    ["DEL", 0x7f],
    ["separador de linha U+2028", 0x2028],
    ["separador de parágrafo U+2029", 0x2029]
  ])("Z3: %s no meio do nome é recusado", (_nome, codigo) => {
    expect(valido(`Barbearia${cp(codigo)}do Zé`)).toBe(false);
  });

  it.each([
    ["RIGHT-TO-LEFT OVERRIDE U+202E", 0x202e],
    ["LEFT-TO-RIGHT EMBEDDING U+202A", 0x202a],
    ["RIGHT-TO-LEFT ISOLATE U+2067", 0x2067],
    ["FIRST STRONG ISOLATE U+2068", 0x2068],
    ["POP DIRECTIONAL ISOLATE U+2069", 0x2069],
    ["LRM U+200E", 0x200e],
    ["RLM U+200F", 0x200f],
    ["ALM U+061C", 0x061c]
  ])("Z4: controle bidirecional %s é recusado", (_nome, codigo) => {
    expect(valido(`Barbearia ${cp(codigo)}do Zé`)).toBe(false);
  });

  it.each([
    ["zero-width space U+200B", 0x200b],
    ["word joiner U+2060", 0x2060],
    ["BOM U+FEFF", 0xfeff]
  ])("Z4: invisível %s é recusado", (_nome, codigo) => {
    expect(valido(`Barbearia${cp(codigo)} do Zé`)).toBe(false);
  });

  it("Z4: um nome feito SÓ de invisíveis não passa pelo mínimo de 2", () => {
    expect(valido(cp(0x200b).repeat(5))).toBe(false);
  });

  it("Z4: sem nenhuma letra ou número não identifica ninguém", () => {
    expect(valido("---")).toBe(false);
    expect(valido("!!")).toBe(false);
  });
});

describe("NomeEstabelecimento — nomes de verdade continuam passando", () => {
  it.each([
    "Barbearia do Zé",
    "Salão Açaí & Cia",
    "D'Ávila Estética",
    'Studio "Bella"',
    "Clínica 24h",
    "Café ☕",
    // Emoji de família: três pessoas unidas por ZWJ (U+200D) — tem que continuar aceito.
    `Espaço Família ${cp(0x1f468)}${cp(0x200d)}${cp(0x1f469)}${cp(0x200d)}${cp(0x1f467)}`,
    // ZWNJ (U+200C) é necessário em escritas como o persa.
    `Salon ${cp(0x0645)}${cp(0x06cc)}${cp(0x200c)}${cp(0x062e)}`
  ])("Z5: %s", (nome) => {
    expect(valido(nome)).toBe(true);
  });
});

describe("AlterarNomeEstabelecimentoInput", () => {
  it("Z6: `.strict()` — um `tenantId` no corpo é RECUSADO, não ignorado (invariante 1)", () => {
    expect(
      AlterarNomeEstabelecimentoInput.safeParse({ nome: "Barbearia do Zé", tenantId: "t2" }).success
    ).toBe(false);
  });

  it("Z6: o corpo válido devolve o nome já com trim", () => {
    expect(AlterarNomeEstabelecimentoInput.parse({ nome: " Zé Cortes " })).toEqual({
      nome: "Zé Cortes"
    });
  });
});

describe("o cadastro usa a MESMA regra", () => {
  const cadastro = (nomeEstabelecimento: string) =>
    OnboardingInput.safeParse({
      nomeEstabelecimento,
      nome: "José da Silva",
      email: "ze@exemplo.com",
      senha: "cortes-e-barbas-2026",
      confirmacaoSenha: "cortes-e-barbas-2026"
    });

  it("um bidi no nome do estabelecimento é recusado também no cadastro", () => {
    const r = cadastro(`Barbearia ${cp(0x202e)}do Zé`);
    expect(r.success).toBe(false);
  });

  it("e o nome chega com trim", () => {
    const r = cadastro("  Barbearia do Zé  ");
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.nomeEstabelecimento).toBe("Barbearia do Zé");
  });
});

describe("o próprio fonte da regra não tem invisível literal (Trojan Source)", () => {
  it("estabelecimento.ts só tem os proibidos como ESCAPE", () => {
    const fonte = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "estabelecimento.ts"),
      "utf8"
    );
    const perigosos = [
      0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200b, 0x200e,
      0x200f, 0x2028, 0x2029, 0x061c, 0x2060, 0xfeff
    ].map(cp);
    const achados = perigosos.filter((c) => fonte.includes(c));
    expect(achados.map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase()}`)).toEqual([]);
  });
});

describe("HistoricoNomeEstabelecimento (core/0040)", () => {
  const item = {
    nomeAnterior: "Barbearia do Zé",
    nomeNovo: "Zé Cortes",
    alteradoPorNome: "José da Silva",
    criadoEm: "2026-11-13T15:30:00.000Z"
  };

  it("um item válido passa, e o autor pode ser null (usuário que não existe mais)", () => {
    expect(AlteracaoNomeEstabelecimento.safeParse(item).success).toBe(true);
    expect(AlteracaoNomeEstabelecimento.safeParse({ ...item, alteradoPorNome: null }).success).toBe(true);
  });

  it.each(["id", "tenantId", "alteradoPor"])("`%s` a mais é recusado (exposição mínima)", (campo) => {
    expect(AlteracaoNomeEstabelecimento.safeParse({ ...item, [campo]: "x" }).success).toBe(false);
  });

  it("`criadoEm` fora de ISO é recusado", () => {
    expect(AlteracaoNomeEstabelecimento.safeParse({ ...item, criadoEm: "13/11/2026" }).success).toBe(false);
  });

  it("a resposta é `{ itens, temMais }`, estrita", () => {
    expect(HistoricoNomeEstabelecimento.safeParse({ itens: [item], temMais: false }).success).toBe(true);
    expect(
      HistoricoNomeEstabelecimento.safeParse({ itens: [], temMais: false, tenantId: "t1" }).success
    ).toBe(false);
  });
});
