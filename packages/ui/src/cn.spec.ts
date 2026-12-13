import { describe, expect, it } from "vitest";
import { cn } from "./cn.js";

/** core/0047: os tokens do preset entram nos grupos do tailwind-merge. */
describe("cn com os tokens do preset", () => {
  it.each([
    ["rounded-forma-botao", "rounded-full", "rounded-full"],
    ["rounded-full", "rounded-forma-lg", "rounded-forma-lg"],
    ["duration-rapida", "duration-300", "duration-300"],
    ["duration-150", "duration-lenta", "duration-lenta"],
    ["ease-saida", "ease-in", "ease-in"],
    ["ease-linear", "ease-mola", "ease-mola"],
    ["animate-pulso", "animate-none", "animate-none"],
    ["animate-spin", "animate-sobe", "animate-sobe"],
    ["font-sans", "font-titulo", "font-titulo"]
  ])("%s + %s ⇒ %s", (a, b, esperado) => {
    expect(cn(a, b)).toBe(esperado);
  });

  it("não confunde grupos diferentes", () => {
    expect(cn("rounded-forma-md", "duration-base", "ease-saida", "font-semibold", "font-titulo")).toBe(
      "rounded-forma-md duration-base ease-saida font-semibold font-titulo"
    );
  });
});
