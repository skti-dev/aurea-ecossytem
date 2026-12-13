import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import crypto from "crypto";
import { Prisma } from "@prisma/client";

/**
 * Teste HTTP do webhook do Stripe (0005), exercendo a cadeia REAL do Express.
 *
 * É a superfície mais sensível da feature: pública, anônima, e escreve estado de cobrança.
 * O que este arquivo trava:
 *
 * (a) INVARIANTE 3 — sem assinatura válida NÃO SE TOCA NO BANCO, e todo defeito responde o
 *     mesmo 400 (nada de 500 com stack, nada de distinguir malformado de mal-assinado);
 * (b) INVARIANTE 3 — a resposta é sempre idêntica, então um anônimo não extrai informação
 *     nem por diferença de corpo;
 * (c) INVARIANTE 1 — o tenant sai do NOSSO banco; `metadata.tenantId` divergente NÃO escreve;
 * (d) idempotência de verdade (reentrega do Stripe) e guarda de ordem;
 * (e) que uma falha no processamento NÃO engole o evento.
 *
 * A assinatura HMAC é montada aqui com o mesmo algoritmo do Stripe, então a verificação
 * exercitada é a real (`constructEvent`), não um mock dela. O SDK só é mockado no ponto em
 * que ele sairia para a REDE (`subscriptions.retrieve`).
 */
/**
 * ⚠️ As envs entram num bloco IÇADO. `env.ts` valida `process.env` no momento em que é
 * importado, e os imports são avaliados antes do corpo deste arquivo — atribuir lá embaixo
 * chegaria tarde e a cobrança nasceria "não configurada" em todo teste.
 */
