# invariantes-guard — [0014] Cache do painel isolado por sessão

- Alvo: `spec.md`, `plan.md` e `tasks.md` desta pasta (planejamento; código ainda não escrito).
- Data: 2026-09-24.
- Base conferida: `apps/painel/src` em `staging` e `@tanstack/query-core` 5.101.2
  (`node_modules/.pnpm/@tanstack+query-core@5.101.2/node_modules/@tanstack/query-core/build/modern`,
  abreviado abaixo como `qc/`).

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **NO-GO**: um cenário concreto (V1) passa pelo plano implementado. O ajuste é pequeno |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO** |

**Global: NO-GO.** Resolvido o V1 (ajuste A1, com o teste A1-T8) e aplicados A2 a A4, vira GO.

---

## Invariante 1 — Isolamento por tenant

### O que o plano garante de fato (conferido na lib)

- **Query em voo (C3/D4) se sustenta, inclusive com a chave recriada antes da resposta.**
  `QueryCache.remove` chama `query.destroy()` (`qc/queryCache.js:39-48`), que chama
  `cancel({ silent: true })` (`qc/query.js:86-89`). O retryer rejeita com `CancelledError`
  (`qc/retryer.js:30-34`), e o `resolve` que chega depois é ignorado, porque a promessa já
  está resolvida (`qc/retryer.js:44-49`). No `fetch`, o ramo `silent` devolve a promessa
  rejeitada sem `setData` (`qc/query.js:309-311`). Se B recria a chave antes da resposta de A,
  nasce um **objeto `Query` novo** (`qc/queryCache.js:13-28`). A resposta de A só alcançaria o
  objeto órfão, e nem isso acontece, porque foi cancelada. Mesmo o `scheduleGc` do órfão
  (`qc/query.js:333-335`) não derruba a query nova: `remove` só apaga do mapa se
  `queryInMap === query` (`qc/queryCache.js:43-45`).
  ⚠️ O cancelamento é **só do lado da lib**. Nenhum `queryFn` do painel usa `signal`, então o
  axios não aborta: a requisição de A chega ao servidor com o cookie de A. Não vaza nada para B,
  mas o T4 precisa testar "não grava", e não "não requisita".
- **`refetchInterval` (`useAssinaturaAguardandoPagamento`, `hooks/useAssinatura.ts:37-44`)**:
  o timer mora no `QueryObserver` e morre no desmonte do `AssinaturaPage`, que acontece na
  mesma renderização em que o `Protegida` troca a árvore por `<Navigate>` (`routes.tsx:26-35`).
  Se disparasse antes, atingiria a query órfã, sem cookie, e cairia em `401`. Sem vazamento.
- **Estado fora do react-query** (P5 do plano):
  - `tenant` do `AuthContext` é zerado (`AuthContext.tsx:63`), e o plano mantém isso.
  - As CSS vars do `TemaPainel` são removidas no cleanup (`TemaPainel.tsx:25`) e reaplicadas a
    partir de uma query nova no login de B.
  - `useConflitosExpediente` e os formulários são estado de componente e morrem no desmonte.
  - `ConfirmProvider` (`main.tsx:20`) sobrevive, mas um diálogo aberto cobre o botão Sair.
  - Toasts (`ToastContext.tsx:43-48`) sobrevivem ao `sair`. Os textos disparados depois de
    `mutateAsync` são fixos ("Reserva cancelada.", "Serviço atualizado." e parecidos, em
    `ReservaDetalheSheet.tsx:51`, `ServicosPage.tsx:123` etc.), e os `onSuccess` de `mutate(...)`
    por chamada não disparam depois do desmonte, porque o `MutationObserver` só os chama com
    ouvinte (`qc/mutationObserver.js:77`). A exclusão da spec é aceitável.
  - Não há `localStorage`, `sessionStorage` nem variável de módulo com dado de tenant (grep vazio).
  - Cache HTTP do navegador: a api não manda `Cache-Control` nem `Last-Modified` (grep vazio em
    `apps/api/src`). O Express põe só `ETag`, então não há frescor heurístico e toda resposta é
    revalidada. B não recebe corpo de A por aí.
