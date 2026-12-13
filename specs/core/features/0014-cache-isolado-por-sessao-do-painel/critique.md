# Critique — [0014] Cache do painel isolado por sessão

- **Veredito:** **NO-GO** (conserto pequeno e local; ver "Para virar GO")
- **Confiança:** alta. Os mecanismos foram conferidos no código-fonte da `@tanstack/query-core`
  5.101.2 e da `@tanstack/react-query` 5.101.2 instaladas, não na documentação.
- **Escopo da leitura:** `spec.md`, `plan.md`, `tasks.md`, `specs/system/invariantes.md`,
  `specs/system/context-map.md`, `apps/painel/CLAUDE.md`, `apps/painel/src/**` e
  `node_modules/.pnpm/@tanstack+query-core@5.101.2/.../build/modern/{queryCache,query,retryer,mutation,mutationCache,queryObserver}.js`
  e `@tanstack+react-query@5.101.2/.../build/modern/{useBaseQuery,index}.js`.
  Só o painel é afetado. Não houve leitor de api ou de agendar.

## Motivo do NO-GO, em uma frase

O **C3** ("uma requisição de A em voo não grava a resposta no cache depois da limpeza") vale para
**queries**, mas é **falso para mutações**. `MutationCache.clear()` não cancela nada, e quatro hooks
do painel gravam no cache pelo `onSuccess` da própria mutação. A invariante 1 do lado da UI não
fica garantida pelo desenho atual. A regra da skill é que invariante não garantida dá NO-GO.

## Achados

### 🔴 A1 — Mutação de A em voo grava dado de A no cache depois da limpeza (C3/C6 falsos para mutações)

**Evidência:**
- `mutationCache.js:81-89`: `clear()` só emite `removed` e esvazia o `Set`. Não chama `cancel`
  nem `destroy` em nenhuma mutação, e a `Mutation` nem tem `cancel` exposto.
- `mutation.js` (`execute`): depois de `await this.#retryer.start()`, chama
  `this.options.onSuccess?.(data, …)` **sem checar** se a mutação ainda está no cache. As opções
  do `useMutation` (nível do hook) moram em `mutation.options`, e não no observer. Por isso rodam
  mesmo com o componente desmontado.
- O painel grava no cache pelo `onSuccess` do hook em quatro lugares:
  `usePersonalizacao.ts:20,29,37` (`atualizar`, **upload de imagem**, remover imagem) e
  `useAgendamentoConfig.ts:14`. Todos fazem `qc.setQueryData(KEY, data)`.

**Cenário:** A sobe um logo (upload lento, no celular) e clica em **Sair**. O `logout` volta,
`aplicarSessao(null)` limpa e B entra. **Depois** do login de B, a resposta do upload de A chega.
O `onSuccess` grava a personalização de A em `["agendamento","personalizacao"]`, e o `TemaPainel`
(`TemaPainel.tsx:13-14`) pinta o painel de B com a cor de A, além de mostrar o logo de A na
Personalização. O C2 não salva esse caso, porque a limpeza do login de B já rodou antes de a
resposta chegar.

Os `onSuccess: invalidar` (`useServicos`, `useProfissionais`, `useReservas`, `useDisponibilidade`)
são inofensivos: só invalidam, e o refetch vai com o cookie de B.

**O T6 não pega isso.** Ele confere que `getMutationCache().getAll()` fica vazio, e fica mesmo,
com a mutação ainda viva fora do cache.

**Conserto sugerido (continua "num lugar só", no espírito do C7):** uma **época de sessão** em
`lib/sessao.ts`, que `aplicarSessao` incrementa. Um interceptor de **request** em `lib/api.ts`
carimba `config.epoca`, e um interceptor de **response** (sucesso **e** erro) rejeita com um erro
próprio (ex.: `RespostaDeOutraSessao`) quando o carimbo difere da época atual. Isso faz a mutação
cair no `catch`, e o `onSuccess` não roda. A ordem já funciona: o `logout` e o `login` recebem a
resposta **antes** de `aplicarSessao` subir a época. Alternativa equivalente: um `AbortController`
por época, repassado como `signal` pelo interceptor, que também corta a requisição de rede. Em
qualquer das duas:
- a spec precisa estender o C3 explicitamente a mutações e ajustar o D4. O D4 continua certo para
  queries, mas a remoção não basta para mutações;
