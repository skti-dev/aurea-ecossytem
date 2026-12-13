# Plano — [0018] Link público indisponível

> Spec **aprovada** (revisão 3) em 2026-08-19. `critique.md` em **GO**;
> `invariantes-guard.md` deu **NO-GO na invariante 2** e este plano incorpora a correção.
> Investigação: um leitor de reconhecimento sobre `apps/agendar` + verificação direta das
> assinaturas do `@tanstack/query-core@5.101.2` instalado.

## Design técnico

Quatro peças, e **nenhuma delas é regra de negócio**. Não há rota nova, dado novo nem schema
novo: a feature inteira é política de cliente e texto de tela.

### 1. Uma função pura, num arquivo próprio

`src/lib/retry.ts` — `erroPermanente(erro: unknown): boolean`, mais o helper `statusErro`.

Por que arquivo próprio e não dentro de `format.ts`: é o padrão do `apps/admin`, onde a decisão
de `401` mora em `lib/sessao401.ts` colada ao `lib/sessao401.spec.ts`, separada dos helpers de
`lib/erros.ts`. Mantém a política testável sem arrastar o resto do módulo de formatação.

⚠️ **A decisão é por status, e o motivo precisa estar no arquivo:** um erro de rede (offline,
DNS, túnel caído) **não tem `response`**, logo não tem status — e **deve** re-tentar. Testar
`code` não distingue isso; testar status, sim. `statusErro(e) === undefined` ⇒ transitório.

⚠️ **Contraste que vai em comentário, para ninguém "uniformizar" depois:**
`apps/admin/src/lib/erros.ts:8-20` diz que *"reagir ao `code` é regra, não refinamento"*. Não é
contradição — o admin usa o `code` para escolher a **mensagem** (ele tem dois `429` que
significam coisas opostas); aqui o status decide se **re-tenta**. Perguntas diferentes.

### 2. O `QueryClient` explícito

`src/main.tsx:9` (`new QueryClient()`) vira o objeto com `defaultOptions`, no formato de
`apps/admin/src/main.tsx:9-41`: **um JSDoc por opção**, a constante no topo do módulo.

```
queries:    retry                 → função: falso se erroPermanente; senão teto 2
            (mais nada — os quatro gatilhos de refetch ficam no DEFAULT)
mutations:  retry: 0              → EXPLÍCITO, com o motivo    ← D5
```

🔴 **A correção do `invariantes-guard`: `erroPermanente` governa o `retry` e só ele.**
`refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount` e `retryOnMount` **não** recebem o
predicado. Eles são o único caminho de auto-cura de um estado que o **servidor** recalcula
sozinho (`402` quando o lojista paga, `404` quando o tenant é reativado, `429` quando a janela de
60s rola), e congelá-los quebra a invariante 2 em três cenários — ver `spec.md` §Invariante 2.

⚠️ **`retryOnMount: false` é o pior dos quatro:** `queryObserver.js:444-448` — query em erro, sem
`data`, com `retryOnMount → false` **nunca mais busca no mount**. É congelamento definitivo.

✅ **E isso simplifica:** com o `retry` desligado para erro permanente, um foco de janela custa
**1 requisição por query em vez de 4**. A patologia era a amplificação, não o refetch.

⚠️ 🔴 **Modo de falha silencioso a evitar (achado A3):** `DefaultOptions` só aceita
`queries`/`mutations`/`hydrate`/`dehydrate` (`_tsup-dts-rollup.d.ts:111-116`). Num **literal
inline** — a forma do `apps/admin/src/main.tsx:13-41` — escrever `retry` fora de `queries` é
excess property e o `typecheck` pega. Mas extraído para uma `const` sem anotação, o check **não**
se aplica e o react-query **ignora a chave**: no-op silencioso, `retry: 3` de volta, feature sem
efeito e a suíte **verde**. ⇒ literal inline, ou `satisfies DefaultOptions`.

⚠️ **`mutations` é o bloco que não pode faltar.** O default da biblioteca já é `0`
(`mutation.js:83`), então o risco não é mudar — é **arrastar** a política das `queries` para
dentro de `mutations` por descuido de escrita, e transformar `criarHold`/`confirmarReserva`
(POST não-idempotente) em criador de reserva duplicada. O bloco existe para que o descuido fique
visível na revisão.

