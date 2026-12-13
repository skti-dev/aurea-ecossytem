# Plano — [0018] O servidor confere a sessão em que a aba acredita

## Design técnico

### D1 — O contrato: um header e um `code`

Em `packages/contracts/src/core/sessaoEsperada.ts` (reexportado por `core/index.ts`):

```ts
/** Header com o `id` do usuário que a tela do painel mostra (core/0018). */
export const HEADER_SESSAO_ESPERADA = "x-aurea-sessao";
/** `code` do `409` quando o header diverge da sessão do cookie. */
export const CODIGO_SESSAO_DIVERGENTE = "SESSAO_DIVERGENTE";
```

São constantes, não schema: o valor do header não é validado como formato (qualquer coisa
diferente de `req.user.id` é divergência, ver D2). Morarem no contrato impede que api e painel
escrevam o nome de formas diferentes, que seria uma falha **silenciosa** (a api nunca veria o
header e aceitaria tudo pelo C3).

### D2 — Onde a conferência mora na api: dentro do `ensureAuthenticated`

A conferência roda **no fim do `ensureAuthenticated`**, depois de `req.user` resolvido pela linha
do banco, e não num middleware separado. Motivo: toda rota privada do assinante já passa por ele
(núcleo e módulo, o router de `/modules/agendamento` inteiro). Um middleware à parte teria de ser
lembrado em cada router, e a próxima rota nasceria sem ele. Dentro, a próxima rota nasce coberta.

```ts
function conferirSessaoEsperada(req: Request, userId: string): void {
  const esperada = req.header(HEADER_SESSAO_ESPERADA);
  if (esperada === undefined) return;          // C3: sem afirmação, sem conferência
  if (esperada !== userId) {
    throw new AppError(MENSAGEM, 409, CODIGO_SESSAO_DIVERGENTE);
  }
}
```

- **Todo método, não só mutações.** Uma leitura com a tela de A e o cookie de B põe dados de B no
  cache de A (a agenda de B com o nome de A no WhatsApp, R1 da 0017). O custo é uma comparação de
  string, sem ida ao banco.
- **Comparação exata, fail-closed.** Header vazio, com espaço, repetido (o Node junta
  duplicados de header próprio com `", "`) ou de outro formato é **divergente**, e não "ausente".
  Só `undefined` é ausência.
- **Depois das checagens de `401`.** Sem sessão válida continua `401` (C6); o `409` só existe
  para quem está autenticado. E vem **antes** de `withTenant` / `ensurePapel` /
  `ensureEntitlement`, que ficam depois do `ensureAuthenticated` em todas as cadeias.
- **Mensagem leiga e neutra** (não diz nada de B, e serve para leitura e escrita, aba ou janela,
  F8 da crítica): *"A conta conectada mudou. Nada foi feito; a tela vai ser atualizada."*
- **O header nunca escolhe nada.** O valor só é comparado com `req.user.id`; não é lido para
  resolver usuário, tenant ou papel, não vai para log e não volta na resposta.

### D3 — O `me` é isento, e só ele

`GET /auth/me` é a porta pela qual a aba descobre a sessão real (C4). Se ele conferisse, a aba
que acredita em A e tem o cookie de B receberia `409` para sempre e nunca reconciliaria.

O `ensureAuthenticated.ts` passa a exportar duas funções sobre um núcleo comum:

- `autenticar(req)` (interna): o que o middleware faz hoje, devolvendo `req.user`;
- `ensureAuthenticated`: `autenticar` + `conferirSessaoEsperada`;
- `ensureAuthenticatedSemSessaoEsperada`: só `autenticar`. **Uso exclusivo do `/auth/me`**,
  travado por gate (G-api1).

**Por que a isenção é no servidor, e não o painel deixar de mandar o header no `me`:** o carimbo
do painel fica uniforme (toda requisição, sem exceção de rota no cliente, que seria uma regra a
mais para o próximo esquecer), e o `me` é, por definição, a leitura "quem é o dono deste cookie",
que é exatamente o que a aba precisa saber quando diverge.