- um teste novo, **T8**: mutação com `onSuccess: setQueryData` resolvida depois de
  `aplicarSessao` não deixa dado no cache. Sem o conserto, o teste precisa falhar;
- o erro de época precisa ser `4xx`-like ou reconhecido como permanente pelo `erroPermanente` de
  `lib/retry.ts`, senão a query re-tenta. Também não pode virar toast de `mensagemErro`. Vale
  conferir onde as telas tratam erro de mutação.

Outra saída seria aceitar o resíduo: registrar na spec como risco aceito, com o cenário acima, e
abrir item no roadmap. Isso muda o C3, e a decisão é do Augusto. Não é ajuste de redação.

### 🟡 A2 — O G1/G2 deixam passar a forma mais provável de reabrir o D3

O G2 casa só `queryClient.clear()`/`qc.clear()`. Passam pelos dois guardas:
- `queryClient.removeQueries()` **sem filtro**, que remove também o `AUTH_ME`. É exatamente o
  efeito do `clear()` que o D3 proíbe.
- `resetQueries()` sem filtro, que zera o `AUTH_ME` para o estado inicial.
- `qc.getQueryCache().clear()`, ou `.clear()` chamado de uma variável com outro nome (`cliente`,
  `client`).
- `setQueriesData({ queryKey: ["auth"] }, …)`, que escreve na sessão sem o literal `"auth", "me"`.

Além disso, o literal precisa ser casado com normalização de aspas e espaços: `'auth','me'` e
`"auth","me"`.

**Ajuste:** fora de `lib/sessao.ts`, o G2 deve proibir **qualquer** `removeQueries(`,
`resetQueries(`, `setQueriesData(` e `.clear(` sobre cache de query. Hoje não há nenhuma
ocorrência em `apps/painel/src` (conferido por grep), então a proibição sai de graça. O literal de
`["auth"` também entra na lista.

### 🟡 A3 — O T5 só trava o D3 se a asserção for no observer, e não no cache

Com `qc.clear()` seguido de `setQueryData(AUTH_ME, null)`, `qc.getQueryData(AUTH_ME)` devolve
`null` **do mesmo jeito**: o `build` cria uma query nova (`queryCache.js:13-28`). O que quebra é o
observer, que continua preso ao objeto removido (`queryObserver.js:411-422`, o `#updateQuery` só
religa numa próxima `setOptions`/renderização, e `useBaseQuery.js:55,70`). Se o T5 conferir
`qc.getQueryData`, ele **passa com a implementação errada**.

**Ajuste:** o T5 deve conferir `observer.getCurrentResult().data === null` **e** que o listener do
`observer.subscribe` foi chamado. Detalhe de montagem em `node`: o observer precisa de
`staleTime: Infinity` e de dado semeado antes do `subscribe`, ou `enabled: false`. Sem isso o
`onSubscribe` dispara um fetch sem `queryFn` útil. A tarefa já pede a mutação local com
`qc.clear()`, que é o jeito certo de provar isso. Vale deixar explícito no plano **onde** o T5
confere.

### 🟡 A4 — O T4 vai gerar rejeição não tratada se não capturar o `CancelledError`

`query.js:308-311`: com cancelamento `silent`, o `fetch` devolve `this.#retryer.promise`, que foi
rejeitado com `CancelledError` (`retryer.js:30-34`). Então o `qc.fetchQuery(...)` do T4
**rejeita**. Se o teste não fizer `await expect(p).rejects…` ou `.catch`, o vitest acusa rejeição
não tratada e o teste fica vermelho, ou pior, instável.

**Ajuste:** o T4 deve afirmar a rejeição (`CancelledError`, exportado pela query-core) e, depois de
resolver o deferred, `qc.getQueryData(chave) === undefined`.

Também vale um **T4b**, o caso levantado no mandato: A em voo, limpeza, **B cria a mesma chave**
(nova `fetchQuery` ou `setQueryData`), e só então a resposta de A chega. Pelo código, a resposta de
A não cai na query de B: o `setData` só roda no `try` do `fetch` do objeto antigo
(`query.js:291-300`), e o `thenable` já foi rejeitado. O T4b trava isso contra upgrade da lib.

