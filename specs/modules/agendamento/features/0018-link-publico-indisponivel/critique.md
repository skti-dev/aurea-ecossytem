# Critique — [0018] Link público indisponível

- Data: 2026-08-19
- Alvo: `spec.md` da 0018 (ainda **não existe** `plan.md` nem `tasks.md` — o critique roda sobre
  a spec sozinha, a pedido do Augusto, antes da aprovação)
- Método: dois leitores adversariais em paralelo (um sobre `apps/agendar` e a mecânica de
  cliente, um sobre a api e as 3 invariantes), com mandato de **falsificar** — mais verificação
  direta de **todos** os 🔴 pelo orquestrador, no código instalado.
- Confiança: **alta**. Nenhum achado 🔴 abaixo foi aceito do leitor sem reconferência própria.

## Veredito — **NO-GO** (primeira passada)

Cinco bloqueantes. Nenhum deles é sobre a intenção da spec, que se sustenta inteira: o problema
existe, a raiz está corretamente identificada e a direção da correção é a certa. Os cinco são
sobre **como os critérios estão escritos** — e três deles fariam a implementação produzir um
resultado pior do que o estado atual em algum cenário.

⚠️ **O mais grave (B3) é uma regressão que a própria spec proíbe no crit. 9.**

| Dimensão | Veredito |
|---|---|
| Produto — resolve o problema? | **Parcialmente** — ver B2 (a rota do token não é alcançada pela correção proposta) |
| Direção cross-app | ✅ coerente: nada em contracts, nada na api, só `agendar` |
| Invariante 1 (isolamento) | ✅ intocada, e nada na spec pode alargá-la |
| Invariante 2 (entitlement) | ❌ **B3** — o crit. 4 regride a tela que a 0004 entregou |
| Invariante 3 (superfície) | ❌ **B4** (justificativa falsa) e risco em **B1** (anti-abuso) |
| Padrões (CLAUDE.md dos apps) | 🟡 **C4** — falta exigir mobile-first |
| Escopo | 🟡 **C9** — fecha o #60 do roadmap pela metade |
| Riscos / rollback | ❌ **B5** — trata como aberto o que a api já decidiu e travou com teste |

---

## 🔴 Bloqueantes

### B1 — O crit. 3 não diz `queries` ou `mutations`, e a leitura natural cria reserva duplicada

O crit. 1 pede "`defaultOptions` explícitas"; os crits. 2 e 3 falam de `retry` **sem nomear a
metade**. Quem implementar tem 50% de chance de escrever a política onde ela não pode estar.

```
node_modules/.pnpm/@tanstack+query-core@5.101.2/.../build/modern/mutation.js:83
  retry: this.options.retry ?? 0,
```

**Mutations já são `retry: 0` por padrão.** Se o "teto baixo (sugestão: 2 tentativas)" do crit. 3
cair em `defaultOptions.mutations` — ou for escrito como um `retry` solto sem separar —
`criarHold` e `confirmarReserva` (`apps/agendar/src/hooks/useAgendamento.ts:54-65`) passam de
**0 para 2** re-tentativas em erro de rede ou `5xx`.

São **POSTs não-idempotentes**. Um request que chegou e cuja resposta se perdeu vira **hold
duplicado** — e o contador anti-abuso conta por item
(`apps/api/src/modules/agendamento/services/reservas/CriarHoldService.ts:181-190`,
`incrementarPorIp(..., resolvidos.length)` → `MUITOS_HOLDS`). O consumidor-final se
**auto-bloqueia** tentando marcar um horário.

⚠️ Isto é a invariante 3 pelo avesso: um cliente que amplifica escrita contra a superfície
anônima é exatamente o que o anti-abuso existe para conter.

**Correção:** a spec precisa dizer, com todas as letras, que a política vale **só para
`queries`** e que **`mutations` permanecem `retry: 0`**, com o motivo escrito (não são
idempotentes).

### B2 — O crit. 11 parte de uma premissa falsa: a página de token **não gira**

A spec afirma que a rota do token *"sofre do mesmo problema"* e que *"a tela precisa, no mínimo,
explicar **em vez de girar**"*, e conclui que *"a correção da política (crit. 2-5) já entrega
isso"*. As três afirmações caem juntas, porque as duas páginas usam flags **diferentes**:

| | flag | arquivo |
|---|---|---|
| Fluxo de agendamento | `isPending` | `apps/agendar/src/pages/AgendarPage.tsx:239` |
| Página de token | **`isLoading`** | `apps/agendar/src/pages/ReservaTokenPage.tsx:38` |

```
.../query-core@5.101.2/build/modern/queryObserver.js:310
  const isLoading = isPending && isFetching;
```

Com a aba oculta o retryer **pausa** (`retryer.js:42`, `focusManager.js:59`), então
`fetchStatus` vira `"paused"`, `isFetching` fica `false` e **`isLoading` fica `false`**. A
página de token não entra no ramo de carregamento: ela cai direto em
`ReservaTokenPage.tsx:45` (`reserva.isError || !reserva.data`) e renderiza uma **caixinha
vermelha** com `mensagemDeErro(...)` — sem botão de tentar de novo.

**Consequências, todas contra a spec:**

- o **defeito real** da página de token é o **Defeito B** (mensagem que culpa o visitante) e a
  ausência de saída — **não** o spinner eterno que o crit. 11 descreve;
- o crit. 5 ("nenhuma tela presa em Carregando") **não a alcança**, porque ela nunca fica presa;
- corrigir só a política a tira do nada e a deposita em *"Link de agendamento inválido."*
  (`apps/agendar/src/lib/format.ts:52`) — o Defeito B intacto;