**`/auth/logout` não muda:** não passa por `ensureAuthenticated` (precisa funcionar com o token
vencido). Ver "Fora" na spec e o resíduo #102.

### D4 — De onde o painel tira o `userId` esperado: da árvore que o commit montou

> ⚠️ **Reescrito depois do NO-GO do `invariantes-guard` (AJ-1) e do F1 da crítica.** A 1ª versão
> lia `AUTH_ME` na hora de carimbar, e a premissa "a tela mostra `AUTH_ME`" é **falsa** entre o
> `setQueryData` e o commit: `trocarSessao` grava B de forma síncrona, mas o `setGeracao` que
> remonta a árvore, chamado fora de evento do React (o `message` do canal, o resolve do `me`), só
> renderiza numa task seguinte do Scheduler, e os observers do react-query são avisados por
> `setTimeout(0)`. Um clique já na fila roda **antes**, nos handlers da árvore de A, e sairia com
> header B e cookie B: aceito, valores de A no tenant de B. A janela só trocava de lugar.

A crença da aba é o usuário **da árvore montada**, e só o commit sabe qual é. Por isso:

- `lib/sessao.ts` guarda `idNaTela: string | null` (variável de módulo, começa `null`), escrita
  **só** por `registrarSessaoNaTela(id, epocaDaArvore)` e lida por `sessaoNaTela()`.
- O `AuthProvider` renderiza, como **primeiro filho** dentro do `<Fragment key={geracao}>`, um
  componente `<SessaoNaTela id={user?.id ?? null} epoca={geracao} />` cujo único trabalho é
  `useLayoutEffect(() => registrarSessaoNaTela(id, epoca), [id, epoca])`. Efeitos de layout rodam
  no commit, de forma síncrona, **antes** de o navegador pintar e de qualquer evento chegar à
  árvore nova, e antes dos efeitos passivos (onde as queries novas buscam). Primeiro filho porque,
  dentro de um mesmo commit, os efeitos de layout rodam na ordem da árvore. Com `[id, epoca]`
  porque o `user` também muda sem remonte (de deslogado para logado, T13c da 0014).
- **⚠️ `geracao` passa a ser a própria época** (`useState(epocaAtual)` e o ouvinte faz
  `setGeracao(epocaAtual())`), e
  `registrarSessaoNaTela` **ignora** o registro quando `epocaDaArvore !== epocaAtual()`.
  **Por quê (reverificação, "não fecha"):** o `user` e a `geracao` podem chegar em **commits
  separados**. O `setGeracao` vem de fora de evento do React (DefaultLane, uma task do Scheduler),
  e o `user` vem do `useSyncExternalStore` do `useQuery`, avisado por `setTimeout(0)` e renderizado
  em SyncLane. Se o timer vence, há um commit **só com `user = B`**, com a árvore de A ainda
  montada (a mesma instância de `<SessaoNaTela>`, sem remonte); sem a guarda, o layout effect
  gravaria B e um clique entre as duas tasks sairia com header B e cookie B. Com a guarda, nesse
  commit intermediário a época da árvore é a velha, `idNaTela` continua A e a requisição leva
  `409`. No commit do remonte, a época bate e o `id` é gravado. (Na variante A → `null` → B, a
  guarda também impede o `null`, que faria o header sumir e a api não conferir nada.)
- O interceptor de requisição do `api.ts`, o mesmo que carimba a época, faz
  `id ? headers.set(HEADER, id) : headers.delete(HEADER)` com `id = sessaoNaTela()`. **Sempre
  sobrescreve**, pelos mesmos motivos do carimbo da época (config reaproveitada, header à mão).

**Na janela entre a troca e o commit**, `idNaTela` ainda é A, que é a verdade (a tela é de A).
Com o cookie de B, a requisição leva `409`; o `me` já é (ou vai ser) B e a remontagem já está em
curso. **Sem sentinela**, ao contrário do que o AJ-1 sugeria: no R5 (mensagem B com o cookie
ainda A), um clique na tela de A com o cookie de A é legítimo e deve passar, e um sentinela o
recusaria à toa. O header diz sempre o que a tela mostra, e o servidor compara com o cookie.