const { SEGREDO, prismaMock, retrieveMock, produtoMock } = vi.hoisted(() => {
  const segredo = "whsec_teste_0005";
  process.env.STRIPE_SECRET_KEY = "sk_test_0005";
  process.env.STRIPE_WEBHOOK_SECRET = segredo;

  return {
    SEGREDO: segredo,
    prismaMock: {
      tenant: { findUnique: vi.fn() },
      subscription: { findUnique: vi.fn(), update: vi.fn() },
      planoCatalog: { findUnique: vi.fn(), findMany: vi.fn() },
      stripeWebhookEvent: { create: vi.fn(), update: vi.fn(), delete: vi.fn() }
    },
    retrieveMock: vi.fn(),
    produtoMock: vi.fn()
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { env } from "../../env";
import { obterStripe } from "../../shared/infra/stripe/StripeClient";
import { limparCachePrecos } from "../subscriptions/services/PlanosService";

const app = createApp();
const ROTA = "/webhooks/stripe";

/**
 * Violação de unicidade do Prisma — é o que a reentrega do Stripe provoca ao tentar gravar um
 * `event.id` que já está no ledger. Usa a classe REAL do Prisma para o teste exercitar o mesmo
 * formato de erro que a produção veria, em vez de um dublê que casa com a checagem por
 * construção (o que faria o teste concordar consigo mesmo).
 */
function erroDeUnicidade() {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "5.22.0"
  });
}

/** Assina o corpo como o Stripe assina — a verificação exercitada é a de produção. */
function assinar(corpo: string, segredo = SEGREDO, quando = Math.floor(Date.now() / 1000)) {
  const assinatura = crypto
    .createHmac("sha256", segredo)
    .update(`${quando}.${corpo}`)
    .digest("hex");
  return `t=${quando},v1=${assinatura}`;
}

function enviar(evento: unknown, opcoes: { segredo?: string; header?: string | null } = {}) {
  const corpo = JSON.stringify(evento);
  const req = request(app).post(ROTA).set("Content-Type", "application/json");

  if (opcoes.header !== null) {
    req.set("stripe-signature", opcoes.header ?? assinar(corpo, opcoes.segredo));
  }
  return req.send(corpo);
}

const CUSTOMER = "cus_teste";
const AGORA_S = Math.floor(Date.now() / 1000);

function eventoAssinatura(over: Record<string, unknown> = {}, tipo = "customer.subscription.updated") {
  return {
    id: `evt_${Math.random().toString(36).slice(2)}`,
    type: tipo,
    created: AGORA_S,
    data: {
      object: {
        id: "sub_teste",
        customer: CUSTOMER,
        status: "active",
        cancel_at_period_end: false,
        metadata: { tenantId: "t1", moduleKey: "agendamento" },
        items: {
          data: [
            {
              current_period_end: AGORA_S + 30 * 86400,
              price: { id: "price_standard" }
            }
          ]
        },
        ...over
      }
    }
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1" });
  prismaMock.subscription.findUnique.mockResolvedValue({
    sincronizadoEm: null,
    cobrancaSincronizadaEm: null
  });
  prismaMock.subscription.update.mockResolvedValue({});
  prismaMock.planoCatalog.findUnique.mockResolvedValue({
    moduleKey: "agendamento",
    key: "standard",
    stripePriceId: "price_standard"
  });
  // Segunda volta de `planoDoPreco`: só entra quando o catálogo guarda `prod_…`. Vazia por
  // padrão para os casos normais continuarem valendo o que valiam.
  prismaMock.planoCatalog.findMany.mockResolvedValue([]);
  prismaMock.stripeWebhookEvent.create.mockResolvedValue({});
  prismaMock.stripeWebhookEvent.update.mockResolvedValue({});
  prismaMock.stripeWebhookEvent.delete.mockResolvedValue({});
  retrieveMock.mockReset();
  produtoMock.mockReset();
  vi.spyOn(obterStripe().subscriptions, "retrieve").mockImplementation(retrieveMock);
  vi.spyOn(obterStripe().products, "retrieve").mockImplementation(produtoMock);
  // O cache da tradução `prod_…` → `price_…` é de MÓDULO e sobreviveria entre casos.
  limparCachePrecos();
});

describe("INVARIANTE 3 — nada passa sem assinatura válida", () => {
  it("sem o header `stripe-signature` ⇒ 400 e NENHUMA escrita", async () => {
    const res = await enviar(eventoAssinatura(), { header: null });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ASSINATURA_INVALIDA");
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("assinatura forjada (segredo errado) ⇒ 400 e NENHUMA escrita", async () => {
    const res = await enviar(eventoAssinatura(), { segredo: "whsec_do_atacante" });

    expect(res.status).toBe(400);
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("header sintaticamente lixo ⇒ 400, não 500", async () => {
    const res = await enviar(eventoAssinatura(), { header: "isto-nao-e-uma-assinatura" });
    expect(res.status).toBe(400);
  });

  /**
   * Ajuste A5 do `critique.md`: com Content-Type fora de `application/json` o `express.raw`
   * não age, `req.body` não é `Buffer` e o `constructEvent` estoura. Sem o colapso no mesmo
   * 400, isso viraria 500 com stack no log e passaria a distinguir "malformado" de
   * "mal-assinado" para um anônimo.
   */
  it("corpo que não chega como Buffer (Content-Type errado) ⇒ 400, nunca 500", async () => {
    const corpo = JSON.stringify(eventoAssinatura());
    const res = await request(app)
      .post(ROTA)
      .set("Content-Type", "text/plain")
      .set("stripe-signature", assinar(corpo))
      .send(corpo);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ASSINATURA_INVALIDA");
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
  });

  /**
   * A tolerância de timestamp do `constructEvent` é a defesa contra replay de um corpo antigo
   * capturado. A idempotência por PK é a segunda camada — esta trava a primeira.
   */
  it("corpo antigo reassinado (replay) ⇒ 400", async () => {
    const corpo = JSON.stringify(eventoAssinatura());
    const res = await request(app)
      .post(ROTA)
      .set("Content-Type", "application/json")
      .set("stripe-signature", assinar(corpo, SEGREDO, AGORA_S - 3600))
      .send(corpo);

    expect(res.status).toBe(400);
  });

  /**
   * core/0020 (A3a): a REDE que faltava antes de extrair o verificador. Até aqui nenhum teste
   * afirmava o 503 — um helper que o absorvesse com outro código mudaria o Billing em silêncio.
   * O `env` é lido na hora da chamada (`verificarAssinatura`), então dá para mutar o campo aqui.
   */
  it("sem STRIPE_WEBHOOK_SECRET ⇒ 503 COBRANCA_INDISPONIVEL e NENHUMA escrita", async () => {
    const original = env.STRIPE_WEBHOOK_SECRET;
    env.STRIPE_WEBHOOK_SECRET = undefined;
    try {
      const res = await enviar(eventoAssinatura());

      expect(res.status).toBe(503);
      expect(res.body.code).toBe("COBRANCA_INDISPONIVEL");
      expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    } finally {
      env.STRIPE_WEBHOOK_SECRET = original;
    }
  });
});

/**
 * core/0020 (T5b / spec 16b) — evento de CONTA CONECTADA não é do Billing.
 *
 * No dev, `stripe listen --forward-connect-to` assina os dois fluxos com o MESMO segredo, então
 * um evento Connect chega aqui com assinatura válida. Ele é descartado logo depois da assinatura
 * e ANTES de reivindicar: não grava linha em `stripe_webhook_events` (a 0013 usa a última linha
 * como sinal de saúde do Billing) e não chega ao processador.
 */
describe("0020 — evento de conta conectada é ignorado pelo Billing", () => {
  it("assinado, com `account` ⇒ 200 igual, sem ledger e sem tocar em tenant/assinatura", async () => {
    const res = await enviar({ ...eventoAssinatura(), account: "acct_de_um_lojista" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ recebido: true });
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    expect(prismaMock.tenant.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it("evento da PRÓPRIA plataforma (sem `account`) continua sendo processado", async () => {
    const res = await enviar(eventoAssinatura());

    expect(res.status).toBe(200);
    expect(prismaMock.stripeWebhookEvent.create).toHaveBeenCalledTimes(1);
  });
});

describe("INVARIANTE 3 — exposição mínima", () => {
  it("evento aplicado e customer DESCONHECIDO devolvem exatamente o mesmo corpo", async () => {
    const aplicado = await enviar(eventoAssinatura());

    prismaMock.tenant.findUnique.mockResolvedValue(null);
    const desconhecido = await enviar(eventoAssinatura());

    expect(aplicado.status).toBe(200);
    expect(desconhecido.status).toBe(200);
    expect(aplicado.body).toEqual({ recebido: true });
    expect(desconhecido.body).toEqual(aplicado.body);
  });

  it("evento de tipo não tratado ⇒ 200 (para o Stripe parar de reentregar)", async () => {
    const res = await enviar({
      id: "evt_desconhecido",
      type: "customer.discount.created",
      created: AGORA_S,
      data: { object: {} }
    });

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { resultado: "ignorado", tenantId: null } })
    );
  });
});

describe("INVARIANTE 1 — o tenant sai do NOSSO banco", () => {
  it("resolve o tenant por `stripeCustomerId`, não pelo que o corpo afirma", async () => {
    await enviar(eventoAssinatura());

    expect(prismaMock.tenant.findUnique).toHaveBeenCalledWith({
      where: { stripeCustomerId: CUSTOMER },
      select: { id: true }
    });
  });

  it("`metadata.tenantId` DIVERGENTE não escreve nada", async () => {
    const res = await enviar(
      eventoAssinatura({ metadata: { tenantId: "outro-tenant", moduleKey: "agendamento" } })
    );

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { resultado: "tenant_divergente", tenantId: "t1" }
      })
    );
  });

  it("escreve pela PK composta (tenantId, moduleKey), nunca pelo id da assinatura", async () => {
    await enviar(eventoAssinatura());

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId_moduleKey: { tenantId: "t1", moduleKey: "agendamento" } }
      })
    );
  });

  it("customer desconhecido não cria nem atualiza assinatura nenhuma", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(null);

    const res = await enviar(eventoAssinatura());

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });
});

