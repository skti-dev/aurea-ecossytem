# [0011] Política de requisição do painel

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

> Fecha o **#64** do `specs/system/roadmap.md` — a metade `painel` que a
> `modules/agendamento/0018-link-publico-indisponivel` deixou aberta do #60 (decisão **D3** de lá).

## Problema / motivação

`apps/painel/src/main.tsx:10` é `new QueryClient()` cru. Sem `defaultOptions`, o TanStack Query
aplica `retry: 3` com backoff exponencial a **toda** query do painel — inclusive a erros que não
têm como mudar de resposta entre uma tentativa e a seguinte.

O sintoma decisivo não é o gasto de requisição, e a 0018 já pagou para aprender isso: **enquanto
as re-tentativas não se esgotam, o status da query fica `pending`**. A tela não chega ao estado de
erro — ela fica em "Carregando…" por ~7s (1 + 3 tentativas, backoff `1s → 2s → 4s`) e só então
mostra o que quer que mostre.

### O que é diferente aqui, e é o conteúdo real desta spec

O #64 diz que portar a regra do `agendar` é "o trabalho". É metade do trabalho. O painel é
superfície **privada**, e refazer a conta muda **qual** erro é o caso motivador:

🔴 **No painel, `402` e `404 TENANT_NOT_FOUND` não são o problema — eles já são interceptados.**
`apps/painel/src/lib/api.ts:35-67` desvia os dois para `/assinatura` e `/suspenso` **na primeira
resposta**, antes de qualquer re-tentativa importar. São exatamente os dois erros que dominam a
0018 no `agendar`, e no painel eles já têm dono.

⚠️ **Quem sobra é o `401`** — e ele **não tem tratamento nenhum** no painel. Um `grep` por
`401|UNAUTHENTICATED|SESSAO_REVOGADA` em `apps/painel/src` devolve **uma linha, e é um
comentário** (`contexts/AuthContext.tsx:37`). O interceptor não olha para `401`; o roteador
decide por `user` (`routes.tsx:28-34`), que vem de `meQuery` com `staleTime: Infinity` — ou seja,
**continua populado depois que o cookie morre**. O cookie é `httpOnly`: o JS não tem como saber
que expirou.

O desfecho de hoje, quando a sessão de 7 dias vence com a aba aberta: cada query da tela dispara
**4 requisições e ~7s de "Carregando…"** para um `401` que é o mesmo `401` nas quatro — o cookie
não muda entre as tentativas. `ensureAuthenticated.ts:60,66,78,95` prova que a resposta é uma
função do cookie e do banco, e nenhum dos dois é alterado por re-pedir.

O segundo grupo que sobra é o **`404` de recurso** — `RESERVA_NOT_FOUND`, `SERVICO_NOT_FOUND`,
`PROFISSIONAL_NOT_FOUND`, `BLOQUEIO_NOT_FOUND`. O interceptor **deliberadamente** não os pega
(`api.ts:62-64`: reage "só ao par `404` + `TENANT_NOT_FOUND`"), e um recurso apagado em outra aba
não volta a existir por insistência.

## Resultado esperado (critérios de aceite)

### A política

1. O `QueryClient` do painel nasce com `defaultOptions`, e a decisão de re-tentar é uma **função
   pura testada** — não um literal enterrado no `main.tsx`, que renderiza a árvore no import e não
   dá para exercitar sem montar componente.
2. **`4xx` ⇒ não re-tenta.** É veredito do servidor sobre a requisição; re-pedir agora devolve o
   mesmo veredito.
3. **`5xx` e erro de rede ⇒ re-tenta, com teto de 2** (3 requisições no total, contra as 4 de
   hoje). São as duas famílias que mudam sozinhas.
4. 🔴 **A decisão é por STATUS HTTP, nunca por `code`.** Erro de rede (offline, DNS fora, túnel
   caído) **não tem `response`**, logo não tem status **nem `code`** — e é justamente o caso que
   mais merece re-tentativa. Uma lista de `code` leria `undefined` dos dois lados e não teria como
   separar "o servidor disse não" de "a resposta nem chegou". Ver §Decisão D2.