### 🟢 A5 — P1 confirmada

`grep` em `apps/painel/src` por `setQueryData|estabelecerSessao|entrar(|sair(|useQueryClient`:
as únicas escritas de sessão são `AuthContext.tsx:49,62`. As portas são `LoginPage.tsx:25`
(`entrar`), `ConfirmarCadastroPage.tsx:50` e `AppLayout.tsx:57,83` (`sair`). A
`OnboardingPage` **não** chama `estabelecerSessao` desde a 0006, e o comentário de `routes.tsx:80-81`
("o auto-login estabelece a sessão") ficou velho. A `RedefinirSenhaPage.tsx:85` não estabelece
sessão. Os desvios de `lib/api.ts:41,62` e de `AssinaturaPage.tsx:246` usam
`window.location.assign`, que recarrega a página e zera o cache. Não há `BroadcastChannel`,
`localStorage` nem `sessionStorage`.

### 🟢 A6 — D3 confirmada

`clear()` → `remove` → `destroy` não tira o observer da lista da query removida
(`query.js:86-89`, `queryCache.js:39-48`). O `setQueryData` seguinte cria uma query **nova**
(`queryCache.js:13-28`), que ninguém observa. O `useQuery` do provider só religa no
`getOptimisticResult`/`setOptions` de uma próxima renderização (`useBaseQuery.js:55,70`,
`queryObserver.js:120-121,411-422`). Depois de um F5, `tenant` já é `null`
(`AuthContext.tsx:33`, preenchido só no login), e `setTenant(null)` não agenda renderização. O
usuário ficaria "logado" na tela. O raciocínio do plano está certo.

### 🟢 A7 — D4/P2 confirmada para queries

`queryCache.js:42` → `query.js:88` (`cancel({silent:true})`) → `retryer.js:30-34` rejeita o
`thenable`. O `resolve` posterior vira no-op (`retryer.js:44-48`), e `setData` só roda no caminho
de sucesso do `await` (`query.js:291-300`). A mesma chave recriada gera outro objeto `Query`, e a
resposta velha não chega nele.

Nuance não citada: `onCancel` chama `abortController.abort()` (`query.js:274`), mas nenhuma
`queryFn` do painel consome `signal`. A requisição HTTP **continua na rede**, e só a resposta é
descartada. Não é vazamento, mas o texto "cancela o que estiver em voo" promete mais do que
acontece. Se o conserto do A1 for por `AbortController`, isso se resolve junto.

### 🟢 A8 — Ordem do `sair` / P3 confirmada, com um adendo

`queryCache.remove` só notifica os ouvintes **do cache** (`queryCache.js:46`), e ninguém no painel
assina o cache: não há `useIsFetching`, `useIsMutating`, `useMutationState` nem
`getQueryCache().subscribe` (grep vazio). O `setQueryData(AUTH_ME, null)` renderiza o
`AuthProvider`. O `Protegida` (`routes.tsx:42-51`) é pai do `AppLayout` e troca a árvore por
`<Navigate>` antes de o `AppLayout` renderizar de novo.

Adendo: se o `logoutRequest()` **falhar** (rede), o `finally` limpa do mesmo jeito, mas o cookie
de A continua válido. Qualquer tela que chegasse a remontar buscaria com o cookie de A, e um F5
devolve A logado. O caso é pré-existente e o C2 cobre a entrada de B. Vale uma linha em Riscos,
porque o texto do plano ("fetch sem cookie, que devolve `401`") pressupõe logout bem-sucedido.

### 🟢 A9 — O problema é real

`main.tsx:13` usa só `OPCOES_PADRAO`, e `lib/retry.ts:223-269` mexe apenas em `retry`. Os valores
ficam no default: `gcTime` de 5 min, `staleTime` 0 e `refetchOnMount: true`. Ao remontar, o
observer entrega o `data` em cache com `isFetching`. Depois do login de B, o `AppLayout` monta
`TemaPainel` (personalização), `useModuloLiberado`/`ExigeAssinatura` (`["assinatura"]`) e, pelo
`index`, a Agenda (`routes.tsx:143`), tudo servido do cache de A. O cenário e os dois efeitos
colaterais da spec se confirmam.

