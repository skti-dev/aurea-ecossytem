import { describe, expect, it } from "vitest";
import { ConfirmarReservaInput } from "@aurea/contracts";
import {
  MSG_EMAIL_INVALIDO,
  MSG_EMAIL_VAZIO,
  MSG_GENERICA,
  MSG_TELEFONE,
  validarDadosConsumidor
} from "./validarDadosConsumidor";

/** Dados válidos — cada teste estraga UM campo por vez (salvo os de ordem). */
const valido = {
  nome: "João",
  telefone: "+5511999998888" as string | null,
  email: "joao@exemplo.com",
  segredoHold: "A".repeat(32) // 0021: o formato real do gerador
};
const com = (parcial: Partial<typeof valido>) => validarDadosConsumidor({ ...valido, ...parcial });
const mensagem = (parcial: Partial<typeof valido>) => {
  const r = com(parcial);
  return r.ok ? null : r.mensagem;
};

describe("validarDadosConsumidor — mensagem do CAMPO (0020)", () => {
  it("dados válidos passam, e o que sai é a saída APARADA do contrato", () => {
    const r = com({ nome: "  João  ", email: " joao@exemplo.com " });
    expect(r).toEqual({
      ok: true,
      dados: { nome: "João", telefone: "+5511999998888", email: "joao@exemplo.com", segredoHold: "A".repeat(32) }
    });
  });

  it.each([
    ["1 letra", "a", "Informe um nome com ao menos 2 caracteres."],
    ["só espaços", "   ", "Informe um nome com ao menos 2 caracteres."],
    ["121 letras", "a".repeat(121), "O nome pode ter no máximo 120 caracteres."],
    ["quebra de linha", "a\nb", "O nome não pode ter quebras de linha, tabulações nem caracteres invisíveis."],
    ["zero-width", String.fromCodePoint(0x200b, 0x200b), "O nome não pode ter quebras de linha, tabulações nem caracteres invisíveis."],
    ["só pontuação", "--", "O nome precisa ter ao menos uma letra ou número."]
  ])("nome inválido (%s) → a mensagem da regra do nome", (_caso, nome, texto) => {
    expect(mensagem({ nome })).toBe(texto);
  });

  it("telefone incompleto (null) → o texto de sempre", () => {
    expect(mensagem({ telefone: null })).toBe(MSG_TELEFONE);
    expect(MSG_TELEFONE).toBe("Informe um telefone válido para a confirmação.");
  });

  it("e-mail vazio (ou só espaços) → o texto de sempre", () => {
    expect(mensagem({ email: "" })).toBe(MSG_EMAIL_VAZIO);
    expect(mensagem({ email: "   " })).toBe(MSG_EMAIL_VAZIO);
    expect(MSG_EMAIL_VAZIO).toBe("Informe um e-mail para receber a confirmação e o lembrete.");
  });

  // Os que o `type="email"` do navegador deixava passar e o servidor recusava sem dizer o campo.
  it.each(["joao@", "joao@gmail", "a@b", "joao@gmail.c", "a".repeat(155) + "@x.com"])(
    "e-mail inválido (%s) → pede para conferir o e-mail",
    (email) => {
      expect(mensagem({ email })).toBe(MSG_EMAIL_INVALIDO);
    }
  );

  it("sem segredo do hold (não vem do form) → genérica", () => {
    expect(mensagem({ segredoHold: "" })).toBe(MSG_GENERICA);
  });

  // 0021: o segredo ganhou o formato exato. A mensagem do contrato ("Link inválido.") não faz
  // sentido no formulário de dados, então um segredo malformado cai na genérica.
  it("segredo do hold fora do formato → genérica, nunca o texto do contrato", () => {
    expect(mensagem({ segredoHold: "abc" })).toBe(MSG_GENERICA);
    expect(mensagem({ segredoHold: "abc" })).not.toBe("Link inválido.");
  });
});

describe("validarDadosConsumidor — ORDEM DA TELA: nome → telefone → e-mail", () => {
  it("nome e telefone ruins → fala do NOME (o telefone não fura a fila)", () => {
    expect(mensagem({ nome: "a", telefone: null })).toBe(
      "Informe um nome com ao menos 2 caracteres."
    );
  });

  it("telefone e e-mail ruins → fala do TELEFONE", () => {
    expect(mensagem({ telefone: null, email: "" })).toBe(MSG_TELEFONE);
  });

  it("tudo ruim → fala do NOME", () => {
    expect(mensagem({ nome: "", telefone: null, email: "x" })).toBe(
      "Informe um nome com ao menos 2 caracteres."
    );
  });
});

describe("paridade com o contrato (o servidor faz o mesmo parse)", () => {
  it.each([
    { nome: "Mª José" },
    { nome: "a\nb" },
    { email: "joao@gmail" },
    { telefone: null },
    { nome: "  João  " }
  ])("aceita aqui ⇔ aceita no `ConfirmarReservaInput` (%o)", (parcial) => {
    const aqui = com(parcial).ok;
    const bruto = { ...valido, ...parcial };
    const la = ConfirmarReservaInput.safeParse({ ...bruto, telefone: bruto.telefone ?? "" }).success;
    expect(aqui).toBe(la);
  });
});