5. 🔴 **O predicado governa o `retry`, e SÓ o `retry`.** `refetchOnWindowFocus`,
   `refetchOnReconnect`, `refetchOnMount` e `retryOnMount` ficam no **default**. Ver §Invariante 2
   — foi o `NO-GO` do `invariantes-guard` na 0018, e a razão vale igual aqui.
   🔴 **`retryOnMount: false` é proibido:** `queryObserver.js:444-448` — query em erro **sem
   `data`** com esse valor **nunca mais busca no mount**. É congelamento definitivo, não
   adiamento.
6. **`mutations` ficam `retry: 0`, explícito e comentado.** O valor já é o default
   (`mutation.js:83`); o bloco existe contra o descuido de escrita que arrastaria a política das
   `queries` para cá. Ver §Invariante 3.
7. 🔴 **O objeto de opções vai inline no construtor ou sob `satisfies DefaultOptions`.** Extraído
   para uma `const` **sem anotação**, o excess-property check não se aplica: o react-query
   **ignora a chave em silêncio**, `retry: 3` volta, a feature inteira vira no-op — e a suíte fica
   **verde**, porque ela testaria só a função pura. Ver §Decisão D3.

### A suíte

8. ⚠️ **Esta é a primeira suíte do `apps/painel`** — a 6ª do monorepo. `package.json` não tem
   `vitest` nas `devDependencies` nem script `test`. **A dependência e o script são tarefa**, não
   pressuposto. É o mesmo achado da `core/0010` (admin) e da `0018` (agendar): três vezes
   seguidas, e agora quatro.
9. A suíte trava as duas decisões que uma implementação plausível erraria **em silêncio**: que a
   decisão é por status (crit. 4) e que o predicado tem **um consumidor só** (crit. 5).
10. **Não se cria `vitest.config.ts`** e **não se toca no array `types` do `tsconfig.json`** — as
    duas premissas foram verificadas na 0018 e derrubadas a favor: o vitest herda o
    `vite.config.ts`, e `vitest/globals` só é preciso com `globals: true`, que esta suíte não usa
    (ela importa `describe/it/expect` explicitamente).

### O buraco no `lib/erros.ts`

11. `apps/painel/src/lib/erros.ts` tem `mensagemErro` (`:2`) e `codigoErro` (`:12`) e **não tem
    `statusErro`** — o mesmo buraco que o `agendar` tinha. É tarefa, e o lugar é ali, ao lado do
    `codigoErro`, não num `format.ts` (o painel não tem um).

## Escopo

- **Dentro:**
  - `apps/painel/src/lib/erros.ts` — nasce o `statusErro`.
  - `apps/painel/src/lib/retry.ts` — `erroPermanente` + `OPCOES_PADRAO` (arquivo novo).
  - `apps/painel/src/lib/retry.spec.ts` — a primeira suíte do painel (arquivo novo).
  - `apps/painel/src/main.tsx` — o `QueryClient` passa a receber as opções.
  - `apps/painel/package.json` — `vitest` + script `test`.
  - `specs/system/roadmap.md` — o **#64** marcado.
- **Fora:**
  - 🔴 **O fluxo de sessão do `401`.** Esta spec faz o `401` **chegar** ao consumidor em 1
    requisição em vez de 4; ela **não** constrói o que reage a ele. Ver §Riscos 1 — vira item novo
    de roadmap.
  - Qualquer mudança na api. Nenhum status, code, rate-limit ou rota é tocado.
  - Os `retry`/`staleTime` **locais** já existentes (`AuthContext.tsx:41-42`,
    `useAssinatura.ts:22`, `:41`). Opção local vence default; nada deles muda de comportamento.
  - O `agendar`, que já tem a sua política, e o `admin`, que não tem `QueryClient` com este
    defeito no escopo do #64.