### 🟢 A10 — Estado derivado de tenant fora do react-query

- `tenant` (useState) é zerado no `sair`.
- As CSS vars do tema são removidas no cleanup (`TemaPainel.tsx:25`), e o `TemaPainel` só vive
  dentro do `AppLayout`.
- Não há variável de módulo com dado de tenant. Os `let` de topo são todos locais de função.
- Os toasts (`ToastContext.tsx:47`) ficaram fora de escopo, com justificativa aceitável.
- O `ConfirmProvider` (`main.tsx`) fica acima das rotas, mas um diálogo aberto bloqueia o clique
  em Sair.

O único estado derivado que sobrevive é o do A1, que entra pela porta das mutações.

### ⚪ A11 — Menores (não bloqueiam)

- Citação `packages/contracts/src/core/index.ts:185-190`: o `UserPublic` está em `:184-189`.
- "Só depois grava" (tasks) não é observável: gravar e depois limpar-exceto-sessão dá o mesmo
  estado final, de forma síncrona. Nenhum T pode travar a ordem. Não é defeito, mas o critério de
  aceite não deveria prometer uma verificação que não existe.
- O G3 ("importa `aplicarSessao`") passa com import não usado. O critério real é o G1 (nenhum
  `setQueryData` de sessão fora de `lib/sessao.ts`), e basta.
- `hashKey` é re-exportado: `react-query/build/modern/index.js:2` faz
  `export * from "@tanstack/query-core"`, e a query-core exporta em `index.js:24`. P6 ✅.
- P4 ✅: o painel roda vitest sem `environment` configurado (`package.json:20`, sem
  `vitest.config`), então usa `node`.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | Resolve o caso principal (sair → entrar). O A1 deixa a janela das mutações aberta |
| Direção cross-app | Coerente: só painel, sem contrato nem api |
| Inv. 1 (isolamento) | **Não garantida por completo** (A1). Queries ✅, mutações ❌ |
| Inv. 2 (entitlement) | N/A. O efeito positivo no `ExigeAssinatura` se confirma (A9) |
| Inv. 3 (superfície pública) | N/A |
| Padrões (painel CLAUDE.md) | ✅ função pura em `lib/`, PT-BR, TanStack Query |
| Escopo | ✅. A troca entre abas e o `#65` ficam fora, com rastro no roadmap |
| Tasks ↔ plano | ✅ coerentes. Faltam T8 (A1), T4b (A4) e o endurecimento do G2 (A2) |
| Riscos/rollback | ✅ reverter um commit. Falta o adendo do logout que falha (A8) |

## Para virar GO

1. **A1:** decidir entre (a) época de sessão ou `AbortController` no `api` (recomendado), com C3 e
   D4 estendidos a mutações e o T8, e (b) aceitar o resíduo explicitamente na spec, com item no
   roadmap.
2. **A2:** o G2 proíbe `removeQueries(`/`resetQueries(`/`setQueriesData(`/`.clear(` fora de
   `lib/sessao.ts`. O G1 normaliza aspas e espaços e cobre `["auth"`.
3. **A3:** o T5 confere no observer (`getCurrentResult` + listener chamado), não no
   `qc.getQueryData`.
4. **A4:** o T4 afirma a rejeição com `CancelledError`. Acrescentar o T4b (chave recriada antes de
   a resposta velha chegar).
5. **A8:** uma linha em Riscos sobre o logout que falha.

---

## Revisão 2 (reavaliação depois das mudanças em resposta ao NO-GO)

- **Veredito:** **GO com ajustes.** Nenhum dos ajustes muda decisão ou escopo. São precisões de
  implementação e de teste.
- **Confiança:** alta. Tudo foi conferido no **axios 1.18.1** instalado
  (`node_modules/.pnpm/axios@1.18.1/node_modules/axios/lib`) e na query-core 5.101.2.

### Estado dos achados da rodada 1

