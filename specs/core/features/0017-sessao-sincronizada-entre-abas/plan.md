# Plano — [0017] Sessão do painel sincronizada entre abas

## Design técnico

Tudo mora em `apps/painel/src/lib/sessao.ts`, que continua sendo a **única** porta de troca de
sessão (gate da 0014). O `AuthContext` só assina.

### D1 — Um canal, uma mensagem

`BroadcastChannel("aurea:painel:sessao")`, criado sob demanda numa variável de módulo (o painel
tem um `QueryClient` só, como a época). A mensagem é

```ts
{ tipo: "sessao", user: UserPublic | null }
```

e é validada no recebimento por um schema zod **local** (`MensagemSessao`), que reusa o
`UserPublic` de `@aurea/contracts`. Não é contrato de API: não cruza a borda do servidor. Por
isso não vai para `contracts`.

Se o navegador não tiver `BroadcastChannel`, o canal fica `null` e só a rede de segurança (D5)
atua. A detecção é `typeof BroadcastChannel === "undefined"`.

### D2 — Quem transmite: só a ação local

`aplicarSessao(qc, user)` (login, confirmação de cadastro, sair) faz `época++ → limpa → grava` e,
**depois**, `postMessage({ tipo: "sessao", user })`.

- `buscarSessao` **não** transmite. Ela aprende com o servidor, e cada aba aprende sozinha.
- A aba que recebe **não** retransmite (C4). O `BroadcastChannel` não entrega a mensagem ao
  próprio objeto que a enviou, e o painel usa um objeto só por aba, então a aba não recebe o
  próprio aviso.

### D3 — Quem recebe: aplica localmente, se a sessão for outra

`receberDeOutraAba(qc, dado: unknown)`, exportada para teste:

1. `MensagemSessao.safeParse(dado)`. Se falhar, ignora (C5). Daqui em diante, **só a saída do
   `safeParse` (`r.data`) é usada**, tanto para comparar quanto para gravar. A mensagem crua
   nunca é usada: o zod descarta campos extras, e só o que ele devolve está validado (achado 2
   da crítica).
2. Compara `r.data.user?.id ?? null` com o `id` que está em `AUTH_ME` (`?? null`). Se forem iguais,
   não faz nada (C3). Isso cobre A → A e o caso de "saiu lá, já estava deslogado aqui".
   ⚠️ **Sem dado resolvido em `AUTH_ME` (o `me` ainda carregando, `undefined`), qualquer
   mensagem válida faz a troca**, inclusive a de `null`. A primeira versão deste plano tratava
   `undefined` como `null`, e o `invariantes-guard` (S5/AJ-2) furou: com um F5 na aba 1 enquanto
   a aba 2 sai, o `null` recebido seria ignorado, o `me` em voo voltaria com A numa época ainda
   válida, e a aba mostraria A sem cookie. Trocando, a época sobe e o `me` em voo é descartado.
   Teste T25.
3. Se forem diferentes, faz a mesma troca de `aplicarSessao` (`época++ → limpa → grava`), **sem
   transmitir**.

Para isso a troca é fatorada numa função interna `trocarSessao(qc, user)`, sem transmissão.
`aplicarSessao` = `trocarSessao` + transmitir.

**Por que gravar o `user` da mensagem, e não refazer o `me` (R3 da spec):** no caso mais comum,
sair, o `me` voltaria `401`, e o react-query **mantém o `data` anterior em erro**. A aba 1
continuaria com A. Refazer o `me` também deixaria uma ida e volta com o cabeçalho de A sobre um
cache já vazio, que o remonte preencheria com dados de B. Gravar direto fecha as duas janelas. O
canal é same-origin, e o foco (D5) reconcilia com o servidor na volta.

### D4 — Toda subida de época notifica, e o `AuthProvider` remonta

Um conjunto de ouvintes em `sessao.ts`: `ouvirTrocaDeSessao(fn): () => void`. Uma função interna
`subirEpoca(qc)` faz `epoca += 1` → `limparDadosDaSessao(qc)` → notifica. **Toda** subida de
época passa por ela: `trocarSessao` (local e de outra aba) e `buscarSessao` (troca detectada no
servidor). Isso fecha a lacuna da 0014 (C6).