## Decisões

| # | Decisão | Por quê |
|---|---|---|
| **D1** | A regra mora em `src/lib/retry.ts`, arquivo próprio, com a suíte colada | Para nascer **testada** sem montar componente e sem importar o `main.tsx`, que renderiza a árvore no import. É o padrão de `apps/admin/src/lib/sessao401.ts` e de `apps/agendar/src/lib/retry.ts`. |
| **D2** | A decisão é por **status**, não por `code` — inclusive aqui, onde o `admin` decide por `code` | São perguntas diferentes. Ver §D2 em detalhe. |
| **D3** | `OPCOES_PADRAO` leva `satisfies DefaultOptions` | Sem a anotação a feature vira no-op silencioso com a suíte verde. Ver crit. 7. |
| **D4** | `401` entra no `4xx` permanente junto com os outros — **sem exceção nomeada** | Ver §D4 em detalhe. É a decisão que o #64 mandava verificar e não assumir. |
| **D5** | **Nenhum `4xx` do painel é tratado como transitório** | Ver §D5 em detalhe. Conta refeita para o painel, não herdada do `agendar`. |
| **D6** | `mutations: retry: 0` explícito | Crit. 6 e §Invariante 3. |
| **D7** | Teto transitório `2`, igual ao do `agendar` | `falhas` começa em `0` e é incrementado **depois** do teste (`retryer.js:89,94`), então `< 2` vale 2 re-tentativas — 3 requisições. Não há motivo para o painel divergir. |

### D2 em detalhe — por que status aqui, se o `admin` diz que `code` é regra

`apps/admin/src/lib/erros.ts:8-20` afirma, com todas as letras, que "reagir ao `code` é regra, não
refinamento". **Não é contradição — são perguntas diferentes**, e o `apps/painel/src/lib/api.ts`
já vive as duas ao mesmo tempo:

| pergunta | quem responde | exemplo no painel |
|---|---|---|
| "o que esta tela deve **dizer/fazer**?" | o `code` | `api.ts:38-46` desvia só o par `402` + `ENTITLEMENT_REQUIRED`; `api.ts:60-66`, só o par `404` + `TENANT_NOT_FOUND` |
| "vale a pena **re-pedir**?" | o status | esta spec |

Escolher texto ou destino pede o **motivo**; decidir re-tentativa pede só saber se **houve
veredito**. E há um segundo motivo, de manutenção: decidir por faixa de status faz um `code`
**novo** da api cair na regra certa por construção — e a api tem 26 pares `status`+`code` hoje.
Uma lista de `code` deixaria cada código novo em laço **por omissão**, e quem o acrescentasse na
api não teria por que conhecer este arquivo.

### D4 em detalhe — o `401`, que é o caso motivador do painel

O #64 pede para **verificar**, não assumir. Verificado:

**A resposta é determinística no cookie.** `ensureAuthenticated` devolve `401` por quatro
caminhos — token ausente (`:60`), `jwt.verify` falho (`:66`), usuário apagado (`:78`) e
`tenantId` divergente (`:95`), todos `UNAUTHENTICATED` — mais o `SESSAO_REVOGADA` de `:86-92`,
por troca de senha (0007). Nenhum deles é função do **número de tentativas**. Re-pedir com o mesmo
cookie `httpOnly` — que o JS nem lê, `api.ts:16` — devolve o mesmo `401`. Re-tentar é
**provadamente** inútil, não "provavelmente".

**Nada regride, porque nada reage ao `401` hoje.** Não há interceptor, não há `onError` global,
não há guarda de rota olhando para status. Desligar o retry não pode quebrar um fluxo que não
existe: ele troca 4 requisições e ~7s de spinner por 1 requisição e o erro imediato — que hoje
vira um toast do `mensagemErro`, e a partir daqui vira o **mesmo** toast, sete segundos antes.