- **Portas de sessão (P1)** confirmadas: `estabelecerSessao` só em `LoginPage.tsx:25` (via
  `entrar`) e `ConfirmarCadastroPage.tsx:50`; `sair` só em `AppLayout.tsx:83`;
  `RedefinirSenhaPage.tsx:85` não estabelece sessão; o `OnboardingPage` não chama nenhuma das
  duas. Não há `fetchQuery`, `prefetchQuery` nem `getQueryData` no painel.

### 🔴 V1: mutação de A em voo grava dado de A no cache de B (o plano **não** cobre)

**Mecanismo.** O plano limpa o `MutationCache` (C6) e trata isso como cobertura de mutações.
Só que `MutationCache.clear()` apenas esquece as mutações (`qc/mutationCache.js:81-88`) e **não
cancela nada**. `Mutation.execute` continua rodando e, ao resolver, chama o `onSuccess` **das
opções do hook** sem checar se a mutação ainda está no cache (`qc/mutation.js:115-128`). Quatro
hooks do painel escrevem no cache nesse callback:

- `useAtualizarConfig`: `hooks/useAgendamentoConfig.ts:14`, `qc.setQueryData(["agendamento","config"], data)`
- `useAtualizarPersonalizacao`: `hooks/usePersonalizacao.ts:20`
- `useSubirImagem`: `hooks/usePersonalizacao.ts:29`
- `useRemoverImagem`: `hooks/usePersonalizacao.ts:37`

O `qc` capturado é o mesmo `QueryClient` de módulo (`main.tsx:13`), o que continua servindo B.

**Cenário concreto** (mesmo navegador, rede lenta de celular ou túnel):

1. A está em Personalização e escolhe um logo grande. `subirImg.mutate(...)` começa com o
   cookie de A (`PersonalizacaoPage.tsx:230`).
2. Com o upload pendente, A clica em **Sair** no cabeçalho, que continua habilitado
   (`AppLayout.tsx:83`). O `POST /auth/logout` é pequeno e volta antes do upload. O `finally`
   roda `aplicarSessao(qc, null)`, limpa as queries e o `MutationCache`, e a tela vai para `/login`.
3. B entra. `aplicarSessao(qc, B)` limpa de novo, o `AppLayout` de B monta e o `TemaPainel` busca
   a personalização de B.
4. O upload de A termina. O servidor processou como A, porque o cookie foi enviado no início.
   `onSuccess` roda `qc.setQueryData(["agendamento","personalizacao"], <Personalização de A>)`
   **no cache de B**.
5. Efeitos em B:
   - o `TemaPainel` (`TemaPainel.tsx:13-14`) pinta o painel de B com a **cor de A**;
   - em Personalização, o `useEffect` (`PersonalizacaoPage.tsx:191-193`) faz `reset` do formulário
     com os valores de A: cor, rótulos, gêneros, `logoUrl` e `iconeFundoUrl` de A (o contrato está
     em `packages/contracts/src/modules/agendamento/index.ts:541-549`);
   - com `staleTime: 0` e sem novo gatilho (foco, remontagem), o dado de A **fica** lá. Se B
     salvar, o `paraInput` grava cor, ícone e rótulos de A **no tenant de B**.
   - O mesmo vale para `useAtualizarConfig`: o `ConfigPage` faz `reset(config)` com o fuso, os
     lembretes e as regras de A (`ConfigPage.tsx:125-131`).

**Por que isso é do escopo desta spec, e não item à parte:** a spec promete que o dado de A não
atravessa a troca de sessão (C3 e C6) e declara as mutações cobertas. O V1 é exatamente esse
vazamento, pela mesma fronteira, pelo mesmo cache. Ele fura a promessa que o plano faz.
Plausibilidade: a janela exige a mutação pendente durante o logout **e** o login de B, então
é estreita para JSON. Para **upload de imagem** em rede móvel, o caso motivador (balcão
compartilhado), é realista. Pela regra do guard, um cenário plausível basta para NO-GO.

