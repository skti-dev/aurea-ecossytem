import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  EsqueciSenhaInput,
  HORAS_VALIDADE_REDEFINICAO,
  MAX_ENVIOS_REDEFINICAO,
  RedefinirSenhaCampos,
  RedefinirSenhaInput
} from "./redefinicaoSenha.js";
import { HORAS_VALIDADE_CONFIRMACAO, SEGUNDOS_ENTRE_ENVIOS } from "./cadastro.js";
import { SENHA_MIN } from "./senha.js";

const TOKEN = "a".repeat(43); // 32 bytes em base64url ≈ 43 chars
const SENHA_OK = "cavalo bateria grampo";

/** Falha e devolve os caminhos dos campos recusados. Serve para qualquer schema zod. */
function camposComErro(schema: z.ZodTypeAny, entrada: unknown): string[] {
  const r = schema.safeParse(entrada);
  expect(r.success).toBe(false);
  return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
}

describe("redefinição de senha — constantes", () => {
  it("o prazo é de 1 hora, e é MENOR que o da confirmação de cadastro", () => {
    expect(HORAS_VALIDADE_REDEFINICAO).toBe(1);

    // Não é preferência: o token de cadastro cria conta nova, o de reset abre conta
    // existente. Igualar os dois seria tratar dois riscos diferentes como um só.
    expect(HORAS_VALIDADE_REDEFINICAO).toBeLessThan(HORAS_VALIDADE_CONFIRMACAO);
  });

  it("o teto por conta é 3", () => {
    expect(MAX_ENVIOS_REDEFINICAO).toBe(3);
  });

  /**
   * ⚠️ Este teste trava uma decisão, não um número.
   *
   * O teto por DESTINO do `EnviarEmailService` é `NOTIF_DESTINO_LIMITE` (default 5) e é
   * chaveado pelo endereço — logo o e-mail de reset divide orçamento com o de confirmação de
   * cadastro. Se o teto por conta alcançar o teto por destino, um atacante que conheça o
   * endereço da vítima consegue esgotar a caixa dela sozinho, e ela fica sem receber nem o
   * link que pediu nem uma confirmação de cadastro.
   *
   * O valor de referência é repetido aqui de propósito: `env.ts` mora na api e contracts não
   * o importa. Se o default de lá mudar, este teste é o lembrete de reavaliar o de cá.
   */
  it("o teto por conta fica ABAIXO do teto por destino, para o atacante não esgotar a vítima", () => {
    const NOTIF_DESTINO_LIMITE_PADRAO = 5;
    expect(MAX_ENVIOS_REDEFINICAO).toBeLessThan(NOTIF_DESTINO_LIMITE_PADRAO);
  });

  it("o intervalo entre envios é o mesmo do cadastro — uma constante para uma pergunta", () => {
    expect(SEGUNDOS_ENTRE_ENVIOS).toBe(60);
  });
});

describe("EsqueciSenhaInput", () => {
  it("aceita e-mail válido", () => {
    expect(EsqueciSenhaInput.safeParse({ email: "ze@barbearia.com" }).success).toBe(true);
  });

  it("recusa e-mail inválido e e-mail longo demais", () => {
    expect(EsqueciSenhaInput.safeParse({ email: "nao-e-email" }).success).toBe(false);
    expect(
      EsqueciSenhaInput.safeParse({ email: `${"a".repeat(160)}@x.com` }).success
    ).toBe(false);
  });

  it("mantém o honeypot: `website` preenchido é rejeitado", () => {
    expect(
      EsqueciSenhaInput.safeParse({ email: "ze@barbearia.com", website: "bot" }).success
    ).toBe(false);
  });
});

describe("RedefinirSenhaCampos — o schema do FORMULÁRIO", () => {
  it("aceita senha forte com confirmação igual", () => {
    expect(
      RedefinirSenhaCampos.safeParse({ senha: SENHA_OK, confirmacaoSenha: SENHA_OK }).success
    ).toBe(true);
  });

  it("recusa par divergente, apontando para a confirmação", () => {
    expect(
      camposComErro(RedefinirSenhaCampos, { senha: SENHA_OK, confirmacaoSenha: "outra coisa aqui" })
    ).toContain("confirmacaoSenha");
  });

  it("herda o piso da SenhaForte — nenhuma regra reescrita", () => {
    const curta = "a".repeat(SENHA_MIN - 1);
    expect(
      camposComErro(RedefinirSenhaCampos, { senha: curta, confirmacaoSenha: curta })
    ).toContain("senha");
  });

  it("recusa senha da lista de bloqueio, como no cadastro", () => {
    expect(
      RedefinirSenhaCampos.safeParse({ senha: "password123", confirmacaoSenha: "password123" })
        .success
    ).toBe(false);
  });

  /**
   * A regra de CONTEXTO (nome/e-mail/estabelecimento) não pode ser exercida aqui, e é por isso
   * que ela vive no `RedefinirSenhaService`: a requisição é anônima e não carrega esses campos.
   * Este teste documenta o buraco de propósito — se um dia ele passar a falhar, é porque
   * alguém trouxe contexto para o schema, e aí o serviço pode parar de repetir a checagem.
   */
  it("NÃO aplica a regra de contexto — ela é do servidor", () => {
    expect(
      RedefinirSenhaCampos.safeParse({
        senha: "barbeariadoze1",
        confirmacaoSenha: "barbeariadoze1"
      }).success
    ).toBe(true);
  });
});

describe("RedefinirSenhaInput — o schema da ROTA", () => {
  it("exige o token", () => {
    expect(
      camposComErro(RedefinirSenhaInput, { senha: SENHA_OK, confirmacaoSenha: SENHA_OK })
    ).toContain("token");
  });

  it("recusa token curto demais ou longo demais", () => {
    const base = { senha: SENHA_OK, confirmacaoSenha: SENHA_OK };
    expect(RedefinirSenhaInput.safeParse({ ...base, token: TOKEN }).success).toBe(true);
    expect(RedefinirSenhaInput.safeParse({ ...base, token: "curto" }).success).toBe(false);
    expect(RedefinirSenhaInput.safeParse({ ...base, token: "a".repeat(500) }).success).toBe(false);
  });

  it("aplica as mesmas regras de senha do schema do formulário", () => {
    expect(
      RedefinirSenhaInput.safeParse({
        token: TOKEN,
        senha: SENHA_OK,
        confirmacaoSenha: "divergente aqui ok"
      }).success
    ).toBe(false);
  });
});