**Antes do primeiro `me`** a aba não tem crença: `idNaTela` é `null`, e o header não vai. Não é
um buraco: sem usuário na tela, as rotas privadas não renderizam (`Protegida` espera o `me`),
então nenhuma decisão foi tomada sobre a tela de ninguém. O `me` sai sem header e volta com a
verdade.

**Deslogado** (`null`): também sem header. Os caminhos anônimos (login, cadastro, senha) não
passam por `ensureAuthenticated`.

**A reconciliação precisa do `QueryClient`** (D5): `vincularAoServidor(qc): () => void` guarda-o
numa variável de módulo (o painel tem um só, a premissa da época), chamado num
`useEffect([queryClient])` do `AuthProvider`. A desvinculação é **condicional**
(`if (vinculado === qc) vinculado = null`), para a limpeza de um efeito velho (StrictMode, HMR)
não apagar um vínculo mais novo (AJ-2). Sem vínculo, só a reconciliação deixa de acontecer; o
carimbo não depende dele, então a aba nunca passa a mandar requisição sem header em silêncio.

### D5 — O painel trata o `409` como troca de sessão, pela porta de `sessao.ts`

No segundo interceptor de resposta do `api.ts` (o de `402`/`404`), um terceiro ramo com a mesma
disciplina: **só o par** `409` + `SESSAO_DIVERGENTE`, nunca um `409` qualquer (a api tem outros:
`EMAIL_IN_USE`, `ITEM_CONFLITA_NA_RESERVA`...). Ele chama `sessaoDivergente()` de `sessao.ts` e
**continua rejeitando** o erro, para quem chamou tratar (toast com a mensagem do servidor).

`sessaoDivergente()` revalida o `me` com `qc.refetchQueries({ queryKey: AUTH_ME, exact: true },
{ cancelRefetch: false })`:

- passa pelo `queryFn`, que é `buscarSessao` (travado pelo G3 da 0014). B no cookie → a época
  sobe, o cache de A sai, a árvore remonta (0017, D4). Sem sessão (`401`) → `null` → `/login`
  (0017, D5b). O mesmo A (o cookie voltou a ser A no meio) → nada muda;
- `cancelRefetch: false` deduplica: vários `409` de uma mesma tela (as queries do foco, R1)
  não viram vários `me`. **Por que não cancelar e refazer:** a `queryFn` não aborta o axios, e o
  `buscarSessao` do `me` cancelado continuaria rodando, subiria a época e deixaria o `me` novo
  (carimbado na época velha) ser descartado como `RespostaDeOutraSessao`, com `AUTH_ME` preso em A;
- **⚠️ um `me` em voo pode ser VELHO (F3 da crítica):** o `me` do foco pode ter saído com o cookie
  A e voltar A, e o `409` deduplicado nele não trocaria nada. Por isso, se o `me` estiver em voo
  quando o `409` chega (`getQueryState(AUTH_ME)?.fetchStatus === "fetching"`), `sessaoDivergente`
  espera ele terminar e dispara **mais um**, que sai certamente depois do `409` (e, portanto,
  depois de o cookie mudar). Uma flag `reconciliacaoAgendada` junta os `409` que chegam nesse
  meio-tempo num só: no máximo um `me` extra por ida e volta;
- devolve `void`: `refetchQueries` já engole a rejeição de cada query (`queryClient.ts:313-336`),
  então uma queda de rede no `me` não vira rejeição sem tratamento;
- a chamada mora em `sessao.ts` porque o `AuthContext` é proibido de revalidar o `me` por fora
  (G4 da 0014), e porque `sessao.ts` é a única porta de troca de sessão.

**Um `409` que chega já na época nova** é convertido em `RespostaDeOutraSessao` pelo primeiro
interceptor e não chama `sessaoDivergente`. Está certo: a troca já foi detectada e a remontagem
está em curso.

