# Critique — [0017] Sessão do painel sincronizada entre abas

- Data: 2026-09-24
- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta
- Base conferida: `@tanstack/query-core` 5.101.2 (`node_modules/.pnpm/@tanstack+query-core@5.101.2/node_modules/@tanstack/query-core/build/modern/`, abreviado `qc/`), React 18.3 (`createRoot`), vitest 2.1.9 (sem `vitest.config`, ambiente `node`, pool `forks`), Node v22.16.0.
- Experimentos descartáveis rodados no scratchpad (nenhum arquivo do repo alterado): `BroadcastChannel` do Node (auto-entrega, entrega assíncrona, canal criado depois do `postMessage`, processo preso por canal aberto) e um spec do vitest com canal aberto e nunca fechado.

## Veredito

**GO com ajustes** — confiança **alta**.

Nenhuma premissa da tabela é falsa, e a invariante 1 fica garantida no caminho principal (canal) e na rede de segurança (foco), com uma janela residual de milissegundos que é inerente ao cookie compartilhado (achado 6) e deve ser declarada, não consertada. Os ajustes são de **teste** (dois testes planejados podem ficar verdes à toa), de **redação** do D3 (qual objeto gravar) e do C6 (o `null → usuário` do `buscarSessao` não remonta). Nenhum exige mudar o desenho.

## O que foi tentado falsificar e se sustentou

| Premissa / decisão | Resultado | Evidência |
|---|---|---|
| `refetchOnWindowFocus: "always"` refaz com `staleTime: Infinity` | ✅ `shouldFetchOn` devolve `value === "always" \|\| …` antes de olhar o `staleTime`; a única saída antecipada é `staleTime === "static"` ou `enabled === false`, e o `meQuery` não tem nenhum dos dois | `qc/queryObserver.js:450-455`; `qc/query.js:139-142` (`onFocus` → `observer.refetch`); `qc/queryClient.js:36-40` (só quando `focused`) |
| O foco é só `visibilitychange` | ✅ (a linha certa é a 12, não a 10) | `qc/focusManager.js:10-12`; `isFocused` = `visibilityState !== "hidden"` em `:55-59` |
| O `data` é mantido quando o refetch falha | ✅ o `case "error"` espalha `...state` e só mexe em `error`, `status`, `fetchStatus` e `isInvalidated` | `qc/query.js:375-389` |
| `BroadcastChannel` não entrega ao próprio objeto | ✅ confirmado no Node 22: `a.postMessage` → só `b` recebe | experimento `bc.mjs` |
| Lote do React 18: `setTenant(null)` do ouvinte + `setTenant(res.tenant)` depois | ✅ `createRoot` (`main.tsx:15`) agrupa atualizações de qualquer origem (depois de `await`, em `useEffect` assíncrono, em evento `message`, dentro de `queryFn`). As duas chamadas vão para a mesma fila na ordem, e a última vence: `tenant = res.tenant`. Não há `flushSync` no painel | `AuthContext.tsx:59-63`; `ConfirmarCadastroPage.tsx:47-51` |
| Ordem `subirEpoca → limpa → notifica → grava` no caminho do canal | ✅ sem janela observável: tudo roda síncrono dentro de **um** task (o evento `message`), e o React só renderiza depois. O `useQuery` lê `observer.getCurrentResult()`, que o `setQueryData` atualiza síncrono (só a notificação dos listeners é agendada). Quando a árvore remonta, o `user` já é B | D4; `qc/query.js` `dispatch` → `onQueryUpdate` |
| Ordem no caminho do `buscarSessao` (notifica dentro do `queryFn`) | ✅ a notificação agenda o render (Scheduler, macrotask); o `data` = B é gravado na cadeia de microtasks que resolve o `queryFn`, antes desse render. Os filhos remontam já sob B | `sessao.ts:113-124` |
| `me` em voo quando a mensagem chega | ✅ o `me` saiu com a época E; a mensagem sobe para E+1 e grava B; a resposta volta, o interceptor rejeita com `RespostaDeOutraSessao`, a query vai a `error` e o `data` B fica (`retry: false`) | `api.ts:62-75`; `qc/query.js:375-389` |
| Pingue-pongue / StrictMode | ✅ só `aplicarSessao` transmite; `receberDeOutraAba` usa `trocarSessao`. O duplo mount assina, remove e assina de novo o mesmo objeto de canal | D2, D6 |
| Mensagens em sequência (B depois C) | ✅ cada uma compara com o `AUTH_ME` corrente e troca de novo | D3 |
| Aba em `/login`, `/onboarding`, `/confirmar-cadastro` | ✅ recebendo `null` com `null` em cache: nada. Recebendo um usuário: troca, remonta, e `SomenteDeslogado` manda para `/`. O `BrowserRouter` está **dentro** do `Fragment key` (`main.tsx:21`, `routes.tsx:54`), então remonta lendo `window.location` já sem o `?token=` (`ConfirmarCadastroPage.tsx:40`): o token **não** é reenviado | `routes.tsx:41-50,86-93` |
| Nenhum consumidor lê `tenant` do `useAuth` | ✅ os seis usos são `user`, `sair`, `entrar`, `estabelecerSessao`, `carregando` | `AppLayout.tsx:57`, `CardEstabelecimento.tsx:37`, `ConfirmarCadastroPage.tsx:25`, `LoginPage.tsx:13`, `routes.tsx:27,42` |
| Nome do WhatsApp vem do cache, não do contexto | ✅ `useEstabelecimento` é query (`["estabelecimento"]`), descartada na troca | `ReservaDetalheSheet.tsx:28-30`; `useEstabelecimento.ts:4-15` |
| Cor do tenant (white-label) não sobrevive | ✅ `TemaPainel` está no `AppLayout`, abaixo do `Fragment key`, e limpa as vars no desmonte | `TemaPainel.tsx:16-26`; `AppLayout.tsx:67` |
| Mensagem com forma válida passa no zod | ✅ as fixtures usam UUID v4 válido, e `UserPublic` é `z.object` com `id: uuid` | `contracts/src/core/index.ts:188-194`; `sessao.spec.ts:18-29` |
| `GET /auth/me` a cada foco não consome o limitador do login | ✅ `/me` só tem `ensureAuthenticated`; o `authRateLimiter` é do `POST /login` | `apps/api/src/core/auth/routes.ts:42,98` |
| G7a–d não quebram G1–G6 | ✅ G1 remove **um** `import {…} from "../lib/sessao"` e **uma** `queryKey: AUTH_ME`, e o plano não põe `AUTH_ME` em outro lugar do `AuthContext`. G3 continua casando `aplicarSessao(` e `queryFn: () => buscarSessao(`. G4 proíbe `invalidateQueries(`/`refetchQueries(`/`.refetch(`, e `refetchOnWindowFocus` é **opção**, não chamada | `sessao.gate.spec.ts:80-91,109-119,140-144` |
| Testes com `BroadcastChannel` real são viáveis no vitest | ✅ ambiente `node` (não há `vitest.config` nem `test` no `vite.config.ts`), `BroadcastChannel` global. Pool `forks` (padrão do vitest 2): cada arquivo roda em processo próprio, então o canal **não** cruza arquivos de teste em paralelo | `vite.config.ts`; experimento |
| Produto — resolve o #74 | ✅ o item pede exatamente isto: alguém refazer/aplicar a sessão quando ela muda em outra aba, passando por `lib/sessao.ts` | `specs/system/roadmap.md:749-758` |