describe("Idempotência e ordem", () => {
  it("reentrega do MESMO event.id não produz efeito duas vezes", async () => {
    const evento = eventoAssinatura();

    await enviar(evento);
    expect(prismaMock.subscription.update).toHaveBeenCalledTimes(1);

    // Na reentrega, a PK do ledger já existe: o Prisma devolve P2002.
    prismaMock.stripeWebhookEvent.create.mockRejectedValueOnce(erroDeUnicidade());
    const reentrega = await enviar(evento);

    expect(reentrega.status).toBe(200);
    expect(reentrega.body).toEqual({ recebido: true });
    expect(prismaMock.subscription.update).toHaveBeenCalledTimes(1);
  });

  it("evento mais VELHO que o último aplicado é ignorado (não ressuscita cancelamento)", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      sincronizadoEm: new Date((AGORA_S + 600) * 1000),
      cobrancaSincronizadaEm: null
    });

    const res = await enviar(eventoAssinatura());

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { resultado: "fora_de_ordem", tenantId: "t1" } })
    );
  });

  /**
   * O oposto do teste de idempotência, e igualmente importante: se o processamento FALHA, a
   * reivindicação tem que ser devolvida. Senão a reentrega do Stripe veria a linha no ledger,
   * concluiria "já processei" e engoliria o evento para sempre — e se ele fosse o
   * `checkout.session.completed`, o lojista teria pagado sem nunca ser liberado.
   */
  it("falha no processamento DEVOLVE a reivindicação, para a reentrega poder tentar de novo", async () => {
    prismaMock.subscription.update.mockRejectedValueOnce(new Error("banco fora do ar"));

    const evento = eventoAssinatura();
    const res = await enviar(evento);

    expect(res.status).toBe(500);
    expect(prismaMock.stripeWebhookEvent.delete).toHaveBeenCalledWith({
      where: { id: evento.id }
    });
  });
});