| Achado | Estado | Onde foi tratado |
|---|---|---|
| A1 (mutação em voo) | ✅ fechado pela época (D5), ver R2-a abaixo | spec C3/C6/D5/D6; plan T8–T12 |
| A2 (G1/G2 frouxos) | ✅ | plan G1 (regex de `["auth"` com qualquer aspa), G2 (`removeQueries`/`resetQueries`/`setQueriesData`/`.clear(`). Hoje há **zero** `.clear(` em `apps/painel/src` (grep) |
| A3 (T5 no cache) | ✅ | plan T5 confere `getCurrentResult()` e o listener |
| A4 (T4 sem `rejects`, T4b) | ✅ | plan T4/T4b |
| A5 (comentário de `routes.tsx`) | ✅ | tasks |
| A8 (logout que falha) | ✅ | spec §Fora + roadmap |

### R2-a — A época fecha o A1, inclusive no intercalamento de microtasks? **Sim.**

1. **Ordem dos interceptores (P9).** `Axios.js:180-183` faz `push` dos de response na ordem de
   registro, e as duas cadeias (`:189-200` assíncrona, `:226-229` síncrona) os percorrem em ordem.
   Registrar o de época primeiro faz ele rodar primeiro. Quando o `ok` dele rejeita, o
   `RespostaDeOutraSessao` chega ao `erro` do par de `402`/`404` **sem `response`**. As duas
   condições de lá (`api.ts:35-41,59-63`) dão falso, e o erro só é repassado. Confere com o T11.
2. **Não dá para intercalar entre a checagem e o `onSuccess`.** Do interceptor até o
   `this.options.onSuccess` (`mutation.js:115,123`), o caminho é todo de microtasks: cadeia do
   axios, `Promise.resolve(p).then(resolve)` do retryer (`retryer.js:82`), `thenable` e os `await`
   do `execute`. Não há `setTimeout` no meio. O `notifyManager.scheduleFn` só adia a notificação dos
   listeners, não o `execute`. Cada resposta do adapter `xhr` (o default, `defaults/index.js:41`)
   chega num **task** próprio (`xhr.js:79-81`, `onloadend`), e a fila de microtasks esvazia
   inteira antes do task seguinte. Uma troca de sessão só acontece na continuação de **outra**
   resposta (login, logout ou confirmação), ou seja, em outro task. Conclusão: se a resposta passou
   pela checagem, o `onSuccess` roda antes de qualquer `aplicarSessao`. Se a troca veio antes, a
   checagem já barra. O argumento do D5 se sustenta.
3. **O carimbo fica certo mesmo com o interceptor de request assíncrono.** Sem
   `synchronous: true`, o interceptor roda num microtask depois do `api.post(...)`
   (`Axios.js:189-198`), e o `dispatchRequest` (o envio do XHR) vem **depois** dele na mesma
   cadeia. O carimbo, portanto, nunca é posterior ao envio. O cookie que vai no envio só muda
   quando chega a resposta de login ou de logout, e isso sempre acontece **antes** da continuação
   que sobe a época. Os dois desencontros possíveis:
   - carimbo velho com cookie novo: falso positivo inofensivo. A resposta de B é descartada e cai
     no D6;
   - carimbo novo com cookie velho: impossível, porque o carimbo precede o envio.
   `synchronous: true` não é necessário.
4. **Ressalva de projeto (não bloqueia):** o argumento vale enquanto os `onSuccess` do painel forem
   **síncronos até o `setQueryData`**, como hoje. Um `onSuccess: async () => { await algo();
   qc.setQueryData(...) }`, em que `algo` não passe pelo `api`, reabriria uma janela de um task.
   Vale uma linha no comentário de `lib/sessao.ts`, sem teste.

### R2-b — O carimbo sobrevive até `resposta.config`? **Sim.**

- `mergeConfig` roda **antes** dos interceptores (`Axios.js:92`). O interceptor de request escreve
  no objeto já mesclado. Mesmo que não fosse assim, chave desconhecida é preservada
  (`mergeConfig.js:121-123`, `mergeDeepProperties` como padrão).