⚠️ **Sem exceção nomeada, e isso é escolha.** Seria tentador dar ao `401` um ramo próprio, no
espírito do `sessao401.ts` do admin. Aqui seria errado: lá a função existe porque **dois** dos
cinco `401` da área administrativa não encerram sessão (senha errada no passo 1, desafio
expirado), e tratar todos por status engoliria a mensagem "Credenciais inválidas". No painel a
pergunta desta spec não é "encerra a sessão?" — é "re-tenta?" — e para **essa** pergunta os cinco
`401` respondem igual. Um ramo nomeado seria código que não decide nada.

🔧 **O que a verificação achou de passagem, e não é desta spec:** o `SESSAO_REVOGADA` foi criado na
0007 com um propósito escrito no comentário de `ensureAuthenticated.ts:88-89` — "**para o painel
poder explicar** em vez de mostrar um 401 mudo a quem acabou de redefinir a senha em outro
aparelho". O painel nunca explicou. Isso é §Riscos 1, não tarefa daqui.

### D5 em detalhe — quais `4xx` do painel são transitórios (resposta: nenhum, por query)

O #64 manda **refazer a conta**, não herdar a do `agendar`. Refeita — para as queries que falam com
a **nossa api** pelo `api.ts` (axios), que são todas menos uma; ver a ressalva ao fim da seção:

| status | alcançável por **query** do painel? | por quê |
|---|---|---|
| `400` | não na prática | queries do painel não têm corpo; os `400` da api (`VALIDATION_ERROR`, `SENHA_FRACA`, `IMAGEM_INVALIDA`, `TOKEN_INVALIDO`…) nascem de escrita |
| `401` | **sim** — o caso motivador | ver §D4. Permanente |
| `402` | sim, mas **desviado antes** | `api.ts:38-46` navega para `/assinatura` na primeira resposta |
| `404` **de tenant** | sim, mas **desviado antes** | `api.ts:60-66` navega para `/suspenso` |
| `404` **de recurso** | **sim** | `RESERVA_NOT_FOUND`, `SERVICO_NOT_FOUND`, `PROFISSIONAL_NOT_FOUND`, `BLOQUEIO_NOT_FOUND`. Permanente: apagado em outra aba não volta |
| `409` | não | `JA_ASSINADO`, `SEM_COBRANCA`, `EMAIL_IN_USE`, `SLOT_INDISPONIVEL`, `HOLD_EXPIRADO` — todos de escrita |
| `429` | 🔴 **não** | ver abaixo |

🔴 **O `429` é inalcançável por query no painel, e é aqui que a conta diverge do `agendar`.** Os
três limitadores que o painel pode encontrar estão **todos** em `POST`:

```
core/subscriptions/routes.ts:67,92   rateLimitCobranca      → POST /checkout, POST /portal
core/auth/routes.ts:42               authRateLimiter        → POST /login
core/onboarding/routes.ts:48         onboardingRateLimiter  → POST /
```

E a leitura vizinha diz explicitamente por que ficou de fora: `subscriptions/routes.ts:56-58` —
"**Sem `rateLimitCobranca`: é leitura, não cria objeto no Stripe**".

⚠️ **A conclusão coincide com a do `agendar` — "todo transitório chega por mutation" — mas o
motivo é outro, e por isso ela precisava ser refeita.** Lá o `rateLimitPublico` cobre o **router
inteiro**, `GET` incluído (`publicRoutes.ts:54`), então o `429` **é** alcançável por query e a
0018 teve de decidir sobre ele (decidiu: permanente, porque re-tentar um `429` alimenta o limite
que o produziu). No painel ele simplesmente **não chega numa query**. A conclusão do painel é a
mesma, e mais forte.

⇒ **Nenhum `4xx` do painel pede ramo de exceção.** A regra `status >= 400 && status < 500 ⇒
permanente` é exata para esta superfície, não uma aproximação conveniente.

