# Invariantes-guard — [0018] Link público indisponível

- Data: 2026-08-19
- Alvo: `spec.md` (rev. 2, aprovada) + `plan.md` + `tasks.md`, contra o código de `apps/agendar` e
  `apps/api` e a fonte instalada do `@tanstack/query-core@5.101.2`
- Mandato: **falsificar** as 3 invariantes. Um cenário de violação plausível ⇒ NO-GO naquela
  invariante.
- Método: um guardião independente sobre o lado do cliente + verificação direta do orquestrador
  sobre a superfície da api e sobre **os dois mecanismos** que sustentam o NO-GO.

## Veredito

| Invariante | Veredito | Ajustes |
|---|---|---|
| **1. Isolamento por tenant** | **GO** | A1 (premissa falsificada, não é vazamento) |
| **2. Entitlement** | 🔴 **NO-GO** | A2 — três cenários concretos |
| **3. Superfície pública** | **GO com ajustes** | A3, A4, A5 |

⚠️ Um plano que **não muda a api** é onde o guardião fica preguiçoso. A superfície consumida foi
conferida e está íntegra — mas a violação não estava lá. Está na **política de cliente**, e ela é
capaz de quebrar a invariante 2 sem tocar numa linha de backend.

---

## A superfície consumida (conferida antes de tudo)

| Rota pública | rate-limit | tenant | portão |
|---|---|---|---|
| *todas* | `rateLimitPublicoLeitura` (60/min) no `.use()` | `withTenant` (`publicRoutes.ts:54`) | — |
| `/personalizacao` `/servicos` `/profissionais` `/slots` | ↑ | ✅ | `comEntitlement` (`:71,79,86,97`) |
| `POST /reservas/hold` · `/reservas/:id/confirmar` | **+** `rateLimitPublicoCriacao` (10/min) | ✅ | `comEntitlement` (`:106-124`) |
| `GET /reservas/token/:token` | ↑ | ✅ | `comCarveOut` (`:141`) |
| `POST /reservas/token/:token/cancelar` | **+** criação | ✅ | `comCarveOut` (`:149`) |

Ordem em todas: **rate-limit → `withTenant` → portão → handler**, exatamente a que
`invariantes.md` exige, e nenhuma rota escapa do `.use()`. ✅ O plano herda superfície correta.

---

## 1. Isolamento por tenant — **GO**

Quatro caminhos de vazamento **pelo cliente** foram tentados e nenhum fecha:

- **Cache.** As sete queries carregam o slug na key (`useAgendamento.ts:19,28,35,43,69`) e o
  `setQueryData` do cancelamento também (`:79`). Não há `placeholderData` nem
  `keepPreviousData` em `apps/agendar/src`. Não existe cache servível a outro tenant.
- **Navegação SPA `/A` → `/B`.** O `TemaTenant` não desmonta (mesmo tipo, mesma posição em
  `App.tsx:16-31`), mas a key muda, não há dado de B em cache, `data` fica `undefined` e
  `TemaTenant.tsx:26` cai em `PERSONALIZACAO_PADRAO`. Nenhum campo de A alcança a árvore de B.
- **`staleTime: 5min`** (`useAgendamento.ts:22`) só serve cache do **mesmo** slug.
- **CSS vars no `documentElement`.** O efeito re-roda com a cor nova e o ramo `else`
  (`TemaTenant.tsx:37`) faz `removeProperty`. A cor de A não persiste em B.

### 🟡 A1 — uma premissa do plano é falsa, e o comentário que o `g-7` manda escrever vai mentir

O plano afirma (e a tarefa `g-7` manda registrar no código):

> "nesse caminho `cor` é `COR_PRIMARIA_PADRAO` […] então a tela sai índigo aurea"

**Falso quando a query já teve sucesso antes do `404`.** No v5 um refetch que falha **mantém**
`state.data` e seta `state.error`.

*Cenário:* `/A` ativo → `personalizacao` **200**, branding em cache. A SeabraTech suspende A. A
aba volta ao foco → refetch → **404**. Agora `data` = branding de A **e** `error` = 404 ⇒ `cor` =
a cor de A ⇒ o efeito de `:29-40` **mantém** a rampa aplicada no `documentElement`. O guard
dispara e o `LinkIndisponivel` renderiza **tingido com a marca do estabelecimento suspenso** —
porque o guard troca o `return` (pulando o `PersonalizacaoProvider`) mas **não desfaz o efeito**.
E o botão prescrito pelo `g-6` é `variant="outline"`, que usa `primaria-*`
(`packages/ui/src/button.tsx:22,38`).

