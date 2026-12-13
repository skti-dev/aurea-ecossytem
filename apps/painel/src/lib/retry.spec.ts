import { describe, expect, it } from "vitest";
import { erroPermanente, OPCOES_PADRAO } from "./retry";
import { RespostaDeOutraSessao } from "./sessao";

/**
 * A primeira suíte do `apps/painel` (core/0011) — a 6ª do monorepo.
 *
 * O ponto do arquivo **não** é cobrir uma função de quatro linhas — é travar as duas decisões
 * que uma implementação plausível erraria em silêncio:
 *
 * 1. **a decisão é por status, não por `code`** — senão o erro de rede, que não tem nem um nem
 *    outro, deixaria de re-tentar junto com o `401`;
 * 2. 🔴 **`erroPermanente` governa o `retry`, e SÓ o `retry`** — os quatro gatilhos de refetch
 *    ficam no default. Foi o NO-GO da invariante 2 na 0018, e os testes de `OPCOES_PADRAO`
 *    abaixo existem para que ele não volte sem ninguém notar.
 */

/** Erro do axios como ele chega na tela: veredito do servidor, com status e `code`. */
function erroApi(status: number, code: string) {
  return { response: { status, data: { code } } };
}

/** Erro sem resposta nenhuma — offline, DNS fora, túnel caído, api no chão. */
function erroDeRede() {
  return Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
}

describe("erroPermanente", () => {
  describe("veredito do servidor (4xx) ⇒ permanente, não re-tenta", () => {
    // ⚠️ Os dois `401` são o CASO MOTIVADOR do painel, e por isso vêm primeiro e nomeados.
    // Diferente do `agendar`, onde o caso é o `404` do link suspenso: aqui `402` e
    // `404 TENANT_NOT_FOUND` já são desviados por `api.ts:38-46,60-66` antes de o retry importar.
    it("`401 UNAUTHENTICATED` — a sessão venceu com a aba aberta", () => {
      expect(erroPermanente(erroApi(401, "UNAUTHENTICATED"))).toBe(true);
    });

    // O código que a 0007 criou para o painel poder explicar a troca de senha em outro aparelho.
    // Re-tentar com o mesmo cookie devolve o mesmo veredito — a resposta é função do cookie e da
    // linha do banco, e não existe refresh token no painel.
    it("`401 SESSAO_REVOGADA` — senha trocada em outro aparelho", () => {
      expect(erroPermanente(erroApi(401, "SESSAO_REVOGADA"))).toBe(true);
    });

    // O segundo grupo que sobra no painel: o interceptor DELIBERADAMENTE não pega 404 de recurso
    // (`api.ts:62-64` reage só ao par 404 + TENANT_NOT_FOUND). Apagado em outra aba não volta.
    it("`404 RESERVA_NOT_FOUND` — recurso apagado em outra aba", () => {
      expect(erroPermanente(erroApi(404, "RESERVA_NOT_FOUND"))).toBe(true);
    });

    // Permanente para efeito de RE-TENTATIVA (re-pedir agora devolve 402 de novo), e continua se
    // curando pelo refetch — o servidor o recalcula a cada request
    // (`EntitlementsService.ts:96-103`). É a distinção que o teste de escopo abaixo protege.
    it("`402 ENTITLEMENT_REQUIRED` — assinatura vencida", () => {
      expect(erroPermanente(erroApi(402, "ENTITLEMENT_REQUIRED"))).toBe(true);
    });

    it("`400 VALIDATION_ERROR` — o único permanente de verdade para uma entrada fixa", () => {
      expect(erroPermanente(erroApi(400, "VALIDATION_ERROR"))).toBe(true);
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
    // status nem `code`, então uma lista de códigos permanentes leria `undefined` dos dois lados
    // e não teria como separar "o servidor disse não" de "a resposta nem chegou".
    it("erro de rede (objeto sem `response`) — offline, DNS fora, túnel caído", () => {
      expect(erroPermanente(erroDeRede())).toBe(false);
    });

    it("`undefined` e `null` não explodem e contam como transitórios", () => {
      expect(erroPermanente(undefined)).toBe(false);
      expect(erroPermanente(null)).toBe(false);
    });
  });

  // core/0014 (D6): o erro da época também não tem `response` — sem este ramo ele cairia no de
  // rede, re-tentaria com o cookie da sessão NOVA e traria o dado dela para uma query velha.
  it("resposta de outra sessão ⇒ permanente, mesmo sem `response`", () => {
    expect(erroPermanente(new RespostaDeOutraSessao())).toBe(true);
  });
});

describe("OPCOES_PADRAO — o que o QueryClient recebe", () => {
  describe("queries", () => {
    const retry = OPCOES_PADRAO.queries.retry;

    it("não re-tenta erro permanente, já na primeira falha", () => {
      expect(retry(0, erroApi(401, "UNAUTHENTICATED"))).toBe(false);
      expect(retry(0, erroApi(404, "RESERVA_NOT_FOUND"))).toBe(false);
    });

    it("re-tenta o transitório até o teto de 2, e para lá", () => {
      expect(retry(0, erroDeRede())).toBe(true);
      expect(retry(1, erroApi(500, "INTERNAL_ERROR"))).toBe(true);
      expect(retry(2, erroApi(500, "INTERNAL_ERROR"))).toBe(false);
    });

    /**
     * 🔴 O teste que trava o ESCOPO do predicado. `402`, `404` e `401` são recalculados pelo
     * **servidor** sozinho — o lojista paga, a SeabraTech reativa o tenant, a pessoa entra de
     * novo. Congelar os gatilhos de refetch troca o spinner eterno por uma **tela morta eterna**,
     * da qual só se sai com F5.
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
     * O painel tem 18 `useMutation`, incluindo `cancelar`/`reagendar` (`useReservas.ts:35,40`),
     * que escrevem na agenda de um cliente real e disparam notificação.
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
