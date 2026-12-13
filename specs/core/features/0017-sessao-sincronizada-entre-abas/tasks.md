# Tarefas — [0017] Sessão do painel sincronizada entre abas

> Branch `feat/0017-sessao-sincronizada-entre-abas` a partir de `staging` (não existe `sprint-NN`).

## contracts / api / agendar
Nenhuma.

## painel
- [x] Criar a branch `feat/0017-sessao-sincronizada-entre-abas` a partir de `staging`.
- [x] `src/lib/sessao.ts`: `subirEpoca` (época++ → limpa → notifica) como **única** subida de
      época; `buscarSessao` passa a usá-la. `ouvirTrocaDeSessao` devolve a remoção. Critério: T22.
      Invariante: isolamento.
- [x] `src/lib/sessao.ts`: canal lazy + `MensagemSessao` (zod sobre `UserPublic`) +
      `trocarSessao` (sem transmitir) + `aplicarSessao` (troca + transmite) +
      `receberDeOutraAba` (compara e grava **só** a saída do `safeParse`) + `escutarOutrasAbas` +
      `_fecharCanalParaTeste` + `_limparOuvintesParaTeste`. Sem `BroadcastChannel`
      no navegador, o canal é `null` e nada quebra. Critério: T14–T21, T23 e T24. Invariante:
      isolamento.
- [x] `buscarSessao`: `401` → troca para `null` (sobe a época só se havia usuário); qualquer outro
      erro é relançado (D5b). `receberDeOutraAba`: sem `data` em `AUTH_ME`, qualquer mensagem
      válida troca (AJ-2). `postMessage` em `try/catch`. Critério: T25, T26 e T26b.
- [x] Docstring do topo de `sessao.ts`: a quarta defesa (troca entre abas) e o porquê de gravar o
      `user` da mensagem em vez de refazer o `me` (D3).
- [x] `src/lib/sessao.spec.ts`: T14–T26b, com `afterEach` chamando `_fecharCanalParaTeste` e
      `_limparOuvintesParaTeste`. O `api.sessao.spec.ts` ganha o mesmo `afterEach`. Toda asserção
      de "nada chegou" (T21 e T23) espera uma mensagem-sentinela antes. Critério: verde. Conferir, mutando localmente, que o T21
      falha se `receberDeOutraAba` chamar `aplicarSessao`, e que o T22 falha se `buscarSessao`
      voltar a subir a época por conta própria.
- [x] `src/contexts/AuthContext.tsx`: `refetchOnWindowFocus: "always"` no `meQuery`; um
      `useEffect` para `escutarOutrasAbas(queryClient)` e outro para `ouvirTrocaDeSessao` (que faz
      `setTenant(null)` + `setGeracao`); `sair` e `estabelecerSessao` sem `setGeracao` próprio.
      Critério: typecheck, e G3/G5 da 0014 seguem verdes.
- [x] `src/sessao.gate.spec.ts`: G7a–G7d e o G6 ampliado. Critério: verde. Conferir que o G7a
      falha com um `new BroadcastChannel` fora de `sessao.ts`, e que o G7c falha sem o `"always"`.
- [x] Roadmap: marcar o #74 como feito, apontando para esta spec, e registrar nos #65/#75 o que
      mudou (o `401` do `me` agora leva ao `/login`; o logout que falha agora propaga o `/login`
      às outras abas). Abrir o item novo da **checagem no servidor da sessão esperada**
      (invariante 1, fecha R1/R4/R5, ver R6).

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/painel typecheck`, `lint` (se houver) e `build` sem novos erros
- [x] `pnpm --filter @aurea/painel test` verde
- [x] `pnpm --filter @aurea/api test` verde (não é tocada, mas a DoD pede)
- [x] Fluxo manual (Augusto): duas abas como A → sair na 2 → a 1 vai ao login; duas abas como
      A → sair e entrar como B na 2 → a 1 mostra B sem F5; a 2 entra como A de novo → a 1 não
      pisca.