⚠️ **A regra que o C6 garante é "toda subida de época remonta", e não "toda mudança de `user`
remonta".** `buscarSessao` só sobe a época quando havia um usuário e veio **outro**
(`sessao.ts:119`, travado pelo T13c): de deslogado para logado não há cache de ninguém a
descartar, então não sobe a época e não remonta. O canal (D3) compara `id ?? null` e sobe a
época também na passagem de `null` para B. Isso remonta uma árvore que estava vazia: é
inofensivo e mais simples do que abrir uma exceção. A diferença entre os dois caminhos é
deliberada e fica escrita no código (achado 3 da crítica).

O `AuthProvider` assina com `() => { setTenant(null); setGeracao(g => g + 1) }`. Com isso:

- `sair` deixa de chamar `setTenant(null)` e `setGeracao` por conta própria, porque o ouvinte faz
  as duas coisas;
- `estabelecerSessao` deixa de chamar `setGeracao` e mantém só `setTenant(res.tenant)` **depois**
  de `aplicarSessao`. As duas atualizações caem no mesmo lote do React, e a última vence: o
  `tenant` fica com `res.tenant`.

⚠️ A notificação acontece **depois** da limpeza e, na troca, **antes** de gravar o `user` novo.
Nada no ouvinte lê `AUTH_ME`, então a ordem não é observável, mas fica escrita.

### D5 — Rede de segurança: `refetchOnWindowFocus: "always"` no `me`

O `focusManager` do react-query 5 escuta **só** `visibilitychange`
(`query-core/build/modern/focusManager.js:12`). Janelas lado a lado, as duas visíveis, nunca
disparam. Por isso o foco é **rede de segurança** e não o mecanismo principal: ele cobre o aviso
perdido (aba congelada ou descartada no celular, navegador sem `BroadcastChannel`).

`"always"` refaz mesmo com `staleTime: Infinity`, e o `queryFn` continua sendo
`buscarSessao`. O R2-1 do `invariantes-guard` da 0014 apontou que mudar as opções do `meQuery`
era uma porta que o gate não via. Ela é segura **desde que** o `queryFn` seja `buscarSessao`, o
que o G3 já trava. Esta spec acrescenta ao gate a trava da própria opção.

### D5b — `401` no `me` é troca para `null` (AJ-1 do `invariantes-guard`)

Sem isto, a C7 prometia mais do que entregava. Se o aviso de saída se perde, o `me` do foco recebe
`401` e o react-query **mantém o `data` A** (`query.js:375-389`), e a aba segue com a tela de A.
Por isso `buscarSessao` passa a tratar **`401`** (por `statusErro`, qualquer `code`:
`UNAUTHENTICATED` ou `SESSAO_REVOGADA`) como "não há sessão":

- se havia usuário em `AUTH_ME`, sobe a época (limpa e remonta) e devolve `null`;
- se não havia, só devolve `null`. É a primeira carga sem cookie, que antes virava erro da query
  com `user` `null` e agora vira `data: null`. O efeito na tela é o mesmo: o `/login`.

Qualquer outro erro (rede, `5xx`, `RespostaDeOutraSessao`) continua sendo relançado. Uma queda de
rede **não** desloga ninguém.

Isso cobre metade do #65: a sessão morta leva ao `/login` na volta do foco. A outra metade
continua aberta: **explicar** o `SESSAO_REVOGADA` e reagir ao `401` das outras queries. Testes
T26 e T26b.

### D6 — Ciclo de vida do canal

- `postMessage` fica dentro de `try/catch` (OP-3): uma falha ao transmitir não pode quebrar o
  `sair`, que é o caminho que mais importa. O foco reconcilia.
- `escutarOutrasAbas(qc): () => void` adiciona o `listener` de `message` e devolve a remoção.
  O `AuthProvider` chama num `useEffect([queryClient])`. O duplo mount do StrictMode assina,
  remove e assina de novo, e isso é inofensivo.
- O canal **não** é fechado na remoção do listener: é o mesmo objeto que `aplicarSessao` usa para
  transmitir, e vive enquanto a aba vive.
- Para teste existe `_fecharCanalParaTeste()`, que fecha e zera a variável, e
  `_limparOuvintesParaTeste()`. Elas servem ao **isolamento entre testes**: um canal ou ouvinte
  que sobra de um teste contamina o seguinte. O `vitest` 2 termina mesmo com um canal aberto
  (achado 5). Todo spec que chama `aplicarSessao`, **inclusive o `api.sessao.spec.ts`**, faz um
  `afterEach` com as duas. O G6 passa a proibi-las fora de `*.spec.ts`, como já faz com
  `_reiniciarEpocaParaTeste`.

