# invariantes-guard — [0011] Política de requisição do painel

- Alvo: `specs/core/features/0011-politica-de-requisicao-do-painel/` (spec + plan + tasks)
- Estado: **planejamento**, nada implementado
- Mandato: **falsificar**. Um cenário de violação plausível ⇒ `NO-GO` naquela invariante.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** — com **achado A1** (pré-existente, fora do escopo, vira roadmap) |
| 2. Entitlement | **GO** — foi o `NO-GO` da 0018 e a lição foi aplicada; ver A2 e A3 |
| 3. Endurecimento da superfície pública | **GO com ajustes** — ver A4 |

**Global: GO com ajustes.** Nenhuma violação **causada por esta feature**. O único achado grave
(**A1**) é pré-existente, não é agravado pela feature, e a sua correção não cabe nesta spec.

---

## 1. Isolamento por tenant

### Tentativas de falsificação

**T1.1 — a política pode fazer uma query trazer dado de outro tenant?**
Não. A feature altera **um** campo (`retry`) e não toca `queryKey`, `queryFn`, header, parâmetro
nem `baseURL`. Toda leitura continua saindo de `req.user` na api. `ensureAuthenticated.ts:98-108`
resolve o tenant da **linha do banco**, não do payload do token. Re-tentar menos vezes a mesma
requisição não muda para onde ela vai. **Não falsificado.**

**T1.2 — o fail-closed de divergência de tenant fica mais fraco?**
`ensureAuthenticated.ts:104-108` devolve `401` quando o `tenantId` do token diverge do banco.
Com a política, esse `401` é permanente e **para na primeira resposta** em vez de na quarta.
Fechar mais rápido não é afrouxar. **Não falsificado** — é reforço.

**T1.3 — 🔴 troca de usuário na mesma aba.** Ver **A1**.

### 🔴 A1 — o painel **nunca limpa o cache de queries no logout**, e as `queryKey` não são escopadas por tenant

**Evidência:**

```
apps/painel/src/contexts/AuthContext.tsx:60-68   sair() → setQueryData(AUTH_ME, null); setTenant(null)
```

Não há `queryClient.clear()`, `removeQueries()` nem `resetQueries()` em **lugar nenhum** de
`apps/painel/src` — o grep devolve zero acertos. E nenhuma `queryKey` carrega o tenant:

```
useServicos.ts:10        ["agendamento", "servicos"]
useProfissionais.ts:10   ["agendamento", "profissionais"]
usePersonalizacao.ts:10  ["agendamento", "personalizacao"]
useReservas.ts:9         ["agendamento", "reservas"]
useAssinatura.ts:5       ["assinatura"]
```

**Cenário concreto:** dois lojistas no mesmo navegador (balcão compartilhado, notebook de
suporte, a máquina do Augusto alternando contas de teste). A sai; B entra; B abre Serviços. A
query `["agendamento","servicos"]` ainda tem os dados **de A** em `state.data`, e o componente
renderiza `data` enquanto o refetch está em voo. **O catálogo de A aparece na tela de B.**

**Por que isto é `GO` e não `NO-GO` para esta spec:**

- É **pré-existente**, e independente da feature: existe hoje, com `new QueryClient()` cru.
- A feature **não o agrava**. O único caminho de interação seria alongar a janela em que os
  dados de A ficam visíveis, e ela não alonga: num **refetch** que falha, o react-query mantém
  `state.data` tanto durante o `pending` das re-tentativas quanto depois do erro. Hoje a janela é
  de ~7s de `pending`; com a política, o erro chega em ~0s e `state.data` continua o mesmo. A
  janela **encurta ou empata** — nunca aumenta.
- A correção certa (`queryClient.clear()` no `sair()` e no `estabelecerSessao()`, ou `tenantId`
  nas `queryKey`) mexe em `AuthContext`, em 9 hooks e no ciclo de vida de sessão. É spec própria,
  não uma tarefa pendurada numa mudança de `defaultOptions`.

⚠️ **Exigência:** o achado **tem de** virar item de roadmap na tarefa `p-7`, junto com o do `401`.
Descobrir isto e não registrar seria pior que não ter procurado.

---

## 2. Entitlement

Esta é a invariante que derrubou a 0018. As tentativas foram dirigidas ao mesmo ponto.

**T2.1 — a feature congela algum gatilho de refetch?**
Não, e é o coração do desenho. `spec.md` crit. 5 e `plan.md` `p-3` mandam `queries` conter
**`retry` e mais nada**; `retryOnMount: false` é declarado **proibido**; `tasks.md` `p-5` trava a
regra com `Object.keys(OPCOES_PADRAO.queries) === ["retry"]` **e** um caso por gatilho afirmando
que a chave não existe. **Não falsificado**, e travado por teste.

**T2.2 — 🔴 existe caminho em que o `402` congela mesmo com o refetch intacto?**
Tentado por três lados, e os três fecham:

- **`retryOnMount` no default.** `queryObserver.js` → `shouldLoadOnMount` exige
  `query.state.data === undefined && !(status === 'error' && retryOnMount === false)`. Com o
  default (`true`), **uma query em erro sem `data` sempre busca no mount**. É exatamente o
  cenário A da 0018, e ele fica fechado. ✅