/**
 * 0013 — os três comportamentos de `daAssinatura` que esta suíte NÃO cobria.
 *
 * Por que eles chegam agora, e não com a 0005: a 0013 extrai o caminho de escrita de
 * `ProcessarEventoStripeService.daAssinatura` para um serviço compartilhado com a
 * ressincronização, e o dispositivo de falsificação da extração é *"este arquivo não é editado
 * e continua verde"*. Só que, do jeito que a suíte estava, os três comportamentos abaixo podiam
 * **sumir na extração sem um único teste ficar vermelho** — o dispositivo não provava nada.
 *
 * Eles entram ANTES da extração, contra o código atual, de propósito. Depois disto o arquivo
 * não é mais tocado.
 */
describe("Contrato de `daAssinatura` (o que a extração da 0013 não pode perder)", () => {
  /**
   * O tenant existe mas a linha `Subscription` do módulo não. Não é 500 nem escrita cega: é
   * `sem_tenant` no ledger. Antes deste caso, nenhum ponto da suíte punha
   * `subscription.findUnique` em `null` — apagar o ramo inteiro manteria tudo verde.
   */
  it("sem linha `Subscription` para o módulo ⇒ `sem_tenant`, e NÃO escreve", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await enviar(eventoAssinatura());

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { resultado: "sem_tenant", tenantId: "t1" } })
    );
  });

  /**
   * ⚠️ O campo de que a ressincronização da 0013 depende para achar a assinatura sem precisar
   * listar o customer. A suíte não tinha **nenhuma** asserção sobre ele: perder esta escrita
   * deixaria o webhook aparentemente correto e a fatia A sem o fio que ela puxa.
   */
  it("grava o `stripeSubscriptionId` — é por ele que a ressincronização acha a assinatura", async () => {
    await enviar(eventoAssinatura({ id: "sub_do_evento" }));

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ stripeSubscriptionId: "sub_do_evento" })
      })
    );
  });

  /**
   * O VALOR do carimbo de ordem, não só o ramo que ele governa. A suíte testava
   * `fora_de_ordem` (o efeito) e nunca afirmava o que era gravado — então trocar
   * `event.created` por `new Date()` passaria batido. E essa troca é exatamente a armadilha
   * que a 0013 teve de evitar ao escolher o carimbo da ressincronização: `event.created` é o
   * relógio do STRIPE, em segundos, e é contra ele que `foraDeOrdem` compara.
   */
  it("carimba `sincronizadoEm` com o `event.created` do STRIPE, em segundos", async () => {
    const evento = eventoAssinatura();

    await enviar(evento);

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sincronizadoEm: new Date(evento.created * 1000)
        })
      })
    );
  });
});

/**
 * 0013 — o `sub_…` já pertence a OUTRA linha.
 *
 * ⚠️ Acrescentado DEPOIS da extração, e de propósito: é comportamento novo, não a prova de que
 * a extração preservou o antigo (essa está no bloco acima, escrito antes dela).
 *
 * Até aqui o `P2002` do `@unique` global subia até o router, que devolvia a reivindicação do
 * ledger e propagava ⇒ 500 ⇒ o Stripe reentrega ⇒ 500 de novo, em laço, e o evento nunca chega
 * a ser registrado. Reentregar não resolveria: não é falha transitória, é um casamento errado
 * que exige gente. Então vira desfecho nomeado no ledger — que é justamente onde alguém
 * conseguiria vê-lo.
 */
describe("Colisão do `stripeSubscriptionId` (0013)", () => {
  it("`P2002` no `sub_` ⇒ 200 e desfecho no ledger, nunca 500 em laço", async () => {
    prismaMock.subscription.update.mockRejectedValueOnce(
      Object.assign(erroDeUnicidade(), { meta: { target: ["stripeSubscriptionId"] } })
    );

    const res = await enviar(eventoAssinatura());

    expect(res.status).toBe(200);
    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { resultado: "sub_de_outra_linha", tenantId: "t1" }
      })
    );
    // A reivindicação NÃO é devolvida: o evento foi processado até uma conclusão, e
    // reentregá-lo só repetiria a mesma colisão.
    expect(prismaMock.stripeWebhookEvent.delete).not.toHaveBeenCalled();
  });
});

