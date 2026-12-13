# [0001] Autenticação do assinante (login + JWT)

- Status: concluída (2026-07-09)
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

O painel precisa de uma **sessão autenticada** para chamar as rotas privadas dos módulos
(a começar pelo agendamento/0001). Hoje o scaffold só tem `ensureAuthenticated`, que
**valida** um JWT, mas não há endpoint que **emita** o token nem tela de login. Esta
feature é pré-requisito da parte painel de qualquer módulo.

## Resultado esperado (critérios de aceite)

- **Backend:**
  - `POST /auth/login` recebe `{ email, senha }` (sem slug — o e-mail é **único
    global** e identifica a conta/tenant), carrega o tenant do usuário, valida que ele
    está **ativo**, confere a senha (bcrypt) e emite um **JWT** (`{ sub, tenantId, role }`).
  - O JWT vai em **cookie httpOnly** (`Secure` em prod, `SameSite=Lax`); o corpo devolve
    só `{ user, tenant }` — o token nunca é exposto ao JS.
  - Credenciais inválidas → **401 genérico** (não revela se o e-mail existe).
  - `GET /auth/me` (autenticado) devolve o usuário atual; `POST /auth/logout` limpa o cookie.
  - `POST /auth/login` tem **rate-limit** (anti brute force).
  - `ensureAuthenticated` lê o token do cookie (fallback: header `Bearer`, p/ clientes de API).
- **Painel:**
  - Tela de **login** (e-mail + senha, com **mostrar/ocultar senha**); sessão via cookie
    (`withCredentials`, sem token no `localStorage`); **protege as rotas** (redireciona a
    `/login` sem sessão); **logout** (chama `/auth/logout`).

## Escopo

- **Dentro:** service de autenticação, rotas `/auth/login`, `/auth/logout` e `/auth/me`,
  cookie httpOnly de sessão, contratos, tela de login (com olho de senha) + contexto de
  auth + guarda de rota no painel.
- **Fora:** cadastro/onboarding self-serve de assinante (vem com o fluxo de assinatura),
  refresh token (v1 usa token de validade fixa; re-login ao expirar), recuperação de
  senha, **login com Google/SSO** (spec própria futura — decisão de 2026-07-09).

## Invariantes (obrigatório)

- **Isolamento por tenant:** o e-mail é **único global**, então a conta identifica o
  tenant; carregamos o tenant do usuário (`user.tenant`), exigimos que esteja **ativo** e
  o JWT carrega `tenantId`. Nenhuma resposta cruza tenant.
- **Entitlement:** **N/A** — `/auth/*` é core (não é módulo); login não exige entitlement.
- **Superfície:** `/auth/login` é **pública** (sem token) porém core — validação forte
  (zod), resposta genérica em erro e **rate-limit**. `/auth/me` e `/auth/logout` privadas.
  Cookie de sessão **httpOnly** + `SameSite=Lax` + `Secure` (prod); CORS com `credentials`
  e origens **exatas** (nunca `*`).

## Impacto por app

- **api:** `core/auth/services/AutenticarAssinanteService`, `core/auth/routes.ts`
  (login + logout + me), `core/auth/http/sessionCookie.ts`, `ensureAuthenticated` (lê
  cookie), `app.ts` (cookie-parser + CORS credentials), `env.ts` (`COOKIE_SECURE`).
  **Sem modelo novo**, mas o `User.email` passa a ser **único global** (migration
  `email_unico_global`). Testes Vitest.
- **painel:** `pages/LoginPage` (e-mail+senha + olho de senha), `contexts/AuthContext`
  (sessão por cookie, sem token no JS), `lib/api.ts` (`withCredentials`),
  `lib/api/auth.ts` (login/logout/me), roteamento protegido (react-router).
- **contracts:** `LoginInput`, `LoginResponse`, `UserPublic` (eixo core).
- **ui/config:** paleta de marca (`aurea`) trocada para **índigo/roxo** no preset Tailwind.
- **agendar:** nenhum.

## Contratos de API envolvidos

`@aurea/contracts` (core): `LoginInput { email, senha }`,
`UserPublic { id, nome, email, role }`, `LoginResponse { user, tenant }` (token vai no
cookie httpOnly, fora do corpo).

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **E-mail único global (decisão 2026-07-09):** login é só e-mail+senha, sem slug. Um
  e-mail = uma conta = um tenant. Consequência: uma mesma pessoa não pode ter contas com
  o mesmo e-mail em estabelecimentos diferentes. Se isso for necessário no futuro, muda o
  modelo (voltar a `(tenantId, email)` + seletor de estabelecimento no login).
- **Sessão por cookie httpOnly:** painel e API precisam ficar na **mesma raiz de
  domínio** (`*.exemplo.dev`) para o `SameSite=Lax` funcionar entre subdomínios. CORS com
  `credentials` exige origens exatas. `COOKIE_SECURE=true` em prod.
- **Token de validade fixa** (7d, do env). Sem refresh na v1.
- **Rate-limit** aplicado só no login por enquanto.
- **Google/SSO:** adiado para spec própria.