- O mesmo objeto segue do interceptor para `dispatchRequest(config)` (`Axios.js:220` /
  `chain`), que o **muta** em vez de copiar (`dispatchRequest.js:34-48`), e daí para
  `adapter(config)`. O `xhr` monta `response.config = config`, o parâmetro original, e não o
  `_config` resolvido (`xhr.js:54-60`). Os `AxiosError` do adapter (`xhr.js:111,124,145`) também
  levam `config`.
- **Cuidado para o T10/T12:** o adapter falso **precisa** devolver `{ …, config }` com o objeto
  recebido. Um adapter que monte `config: {}` faz toda resposta parecer "de outra sessão". O T10
  pegaria isso pelo caso "sem troca passa", então o risco é só de o teste nascer confuso.

### R2-c — Algum caminho escapa? **Nenhum que leve dado de tenant.**

- **`fetch` direto:** só `useFeriados.ts:16` (BrasilAPI, dado global). P8 ✅.
- **Outros clientes:** o painel não tem outra instância de axios, nem `axios.get` direto,
  `XMLHttpRequest`, `EventSource`, `WebSocket` ou `sendBeacon` (grep). Só existe o `api` de
  `lib/api.ts:13`.
- **`onUploadProgress`/`onDownloadProgress`:** nenhum uso no painel. O upload de imagem é um
  `api.post` com `FormData` (`lib/api/agendamento.ts:122-130`), e a resposta dele passa pelo
  interceptor como qualquer outra. Se um dia surgir callback de progresso, ele roda **antes** da
  resposta e fora do interceptor. Não grava dado de servidor, mas fica a nota.
- **Stripe:** o `criarCheckout`/`criarPortal` passa pelo `api`, então o `window.location.assign`
  de `AssinaturaPage.tsx:246` não roda com resposta velha. C3 ✅.
- **Os desvios de `402`/`404`:** barrados pela ordem (R2-a.1).

### Ajustes (para o GO ficar limpo)

1. **R2-1 — `RespostaDeOutraSessao` não pode carregar a resposta original.** Se a implementação
   "embrulhar" o `AxiosError` e copiar `response` (ou guardar em `cause` com `response`), vazam
   três coisas:
   - `mensagemErro` (`lib/erros.ts:3-4`) lê `response.data.message` **antes** de `message`. O
     toast do D6 mostraria a mensagem do servidor para A, e não o texto neutro.
   - `statusErro` voltaria a ter status, e o `erroPermanente` decidiria pela faixa e não pela
     época.
   - `codigoErro` voltaria a ter `code`, e um fluxo como o `AGENDAMENTO_AFETADO`
     (`erros.ts:9-13`) reagiria a um erro de A.
   **Ajuste:** o erro só pode ter `name`/`message`. O T9 ou o T10 conferem
   `statusErro(e) === undefined`, `codigoErro(e) === undefined` e `mensagemErro(e)` igual ao texto
   do D6.
2. **R2-2:** no T10/T12, o adapter falso devolve o `config` recebido (R2-b). Vale deixar escrito
   na tarefa.
3. **R2-3:** uma linha no comentário do D5 em `lib/sessao.ts` sobre a premissa da R2-a.4
   (`onSuccess` síncrono até o `setQueryData`; resposta por task no adapter `xhr`).
4. **R2-4 (citações):** `TemaPainel.tsx:26` → `:25` (plan P5).
   `packages/contracts/src/core/index.ts:185-190` → `:184-189` (spec D1).

### Dimensões (revisão 2)

| Dimensão | Resultado |
|---|---|
| Inv. 1 (isolamento) | ✅ queries (remoção + época) e mutações/chamadas diretas (época). Resta só o toast neutro (D6, aceito) |
| Inv. 2 (entitlement) | N/A. Efeito positivo: um `402` tardio de A não desvia B (T11) |
| Inv. 3 | N/A |
| Tasks ↔ plano | ✅ coerentes. T1–T12 e G1–G4 cobertos nas tasks, com mutação local para T5, T12 e G4 |
| Testes travam o que dizem? | ✅ T5 (observer), T8 (ordem da época, observável pelo listener do cache), T10 (pega carimbo tomado na hora da resposta), T12 (falha sem interceptor). A R2-1 fecha a única asserção que faltava |
| Riscos/rollback | ✅ o upgrade do axios entrou no risco, travado pelo T11 |