### 🟠 V1b, mesma família, fora do react-query: redirecionamento ao Stripe de A

`irParaOStripe` (`AssinaturaPage.tsx:242-253`) faz `await criar()` e depois
`window.location.assign(url)`. A continuação sobrevive ao desmonte. Se A clica em "Gerenciar
assinatura" e logo em Sair, a resposta leva o navegador, já em `/login` ou na sessão de B, para
o **Billing Portal do cliente Stripe de A**, uma URL que dispensa login e mostra faturas e meio
de pagamento, e permite cancelar a assinatura. A janela é curta (1 a 3 s de criação da sessão
no Stripe) e exige duas ações de A em sequência, então é menos plausível que o V1. Não bloqueia
sozinho, mas é o mesmo defeito de "continuação assíncrona de A cruzando a fronteira". Ver A1.

### Ajustes

**A1 (obrigatório, fecha o V1): nenhuma escrita direta no cache fora de `lib/sessao.ts`.**
A solução mais simples e estrutural é trocar o `onSuccess: (data) => qc.setQueryData(KEY, data)`
dos quatro hooks por `qc.invalidateQueries({ queryKey: KEY })`. Se a mutação de A resolver
depois do login de B, a invalidação refaz a busca **com o cookie de B** e B recebe o próprio
dado. Se resolver antes do login, a chave já foi removida e a invalidação não faz nada. O custo
é um `GET` a mais depois de salvar a configuração ou a personalização.
- Estender o gate: **G4**. Fora de `lib/sessao.ts` (e dos specs), nenhum fonte chama
  `setQueryData`, qualquer que seja a chave. Isso generaliza o G1 e impede que uma feature nova
  reabra o V1.
- Adicionar ao `sessao.spec.ts` o **T8**: uma `Mutation` com `onSuccess` que escreve no cache,
  resolvida **depois** de `aplicarSessao(qc, B)`, não deixa dado de A no cache (ou, com o A1, o
  teste documenta que a invalidação só marca e não grava). A premissa P7 também precisa entrar
  na tabela: "`MutationCache.clear()` não cancela `execute` nem o `onSuccess` do hook", com
  evidência em `qc/mutation.js:115-128` e `qc/mutationCache.js:81-88`.
- A alternativa é uma **geração de sessão** em `lib/sessao.ts` (um contador incrementado em
  `aplicarSessao`, capturado em `onMutate` e conferido no `onSuccess`). Ela é mais geral e também
  resolveria o V1b (`irParaOStripe` compara a geração antes do `assign`), mas exige disciplina em
  cada hook e é justamente o tipo de regra "que alguém precisa lembrar" que a D2 recusa. A
  recomendação é o A1 com invalidação e, para o V1b, uma checagem pontual de geração **ou** um
  item registrado no roadmap.

**A2 (obrigatório): endurecer o gate G1 contra as portas que ele não enxerga.**
- O G1 casa `setQueryData`, `removeQueries` e `resetQueries` com `AUTH_ME`. Uma porta futura que
  troque a sessão por **revalidação do `me`** passaria sem limpar: `invalidateQueries`,
  `refetchQueries` ou `meQuery.refetch()` sobre `AUTH_ME`. A própria spec sugere "revalidar o
  `me`" para o caso de várias abas, e o #65 também. Se o `me` revalidado devolver B, `AUTH_ME`
  vira B **com o cache de A intacto**. O G1 precisa proibir **qualquer** uso de `AUTH_ME` ou do
  literal fora de `lib/sessao.ts`, com uma exceção nomeada: o `useQuery` de leitura em
  `AuthContext.tsx`.
- O literal precisa casar com aspas simples ou duplas e com espaço opcional
  (`/\[\s*["']auth["']\s*,\s*["']me["']/`). Do jeito escrito no plano (`"auth", "me"`), um
  `["auth","me"]` sem espaço passa.

