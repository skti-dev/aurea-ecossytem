# Tarefas — [0021] Trocar a senha estando logado e aviso "sua senha foi alterada"

> Branch `feat/0021-trocar-senha-e-aviso-de-senha-alterada` a partir de `staging` (não existe
> `sprint-NN`; memória "branch de integração"). Sem push.

## contracts (@aurea/contracts)
- [x] T1 — `core/trocaSenha.ts`: constantes (`MAX_FALHAS_TROCA_SENHA`, `MINUTOS_JANELA_TROCA_SENHA`),
  códigos de erro, `TrocarSenhaCampos` e `TrocarSenhaInput` (`.strict()`), export no `core/index.ts`
  — aceite: `trocaSenha.spec.ts` verde (strict recusa `userId`; `senhaAtual` legada curta aceita;
  confirmação divergente; nova fraca recusada); `pnpm --filter @aurea/contracts build`.

## api
- [x] T2 — `ORCAMENTO_AVISO_SENHA` em `EnviarEmailService.ts` + docstring da terceira exceção —
  aceite: teste "esgotar o orçamento do core não cala o aviso" — invariante: superfície (anti-abuso).
- [x] T3 — `montarEmailSenhaAlterada.ts` (puro) + spec — aceite: duas variações; link
  `/esqueci-senha` sem parâmetro; `nome` escapado; sem horário, sem destino, sem nome do
  estabelecimento no assunto.
- [x] T4 — `AvisarSenhaAlteradaService.execute(): void` (corpo inteiro protegido, `.catch` dentro do
  serviço — A3) — aceite: canal que rejeita **e** montador que lança não propagam.
- [x] T5 — aviso no `RedefinirSenhaService` depois do `$transaction` + casos novos em
  `senha.http.spec.ts` — aceite: aviso `via: "redefinicao"`; resposta `200 {}` sem `Set-Cookie`
  também com canal travado/rejeitando/montador lançando; casos de sucesso existentes esperam o envio
  (`vi.waitFor` — CR5); token inválido não avisa — invariante: superfície (0007 intacta).
- [x] T6 — `trocarSenhaRateLimiter` (chave `req.user.id`, fallback IP, 10/15 min) em `authRateLimiter.ts`
  — aceite: um usuário não trava outro do mesmo IP (A1).
- [x] T7 — `TrocarSenhaService` (plano §2: igual à atual digitada e contexto ANTES do teto e do
  `bcrypt` — A2/CR1; teto reservado antes do `bcrypt` com a mensagem que aponta o Esqueci minha senha;
  `devolver` no acerto; `updateMany` condicional, token novo, aviso `via: "troca"`) — invariante:
  isolamento (`{ id, tenantId }` do servidor).
- [x] T8 — rota `POST /auth/senha/trocar` (`ensureAuthenticated → withTenant → limiter`) +
  comentário do topo de `routes.ts` — invariante: isolamento + entitlement (fora do portão, declarado).
- [x] T9 — `trocaSenha.http.spec.ts` com a lista do plano §Testes (401/404/409 sessão, strict,
  senha errada, teto por usuário com spy no `bcrypt` (inclusive senha certa na 6ª) e rajada paralela, teto de
  requisições por usuário, oráculo fechado (igual/contexto com a atual certa e errada, sem `compare`),
  montador do aviso lançando,
  sucesso com `Set-Cookie` e `where` exato, cookie novo passa e antigo recebe `SESSAO_REVOGADA`,
  corrida 409, aviso para o e-mail da linha, canal rejeitando, senhas fora de log).
- [x] T10 — `senhaAlterada.gate.spec.ts` (G1 lista FECHADA de quem menciona `senhaHash` em `src/`, e os que trocam senha de `User` avisam — CR4/A7; G2 render só no
  serviço; G3 cadeia da rota por identidade, via `rotasDe`, sem `ensureEntitlement`; anti-vacuidade).
- [x] T11 — `pnpm --filter @aurea/api test` + typecheck + lint verdes.

## painel
- [x] T12 — `lib/trocaSenha.ts` (`campoDoErroTrocaSenha`) + spec.
- [x] T13 — `trocarSenha` em `lib/api/senha.ts`.
- [x] T14 — `hooks/useTrocarSenha.ts` + `CardSenha.tsx` (form, `MedidorSenha` com contexto via `useAuth().user` +
  `useEstabelecimento()`, ações à direita, toasts, `setError` no campo; **sem** `aplicarSessao`/cache)
  — aceite: `sessao.gate.spec.ts` e `estabelecimento.gate.spec.ts` verdes.
- [x] T15 — `ContaPage.tsx` + rota `conta` fora do `ExigeAssinatura` + botão "Conta" no cabeçalho
  (`UserRound`, nome no `sm:inline`, ativo em `primaria-*`; conferir em 375 px — CR8).
- [x] T16 — `pnpm --filter @aurea/painel typecheck`, lint, test verdes.

## docs
- [x] T17 — roadmap (#41/#42 ✅, seção AI #145–#148, notas no #65 e #78), `invariantes.md`,
  `glossario.md`, `context-map.md`; notas de implementação no `plan.md`.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual (Augusto, no browser, 2026-10-05): trocar a senha em `/conta`, seguir logado, ver o outro
  navegador cair, receber o aviso; redefinir pela 0007 e receber o aviso
