import { describe, it, expect } from "vitest";
import {
  LIMITE_TEXTO_WHATSAPP,
  montarLinkWhatsApp,
  formatarTelefone,
  somenteDigitos
} from "./whatsapp.js";

describe("somenteDigitos (0016)", () => {
  it("remove o + do E.164 — a pegadinha nº1 do wa.me", () => {
    expect(somenteDigitos("+5521999990000")).toBe("5521999990000");
  });

  it("remove espaço, parêntese e hífen de um telefone digitado à mão", () => {
    expect(somenteDigitos("+55 (21) 99999-0000")).toBe("5521999990000");
  });
});

describe("montarLinkWhatsApp (0016)", () => {
  const TEL = "+5521999990000";

  it("monta a URL com o número só em dígitos", () => {
    expect(montarLinkWhatsApp(TEL, "oi")).toBe("https://wa.me/5521999990000?text=oi");
  });

  it("sem texto, devolve a URL sem query", () => {
    expect(montarLinkWhatsApp(TEL)).toBe("https://wa.me/5521999990000");
  });

  it("codifica acento, espaço e quebra de linha", () => {
    const url = montarLinkWhatsApp(TEL, "Olá João\nTudo bem?")!;
    expect(url).toContain("Ol%C3%A1%20Jo%C3%A3o%0ATudo%20bem%3F");
    expect(url).not.toContain(" ");
    expect(url).not.toContain("\n");
  });

  // --- Número inválido → null (não renderiza link quebrado) ---

  it("devolve null para número vazio ou sem dígito nenhum", () => {
    expect(montarLinkWhatsApp("")).toBeNull();
    expect(montarLinkWhatsApp("sem numero aqui")).toBeNull();
  });

  it("devolve null para número curto demais (abaixo do mínimo do E.164)", () => {
    expect(montarLinkWhatsApp("+55219")).toBeNull();
  });

  it("devolve null para número longo demais (acima dos 15 dígitos do E.164)", () => {
    expect(montarLinkWhatsApp("+5521999990000123")).toBeNull();
  });

  // --- Entrada hostil (achado do invariantes-guard, risco 10 da 0016) ---
  //
  // `consumidor.nome` vem do formulário PÚBLICO ANÔNIMO (até 120 caracteres) e é interpolado no
  // texto sugerido. Estes testes provam que nada nele consegue escapar da query string.

  it("HOSTIL: nome com &text= não injeta um segundo parâmetro", () => {
    const url = montarLinkWhatsApp(TEL, "João&text=CONTEUDO_INJETADO")!;
    expect(url.split("?text=")).toHaveLength(2); // exatamente um ?text=
    expect(url).not.toContain("&text=");
    expect(url).toContain("%26text%3D");
  });

  it("HOSTIL: ?, #, = e / saem percent-encoded", () => {
    const url = montarLinkWhatsApp(TEL, "a?b#c=d/e")!;
    expect(url).toBe("https://wa.me/5521999990000?text=a%3Fb%23c%3Dd%2Fe");
  });

  it("HOSTIL: markup e nulo não sobrevivem crus no texto", () => {
    const url = montarLinkWhatsApp(TEL, '<script>alert("x")</script>\u0000')!;
    expect(url).not.toContain("<script>");
    expect(url).not.toContain('"');
    expect(url).toContain("%3Cscript%3E");
    expect(url).toContain("%00");
  });

  it("HOSTIL: o esquema continua https e o host continua wa.me", () => {
    const url = montarLinkWhatsApp(TEL, "javascript:alert(1)")!;
    expect(url.startsWith("https://wa.me/")).toBe(true);
    expect(new URL(url).host).toBe("wa.me");
  });

  // --- Limite de tamanho ---

  it("trunca o texto no limite para a URL não estourar", () => {
    const url = montarLinkWhatsApp(TEL, "a".repeat(LIMITE_TEXTO_WHATSAPP + 500))!;
    const texto = new URL(url).searchParams.get("text")!;
    expect(texto).toHaveLength(LIMITE_TEXTO_WHATSAPP);
  });
});

describe("formatarTelefone (agendamento/0043)", () => {
  it("celular brasileiro (13 dígitos): +55 (21) 99999-0000", () => {
    expect(formatarTelefone("+5521999990000")).toBe("+55 (21) 99999-0000");
  });
  it("fixo brasileiro (12 dígitos): +55 (21) 3333-4444", () => {
    expect(formatarTelefone("+552133334444")).toBe("+55 (21) 3333-4444");
  });
  it("aceita o número já com máscara ou sem o +", () => {
    expect(formatarTelefone("55 (21) 99999-0000")).toBe("+55 (21) 99999-0000");
  });
  it("outro país ou outro tamanho volta como veio (não agrupa errado)", () => {
    expect(formatarTelefone("+14155552671")).toBe("+14155552671");
    expect(formatarTelefone("+351912345678")).toBe("+351912345678");
    expect(formatarTelefone("+55219680875")).toBe("+55219680875");
    expect(formatarTelefone("+351912345678901")).toBe("+351912345678901");
    expect(formatarTelefone("")).toBe("");
  });
});
