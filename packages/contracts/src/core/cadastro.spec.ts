import { describe, it, expect } from "vitest";
import {
  ConfirmarCadastroInput,
  DescartarCadastroInput,
  HORAS_VALIDADE_CONFIRMACAO,
  MAX_ENVIOS_CONFIRMACAO,
  MAX_FALHAS_CONFIRMACAO,
  ReenviarConfirmacaoInput,
  SEGUNDOS_ENTRE_ENVIOS
} from "./cadastro.js";
import { OnboardingInput } from "./index.js";

const VALIDO = {
  nomeEstabelecimento: "Barbearia do Zé",
  nome: "José da Silva",
  email: "ze@barbearia.com",
  senha: "cavalo bateria grampo",
  confirmacaoSenha: "cavalo bateria grampo"
};

/** Falha e devolve os caminhos dos campos recusados. */
function camposComErro(entrada: unknown): string[] {
  const r = OnboardingInput.safeParse(entrada);
  if (r.success) return [];
  return r.error.issues.map((i) => i.path.join("."));
}

describe("OnboardingInput — confirmação de senha", () => {
  it("aceita o cadastro completo", () => {
    expect(OnboardingInput.safeParse(VALIDO).success).toBe(true);
  });

  it("recusa quando as senhas não conferem — e a recusa é do SCHEMA, não da tela", () => {
    // O navegador não é fonte de verdade de nada. Um typo aqui criaria uma conta que o
    // próprio dono não abre, e não existe recuperação de senha no sistema.
    const r = OnboardingInput.safeParse({ ...VALIDO, confirmacaoSenha: "outra coisa longa" });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.some((i) => i.message === "As senhas não conferem.")).toBe(true);
    }
    expect(camposComErro({ ...VALIDO, confirmacaoSenha: "outra coisa longa" })).toContain(
      "confirmacaoSenha"
    );
  });

  it("exige a confirmação — campo ausente não passa", () => {
    const { confirmacaoSenha: _, ...sem } = VALIDO;
    expect(OnboardingInput.safeParse(sem).success).toBe(false);
  });
});

describe("OnboardingInput — regra de contexto aplicada no objeto", () => {
  it("recusa senha derivada do nome do estabelecimento", () => {
    // É AQUI que a regra cruzada acontece: `SenhaForte` sozinho deixaria passar, porque um
    // schema de string não enxerga os campos vizinhos.
    const entrada = {
      ...VALIDO,
      senha: "barbeariadoze1",
      confirmacaoSenha: "barbeariadoze1"
    };
    expect(camposComErro(entrada)).toContain("senha");
  });

  it("recusa senha derivada do e-mail", () => {
    const entrada = { ...VALIDO, senha: "zebarbearia2026", confirmacaoSenha: "zebarbearia2026" };
    expect(camposComErro(entrada)).toContain("senha");
  });
});

describe("OnboardingInput — não existe plano no cadastro (emenda de 2026-08-18)", () => {
  // A 0006 chegou a exigir `planoKey` aqui e o campo saiu antes do merge: o teste grátis roda
  // sempre em `PLANO_TRIAL`, então a escolha não mudava nada durante os 14 dias.
  it("um cliente desatualizado que ainda manda planoKey NÃO quebra o cadastro", () => {
    // Importa de verdade: painel e api sobem em deploys separados, e uma aba aberta desde
    // antes da emenda continua postando o campo. Se o schema fosse estrito, ela receberia 400
    // num formulário que a pessoa preencheu inteiro — por causa de um campo que não usamos
    // mais.
    expect(OnboardingInput.safeParse({ ...VALIDO, planoKey: "premium" }).success).toBe(true);
  });

  it("e o campo não atravessa a borda: o valor é DESCARTADO no parse", () => {
    // A garantia que interessa. Nenhum serviço pode receber plano vindo de rota anônima —
    // seria plano concedido por formulário.
    const saida = OnboardingInput.parse({ ...VALIDO, planoKey: "premium" });
    expect(saida).not.toHaveProperty("planoKey");
  });

  it("nem mesmo um plano inexistente derruba o cadastro", () => {
    // Corolário do anterior: se o valor é descartado, ele não é validado — e não deve ser.
    expect(OnboardingInput.safeParse({ ...VALIDO, planoKey: "ouro" }).success).toBe(true);
  });
});