⚠️ **Não é vazamento entre tenants** — é a marca do **próprio** tenant, para um visitante que já
a tinha visto. Por isso **GO**, não NO-GO. Mas o **crit. 13** ("no `404` **nunca** haverá
[personalização]") é falso, e o comentário derivado dele induziria alguém a "consertar" o que o
crit. 13 queria proteger.

**Ajuste:** corrigir o crit. 13 e mandar o guard limpar a rampa explicitamente (ou renderizar a
tela fora do alcance das vars).

---

## 2. Entitlement — 🔴 **NO-GO**

### A raiz: um predicado só para quatro perguntas diferentes

O plano (§2 e `g-5`) usa **`erroPermanente`** em `retry`, `retryOnMount`, `refetchOnReconnect` e
`refetchOnWindowFocus`. Mas:

> **"Não re-tentar esta tentativa agora" não é "nunca mais buscar."**

E `402`, `404` e `429` são **todos recalculados pelo servidor sem ação nenhuma do cliente**:

| código | o que muda sozinho | evidência |
|---|---|---|
| `402` | o lojista paga; o webhook do Stripe vira o status | `EntitlementsService.ts:96-103` — `situacaoDaLinha(sub, new Date())` |
| `404` | a SeabraTech reativa o tenant — a alavanca é reversível | `AlterarStatusTenantService` (core/0010) |
| `429` | a janela de 60s rola | `rateLimitPublico.ts:11-12` |

Só o `400 VALIDATION_ERROR` é permanente de verdade para uma entrada fixa.

**Prova mecânica do congelamento**, conferida na fonte instalada:

```
query-core@5.101.2/build/modern/queryObserver.js:444-448
function shouldLoadOnMount(query, options) {
  return … && query.state.data === void 0
    && !(query.state.status === "error" && resolveQueryBoolean(options.retryOnMount, query) === false);
}
function shouldFetchOnMount(query, options) {
  return shouldLoadOnMount(query, options) || query.state.data !== void 0 && shouldFetchOn(…);
}
```

Query em erro, **sem `data`**, com `retryOnMount → false`: a primeira função dá `false` e a
segunda também (porque `data === undefined`). ⇒ **nenhum fetch no mount. Nunca.**

### Cenário A — o `402` deixa de ser mostrado, seguindo o plano à risca

1. Tenant A suspenso. Abre `/A`: `personalizacao` **404** e `servicos` **404** (o `AgendarPage`
   monta durante o `pending`, antes de o guard decidir).
2. Guard dispara → `LinkIndisponivel`; o `AgendarPage` desmonta. O erro de `["servicos","A"]`
   fica no cache (`gcTime` default 5min).
3. A é **reativado**, mas com a assinatura vencida ⇒ agora a api responde **402**.
4. O consumidor aperta "tentar de novo" (`g-7` → `personalizacao.refetch()`) → `402` ⇒
   `codigoErro !== "TENANT_NOT_FOUND"` ⇒ guard **desliga** ⇒ `AgendarPage` remonta.
5. `useServicos` remonta **sobre o 404 velho** e, por `:444-448`, **não busca**. `semAcesso`
   (`AgendarPage.tsx:97`) testa `ENTITLEMENT_REQUIRED` e dá **`false`**.
6. **Resultado:** o consumidor vê "Escolha o serviço" + a caixa vermelha do `ErroBusca` — o
   **Defeito C que esta spec existe para matar** — e o `AgendamentoIndisponivel` **nunca
   aparece**. 🔴 **Crit. 12 quebrado**, que é literalmente o critério escrito para impedir
   regressão da 0004.

### Cenário B — o `D7` conserta metade da tela morta que foi escrito para evitar

1. A ativo, assinatura vencida: `personalizacao` **402** e `servicos` **402**. Guard off ✅,
   `semAcesso` true ⇒ `AgendamentoIndisponivel` ✅.
2. O lojista paga. O botão do `g-8` faz `servicos.refetch()` → **200** ⇒ o fluxo renderiza.
3. Mas `personalizacao` **continua com o 402**: o `TemaTenant` nunca desmontou, os três
   predicados dão `false`, e **nenhum botão refaz essa query**.
4. **Resultado:** a pessoa agenda numa página que perdeu a identidade inteira do estabelecimento
   — `nome` vazio, `logoUrl` null, rótulos genéricos, índigo aurea, preset padrão
   (`PersonalizacaoContext.tsx:10-19`; cabeçalho em `AgendarPage.tsx:197-204`) — até dar F5.
   ⚠️ **Hoje isso se cura sozinho no primeiro foco de janela.**

### Cenário C — a carve-out, que o planejamento não menciona uma única vez

`ensureCarveOutOuEntitlement.ts:50-56` **emite `402`** (conferido). Então a `ReservaTokenPage`
**vê `402` sim**, em dois regimes:

- **Dentro dos 90 dias:** `/personalizacao` (`comEntitlement`, `publicRoutes.ts:71`) responde
  **402** enquanto `/reservas/token/:token` (`comCarveOut`, `:141`) responde **200**. Essa é a
  rota **feliz** da carve-out — é para onde o lembrete aponta. Depois do `g-5`, o `402` da
  personalização **congela** e a página do token fica **permanentemente sem marca** durante toda
  a janela. Hoje cura no foco.
- **Depois dos 90 dias:** o token também responde `402` ⇒ `ReservaTokenPage.tsx:45-51` mostra a
  caixinha vermelha **sem botão nenhum**. O crit. 14 dá os crits. 8/9 à rota do token **só** para
  `TENANT_NOT_FOUND`, e não existe guard de `402` fora de `AgendarPage.tsx:97`. Estado morto, sem
  saída, na tela de quem **já tem reserva**.

### A2 — o ajuste que fecha os três

🔴 **Separar as perguntas.** `retry` continua usando `erroPermanente` — é ele que mata a
amplificação, que é o problema real desta spec. Os **três predicados de refetch**
(`retryOnMount`, `refetchOnReconnect`, `refetchOnWindowFocus`) **não** devem congelar em
`402`/`404`/`429`: eles são o único caminho de auto-cura quando o servidor muda de ideia.

⚠️ **E isso simplifica a feature em vez de complicá-la.** Com `retry` desligado para erro
permanente, um foco de janela custa **1 requisição por query**, não 4 — que é o comportamento
normal de qualquer SPA. A patologia era a **amplificação** e o **estado de erro que nunca
chegava**, não o refetch em si.

**No mínimo**, se o Augusto quiser manter os predicados: os botões do `g-7`/`g-8` precisam
refazer **todas** as queries montadas daquele slug (`queryClient.resetQueries`), não uma só.

### Bônus — o `g-7` sozinho não garante o crit. 14

`personalizacao` tem `staleTime: 5min`. Se o tenant for suspenso **depois** de a personalização
carregar, o `navigate` pós-confirmação (`AgendarPage.tsx:174`) leva a `/reserva/:token` com a
personalização ainda **fresca** ⇒ o guard **não dispara** ⇒ `useReservaPorToken` dá `404` ⇒
caixinha vermelha (`ReservaTokenPage.tsx:45-51`) — exatamente o que o crit. 14 proíbe.

---

## 3. Endurecimento da superfície pública — **GO com ajustes**

### 🟡 A3 — o `g-5` tem um modo de falha silencioso que deixa a feature inteira sem efeito

`DefaultOptions` só aceita `queries`/`mutations`/`hydrate`/`dehydrate`
(`_tsup-dts-rollup.d.ts:111-116`). Num **literal inline** — a forma do
`apps/admin/src/main.tsx:13-41` — escrever `defaultOptions: { retry: fn }` é excess property e o
`typecheck` da DoD pega.

⚠️ Mas se alguém extrair para uma constante sem anotação (`const OPCOES = { retry: fn }`), o
excess-property check **não** se aplica (só vale para literal fresco) e o react-query **ignora**
a chave: **no-op silencioso**, as queries seguem com `retry: 3`, a feature não faz nada — e o
`g-4`, que só testa a função pura, fica **verde**.

**Ajuste:** o `g-5` deve exigir literal inline (como o admin) **ou** `satisfies DefaultOptions`.

### 🟡 A4 — o **D5 está certo, e o motivo escrito é o mais fraco dos dois**

Se o `retry` cair sob `mutations`, o dano de `criarHold` **não** é hold duplicado: os locks já
estão segurados e o segundo request morre em `SLOT_EM_HOLD` (`CriarHoldService.ts:171`) ou
`SLOT_INDISPONIVEL` (`:159`) **antes** do `incrementarPorIp` de `:181-190`. Ele queima 2-4 dos
**10/min** de `rateLimitPublicoCriacao` (`rateLimitPublico.ts:23-33`) — ruim, não catastrófico.

🔴 **O estrago de verdade é no `confirmar`:** re-tentar um confirm que **deu certo** cai em
`HOLD_EXPIRADO`, o `catch` de `AgendarPage.tsx:175-177` mostra *"o tempo para confirmar expirou"*
com a reserva **já confirmada**, e o `navigate` de `:174` nunca roda — **o consumidor perde o
link da própria reserva**, e acha que não agendou.

**Ajuste:** trocar o motivo escrito no `g-5` e na §Invariante 3 da spec. A decisão não muda.

### 🟢 Oráculo por latência, contagem ou "qual tela": **não se sustenta**

Os dois ramos ("não existe" e "suspenso") saem do **mesmo** `findUnique` (`withTenant.ts:39`) e
do **mesmo** `throw` (`:23-27`) — mesmo status, mesmo code, zero trabalho adicional em qualquer
um. Depois da mudança são **1 requisição** nos dois casos e **a mesma tela** nos dois. Nenhum bit
novo é criado.

### 🟡 A5 — o resíduo `200`/`402`/`404` é honesto, mas está contado pela metade

A mudança **não** acrescenta desfecho distinguível (hoje já são três). Mas ela **barateia a
varredura pela própria app**: de ~8 requisições por slug (2 queries × retry 3) para **2**, ou
seja, de ~7 para ~30 slugs/min sob o mesmo teto de 60/min (`rateLimitPublico.ts:11-12`).

Como o piso não muda — um `curl` já custa 1 requisição por slug e não usa a nossa app — declarar
fora de escopo continua **legítimo**. Mas a spec só escreve *"a correção diminui carga"*.

**Ajuste de redação:** dizer que a redução vale igual para quem varre.

### 🟢 Sem dado do consumidor em URL

`consultarSlots` manda ids + datas; o token da reserva no path é desenho da 0003, intocado.
Nenhum PII em query string, nada acrescentado por esta spec.

---

## O que precisa mudar para virar GO

1. 🔴 **A2** — separar `retry` (usa `erroPermanente`) dos três predicados de refetch (não
   congelam em `402`/`404`/`429`). Reescrever o crit. 5 da spec, o §2 do plano e o `g-5`.
   ⚠️ Isso **simplifica** o desenho: a patologia era a amplificação, não o refetch.
2. 🔴 **A2/Cenário C** — o planejamento precisa dizer alguma coisa sobre a **carve-out**. Ela não
   é mencionada uma única vez, e é onde o congelamento do `402` faz o pior estrago.
3. 🟡 **A1** — corrigir o crit. 13 (a personalização **pode** existir no caminho do `404`) e
   mandar o guard limpar a rampa.
4. 🟡 **A3** — o `g-5` exige literal inline ou `satisfies DefaultOptions`, senão existe um
   caminho em que a feature inteira vira no-op com a suíte verde.
5. 🟡 **A4** — trocar o motivo escrito do D5 pelo dano real (o `confirmar`, não o `hold`).
6. 🟡 **A5** — ajustar a redação sobre o resíduo.

Nenhum destes muda o **objetivo** da spec. O item 1 muda o **desenho**, e para melhor.

---

## Correções aplicadas (revisão 3 do planejamento)

Veredito revisado: **GO** nas três.

| Invariante | Antes | Depois |
|---|---|---|
| 1. Isolamento | GO | **GO** — A1 corrigido |
| 2. Entitlement | 🔴 **NO-GO** | **GO** — A2 corrigido na raiz |
| 3. Superfície | GO com ajustes | **GO** — A3, A4, A5 corrigidos |

**A2 (a raiz).** `erroPermanente` passou a governar **só o `retry`**. Os quatro gatilhos de
refetch voltaram ao default, com a tabela de "o que o servidor muda sozinho" escrita no crit. 5 e
os três cenários (A, B e a carve-out) na §Invariante 2 da spec. `retryOnMount: false` virou
**proibição explícita** no `g-5`, com a citação de `queryObserver.js:444-448`.
⇒ O desenho ficou **menor**: um predicado, um consumidor.

**A2 / cenário C.** A carve-out entrou no planejamento — na §Invariante 2 da spec, como premissa
**P17** (falsificada) no plano, e como risco 6. O `g-5` e a DoD passaram a citá-la.

**A1.** O crit. 13 foi reescrito: a personalização **pode** existir no caminho do `404` (um
refetch que falha mantém `state.data`), e o `g-7` ganhou a tarefa de **limpar a rampa** antes de
renderizar — senão a tela de "link indisponível" sai com a marca do estabelecimento suspenso.
Virou também a premissa **P18**.

**A3.** O `g-5` passou a exigir literal inline ou `satisfies DefaultOptions`, com o motivo (o
no-op silencioso de suíte verde). O `g-4` ganhou um caso que trava o **escopo** do predicado.

**A4.** O motivo do D5 foi trocado pelo dano real: o `confirmar`, onde o consumidor perde o link
da própria reserva — não o `hold`, que morre no lock antes do contador.

**A5.** A §Invariante 3 passou a dizer que a redução de carga vale igual para quem varre (~7 →
~30 slugs/min pela app), mantendo a declaração de fora de escopo porque o **piso** não muda.

⚠️ **Três cenários entraram na DoD como conferência manual** — nenhum deles é alcançável por
teste de unidade sem infra de componente, que segue fora de escopo em todos os apps web.
