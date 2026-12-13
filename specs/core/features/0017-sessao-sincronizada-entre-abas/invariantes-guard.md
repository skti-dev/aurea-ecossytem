# invariantes-guard — [0017] Sessão do painel sincronizada entre abas

- Alvo: `spec.md`, `plan.md` e `tasks.md` desta pasta (planejamento; código ainda não escrito).
- Data: 2026-09-24.
- Base conferida: `apps/painel/src` em `staging`, `apps/api/src/core/auth`, e `@tanstack/query-core`
  5.101.2 (`node_modules/.pnpm/@tanstack+query-core@5.101.2/node_modules/@tanstack/query-core/build/modern`,
  abreviado `qc/`).
- Precedente: `core/0014/invariantes-guard.md` (A2, A4, R2-1, R2-2).

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO** |

**Global: GO com ajustes.** Com um único operador no navegador, não achei cenário plausível em que
a aba 1 mostre dado de A a B ou execute uma ação decidida sobre a tela de A com o cookie de B e o
plano não cubra. Os cenários que furam o plano precisam de uma de três coisas: um aviso perdido
seguido de clique em menos de uma ida e volta, duas pessoas agindo no mesmo navegador ao mesmo
tempo, ou um login em duas abas na mesma janela de rede. Três ajustes são obrigatórios. Dois
corrigem promessas da spec que o plano não cumpre (C1 e C7). O terceiro registra os resíduos com a
severidade certa, como a 0014 exigiu no A4.

---

## Invariante 1 — Isolamento por tenant

### O que o plano garante de fato (conferido)

- **Caminho principal (canal), a árvore remonta antes de qualquer busca com o cookie novo.** O
  `receberDeOutraAba` roda num task de `message`. Dentro dele, e de forma síncrona, acontecem três
  coisas: a época sobe, `removeQueries` cancela as queries em voo de A (`qc/queryCache.js:39-47`,
  `query.destroy()`) e o ouvinte chama `setGeracao`. As queries de A viram órfãs, e
  `QueryCache.onFocus` só percorre as que estão no mapa (`qc/queryCache.js:79-85`). O único timer
  que poderia disparar numa órfã é o `refetchInterval` de `useAssinaturaAguardandoPagamento`
  (`hooks/useAssinatura.ts:38-45`). Se disparar, a resposta cai num objeto fora do cache e a
  árvore já foi trocada. A primeira busca real com o cookie de B sai da árvore nova, na época
  nova. Não há render intermediário da árvore antiga com `user` B, porque `setGeracao` e
  `setTenant` caem no mesmo lote, e o `useQuery` do `AuthProvider` lê o `AUTH_ME` já gravado no
  render (`getOptimisticResult`).
- **`confirm` pendente de A** (R2-2 da 0014): o `ConfirmProvider` está abaixo do `AuthProvider`
  (`main.tsx:19-22`, travado por G5 em `sessao.gate.spec.ts:147-164`). O remonte o desmonta, e a
  continuação `if (ok) mutate…` (`ReservaDetalheSheet.tsx:44-53`) nunca roda. O C6/D4 estende
  isso ao `buscarSessao`, que hoje sobe a época sem remontar (`lib/sessao.ts:119-122`). Isso fecha
  a segunda lacuna descrita na spec.
- **Mutação de A em voo, `irParaOStripe` de A em voo:** as duas saíram na época N. A mensagem sobe
  para N+1, e o interceptor rejeita a resposta (`lib/api.ts:62-75`). O `window.location.assign`
  (`AssinaturaPage.tsx:246`) não roda. A continuação depois do `await` é microtask, então nenhuma
  mensagem se intercala entre o `criar()` resolvido e o `assign`.
