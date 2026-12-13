# Plano — [0014] Cache do painel isolado por sessão

> **Revisão 2** (depois do NO-GO do `critique.md` A1 e do `invariantes-guard.md` V1): entraram a
> época de sessão (D5/D6), os testes T4b/T8–T12, o G1 ampliado e o G4. O T5 passou a conferir o
> observer.

## Design técnico

### `apps/painel/src/lib/sessao.ts` (novo): o único lugar que troca a sessão

```ts
export const AUTH_ME = ["auth", "me"] as const;

/** Erro com que o cliente HTTP rejeita a resposta de uma requisição que saiu em outra sessão (D5). */
export class RespostaDeOutraSessao extends Error {}
export function ehRespostaDeOutraSessao(e: unknown): e is RespostaDeOutraSessao;

/** Época corrente. Sobe a cada troca de sessão. */
export function epocaAtual(): number;

/** Descarta todo dado do servidor em cache, exceto a chave de sessão (C1, C4–C6). */
export function limparDadosDaSessao(qc: QueryClient): void;

/** Troca a sessão: sobe a época, limpa e só então grava o usuário novo (ou `null`). */
export function aplicarSessao(qc: QueryClient, user: UserPublic | null): void;
```

- `limparDadosDaSessao` faz `qc.removeQueries({ predicate: q => q.queryHash !== hashKey(AUTH_ME) })`,
  comparando pelo **hash** (T7), e `qc.getMutationCache().clear()`.
- `aplicarSessao` executa, nesta ordem: **época++**, `limparDadosDaSessao(qc)` e
  `qc.setQueryData(AUTH_ME, user)`. A época sobe primeiro para que nenhuma resposta que chegue
  entre a limpeza e a gravação escape. Tudo é síncrono, então a ordem é garantia e não detalhe.
- ⚠️ **Premissa registrada no código (R2-3):** a garantia depende de os `onSuccess` serem
  síncronos até o `setQueryData`, como são hoje. Um `onSuccess` que faça `await` antes de gravar
  pode atravessar uma troca de sessão.
- A época é uma variável de módulo, o que funciona porque o painel tem um único `QueryClient` e um
  único `api`. Para os testes, `lib/sessao.ts` exporta `_reiniciarEpocaParaTeste()`, marcada como
  uso exclusivo de teste.

### `apps/painel/src/lib/api.ts`: interceptores de época

- **Request:** `config.epocaSessao = epocaAtual()` (via module augmentation de
  `InternalAxiosRequestConfig`). **Sempre sobrescreve**, nunca "só se vazio" (R2-3).
- **Response:** um par `(ok, erro)` **registrado antes** do interceptor existente de `402`/`404`
  (o axios roda os interceptores de response na ordem de registro). Se
  `resposta.config.epocaSessao !== epocaAtual()`, rejeita com `new RespostaDeOutraSessao(...)`,
  tanto no caminho de sucesso quanto no de erro. Sem config (erro sem request), repassa o erro.
  ⚠️ **O erro novo não carrega nada do original** (sem `response`, sem `cause`), porque
  `mensagemErro`, `statusErro` e `codigoErro` leem `response`. Se o erro original fosse levado
  junto, a mensagem, o status e o `code` do servidor de A voltariam a aparecer na sessão de B
  (R2-1 da crítica).
- A lógica de decisão fica numa função pura exportada, `respostaDeOutraSessao(config, epoca)`, que
  é testada sem rede. Os interceptores só a chamam.

### Revalidação do `me` passa pela troca (R2-1 do guard)

`lib/sessao.ts` exporta também `buscarSessao(qc)`, que passa a ser o `queryFn` do `meQuery`. Ele
chama `me()` e, se já havia um usuário em cache **com outro `id`**, sobe a época e limpa o cache
antes de devolver o usuário novo. Com isso, qualquer caminho que refaça o `me` (opções do
`useQuery`, `invalidateQueries()` sem filtro, um futuro fluxo entre abas) troca de sessão pela
mesma porta, **por construção** e não por gate. Teste T13.

### Remontar a árvore na troca (R2-2 do guard)

A época protege **respostas**, não ações que ainda esperam decisão. O `ConfirmProvider` fica
acima das rotas e sobrevive ao Sair, e existe diálogo com nome de cliente de A
(`ConflitosExpedienteSheet.tsx:51-57`). Por isso o `AuthProvider` guarda um contador React
(`geracao`), incrementado em `estabelecerSessao` e `sair`, e renderiza `children` sob
`<Fragment key={geracao}>`. Na troca, **toda** a árvore abaixo (o `ConfirmProvider`, as rotas e o
estado local das telas) é desmontada e montada de novo. A promessa de um confirm pendente nunca
resolve, então a ação de A não executa. O `ToastProvider` fica acima e sobrevive, com textos
neutros. Travado pelo G5.

### `apps/painel/src/lib/retry.ts`

`erroPermanente` devolve `true` para `ehRespostaDeOutraSessao(e)` **antes** da regra por status. O
erro não tem `response`, e sem isso cairia no ramo "erro de rede ⇒ re-tenta" (D6).