Munição para os comentários: `rateLimitPublico.ts:10-20` (leitura 60/min por IP) e `:23-33`
(criação 10/min) — re-tentar 3× um `404` queima cota de um limite **anti-abuso**.

### 3. O guard do `404` no `TemaTenant` (decisão D6)

`TemaTenant.tsx:25` hoje é `const { data } = usePersonalizacao(tenantSlug)` e **descarta o
erro**. Passa a desestruturar o `error` também.

🔴 **O guard testa `codigoErro(error) === "TENANT_NOT_FOUND"`, nunca `isError` genérico.**
Um guard por `isError` **mascararia o `402`** — `GET /personalizacao` é entitlement-gated
(`publicRoutes.ts:71`), então o tenant vencido erra com `ENTITLEMENT_REQUIRED`, e a tela de
"link indisponível" apareceria para quem só está com a assinatura atrasada. Seria regressão
direta da 0004 e do crit. 12. Os dois códigos são disjuntos (`withTenant` roda antes de tudo,
`publicRoutes.ts:54`), então testar o código é seguro.

⚠️ **Posição no arquivo:** o guard entra **depois** do `useEffect` de CSS vars (`:29-40`) e
**antes** do `return` (`:42-48`) — regra dos hooks. É benigno: nesse caminho `cor` é
`COR_PRIMARIA_PADRAO` e o ramo `else` (`:37`) só faz `removeProperty`, então a tela sai índigo
aurea, que é o certo (sem tenant, sem cor de tenant).

⚠️ **Responder ao comentário existente é tarefa, não cortesia.** `AgendarPage.tsx:90-96`
documenta que o `402` **não** virou guard no `TemaTenant` *"porque ele é cosmético"* e porque
isso *"derrubaria junto a tela de quem só quer consultar a reserva que já tem"*. Pôr um guard de
`404` ali não contradiz — o `404` derruba as duas rotas legitimamente (§Riscos 1 da spec) — mas
**se o comentário não for atualizado, ele passa a mentir**.

### 4. As duas telas

- **`components/LinkIndisponivel.tsx`** (novo) — no molde do `AgendamentoIndisponivel`: `<main>`
  próprio com `role="alert"`, `mx-auto flex min-h-screen max-w-md flex-col items-center
  justify-center gap-3 p-6 text-center` (mobile-first, crit. 11), paleta **neutra** (`gray-*`,
  não a vermelha do `ErroBusca` — a tela não culpa ninguém), SVG inline (o app se recusa a puxar
  biblioteca de ícones, `AgendamentoIndisponivel.tsx:25-26`). Texto do crit. 9 + botão de tentar
  de novo + a saída acionável (contato com o estabelecimento).
- **`AgendamentoIndisponivel.tsx`** — ganha o mesmo botão (decisão **D7**). Hoje é texto estático
  e não importa `Button`.

**Convenção de botão:** `Button` de `@aurea/ui`, `variant="outline"`, com `className="bg-white"`
— é o que a `ReservaTokenPage.tsx:121-124,172,176` usa, e o `bg-white` é necessário porque o
`outline` do design system é transparente sobre o fundo preset.

**Decisão de aninhamento:** a tela de `404` **substitui o `return` inteiro do `TemaTenant`**, sem
o wrapper `<div className="min-h-screen" style={fundoPreset(...)}>`. Precedente: o `SemLink` de
`App.tsx:37-45` é um `<main>` nu, fora de qualquer `TemaTenant` — é a tela de "não há tenant", e
esta é a mesma família. Evita os dois `min-h-screen` empilhados que o `402` já produz hoje.

### 5. O texto do `MENSAGENS`

`format.ts:52` continua sendo trocado, mesmo com o guard: `mensagemDeErro` também serve **erro de
mutation**. Um tenant suspenso no meio da sessão faz o "Finalizar" responder `404`, e o toast
ainda diria "Link de agendamento inválido.".

## Mudanças no contrato (@aurea/contracts)

**Nenhuma.** A feature não cria, altera nem remove schema. Consome o que já existe:

| O que | Onde | Status |
|---|---|---|
| `AppError` `404` / `TENANT_NOT_FOUND` | `withTenant.ts:23-27` | já existe |
| `AppError` `402` / `ENTITLEMENT_REQUIRED` | `ensureEntitlement` → `EntitlementsService.ts:107-117` | já existe |
| `PersonalizacaoPublica`, `ServicoPublico`, … | `@aurea/contracts` | inalterados |