describe("Efeito dos eventos sobre a assinatura", () => {
  it("checkout concluído: busca a assinatura na API e promove para `ativa`", async () => {
    retrieveMock.mockResolvedValue({
      id: "sub_teste",
      customer: CUSTOMER,
      status: "active",
      cancel_at_period_end: false,
      metadata: { tenantId: "t1", moduleKey: "agendamento" },
      items: {
        data: [{ current_period_end: AGORA_S + 30 * 86400, price: { id: "price_standard" } }]
      }
    });

    const res = await enviar({
      id: "evt_checkout",
      type: "checkout.session.completed",
      created: AGORA_S,
      data: { object: { mode: "subscription", subscription: "sub_teste", customer: CUSTOMER } }
    });

    expect(res.status).toBe(200);
    expect(retrieveMock).toHaveBeenCalledWith("sub_teste");
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ativa" }) })
    );
  });

  /**
   * ⚠️ Nesta versão da API o `current_period_end` vive nos ITENS, não na assinatura. Ler do
   * lugar errado devolveria `undefined` em silêncio — e como `fimDoPeriodo` é o TETO do acesso
   * pago e a ÂNCORA da carve-out, os dois seriam desligados sem nenhum erro aparecer.
   */
  it("lê o fim do período dos ITENS da assinatura", async () => {
    const fim = AGORA_S + 30 * 86400;
    await enviar(
      eventoAssinatura({
        items: { data: [{ current_period_end: fim, price: { id: "price_standard" } }] }
      })
    );

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fimDoPeriodo: new Date(fim * 1000) })
      })
    );
  });

  it("`past_due` MANTÉM o acesso — quem retenta é o Stripe (o teto do período já limita)", async () => {
    await enviar(eventoAssinatura({ status: "past_due" }));

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ativa" }) })
    );
  });

  it("cancelamento agendado mantém `ativa` e marca a data do corte", async () => {
    await enviar(eventoAssinatura({ cancel_at_period_end: true }));

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "ativa", cancelaNoFimDoPeriodo: true })
      })
    );
  });

  /** `fimDoPeriodo` é preservado no cancelamento: é a ÂNCORA da carve-out de 90 dias. */
  it("assinatura deletada ⇒ `cancelada`, PRESERVANDO o fim do período", async () => {
    const fim = AGORA_S - 86400;
    await enviar(
      eventoAssinatura(
        {
          status: "canceled",
          items: { data: [{ current_period_end: fim, price: { id: "price_standard" } }] }
        },
        "customer.subscription.deleted"
      )
    );

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "cancelada",
          fimDoPeriodo: new Date(fim * 1000)
        })
      })
    );
  });

  it("status desconhecido do Stripe NÃO mexe no acesso (fail-safe para o lojista)", async () => {
    await enviar(eventoAssinatura({ status: "algo_novo_do_stripe" }));

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados).not.toHaveProperty("status");
    expect(dados).toHaveProperty("fimDoPeriodo");
  });

  it("falha de cobrança marca o aviso e NÃO toca no status", async () => {
    await enviar({
      id: "evt_falha",
      type: "invoice.payment_failed",
      created: AGORA_S,
      data: { object: { customer: CUSTOMER } }
    });

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados.pagamentoPendente).toBe(true);
    expect(dados).not.toHaveProperty("status");
  });

  it("fatura paga limpa o aviso", async () => {
    await enviar({
      id: "evt_paga",
      type: "invoice.paid",
      created: AGORA_S,
      data: { object: { customer: CUSTOMER } }
    });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ pagamentoPendente: false })
      })
    );
  });

  /**
   * As duas trilhas de carimbo são independentes de propósito: um `subscription.updated`
   * recente não pode fazer um `invoice.paid` legítimo parecer fora de ordem.
   */
  it("a trilha de fatura não é bloqueada pelo carimbo da trilha de assinatura", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      sincronizadoEm: new Date((AGORA_S + 600) * 1000),
      cobrancaSincronizadaEm: null
    });

    await enviar({
      id: "evt_paga_2",
      type: "invoice.paid",
      created: AGORA_S,
      data: { object: { customer: CUSTOMER } }
    });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ pagamentoPendente: false })
      })
    );
  });
});

/**
 * O plano vem do PREÇO, não do metadata da compra (0005).
 *
 * É o que faz upgrade/downgrade feito no PORTAL do Stripe chegar até nós — decisão do Augusto,
 * 2026-08-18: a troca de plano acontece lá, não em tela nossa. O evento carrega `price_…`, e o
 * metadata continuaria congelado no plano da compra original.
 */
