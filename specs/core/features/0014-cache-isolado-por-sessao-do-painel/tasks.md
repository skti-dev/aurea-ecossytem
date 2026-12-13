# Tarefas — [0014] Cache do painel isolado por sessão

> Branch `feat/0014-cache-isolado-por-sessao-do-painel` a partir de `staging` (não existe `sprint-NN`).
> Revisão 2: incorpora o NO-GO da primeira rodada (época de sessão).

## contracts / api / agendar
Nenhuma.

## painel
- [x] Criar a branch `feat/0014-cache-isolado-por-sessao-do-painel` a partir de `staging`.
- [x] `src/lib/sessao.ts`: `AUTH_ME`, `RespostaDeOutraSessao`, `ehRespostaDeOutraSessao`,
      `epocaAtual`, `limparDadosDaSessao`, `aplicarSessao` (época++ → limpa → grava). Critério:
      compara por hash e limpa o `MutationCache`. Invariante: isolamento.
- [x] `src/lib/sessao.spec.ts` com T1–T8. Critério: verde. Conferir mutando localmente que o T5
      falha com `qc.clear()`.
- [x] `src/lib/api.ts`: interceptores de época (request carimba; response rejeita nos dois
      caminhos), registrados **antes** do de `402`/`404`, com a decisão numa função pura exportada.
      Invariante: isolamento.
- [x] `src/lib/retry.ts`: `erroPermanente` reconhece `RespostaDeOutraSessao` antes da regra por
      status, e há caso novo em `retry.spec.ts`.
- [x] `src/lib/api.sessao.spec.ts` com T9–T12. Critério: verde. Conferir que o T12 falha com os
      interceptores removidos.
- [x] `src/contexts/AuthContext.tsx`: `estabelecerSessao`/`sair` via `aplicarSessao`. Critério:
      nenhum `setQueryData` no arquivo.
- [x] `buscarSessao` em `lib/sessao.ts` como `queryFn` do `meQuery` + T13 (D8).
- [x] `AuthProvider` com `geracao` e `<Fragment key>` em volta dos filhos (D7) + G5.
- [x] `src/routes.tsx:80-81`: corrigir o comentário velho do onboarding (achado A5 da crítica).
- [x] `src/sessao.gate.spec.ts` com G1–G6. Critério: verde. Conferir que falha com um
      `setQueryData(AUTH_ME, …)` recolocado no `AuthContext` e com o interceptor de época movido
      para depois do de `402`.
- [x] `specs/system/roadmap.md`: #66 ✅ com ponteiro para esta spec. Itens novos: **troca de
      sessão em outra aba** (com o cenário do WhatsApp com o nome de A) e **logout que falha
      deixa o cookie de A**.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/painel typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/painel test` verde
- [x] `pnpm --filter @aurea/painel build` verde
- [~] `@aurea/api test`: não se aplica (api intocada)
- [x] Fluxo manual (Augusto): sair como A e entrar como B em menos de 5 minutos. Serviços, Agenda,
      a cor e o paywall não mostram nada de A. Opcional: sair durante o upload de um logo, entrar
      como B, e a cor de B não muda. Duplo clique em Entrar/Sair: no máximo um toast neutro (R2-4)