⚠️ Como não há mudança de contrato, a direção `contracts → api → agendar` fica **degenerada**:
a feature vive inteira na última etapa. Isso é esperado numa correção de cliente e **não** é
sinal de que faltou modelar algo.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|---|---|---|
| **Isolamento por tenant** | Intocada. O tenant continua vindo só do `:tenantSlug` do link e é resolvido pela api; a feature não acrescenta parâmetro, não lê dado novo e não monta identificador. Uma tela que erra menos não alcança dado de outro tenant. | `withTenant.ts:33-40` (resolução por slug); nenhum arquivo do plano toca resolução de tenant |
| **Entitlement** | Nenhuma exceção nova nem removida. O `402` continua emitido por `ensureEntitlement` e continua caindo no `AgendamentoIndisponivel`. 🔴 A garantia operacional é o guard testar **`code`** e não `isError` — senão o `404` engoliria o `402`. E o **D7** impede a regressão inversa: sem o botão, os crits. 2 e 5 tornariam aquela tela um estado morto, porque o `402` é recalculado a cada request. | `publicRoutes.ts:57,71,79,86,97` (`comEntitlement` nas leituras); `EntitlementsService.ts:96-103` (`situacaoDaLinha(sub, new Date())`); spec §Invariante 2 |
| **Superfície pública endurecida** | ✅ Reduz carga: acaba a amplificação de até 4 requisições por query mais rajada por foco **e por reconexão**, contra um veredito permanente. 🔴 E não afrouxa a escrita: `mutations` ficam `retry: 0` (**D5**), porque re-tentar POST não-idempotente cria ocupação duplicada e queima a cota anti-abuso do próprio consumidor. ⚠️ A defesa real não muda e não depende do cliente: `rateLimitPublicoLeitura` roda **antes** do `withTenant`. | `rateLimitPublico.ts:10-20,23-33`; `CriarHoldService.ts:181-190` (`incrementarPorIp(..., resolvidos.length)`); `publicRoutes.ts:54` (ordem) |

⚠️ **Exposição mínima:** a tela não distingue "não existe" de "suspenso" (**D1**), e o par
continua fechado na api — `throw` único, mesmo `code`, mesmo status, e os dois ramos saem do
mesmo `findUnique` sem trabalho adicional, então nem timing distingue (`withTenant.ts:23-27,39`).
O resíduo `200`/`402`/`404` é pré-existente e está declarado em §Escopo/Fora da spec — este
plano **não o alarga nem o fecha**.

## Verificação de premissas

