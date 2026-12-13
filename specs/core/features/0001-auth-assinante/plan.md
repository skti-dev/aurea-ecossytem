# Plano — [0001] Autenticação do assinante

## Design técnico

Login stateless via JWT. Sem modelos novos — usa `User` (com `senhaHash`, `role`,
`@@unique([tenantId, email])`) e `Tenant` do scaffold. O `AutenticarAssinanteService`:
1. acha o tenant por `slug` e exige `status = ativo`;
2. acha o usuário por `(tenantId, email)`;
3. compara a senha com `bcrypt.compare`;
4. em qualquer falha → `AppError(401)` genérico ("Credenciais inválidas.");
5. emite JWT `{ sub: user.id, tenantId, role }` com `env.JWT_SECRET`/`JWT_EXPIRES_IN`.

`GET /auth/me` usa `ensureAuthenticated` e devolve o `UserPublic` (busca por
`{ id: req.user.id, tenantId: req.user.tenantId }` — nunca por id só).

## Mudanças no contrato (@aurea/contracts)

Em `src/core/index.ts` (eixo core): `LoginInput { tenantSlug, email:email, senha:min1 }`,
`UserPublic { id, nome, email, role: UserRole }`, `LoginResponse { token, user: UserPublic,
tenant: TenantPublic }`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência |
|-----------|------------------|-----------|
| Isolamento por tenant | Usuário resolvido por `(tenantId, email)`; `/me` busca por `{id, tenantId}`; JWT carrega `tenantId` | `apps/api/prisma/schema.prisma` (`@@unique([tenantId, email])`), `ensureAuthenticated.ts` |
| Entitlement | N/A (core) — `/auth/*` não passa por `ensureEntitlement` | decisão da spec |
| Superfície pública | `/auth/login` sem token, com zod + resposta genérica + **rate-limit** (`express-rate-limit`, já em deps) | `apps/api/package.json` |

## Verificação de premissas

| Premissa | Status | Evidência |
|----------|--------|-----------|
| `bcryptjs` e `jsonwebtoken` disponíveis | ✅ | `apps/api/package.json` |
| `User` tem `senhaHash`/`role` e seed cria usuário | ✅ | `schema.prisma`, `prisma/seed.ts` (owner@demo.local / demo1234) |
| `ensureAuthenticated` valida o mesmo payload que emitimos | ✅ | `ensureAuthenticated.ts` (`{ sub, tenantId, role }`) |
| Painel tem TanStack Query + axios para montar o fluxo | ✅ | `apps/painel/package.json`, `src/lib/api.ts` |

## Arquivos por app

### contracts (@aurea/contracts)
- **alterar** `src/core/index.ts` — `LoginInput`, `UserPublic`, `LoginResponse`.

### api (apps/api)
- **criar** `src/core/auth/services/AutenticarAssinanteService.ts` (`@injectable`)
- **criar** `src/core/auth/http/authRateLimiter.ts` (rate-limit do login)
- **criar** `src/core/auth/routes.ts` (`POST /login`, `GET /me` com `ensureAuthenticated`)
- **alterar** `src/shared/http/routes.ts` — montar `routes.use("/auth", authRoutes)`
- **criar** testes Vitest: login ok; senha errada → 401; tenant suspenso → 401/404;
  isolamento (mesmo e-mail em tenants diferentes resolve o usuário certo); `/me` exige token.

### painel (apps/painel)
- **alterar** `src/lib/api.ts` — interceptor que injeta o token e trata 401 (logout).
- **criar** `src/lib/api/auth.ts` — `login()`, `me()`.
- **criar** `src/contexts/AuthContext.tsx` — token+user, persistência (localStorage), `login/logout`.
- **criar** `src/pages/LoginPage.tsx` — form (estabelecimento/slug, e-mail, senha) com
  react-hook-form + zod (`LoginInput`).
- **criar** `src/routes.tsx` — react-router com guarda (rota protegida → `/login`).
- **alterar** `src/main.tsx` / `src/App.tsx` — provider de auth + router.

## Ordem de execução

contracts → api (service → rate-limit → rotas → testes) → painel (interceptor → context → login → guarda de rotas).

## Riscos / rollback

- **Rollback:** feature aditiva (rotas novas + telas novas); reverter = remover as rotas
  `/auth` e as telas. Nada destrutivo no banco (sem migration).
- **Segredo JWT:** `.env` real precisa de `JWT_SECRET` forte (o `.env.example` tem
  placeholder). Sem `.env`, o `env.ts` falha cedo — comportamento desejado.
- **UX do slug** no login: default campo no formulário; migrar para `/{slug}/login` é
  trivial depois.
