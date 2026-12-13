import { describe, expect, it } from "vitest";
import { erroPermanente, OPCOES_PADRAO } from "./retry";

/**
 * A primeira suíte do `apps/agendar` (0018).
 *
 * O ponto do arquivo **não** é cobrir uma função de quatro linhas — é travar as duas decisões
 * que a 0018 tem, e que uma implementação plausível erraria em silêncio:
 *
 * 1. **a decisão é por status, não por `code`** — senão o erro de rede, que não tem nem um nem
 *    outro, deixaria de re-tentar junto com o `404`;
 * 2. 🔴 **`erroPermanente` governa o `retry`, e SÓ o `retry`** — os quatro gatilhos de refetch
 *    ficam no default. Foi o NO-GO da invariante 2 no `invariantes-guard.md`, e os testes de
 *    `OPCOES_PADRAO` abaixo existem para que ele não volte sem ninguém notar.
 */

/** Erro do axios como ele chega na tela: veredito do servidor, com status e `code`. */
function erroApi(status: number, code: string) {
  return { response: { status, data: { code } } };
}

/** Erro sem resposta nenhuma — offline, DNS fora, túnel caído. */
function erroDeRede() {
  return Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
}

describe("erroPermanente", () => {
  describe("veredito do servidor (4xx) ⇒ permanente, não re-tenta", () => {
    it("`404 TENANT_NOT_FOUND` — o link do estabelecimento suspenso, que é a origem da spec", () => {
      expect(erroPermanente(erroApi(404, "TENANT_NOT_FOUND"))).toBe(true);
    });

    // ⚠️ Nomeado porque é o RISCO 1 do plano: o `402` não pode virar tela morta. Ele é
    // permanente para efeito de RE-TENTATIVA (re-pedir agora devolve `402` de novo), e
    // continua se curando pelo refetch e pelo botão do `AgendamentoIndisponivel` — o servidor
    // o recalcula a cada request (`EntitlementsService.ts:96-103`).
    it("`402 ENTITLEMENT_REQUIRED` — assinatura vencida", () => {
      expect(erroPermanente(erroApi(402, "ENTITLEMENT_REQUIRED"))).toBe(true);
    });

    it("`400 VALIDATION_ERROR` — o único permanente de verdade para uma entrada fixa", () => {
      expect(erroPermanente(erroApi(400, "VALIDATION_ERROR"))).toBe(true);
    });

    // O único 4xx transitório alcançável por QUERY (a janela de 60s rola sozinha) — e é
    // justamente o que menos deve ser re-tentado automaticamente: re-tentar um 429 alimenta o
    // limite que o produziu.
    it("`429 RATE_LIMITED` — cota de leitura estourada", () => {
      expect(erroPermanente(erroApi(429, "RATE_LIMITED"))).toBe(true);
    });
  });

  describe("falha do servidor ou da rede ⇒ transitório, re-tenta", () => {
    it("`500` — erro interno", () => {
      expect(erroPermanente(erroApi(500, "INTERNAL_ERROR"))).toBe(false);
    });

    it("`503` — indisponível", () => {
      expect(erroPermanente(erroApi(503, "SERVICE_UNAVAILABLE"))).toBe(false);
    });

    // 🔴 É o caso que uma implementação por `code` erraria EM SILÊNCIO: sem `response` não há
    // status nem `code`, então uma lista de códigos permanentes leria `undefined` dos dois
    // lados e não teria como separar "o servidor disse não" de "a resposta nem chegou".
    it("erro de rede (objeto sem `response`) — offline, DNS fora, túnel caído", () => {
      expect(erroPermanente(erroDeRede())).toBe(false);
    });

    it("`undefined` e `null` não explodem e contam como transitórios", () => {
      expect(erroPermanente(undefined)).toBe(false);
      expect(erroPermanente(null)).toBe(false);
    });
  });
});

describe("OPCOES_PADRAO — o que o QueryClient recebe", () => {
  describe("queries", () => {
    const retry = OPCOES_PADRAO.queries.retry;

    it("não re-tenta erro permanente, já na primeira falha", () => {
      expect(retry(0, erroApi(404, "TENANT_NOT_FOUND"))).toBe(false);
      expect(retry(0, erroApi(402, "ENTITLEMENT_REQUIRED"))).toBe(false);
    });

    it("re-tenta o transitório até o teto de 2, e para lá", () => {
      expect(retry(0, erroDeRede())).toBe(true);
      expect(retry(1, erroApi(500, "INTERNAL_ERROR"))).toBe(true);
      expect(retry(2, erroApi(500, "INTERNAL_ERROR"))).toBe(false);
    });

    /**
     * 🔴 O teste que trava o ESCOPO do predicado, e o motivo de ele existir está no
     * `invariantes-guard.md`: `402`, `404` e `429` são recalculados pelo **servidor** sozinho —
     * o lojista paga, a SeabraTech reativa o tenant, a janela de 60s rola. Congelar os gatilhos
     * de refetch troca o spinner eterno por uma **tela morta eterna**, da qual só se sai com F5.
     *
     * ⚠️ `retryOnMount: false` é o pior deles: `queryObserver.js:444-448` — query em erro **sem
     * `data`** nunca mais busca no mount. Congelamento definitivo, não adiamento.
     */
    it("define `retry` e MAIS NADA — o predicado tem um consumidor só", () => {
      expect(Object.keys(OPCOES_PADRAO.queries)).toEqual(["retry"]);
    });

    it.each([
      ["refetchOnWindowFocus", "voltar o foco depois de pagar cura o 402 sozinho"],
      ["refetchOnReconnect", "o celular sai do sono e reconecta"],
      ["refetchOnMount", "trocar de rota remonta a query"],
      ["retryOnMount", "PROIBIDO: em erro sem `data`, nunca mais busca"]
    ])("`%s` fica no default — %s", (chave) => {
      expect(OPCOES_PADRAO.queries).not.toHaveProperty(chave);
    });
  });

  describe("mutations", () => {
    /**
     * `criarHold` e `confirmarReserva` são POST não-idempotente. O dano decisivo é no
     * `confirmar`: re-tentar um confirm que deu certo cai em `HOLD_EXPIRADO`, a tela diz "o
     * tempo para confirmar expirou" com a reserva **já confirmada**, e o `navigate` nunca roda —
     * o consumidor perde o link da própria reserva.
     *
     * ⚠️ `0` já é o default da biblioteca (`mutation.js:83`). O risco não é o valor mudar: é a
     * política das `queries` ser arrastada para cá por descuido de escrita.
     */
    it("`retry: 0` — explícito, e continua 0", () => {
      expect(OPCOES_PADRAO.mutations.retry).toBe(0);
    });

    it("não herda o predicado das queries", () => {
      expect(typeof OPCOES_PADRAO.mutations.retry).not.toBe("function");
    });
  });
});