⚠️ 🔧 **A ressalva — a única query que não fala com a nossa api** (achado **C3** da crítica).
`useFeriados.ts:17` chama a **BrasilAPI** com `fetch` nativo, fora do `api.ts`. Duas consequências
que a tabela acima não cobre: um terceiro **pode** devolver `429` num `GET`; e o
`throw new Error("Falha ao buscar feriados.")` de `:18` **descarta o status**, então o erro
chegaria ao `erroPermanente` sem `response` e seria classificado como **transitório**.

✅ **Nada muda hoje, e é por um detalhe que precisa ficar escrito:** `useFeriados.ts:26` tem
`retry: 1` **local**, e opção local vence o default — a política nunca alcança essa query. Fica
registrado porque quem remover aquele `retry: 1` achando que "agora o default cobre" fará o painel
re-tentar duas vezes um erro permanente de um serviço de terceiro. Trazer o `useFeriados` para o
axios está **fora de escopo**.

## Invariantes (obrigatório — ver `system/invariantes.md`)

### 1. Isolamento por tenant

**Nada muda, e nada pode mudar.** Esta spec mexe em **política de re-tentativa do cliente**. Não
toca resolução de tenant, não acrescenta parâmetro, não lê nada que a api já não devolvesse e não
altera nenhuma `queryKey`. O tenant continua vindo de `req.user` na api
(`ensureAuthenticated.ts:98-101` → `withTenant`), e o painel continua sem escolher tenant nenhum.
Uma tela que re-tenta menos não alcança dado de outro tenant.

⚠️ Um detalhe que **parece** tocar a invariante e não toca: `ensureAuthenticated.ts:104-108`
devolve `401` quando o `tenantId` do token diverge do banco — trava de isolamento, fail-closed.
Desligar o `retry` sobre ele só faz o fail-closed chegar mais rápido. Fechar mais rápido não é
afrouxar.

### 2. Entitlement

**Nenhuma exceção nova e nenhuma removida.** O `402` continua sendo emitido por
`ensureEntitlement` e continua sendo desviado para `/assinatura` por `api.ts:38-46` — pelo par
`402` + `ENTITLEMENT_REQUIRED`, não por status solto.

🔴 **É aqui que mora o `NO-GO` que a 0018 levou do `invariantes-guard`, e ele vale igual no
painel.** `EntitlementsService.ts:96-103` recalcula o `402` **a cada requisição**, contra o
relógio e contra o banco: o webhook do Stripe vira o status e a **próxima** chamada responde
`200`, sem recarregar. Aplicar o predicado de "erro permanente" aos **gatilhos de refetch** —
e não só ao `retry` — trocaria o spinner eterno por uma **tela morta eterna**, da qual só se sai
com F5.

⚠️ **No painel isso é ainda mais decisivo que no `agendar`, e por um motivo que só existe aqui:**
`useAssinaturaAguardandoPagamento` (`useAssinatura.ts:38-45`) é a tela de volta do checkout. Ela
**depende** de a query se refazer sozinha — `refetchInterval` de 2s até o estado virar `ativa` —
porque quem confirma o pagamento é o **webhook**, não o navegador do lojista voltando
(`useAssinatura.ts:27-31`). O lojista que acabou de pagar está, por definição, com o `402` fresco
no cache. Congelar o refetch mostraria o paywall a quem **já pagou**.

E há o cenário estrutural: `402` → `api.ts` navega para `/assinatura` → a `AssinaturaPage` monta
`useAssinatura`/`usePlanos`, que são as leituras que **explicam** o bloqueio. Elas estão fora do
portão de propósito (`subscriptions/routes.ts:22-33` — a exceção deliberada da 0004/0005). Com
`retryOnMount: false`, uma delas que já tivesse errado **não buscaria no mount** — e a tela do
paywall montaria vazia, sem preço e sem botão. O beco sem saída que a 0004 existiu para evitar,
reconstruído no cliente.

⇒ **Por isso o crit. 5 governa só o `retry`.** Os quatro gatilhos de refetch ficam no default; eles
são o único caminho de auto-cura de um estado que o servidor recalcula sozinho. Custo de mantê-los,
com o `retry` já desligado para erro permanente: **1 requisição por query por foco, não 4**.