describe("Plano derivado do preço do Stripe (0005)", () => {
  it("traduz o `price_…` do evento para o nosso plano", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue({
      moduleKey: "agendamento",
      key: "premium",
      stripePriceId: "price_premium"
    });

    await enviar(
      eventoAssinatura({
        items: {
          data: [{ current_period_end: AGORA_S + 86400, price: { id: "price_premium" } }]
        }
      })
    );

    expect(prismaMock.planoCatalog.findUnique).toHaveBeenCalledWith({
      where: { stripePriceId: "price_premium" }
    });
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ planoKey: "premium" }) })
    );
  });

  /**
   * O upgrade no portal chega como `subscription.updated` com preço novo. Se lêssemos o plano
   * do metadata, o lojista pagaria premium e continuaríamos achando que é básico — inclusive
   * nas travas por plano, quando existirem.
   */
  it("upgrade no portal muda o plano, mesmo com o metadata da compra original", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue({
      moduleKey: "agendamento",
      key: "premium",
      stripePriceId: "price_premium"
    });

    await enviar(
      eventoAssinatura({
        // metadata congelado no que foi comprado lá atrás
        metadata: { tenantId: "t1", moduleKey: "agendamento", planoKey: "basico" },
        items: {
          data: [{ current_period_end: AGORA_S + 86400, price: { id: "price_premium" } }]
        }
      })
    );

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ planoKey: "premium" }) })
    );
  });

  /**
   * Preço que não está no nosso catálogo (apagado, ou de outro módulo): NÃO mexe no plano.
   * Rebaixar um lojista pagante por um dado que nós deixamos de cadastrar seria pior do que
   * manter o que estava.
   */
  it("preço desconhecido NÃO mexe no plano", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue(null);

    await enviar(eventoAssinatura());

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados).not.toHaveProperty("planoKey");
    expect(dados).toHaveProperty("status", "ativa");
  });

  /**
   * core/0039, D4: o plano só muda com a assinatura VALENDO. `incomplete` é o checkout começado
   * e não pago (ex.: 3DS abandonado na tolerância do teste) — gravar o Premium aqui daria o
   * recurso de plano sem fatura paga.
   */
  it("checkout não pago (`incomplete`) com preço Premium NÃO muda o plano (core/0039)", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue({
      moduleKey: "agendamento",
      key: "premium",
      stripePriceId: "price_premium"
    });

    await enviar(
      eventoAssinatura(
        {
          status: "incomplete",
          items: {
            data: [{ current_period_end: AGORA_S + 86400, price: { id: "price_premium" } }]
          }
        },
        "customer.subscription.created"
      )
    );

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados).not.toHaveProperty("planoKey");
    // E o status segue intocado, como sempre foi (`incomplete → null`).
    expect(dados).not.toHaveProperty("status");
    expect(prismaMock.planoCatalog.findUnique).not.toHaveBeenCalled();
  });

  it.each(["active", "trialing", "past_due"])(
    "assinatura `%s` com preço Premium grava o plano (core/0039)",
    async (status) => {
      prismaMock.planoCatalog.findUnique.mockResolvedValue({
        moduleKey: "agendamento",
        key: "premium",
        stripePriceId: "price_premium"
      });

      await enviar(
        eventoAssinatura({
          status,
          items: {
            data: [{ current_period_end: AGORA_S + 86400, price: { id: "price_premium" } }]
          }
        })
      );

      expect(prismaMock.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ planoKey: "premium" }) })
      );
    }
  );

  it("status desconhecido do Stripe não grava plano (core/0039)", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue({
      moduleKey: "agendamento",
      key: "premium",
      stripePriceId: "price_premium"
    });

    await enviar(
      eventoAssinatura({
        status: "algo_novo",
        items: {
          data: [{ current_period_end: AGORA_S + 86400, price: { id: "price_premium" } }]
        }
      })
    );

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados).not.toHaveProperty("planoKey");
  });

  it("preço de OUTRO módulo não vira plano deste", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue({
      moduleKey: "outro-modulo",
      key: "premium",
      stripePriceId: "price_standard"
    });

    await enviar(eventoAssinatura());

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados).not.toHaveProperty("planoKey");
  });

  /**
   * Cancelamento pelo Customer Portal.
   *
   * ⚠️ Caso REAL observado contra a conta de teste (2026-08-18): na versão `2026-07-29.dahlia`
   * o portal grava a data em `cancel_at` e deixa `cancel_at_period_end` em **false**. Lendo só
   * o campo óbvio, o painel jurava "assinatura ativa, funcionando normalmente" para quem
   * tinha acabado de cancelar — e nunca dizia até que dia o acesso ia.
   */
  it("cancelamento pelo portal (`cancel_at`, sem `cancel_at_period_end`) é reconhecido", async () => {
    await enviar(
      eventoAssinatura({
        cancel_at_period_end: false,
        cancel_at: AGORA_S + 30 * 86400,
        items: {
          data: [{ current_period_end: AGORA_S + 30 * 86400, price: { id: "price_standard" } }]
        }
      })
    );

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cancelaNoFimDoPeriodo: true,
          fimDoPeriodo: new Date((AGORA_S + 30 * 86400) * 1000),
          // Continua ATIVA: o lojista pagou o ciclo e usa até o fim dele.
          status: "ativa"
        })
      })
    );
  });

  it("`cancel_at_period_end` sozinho continua valendo (contas em versão antiga)", async () => {
    await enviar(eventoAssinatura({ cancel_at_period_end: true }));

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ cancelaNoFimDoPeriodo: true })
      })
    );
  });

  it("sem cancelamento nenhum, o campo fica false", async () => {
    await enviar(eventoAssinatura());

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ cancelaNoFimDoPeriodo: false })
      })
    );
  });

  /**
   * Cancelamento marcado para ANTES do fim do ciclo pago. `fimDoPeriodo` é ao mesmo tempo o
   * teto do acesso (ajuste A1) e a âncora da carve-out — apontar para a data mais longe daria
   * acesso a mais e ligaria os 90 dias da carve-out no dia errado.
   */
  it("cancelamento no meio do período: o fim é a data do cancelamento, não a do ciclo", async () => {
    await enviar(
      eventoAssinatura({
        cancel_at: AGORA_S + 10 * 86400,
        items: {
          data: [{ current_period_end: AGORA_S + 30 * 86400, price: { id: "price_standard" } }]
        }
      })
    );

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fimDoPeriodo: new Date((AGORA_S + 10 * 86400) * 1000)
        })
      })
    );
  });

  /**
   * Catálogo configurado com o id do PRODUTO (`prod_…`) em vez do preço.
   *
   * O evento do Stripe sempre traz `price_…`, então a busca direta não acha nada. Sem a
   * segunda volta, quem configurou assim conseguiria VENDER (a vitrine resolve o produto) e
   * nunca saberia qual plano foi comprado — o lojista pagaria premium e continuaríamos
   * achando que ele é básico, inclusive nas travas por plano quando existirem.
   */
  it("catálogo com `prod_…`: resolve o produto e grava o plano certo", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue(null);
    prismaMock.planoCatalog.findMany.mockResolvedValue([
      { moduleKey: "agendamento", key: "premium", stripePriceId: "prod_premium" }
    ]);
    produtoMock.mockResolvedValue({ default_price: "price_standard" });

    await enviar(eventoAssinatura());

    expect(produtoMock).toHaveBeenCalledWith("prod_premium");
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ planoKey: "premium" }) })
    );
  });

  it("com `price_…` no catálogo, NÃO gasta uma volta no Stripe", async () => {
    await enviar(eventoAssinatura());

    expect(produtoMock).not.toHaveBeenCalled();
  });

  /**
   * A segunda volta consulta SÓ o banco. Usar `PRECO_POR_ENV` aqui deixaria um ambiente mal
   * configurado (env apontando para o produto errado) mapear um preço para o plano errado —
   * e o efeito seria rebaixar ou promover um lojista pagante em silêncio.
   */
  it("nenhuma linha do catálogo bate ⇒ não mexe no plano", async () => {
    prismaMock.planoCatalog.findUnique.mockResolvedValue(null);
    prismaMock.planoCatalog.findMany.mockResolvedValue([
      { moduleKey: "agendamento", key: "premium", stripePriceId: "prod_outro" }
    ]);
    produtoMock.mockResolvedValue({ default_price: "price_de_outra_coisa" });

    await enviar(eventoAssinatura());

    const dados = prismaMock.subscription.update.mock.calls[0]![0].data;
    expect(dados).not.toHaveProperty("planoKey");
    expect(dados).toHaveProperty("status", "ativa");
  });
});