### `apps/painel/src/contexts/AuthContext.tsx`

Importa `AUTH_ME` e `aplicarSessao`. `estabelecerSessao` chama `aplicarSessao(qc, res.user)` e
depois `setTenant`. `sair` faz o `finally` com `aplicarSessao(qc, null)` e `setTenant(null)`. A
leitura (`useQuery` do `meQuery`) continua no provider.

**Ordem no `sair`.** A remoção não notifica os observers montados (P3). O `setQueryData` agenda a
renderização em que o `Protegida` troca a árvore por `<Navigate to="/login">`. Se alguma tela
renderizasse antes disso, recriaria a query e buscaria sem cookie: sairia um `401`, sem dado, e a
0011 não re-tenta.

## Mudanças no contrato (@aurea/contracts)
Nenhuma.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | (1) Toda troca de sessão passa por `aplicarSessao`, que limpa o cache inteiro menos a sessão. (2) As queries em voo são canceladas pela remoção. (3) As respostas de qualquer requisição (query, mutação ou chamada direta) que saiu em outra época são rejeitadas antes de chegar a `onSuccess`, `setQueryData`, redirecionamento ou interceptor de `402`/`404`. (4) Um teste estrutural impede outro arquivo de tocar a chave de sessão ou esvaziar o cache | `AuthContext.tsx:48-65`; `queryCache.js:39-48`, `query.js:86-89` (D4); `mutationCache.js:81-89`, `mutation.js:115-128` (D5); T1–T12, G1–G4 |
| Entitlement | Não se aplica: nenhuma rota. Efeitos positivos: `ExigeAssinatura` deixa de decidir com a assinatura de outro tenant, e um `402` tardio de A deixa de desviar B | `ExigeAssinatura.tsx:20-42`, `api.ts:35-67` |
| Superfície pública endurecida | Não se aplica: superfície privada, sem mudança de api | — |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| P1: as únicas portas que gravam sessão são `estabelecerSessao` (login, confirmação de cadastro) e `sair` | ✅ | `AuthContext.tsx:49,62`; `LoginPage.tsx:25`; `ConfirmarCadastroPage.tsx:50`; `AppLayout.tsx:57,83`. A `OnboardingPage` não estabelece sessão desde a 0006 (o comentário de `routes.tsx:80-81` está velho e é corrigido de passagem). A `RedefinirSenhaPage.tsx:85` não estabelece |
| P2: remover a query cancela o fetch em voo, e a resposta não volta ao cache, **nem numa query recriada com a mesma chave** | ✅ | `queryCache.js:39-48` → `query.js:86-89` → `retryer.js:30-34`; o `setData` só roda no `fetch` do objeto antigo (`query.js:291-300`). T4/T4b |
| P3: `removeQueries` não notifica os observers montados | ✅ | só `notify({type:"removed"})` no cache. `grep` sem nenhum `getQueryCache().subscribe` no painel |
| P4: a query-core roda em vitest `node` | ✅ | `retry.spec.ts` (0011) |
| P5: não há outro estado derivado de tenant fora do cache que sobreviva ao `sair` | ✅ | `tenant` zerado; CSS vars limpas no desmonte (`TemaPainel.tsx:25`); o `refetchInterval` morre com o observer; sem `localStorage`/`sessionStorage`; os textos de toast são fixos |
| P6: `hashKey` é exportado por `@tanstack/react-query` v5 | ✅ | re-export da query-core |
| **P7:** limpar o `MutationCache` **não** cancela as mutações em execução, e o `onSuccess` do hook roda mesmo assim | ✅ (e é o motivo do D5) | `mutationCache.js:81-89`, `mutation.js:115-128` |
| **P8:** toda requisição que produz efeito na tela passa pelo `api` do axios | ✅ com uma exceção inócua | `lib/api/*.ts` usam `api`. A exceção é `useFeriados.ts:16` (`fetch` na BrasilAPI), um dado global sem tenant |
| **P9:** o axios roda os interceptores de response na ordem de registro | ✅ | `InterceptorManager` + `Axios.prototype.request` (response: `push` em ordem). Travado por T11 |

