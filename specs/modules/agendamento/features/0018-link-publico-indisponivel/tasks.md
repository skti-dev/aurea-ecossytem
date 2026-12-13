# Tarefas — [0018] Link público indisponível

> Branch `fix/0018-link-publico-indisponivel`, a partir de **`staging`** (não da 0010 — esta
> feature não depende de nada dela; só foi **descoberta** durante o teste manual dela).
> Baseline a não regredir: **api 446 · contracts 173 · ui 30 · admin 35 · agendar 0** (o
> `agendar` ainda não tem suíte — esta spec cria a primeira), typecheck/lint/build limpos.
> Ordem: `contracts (vazio) → api (vazio) → agendar → raiz`.
> Dentro do `agendar` a ordem é deliberada: **infra de teste → função pura testada → política →
> tela → guard → botão → texto**. A regra nasce testada antes de existir consumidor.
> Origem: [`plan.md`](./plan.md), com os achados do [`critique.md`](./critique.md) (B1–B5,
> C1–C11) já incorporados na revisão 2 da spec.

## contracts (`@aurea/contracts`)

**Nenhuma tarefa.** A feature não cria, altera nem remove schema — `TENANT_NOT_FOUND` e
`ENTITLEMENT_REQUIRED` já existem e já são o que a api devolve.

⚠️ Se alguém sentir falta de contrato aqui, o lugar de olhar é o `plan.md` §Mudanças no contrato:
a direção `contracts → api → agendar` fica **degenerada** de propósito nesta correção de
cliente, e isso **não** é sinal de que faltou modelar algo.

## api

**Nenhuma tarefa.** Zero mudança de código e zero mudança de comportamento observável.

⚠️ **Não "aproveitar" para mexer no `withTenant`.** O `404` para tenant suspenso é a alavanca da
core/0010 funcionando, é decisão tomada e está travada por
`apps/api/src/core/subscriptions/assinatura.http.spec.ts:209`. Ver `spec.md` §Riscos 1.

## painel

**Nenhuma tarefa** (decisão **D3**). Mesmo defeito, superfície diferente — ver `r-1`.

## agendar

- [x] **g-0** Branch `fix/0018-link-publico-indisponivel` criada a partir de `staging`. —
  *aceite:* a branch existe e carrega `spec.md`, `critique.md` e `plan.md`.

### Infra e a regra

- [x] **g-1** Infra de teste: `"vitest": "^2.1.1"` em `devDependencies` e `"test": "vitest run"`
  em `scripts` de `apps/agendar/package.json`. — *aceite:* `pnpm --filter @aurea/agendar test`
  executa (fica verde no `g-4`); a task `test` do Turborepo já existe (`turbo.json:19-21`) e não
  precisa de linha nova.
  ⚠️ **Não criar `vitest.config.ts`** — o `apps/admin` não tem um: o vitest herda o
  `vite.config.ts` e usa o default `environment: "node"` (premissa **P10**).
  ⚠️ **Não tocar no array `types` do `tsconfig.json`** — ele governa @types ambientes, não o
  `import { it } from "vitest"`. O admin só acrescentou `"node"` porque tem teste estrutural
  lendo `node:fs`, e isso **não** está no escopo (premissa **P11**).

- [x] **g-2** `statusErro(e: unknown): number \| undefined` em `src/lib/format.ts`, ao lado do
  `codigoErro` (`:67`). — *aceite:* mesma forma de `apps/admin/src/lib/erros.ts:24-26`; devolve
  `undefined` **de verdade** quando não houve resposta (erro de rede). Premissa **P8**.

- [x] **g-3** 🔴 `src/lib/retry.ts` — `erroPermanente(erro: unknown): boolean`, a única regra
  desta feature. — *aceite:* função **pura**, sem importar React nem montar componente; o JSDoc
  explica os dois porquês que a implementação precisa saber:
  1. **por que status e não `code`** — erro de rede não tem `response`, logo não tem status, e
     **deve** re-tentar; testar `code` não distingue isso;
  2. **por que isso não contradiz o `apps/admin`**, cujo `erros.ts:8-20` diz que "reagir ao
     `code` é regra, não refinamento" — lá o `code` escolhe a **mensagem** (há dois `429` que
     significam coisas opostas); aqui o status decide se **re-tenta**. Perguntas diferentes.
  Arquivo próprio, no padrão de `apps/admin/src/lib/sessao401.ts` — mantém a política fora do
  `format.ts`, que importa axios.

