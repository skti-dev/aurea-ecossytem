import { describe, expect, it } from "vitest";
import { avisoDeConfiguracaoCobranca } from "./avisarConfiguracaoCobranca";

/**
 * 0013 — o aviso de boot.
 *
 * Ele é testável porque foi extraído como função pura. O aviso análogo da 0006
 * (`EMAIL_TRANSPORTE=log` em produção) morava direto no corpo de `server.ts` e nunca teve teste;
 * desde a core/0034 virou recusa no `schemaEnv`, testada em `env.email.spec.ts`.
 */
describe("[0013] aviso de configuração da cobrança", () => {
  const saudavel = {
    configurada: true,
    temSegredoDeWebhook: true,
    redisAlcancavel: true
  };

  it("tudo em ordem: silêncio", () => {
    expect(avisoDeConfiguracaoCobranca(saudavel)).toBeNull();
  });

  /**
   * Dev offline e CI não vendem nada. O fail-closed da 0005 está operando como projetado —
   * avisar aqui seria ruído em toda execução de teste, e ruído em todo boot é o que faz o aviso
   * deixar de ser lido justamente quando passa a importar.
   */
  it("cobrança desligada: silêncio (não é falha, é ambiente que não vende)", () => {
    expect(
      avisoDeConfiguracaoCobranca({
        configurada: false,
        temSegredoDeWebhook: false,
        redisAlcancavel: false
      })
    ).toBeNull();
  });

  it("sem segredo do webhook: avisa que NADA do Stripe chega", () => {
    const aviso = avisoDeConfiguracaoCobranca({ ...saudavel, temSegredoDeWebhook: false });

    expect(aviso).toContain("STRIPE_WEBHOOK_SECRET");
    expect(aviso).toContain("RECUSA");
  });

  /**
   * ⚠️ Esta condição sumiu entre o plano e as tarefas na 1ª redação da spec, e é a mitigação
   * nº 1 do risco declarado: sem Redis a reconciliação não existe, e o sistema volta a
   * depender inteiramente de entrega de webhook — em silêncio, que é o defeito que a feature
   * veio consertar.
   */
  it("Redis inalcançável: avisa que a reconciliação NÃO subiu, e diz o que fazer", () => {
    const aviso = avisoDeConfiguracaoCobranca({ ...saudavel, redisAlcancavel: false });

    expect(aviso).toContain("RECONCILIAÇÃO");
    expect(aviso).toContain("reconciliar");
  });

  it("as duas faltando: avisa as duas, não só a primeira", () => {
    const aviso = avisoDeConfiguracaoCobranca({
      configurada: true,
      temSegredoDeWebhook: false,
      redisAlcancavel: false
    });

    expect(aviso).toContain("STRIPE_WEBHOOK_SECRET");
    expect(aviso).toContain("Redis");
  });

  /**
   * O aviso tem de ser honesto sobre o que NÃO cobre. O incidente que originou a spec — conta
   * sem endpoint cadastrado — passaria por ele com o `STRIPE_WEBHOOK_SECRET` preenchido e tudo
   * verde. Um aviso que deixa a pessoa achar que conferiu tudo é pior que nenhum.
   */
  it("é honesto sobre o que não cobre: aponta o `diagnostico`", () => {
    const aviso = avisoDeConfiguracaoCobranca({ ...saudavel, redisAlcancavel: false });

    expect(aviso).toContain("endpoint");
    expect(aviso).toContain("diagnostico");
  });
});
