# Tarefas — [0028] Login sem oráculo de tempo

> Branch `fix/0028-login-sem-oraculo-de-tempo` a partir de `staging` (não existe `sprint-NN` — memória
> "branch de integração").

## api

- [x] **T1 — `shared/infra/cripto/senha.ts`** com `BCRYPT_CUSTO`, `hashFicticio()` memoizado (limpa na rejeição) e
  `preaquecerHashFicticio()`; `senha.spec.ts` — aceite: E4 (custo lido do hash, formato, memoização com `bcrypt.hash`
  uma vez via `vi.resetModules`, `compare` falso para `""`/qualquer/longa, rejeição não memorizada) — invariante:
  superfície.
- [x] **T2 — `BCRYPT_CUSTO` único** em `IniciarCadastroService`, `RedefinirSenhaService`, `TrocarSenhaService` (apaga a
  constante local, importa) — aceite: typecheck e testes desses serviços verdes sem mudar asserção.
- [x] **T3 — Assinante** (D2/D2a/D3): sem `include`, tenant lido sempre (`TENANT_INEXISTENTE`), `compare` sempre, um
  desvio só; fakes do Prisma dos HTTP que passam pelo login ganham `tenant.findUnique` (fixture, não asserção); `AutenticarAssinanteService.spec.ts` ganha os
  espiões de E1 (inexistente contra o fictício, suspenso, tenant não encontrado — defensivo —, senha errada, senha certa +
  suspenso) e, no ramo do fictício, o custo e o formato do hash comparado — aceite: E1 — invariante: superfície, isolamento (token só no caminho feliz).
- [x] **T4 — Admin** (D2/D3/D5): `compare` sempre, um `registrar` só; novo `AutenticarAdminService.spec.ts` com E1
  (inexistente, inativo, senha errada, senha certa + inativo sem desafio nem `update`) e E3 (uma auditoria por
  tentativa, `adminId` null/id como hoje) — invariante: superfície.
- [x] **T5 — Boot**: `preaquecerHashFicticio()` em `server.ts` — aceite: E5 (no gate do T7).
- [x] **T6 — HTTP** `core/auth/loginSemOraculo.http.spec.ts`: os três ramos de cada login, com hashes reais de custo 10
  ⇒ status, corpo e cabeçalhos iguais (fora `RateLimit*`/`Date`/`ETag` se houver), sem `Set-Cookie` — aceite: E2.
- [x] **T7 — Gate** `core/auth/senhaSemOraculo.gate.spec.ts` — aceite: E6 (i)–(iv) + E5; cada asserção vista vermelha
  uma vez (mutação manual: um `throw` antes do `compare`, um `BCRYPT_CUSTO` local, literal no seed ≠ 10).
- [x] **T8 — Suíte, typecheck, lint** — aceite: E7, `pnpm --filter @aurea/api test` verde, `typecheck`/`lint` sem erro
  novo.
- [x] **T9 — Medição real** (script no scratchpad, não commitado; transação desfeita) depois do conserto — aceite: E8, números nas
  notas.
- [x] **T10 — Docs**: `invariantes.md` §3, roadmap (#187 ▶ com a spec; seção AX #198–#200), `notas-implementacao.md`,
  status da spec.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros na api
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual: login do painel e do admin funcionam como antes (Augusto, no browser)