- [x] **g-4** `src/lib/retry.spec.ts` — **a primeira suíte do `apps/agendar`**. — *aceite:*
  `pnpm --filter @aurea/agendar test` **verde**, fechando o aceite do `g-1`. Casos nomeados,
  obrigatórios:
  - `400`, `402`, `404`, `429` ⇒ permanente;
  - `500`, `503` ⇒ **não** permanente;
  - 🔴 **erro de rede (objeto sem `response`) ⇒ não permanente** — é o caso que uma
    implementação por `code` erraria em silêncio;
  - 🔴 **`402` nomeadamente**, com o comentário dizendo que ele é o risco 1 do plano;
  - 🔴 🔧 **um caso que trava o escopo do predicado**: um teste que afirme que `erroPermanente`
    é consumido **só** pelo `retry` — na prática, um teste sobre o objeto de opções do `g-5`
    verificando que `retryOnMount`/`refetchOnWindowFocus`/`refetchOnReconnect` **não** foram
    definidos. É o que impede o NO-GO da invariante 2 de voltar em silêncio.
  Estilo: import explícito de `vitest`, helper `erroApi(status, code)` montando
  `{ response: { status, data: { code } } }`, `describe` em PT-BR e um JSDoc no topo dizendo
  **qual decisão o arquivo trava** — como `apps/admin/src/lib/sessao401.spec.ts:1-8`.

### A política

- [x] **g-5** 🔴 `src/main.tsx:9` — o `QueryClient` com `defaultOptions` explícitas. — *aceite:*
  **dois** blocos, e o segundo é o que não pode faltar — **invariante: superfície pública**.
  - `queries`: **só** `retry` (função — `false` se `erroPermanente`, senão teto 2).
    🔴 🔧 **`refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount` e `retryOnMount`
    ficam no DEFAULT — não recebem o predicado.** Eles são o único caminho de auto-cura de um
    estado que o servidor recalcula sozinho (`402` quando o lojista paga, `404` quando o tenant
    é reativado, `429` quando a janela rola), e congelá-los quebrou a invariante 2 em três
    cenários no `invariantes-guard.md`. ⚠️ **`retryOnMount: false` é proibido**:
    `queryObserver.js:444-448` — query em erro **sem `data`** com esse valor **nunca mais busca
    no mount**.
    ✅ Custa pouco: com o `retry` desligado para erro permanente, um foco passa a valer **1
    requisição por query em vez de 4**.
  - `mutations`: **`retry: 0` explícito**, com o motivo escrito — `criarHold` e
    `confirmarReserva` são **POST não-idempotente**; re-tentar um request cuja resposta se perdeu
    cria **hold duplicado**, e o anti-abuso conta por item
    (`apps/api/src/modules/agendamento/services/reservas/CriarHoldService.ts:181-190`), então o
    consumidor queima 2-4 dos 10/min de `rateLimitPublicoCriacao`. 🔴 🔧 **E o dano decisivo é
    no `confirmar`**: re-tentar um confirm que deu certo cai em `HOLD_EXPIRADO`, o `catch` de
    `AgendarPage.tsx:175-177` diz "o tempo para confirmar expirou" com a reserva **já
    confirmada**, e o `navigate` de `:174` nunca roda — **o consumidor perde o link da própria
    reserva**. Decisão **D5**, achado **A4**.
  - Formato: **um JSDoc por opção**, dentro do objeto, como `apps/admin/src/main.tsx:9-41`.
    ⚠️ 🔧 **Literal inline no construtor, ou `satisfies DefaultOptions`** — achado **A3**:
    extraído para uma `const` sem anotação, o excess-property check não se aplica, o
    react-query **ignora** a chave e a feature vira **no-op silencioso** com a suíte verde.
  - Munição para os comentários: `rateLimitPublico.ts:10-20` (leitura 60/min por IP) e `:23-33`
    (criação 10/min) — re-tentar 3× um `404` queima cota de um limite **anti-abuso**.

### As telas

- [x] **g-6** `src/components/LinkIndisponivel.tsx` (novo). — *aceite:* `<main>` próprio com
  `role="alert"`; **mobile-first** (`mx-auto flex min-h-screen max-w-md flex-col items-center
  justify-center gap-3 p-6 text-center`, crit. 11); paleta **neutra** (`gray-*`) e **não** a
  vermelha do `ErroBusca` — esta tela não culpa ninguém; SVG **inline** (o app se recusa a puxar
  biblioteca de ícones, `AgendamentoIndisponivel.tsx:25-26`); o texto do crit. 9:
  > Infelizmente esse link não está disponível por enquanto, tente novamente mais tarde.

  mais o botão de tentar de novo **e a saída acionável** (contato direto com o estabelecimento,
  como `AgendamentoIndisponivel.tsx:51-54`).
  🔴 **Não diz o motivo** — nada de suspensão, assinatura, pagamento ou existência do
  estabelecimento (crit. 10, decisão **D1**) — **invariante: superfície pública** (exposição
  mínima).
  Botão: `Button` de `@aurea/ui`, `variant="outline"`, `className="bg-white"` — convenção de
  `ReservaTokenPage.tsx:121-124`; o `bg-white` é necessário porque o `outline` do design system
  é transparente sobre o fundo preset.