## Mudanças no contrato (@aurea/contracts)

Nenhuma. `UserPublic` (`packages/contracts/src/core/index.ts:188-194`) é reusado como está.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Cada aba passa a refletir a sessão do cookie: na hora, pelo canal (D2/D3), e no foco, pela revalidação (D5). Toda troca sobe a época, o que descarta as respostas em voo de A (`api.ts:62-75`), limpa o cache e remonta a árvore (D4), matando um `confirm` pendente de A. | `lib/sessao.ts:99-124` (porta atual), `AuthContext.tsx:39,95` (geração), achado A4 da 0014 |
| Entitlement | Não muda. Nenhuma rota. A assinatura de A em cache (`["assinatura"]`) é descartada na troca, então o paywall não decide com o tenant errado. | `invariantes-guard` da 0014, inv. 2 |
| Superfície pública endurecida | N/A. Superfície privada. O canal é same-origin, e a mensagem passa por zod antes de ser usada (C5). | D1, D3 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `BroadcastChannel` existe nos navegadores-alvo (mobile-first) | ✅ Chrome 54+, Firefox 38+, Safari 15.4+. Onde não existir, o canal fica `null` e o D5 cobre. | D1 |
| O `BroadcastChannel` não entrega a mensagem ao objeto que a enviou | ✅ Comportamento da especificação HTML ("each BroadcastChannel object … other than source"). Um teste no Node 22 confirma. | T14 |
| Existe **uma** origem de painel por api. O canal é por origem, e o cookie é por host da api. | ✅ Em dev e no túnel, o painel tem uma origem só. Se um dia houver duas origens de painel para a mesma api, elas compartilham o cookie mas não o canal, e só o foco as sincroniza (OP-4). | `CORS_ORIGINS`, #54 |
| O canal existe antes do primeiro `me` resolver | ✅ O `useEffect` que cria o canal roda no commit da primeira renderização, e o `me` é uma requisição de rede, que só resolve em outro task (OP-5). | D6 |
| O Node 22 do vitest tem `BroadcastChannel` global | ✅ `node -v` = v22.16.0, e ele é global desde o Node 18. | ambiente |
| `refetchOnWindowFocus: "always"` refaz mesmo com `staleTime: Infinity` | ✅ `"always"` ignora o `staleTime` (query-core `shouldFetchOn`). | D5 |
| O foco do react-query 5 é só `visibilitychange` | ✅ | `focusManager.js:12` |
| Nenhum consumidor lê o `tenant` do `useAuth` fora do próprio contexto | ✅ `grep` mostra só `user`, `sair`, `entrar`, `estabelecerSessao` e `carregando`. Zerar o `tenant` no ouvinte não quebra tela nenhuma. | `AppLayout.tsx:57`, `CardEstabelecimento.tsx:37`, `routes.tsx:27,42` |
| O react-query mantém o `data` quando um refetch falha | ✅ É o que torna o "refazer o `me`" insuficiente no sair (D3). | query-core `query.js` (`dispatch({type:"error"})` preserva `data`) |
| A árvore sob `<Fragment key={geracao}>` inclui o `ConfirmProvider` | ✅ travado pelo G5 da 0014 | `sessao.gate.spec.ts:147-164` |

## Arquivos por app (criar/alterar)

### api
Nenhum.

### painel
- `src/lib/sessao.ts`: `MensagemSessao` (zod local), canal lazy, `subirEpoca`,
  `trocarSessao`, `aplicarSessao` (troca + transmite), `receberDeOutraAba`, `escutarOutrasAbas`,
  `ouvirTrocaDeSessao`, `_fecharCanalParaTeste`. `buscarSessao` passa a usar `subirEpoca`. O
  docstring do topo ganha a **quarta defesa** (a troca entre abas).
- `src/contexts/AuthContext.tsx`: `refetchOnWindowFocus: "always"` no `meQuery`, os dois
  `useEffect` (canal e ouvinte), e `sair`/`estabelecerSessao` enxutos (D4).
- `src/lib/sessao.spec.ts`: testes T14–T26b (abaixo).
- `src/sessao.gate.spec.ts`: G7 (novo) e G6 ampliado.

### agendar
Nenhum.

### contracts
Nenhum.

## Testes