describe("OnboardingInput — honeypot e limites herdados da 0002", () => {
  it("rejeita quando o honeypot vem preenchido", () => {
    expect(camposComErro({ ...VALIDO, website: "http://bot" })).toContain("website");
  });

  it("aceita o honeypot vazio ou ausente", () => {
    expect(OnboardingInput.safeParse({ ...VALIDO, website: "" }).success).toBe(true);
    expect(OnboardingInput.safeParse(VALIDO).success).toBe(true);
  });

  it("mantém a validação de e-mail e os limites de nome", () => {
    expect(camposComErro({ ...VALIDO, email: "nao-e-email" })).toContain("email");
    expect(camposComErro({ ...VALIDO, nomeEstabelecimento: "X" })).toContain(
      "nomeEstabelecimento"
    );
  });
});

describe("OnboardingInput — o nome do responsável é texto exibível (core/0027)", () => {
  it("recusa quebra de linha — era por ela que um falso aviso de senha entraria no e-mail", () => {
    expect(camposComErro({ ...VALIDO, nome: "Zé\nSua senha provisória é Abc" })).toContain("nome");
  });

  it("recusa caractere bidi", () => {
    expect(camposComErro({ ...VALIDO, nome: "Jos\u202Eé" })).toContain("nome");
  });
});

describe("cadastro — schemas e constantes das rotas anônimas", () => {
  it("os prazos e tetos são os decididos na spec", () => {
    expect(HORAS_VALIDADE_CONFIRMACAO).toBe(24);
    expect(MAX_ENVIOS_CONFIRMACAO).toBe(5);
    expect(SEGUNDOS_ENTRE_ENVIOS).toBe(60);
  });

  it("ConfirmarCadastroInput recusa token curto demais ou longo demais", () => {
    const senha = "qualquer";
    expect(ConfirmarCadastroInput.safeParse({ token: "a".repeat(43), senha }).success).toBe(true);
    expect(ConfirmarCadastroInput.safeParse({ token: "curto", senha }).success).toBe(false);
    expect(ConfirmarCadastroInput.safeParse({ token: "a".repeat(500), senha }).success).toBe(false);
  });

  it("ConfirmarCadastroInput EXIGE a senha do cadastro (core/0027) — o link sozinho não cria conta", () => {
    expect(ConfirmarCadastroInput.safeParse({ token: "a".repeat(43) }).success).toBe(false);
    expect(ConfirmarCadastroInput.safeParse({ token: "a".repeat(43), senha: "" }).success).toBe(false);
    expect(
      ConfirmarCadastroInput.safeParse({ token: "a".repeat(43), senha: "x".repeat(73) }).success
    ).toBe(false);
  });

  it("ConfirmarCadastroInput não aplica política de força — quem decide é o bcrypt contra o hash", () => {
    expect(ConfirmarCadastroInput.safeParse({ token: "a".repeat(43), senha: "a" }).success).toBe(true);
  });

  it("DescartarCadastroInput aceita só o token, com os mesmos limites", () => {
    expect(DescartarCadastroInput.safeParse({ token: "a".repeat(43) }).success).toBe(true);
    expect(DescartarCadastroInput.safeParse({ token: "curto" }).success).toBe(false);
  });

  it("teto de senhas erradas por link", () => {
    expect(MAX_FALHAS_CONFIRMACAO).toBe(5);
  });

  it("ReenviarConfirmacaoInput valida e-mail e mantém o honeypot", () => {
    expect(ReenviarConfirmacaoInput.safeParse({ email: "ze@barbearia.com" }).success).toBe(true);
    expect(ReenviarConfirmacaoInput.safeParse({ email: "nao-e-email" }).success).toBe(false);
    expect(
      ReenviarConfirmacaoInput.safeParse({ email: "ze@barbearia.com", website: "bot" }).success
    ).toBe(false);
  });
});
