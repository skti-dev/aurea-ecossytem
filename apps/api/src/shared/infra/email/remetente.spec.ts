import { describe, expect, it } from "vitest";
import { montarRemetente } from "./remetente";

/** Caractere por código — nada de invisível literal no fonte (Trojan Source, ver `texto.ts`). */
const cp = (n: number) => String.fromCharCode(n);

describe("montarRemetente (core/0037, D5)", () => {
  it("sem nome ⇒ o EMAIL_FROM como está (núcleo, avisos ao dono, código de acesso)", () => {
    expect(montarRemetente("Aurea <nao-responda@aurea.app>")).toBe("Aurea <nao-responda@aurea.app>");
    expect(montarRemetente("Aurea <nao-responda@aurea.app>", "")).toBe("Aurea <nao-responda@aurea.app>");
  });

  it("com nome ⇒ '<nome> via <marca>' e o endereço do EMAIL_FROM", () => {
    expect(montarRemetente("Aurea <nao-responda@aurea.app>", "Barbearia do Zé")).toEqual({
      name: "Barbearia do Zé via Aurea",
      address: "nao-responda@aurea.app"
    });
  });

  it("EMAIL_FROM com o nome entre aspas (CR11) ⇒ a marca sem aspas", () => {
    expect(montarRemetente('"Aurea" <nao-responda@aurea.app>', "Salão X")).toEqual({
      name: "Salão X via Aurea",
      address: "nao-responda@aurea.app"
    });
  });

  it("EMAIL_FROM só com o endereço ⇒ a marca padrão 'Aurea'", () => {
    expect(montarRemetente("nao-responda@aurea.app", "Salão X")).toEqual({
      name: "Salão X via Aurea",
      address: "nao-responda@aurea.app"
    });
  });

  it("defesa: quebra de linha e bidi no nome nunca chegam ao cabeçalho", () => {
    const sujo = `Salão${cp(0x0d)}${cp(0x0a)}Bcc: x@y.z${cp(0x202e)}X`;
    const r = montarRemetente("Aurea <nao-responda@aurea.app>", sujo);
    expect(typeof r).toBe("object");
    const nome = (r as { name: string }).name;
    expect(nome).not.toMatch(/[\r\n]/);
    expect(nome).not.toContain(cp(0x202e));
  });

  it("nome só de invisíveis ⇒ o EMAIL_FROM de sempre", () => {
    expect(montarRemetente("Aurea <nao-responda@aurea.app>", `${cp(0x200b)}${cp(0x0a)}`)).toBe(
      "Aurea <nao-responda@aurea.app>"
    );
  });
});
