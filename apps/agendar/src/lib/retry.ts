import type { DefaultOptions } from "@tanstack/react-query";
import { ehErroDeValidacao, statusErro } from "./format";

/**
 * A política de requisição do app público (0018).
 *
 * ## Por que arquivo próprio
 *
 * Para a regra nascer **testada** (`retry.spec.ts`) sem montar componente e sem depender do
 * `main.tsx`, que renderiza a árvore no import. É o padrão de `apps/admin/src/lib/sessao401.ts`:
 * a decisão mora numa função pura, colada à sua suíte, separada dos helpers de formatação.
 *
 * ## O defeito que este arquivo existe para matar
 *
 * `new QueryClient()` cru significa `retry: 3` com backoff exponencial. Um link de
 * estabelecimento **suspenso** responde `404 TENANT_NOT_FOUND` — veredito que nunca vira `200` —
 * e, enquanto as re-tentativas não se esgotam, o status da query fica `pending`: a tela mostra
 * "Carregando…" para sempre, sem mensagem e sem saída. Multiplicado por 2 queries, por até 4
 * requisições cada, por cada pessoa do grupo de WhatsApp onde o link circula, isso é
 * amplificação de tráfego construída dentro do cliente contra a superfície anônima
 * (invariante 3).
 */

/**
 * Teto de re-tentativas para o que é genuinamente passageiro (rede, `5xx`).
 *
 * `2` e não o `3` do default: `falhas` começa em `0` e é incrementado **depois** do teste
 * (`retryer.js:89,94`), então isto vale 2 re-tentativas — 3 requisições no total, contra as 4 de
 * hoje.
 */
const TETO_TRANSITORIO = 2;

/**
 * "Este erro é um veredito do servidor **sobre a requisição**?" — se for, re-tentar não muda a
 * resposta e só gasta os dois lados.
 *
 * ## Por que a decisão é por STATUS e não por `code`
 *
 * Porque um erro de rede (offline, DNS fora, túnel caído) **não tem `response`**, logo não tem
 * status **nem `code`** — e ele é o caso que mais merece re-tentativa. Testar `code` não
 * distingue "o servidor disse não" de "a resposta nem chegou": os dois caem no `undefined`.
 * Testar status, sim.
 *
 * O segundo motivo é de manutenção: decidir por faixa de status faz um `code` **novo** da api
 * cair na regra certa por construção. Uma lista de `code` deixaria o código novo em laço por
 * omissão — e quem o acrescentasse na api não teria por que saber deste arquivo.
 *
 * ## Por que isto NÃO contradiz o `apps/admin`
 *
 * `apps/admin/src/lib/erros.ts:8-20` diz, com todas as letras, que "reagir ao `code` é regra,
 * não refinamento". Não é contradição — são perguntas diferentes. Lá o `code` escolhe a
 * **mensagem**, e precisa: a área administrativa tem dois `429` que significam coisas opostas
 * (`ADMIN_BLOQUEADO` × `RATE_LIMITED`), indistinguíveis pelo status. Aqui o status decide se
 * **re-tenta**. Escolher texto pede o motivo; decidir re-tentativa pede só saber se houve
 * veredito.
 *
 * ⚠️ E as duas convivem no mesmo app: o `TemaTenant` reage ao `code` (`TENANT_NOT_FOUND` troca a
 * página inteira) enquanto o `QueryClient` reage ao status.
 *
 * ## 🔴 ESCOPO: governa o `retry`, e SÓ o `retry`
 *
 * **"Não re-tentar esta tentativa agora" não é "nunca mais buscar."** `402`, `404` e `429` são
 * todos recalculados pelo **servidor**, sem ação nenhuma do cliente:
 *
 * | código | o que muda sozinho |
 * |---|---|
 * | `402` | o lojista paga; o webhook do Stripe vira o status (`EntitlementsService.ts:96-103`) |
 * | `404` | a SeabraTech reativa o tenant — a alavanca da core/0010 é reversível |
 * | `429` | a janela de 60s rola (`rateLimitPublico.ts:11-12`) |
 *
 * Por isso `refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount` e `retryOnMount`
 * **não** recebem este predicado: eles são o único caminho de auto-cura quando o servidor muda
 * de ideia. Ver `OPCOES_PADRAO`.
 */