- **Rascunhos, toasts, estado fora do react-query:** nenhum `localStorage`, `sessionStorage`,
  `setTimeout` ou debounce entre a decisão e o `mutate` (grep: só `ToastContext.tsx:47` e os
  contadores de `EsqueciSenhaPage`/`VerifiqueEmailPage`). Formulários são estado de componente e
  morrem no remonte. O `ToastProvider` fica acima do remonte (`main.tsx:18`), mas os textos de
  sucesso são fixos, e o erro de uma resposta rejeitada é o texto neutro da D6 da 0014.
- **Boot da aba:** o `me` sai no `subscribe` do `useSyncExternalStore`, que é efeito passivo, e o
  `escutarOutrasAbas` do plano também é efeito passivo do mesmo `AuthProvider`. Os dois rodam no
  mesmo `flushPassiveEffects`, no mesmo task. Uma mensagem postada antes da criação do canal
  implica `Set-Cookie` anterior ao envio do `me`, então o `me` já volta com o usuário novo. Uma
  mensagem postada depois é entregue. Não há janela, **desde que** a assinatura do canal fique no
  mesmo commit que o primeiro `me` (ver AJ-2, que trata o caso da mensagem entregue com o `me`
  ainda pendente).
- **Mesmo usuário (C3):** `user.id` é UUID global (`packages/contracts/src/core/index.ts:188-193`),
  e um usuário pertence a um único tenant (`ensureAuthenticated.ts:108-110`). Comparar o `id`
  basta para decidir se o tenant mudou.
- **Emissores de cookie:** só `POST /auth/login` (`apps/api/src/core/auth/routes.ts:48`),
  `POST /onboarding/confirmar` (`apps/api/src/core/onboarding/routes.ts:74`) e o `clearCookie` do
  logout (`routes.ts:93`). `/senha/redefinir` não emite cookie (`routes.ts:74-88`). As três portas
  do painel (`LoginPage`, `ConfirmarCadastroPage`, `AppLayout`) passam por `aplicarSessao`, então
  toda mudança do cookie feita pelo painel é transmitida.

### Cenários tentados

#### S1 — Aviso perdido + foco (R1 da spec). **Resíduo aceitável, mas a spec o descreve errado.**

Com o canal ausente (navegador sem `BroadcastChannel`) ou com a mensagem descartada, a única
defesa é o `refetchOnWindowFocus: "always"`. No `visibilitychange`, `QueryCache.onFocus`
(`qc/queryCache.js:79-85`) dispara **no mesmo lote** o `me` e todas as queries ativas com
`staleTime: 0` (o padrão do painel, `lib/retry.ts:112`). Todas saem na época N, com o cookie de B.
Enquanto o `me` não volta:

1. **B vê a tela de A.** A tela que estava montada (agenda de A, nomes e telefones de clientes de
   A) aparece para quem está diante dela. A spec diz "Quem está diante da tela é B" como atenuante,
   mas isso é justamente o problema: B vê dado de A por uma ida e volta. Se o `me` falhar por rede
   ou `5xx`, o react-query mantém o `data` de A e nada é limpo até o próximo foco.
2. **Respostas de B entram no cache de A** (época N ainda válida) e se misturam à tela de A.
3. **Ação decidida sobre a tela de A, executada com o cookie de B.** Ações por `id` de A voltam
   `404`, porque os ids são escopados por tenant no servidor. As que não dependem de `id` gravam em
   B com valores de A: salvar a Configuração (`ConfigPage`, formulário com o fuso e as regras de A),
   salvar a Personalização (cor, rótulos e logo de A), criar serviço ou profissional. Também um
   `confirm` que ficou aberto na aba escondida e é confirmado logo na volta.

Plausibilidade: exige o aviso perdido **e**, para o item 3, um clique em menos de uma ida e volta
depois de a aba voltar a ficar visível. Com `BroadcastChannel` disponível, a mensagem para uma aba
congelada fica na fila e é entregue no `resume`, e a descartada recarrega do zero. O caso real é o
navegador sem `BroadcastChannel` (Safari < 15.4). O item 1 é a mesma exposição de A ter deixado a
aba aberta. **Aceito como resíduo**, com o texto corrigido (AJ-3).