**A3 (obrigatório registrar, é adjacente e fora do cache): logout que falha deixa a sessão de A
viva.** `POST /auth/logout` é stateless e só apaga o cookie (`apps/api/src/core/auth/routes.ts:92`,
`http/sessionCookie.ts:28-30`). Se a requisição falhar (rede caiu, túnel fora, `5xx`), o
`finally` do `sair` limpa a tela e mostra `/login`, mas **o cookie de A continua no navegador**,
e o `sair` rejeita sem nenhum aviso (`onClick={sair}`, promessa não tratada). B chega, dá F5 ou
abre uma aba nova, o `me` devolve A (`AuthContext.tsx:38-43`) e B entra no painel completo de A.
Não é vazamento de cache, então não precisa ser resolvido aqui, mas passa pelo `sair()` que esta
spec reescreve e não está registrado. Mínimo: registrar no roadmap como invariante 1. Barato e
opcional nesta spec: no `catch` do logout, um `toast.erro("Não foi possível sair. Verifique a
conexão e tente de novo.")`.

**A4 (obrigatório no texto do roadmap): o item de várias abas precisa nascer com a severidade
certa.** A exclusão é **aceitável**: exige outro mecanismo (`BroadcastChannel`), está declarada
na spec e vai para o roadmap na última tarefa. Mas o item precisa dizer que isto **é** B vendo
dado de A:
- A clica em Sair na aba 2 e B entra nela. Na aba 1, que ficou aberta, continuam a tela de A e o
  cache de A (queries inativas por até 5 minutos). O `me` com `staleTime: Infinity`
  (`AuthContext.tsx:42`) nunca revalida, então o cabeçalho mostra o **nome de A**. Com o foco, as
  queries ativas buscam de novo **com o cookie de B** e misturam dado de B sob a identidade de A.
- O `tenant` do contexto ainda é o de A, e `ReservaDetalheSheet.tsx:28,36` monta as mensagens de
  WhatsApp **para os clientes de B com o nome do estabelecimento de A**.
- O conserto sugerido para o item é `BroadcastChannel("sessao")`, que em outra aba chama
  `aplicarSessao(qc, null)` (ou recarrega). Revalidar o `me` sozinho não basta: o `UserPublic` não
  tem `tenantId` (D1c), então seria preciso comparar `user.id`, e o A2 garante que isso passe por
  `aplicarSessao`.

### Itens avaliados e aceitos como fora de escopo