- ela continuaria numa **caixa de erro**, contradizendo a decisão **D2** ("página inteira, não
  caixa de erro").

**Correção:** o crit. 11 precisa dizer que a rota do token exige os crits. **6 e 7** — a tela
inteira e o texto novo — e não só a política. Sem isso, o item entra no escopo e sai sem
implementação.

### B3 — 🔴 O crit. 4 aplicado ao `402` regride o que a 0004 entregou, e a própria spec proíbe isso no crit. 9

A spec escreve, em §Invariante 2: *"**`402` também é permanente** e hoje é re-tentado três vezes
igual ao `404`"*. **É falso.** O 402 é recalculado a cada requisição, contra o relógio e contra o
banco:

```
apps/api/src/core/subscriptions/services/EntitlementsService.ts:96-103
  const sub = await this.prisma.subscription.findUnique({...});
  return situacaoDaLinha(sub, new Date());
```

Basta o webhook do Stripe virar o `Subscription.status`, ou o lojista regularizar, para a
**próxima** requisição responder `200` — sem recarregar página. O inverso também: um trial que
vence com a aba aberta vira `200 → 402` sozinho.

E é aqui que dói:

```
apps/agendar/src/components/AgendamentoIndisponivel.tsx  — sem botão, sem onClick, sem refetch
```

A tela de indisponibilidade é **texto estático**. Hoje ela **se cura sozinha**, e só por causa do
`QueryClient` cru que a spec quer consertar: `staleTime: 0` + `refetchOnWindowFocus: true` fazem
a query errada refazer quando a pessoa volta o foco na aba depois de pagar.

O crit. 4 desliga exatamente isso para `4xx`, e o crit. 2 tira o retry. **Resultado: a tela do
402 vira estado morto de verdade, do qual só se sai com F5.** A spec troca um spinner eterno por
uma tela morta eterna — e contradiz:

- o **crit. 9** ("o `402` continua indo para o `AgendamentoIndisponivel` — a correção **não pode
  regredir** o que a 0004 entregou");
- o **crit. 5** ("a pessoa sempre chega a uma tela que explica **e oferece uma ação**" — o
  `AgendamentoIndisponivel` não oferece nenhuma).

**Correção — uma das duas, e a segunda é melhor:** ou o `402` fica **fora** da regra do crit. 4
(mantendo o auto-cura por foco), ou o `AgendamentoIndisponivel` ganha o mesmo botão de
re-tentar da tela nova. A segunda é melhor porque torna o comportamento explícito em vez de
depender de um efeito colateral de configuração padrão.

### B4 — A justificativa da §Invariante 3 é factualmente falsa: o oráculo parcial **já existe**

A spec escreve: *"qualquer pessoa poderia varrer slugs e descobrir quais estabelecimentos
existem e quais estão em apuros… **A api já protege isso**."*

Não protege. `comEntitlement = ensureEntitlement("agendamento")` está em **todas** as leituras
públicas (`apps/api/src/modules/agendamento/publicRoutes.ts:57,71,79,86,97`), então varrer um
slug hoje devolve **três** respostas distinguíveis:

| resposta | o que revela |
|---|---|
| `200` | existe, ativo, assinatura valendo |
| `402 ENTITLEMENT_REQUIRED` | **existe, ativo, e a assinatura caducou** |
| `404 TENANT_NOT_FOUND` | não existe **ou** suspenso |

Ou seja: **"existe" já vaza para todo tenant não-suspenso, e "está em apuros" vaza literalmente**
— para um anônimo, a 60 requisições por minuto por IP
(`apps/api/src/modules/agendamento/http/rateLimitPublico.ts:11-12`).

⚠️ **Isto não derruba o D1.** O resíduo que o D1 protege — não separar "suspenso" de
"inexistente" — é real e vale a pena. O que cai é a **justificativa**, que é mais larga do que o
que a api entrega, e a frase "a api já protege isso", que é usada como prova do próprio cuidado.

**Correção:** nomear o vazamento como **resíduo conhecido e pré-existente** (herdado da 0004,
que é quem pôs o `AgendamentoIndisponivel` no ar), e reduzir a afirmação ao que é verdade: a api
protege **o par suspenso/inexistente**, e só ele.

### B5 — A §Riscos 1 apresenta como "pergunta em aberto" algo que a api já decidiu, documentou e travou com teste

A spec pergunta: *"a suspensão por abuso/fraude deve mesmo cortar o cancelamento, ou a página de
token merece a mesma carve-out? **A pergunta fica aberta.**"*

Ela não está aberta. A api respondeu em três lugares, e a resposta é **precedência deliberada**:

- `apps/api/src/shared/http/middlewares/ensureCarveOutOuEntitlement.ts:25` — *"`withTenant` roda
  antes e barra tenant suspenso — abuso continua sendo cortado na hora."* É **um dos cinco
  argumentos que justificam a carve-out existir**: ela só é segura porque a suspensão continua
  cortando.
- `apps/api/src/core/admin/services/escrita/AlterarStatusTenantService.ts:26-27` —
  *"`publicRoutes.ts` monta `withTenant` para TODAS as rotas públicas → `404` também nas de
  carve-out"*, listado como efeito **pretendido** da alavanca da 0010.
- `apps/api/src/core/subscriptions/assinatura.http.spec.ts:209` — o teste
  *"PRECEDÊNCIA: tenant suspenso ⇒ 404, mesmo com assinatura ATIVA e mesmo na carve-out"*, cujo
  comentário diz que ele existe "para que continue sendo" verdade depois da 0004.

Reabrir isso não é "uma spec da api pendente": é **propor derrubar um teste que existe de
propósito**. A spec pode continuar registrando o custo humano (quem tem reserva perde o
cancelamento self-service), mas precisa dizer que a decisão **foi tomada**, onde, e o que custaria
revertê-la.

---

## 🟡 Ajustes

### C1 — O crit. 4 fecha uma porta e deixa duas abertas

`refetchOnWindowFocus` não é o único caminho de volta ao servidor numa query errada:

- `queryObserver.js:64-69` → `shouldFetchOnReconnect()` usa **`refetchOnReconnect`**, default
  `true`, que a spec **não menciona**. Num celular saindo do sono, `visibilitychange` **e**
  `online` disparam.
- `queryObserver.js:444-448` → `shouldFetchOnMount`/`retryOnMount` (default `true`) refazem a
  query errada a cada montagem.

O predicado do crit. 4 tem que valer para os dois primeiros, e o crit. precisa decidir sobre
`retryOnMount`.

### C2 — O Risco 3 é factualmente falso e se autocontradiz na mesma frase

A spec diz: *"se um dia a api devolver um `4xx` genuinamente transitório… **Nenhum existe hoje**;
o `429` é o candidato natural"*. Existem hoje, e são vários:
`409 SLOT_INDISPONIVEL`/`SLOT_EM_HOLD` (`CriarHoldService.ts:159,171`), `429 MUITOS_HOLDS`
(`:189`), `409 HOLD_EXPIRADO` (`ConfirmarReservaService.ts:57,67`).

✅ **Mas são todos de mutation**, e mutations são `retry: 0` — então o crit. 2, aplicado a
`queries`, não os toca. O achado é do **texto**, não da regra. O único `4xx` transitório
alcançável **por query** é o `429` do `rateLimitPublicoLeitura` (60/min, janela de 60s) — e esse
é justamente o que menos deve ser re-tentado automaticamente.

### C3 — A spec não diz **onde** mora o guard do 404, e o precedente aponta para o lugar errado

O comentário de `apps/agendar/src/pages/AgendarPage.tsx:90-95` explica que a detecção do `402`
**não** ficou no `TemaTenant` *justamente porque a página de token sobrevive pela carve-out* —
derrubá-la ali mataria a tela de quem só quer consultar a reserva.

Para o `TENANT_NOT_FOUND` **essa razão não existe**: `withTenant` derruba as duas superfícies
igualmente. Logo o guard do 404 **pode e deve** morar no `TemaTenant`, que já monta
`usePersonalizacao` nas duas rotas (`TemaTenant.tsx:24-26`) — cobrindo os crits. 6 e 11 de uma
vez só.

⚠️ Quem seguir o precedente **ao pé da letra** vai replicá-lo no `AgendarPage` e deixar o crit.
11 sem implementação. Combina com o **B2**.

### C4 — A spec não exige mobile-first

`apps/agendar/CLAUDE.md` abre com *"Superfície pública e anônima… **Mobile-first**"*. Os crits. 6
e 7 descrevem a tela sem dizer isso. O precedente acerta sozinho
(`AgendamentoIndisponivel.tsx`, `max-w-md` centrado), mas o que não está escrito não é aceite —
ainda mais numa spec redigida logo depois de uma feature **desktop-first** (a core/0010).

### C5 — A spec declara uma suíte de testes sem declarar a dependência

O §Dentro promete *"a primeira suíte de testes do `apps/agendar` (`vitest` em ambiente `node`)"*,
mas `apps/agendar/package.json` **não tem `vitest`** nas devDependencies e não tem script
`test` — só `lint` e `typecheck`.

⚠️ É a repetição literal do achado **B5b** do critique da core/0010, que pegou exatamente isso no
`apps/admin`. Sem uma tarefa que acrescente a dependência e o script, o aceite falha no fim em
vez de no começo.

### C6 — O crit. 7 descarta a única saída acionável que o precedente oferece

`AgendamentoIndisponivel.tsx:51-54` fecha com *"entre em contato diretamente com o
estabelecimento"* — um caminho que resolve. O crit. 7 oferece "tente novamente mais tarde" + um
botão que **não vai funcionar enquanto durar a suspensão**.

Para quem tem horário marcado e quer **cancelar** (o cenário do crit. 11), isso é precisamente o
beco sem saída. A **D2** invoca o precedente do `AgendamentoIndisponivel`, mas o precedente
inclui a saída que o crit. 7 joga fora. Sugerir contato com o estabelecimento é **neutro** e
verdadeiro nas duas causas possíveis — cabe no texto sem virar oráculo.

### C7 — Citação errada: a carve-out não está documentada onde a spec diz

A spec afirma que a carve-out é *"documentada em `AgendamentoIndisponivel.tsx`"*. O arquivo não
menciona carve-out nenhuma. A documentação real está em `ensureCarveOutOuEntitlement.ts:7-26` e
`publicRoutes.ts:32-39`; no front, o que chega perto é o comentário de `AgendarPage.tsx:90-95`.

### C8 — Erros de linha

| Spec afirma | Real |
|---|---|
| `AgendarPage.tsx:241` renderiza `<Carregando />` | **`:239`** |
| `apps/admin/src/main.tsx:13-21` | o bloco é **13-41**; `retry: false` em **:24**, `refetchOnWindowFocus: false` em **:38** |
| `withTenant.ts:21` recusa tenant não-ativo | **`:22`** (`:21` é linha em branco) |
| `withTenant.ts:22-27` (o `AppError`) | **23-27** |

✅ Confirmados corretos: `main.tsx:9`, `format.ts:52`, `retry: 3` + backoff, "até 4 requisições
por query", e a ausência de suíte no `agendar`.

### C9 — O item #60 do roadmap fecharia pela metade, e o painel sumiria da fila

`specs/system/roadmap.md` declara o **#60** com escopo **"Eixo: agendar (+ painel)"** e cita
`apps/painel/src/main.tsx:10` no mesmo parágrafo. Pela **D3**, esta spec entrega só a metade
`agendar`. Se a 0018 marcar ☑ no #60, o painel desaparece sem nunca ter sido corrigido.

**Correção:** abrir o item do painel **antes** de fechar o #60, e deixar escrito que o #60 fecha
parcial. O **#61** é 100% coberto e fecha limpo.

### C10 — Duas referências a "0008" sem prefixo de eixo

A spec escreve *"item aberto desde a **0008**"* duas vezes. Num documento de eixo
`module:agendamento`, "0008" lê como `modules/agendamento/0008-personalizacao-white-label`. O
pretendido é `core/0008-area-administrativa`. A spec já prefixa certo em outros pontos
("core/0010", "spec do módulo 0004") — faltou aqui.

### C11 — A justificativa do crit. 4 está supervalorizada

A spec justifica manter o refetch no foco com *"dois consumidores disputam o mesmo slot"*.
Verdadeiro, mas mitiga o race errado: no fluxo de carrinho o horário escolhido fica **sem hold**
até `finalizar()` (`AgendarPage.tsx:105-113, 128-145`), e `refetchOnWindowFocus` **não revalida
os itens do carrinho**. Quem defende de verdade é o servidor
(`CriarHoldService.ts:159,171`), já com texto claro em `format.ts:48-49`.

Refetch-no-foco aqui é **conforto, não correção** — e a spec o usa como razão para não
simplificar. A conclusão pode continuar a mesma; o argumento precisa ser honesto.

---

## 🟢 O que resistiu à falsificação

- **A medição do Defeito A, e o motivo alegado.** O retryer do 5.101.2 pausa mesmo sem foco
  (`retryer.js:42` `canContinue = () => focusManager.isFocused() && …`, `:97` `return
  canContinue() ? void 0 : pause()`). Os "2 pedidos e zero em 115s" são **internamente
  consistentes** com a biblioteca. A ressalva de que a metade "aba visível" não foi reproduzida é
  honesta e continua sendo o Risco 2.
- **O precedente do `AgendamentoIndisponivel` se aplica** — e a spec o **subestima** (ver C3).
- **Crit. 10 confirmado:** no 404 a personalização falha junto (`publicRoutes.ts:54` monta
  `withTenant` antes de tudo), então a tela é sempre a versão neutra.
- **`nome` vazio não quebra a tela:** `AgendamentoIndisponivel.tsx:46-48` tem ternário explícito,
  e os `rotulos` vêm de `ROTULOS_PADRAO`. Não existe "Agendamento de " sem nome.
- **"api: nenhum impacto" resiste.** Nenhuma suíte da api assere sobre contagem de requisições do
  cliente ou política de retry; todas usam `supertest` direto contra o `app`.
- **Sem oráculo por timing, header, `400` ou rota de fuga.** Os dois ramos do 404 saem do mesmo
  `findUnique` sem trabalho adicional; `TENANT_REQUIRED` é inalcançável na superfície pública
  (o mount garante o param); nenhuma rota pública escapa do `withTenant`; os headers do
  rate-limit são idênticos nos dois casos e o limitador roda antes do lookup.
- **`0018` está livre e o eixo está certo.** Percorrido `git log --all`: 0001–0004, 0006–0017 e
  a 0018. O buraco no 0005 do eixo é pré-existente (o `0005-stripe-billing` é do eixo core), e o
  CLAUDE.md pede numeração sequencial, não densa.
- **`context-map.md` não fica mentindo** — ele não enumera specs de módulo, e a spec não muda
  contrato, superfície nem direção de dependência.

---

## Correções necessárias para virar GO

1. **B1** — dizer que a política vale só para `queries`; `mutations` seguem `retry: 0`, com o
   motivo (POST não-idempotente → hold duplicado → auto-bloqueio).
2. **B2** — reescrever o crit. 11: o defeito da página de token é a mensagem sem saída, não o
   spinner; ela exige os crits. 6 e 7, não só a política.
3. **B3** — tirar o `402` da regra do crit. 4 **ou** dar ao `AgendamentoIndisponivel` o botão de
   re-tentar. E corrigir a §Invariante 2, que afirma algo falso sobre a permanência do 402.
4. **B4** — reduzir a justificativa da §Invariante 3 ao que é verdade e nomear o oráculo
   parcial 200/402/404 como resíduo pré-existente.
5. **B5** — reescrever a §Riscos 1: a decisão foi tomada, está em três lugares e travada por
   `assinatura.http.spec.ts:209`; o que existe é custo registrado, não pergunta aberta.
6. **C1–C11** — os ajustes acima, sendo **C3** e **C5** os que mais custam se ficarem para depois
   (onde mora o guard, e a dependência de teste que não existe).

Depois disso, a spec vira **GO**. Nada aqui pede mudar a intenção nem a direção — pede que os
critérios digam o que a implementação precisa saber.

---

## Correções aplicadas (revisão 2 da spec)

Todas as 5 bloqueantes e as 11 de ajuste foram incorporadas. O veredito passa a **GO**.

| | Como foi resolvido |
|---|---|
| **B1** | Virou o **crit. 4** e a decisão **D5**, com o mecanismo do dano escrito (POST não-idempotente → hold duplicado → `MUITOS_HOLDS`). Reforçado na §Invariante 3, que agora diz que endurecer a leitura e afrouxar a escrita seria pior que não fazer nada. |
| **B2** | Virou o **Defeito D**, seção própria com a tabela `isPending` × `isLoading`. O crit. 11 antigo virou o **crit. 14**, exigindo os crits. 8 e 9. |
| **B3** | Decisão **D7** (o `AgendamentoIndisponivel` ganha botão) + **crit. 12** + §Invariante 2 reescrita com a evidência de `EntitlementsService.ts:96-103`. A opção "tirar o 402 da regra" foi descartada: dar o botão torna explícito o que hoje é efeito colateral do default. |
| **B4** | §Invariante 3 reescrita: a tabela `200`/`402`/`404` está lá, nomeada como **resíduo pré-existente herdado da 0004**, e a afirmação foi reduzida ao par que de fato está fechado — com a evidência do `throw` único e do `findUnique` compartilhado. Entrou também em §Escopo/Fora. |
| **B5** | §Riscos 1 reescrita com as três citações e o teste que trava a precedência. O custo humano continua registrado; a pergunta deixou de ser apresentada como aberta. |
| **C1** | Crit. 5 agora cobre `refetchOnWindowFocus` **e** `refetchOnReconnect`, e exige decisão explícita sobre `retryOnMount`. |
| **C2** | §Riscos 3 reescrita: os `4xx` transitórios existem e estão nomeados; a razão de não afetarem o crit. 2 (são todos de mutation) está escrita. |
| **C3** | Virou a decisão **D6**, com seção própria explicando por que o guard do 404 vai para o `TemaTenant` e o do 402 não foi. |
| **C4** | Crit. 11 (mobile-first), citando o `apps/agendar/CLAUDE.md` e o motivo de ter escapado. |
| **C5** | §Escopo/Dentro agora exige a **dependência** e o **script**, não só a suíte. |
| **C6** | Crit. 9 ganhou a saída acionável (contato com o estabelecimento), com o argumento de quem quer cancelar. |
| **C7** | Citação corrigida — a carve-out não está documentada no `AgendamentoIndisponivel.tsx`. |
| **C8** | Linhas corrigidas: `AgendarPage.tsx:239`, `admin/main.tsx:13-41`, `withTenant.ts:22` e `:23-27`. |
| **C9** | §Escopo/Fora e §Riscos 4 registram que o #60 fecha **parcial** e que o item do painel precisa nascer antes. |
| **C10** | As duas menções viraram **core/0008**. |
| **C11** | Crit. 6 assume que refetch-no-foco é conforto e não correção, com o race real (carrinho sem hold) nomeado. |

⚠️ **O que a revisão 2 NÃO resolve, e não deve:** o resíduo do oráculo `200`/`402`/`404` (é
anterior e mais largo que esta spec) e a precedência do `404` sobre a carve-out (é decisão
tomada). Os dois estão declarados em §Escopo/Fora e §Riscos.
