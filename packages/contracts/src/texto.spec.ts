import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { limparTextoExibivel, nomeExibivel } from "./texto.js";
import { NomeEstabelecimento } from "./core/estabelecimento.js";
import { ConfirmarReservaInput } from "./modules/agendamento/index.js";

/**
 * A regra ÚNICA de nome exibível (0016 → 0020). A suíte da 0016 (`core/estabelecimento.spec.ts`)
 * segue intocada e é a trava de que a extração não mudou o nome do estabelecimento; esta cobre a
 * regra em si e o fato de os DOIS consumidores a usarem.
 *
 * ⚠️ Os caracteres de teste são montados com `String.fromCodePoint`, NUNCA escritos literais.
 */
const cp = (n: number) => String.fromCodePoint(n);

const PERIGOSOS = [
  0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200b, 0x200e, 0x200f,
  0x2028, 0x2029, 0x061c, 0x2060, 0xfeff
];

const nome = nomeExibivel(2, 120);
const valido = (v: string) => nome.safeParse(v).success;

/**
 * Um `segredoHold` no formato real (0021: 32 caracteres base64url). Com um valor inválido aqui, os
 * testes de recusa do NOME passariam pelo motivo errado.
 */
const SEGREDO_VALIDO = "A".repeat(32);

/** O nome do consumidor passa pela MESMA regra, dentro do corpo do `confirmar`. */
const consumidor = (n: string) =>
  ConfirmarReservaInput.safeParse({
    nome: n,
    telefone: "+5511999998888",
    email: "joao@exemplo.com",
    segredoHold: SEGREDO_VALIDO
  });

describe("nomeExibivel — o que vai para a tela e para o e-mail não pode disfarçar nada", () => {
  it.each([
    ["só espaços", "   "],
    ["dois zero-width", cp(0x200b) + cp(0x200b)],
    ["quebra de linha", "a\nb"],
    ["retorno de carro", "a\rb"],
    ["tabulação", "a\tb"],
    ["bidi (RLO)", cp(0x202e) + "ab"],
    ["separador de linha", "a" + cp(0x2028) + "b"],
    ["só pontuação", "--"],
    ["1 caractere", "a"],
    ["121 caracteres", "a".repeat(121)]
  ])("recusa: %s", (_nome, v) => {
    expect(valido(v)).toBe(false);
  });

  it.each([
    ["acento", "José"],
    ["abreviação", "Mª José"],
    ["emoji com ZWJ junto de letra", "Zé " + cp(0x1f468) + cp(0x200d) + cp(0x1f469) + cp(0x200d) + cp(0x1f467)],
    ["ZWNJ (persa)", "a" + cp(0x200c) + "b"],
    ["dígito", "Sala 2"],
    ["120 caracteres", "a".repeat(120)]
  ])("aceita: %s", (_nome, v) => {
    expect(valido(v)).toBe(true);
  });

  it("apara as pontas, e mede o tamanho DEPOIS do trim", () => {
    expect(nome.parse("  João  da Silva ")).toBe("João  da Silva");
    expect(valido(" a ")).toBe(false);
  });

  it.each(PERIGOSOS)("U+%s é recusado no meio de um nome válido", (c) => {
    expect(valido("Ana" + cp(c) + "Paula")).toBe(false);
  });
});

describe("os dois consumidores usam a mesma regra", () => {
  it.each([
    ["só espaços", "   "],
    ["dois zero-width", cp(0x200b) + cp(0x200b)],
    ["quebra de linha", "a\nb"],
    ["bidi (RLO)", cp(0x202e) + "ab"],
    ["só pontuação", "--"]
  ])("o nome do CONSUMIDOR recusa: %s (rota anônima, vai para o e-mail)", (_nome, v) => {
    const r = consumidor(v);
    expect(r.success).toBe(false);
    // Recusado PELO NOME, e só por ele.
    expect(r.error?.issues.every((i) => i.path[0] === "nome")).toBe(true);
    // …e o do estabelecimento também — é a mesma regra, não uma cópia.
    expect(NomeEstabelecimento.safeParse(v).success).toBe(false);
  });

  it("o confirmar apara nome e e-mail (a saída do parse é o que a api grava)", () => {
    const r = ConfirmarReservaInput.parse({
      nome: " João ",
      telefone: "+5511999998888",
      email: " joao@exemplo.com ",
      segredoHold: SEGREDO_VALIDO
    });
    expect(r.nome).toBe("João");
    expect(r.email).toBe("joao@exemplo.com");
  });

  it("a mensagem do nome é PT-BR e diz o que corrigir (a tela do agendar a mostra)", () => {
    const r = consumidor("a\nb");
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["nome"]);
    expect(r.error?.issues[0]?.message).toBe(
      "O nome não pode ter quebras de linha, tabulações nem caracteres invisíveis."
    );
  });
});

describe("limparTextoExibivel (0032) — leitura de linhas antigas que vão para um e-mail", () => {
  it.each(PERIGOSOS)("remove U+%s e colapsa os espaços", (c) => {
    expect(limparTextoExibivel(`Ana${cp(c)}Maria`)).toBe("Ana Maria");
  });

  it("quebras de linha e tabulação viram um espaço só; texto normal fica intacto", () => {
    expect(limparTextoExibivel("  Ana\n\n\tMaria  ")).toBe("Ana Maria");
    expect(limparTextoExibivel("José d'Ávila 👩‍🔬")).toBe("José d'Ávila 👩‍🔬");
  });
});

describe("o próprio fonte da regra não tem invisível literal (Trojan Source)", () => {
  it("texto.ts só tem os proibidos como ESCAPE", () => {
    const fonte = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "texto.ts"), "utf8");
    const achados = PERIGOSOS.map(cp).filter((c) => fonte.includes(c));
    expect(achados.map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase()}`)).toEqual([]);
  });

  it("e é mesmo lá que a regra mora (o gate não vigia um arquivo vazio)", () => {
    const fonte = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "texto.ts"), "utf8");
    expect(fonte).toContain("\\u202A-\\u202E");
  });
});