## Arquivos por app (criar/alterar)
### painel
- **criar** `src/lib/sessao.ts`.
- **alterar** `src/lib/api.ts`: interceptores de época, registrados antes do de `402`/`404`.
- **alterar** `src/lib/retry.ts`: o ramo de época em `erroPermanente`.
- **alterar** `src/contexts/AuthContext.tsx`.
- **alterar** `src/routes.tsx`: só o comentário velho das linhas 80-81.
- **criar** `src/lib/sessao.spec.ts` (`QueryClient` real):
  - T1: `aplicarSessao(qc, B)` com o cache cheio de A deixa só `AUTH_ME = B`.
  - T2: `aplicarSessao(qc, null)` deixa só `AUTH_ME = null`.
  - T3: `["feriados", 2026]` também sai (sem lista de exceção).
  - T4: um `fetchQuery` de A em voo **rejeita com `CancelledError`** (asserido com `rejects`) e,
    depois de o deferred resolver, `getQueryData` é `undefined`.
  - T4b: A em voo, depois a limpeza, depois B grava a mesma chave, depois a resposta de A chega. O
    valor é o de B.
  - T5: um `QueryObserver` em `AUTH_ME` (dado semeado, `staleTime: Infinity`) continua ligado:
    depois do `sair`, `observer.getCurrentResult().data === null` **e** o listener do `subscribe`
    foi chamado. A asserção é **no observer, não no cache**, porque com `qc.clear()` o cache
    também daria `null`.
  - T6: o `MutationCache` fica vazio.
  - T7: a chave escrita como literal novo é reconhecida pelo hash e preservada.
  - T13: `buscarSessao` com usuário A em cache e `me()` devolvendo B: sobe a época, limpa as outras
    chaves e devolve B. Com o mesmo `id`, não limpa nada (refetch comum não apaga o cache).
  - T8: `aplicarSessao` sobe `epocaAtual()`, e sobe **antes** de a limpeza rodar (a ordem é
    observável por um `onSuccess`/listener de cache que lê a época).
- **criar** `src/lib/api.sessao.spec.ts`:
  - T9: `respostaDeOutraSessao` é `true` com carimbo diferente e `false` com carimbo igual. O
    `RespostaDeOutraSessao` produzido a partir de um erro `422` de A dá `statusErro`/`codigoErro`
    `undefined` e `mensagemErro` igual ao texto neutro (R2-1).
  - T10: pelo `api` real, com um adapter falso (sem rede) **que devolve o próprio `config`
    recebido** (R2-2): uma requisição sai, a sessão é trocada,
    e a resposta de `200` é rejeitada com `RespostaDeOutraSessao`. Uma requisição sem troca passa.
  - T11: um `402 ENTITLEMENT_REQUIRED` de época velha **não** chama `window.location.assign` (stub
    em `globalThis.window`). Isso prova a ordem dos interceptores.
  - T12: a mutação de ponta a ponta. Um `MutationObserver`/`qc.getMutationCache().build(...)` cuja
    `mutationFn` usa o `api` com adapter falso e cujo `onSuccess` faz `setQueryData(KEY, data)`. A
    sessão é trocada antes de a resposta chegar: `onSuccess` **não** roda e a chave fica
    `undefined`. **Este é o teste do V1/A1**, e sem a época ele falha.
  - Mais um caso em `retry.spec.ts`: `erroPermanente(new RespostaDeOutraSessao())` é `true`.
- **criar** `src/sessao.gate.spec.ts` (padrão de `apps/admin/src/guardas.gate.spec.ts`: lê `.ts`
  **e** `.tsx`, tira os comentários, ignora `*.spec.ts`):
  - G1: fora de `lib/sessao.ts`, nenhum fonte menciona `AUTH_ME`, **exceto** `AuthContext.tsx`, e
    lá só como `queryKey: AUTH_ME` do `useQuery`. Nenhum fonte (fora de `lib/sessao.ts`) tem o
    literal `["auth"` com qualquer aspa ou espaçamento (regex `\[\s*["'\x60]auth["'\x60]`).
  - G2: fora de `lib/sessao.ts`, nenhum fonte chama `removeQueries(`, `resetQueries(`,
    `setQueriesData(` ou `.clear(` (hoje há zero ocorrências, conferido por `grep`).
  - G3: `AuthContext.tsx` importa `aplicarSessao` e não chama `setQueryData(`.
  - G5: `AuthContext.tsx` renderiza `children` sob `key` de geração, e o `ConfirmProvider` está
    **abaixo** do `AuthProvider` em `main.tsx`.
  - G6: `_reiniciarEpocaParaTeste` não aparece fora de `*.spec.ts` e de `lib/sessao.ts`, e
    `invalidateQueries()`/`refetchQueries()` **sem argumento** são proibidos.
  - G4: `lib/api.ts` registra o interceptor de época **antes** do de `402`/`404` (ordem textual
    das chamadas `interceptors.response.use`), e `AuthContext.tsx` não chama `invalidateQueries`/
    `refetch`/`refetchQueries` sobre a sessão (porta de revalidação do `me` sem limpeza, achado
    A2 do guard).

## Ordem de execução
`lib/sessao.ts` + `sessao.spec.ts` → `lib/api.ts` + `retry.ts` + `api.sessao.spec.ts` →
`AuthContext.tsx` → `sessao.gate.spec.ts` → typecheck/lint/test/build → roadmap (#66 ✅; itens
novos: troca entre abas, logout que falha).

## Riscos / rollback
- **Rollback:** reverter os commits. Não há migration nem contrato.
- **Toast residual** de uma tela desmontada (D6): texto neutro, sem dado de A.
- **Troca de sessão em outra aba** e **logout que falha** ficam fora e vão para o roadmap.
- **Upgrade do TanStack Query ou do axios** que mude a semântica de `destroy` ou a ordem dos
  interceptores: T4/T4b/T11 quebram.