## Achados

### 1. [ajuste] T21 e a segunda metade do T23 afirmam uma **ausência** de evento assíncrono e podem ficar verdes à toa

A entrega do `BroadcastChannel` no Node é assíncrona (macrotask). No experimento, o `postMessage` volta, os microtasks rodam, e só depois o outro objeto recebe. "O canal espião não recebe nada" (T21) e "depois da remoção, uma nova mensagem não muda nada" (T23) passam **mesmo com a implementação errada** se o `expect` rodar antes da entrega. É o tipo de teste que a mutação local pedida no `tasks.md:20-22` não pega, porque a mutação também passaria.

**Correção:** fixar no plano uma sincronização determinística. Por exemplo, depois do passo que não deve transmitir, postar uma **sentinela** de um terceiro canal e aguardar a sentinela no espião: se a primeira coisa que o espião recebe é a sentinela, nada foi transmitido antes. No T23, aguardar a entrega da mensagem pós-remoção num canal espião aberto antes do post, e só então afirmar que `qc1` não mudou. Acrescentar ao `tasks.md` que a mutação local do T21 (trocar `trocarSessao` por `aplicarSessao`) **tem de** deixar o teste vermelho.

### 2. [ajuste] O D3 não diz qual objeto é gravado: o `dado` cru ou a saída do `safeParse`