- **O `402` nunca fica preso na aba.** `api.ts:38-46` chama `window.location.assign("/assinatura")`
  no **primeiro** `402 ENTITLEMENT_REQUIRED` — navegação de página inteira, que descarta o cache
  em memória por completo. Não há estado de erro a congelar. ✅
- **A `/assinatura` não se auto-bloqueia.** As duas leituras que explicam o paywall
  (`useAssinatura`, `usePlanos`) estão **fora do portão** por decisão da 0004/0005
  (`subscriptions/routes.ts:22-33`) — elas não emitem `402`, logo não podem entrar no laço que o
  guard do 402 evita com a checagem de `pathname`. ✅

**T2.3 — a espera do webhook quebra?** `useAssinaturaAguardandoPagamento` (`useAssinatura.ts:38-45`)
depende de `refetchInterval` de 2s, que é **opção local** e não é tocada. ✅ **E a feature melhora
o caso:** hoje, um `5xx` durante a espera ocupa o slot de fetch da chave por ~7s de re-tentativas
(o react-query deduplica fetches concorrentes na mesma `queryKey`, então o intervalo de 2s dispara
em vazio nesse período). Com o teto `2`, a pausa cai para ~3s. O lojista que pagou vê o `ativa`
mais cedo, não mais tarde.

### A2 — `ExigeAssinatura` é fail-open **de propósito**, e a feature faz o fail-open chegar antes

`ExigeAssinatura.tsx:26-31`: `isError || !assinatura ⇒ <Outlet />`. O comentário de `:17-20`
declara a escolha — "a API é a autoridade sobre o acesso". Com a política, um erro em
`useAssinatura` decide o fail-open mais cedo.

**Não é violação:** o paywall do cliente é **UX**, não aplicação da invariante. Quem aplica é
`ensureEntitlement` na api, que esta spec não toca; a rota do módulo devolve `402` e o interceptor
navega. E o erro que chegaria "cedo demais" só pode ser `401` (sessão morta) ou
`404 TENANT_NOT_FOUND` (suspenso, → `/suspenso`) — os dois **corretos** para falhar rápido, porque
`useAssinatura` está fora do portão e não emite `402`. Erro de rede continua re-tentando.

### A3 — registrar que o `402` do painel é *desviado*, não *retentado*

Vale como evidência para quem ler depois: no `agendar` o `402` é o caso central da política; no
painel ele nunca chega ao `retry`, porque `api.ts:38-46` navega antes. A spec já diz isso (§D5) e
está correto. Sem ajuste.

---

## 3. Endurecimento da superfície pública

**T3.1 — a feature cria superfície pública?** Não. `apps/painel` é privado; toda rota passa por
`ensureAuthenticated` → `withTenant`. Nenhum campo, parâmetro ou rota nova. **Não falsificado.**

**T3.2 — afrouxa a escrita?** Não. `mutations.retry: 0` (crit. 6 / D6), explícito e travado por
teste (`p-5`). O painel tem 18 `useMutation` em 6 hooks, com escrita não-idempotente sobre agenda
de clientes reais (`useReservas.ts:35,40`). **Não falsificado** — é a metade que a 0018 ensinou a
não esquecer.

**T3.3 — amplifica tráfego contra a api?** Não: de 4 requisições por query em erro para 1
(permanente) ou 3 (transitório). Redução em todos os casos.

### ⚠️ A4 — ajuste: a spec diz "18 `useMutation`" e a proteção **não alcança as duas chamadas mais caras**

`plan.md` P9 já registra a premissa **refutada**: `criarCheckout` e `criarPortal` — as únicas que
criam objeto cobrável no Stripe — **não passam pelo react-query**. `AssinaturaPage.tsx:257` as
chama direto via `irParaOStripe` (`lib/api/assinatura.ts:27,44`).

**Consequência para esta invariante:** o `mutations.retry: 0` **não** é o que protege a cota do
`rateLimitCobranca` (`rateLimitCobranca.ts:6-13`, 10/h). Quem protege é o próprio limitador da
api, mais o fato de o axios não re-tentar sozinho.

**Ajuste exigido:** a spec já foi corrigida e diz isso em §Invariante 3. ✅ Nenhuma tarefa nova —
trazer aquelas chamadas para dentro do react-query está fora de escopo e não traria ganho de
segurança (elas já não re-tentam). O ajuste é **de redação**, e é para que ninguém leia o
`retry: 0` como uma garantia que ele não dá.

---

## Contraprova pedida ao implementador

Duas verificações que não podem ser feitas no planejamento e **devem** ser feitas no código:

1. **O `satisfies` está fazendo efeito?** Acrescentar `refetchOnWindowFocus: false` dentro de
   `queries` e conferir que **dois testes do `p-5` falham**; acrescentar `retry` **fora** de
   `queries` e conferir que o **`typecheck` reprova**. Desfazer as duas. Sem isso, o risco 1 do
   `plan.md` (no-op que falha **verde**) não está descartado.
2. **As outras cinco suítes não mexem.** Baseline medido agora:
   `api 446 · contracts 173 · admin 35 · ui 30 · agendar 17` = **701 testes / 54 arquivos**.
   Qualquer variação significa que alguém saiu do escopo.