- [x] **g-7** 🔴 O guard em `src/components/TemaTenant.tsx`. — *aceite:* **invariante:
  entitlement** (o guard não pode engolir o `402`).
  - `:25` passa a desestruturar `error` além de `data` (hoje descarta — premissa **P6**);
  - 🔴 a condição é **`codigoErro(error) === "TENANT_NOT_FOUND"`**, **nunca** `isError`
    genérico. Um guard por `isError` mostraria "link indisponível" a quem só está com a
    **assinatura vencida** (`GET /personalizacao` é entitlement-gated, `publicRoutes.ts:71`) —
    regressão direta da 0004 e do crit. 12. Os dois códigos são disjuntos porque `withTenant`
    roda antes (`publicRoutes.ts:54`);
  - posição: **depois** do `useEffect` de CSS vars (`:29-40`) e **antes** do `return` (`:42-48`)
    — regra dos hooks. Benigno: nesse caminho `cor` é `COR_PRIMARIA_PADRAO` e o ramo `else`
    (`:37`) só faz `removeProperty`, então a tela sai índigo aurea, que é o certo;
  - o guard **substitui o `return` inteiro**, sem o wrapper
    `<div className="min-h-screen" style={fundoPreset(...)}>` — precedente do `SemLink`
    (`App.tsx:37-45`), que é a outra tela de "não há tenant". Evita os dois `min-h-screen`
    empilhados;
  - 🔴 🔧 **limpar a rampa de CSS vars antes de renderizar a tela** (achado **A1**): um refetch
    que falha **mantém** `state.data`, então um tenant suspenso *depois* do primeiro
    carregamento deixa `cor` com a marca dele e a tela sairia **tingida com a identidade do
    estabelecimento suspenso** — inclusive o botão, que usa `primaria-*`
    (`packages/ui/src/button.tsx:22,38`). Corrige o crit. 13;
  - o botão chama **`refetch()`** e usa `isFetching` (padrão de `AgendarPage.tsx:244,284,333`).
    ⚠️ `refetch()`, **não** invalidação — `usePersonalizacao` tem `staleTime: 5min`
    (`useAgendamento.ts:22`, premissa **P13**).
  - *cobre as **duas** rotas do app de uma vez* (decisão **D6**, crits. 8 e 14).

- [x] **g-8** O botão de re-tentar em `src/components/AgendamentoIndisponivel.tsx`, e
  `AgendarPage.tsx:182-183` passando `onTentar`/`tentando`. — *aceite:* decisão **D7**; mesma
  convenção de botão do `g-6`; `onTentar={() => servicos.refetch()}` e
  `tentando={servicos.isFetching}` (`servicos` já está em escopo, premissa **P14**).
  ⚠️ **Por que isto é obrigatório e não enfeite:** o `402` é recalculado a cada requisição
  (`EntitlementsService.ts:96-103`, `situacaoDaLinha(sub, new Date())`), e hoje aquela tela **se
  cura sozinha** só por causa do `staleTime: 0` + refetch no foco que o `g-5` desliga. Sem o
  botão, o `g-5` a transforma num estado morto que só sai com F5 — contra os crits. 7 e 12.

- [x] **g-9** Atualizar o comentário de `src/pages/AgendarPage.tsx:90-96`. — *aceite:* ele hoje
  argumenta que a detecção **não** foi para o `TemaTenant` porque isso "derrubaria junto a tela
  de quem só quer consultar a reserva que já tem". Depois do `g-7` isso passa a **mentir** sobre
  o código ao lado. O texto novo diz que o `402` fica aqui e o `404` vai para o `TemaTenant`,
  **com a razão**: a carve-out mantém a página de token viva no `402`, mas o `404` do
  `withTenant` derruba as duas rotas igualmente.

- [x] **g-10** `src/lib/format.ts:52` — o texto de `MENSAGENS.TENANT_NOT_FOUND`. — *aceite:* sai
  "Link de agendamento inválido."; entra o texto do crit. 9. O comentário registra que, com o
  guard do `g-7`, este mapa só sobra para o caminho de **mutation** — um tenant suspenso no meio
  da sessão faz o "Finalizar" responder `404` e o toast ainda usaria este texto.