// ---------------------------------------------------------------------------

describe("core/0035 — contestação (charge.dispute.created) e alertas de recusa", () => {
  const alertaMock = { execute: vi.fn(), executeAguardando: vi.fn() };
  const cobrancaMock = vi.fn();

  beforeEach(async () => {
    const { AlertarOperacaoService } = await import("../../shared/infra/alertas/AlertarOperacaoService");
    container.registerInstance(AlertarOperacaoService, alertaMock as never);
    alertaMock.execute.mockReset();
    alertaMock.executeAguardando.mockReset().mockResolvedValue(undefined);
    cobrancaMock.mockReset().mockResolvedValue({ id: "ch_1", customer: CUSTOMER });
    vi.spyOn(obterStripe().charges, "retrieve").mockImplementation(cobrancaMock);
    prismaMock.tenant.findUnique.mockImplementation(async (args: { where: Record<string, string> }) =>
      args.where.stripeCustomerId ? { id: "t1" } : { slug: "barbearia-do-ze" }
    );
  });

  function eventoDisputa(over: Record<string, unknown> = {}) {
    return {
      id: `evt_${Math.random().toString(36).slice(2)}`,
      type: "charge.dispute.created",
      created: AGORA_S,
      data: {
        object: {
          id: "dp_1",
          charge: "ch_1",
          amount: 4990,
          currency: "brl",
          reason: "fraudulent",
          status: "needs_response",
          evidence_details: { due_by: AGORA_S + 7 * 86400 },
          ...over
        }
      }
    };
  }

  it("relê a COBRANÇA, acha o tenant pelo customer no NOSSO banco e grava `contestacao`", async () => {
    const res = await enviar(eventoDisputa());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ recebido: true });
    expect(cobrancaMock).toHaveBeenCalledWith("ch_1");
    expect(prismaMock.tenant.findUnique).toHaveBeenCalledWith({
      where: { stripeCustomerId: CUSTOMER },
      select: { id: true }
    });
    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { resultado: "contestacao", tenantId: "t1" } })
    );
  });

  it("alerta AGUARDADO, com chave pelo id da disputa e sem o nome do estabelecimento (I3)", async () => {
    await enviar(eventoDisputa());

    expect(alertaMock.executeAguardando).toHaveBeenCalledTimes(1);
    const alerta = alertaMock.executeAguardando.mock.calls[0]![0];
    expect(alerta.chave).toBe("contestacao:dp_1");
    const corpo = alerta.linhas.join("\n");
    expect(corpo).toContain("barbearia-do-ze");
    expect(corpo).toContain("49.90 BRL");
    expect(corpo).toContain("fraudulent");
    expect(corpo).toContain("https://dashboard.stripe.com/disputes/dp_1");
  });

  it("não corta acesso nem mexe na assinatura (D8)", async () => {
    await enviar(eventoDisputa());

    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("customer sem tenant nosso ⇒ `sem_tenant`, e alerta do mesmo jeito", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(null);

    await enviar(eventoDisputa());

    expect(prismaMock.stripeWebhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { resultado: "sem_tenant", tenantId: null } })
    );
    expect(alertaMock.executeAguardando).toHaveBeenCalled();
  });

  it("falha do ALERTA ⇒ 500 e a reivindicação devolvida (o Stripe reentrega)", async () => {
    alertaMock.executeAguardando.mockRejectedValue(new Error("SES fora"));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await enviar(eventoDisputa());

    expect(res.status).toBe(500);
    expect(prismaMock.stripeWebhookEvent.delete).toHaveBeenCalled();
    erro.mockRestore();
  });

  it("falha ao reler a cobrança ⇒ 500 e a reivindicação devolvida", async () => {
    cobrancaMock.mockRejectedValue(new Error("stripe fora"));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await enviar(eventoDisputa());

    expect(res.status).toBe(500);
    expect(prismaMock.stripeWebhookEvent.delete).toHaveBeenCalled();
    expect(alertaMock.executeAguardando).not.toHaveBeenCalled();
    erro.mockRestore();
  });

  it("disputa de CONTA CONECTADA é descartada antes de tudo (não é do Billing)", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});

    await enviar({ ...eventoDisputa(), account: "acct_lojista" });

    expect(cobrancaMock).not.toHaveBeenCalled();
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    aviso.mockRestore();
  });

  it("recusa por `tenant_divergente` alerta a operação (destacado)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1" });

    await enviar(eventoAssinatura({ metadata: { tenantId: "outro-tenant", moduleKey: "agendamento" } }));

    expect(alertaMock.execute).toHaveBeenCalledWith(
      expect.objectContaining({ chave: "webhook:tenant_divergente:t1" })
    );
  });

  it("evento aplicado normalmente NÃO alerta", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1" });

    await enviar(eventoAssinatura());

    expect(alertaMock.execute).not.toHaveBeenCalled();
    expect(alertaMock.executeAguardando).not.toHaveBeenCalled();
  });
});