### 3. Endurecimento da superfície pública

O painel é superfície **privada** — nada de anônimo o alcança, e esta spec não cria superfície
nova, campo novo nem parâmetro novo. Ainda assim a invariante puxa em dois sentidos, e o segundo
é o que importa:

- ✅ **Reduzir re-tentativa em `queries` diminui carga.** Sai de 4 requisições por query em erro
  para 1 (permanente) ou 3 (transitório). É menos que hoje em todos os casos.
  ⚠️ **E é cooperação, não defesa**, como no `agendar`: quem ataca não usa o nosso JavaScript. O
  que defende de verdade continua sendo o rate-limit da api, que esta spec não toca.
- 🔴 **Ligar re-tentativa em `mutations` seria o oposto — e é o risco real desta spec.** O painel
  tem **18 `useMutation`** em 6 hooks, e a lista inclui coisas que ninguém quer ver executadas
  quatro vezes:

  | mutation | arquivo | o que a re-tentativa cega faria |
  |---|---|---|
  | `cancelar` / `reagendar` | `useReservas.ts:35,40` | escrita não-idempotente sobre a agenda de um cliente real — e o reagendar dispara notificação |
  | `criar` / `remover` bloqueio | `useDisponibilidade.ts:95,99` | idem, sobre a disponibilidade |
  | `criar` serviço / profissional | `useServicos.ts:20`, `useProfissionais.ts:20` | duplicata silenciosa no catálogo |
  | `salvar` personalização | `usePersonalizacao.ts:18,26,35` | inclui upload de imagem |

  ⚠️ Como `0` já é o default (`mutation.js:83`), o risco **nunca foi o valor mudar** — é a política
  das `queries` ser **arrastada** para o bloco de baixo por descuido de escrita. O bloco explícito
  e comentado existe para que o descuido fique visível na revisão. Endurecer a leitura e afrouxar
  a escrita seria pior que não fazer nada.

  ⚠️ 🔧 **Correção de uma premissa que parecia óbvia e é falsa:** as duas chamadas que criam
  **objeto no Stripe** — `criarCheckout` e `criarPortal` — **não são `useMutation`**. Elas são
  chamadas direto do `AssinaturaPage.tsx:257` via `irParaOStripe`, fora do react-query
  (`lib/api/assinatura.ts:27,44`). Ou seja: as mutações mais caras do painel **já estão fora**
  do alcance desta política, e continuam. Isso **reforça** o D6 em vez de enfraquecê-lo — o
  `retry: 0` não é redundante com uma proteção que aquelas chamadas nunca tiveram; ele protege
  as 18 que estão dentro. E deixa registrado que o `rateLimitCobranca` continua sendo o único
  guarda-costas do custo no Stripe.

## Impacto por app

- **api:** nenhum. Nenhum arquivo tocado.
- **painel:** `main.tsx`, `lib/erros.ts`, `lib/retry.ts` (novo), `lib/retry.spec.ts` (novo),
  `package.json`. Primeira suíte do app.
- **agendar:** nenhum. ⚠️ A regra é **portada, não extraída para um pacote comum** — ver §Riscos 3.
- **contracts (`@aurea/contracts`):** nenhum. Não há contrato aqui: a política é do cliente e a
  api não sabe que ela existe.

## Contratos de API envolvidos

Nenhum contrato novo ou alterado. A spec **consome** o que a api já emite:

| o que | onde | usado para |
|---|---|---|
| `AppError` → `{ status, message, code }` | `apps/api/src/shared/errors/AppError.ts` | o `statusErro` lê `response.status` |
| `401 UNAUTHENTICATED` / `401 SESSAO_REVOGADA` | `ensureAuthenticated.ts:60,66,78,86,95` | caso motivador (§D4) |
| `404 <RECURSO>_NOT_FOUND` | 5 serviços privados | segundo grupo permanente (§D5) |
| `402 ENTITLEMENT_REQUIRED` | `EntitlementsService.ts:96-103` | §Invariante 2 |