- **Fluxo de `401` (#65).** Não é caminho para B ver dado de A. Com a sessão de A vencida e a aba
  aberta, o `SomenteDeslogado` (`routes.tsx:41-50`) impede B de chegar ao `/login` sem F5, e o F5
  zera a memória. B só veria o que A deixou na tela, o que é equivalente a A ter saído sem clicar
  em Sair. O teste estrutural (reforçado pelo A2) obriga o futuro #65 a passar por `aplicarSessao`.
- **`apps/admin` (R2).** Registrado nos riscos da spec. O admin cruza tenants por desenho.
- **Toasts.** Ver a seção sobre o que o plano garante.

---

## Invariante 2 — Entitlement

**GO.** Nenhuma rota nova nem alterada. A api continua sendo a autoridade: `ensureEntitlement`
devolve `402` e o interceptor desvia (`lib/api.ts:36-42`). O efeito na UI é positivo:
`ExigeAssinatura` e `useModuloLiberado` (`components/ExigeAssinatura.tsx:20-42`) deixam de decidir
com a assinatura de outro tenant. Nenhuma mutação escreve em `["assinatura"]` (grep:
`setQueryData` só nos quatro hooks do V1), então o V1 não contamina o paywall. A política da 0011
(`lib/retry.ts:199-219`) não é tocada. O refetch depois do login custa uma requisição por query,
e não quatro.

## Invariante 3 — Superfície pública endurecida

**GO.** Nenhuma rota `public/*`, nenhuma mudança na api, e o `apps/agendar` fica intocado (é
anônimo e não troca sessão). A mudança vive só no cliente privado.

---

## Resumo para o gate

- **Bloqueia:** V1, a mutação de A em voo com `setQueryData` no `onSuccess` gravando no cache de
  B. Corrige com A1 (invalidação no lugar de `setQueryData`, gate G4 e teste T8).
- **Obrigatório sem bloquear o desenho:** A2 (G1 cobrindo revalidação do `me` e literal tolerante),
  A3 (registrar o logout que falha) e A4 (item de várias abas escrito como invariante 1).
- **Recomendado:** V1b (redirecionamento ao Stripe de A), com checagem de geração ou registro no
  roadmap.

---

# Revisão 2 (2026-09-24)

Alvo: a revisão 2 de `spec.md`, `plan.md` e `tasks.md`, com a época de sessão (D5/D6), T4b/T8–T12
e G1–G4 ampliados. Base conferida: `axios` 1.18.1
(`node_modules/.pnpm/axios@1.18.1/node_modules/axios/lib/core/Axios.js`, abreviado `ax/`) e
`@tanstack/query-core` 5.101.2 (`qc/`).

## Veredito atualizado

| Invariante | Rodada 1 | Revisão 2 |
|---|---|---|
| 1. Isolamento por tenant | NO-GO (V1) | **GO com ajustes** |
| 2. Entitlement | GO | **GO** |
| 3. Superfície pública endurecida | GO | **GO** |

**Global: GO com ajustes.** Não achei cenário **atual** em que B veja, receba ou altere dado de A
pela troca de sessão numa mesma aba. Os ajustes abaixo fecham portas futuras que o gate textual
não enxerga e registram um limite do desenho.

## O que a época fecha (conferido)

- **V1 (mutação de A em voo):** a resposta de A sai com a época N. Depois do `sair` a época é
  N+1, e depois do login de B é N+2. O interceptor de época rejeita antes de a `mutationFn`
  resolver, então `Mutation.execute` vai para o `catch` (`qc/mutation.js:146`) e o `onSuccess` do
  hook (`qc/mutation.js:123-128`) não roda. Nenhum hook tem `onError` nas opções. Os
  `onError`/`onSuccess` passados em `mutate(...)` não disparam sem ouvinte
  (`qc/mutationObserver.js:77`). O `catch` do `mutateAsync` mostra o texto neutro da D6. O T12
  prova o caso de ponta a ponta.
- **V1b (Stripe):** `criar()` rejeita, o `window.location.assign` (`AssinaturaPage.tsx:246`) não
  roda, e o `catch` mostra o toast neutro. Fechado.
- **`402`/`404` tardio:** a ordem declarada na P9 é real. `ax/Axios.js:180-182` faz `push` dos
  interceptores de response na ordem de registro, e `:226-229` os encadeia com
  `.then(fulfilled, rejected)`. O de época, registrado primeiro, troca a resposta por
  `RespostaDeOutraSessao`. O de `402`/`404` recebe esse erro no ramo `rejected`, lê
  `erro?.response?.status` como `undefined` e não desvia. O T11 trava isso.
- **"A época sobe tarde demais":** não achei intercalação. O carimbo é posto no interceptor de
  request, antes do envio. O cookie é lido pelo navegador no envio, que acontece na mesma cadeia
  de microtasks (`ax/Axios.js:189-192`, sem macrotask entre carimbo e XHR). Uma resposta só chega
  em macrotask, então nada troca o cookie entre o carimbo e o envio. Os casos:
  - **Pedido de A em voo durante o `await logoutRequest()`:** carimbo N. Se chega antes do
    `finally`, grava no cache de A, que é limpo em seguida. Se chega depois, é rejeitado.
  - **Entre o `Set-Cookie` de B e a subida para N+2**, só microtasks rodam. Um pedido que saísse
    nessa janela levaria o cookie de B com carimbo N+1 e seria rejeitado. Perde-se uma resposta de
    B, nada de A vaza, e não há quem dispare esse pedido (em `/login` não há tela de tenant montada).
  - **Mutação ou query pausada offline:** a query removida é cancelada, e o `run()` pendente sai
    cedo por `isResolved()` (`qc/retryer.js:71-74`). A mutação pausada, depois do
    `MutationCache.clear()`, não é retomada: `resumePausedMutations` só percorre o que está no
    cache (`qc/mutationCache.js:109-115`), e o pedido **nunca sai**. Nenhum pedido pausado de A
    sai depois com a época e o cookie de B.
  - **Retry em backoff de uma query removida:** o `sleep` termina, o `run()` confere
    `isResolved()` e aborta (`qc/retryer.js:96-104,71-74`).
- **Fuga do cliente HTTP:** fora o `api`, só há o `fetch` da BrasilAPI (`useFeriados.ts:16`), um
  dado global, sem cookie e já limpo pelo C4. Não há outro `axios.create`, `XMLHttpRequest`,
  `EventSource` nem `WebSocket` (grep vazio).

## Achados da revisão 2

### R2-1 (ajuste): a revalidação do `me` ainda escapa do gate por caminhos que ele não lê

O G1 permite `AUTH_ME` só no `useQuery` do `AuthContext`, e o G4 proíbe
`invalidateQueries`/`refetch`/`refetchQueries` **em `AuthContext.tsx`**. Continuam passando:
1. **Mudar as opções do próprio `useQuery` permitido** (`AuthContext.tsx:38-43`), por exemplo
   `staleTime: 60_000`, `refetchOnWindowFocus: "always"` ou `refetchInterval`. É a forma mais
   natural de "revalidar o `me`" (a spec cita isso para várias abas e para o #65). O `me` volta B
   e grava em `AUTH_ME` **sem** `aplicarSessao`. O cache de A fica, e a época não sobe, porque a
   resposta tem a época atual.
2. **`invalidateQueries()` ou `refetchQueries()` sem filtro**, ou com `predicate: () => true`, em
   **qualquer** outro arquivo. Isso refaz o `meQuery` ativo mesmo com `staleTime: Infinity`, e o
   G2 não lista esses métodos.

Hoje não existe nenhum dos dois (grep). O `me` só mudaria de dono se o cookie trocasse por fora,
o que é o caso das várias abas, fora de escopo. Por isso não bloqueia, mas **a C7 promete fechar
essa porta e o gate textual não fecha**. Conserto recomendado, por construção e não por texto: o
`queryFn` do `meQuery` passa a morar em `lib/sessao.ts` (`buscarSessao(qc)`). Se o usuário
devolvido tiver `id` diferente do que está em `AUTH_ME`, e este não for `null`, ele chama
`aplicarSessao(qc, novo)`. Um teste T13 cobre: sessão A no cache, `me` devolve B, cache limpo e
época subida. Com isso, qualquer gatilho de refetch fica seguro. Se o conserto não entrar, o
mínimo é o G4 travar as opções do `useQuery` de `AUTH_ME` (`staleTime: Infinity`, sem
`refetchInterval`/`refetchOnWindowFocus`) e o G2 proibir `invalidateQueries(`/`refetchQueries(`
sem `queryKey` fora de `lib/sessao.ts`.

### R2-2 (ajuste): a época protege respostas, não intenções, e o `ConfirmProvider` fica acima da fronteira

O carimbo marca o momento do **envio**, não o da **decisão**. Uma ação decidida na sessão de A e
enviada depois da troca sai com a época **e o cookie de B**, e o servidor a aplica ao tenant de
B. No código atual, a única distância entre decisão e envio (a espera por um evento do usuário) é
o diálogo de confirmação:
- `ConfirmProvider` fica montado acima das rotas (`main.tsx:20`) e guarda `aberto`/`opcoes` no
  próprio estado (`packages/ui/src/confirm.tsx:32-33`), então **sobrevive** ao desmonte da tela
  de A.
- Os diálogos carregam dado de A: `ConflitosExpedienteSheet.tsx:51-57` mostra o **nome do cliente
  de A** ("… será avisado por e-mail do cancelamento").
- Se o diálogo estivesse aberto durante o Sair, B veria esse nome depois de entrar, e o
  "Confirmar" executaria o `mutate` capturado da tela de A com a sessão de B (por exemplo
  `removerImg.mutate("logo")` em `PersonalizacaoPage.tsx:239-247` removeria o logo **de B**).

Hoje isso não é alcançável com mouse: o `BottomSheet` cobre a tela (`fixed inset-0`,
`packages/ui/src/bottom-sheet.tsx:65-70`). Mas o diálogo não prende o foco (não há focus trap), e
dá para chegar ao "Sair" com Tab e Enter. Plausibilidade baixa, então não bloqueia. Pedido:
- registrar o limite na D5 ("a época cobre respostas, não ações pendentes de decisão");
- fechar o diálogo pendente na troca de sessão, por qualquer um destes caminhos:
  - resolver o `confirm` pendente com `false` em `aplicarSessao`;
  - montar o `ConfirmProvider` com `key` pela época;
  - no mínimo, prender o foco no `BottomSheet`.

Qualquer `setTimeout`/debounce futuro entre a decisão e o `mutate` herdaria o mesmo limite.

### R2-3 (ajuste pequeno): travas do próprio mecanismo

- O interceptor de request precisa **sobrescrever** o carimbo (`config.epocaSessao = …`), e não
  preencher só quando vazio (`??=`). Um config que já trouxesse `epocaSessao` escaparia da checagem.
  Isso cabe no T10.
- `_reiniciarEpocaParaTeste()` é exportada por código de produção. O G2 deve proibir a chamada
  fora de `*.spec.ts`, porque zerar a época em produção reabriria o V1.

### R2-4 (observação, sem ação obrigatória)

Duplo clique em Sair ou em Entrar faz a segunda resposta, com carimbo velho, rejeitar com
`RespostaDeOutraSessao`. No login, B fica logado (quem redireciona é o `SomenteDeslogado`), mas o
`LoginPage` pode mostrar o toast da D6 junto. É cosmético e não vaza nada, mas vale conferir no
fluxo manual.

## Itens da rodada 1

- **V1 e V1b:** fechados pela D5 (T10–T12).
- **A2:** parcialmente fechado. O literal com qualquer aspa ou espaçamento e o `AUTH_ME` restrito
  estão no G1. Falta o R2-1.
- **A3 (logout que falha) e A4 (várias abas):** registrados na spec (§Fora) e no `tasks.md`, com o
  texto certo (o do A4 cita o WhatsApp com o nome de A). A época é por aba (variável de módulo),
  então não muda nada entre abas, e está coerente com a exclusão.
- **P1:** reconfirmado. As portas continuam `LoginPage.tsx:25`, `ConfirmarCadastroPage.tsx:50` e
  `AppLayout.tsx:83`.

## Invariantes 2 e 3 (revisão 2)

- **2. GO.** Nenhuma rota. A época só **reforça** o paywall da UI: um `402` tardio de A não desvia
  B (T11), e o `ExigeAssinatura` de B lê uma query criada na época de B.
  `erroPermanente(RespostaDeOutraSessao)` evita re-tentar sem mexer na política de `4xx`/`5xx` da
  0011.
- **3. GO.** Sem superfície pública, api e agendar intocados.

## Resumo para o gate (revisão 2)

- **Nada bloqueia.** Invariante 1 em **GO com ajustes**:
  - R2-1: o `me` revalidado troca a sessão sem limpar. O conserto é `buscarSessao` com comparação
    de `id` e teste T13, ou travar as opções do `meQuery` e proibir `invalidateQueries`/
    `refetchQueries` sem filtro.
  - R2-2: registrar que a época cobre respostas e não intenções, e fechar o `confirm` pendente na
    troca de sessão.
  - R2-3: carimbo sempre sobrescrito e `_reiniciarEpocaParaTeste` proibida fora de spec.
- Invariantes 2 e 3 em **GO**.
