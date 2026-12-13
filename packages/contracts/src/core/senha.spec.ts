import { describe, it, expect } from "vitest";
import {
  SENHA_MIN,
  SENHA_MAX,
  SenhaForte,
  avaliarForcaSenha,
  problemasDaSenha
} from "./senha.js";

/** Uma senha que passa no piso sem esbarrar em nenhuma regra — base dos testes. */
const BOA = "cavalo bateria grampo";

describe("problemasDaSenha — o PISO que a API recusa", () => {
  it("aceita uma frase longa sem exigir maiúscula, número ou símbolo", () => {
    // É a decisão de desenho inteira: comprimento no lugar de composição obrigatória.
    expect(problemasDaSenha(BOA)).toEqual([]);
    expect(problemasDaSenha("meucachorrochamabidu")).toEqual([]);
  });

  it("recusa abaixo do mínimo", () => {
    expect(problemasDaSenha("curta1")).toContain(`Use pelo menos ${SENHA_MIN} caracteres.`);
  });

  it("recusa acima do teto do bcrypt, e o teto continua 72", () => {
    // O 72 não é preferência: acima disso o bcrypt trunca em silêncio, e a pessoa acha que
    // tem uma senha maior do que tem.
    expect(SENHA_MAX).toBe(72);
    expect(problemasDaSenha("a".repeat(73) + "Xz9!")).toContain(
      `Use no máximo ${SENHA_MAX} caracteres.`
    );
  });

  it("recusa as senhas mais comuns, inclusive as que passariam no comprimento", () => {
    // `12345678910` tem 11 caracteres: passaria no piso de comprimento sozinho.
    expect(problemasDaSenha("12345678910")).toContain("Essa senha é muito comum. Escolha outra.");
    expect(problemasDaSenha("qwertyuiop")).toContain("Essa senha é muito comum. Escolha outra.");
  });

  it("recusa repetição e sequência, que a lista sozinha não pegaria", () => {
    const motivo = "Evite repetir o mesmo caractere ou seguir a ordem do teclado.";
    expect(problemasDaSenha("bbbbbbbbbbbb")).toContain(motivo);
    expect(problemasDaSenha("abcdefghijkl")).toContain(motivo);
    expect(problemasDaSenha("9876543210")).toContain(motivo);
  });

  it("ignora acento e caixa ao comparar com a lista", () => {
    expect(problemasDaSenha("SENHA12345")).toContain("Essa senha é muito comum. Escolha outra.");
  });

  it("NÃO remove dígitos ao normalizar (a normalização mexe só em acento/caixa)", () => {
    // Trava um bug real que passou por aqui: uma classe de caracteres mal escapada comeu os
    // dígitos da senha na normalização, e `senha1234567` deixaria de bater com a lista.
    expect(problemasDaSenha("1234512345")).toContain("Essa senha é muito comum. Escolha outra.");
    expect(problemasDaSenha("bidu1234567890")).toEqual([]);
  });
});

describe("problemasDaSenha — regra de CONTEXTO", () => {
  const CONTEXTO = ["ze@barbearia.com", "José da Silva", "Barbearia do Zé"];
  const MOTIVO = "Não use seu nome, seu e-mail ou o nome do estabelecimento na senha.";

  it("recusa senha derivada do nome do estabelecimento", () => {
    // 13 caracteres: passa folgado no piso de comprimento, e qualquer um adivinha.
    expect(problemasDaSenha("barbeariadoze", CONTEXTO)).toContain(MOTIVO);
  });

  it("recusa senha derivada do nome da pessoa e do e-mail, com acento e caixa", () => {
    expect(problemasDaSenha("JoséDaSilva123", CONTEXTO)).toContain(MOTIVO);
    expect(problemasDaSenha("zebarbearia2026", CONTEXTO)).toContain(MOTIVO);
  });

  it("não se deixa enganar por pedaços genéricos do e-mail", () => {
    // "gmail"/"com" apareceriam em contexto e barrariam senhas legítimas sem motivo.
    expect(problemasDaSenha("comgmailcomgmail", ["fulano@gmail.com"])).toEqual([]);
  });

  it("sem contexto, a mesma senha passa — a regra é cruzada, não global", () => {
    expect(problemasDaSenha("barbeariadoze")).toEqual([]);
    expect(problemasDaSenha("barbeariadoze", CONTEXTO)).not.toEqual([]);
  });
});

describe("avaliarForcaSenha — o INDICADOR que a tela mostra", () => {
  it("é muito_fraca enquanto não passa no piso, e devolve os motivos da recusa", () => {
    const r = avaliarForcaSenha("123");
    expect(r.nivel).toBe("muito_fraca");
    expect(r.pontos).toBe(0);
    // Mostrar "razoável" para algo que o servidor vai recusar seria mentir para quem digita.
    expect(r.motivos.length).toBeGreaterThan(0);
  });

  it("quem passa raspando no piso sai como fraca — aceito, e rotulado com honestidade", () => {
    const r = avaliarForcaSenha("bidubidubi"); // exatamente 10, só minúsculas
    expect(r.nivel).toBe("fraca");
    expect(r.pontos).toBe(1);
  });

  it("premia comprimento e variedade sem exigi-los", () => {
    expect(avaliarForcaSenha("cavalobateria4").nivel).toBe("razoavel");
    expect(avaliarForcaSenha("Cavalo-Bateria-Grampo-42").nivel).toBe("forte");
  });

  it("uma frase longa só de letras chega a forte — o ponto da política", () => {
    // Sem número e sem símbolo. Se isto virar "fraca", alguém reintroduziu composição.
    expect(avaliarForcaSenha("meu cavalo comeu a bateria toda").nivel).toBe("forte");
  });

  it("dá dicas de melhoria, não recusas, quando a senha já é válida", () => {
    const r = avaliarForcaSenha("bidubidubi");
    expect(r.motivos).toContain("Senhas mais longas são bem mais difíceis de quebrar.");
  });

  it("é pura: mesma entrada, mesma saída, sem depender de relógio", () => {
    expect(avaliarForcaSenha(BOA)).toEqual(avaliarForcaSenha(BOA));
  });
});

describe("SenhaForte — o schema de campo", () => {
  it("aceita senha válida e recusa senha fraca com mensagem em PT-BR", () => {
    expect(SenhaForte.safeParse(BOA).success).toBe(true);

    const r = SenhaForte.safeParse("123456");
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]!.message).toBe(`Use pelo menos ${SENHA_MIN} caracteres.`);
    }
  });

  it("NÃO aplica a regra de contexto — ela depende dos campos vizinhos", () => {
    // Documenta a divisão: quem fecha este caso é o superRefine do OnboardingInput. Se este
    // teste começar a falhar, alguém moveu a regra e o objeto pode ter parado de aplicá-la.
    expect(SenhaForte.safeParse("barbeariadoze").success).toBe(true);
  });
});