## raiz

- [x] **r-1** ⚠️ **FEITA NA `feat/0010-interface-area-administrativa`, e não aqui** (commit
  `0feebe2`). A seção N do roadmap nasceu no commit `2e27fb7` daquela branch e **não existe na
  `staging`**, de onde esta sai: o `specs/system/roadmap.md` desta branch termina na seção **K**
  e não tem o que marcar. Escrever a seção aqui duplicaria o texto e garantiria conflito no
  merge das duas. ⇒ o `roadmap.md` **não é tocado por esta branch**, de propósito. — *aceite:*
  **nesta ordem**, senão o painel some da fila:
  1. **abrir um item novo** para o `apps/painel` (mesmo `new QueryClient()` cru,
     `apps/painel/src/main.tsx:10`), com o motivo de ter ficado fora (decisão **D3**: superfície
     privada, o `401` já tem fluxo próprio, não há link público quebrado na mão de anônimo);
  2. só então marcar o **#60** como fechado, **anotando que é fechamento parcial** — ele foi
     escrito com escopo "agendar (+ painel)";
  3. marcar o **#61** como fechado — esse é coberto por inteiro.

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/agendar typecheck` e `lint` sem novos erros
- [x] 🆕 `pnpm --filter @aurea/agendar test` **verde** — **17 casos**, a **5ª** suíte do monorepo, e a segunda
      de um app web
- [x] `pnpm --filter @aurea/api test` verde — **370, sem mudança**. ⚠️ O `446` desta linha era o
      número da `feat/0010`, não o da `staging`: a core/0010 acrescenta ~76 testes de api que não
      estão nesta base. O que a linha queria provar está provado de forma mais forte —
      `git diff staging...HEAD -- apps/api packages/contracts packages/ui` é **vazio**
- [x] `pnpm --filter @aurea/agendar build` limpo
- [x] **Fluxo manual — do Augusto** (`spec.md` §Riscos 2), e ele tem um passo que não é opcional:
  - abrir o link de um tenant **suspenso** (o `barbearia-do-ze` está suspenso de propósito desde
    o teste da core/0010) e ver a tela do `g-6`, com o texto e os dois caminhos;
  - 🔴 ✅ **com a aba à vista, as chamadas CESSAM** — confirmado pelo Augusto no teste funcional
    de 2026-08-19, depois da correção. Era o único item do aceite que a spec não sabia responder
    (§Riscos 2), e a resposta fecha o risco: **não há um segundo laço**. A causa era só a do
    Defeito A;
  - abrir o link de um tenant com assinatura vencida e confirmar que aparece o
    `AgendamentoIndisponivel` (**não** a tela nova) — é o teste do risco 1;
  - abrir `/:tenantSlug/reserva/:token` de um tenant suspenso e ver a mesma tela do `g-6`, não a
    caixinha vermelha;
  - conferir em 375px (mobile-first, crit. 11).
- [x] 🔴 🔧 **Os três cenários do `invariantes-guard`, conferidos à mão** (são os que o NO-GO
      apontou e nenhum teste de unidade alcança):
  - suspender um tenant, abrir o link, **reativar** com a assinatura vencida e apertar "tentar de
    novo" ⇒ tem que aparecer o `AgendamentoIndisponivel`, **não** a caixa vermelha do `ErroBusca`;
  - com a tela de indisponibilidade aberta, liberar a assinatura ⇒ a página volta **com nome,
    logo e rótulos** do estabelecimento, não genérica;
  - abrir `/:tenantSlug/reserva/:token` de um tenant com assinatura vencida **dentro** da janela
    da carve-out ⇒ a reserva aparece **com a marca**, não sem.
- [x] 🟢 **Ganho colateral a conferir:** a tela de `AgendamentoIndisponivel` passa a aparecer na
      **primeira** resposta, e não depois de ~4 requisições e alguns segundos — hoje `useServicos`
      herda `retry: 3` (`useAgendamento.ts:26-31`). Ninguém pediu; é de graça e vale registrar.

---

✅ **DoD fechada em 2026-08-19.** Teste funcional feito pelo Augusto (browser, ambiente de dev
com o `barbearia-do-ze` suspenso), incluindo os três cenários do `invariantes-guard` e a
conferência em 375px. Os fixtures de banco usados no teste foram desfeitos.

⚠️ A `r-1` continua sendo a única tarefa executada **fora** desta branch — ver a nota nela.