**Há algo mais barato que feche?** Nada que seja só texto. As opções, da mais barata para a mais
cara:
- (a) **Segurar as requisições enquanto o `me` revalida.** O interceptor de request do `api.ts`
  aguarda uma promessa que `buscarSessao` mantém enquanto está em voo. Ele carimba a época da
  **decisão** antes de esperar e rejeita sem enviar se ela mudou. Fecha os itens 2 e 3, mas não o
  1. Mexe no `api.ts` e no G4.
- (b) **Checagem no servidor da sessão esperada.** O painel envia o `id` que acredita ter (um
  header, lido de uma variável de `sessao.ts`), e o `ensureAuthenticated` devolve `409` se for
  diferente de `req.user.id`. Fecha S1, S3 e S4 por construção. Muda a api e o CORS, então fica
  para outra spec.

Nenhuma é obrigatória aqui (ver OP-2).

#### S2 — Logout com o aviso perdido: o C7 promete mais do que entrega. **Ajuste obrigatório (AJ-1).**

A C7 diz que o foco "cobre o aviso perdido". No caso **mais comum**, sair, isso não acontece. A
aba 2 sai, a mensagem `null` se perde e ninguém entra. No foco da aba 1, o `me` recebe `401`, o
react-query mantém o `data` de A (a própria D3 usa essa premissa) e o `buscarSessao` nem chega a
comparar, porque o `buscar()` lança antes (`lib/sessao.ts:117`). A aba 1 continua com a tela de A,
indefinidamente, e A acredita que saiu. Não cruza tenant: se B entrar depois, o próximo foco devolve
B e limpa. Mas a C7 fica falsa no cenário que ela mesma cita.

#### S3 — Janela entre o `Set-Cookie` e a entrega da mensagem. **Resíduo, registrar (AJ-3).**

O navegador grava o cookie de B ao processar a resposta do login da aba 2, **antes** de o JS dela
rodar `aplicarSessao` e postar. Até a aba 1 processar a mensagem (milissegundos), uma ação
disparada na aba 1 sai na época N com o cookie de B. É o mesmo tipo de ação do S1, item 3.
Exige alguém clicando na aba 1 enquanto outra pessoa conclui o login na aba 2, no mesmo
navegador. Implausível para um operador só. Só a opção (b) do S1 fecha isso.

#### S4 — Dois logins quase simultâneos (A na aba 1, B na aba 2). **Resíduo, registrar (AJ-3).**

As duas abas estão em `/login`. As duas respostas chegam dentro de uma ida e volta: o cookie de B é
gravado primeiro, e o de A depois, então **o cookie final é A**. A aba 2 processa o próprio login
(época N+1, `AUTH_ME` = B) e posta B. Na aba 1, a mensagem B chega **antes** da resposta do login de
A: `null ≠ B`, então a época sobe e a aba grava B. A resposta de A, carimbada na época N, é
**rejeitada** pelo interceptor. O `entrar` lança, e ninguém posta A. Resultado: **as duas abas dizem
B, e o cookie é A**. As queries da árvore nova saem com o cookie que estiver valendo no momento, e
parte pode voltar de B e parte de A. O cache mistura dados dos dois tenants sob o cabeçalho de B,
até o próximo `visibilitychange`, que pode demorar muito com janelas lado a lado.

A variante sem rejeição, em que cada aba processa o próprio login primeiro e depois a mensagem da
outra, deixa uma aba com o rótulo de A e o cookie de B. Isso é o R3 falhando: a mensagem carrega
um usuário que não é mais o do cookie. A mesma coisa acontece com três abas e mensagens de
remetentes diferentes chegando fora de ordem (a ordem só é garantida por remetente).

Plausibilidade: um operador só não faz dois logins em abas diferentes na mesma ida e volta. Não
bloqueia, mas a spec afirma no C2 e na seção Invariantes que "cada aba passa a conhecer a sessão
que o cookie realmente carrega", e isso não vale aqui. Fecham o caso a OP-1 (parcial, ao
reconciliar com o servidor depois de receber) e a opção (b) do S1 (total).

