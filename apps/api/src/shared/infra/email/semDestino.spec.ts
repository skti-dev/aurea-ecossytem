import { describe, it, expect } from "vitest";
import { RedisIndisponivel } from "../redis/conexaoRedis";
import { semDestino } from "./semDestino";

const EMAIL = "ze.da+silva@barbearia.com";

describe("semDestino (core/0026, D6a)", () => {
  it("troca o endereço da mensagem, sem diferenciar maiúsculas, e mantém o resto", () => {
    const e = new Error(`550 Recipient rejected: <${EMAIL.toUpperCase()}> mailbox full`);
    expect(semDestino(e, EMAIL)).toBe("Error: 550 Recipient rejected: <<destino>> mailbox full");
  });

  it("os caracteres especiais do endereço não viram regex (o `+` e o `.` são literais)", () => {
    expect(semDestino(new Error("ze.da+silva@barbearia.com"), EMAIL)).toBe("Error: <destino>");
    expect(semDestino(new Error("zeXdaasilva@barbearia.com"), EMAIL)).toBe("Error: zeXdaasilva@barbearia.com");
  });

  it("o RedisIndisponivel cujo `cause` carrega `command.args` com o endereço não o leva ao log", () => {
    const original = Object.assign(new Error("LOADING Redis is loading the dataset in memory"), {
      command: { name: "eval", args: ["…", 1, `email:core:destino:${EMAIL}`] }
    });
    const saida = semDestino(new RedisIndisponivel(original), EMAIL);
    expect(saida).toContain("RedisIndisponivel");
    expect(saida).toContain("LOADING");
    expect(saida).not.toContain(EMAIL);
    expect(saida).not.toContain("barbearia");
  });

  it("propriedades do erro (como o `rejected` do nodemailer) nunca entram", () => {
    const e = Object.assign(new Error("Can't send mail - all recipients were rejected"), { rejected: [EMAIL] });
    expect(semDestino(e, EMAIL)).not.toContain("barbearia");
  });

  it("não-Error vira texto, também filtrado", () => {
    expect(semDestino(`falhou para ${EMAIL}`, EMAIL)).toBe("falhou para <destino>");
    expect(semDestino(undefined, EMAIL)).toBe("undefined");
  });
});
