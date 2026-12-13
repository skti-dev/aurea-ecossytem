import { describe, expect, it } from "vitest";
import { destinoDoEstado, destinoSeguro, estadoDoLogin } from "./destinoLogin";

describe("destinoSeguro — lista de destinos permitidos (core/0042, #159)", () => {
  it.each([
    "/",
    "/agendamento/agenda?dia=2026-11-13&reserva=abc",
    "/agendamento/clientes",
    "/conta",
    "/assinatura",
    "/recebimentos",
    "/Agendamento/Agenda"
  ])("aceita %j", (destino) => {
    expect(destinoSeguro(destino)).toBe(destino);
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\\\\evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "/%2F%2Fevil.com",
    "/agendamento/%5Cevil",
    "/login",
    "/onboarding",
    "/confirmar-cadastro?token=x",
    "/suspenso",
    "/recebimentos/vinculo?code=x&state=y",
    "/recebimentos/VINCULO?code=x",
    "/recebimentos/vinculo/?code=x",
    "/recebimentos/%76inculo?code=x",
    "/contabil",
    "/agendamento",
    "/agendamento/",
    "agendamento/agenda",
    "/agendamento/agenda\nSet-Cookie: x",
    "/%E0%A4%A",
    "/conta" + "a".repeat(600),
    ""
  ])("recusa %j → /", (destino) => {
    expect(destinoSeguro(destino)).toBe("/");
  });

  it.each([undefined, null, 42, {}, ["/conta"]])("valor que não é texto (%j) → /", (valor) => {
    expect(destinoSeguro(valor)).toBe("/");
  });
});

describe("estado entre o Protegida e o login", () => {
  it("guarda caminho + query de uma rota permitida", () => {
    expect(estadoDoLogin("/agendamento/agenda", "?dia=2026-11-13&reserva=abc")).toEqual({
      destino: "/agendamento/agenda?dia=2026-11-13&reserva=abc"
    });
  });

  it("não copia o `code` da volta do Stripe para lugar nenhum", () => {
    expect(estadoDoLogin("/recebimentos/vinculo", "?code=ac_x&state=y")).toBeUndefined();
  });

  it("a tela inicial não precisa de destino", () => {
    expect(estadoDoLogin("/", "")).toBeUndefined();
  });

  it("lê o destino do `location.state`, revalidando", () => {
    expect(destinoDoEstado({ destino: "/conta" })).toBe("/conta");
    expect(destinoDoEstado({ destino: "//evil.com" })).toBe("/");
    expect(destinoDoEstado(null)).toBe("/");
    expect(destinoDoEstado(undefined)).toBe("/");
  });
});
