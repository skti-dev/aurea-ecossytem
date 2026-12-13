import { describe, it, expect } from "vitest";
import { avisoConfiguracaoRecebimentos } from "./avisoConfiguracaoRecebimentos";

describe("avisoConfiguracaoRecebimentos (core/0020)", () => {
  it("sem cobrança configurada ⇒ nada a avisar (ambiente que não conecta contas)", () => {
    expect(avisoConfiguracaoRecebimentos({ configurada: false, temSegredoDeWebhookConnect: false })).toBeNull();
  });

  it("tudo configurado ⇒ nada a avisar", () => {
    expect(avisoConfiguracaoRecebimentos({ configurada: true, temSegredoDeWebhookConnect: true })).toBeNull();
  });

  it("cobrança sem o segredo Connect ⇒ avisa, e diz que a tela continua funcionando", () => {
    const aviso = avisoConfiguracaoRecebimentos({ configurada: true, temSegredoDeWebhookConnect: false });
    expect(aviso).toContain("STRIPE_CONNECT_WEBHOOK_SECRET");
    expect(aviso).toContain("CONTINUA funcionando");
  });
});