## Notificações (WhatsApp / e-mail)

Nenhuma. Esta spec não emite notificação e não muda nenhuma existente.

## Riscos / questões em aberto

1. 🔴 **O painel não tem fluxo de sessão para o `401` — e continua sem depois desta spec.**
   Declarado em §Escopo/Fora e verificado em §D4. Esta spec faz o `401` chegar **7 segundos antes**
   a um lugar que não sabe o que fazer com ele: o toast genérico do `mensagemErro`. Não é regressão
   (hoje o mesmo toast aparece, só que depois de 4 requisições), mas é gap conhecido — inclusive o
   `SESSAO_REVOGADA`, cujo código próprio foi criado na 0007 explicitamente para o painel explicar
   e nunca foi consumido. **Vira item novo de roadmap**, e a spec dele deve olhar
   `apps/admin/src/lib/sessao401.ts` como precedente — lembrando que a allowlist de lá tem razões
   locais (`INVALID_CREDENTIALS`/`DESAFIO_INVALIDO`/`CODIGO_INVALIDO` não existem no painel).
2. ⚠️ **Risco de no-op silencioso** — crit. 7 / D3. É o risco mais perigoso da spec porque falha
   **verde**: sem `satisfies`, o react-query descarta a chave, `retry: 3` volta e a suíte não
   percebe, porque ela testaria só a função pura. Mitigação: a anotação é obrigatória e o
   `tasks.md` a trata como critério de aceite, não como estilo.
3. ⚠️ **Duplicação deliberada com `apps/agendar/src/lib/retry.ts`.** Dois arquivos com a mesma
   forma e vereditos diferentes por superfície (§D5). Extrair para `packages/ui` ou um
   `packages/query` seria a alternativa, e está **fora de escopo**: o pacote teria de parametrizar
   a política por app, ganhando complexidade para poupar ~15 linhas, e `packages/ui` é design
   system — política de rede não é dele. Se um terceiro consumidor aparecer (o `admin`), o assunto
   volta como spec própria.
4. **`refetchInterval` + `retry` desligado em `useAssinaturaAguardandoPagamento`.** O polling de 2s
   é uma **opção local**, portanto não é tocado; e o `402` continua sendo o estado esperado durante
   a espera, não um erro que interrompe o polling. Coberto por §Invariante 2 e verificado no
   `plan.md` §Verificação de premissas.
5. **Teste funcional é do Augusto.** O roteiro está no `tasks.md` §Validação final. O `401` é o
   caso a olhar: a diferença esperada é "o erro aparece na hora" em vez de "spinner por ~7s".
6. 🔴 **Achado A1 do `invariantes-guard` — o painel nunca limpa o cache de queries no logout.**
   `AuthContext.tsx:60-68` (`sair()`) só zera o `AUTH_ME`; não há `queryClient.clear()`,
   `removeQueries()` nem `resetQueries()` em **lugar nenhum** de `apps/painel/src`. E nenhuma
   `queryKey` é escopada por tenant (`useServicos.ts:10` é `["agendamento","servicos"]`, e as
   outras oito seguem o mesmo formato). Dois lojistas no mesmo navegador — balcão compartilhado,
   máquina de suporte, as contas de teste do Augusto — e o catálogo de A aparece na tela de B
   enquanto o refetch está em voo.
   ⚠️ **É pré-existente e esta spec não o agrava:** num refetch que falha, o react-query mantém
   `state.data` tanto durante o `pending` das re-tentativas quanto depois do erro, então a janela
   de exposição **encurta ou empata** — nunca aumenta. **Mas é isolamento por tenant**, e a
   correção (limpar o cache na troca de sessão, ou pôr `tenantId` nas chaves) mexe em
   `AuthContext` e em 9 hooks. **Spec própria** — vira item de roadmap na tarefa `p-7`.