`plan.md:39` compara `dado.user?.id`, e `plan.md:41` fala em "a mesma troca". `UserPublic` é `z.object` não estrito (`contracts/src/core/index.ts:188-193`): o `safeParse` **remove** chaves desconhecidas, mas o `dado` original continua com elas. Gravar `dado.user` põe no `AUTH_ME` o que veio no canal, inclusive campos que o zod não validou. É same-origin, mas a C5 diz "validada por zod", e isso só vale para o que o zod devolve.

**Correção:** escrever no D3 que a comparação e a gravação usam `resultado.data.user`, nunca o `dado`. Acrescentar ao T16 um caso com uma chave extra no `user` e afirmar que ela **não** chega ao `AUTH_ME`.

### 3. [ajuste] C6 promete "toda troca de sessão remonta", mas o `buscarSessao` só sobe a época quando **já havia** usuário

`sessao.ts:119`: `if (atual && atual.id !== user.id)`. O caso `null → X` (a aba estava no `/login` porque recebeu o `null` do sair, a mensagem do login seguinte se perdeu, e o foco traz X) não sobe a época, não limpa e **não notifica**. É seguro: com `user` nulo o cache já foi limpo na saída, e fora do `Protegida` não há `confirm` aberto nem query de tenant. Mas o C6 e o T22 dizem "toda", e o T13c (`sessao.spec.ts:212`) trava justamente o contrário.

O `receberDeOutraAba`, por outro lado, trata `undefined` (o `me` ainda carregando) como `null` e **troca**. Os dois caminhos passam a ter regras diferentes para o mesmo estado.

**Correção:** reescrever o C6 como "toda subida de época remonta" e registrar no D4 que `null → X` pelo `buscarSessao` não é troca, com o porquê. No T22, afirmar explicitamente que o `buscarSessao` com `null`/`undefined` em cache **não** notifica, para a regra ficar travada e não virar surpresa.

### 4. [ajuste] A higiene dos testes precisa estar no `tasks.md`, não só a função

O plano cria `_fecharCanalParaTeste`, mas o `tasks.md` não diz onde chamá-la. Sem um `afterEach` que feche o canal **e** esvazie o conjunto de ouvintes de `ouvirTrocaDeSessao`, um teste que esqueça de chamar a remoção contamina os seguintes: o `escutarOutrasAbas` de um teste continua ouvindo no próximo, e um ouvinte esquecido conta disparos do T22 de outro teste. O `api.sessao.spec.ts` (`:112,125,144,184`) também passa a abrir o canal, porque chama `aplicarSessao`.

**Correção:** no `tasks.md`, exigir `afterEach(_fecharCanalParaTeste)` em `sessao.spec.ts` e fazer a mesma função (ou `_reiniciarEpocaParaTeste`) esvaziar os ouvintes. O G6 ampliado já cobre o uso fora de spec.

### 5. [nota] A justificativa do D6 ("um canal aberto segura o worker") não vale para o vitest do painel

Em Node puro, um `BroadcastChannel` aberto prende o processo, mesmo sem ouvinte (experimento: `timeout` matou o processo, exit 124). No vitest 2.1.9 com pool `forks`, um spec que abre dois canais e **nunca** fecha terminou em 2,3 s com exit 0. A função continua útil pelo isolamento entre testes (achado 4), então basta corrigir o porquê no D6. Não é premissa da tabela, e não muda nada no desenho.

### 6. [nota] Janela residual inerente: entre o `Set-Cookie` na aba 2 e a entrega na aba 1

O cookie muda quando a resposta do login chega à aba 2. A mensagem sai depois que o JS da aba 2 processa essa resposta e leva alguns milissegundos de IPC até a aba 1. Nessa janela, uma requisição da aba 1 **sai com o cookie de B**. Uma query que volte antes da mensagem entra no cache e é limpa em seguida. Uma **mutação** disparada nesse intervalo executa no tenant de B, com a decisão tomada olhando A. A api isola por `req.user`, e um id de A dá `404` no tenant de B, mas uma criação (sem id de A) passaria.

É irredutível do lado do cliente enquanto o cookie for compartilhado, e é ordens de grandeza menor que o R1. A spec diz no problema (item 5) que as mutações "gravam no tenant de B", e o C2 promete só a parte das respostas, que se sustenta.

**Correção:** acrescentar um **R4** à spec, dizendo que o canal reduz a janela das mutações de "indefinida" para "o tempo de entrega da mensagem", e não a zera.

### 7. [nota] Três ou mais abas: a ordem das mensagens pode divergir da ordem dos cookies