Comportamento (`sessao.spec.ts`, com `QueryClient` real e `BroadcastChannel` real do Node):

- **T14:** `aplicarSessao(qc, B)` transmite `{ tipo: "sessao", user: B }`. Um segundo
  `BroadcastChannel` com o mesmo nome, aberto pelo teste, recebe.
- **T15:** `aplicarSessao(qc, null)` transmite `user: null`.
- **T16:** `receberDeOutraAba` com B, e A no cache → época sobe, o cache de A some, `AUTH_ME` = B.
- **T17:** `receberDeOutraAba` com `null`, e A no cache → época sobe, o cache some, `AUTH_ME` = `null`.
- **T18:** `receberDeOutraAba` com A, e A no cache → nada muda (época igual, cache intacto).
- **T19:** `receberDeOutraAba` com `null`, e `null` no cache → nada muda.
- **T20:** `receberDeOutraAba` com lixo (`{}`, `{ tipo: "sessao", user: { id: "x" } }`, `"texto"`,
  `null`) → nada muda. Com um **campo extra** (`{ tipo, user: { ...B, senha: "x" } }`), troca para
  B e o que fica em `AUTH_ME` **não tem** o campo extra.
- **T21:** `receberDeOutraAba` **não transmite**. Um canal espião não recebe nada. ⚠️ A entrega é
  assíncrona, então um "nada chegou" só vale depois de esperar: logo depois da chamada, o teste
  posta uma **sentinela** por um segundo canal e espera o espião recebê-la. A ordem de entrega
  garante que, se a mensagem proibida existisse, ela teria chegado antes da sentinela.
- **T22:** os ouvintes de `ouvirTrocaDeSessao` disparam em `aplicarSessao`, em
  `receberDeOutraAba` (quando troca) e em `buscarSessao` (quando o `id` muda). Não disparam nos
  casos T18/T19, nem no `buscarSessao` com o mesmo `id`, nem no `buscarSessao` de `null` para
  um usuário (T13c). A função devolvida pela assinatura remove
  o ouvinte.
- **T23:** ponta a ponta com o canal: `escutarOutrasAbas(qc1)` e depois uma mensagem postada por
  outro `BroadcastChannel` → `qc1` troca de sessão. Depois da remoção da escuta, uma nova mensagem
  não muda nada. Esta metade negativa usa a mesma sentinela do T21.
- **T25 (AJ-2):** `me` carregando (nenhum `data` em `AUTH_ME`) e mensagem `null` → a época sobe
  e `AUTH_ME` = `null`. A resposta do `me` que estava em voo (época velha) é descartada.
- **T26 (AJ-1):** A no cache, `buscar` rejeita com `401` → a época sobe, o cache sai, os ouvintes
  disparam, e a função devolve `null`. Sem sessão em cache e com `401` → devolve `null`, e a época
  não sobe.
- **T26b:** A no cache, `buscar` rejeita **sem** `response` (rede) ou com `500` → relança, e a
  época e o cache ficam intactos.
- **T24:** uma resposta em voo na sessão de A (época carimbada antes) é descartada depois de
  `receberDeOutraAba` com B, como na troca local (reusa `respostaDeOutraSessao` do `api.ts`).

Estrutural (`sessao.gate.spec.ts`):

- **G7a:** `BroadcastChannel` só aparece em `lib/sessao.ts`.
- **G7b:** o `AuthContext` chama `escutarOutrasAbas(` e `ouvirTrocaDeSessao(`.
- **G7c:** o `meQuery` tem `refetchOnWindowFocus: "always"`.
- **G7d:** `setGeracao(` aparece **exatamente uma vez** no `AuthContext`, dentro do callback de
  `ouvirTrocaDeSessao`. Assim nenhum caminho de troca volta a remontar "à mão" enquanto outro
  fica sem remontar. ⚠️ Esta trava é textual. A garantia real é o T22.
- **G6 ampliado:** `_fecharCanalParaTeste` e `_limparOuvintesParaTeste` só em spec.

## Ordem de execução

painel: `sessao.ts` → `sessao.spec.ts` → `AuthContext.tsx` → gate → typecheck/lint/test/build.

## Riscos / rollback

- Os riscos R1–R3 estão na spec.
- **Rollback:** reverter os dois arquivos. O mecanismo da 0014 continua de pé sozinho, porque esta
  spec só **acrescenta** gatilhos à mesma porta.
