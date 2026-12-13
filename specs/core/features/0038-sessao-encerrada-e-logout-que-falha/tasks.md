# Tarefas — [0038] Sessão encerrada explicada e logout que falha, no painel

> Branch `feat/0038-sessao-encerrada-e-logout-que-falha`, a partir de `staging` (não existe
> `sprint-NN`; a `agendamento/0041` ainda não está em `staging` e não é dependência).

## contracts (@aurea/contracts)
Nenhuma tarefa.

## api
Nenhuma tarefa.

## painel
- [x] **T1** — `lib/sessao401.ts`: `CODIGOS_SESSAO_ENCERRADA`, `motivoDo401`, `TEXTO_MOTIVO_SAIDA`,
  `MENSAGEM_SAIR_FALHOU`. Aceite: `sessao401.spec.ts` cobre os dois codes, `INVALID_CREDENTIALS`,
  code ausente, status ≠ 401 com code da lista, status ausente.
- [x] **T2** — `lib/sessao.ts`: motivo (`motivoDaSaida`, `esquecerMotivoDaSaida`,
  `_reiniciarMotivoParaTeste`); `buscarSessao` grava o motivo (D2); `trocarSessao` zera;
  `reconciliarComServidor` (renomeia o corpo de `sessaoDivergente`) + `sessaoTalvezEncerrada`;
  `encerrarSessao` (D4). Aceite: T3–T6. Invariante: isolamento (a troca só por `subirEpoca`).
- [x] **T3** — `lib/api.ts` + `lib/api/auth.ts`: `ROTA_ME`; ramo do `401` no 2º interceptor com as
  três travas (allowlist, não-`me`, usuário na tela). Aceite: `sessaoEncerrada.spec.ts`.
- [x] **T4** — `lib/erros.ts`: `mensagemErro` leigo para os dois codes (CA7). Aceite: teste.
- [x] **T5** — `AuthContext.sair` → `encerrarSessao`; `AppLayout` com `saindo` e toast de D-P2;
  `LoginPage` com o aviso capturado no mount (A1/A2); `RedefinirSenhaPage` esquece o motivo. Aceite: typecheck + gates.
- [x] **T6** — Testes (`sessaoEncerrada.spec.ts`, `api` real, adapter falso, `QueryObserver` com o
  `queryFn` de produção):
  - T6a `401 SESSAO_REVOGADA` numa rota + `me` `401 SESSAO_REVOGADA` ⇒ `AUTH_ME` `null`, época
    subiu, cache limpo, motivo `revogada` (CA1, CA2);
  - T6b `401 SESSAO_REVOGADA` numa rota + `me` `200` com o mesmo usuário ⇒ nada muda (CA5);
  - T6c `401` do próprio `me` ⇒ uma chamada só ao `me`, sem laço (CA6);
  - T6d `401 INVALID_CREDENTIALS` ⇒ nenhum `me` (CA4); sem usuário na tela ⇒ nenhum `me`;
  - T6e rajada de N `401` ⇒ no máximo 2 `me`; com usuário na tela, o motivo `expirada` sobrevive ao
    `me` extra que acha `atual === null` (A1);
  - T6f motivo `expirada` só com usuário resolvido; `revogada` também sem (F5); `trocarSessao` e
    `esquecerMotivoDaSaida` zeram (CA3);
  - T6g `encerrarSessao`: sucesso ⇒ `null` + transmite (CA9); rede ⇒ `"falhou"`, `AUTH_ME`, época e
    cache intactos, nada transmitido (CA8); `500` ⇒ `"falhou"`; época nova no meio ⇒
    `"outra-sessao"`, sem `null` aplicado nem transmitido, `me` revalidado (CA10); falha de rede
    que volta numa época nova ⇒ `"outra-sessao"`, nunca `"falhou"` (guard); `"saiu"` zera o motivo
    (A6);
  - T6h `mensagemErro` dos dois codes (CA7).
- [x] **T7** — `sessao.gate.spec.ts`, **G9**: (a) o ramo do `401` em `api.ts` usa `motivoDo401`,
  exclui `ROTA_ME` e chama `sessaoTalvezEncerrada`; (b) `me()` usa `ROTA_ME`; (c) o `AuthContext`
  não tem `finally` no `sair` e usa `encerrarSessao`; (d) o motivo só é escrito em `lib/sessao.ts`;
  (e) em `encerrarSessao`, `aplicarSessao` só depois do `await logout()`, fora de `catch`/`finally`
  (guard); e `_reiniciarMotivoParaTeste` entra no `it.each` do G6 (A5).
- [x] **T8** — Docs: roadmap (#65, #75 ✅, fatia 1e ✅, Trilha 1 fechada), `CLAUDE.md` do painel se
  houver seção de sessão, comentário do `retry.ts`/`ensureAuthenticated` que cita o #65.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/painel typecheck` e `lint` sem erros
- [x] `pnpm --filter @aurea/painel test` verde (25 arquivos, 393 testes; o T6c verificado por mutação)
- [x] Fluxo manual no browser (Augusto, 2026-11-10): trocar a senha no celular → foco no computador → login com
  o aviso; clicar numa ação com a sessão revogada → login com o aviso; Sair com a api fora → toast e
  continua logado; Sair com a api de volta → login sem aviso.