**Por que o `409` não traz o usuário do cookie no corpo:** exposição mínima. A resposta de uma
requisição que não é da sessão certa não carrega nada de ninguém; a verdade vem pelo `me`, que é
o canal feito para isso.

**Por que não há laço:** o `me` é isento (D3), então a reconciliação sempre termina; a
`OPCOES_PADRAO` já não re-tenta `4xx` em query e as mutações têm `retry: 0` (0011).

### D6 — O que isso fecha, janela por janela

| Janela | Antes | Depois |
|---|---|---|
| (a) R4 da 0017: mutação entre o `Set-Cookie` na aba 2 e a mensagem na aba 1 | grava no tenant de B | header A, cookie B → `409`; a aba revalida e vira B |
| (b) R1 da 0017: foco com o aviso perdido | respostas de B no cache de A, mutações de A em B | só o `me` (isento) responde; o resto leva `409` |
| (c) R5 da 0017: mensagens fora da ordem dos cookies | a aba acredita no usuário errado até o foco | a primeira requisição leva `409` e reconcilia |
| (d) a troca já no cache, a tela ainda de A (AJ-1/F1 desta spec) | — (nasceria com a 1ª versão do D4) | `idNaTela` = A até o commit → `409` |

## Mudanças no contrato (@aurea/contracts)

`core/sessaoEsperada.ts` (novo) com `HEADER_SESSAO_ESPERADA` e `CODIGO_SESSAO_DIVERGENTE`,
reexportado em `core/index.ts`. Nada muda nos schemas existentes.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Uma requisição que declara outra sessão para no `ensureAuthenticated`, antes do `withTenant`. O tenant continua vindo **só** de `req.user` (linha do banco): o header só compara, nunca resolve. Todas as rotas privadas do assinante passam pelo `ensureAuthenticated`, e a única isenta é o `/me`, que só lê a própria identidade do cookie. No painel, o header é o usuário **da árvore montada** (layout effect no commit), não o do cache. | `ensureAuthenticated.ts:112-116` (onde `req.user` nasce), D2, D3, D4, G-api1/G-api2, H1–H14, P1–P12 |
| Entitlement | Não muda. O `409` vem antes do `ensureEntitlement`: uma requisição divergente não consulta assinatura. | `modules/agendamento/routes.ts:82-86` (cadeia), H4, H10 |
| Superfície pública endurecida | N/A: nenhuma rota pública muda. O header não é credencial (só consegue recusar). O `userId` só vai à instância `api` (baseURL da api), nunca a terceiros (`useFeriados` usa `fetch` próprio). | D2, D4, G-p3 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Toda rota privada do assinante passa por `ensureAuthenticated` | ✅ núcleo (`/assinatura`, `/estabelecimento`, `/auth/me`) e o router inteiro de `/modules/agendamento`. O admin tem portão próprio. | `routes.ts:17-53`, `core/auth/routes.ts:98`, `subscriptions/routes.ts:56-114`, `tenants/routes.ts:23,36`, `modules/agendamento/routes.ts:82-86`, `ensureAdmin.ts:50` |
| O CORS aceita o header novo sem mudar configuração | ✅ sem `allowedHeaders`, o pacote `cors` reflete o `Access-Control-Request-Headers` do preflight. Travado por H11. | `app.ts:26`, `cors/lib/index.js:94-100` |
| `req.header()` devolve `string \| undefined` para header próprio | ✅ Express 4: só `set-cookie` vira array; o Node junta duplicados com `", "`, e remove espaços das pontas no parser HTTP. | crítica (api), achados 7 e 9 |
| O painel fala com a api por uma instância só | ✅ `api.ts:21`. O único `fetch` é para a BrasilAPI (feriados), sem header. O `window.location.assign` do checkout vai para o Stripe; o logo é URL pública. | `useFeriados.ts:16`, `AssinaturaPage.tsx:246` |
| As rotas privadas do painel não renderizam antes do `me` | ✅ `Protegida` espera `carregando` e `user`. | `routes.tsx:25-35` |
| ~~A tela mostra `AUTH_ME`~~ | ❌ **falsa entre o `setQueryData` e o commit** (AJ-1/F1). Por isso o D4 lê a árvore montada. | `sessao.ts:163-166`, `AuthContext.tsx:74`, `notifyManager` (`setTimeout(0)`) |
| Efeitos de layout rodam no commit, antes de pintar e de qualquer evento na árvore nova, na ordem da árvore e antes dos passivos | ✅ React 18. | D4 |
| O `user` e a `geracao` chegam no mesmo commit | ❌ **falsa**: DefaultLane (Scheduler) contra SyncLane do `useSyncExternalStore` após `setTimeout(0)`. Daí a guarda de época no registro. | reverificação; `notifyManager.js:3`, `AuthContext.tsx:51-75` |
| Não há renderização concorrente no painel que deixe uma árvore velha interativa | ✅ nenhum `startTransition`/`Suspense`/`lazy`/`createPortal`/`flushSync` no painel nem no `packages/ui`. O `ToastProvider` fica fora do `Fragment`, mas os toasts só têm texto e um fechar. | reverificação; `main.tsx:19-24`, `ToastContext.tsx:66-73` |
| Um `409` não é re-tentado | ✅ queries: `4xx` sem retry; mutações: `retry: 0`. | `lib/retry.ts:99` (0011) |
| O `AuthContext` não pode chamar `refetchQueries` | ✅ G4 da 0014 proíbe; por isso a reconciliação mora em `sessao.ts`. G6 só pega a chamada sem filtro. | `sessao.gate.spec.ts:140-144,174-180` |
| `refetchQueries(..., { cancelRefetch: false })` junta-se ao `me` em voo e engole a rejeição | ✅ mas o `me` em voo pode ser velho, daí o `me` extra (D5). | query-core `query.js:183-193`, `queryClient.ts:313-336` |
| Uma query criada só por `setQueryData` não tem `queryFn` | ✅ e por isso os testes P6–P10 montam um `QueryObserver` inscrito com `queryFn: () => buscarSessao(qc, meFalso)`, no padrão do `sessao.spec.ts:213`. | `queryCache.ts:116-125`, `query.ts:429-434` |
| A suíte HTTP atual não manda o header | ✅ não regride por construção (C3), e a suíte inteira verde confirma. | — |
| O `fakeReq` do `ensureAuthenticated.spec.ts` devolve o **mesmo** valor para qualquer `req.header(nome)` | ⚠️ com o bearer daria `409`. O `fakeReq` passa a responder por nome. | `ensureAuthenticated.spec.ts:14-19` |
| A trava `estabelecimento.gate.spec.ts` acha o `ensureAuthenticated` pela identidade da função | ✅ continua valendo se o export mantiver o nome. | `estabelecimento.gate.spec.ts:71,87` |