| # | Premissa consumida | Veredito | Evidência |
|---|---|---|---|
| P1 | `retry` aceita função `(falhas, erro) => boolean` | ✅ | `_tsup-dts-rollup.d.ts:1995` — `RetryValue = boolean \| number \| ShouldRetryFunction<TError>` |
| P2 | `refetchOnWindowFocus` aceita função que recebe a `Query` | ✅ | `:1688` — `boolean \| 'always' \| ((query: Query<…>) => boolean \| 'always')` |
| P3 | `refetchOnReconnect` tem a **mesma** assinatura (o C1 é implementável) | ✅ | `:1696` — idêntica à P2 |
| P4 | `retryOnMount` aceita função | ✅ | `:1710` — `QueryBooleanOption` = `boolean \| ((query) => boolean)` (`:1250`) |
| P5 | `query.state.error` é alcançável dentro desses predicados | ✅ | `queryObserver.js:450-453` — `typeof field === "function" ? field(query) : field` |
| P6 | `usePersonalizacao` devolve o `error`, não só `data` | ✅ | `useAgendamento.ts:17-24` devolve o `UseQueryResult` inteiro; `TemaTenant.tsx:25` é que descarta |
| P7 | `codigoErro` já existe no agendar e lê `response.data.code` | ✅ | `format.ts:67-69` |
| P8 | `statusErro` **não** existe no agendar | ❌ → tarefa | `format.ts` exporta 7 funções, nenhuma delas de status. Modelo pronto em `apps/admin/src/lib/erros.ts:24-26` |
| P9 | `vitest` roda no `apps/agendar` hoje | ❌ → tarefa | `apps/agendar/package.json` não tem `vitest` nem script `test`. Delta: `"vitest": "^2.1.1"` + `"test": "vitest run"` |
| P10 | É preciso um `vitest.config.ts` | ❌ **não é** | O `apps/admin` **não tem** um — herda o `vite.config.ts` e usa o default `environment: "node"`. O único do monorepo é o da api |
| P11 | O `tsconfig` do agendar precisa de `"node"` em `types` | ❌ **não precisa** | O array `types` governa @types ambientes, não o `import { it } from "vitest"`. Só precisaria se entrasse teste estrutural com `node:fs` — que **não** está no escopo. Contraste: `apps/admin/tsconfig.json:9` acrescenta `"node"` justamente por causa do `guardas.gate.spec.ts` |
| P12 | A task `test` existe no Turborepo | ✅ | `turbo.json:19-21` (`dependsOn: ["^build"]`) e o script `test` da raiz |
| P13 | O botão de re-tentar tem como refazer a query | ✅ | Padrão já usado: `onRetry={() => x.refetch()}` + `tentando={x.isFetching}` em `AgendarPage.tsx:244,284,333`. ⚠️ `usePersonalizacao` tem `staleTime: 5min` (`useAgendamento.ts:22`), então é `refetch()`, **não** invalidação |
| P14 | `AgendamentoIndisponivel` tem onde pegar o handle do refetch | ✅ | É renderizado de dentro do `AgendarPage`, onde `servicos` está em escopo (`AgendarPage.tsx:97,182-183`) |
| P15 | O `402` e o `404` são códigos disjuntos na mesma query | ✅ | `withTenant` roda antes de tudo (`publicRoutes.ts:54`); `comEntitlement` só depois (`:71`) |
| P16 | 🔴 Congelar refetch num erro é reversível pelo botão | ❌ **não é** | `queryObserver.js:444-448` — em erro **sem `data`** e `retryOnMount → false`, nem o mount busca. E o botão refaz **uma** query, não as do slug. Origem do NO-GO da invariante 2 |
| P17 | 🔴 A `ReservaTokenPage` nunca vê `402` (a carve-out protege) | ❌ **falso** | `ensureCarveOutOuEntitlement.ts:50-56` **emite `402`**. Dentro dos 90 dias `/personalizacao` dá `402` com o token em `200`; depois deles, o token também dá `402` |
| P18 | No caminho do `404` a personalização nunca carregou | ❌ **falso** | Um refetch que falha mantém `state.data`. Tenant suspenso **depois** do primeiro carregamento ⇒ `data` com a marca + `error` `404` ⇒ tela tingida. Achado **A1** |

**Nenhuma premissa ❌ é bloqueante** — P8, P9 viram tarefa; P10, P11 são premissas que a
investigação **derrubou a favor** (menos trabalho do que a spec supunha).

## Arquivos por app (criar/alterar)

### contracts
Nenhum.

### api
Nenhum. ✅ Nenhuma suíte da api assere sobre política de retry do cliente.

### painel
Nenhum (decisão **D3**). ⚠️ Ver §Riscos 3 — o item do roadmap precisa nascer antes de o #60 ser
fechado.

### agendar

| Arquivo | Ação | O quê |
|---|---|---|
| `package.json` | alterar | `"vitest": "^2.1.1"` em devDeps + script `"test": "vitest run"` (P9) |
| `src/lib/format.ts` | alterar | acrescentar `statusErro` (P8, modelo em `admin/src/lib/erros.ts:24-26`); trocar o texto de `MENSAGENS.TENANT_NOT_FOUND` (`:52`) |
| `src/lib/retry.ts` | **criar** | `erroPermanente(erro)` — a função pura, com o JSDoc do porquê status e não `code` |
| `src/lib/retry.spec.ts` | **criar** | a primeira suíte do app. Cobrir: 4xx ⇒ permanente; 5xx ⇒ não; **erro de rede (sem `response`) ⇒ não**; `402` e `404` nomeadamente |
| `src/main.tsx` | alterar | o `QueryClient` com `queries` **e** `mutations` explícitos (`:9`) |
| `src/components/LinkIndisponivel.tsx` | **criar** | a tela do crit. 8/9/11 |
| `src/components/TemaTenant.tsx` | alterar | desestruturar `error` (`:25`) e o guard por **`code`**, entre o `useEffect` e o `return` |
| `src/components/AgendamentoIndisponivel.tsx` | alterar | o botão de re-tentar (**D7**) |
| `src/pages/AgendarPage.tsx` | alterar | passar `onTentar`/`tentando` ao `AgendamentoIndisponivel` (`:182-183`) e **atualizar o comentário `:90-96`**, que passa a mentir |