#### S5 — Mensagem recebida com o `me` ainda pendente: `undefined` tratado como `null`. **Ajuste obrigatório (AJ-2).**

A D3, passo 2, compara `dado.user?.id ?? null` com o `id` em `AUTH_ME` (`?? null`). Na carga da
aba, ou num F5, o `AUTH_ME` é `undefined`: o `me` está em voo, e não "deslogado".

1. A aba 1 dá F5, e o `me` sai com o cookie de A.
2. A aba 2 sai. O cookie é apagado, e a aba 2 posta `null`.
3. A aba 1 recebe `null`. Como `undefined ?? null` é igual a `null`, ela **não faz nada**: a época
   não sobe.
4. O `me` volta com A. Ele foi respondido antes do logout e está carimbado na época N, que continua
   válida. A resposta é aceita, e a aba 1 mostra o painel de A **sem cookie**.

Isso fura o C1 ("sair em outra aba desloga aqui"). Não cruza tenant, porque as queries voltam `401`.
Mas é o mesmo defeito que a época existe para impedir: a resposta de uma sessão chegando depois de
outra. O conserto cabe numa linha. Se o `AUTH_ME` ainda não tem dado resolvido, qualquer mensagem
válida aplica a troca (a época sobe e o `me` em voo é descartado).

#### S6 — Logout que falha (#75) com R3. **Coerente, sem ação.**

A aba 2 falha no logout e posta `null`, mas o cookie de A continua válido. Todas as abas vão para
`/login`. No foco, o `me` devolve A. Como `atual` é `null`, o `buscarSessao` só grava A, sem subir
a época, e o `SomenteDeslogado` manda para `/` (`routes.tsx:41-50`). A aba mostra A com o cookie de
A. O cache está vazio desde o `null`, então não precisa subir a época. O defeito continua sendo o
#75, agora "desfeito" no foco. Vale citar isso no #75 do roadmap.

#### S7 — Sessão revogada (#65) e mensagem forjada. **Sem violação.**

- **Revogada:** o `me` recebe `401 SESSAO_REVOGADA` (`ensureAuthenticated.ts:84-91`) e mantém A,
  sem cookie válido. É A vendo A, como na 0014. Resolve junto com o AJ-1 se a opção (a) entrar.
- **Forjada:** só um script da origem do painel escreve no canal, e o `BroadcastChannel` é
  particionado pela origem e pelo site de topo. O `apps/agendar` e o `apps/admin` estão em outras
  origens (`CORS_ORIGINS` em `apps/api/.env.prod.example:14`). Uma mensagem forjada que passe no
  zod só troca o **rótulo** da aba. Toda requisição continua saindo com o cookie real, e a api
  resolve o tenant por `req.user` (`ensureAuthenticated.ts:112-116`). Não há ganho de acesso. O
  `role` forjado habilita só a UI do `CardEstabelecimento.tsx:39`, e a api continua sendo a
  autoridade.

#### S8 — R3 (gravar o `user` do payload sem perguntar ao servidor). **Aceito, com a ressalva do S4.**

Entre abas de um operador só, o payload é o que o servidor acabou de devolver à aba remetente,
depois do `Set-Cookie`. Nesse caso, o payload e o cookie coincidem. O R3 só diverge do cookie
quando há dois emissores concorrentes (S4). Recusar o R3 em favor de "refazer o `me`" pioraria o
caso comum, e a D3 explica bem por quê. A combinação "aplica o payload e **depois** confirma com o
servidor" pega o melhor dos dois (OP-1).

### Ajustes

