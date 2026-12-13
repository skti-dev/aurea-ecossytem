import type { DefaultOptions } from "@tanstack/react-query";
import { statusErro } from "./erros";
import { ehRespostaDeOutraSessao } from "./sessao";

/**
 * A política de requisição do painel (core/0011).
 *
 * ## Por que arquivo próprio
 *
 * Para a regra nascer **testada** (`retry.spec.ts`) sem montar componente e sem depender do
 * `main.tsx`, que renderiza a árvore no import. É o padrão de `apps/admin/src/lib/sessao401.ts`
 * e do irmão em `apps/agendar/src/lib/retry.ts`.
 *
 * ## O defeito que este arquivo existe para matar
 *
 * `new QueryClient()` cru significa `retry: 3` com backoff exponencial. E o sintoma decisivo não
 * é o gasto de requisição: **enquanto as re-tentativas não se esgotam, o status da query fica
 * `pending`** — a tela não chega ao estado de erro, fica em "Carregando…" por ~7s e só então diz
 * alguma coisa.
 *
 * ## ⚠️ O caso motivador do PAINEL é o `401`, não o `402`/`404`
 *
 * Isto é o que muda em relação ao `agendar`, e é o motivo de a 0011 ser spec e não copy-paste.
 * `402` e `404 TENANT_NOT_FOUND` — os dois erros que dominam a política do app público — **já são
 * interceptados** aqui (`api.ts:38-46,60-66`) e desviam para `/assinatura` e `/suspenso` na
 * primeira resposta. Eles nunca chegam ao `retry`.
 *
 * Quem sobra é o `401`, que **não tem tratamento nenhum** no painel: o interceptor não olha para
 * ele, e o roteador decide por `user`, que vem de `meQuery` com `staleTime: Infinity` e continua
 * populado depois que o cookie morre (o cookie é `httpOnly`; o JS não tem como saber). Quando a
 * sessão vence com a aba aberta, cada query da tela gasta 4 requisições e ~7s de spinner num
 * veredito que é o mesmo nas quatro.
 *
 * ℹ️ Desde a core/0038 (#65) o `401` tem fluxo: o `api.ts` pede ao `me` que confirme, e a aba vai
 * ao login com o motivo. Isso não muda nada aqui — o `401` continua sem re-tentativa.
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
 *
 * O segundo motivo é de manutenção: decidir por faixa de status faz um `code` **novo** da api
 * cair na regra certa por construção — e a api já tem 26 pares `status`+`code`. Uma lista de
 * `code` deixaria cada código novo em laço **por omissão**, e quem o acrescentasse na api não
 * teria por que conhecer este arquivo.
 *
 * ## Por que isto NÃO contradiz o `api.ts` ao lado, que decide por `code`
 *
 * São perguntas diferentes, e as duas convivem no mesmo app. `api.ts:38-46` desvia **só** o par
 * `402`+`ENTITLEMENT_REQUIRED`, e `:60-66` **só** o par `404`+`TENANT_NOT_FOUND` — porque
 * "o que esta tela deve fazer?" pede o **motivo**. Aqui a pergunta é "vale a pena re-pedir?", que
 * pede só saber se **houve veredito**.
 *
 * ## ⚠️ Nenhum ramo para o `401`, e isso é escolha
 *
 * `ensureAuthenticated` devolve `401` por cinco caminhos (token ausente, `jwt.verify` falho,
 * usuário apagado, `tenantId` divergente e `SESSAO_REVOGADA`), e nenhum deles é função do número
 * de tentativas: a resposta é determinística no cookie e na linha do banco, e não há refresh
 * token no painel. Para a pergunta "re-tenta?" os cinco respondem igual, então um ramo nomeado
 * seria código que não decide nada.
 *
 * 🔧 Diferente do `apps/admin/src/lib/sessao401.ts`, que existe porque **dois** dos `401` de lá
 * não encerram a sessão — mas lá a pergunta é "encerra a sessão?", não "re-tenta?".
 *
 * ## 🔴 ESCOPO: governa o `retry`, e SÓ o `retry`
 *
 * **"Não re-tentar esta tentativa agora" não é "nunca mais buscar."** Por isso
 * `refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount` e `retryOnMount` **não** recebem
 * este predicado: eles são o único caminho de auto-cura quando o servidor muda de ideia sozinho.
 * Ver `OPCOES_PADRAO`.
 *
 * ## ⚠️ Uma query do painel não passa por aqui, e é de propósito
 *
 * `useFeriados.ts:17` chama a BrasilAPI com `fetch` nativo e faz `throw new Error(...)`, que
 * **descarta o status** — um `429` do terceiro chegaria sem `response` e seria lido como
 * transitório. Não é problema porque `useFeriados.ts:26` tem `retry: 1` **local**, e opção local
 * vence o default. 🔴 Quem remover aquele `retry: 1` achando que "o default agora cobre" fará o
 * painel re-tentar um erro permanente de um serviço de terceiro.
 */