## Ordem de execução

`contracts` → `api` → `agendar`. Como as duas primeiras são vazias, a ordem que importa é interna
ao `agendar`, e ela é deliberada: **a garantia antes do consumo.**

1. **Infra de teste** — `vitest` + script. Sem isso, o passo 2 não tem como ser verde.
2. **`statusErro` + `retry.ts` + `retry.spec.ts`** — a função pura e sua suíte, **antes** de
   qualquer consumidor. É a única regra desta feature; ela nasce testada.
3. **`main.tsx`** — o `QueryClient`, consumindo a função do passo 2. Aqui o Defeito A morre.
4. **`LinkIndisponivel`** — a tela, isolada, sem depender do guard.
5. **`TemaTenant`** — o guard. Aqui os Defeitos B, C e D morrem, nas duas rotas de uma vez.
6. **`AgendamentoIndisponivel` + `AgendarPage`** — o botão (D7) e o comentário atualizado.
7. **`format.ts`** — o texto do `MENSAGENS`, que só sobra para o caminho de mutation.

⚠️ **Verificação manual obrigatória ao fim, e ela é do Augusto** (§Riscos 2 da spec): abrir o
link de um tenant suspenso **com a aba à vista** e confirmar que as chamadas cessam. A metade
"não param nunca" nunca foi reproduzida em medição; se persistir, há um segundo laço e ele não
está no `QueryClient`.

## Riscos / rollback

0. 🔴 **Congelar o refetch é o erro conceitual desta feature**, e foi o NO-GO da primeira
   passada do guardião: "não re-tentar agora" não é "nunca mais buscar". Mitigado por: o crit. 5
   reescrito, o `g-5`, e a proibição explícita de `retryOnMount: false`.
1. 🔴 **O guard por `isError` em vez de `code` é o erro fácil desta feature**, e o sintoma seria
   uma regressão da 0004: quem está com a assinatura vencida veria "link indisponível" em vez da
   tela de indisponibilidade. Mitigado por: o crit. 12, esta seção, e um caso nomeado na suíte.
2. 🟡 **O comentário de `AgendarPage.tsx:90-96` vira mentira se ninguém o atualizar.** Ele
   argumenta contra pôr guard no `TemaTenant`; a razão dele vale para o `402` e não vale para o
   `404`. Tarefa explícita no passo 6.
3. 🟡 **O item #60 do roadmap fecha parcial.** Ele declara escopo *"agendar (+ painel)"* e esta
   spec entrega só a metade. Abrir o item do painel **antes** de marcar o #60. O #61 fecha limpo.
4. 🟢 **Benefício colateral verificável:** hoje a tela de `AgendamentoIndisponivel` só aparece
   depois de ~4 requisições e alguns segundos, porque `useServicos` herda `retry: 3`
   (`useAgendamento.ts:26-31`). Com o passo 3 ela aparece **na primeira resposta**. Vale conferir
   no aceite — é ganho que ninguém pediu.
5. 🟢 **`horaNoFuso` (`format.ts:4-10`) é código morto** — sem consumidor. Não é desta spec, mas
   quem mexer no `format.ts` vai esbarrar. Não remover aqui; anotar no roadmap se incomodar.
6. 🟡 **A carve-out não estava no planejamento e agora está.** Ela emite `402`
   (`ensureCarveOutOuEntitlement.ts:50-56`) e é a rota **feliz** de quem já tem reserva num
   estabelecimento com assinatura vencida. Qualquer política de cliente que trate `402` como
   definitivo estraga justamente essa rota.
7. **Rollback:** aditivo e trivial. Reverter `main.tsx` volta ao `QueryClient` padrão; a tela
   nova e o botão são adições; `retry.ts` fica órfão sem quebrar nada. Nenhuma migration, nenhum
   dado, nenhuma mudança de contrato — e a api não foi tocada, então não há nada a reverter do
   outro lado.