## Arquivos por app (criar/alterar)

### contracts
- `src/core/sessaoEsperada.ts` (novo) e reexport em `src/core/index.ts`.

### api
- `src/shared/http/middlewares/ensureAuthenticated.ts`: núcleo `autenticar`, `conferirSessaoEsperada`,
  `ensureAuthenticated` e `ensureAuthenticatedSemSessaoEsperada`. Docstring com o porquê (D2/D3).
- `src/core/auth/routes.ts`: `/me` com `ensureAuthenticatedSemSessaoEsperada`, comentado.
- `src/shared/http/middlewares/ensureAuthenticated.spec.ts`: `fakeReq` por nome de header + U1–U6.
- `src/shared/http/sessaoEsperada.http.spec.ts` (novo): H1–H14 pelo `createApp()` real.
- `src/shared/http/sessaoEsperada.gate.spec.ts` (novo): G-api1/G-api2 pela pilha do `createApp()`.

### painel
- `src/lib/sessao.ts`: `registrarSessaoNaTela`, `sessaoNaTela`, `vincularAoServidor` (desvinculação
  condicional), `sessaoDivergente` (com o `me` extra), `_reiniciarSessaoNaTelaParaTeste`,
  `_desvincularParaTeste`; docstring do topo (a quinta defesa; o aviso "o que nenhuma defesa do
  cliente fecha" passa a apontar para a 0018).
- `src/lib/api.ts`: carimbo do header no interceptor de requisição; ramo `409` +
  `SESSAO_DIVERGENTE` no segundo interceptor de resposta.
- `src/contexts/AuthContext.tsx`: `<SessaoNaTela id={user?.id ?? null} />` como primeiro filho do
  `<Fragment key={geracao}>`; `useEffect(() => vincularAoServidor(queryClient), [queryClient])`.
- `src/lib/api.sessao.spec.ts`: P1–P12.
- `src/sessao.gate.spec.ts`: G8 (G-p1–G-p5) e G6 ampliado.

### agendar
Nenhum.

## Testes

### api — unitários (`ensureAuthenticated.spec.ts`)
- **U1:** sem header → `next()`, `req.user` populado (os testes atuais continuam valendo).
- **U2:** header igual ao `sub` → `next()`.
- **U3:** header diferente → `409 SESSAO_DIVERGENTE`, sem `next()`.
- **U4:** header `""`, `" u1"`, `"u1, u1"` → `409` (no unitário; pelo HTTP o Node apara as pontas,
  por isso o H13 usa o duplicado de verdade).
- **U5:** header diferente **e** token ausente/inválido → `401`.
- **U6:** `ensureAuthenticatedSemSessaoEsperada` com header diferente → `next()`, `req.user` do
  cookie; e sem token → `401` (a isenção é só da conferência, não da autenticação).

### api — HTTP (`sessaoEsperada.http.spec.ts`, `request(createApp())`, prisma mockado, `SESSAO` de `shared/testing/sessao.ts`)
- **H1:** `GET /estabelecimento` com o header = `u1` → `200`.
- **H2:** `GET /estabelecimento` com o header = `u2` → `409` + `SESSAO_DIVERGENTE`, e
  `prisma.tenant.findUnique` **não** é chamado (o `withTenant` nem rodou).
- **H3:** `PUT /estabelecimento/nome` (mutação do núcleo) divergente → `409`, **nenhuma** escrita
  (`$transaction` não chamado).
- **H4:** `PUT /modules/agendamento/config` (mutação sem `id`, o caso-motivo) divergente → `409`,
  sem leitura de assinatura (`subscription.findUnique` não chamado) e sem escrita.
- **H5:** `POST /modules/agendamento/servicos` divergente → `409`, sem escrita.
- **H6:** as mesmas rotas **sem** header e com o header certo → o desfecho de hoje: não regride.
- **H7:** `GET /auth/me` com o header divergente → `200` com o usuário do **cookie**.
- **H8:** header divergente e sem cookie → `401`, não `409`.
- **H9:** header divergente e `SESSAO_REVOGADA` (senha trocada) → `401 SESSAO_REVOGADA`.
- **H10:** `409` antes do `402`: tenant sem assinatura + header divergente → `409`, e
  `subscription.findUnique` não chamado.
- **H11:** preflight `OPTIONS` de uma origem do `CORS_ORIGINS` pedindo `x-aurea-sessao` →
  `Access-Control-Allow-Headers` contém o header.
- **H12:** a resposta do `409` não contém o `id` do header nem o do cookie (corpo = `status`,
  `message`, `code`).
- **H13:** header duplicado (`.set("x-aurea-sessao", ["u1", "u1"])`) → `409`.
- **H14:** `409` antes do `404 TENANT_NOT_FOUND` (tenant suspenso) e antes do `403` (operador em
  `PUT /estabelecimento/nome`).

### api — estrutural (`sessaoEsperada.gate.spec.ts`), pela pilha do `createApp()` e não por regex
- **G-api1:** só a camada de `GET /auth/me` tem o handle `ensureAuthenticatedSemSessaoEsperada`.
- **G-api2:** toda camada de `/assinatura`, `/estabelecimento` e `/modules/agendamento` (fora de
  `/public`) tem o handle `ensureAuthenticated`, inclusive o `router.use` do módulo.

### painel (`api.sessao.spec.ts`, pelo `api` real com adapter falso)
- **P1:** com `registrarSessaoNaTela(A.id, epocaAtual())`, a requisição sai com `x-aurea-sessao: A.id`.
- **P2:** com `registrarSessaoNaTela(null, epocaAtual())` e no estado inicial → sem o header.
- **P3:** header posto à mão com outro valor → sobrescrito (e removido se `null`).
- **P4 (AJ-1):** A na tela e `aplicarSessao(qc, B)` / `receberDeOutraAba(qc, B)` **sem** o commit
  (sem `registrarSessaoNaTela`) → a requisição ainda sai com `A.id`. Depois de
  `registrarSessaoNaTela(B.id, epocaAtual())`, sai com `B.id`.
- **P4b (reverificação):** o commit intermediário: depois da troca, `registrarSessaoNaTela(B.id,
  epocaVelha)` e `registrarSessaoNaTela(null, epocaVelha)` são **ignorados**, e a requisição sai
  com `A.id`.
- **P5:** o carimbo não depende do vínculo: sem `vincularAoServidor`, o header vai do mesmo jeito.
- **P6:** com um `QueryObserver` inscrito em `AUTH_ME` (`queryFn: () => buscarSessao(qc, meFalso)`),
  resposta `409 SESSAO_DIVERGENTE` → o `meFalso` roda, e o erro chega a quem chamou com
  `statusErro = 409` e `codigoErro = SESSAO_DIVERGENTE`.
- **P7:** `409` com outro `code` (`ITEM_CONFLITA_NA_RESERVA`) → o `meFalso` **não** roda.
- **P8:** com o `me` adiado, três `409` seguidos → no máximo **dois** `me` (o em voo e um extra).
- **P9 (F3):** um `me` em voo que volta A, e um `409` chegando durante ele → um `me` extra sai
  depois e volta B → a troca acontece.
- **P10:** ponta a ponta: A no cache e na tela, `409`, o `me` volta B → a época sobe, o cache de A
  sai, `AUTH_ME` = B.
- **P11 (AJ-2):** `vincularAoServidor(qc1)`, `vincularAoServidor(qc2)`, e a desvinculação do
  `qc1` → o vínculo continua sendo o `qc2`.
- **P12:** `409` sem vínculo → não lança (só não reconcilia).

### painel — estrutural (`sessao.gate.spec.ts`, G8)
- **G-p1:** o interceptor de requisição do `api.ts` usa `HEADER_SESSAO_ESPERADA` e
  `sessaoNaTela()`, e remove o header no ramo sem sessão (sem `??=`/`||=`).
- **G-p2:** o ramo do `409` testa `CODIGO_SESSAO_DIVERGENTE` junto do status e chama
  `sessaoDivergente(`.
- **G-p3:** `HEADER_SESSAO_ESPERADA` só aparece em `lib/api.ts` e em spec.
- **G-p4:** `registrarSessaoNaTela(` só aparece em `AuthContext.tsx`, dentro de um
  `useLayoutEffect`, `<SessaoNaTela` é o **primeiro** filho do `<Fragment key={geracao}>` e recebe
  `epoca={geracao}`, e o ouvinte faz `setGeracao(epocaAtual())` (o G7d continua: uma chamada só).
  ⚠️ Trava textual; a garantia de comportamento é o P4.
- **G-p5:** o `AuthContext` chama `vincularAoServidor(` e **não** lê `AUTH_ME` para o header.
- **G6 ampliado:** `_desvincularParaTeste` e `_reiniciarSessaoNaTelaParaTeste` só em spec.

## Ordem de execução

contracts (build) → api (middleware → `/me` → unit → HTTP → gate → test/typecheck/lint) → painel
(`sessao.ts` → `api.ts` → `AuthContext` → specs → gate → test/typecheck/lint/build) → docs
(`invariantes.md`, roadmap #79 e resíduos).

## Riscos / rollback

- Riscos R1–R6 na spec.
- **Rollback:** reverter o painel sozinho é seguro (sem header, a api aceita tudo, C3). Reverter a
  api sozinha também (o header vira inofensivo). A ordem de deploy não importa.