export function erroPermanente(erro: unknown): boolean {
  // 0020: o corpo recusado pelo contrato no cliente não tem status (nem saiu), mas é o oposto de
  // transitório: re-tentar manda o MESMO corpo inválido de novo.
  if (ehErroDeValidacao(erro)) return true;
  const status = statusErro(erro);
  // Sem status ⇒ a resposta não chegou (rede/DNS/túnel). Transitório: re-tentar faz sentido.
  if (status === undefined) return false;
  return status >= 400 && status < 500;
}

/**
 * As `defaultOptions` do `QueryClient` do app (consumidas em `main.tsx`).
 *
 * ⚠️ 🔴 **O `satisfies` não é decoração.** `DefaultOptions` só aceita
 * `queries`/`mutations`/`hydrate`/`dehydrate`. Num literal **fresco** — inline no construtor ou
 * sob `satisfies`, como aqui — escrever `retry` fora de `queries` é excess property e o
 * `typecheck` reprova. Extraído para uma `const` **sem anotação**, o check não se aplica: o
 * react-query **ignora a chave** em silêncio, `retry: 3` volta, a feature inteira vira no-op —
 * e a suíte fica **verde**, porque ela só testaria a função pura. Não remover.
 */
export const OPCOES_PADRAO = {
  queries: {
    /**
     * A única opção que este arquivo mexe.
     *
     * `4xx` é veredito do servidor sobre a requisição: re-tentar não muda a resposta e queima
     * cota de um limite **anti-abuso** (`rateLimitPublico.ts:10-20`, 60 leituras/min por IP).
     * `5xx` e erro de rede continuam re-tentando, com teto baixo.
     *
     * 🔴 **E nada além do `retry` é configurado aqui de propósito.** Os quatro gatilhos de
     * refetch (`refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount`, `retryOnMount`)
     * ficam no **default** — ver o §ESCOPO de `erroPermanente`. `retryOnMount: false` é o pior
     * dos quatro e está **proibido**: `queryObserver.js:444-448` mostra que uma query em erro
     * **sem `data`** com esse valor **nunca mais busca no mount**. É congelamento definitivo,
     * não adiamento, e quebraria o entitlement (invariante 2) em três cenários — inclusive na
     * carve-out, onde a página do token ficaria sem a marca do estabelecimento pelos 90 dias
     * inteiros.
     *
     * ✅ Manter o refetch custa pouco: com o `retry` desligado para erro permanente, um foco de
     * janela vale **1 requisição por query, não 4**. A patologia era a amplificação, não o
     * refetch — que é o comportamento normal de qualquer SPA.
     */
    retry: (falhas: number, erro: unknown) =>
      !erroPermanente(erro) && falhas < TETO_TRANSITORIO
  },
  mutations: {
    /**
     * 🔴 **`retry: 0` explícito — e o bloco existe justamente por já ser o default**
     * (`mutation.js:83`). O risco nunca foi mudar o valor: é **arrastar** a política das
     * `queries` para cá por descuido de escrita, e o descuido precisa ficar visível na revisão.
     *
     * `criarHold` e `confirmarReserva` (`useAgendamento.ts:54-65`) são **POST não-idempotente**.
     *
     * ⚠️ No `criarHold` o estrago é contido: um segundo request morre em `SLOT_EM_HOLD`
     * (`CriarHoldService.ts:171`) ou `SLOT_INDISPONIVEL` (`:159`) porque os locks já estão
     * segurados — ele só queima 2-4 dos 10/min de `rateLimitPublicoCriacao`.
     *
     * 🔴 **O dano decisivo é no `confirmar`:** re-tentar um confirm que **deu certo** cai em
     * `HOLD_EXPIRADO`, o `catch` de `AgendarPage.tsx:175-177` diz "o tempo para confirmar
     * expirou" com a reserva **já confirmada**, e o `navigate` de `:174` nunca roda. O
     * consumidor perde o link da própria reserva e vai embora achando que não agendou.
     *
     * Endurecer a leitura e afrouxar a escrita seria pior que não fazer nada (invariante 3).
     */
    retry: 0
  }
} satisfies DefaultOptions;