**AJ-1 (obrigatório): o C7 não cobre o logout perdido.** Escolher um caminho:
- **(recomendado)** Em `buscarSessao`, um `401` (`UNAUTHENTICATED` ou `SESSAO_REVOGADA`) com um
  usuário no cache vira troca para `null`: `subirEpoca`, e o `me` passa a valer `null`. Continua na
  única porta, é coberto pelo T22 e fecha o S2 e o `me` do S7. Custo: um teste (T26: `me` volta
  `401` com A no cache, a época sobe, o cache some e `AUTH_ME` = `null`). Esse caminho encosta no
  #65, então registre no roadmap que o `me` passou a tratar o `401` e que as demais queries
  continuam no #65.
- **(mínimo)** Reescrever a C7 e o D5: "cobre o aviso perdido de **troca de usuário**. O aviso
  perdido de **saída** continua na tela de A até o F5 (#65)." E acrescentar esse caso ao texto do
  #65 no roadmap.

**AJ-2 (obrigatório): na D3, "`me` pendente" não é "deslogado".** O passo 2 só pode concluir "é a
mesma sessão" quando o `AUTH_ME` tem dado resolvido (`getQueryState(AUTH_ME)?.data !== undefined`).
Sem dado, qualquer mensagem válida faz a troca (a época sobe, e o `me` em voo é rejeitado pelo
interceptor). Teste T25: `AUTH_ME` sem dado, `receberDeOutraAba(null)`, a época sobe, e uma
resposta carimbada antes é descartada. O T19 continua valendo para o `null` resolvido.

**AJ-3 (obrigatório, texto): registrar os resíduos com a severidade certa.** Na seção de riscos da
spec:
- **R1 reescrito.** Durante a ida e volta, B vê a tela **de A**, e não só "dados de B sob o
  cabeçalho de A". Se o `me` falhar por rede ou `5xx`, a tela de A fica até o próximo foco. Uma ação
  sem `id` (salvar Configuração, salvar Personalização, criar serviço ou profissional) grava
  valores de A no tenant de B. Retirar o atenuante "quem está diante da tela é B", que é o próprio
  problema. Manter a aceitação: exige o aviso perdido e um clique em menos de uma ida e volta.
- **R4 (novo): janela entre o `Set-Cookie` e a entrega da mensagem** (S3). Milissegundos, exige
  duas pessoas agindo.
- **R5 (novo): logins concorrentes em abas diferentes** (S4). As abas podem terminar incoerentes
  com o cookie, e a aba cujo login perdeu a corrida da época fica com o usuário da outra. Corrigir
  o C2 e a seção Invariantes para "cada aba passa a conhecer a sessão que o cookie carrega **no caso
  de um operador só**; os resíduos estão em R1, R4 e R5".
- Um item novo no roadmap, marcado como **invariante 1**: "checagem no servidor da sessão
  esperada pelo painel (header com o `id` do usuário e `409` na divergência)". Esse é o fechamento
  estrutural de R1, R4 e R5.

### Opcionais

- **OP-1: reconciliar com o servidor depois de aplicar o payload.** Em `receberDeOutraAba`, depois
  do `trocarSessao`, disparar `qc.refetchQueries({ queryKey: AUTH_ME })` (dentro de `sessao.ts`, o
  que o G1 permite). O `me` passa por `buscarSessao`. Se o servidor disser outro usuário, a época
  sobe de novo. Com o AJ-1 recomendado, o `401` depois de um `null` mantém `null`. Custo: um
  `GET /auth/me` por mensagem, por aba. Fecha a variante sem rejeição do S4 e a ordem trocada entre
  remetentes. Não fecha a variante com rejeição, porque ali ninguém transmite o cookie final.
- **OP-2: segurar as requisições durante a revalidação do `me`** (opção (a) do S1). Fecha a
  mistura e a ação cruzada no caminho do foco sem mexer na api.
- **OP-3: `try/catch` no `postMessage`.** Se ele lançar, o `sair` lança depois de já ter trocado a
  sessão local. O `finally` propaga, e a promessa de `onClick={sair}` rejeita sem tratamento. Uma
  falha de transmissão não pode quebrar a troca local.
- **OP-4: premissa de origem.** O canal é por **origem**, e o cookie é por **host da api**. Hoje há
  uma origem de painel por api (produção: `painel.SEU-DOMINIO`; em dev, `localhost` e o túnel usam
  hosts de api diferentes, e o `SameSite=Lax` não manda o cookie entre sites). Vale uma linha na
  tabela de premissas: se o painel ganhar uma segunda origem apontando para a mesma api (por
  exemplo, um domínio próprio de tenant), as abas passam a dividir o cookie sem dividir o canal, e
  só o foco atua.
- **OP-5: premissa do boot.** Registrar na D6 que o canal precisa ser criado no mesmo commit que o
  primeiro `me` (efeitos passivos do `AuthProvider`). Mover a assinatura para depois, ou para um
  ponto lazy, reabre a janela descrita em "Boot da aba".

### Fora de escopo, anotado

- **Portal ou checkout do Stripe aberto numa aba.** A aba saiu do painel e não tem canal. Depois de
  uma troca em outra aba, quem estiver no aparelho vê o portal de A até a sessão do Stripe expirar.
  Isso não nasce aqui e não tem conserto do lado do painel.
- **HMR em dev** recria o módulo `sessao.ts` sem fechar o canal antigo. O objeto antigo recebe o
  aviso do novo, mas o C3 (mesmo `id`) o torna inofensivo. Só em dev.

---

## Invariante 2 — Entitlement

**GO.** Nenhuma rota nova ou alterada, e a api continua sendo a autoridade (`ensureEntitlement`,
`402`). No caminho do canal, `["assinatura"]` de A é descartada antes do remonte, e o
`ExigeAssinatura` de B (`components/ExigeAssinatura.tsx:20-35`) lê uma query criada na época de B.
Na janela do S1, a assinatura de B pode decidir o paywall sobre a tela de A por uma ida e volta.
No pior caso, a tela vai para `/assinatura` ou deixa passar. Nos dois, a api barra o recurso com
`402`, e um `402` de B nessa janela faz `location.assign` (`lib/api.ts:98-101`), que recarrega a
aba do zero e resolve a sessão. A política de re-tentativa da 0011 (`lib/retry.ts:112`) não muda:
o `"always"` vale só para o `meQuery`, que tem `retry: false`.

## Invariante 3 — Superfície pública endurecida

**GO.** Nenhuma rota `public/*`, nenhuma mudança na api, e o `apps/agendar` fica intocado (é outra
origem e não divide o canal). O canal é interno à origem do painel, e a mensagem passa por zod (C5,
T20). O `UserPublic` é `z.object` sem `.passthrough()`, então chaves extras são descartadas. O
`GET /auth/me` passa a ser chamado a cada `visibilitychange`. É rota privada, então não exige
rate-limit pela invariante 3. O custo está registrado em R2.

---

## Resumo para o gate

- **Nada bloqueia.** A invariante 1 fica em **GO com ajustes**:
  - **AJ-1:** o C7 não cobre o logout com o aviso perdido, porque o `401` mantém A. Recomendado:
    `buscarSessao` trata o `401` como troca para `null`, com o T26. Mínimo: corrigir o texto e o
    #65.
  - **AJ-2:** na D3, o `me` pendente (`undefined`) não é "deslogado". Sem isso, um F5 durante o
    sair em outra aba deixa A na tela. Teste T25.
  - **AJ-3:** reescrever o R1 (B vê a tela de A, e ações sem `id` gravam valores de A em B),
    acrescentar R4 (janela entre o `Set-Cookie` e a mensagem) e R5 (logins concorrentes deixam as
    abas incoerentes com o cookie), qualificar o C2, e registrar no roadmap a checagem no servidor
    da sessão esperada como fechamento estrutural.
- **Opcionais:** OP-1 (reconciliar com o `me` depois de receber), OP-2 (segurar as requisições
  durante a revalidação), OP-3 (`try/catch` no `postMessage`), OP-4 e OP-5 (premissas de origem e
  de boot).
- Invariantes 2 e 3 em **GO**.
