# Tarefas — [0030] Login do assinante normaliza o e-mail

> Branch `fix/0030-login-normaliza-o-email` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] **T1.** `LoginInput.email` → `z.string().trim().toLowerCase().email()`; docstring cita a 0030 — critério:
  `pnpm --filter @aurea/contracts build` e typecheck verdes.
- [x] **T2.** `core/login.spec.ts`: `"  Dono@X.Co "` → `"dono@x.co"`; `"   "` e `"nao-e-email"` recusados; `senha`
  intocada (sem trim); fixa o alargamento do `toLowerCase` antes do `email()`: `"Krina@x.co"` (sinal Kelvin) aceito
  como `"karina@x.co"`, `"​dono@x.co"` recusado (G2 do guard; uma linha no docstring) — critério: spec verde.

## api
- [x] **T3.** `core/auth/loginNormalizaEmail.http.spec.ts`: E1 (`Dono@X.co` → 200 + cookie), E2 (espaços), E3
  (`findUnique` recebe `{ email: "dono@x.co" }`), E5 (inexistente/suspenso/senha errada com maiúscula → 401 idêntico),
  E6 (`"   "` e `"nao-e-email"` → `400 VALIDATION_ERROR`) — invariante: superfície — critério: spec verde **depois de**
  `pnpm --filter @aurea/contracts build` (a api lê o `dist`; sem o build, o E1 dá 401).
- [x] **T3b.** Grafias diferentes gastam o MESMO contador de rede: tentativas alternando `Dono@X.co`, `dono@x.co` e
  `"  DONO@x.co "` da mesma rede até o teto do `authRateLimiter`, e a seguinte dá `429` (no
  `limitadoresAnonimos.http.spec.ts` se o arranjo da T3 não montar os limitadores) — invariante: superfície (G3).
- [x] **T4.** Suítes da 0028 (`loginSemOraculo.http.spec.ts`, `senhaSemOraculo.gate.spec.ts`,
  `AutenticarAssinanteService.spec.ts`) verdes **sem edição** — critério: E4.

## docs
- [x] **T5.** Roadmap #200 ▶ → ✅ ao mergear; nota em `invariantes.md` (superfície: login normaliza no contrato)
  — critério: diff de docs.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` verde (141 arquivos, 2440 testes; contracts 491)
- [ ] **Bloqueio do deploy (R1, G1) — dono: Augusto** (o `/db-query` só vê o banco local). No banco de produção, as duas
  têm de dar 0: `SELECT count(*) FROM users WHERE email <> lower(btrim(email))` e
  `SELECT lower(btrim(email)), count(*) FROM users GROUP BY 1 HAVING count(*) > 1`. Mais que 0 ⇒ não fazer o deploy;
  normalizar os dados vira outra spec
- [x] `pnpm --filter @aurea/contracts build` rodado (ou `dev:libs` ativo) antes do teste no browser, senão o painel usa o
  `dist` velho e o E7 não fica provado no cliente
- [x] Fluxo manual no painel (Augusto): `Owner@Demo.Local` / `demo1234` entra
