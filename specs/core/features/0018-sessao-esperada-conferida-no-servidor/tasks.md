# Tarefas — [0018] O servidor confere a sessão em que a aba acredita

> Branch `feat/0018-sessao-esperada-conferida-no-servidor` a partir de `staging` (não existe
> `sprint-NN`).

## contracts
- [x] Criar a branch a partir de `staging`.
- [x] `src/core/sessaoEsperada.ts` com `HEADER_SESSAO_ESPERADA = "x-aurea-sessao"` e
      `CODIGO_SESSAO_DIVERGENTE = "SESSAO_DIVERGENTE"`, docstring com o porquê (D1); reexport em
      `src/core/index.ts`. Buildar o pacote. Critério: `pnpm --filter @aurea/contracts build`.

## api
- [x] `ensureAuthenticated.ts`: núcleo `autenticar(req)` (o comportamento de hoje, intacto),
      `conferirSessaoEsperada` (só `undefined` é ausência; qualquer outro valor diferente de
      `req.user.id` é `409 SESSAO_DIVERGENTE`), `ensureAuthenticated` = os dois e
      `ensureAuthenticatedSemSessaoEsperada` = só o núcleo. Docstring: D2/D3, a mensagem leiga, o
      header nunca resolve nada. Invariante: isolamento.
- [x] `core/auth/routes.ts`: `/me` passa a usar `ensureAuthenticatedSemSessaoEsperada`, com o
      comentário do porquê (porta de reconciliação, C4).
- [x] `ensureAuthenticated.spec.ts`: `fakeReq` responde por **nome** de header (`authorization`,
      `x-aurea-sessao`); U1–U6. Critério: os testes atuais continuam verdes sem mudar asserção.
- [x] `src/shared/http/sessaoEsperada.http.spec.ts`: H1–H14 pelo `createApp()` real, com o
      `SESSAO`/`usuarioDaSessao` de `shared/testing/sessao.ts`. A mutação do núcleo é
      `PUT /estabelecimento/nome`. Cada `409` confere que o handler, o `withTenant` e a leitura de
      assinatura não rodaram (mocks do prisma não chamados). Invariantes: 1 e 2.
- [x] `src/shared/http/sessaoEsperada.gate.spec.ts`: G-api1 e G-api2 **pela pilha do
      `createApp()`** (handles das camadas), não por regex.
- [x] Conferir, mutando localmente, que H2 e H4 falham se o `ensureAuthenticated` deixar de
      conferir, e que H7 falha se o `/me` voltar ao `ensureAuthenticated`.
- [x] `pnpm --filter @aurea/api test` (suíte inteira verde: C3), `typecheck` e lint sem erro novo.

## painel
- [x] `lib/sessao.ts`: `registrarSessaoNaTela(id, epocaDaArvore)` (ignora época velha) /
      `sessaoNaTela()` (a crença é a árvore montada da época atual, D4), `vincularAoServidor(qc)` com desvinculação **condicional** (AJ-2),
      `sessaoDivergente()` (`refetchQueries` do `AUTH_ME` com `cancelRefetch: false`, mais **um**
      `me` extra quando havia um em voo, com a flag `reconciliacaoAgendada`, F3),
      `_reiniciarSessaoNaTelaParaTeste()` e `_desvincularParaTeste()`. Docstring do topo: a quinta
      defesa, e o aviso de R4–R6 passa a apontar para a 0018. Invariante: isolamento.
- [x] `lib/api.ts`: no interceptor de requisição, `id = sessaoNaTela()` e `id ? set : delete` do
      header (sempre sobrescreve); no segundo interceptor de resposta, o ramo `409` +
      `SESSAO_DIVERGENTE` → `sessaoDivergente()`, e o erro segue rejeitado.
- [x] `contexts/AuthContext.tsx`: o ouvinte passa a `setGeracao(epocaAtual())`;
      `<SessaoNaTela id={user?.id ?? null} epoca={geracao} />` (só um
      `useLayoutEffect(() => registrarSessaoNaTela(id, epoca), [id, epoca])`) como **primeiro**
      filho do `<Fragment key={geracao}>`; `useEffect(() => vincularAoServidor(queryClient), [queryClient])`.
- [x] `lib/sessaoEsperada.spec.ts` (arquivo próprio, em vez do `api.sessao.spec.ts`): P1–P12, P4b
      e P10b (o `me` que volta `401` leva ao `null`). P6–P10 com um `QueryObserver` inscrito em `AUTH_ME`
      (`queryFn: () => buscarSessao(qc, meFalso)`); P8/P9 com o `me` adiado. `afterEach` com
      `_desvincularParaTeste` e `_reiniciarSessaoNaTelaParaTeste`.
- [x] `sessao.gate.spec.ts`: G8 (G-p1–G-p5) e as duas funções de teste no G6.
- [x] Conferir, mutando localmente, que P4 falha se o carimbo ler `AUTH_ME`, que P4b falha sem a guarda de época, que P6 falha sem o
      ramo do `409`, que P9 falha sem o `me` extra e que P11 falha com a desvinculação
      incondicional.
- [x] `pnpm --filter painel test`, `typecheck`, lint e `build`.

## docs
- [x] `specs/system/invariantes.md`: na invariante 1, a conferência da sessão esperada no
      `ensureAuthenticated` e a isenção única do `/me`.
- [x] `specs/system/roadmap.md`: #79 → ✅ (spec `core/0018`); os resíduos das validações a partir
      do **#102** (conferir `git branch --no-merged staging` antes), incluindo o logout de outra
      sessão (spec, "Fora") e a mutação pausada offline (R5).
- [x] `spec.md` → `em implementação` no início. Teste funcional validado pelo Augusto; mergeada em `staging` em 2026-09-24.

## Definition of Done
- Testes de api e painel verdes; typecheck e lint sem erro novo; build do painel.
- Nenhuma rota privada nova sem `ensureAuthenticated`; a variante isenta só no `/me`.
- Teste funcional (Augusto): duas abas, A e B, mutação na aba "velha" → toast neutro, a aba vira B,
  e nada de A gravado em B.