export function erroPermanente(erro: unknown): boolean {
  // Resposta de outra sessão (core/0014, D6): não tem `response` e cairia no ramo de rede abaixo
  // — mas re-tentar sairia com o cookie da sessão NOVA e traria o dado dela para uma query velha.
  if (ehRespostaDeOutraSessao(erro)) return true;
  const status = statusErro(erro);
  // Sem status ⇒ a resposta não chegou (rede/DNS/túnel). Transitório: re-tentar faz sentido.
  if (status === undefined) return false;
  return status >= 400 && status < 500;
}

/**
 * As `defaultOptions` do `QueryClient` do painel (consumidas em `main.tsx`).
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
     * `4xx` é veredito do servidor sobre a requisição: re-tentar não muda a resposta. `5xx` e
     * erro de rede continuam re-tentando, com teto baixo.
     *
     * 🔴 **E nada além do `retry` é configurado aqui de propósito.** Os quatro gatilhos de
     * refetch (`refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount`, `retryOnMount`)
     * ficam no **default** — ver o §ESCOPO de `erroPermanente`. `retryOnMount: false` é o pior
     * dos quatro e está **proibido**: `queryObserver.js:444-448` mostra que uma query em erro
     * **sem `data`** com esse valor **nunca mais busca no mount**. É congelamento definitivo,
     * não adiamento.
     *
     * ⚠️ **No painel quem paga esse congelamento é o entitlement (invariante 2).** O `402` é
     * recalculado a **cada** requisição (`EntitlementsService.ts:96-103`), e
     * `useAssinaturaAguardandoPagamento` (`useAssinatura.ts:38-45`) existe justamente porque quem
     * confirma o pagamento é o **webhook**, não o navegador do lojista voltando. Congelar o
     * refetch mostraria o paywall a quem **já pagou**.
     *
     * ✅ Manter o refetch custa pouco: com o `retry` desligado para erro permanente, um foco de
     * janela vale **1 requisição por query, não 4**.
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
     * O painel tem 18 `useMutation`, e a lista não perdoa re-tentativa cega: `cancelar` e
     * `reagendar` (`useReservas.ts:35,40`) escrevem na agenda de um cliente real e disparam
     * notificação; `criar`/`remover` bloqueio (`useDisponibilidade.ts:95,99`) mexem na
     * disponibilidade; `criar` serviço/profissional (`useServicos.ts:20`,
     * `useProfissionais.ts:20`) duplicariam o catálogo em silêncio.
     *
     * ⚠️ **O que este bloco NÃO protege:** `criarCheckout` e `criarPortal` — as duas chamadas que
     * criam objeto cobrável no Stripe — **não são `useMutation`**. `AssinaturaPage.tsx:257` as
     * chama direto via `irParaOStripe`, fora do react-query. Quem defende a cota lá é o
     * `rateLimitCobranca` da api, e o fato de o axios não re-tentar sozinho.
     */
    retry: 0
  }
} satisfies DefaultOptions;