A aba 2 entra como B, e a aba 3 entra como C quase ao mesmo tempo. O último `Set-Cookie` é C, mas a aba 3 pode transmitir antes da aba 2. A aba 1 termina em B sob o cookie C. Isso é da classe do R3, e já existia antes (a própria aba 2 acreditaria em B). O foco reconcilia. Vale uma linha no R3.

### 8. [nota] Confirmação de cadastro em voo descartada por uma troca vinda de outra aba

A aba X está em `/confirmar-cadastro` com o `POST` em voo, e a aba Y entra como B. X sobe a época e descarta a resposta. A conta C **foi criada**, o navegador aplicou o `Set-Cookie` de C, e as duas abas acreditam em B até o próximo foco. O token não é reenviado (o `BrowserRouter` remonta lendo a URL já limpa, e `SomenteDeslogado` redireciona antes). É raro e se corrige no foco. Basta registrar junto do achado 7.

### 9. [nota] `/suspenso` fica fora do `Protegida` e continua na tela depois da troca

A aba 1 está em `/suspenso` como A (suspenso), e a aba 2 entra como B. A aba 1 troca para B, remonta e **continua** mostrando "Este estabelecimento está suspenso" (`SuspensoPage.tsx`, estática, sem saída), porque a rota não depende de `user` (`routes.tsx:116`). Não vaza dado de A: é texto fixo. Mas B lê um aviso que não é dele. Opcional: não mexer agora e registrar no roadmap.

### 10. [nota] O `ToastProvider` está **acima** do `AuthProvider`

`main.tsx:18-24`: um toast de A (ex.: um `mensagemErro` do servidor) sobrevive até 3,8 s (`ToastContext.tsx:47`) na tela de B. Isso já existia na troca na mesma aba (0014). Os toasts com interpolação do painel não levam dado de tenant (`DisponibilidadePage.tsx:222-240`, `ConfigPage.tsx:162`), mas a mensagem de erro do servidor pode levar. Fica como nota, fora de escopo.

### 11. [nota] G7d é textual. Sugestão de forma

Implementável. Uma forma robusta é afirmar que `setGeracao(` aparece **exatamente uma vez** no `AuthContext` sem comentários, e que essa ocorrência está dentro do argumento de `ouvirTrocaDeSessao(`. O plano já diz que a garantia real é o T22.

### 12. [nota] Versões diferentes do painel em abas diferentes (depois de um deploy)

Se o `UserPublic` mudar de forma entre versões, o zod da aba antiga rejeita a mensagem da nova (C5), sem aviso, e só o foco sincroniza. É aceitável. Registrar no R3 ou no D1.

### 13. [nota] Citações

`focusManager.js:10` → o `addEventListener("visibilitychange")` fica na linha **12**. As demais citações conferem: `sessao.ts:60,113-124`, `AuthContext.tsx:39,49,62,77,95`, `api.ts:62-75`, `sessao.gate.spec.ts:147-164`, `ReservaDetalheSheet.tsx:30`, `contracts/src/core/index.ts:188-194`.

## Dimensões

- **Produto:** resolve o #74 nos dois cenários do item (sair em outra aba; entrar como outro). ✅
- **Direção cross-app:** só `painel`. `UserPublic` é reusado de `contracts`, e o schema da mensagem fica local porque não cruza a borda do servidor. Coerente com a regra "não redeclare". ✅
- **Invariante 1:** garantida no caminho do canal (troca síncrona num task + época + limpeza + remonte) e no do foco (`buscarSessao` + notificação), com a janela residual do achado 6. ✅ (com o R4 declarado)
- **Invariante 2:** não muda. A `["assinatura"]` de A é descartada na troca. ✅
- **Invariante 3:** N/A (privada). O canal é same-origin e a mensagem passa por zod, com a ressalva do achado 2. ✅
- **Padrões (`apps/painel/CLAUDE.md`):** PT-BR, zod, TanStack Query, sem redeclarar contrato. ✅
- **Escopo:** o que ficou de fora (#65, #75, admin) está declarado. Os achados 7–10 são candidatos a registro, não a expansão.
- **tasks ↔ plano:** alinhados, com a falta do achado 4 (higiene dos testes) e a sincronização do achado 1.
- **Rollback:** reverter `sessao.ts` e `AuthContext.tsx` volta à 0014 íntegra. ✅

## Para virar GO

Aplicar os ajustes 1–4 no `plan.md`/`tasks.md` (e o R4 do achado 6 na `spec.md`). As notas podem ir para o roadmap ou ficar registradas aqui.
