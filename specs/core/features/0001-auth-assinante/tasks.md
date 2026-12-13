# Tarefas — [0001] Autenticação do assinante

> Branch: `feat/core-0001-auth-assinante` (a partir da main).
> Estado final (2026-07-09): login e-mail+senha (e-mail único global), sessão por
> cookie httpOnly, paleta índigo/roxo. Google/SSO adiado.

## contracts (@aurea/contracts)
- [x] `UserPublic` em `src/core/index.ts`.
- [x] `LoginInput { email, senha }` (sem slug — e-mail único global).
- [x] `LoginResponse { user, tenant }` (token vai no cookie, fora do corpo).

## api
- [x] `core/auth/services/AutenticarAssinanteService.ts` (resolve usuário por e-mail
      único → carrega tenant (`include`) → exige ativo → `bcrypt.compare` → JWT
      `{sub,tenantId,role}`; 401 genérico).
- [x] `core/auth/http/authRateLimiter.ts` (rate-limit no login).
- [x] `core/auth/http/sessionCookie.ts` (set/clear do cookie httpOnly + `SameSite=Lax`,
      `Secure` por `COOKIE_SECURE`).
- [x] `core/auth/routes.ts` (`POST /login` seta cookie, `POST /logout`, `GET /me`) sob `/auth`.
- [x] `ensureAuthenticated` lê o token do cookie (fallback header `Bearer`).
- [x] `app.ts`: `cookie-parser` + `cors({ credentials, maxAge })`; `env.ts`: `COOKIE_SECURE`.
- [x] Prisma: `User.email` único global + migration `email_unico_global`; seed ajustado.
- [x] Testes Vitest (Prisma stubado): login ok; senha errada → 401; e-mail inexistente →
      401; tenant suspenso; resolução por e-mail + tenant; `/me` cookie e Bearer. (8/8)

## painel
- [x] `lib/api.ts`: `withCredentials` (cookie), sem token no `localStorage`.
- [x] `lib/api/auth.ts`: `login()`, `logout()`, `me()`.
- [x] `contexts/AuthContext.tsx`: sessão via `useQuery` (dedup do StrictMode), `entrar/sair`.
- [x] `pages/LoginPage.tsx`: form (e-mail, senha + olho de mostrar/ocultar) rhf + zod.
- [x] `routes.tsx`: guarda `Protegida` + `SomenteDeslogado` (redireciona logado p/ `/`).
- [x] Paleta de marca (`aurea`) → índigo/roxo no preset Tailwind.

## tooling (fundação, aproveitada pelas próximas specs)
- [x] `optimizeDeps.exclude` dos pacotes do workspace no Vite (fim do cache travado).
- [x] Watch de `contracts`/`ui` no `dev:all` do painel (auto-rebuild do `dist`).

## Validação final (Definition of Done)
- [x] `typecheck` e `lint` (api + painel) sem novos erros.
- [x] `pnpm --filter @aurea/api test` verde (8/8).
- [x] Migration aplicada + seed no schema novo.
- [x] Fluxo real validado pelo usuário: login → redireciona à tela principal; F5 mantém
      a sessão; `/me` roda 1× (dedup); logout limpa.
