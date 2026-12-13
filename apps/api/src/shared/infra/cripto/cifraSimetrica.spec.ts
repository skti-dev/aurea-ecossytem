import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cifrar, decifrar } from "./cifraSimetrica";

const CHAVE = randomBytes(32).toString("base64");
const OUTRA_CHAVE = randomBytes(32).toString("base64");

describe("[0008] cifra simétrica do segredo em repouso", () => {
  it("ida e volta devolve o valor original", () => {
    const segredo = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    expect(decifrar(cifrar(segredo, CHAVE), CHAVE)).toBe(segredo);
  });

  it("o mesmo valor cifra diferente a cada vez — o IV é por registro", () => {
    // Reusar IV em GCM quebra a CIFRA, não só a privacidade daquele registro. Este teste é o
    // que impede alguém de "otimizar" fixando o IV numa constante.
    const a = cifrar("segredo", CHAVE);
    const b = cifrar("segredo", CHAVE);
    expect(a).not.toBe(b);
    expect(decifrar(a, CHAVE)).toBe(decifrar(b, CHAVE));
  });

  it("texto cifrado ADULTERADO falha — é a tag do GCM, e é por isso que não é CBC", () => {
    // Com CBC, trocar bytes no banco produziria um "segredo" diferente e silencioso — e um
    // segredo TOTP silenciosamente trocado é uma conta que ninguém mais abre, sem erro nenhum
    // apontando para a causa.
    const valor = cifrar("segredo", CHAVE);
    const [iv, tag, cifrado] = valor.split(".") as [string, string, string];
    const bytes = Buffer.from(cifrado, "base64");
    bytes[0] = bytes[0]! ^ 0xff;
    const adulterado = [iv, tag, bytes.toString("base64")].join(".");

    expect(() => decifrar(adulterado, CHAVE)).toThrow();
  });

  it("tag adulterada também falha", () => {
    const valor = cifrar("segredo", CHAVE);
    const [iv, tag, cifrado] = valor.split(".") as [string, string, string];
    const bytes = Buffer.from(tag, "base64");
    bytes[0] = bytes[0]! ^ 0xff;

    expect(() => decifrar([iv, bytes.toString("base64"), cifrado].join("."), CHAVE)).toThrow();
  });

  it("chave errada falha, e falha igual à adulteração (sem oráculo)", () => {
    expect(() => decifrar(cifrar("segredo", CHAVE), OUTRA_CHAVE)).toThrow();
  });

  it("formato inválido falha em vez de decifrar lixo", () => {
    expect(() => decifrar("sem-pontos", CHAVE)).toThrow();
    expect(() => decifrar("a.b", CHAVE)).toThrow();
    expect(() => decifrar("YQ==.Yg==.Yw==", CHAVE)).toThrow();
  });

  it("chave de tamanho errado é recusada no ato", () => {
    // Configuração truncada é o modo de falha realista, e ele é do tipo "funciona hoje, não
    // decifra amanhã" se não for recusado na hora.
    const curta = randomBytes(16).toString("base64");
    expect(() => cifrar("x", curta)).toThrow(/32 bytes/);
  });
});
