# Plano — [0002] Onboarding do estabelecimento — cadastro self-serve + slug automático

## Design técnico

Fluxo: tela pública `/onboarding` no **painel** → `POST /onboarding` (rota **core pública,
anônima, endurecida**) → serviço cria, em **transação interativa**, `Tenant` + `User` (owner) +
`Subscription(agendamento, trial)` → emite a **mesma sessão** da 0001 (cookie httpOnly
`aurea.token`) → o front popula o cache de auth e cai logado no painel.

**Reúso de auth (0001) — evidências:**
- Emissão do JWT hoje é *inline* em `AutenticarAssinanteService.ts:54-62`
  (`jwt.sign({ tenantId, role }, JWT_SECRET, { subject: user.id, expiresIn })`; payload =
  `sub`+`tenantId`+`role`). **Vamos extrair** isso para um helper reutilizável
  `emitirTokenSessao(user, tenant)` e usá-lo tanto no login quanto no onboarding (evita
  duplicar `jwt.sign`).
- Cookie: `setSessionCookie(res, token)` (`core/auth/http/sessionCookie.ts:24`; `aurea.token`,
  `httpOnly`, `secure=env.COOKIE_SECURE`, `sameSite:"lax"`, 7 dias). Reusar como está.
- Hashing: `bcryptjs` custo **10** (padrão do `seed.ts:32`). `senhaHash = await bcrypt.hash(senha, 10)`.

**Transação (decisão nova):** todos os `$transaction` do repo hoje são a forma **array**
(`DefinirDisponibilidadeService.ts:48-59`). Aqui precisamos da forma **callback interativa**
`prisma.$transaction(async (tx) => { … })` porque `User.tenantId` e `Subscription.tenantId`
dependem do `tenant.id` recém-criado. Será o **primeiro uso interativo** do repo — suportado
pelo Prisma, registrado como decisão.

**Slug:** `gerarSlug(nome)` é **puro/determinístico** e vai em `@aurea/contracts` (compartilhado:
o painel usa para o **preview ao vivo**; a API usa como base). A **unicidade** é resolvida
**só no servidor** (`resolverSlugUnico`): tenta o slug base; se `prisma.tenant.findUnique`
achar, tenta `-2`, `-3`…; o `@unique` do banco (`schema.prisma:37`) é a rede final, com
**retry** sob corrida (P2002 → novo sufixo). Reservados (`onboarding, api, public, admin,
painel, agendar`) bloqueados/sufixados na origem.

**Sem migração:** `Tenant`/`User`/`Subscription` já existem no schema. 0002 não altera Prisma.

## Mudanças no contrato (@aurea/contracts)

Arquivo novo `packages/contracts/src/core/slug.ts`:
- `RESERVADOS: string[]` (lista canônica, alinhada às rotas).
- `gerarSlug(nome: string): string` — minúsculo → NFD/remove diacríticos (`ç`→`c`) →
  espaços/`_` → `-` → descarta `[^a-z0-9-]` → colapsa `-{2,}` → trim de `-`. String vazia
  resultante → fallback (ex.: `estabelecimento`). **Função pura, 100% testável.**

Em `packages/contracts/src/core/index.ts` (reusa `UserPublic`/`TenantPublic` já existentes,
`index.ts:34-64`):
```
OnboardingInput = z.object({
  nomeEstabelecimento: z.string().min(2).max(120),
  nome: z.string().min(2).max(120),          // responsável (owner) → User.nome
  email: z.string().email().max(160),
  senha: z.string().min(8).max(72),          // 72 = teto do bcrypt
  website: z.string().max(0).optional()      // honeypot (padrão da casa)
})
OnboardingResponse = z.object({ user: UserPublic, tenant: TenantPublic })  // = shape de LoginResponse
```

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Onboarding é o **ponto de origem** do tenant: na entrada não há `tenantId`. A transação cria o `Tenant` e amarra `User.tenantId` e `Subscription.tenantId` ao `tenant.id` gerado; nenhuma leitura/escrita cruza tenants. Após criado, todo acesso passa a resolver pela sessão (invariante 1 padrão). | FKs `schema.prisma:49-65,230-245`; `withTenant.ts:17-20` (privado usa `req.user.tenantId`); transação interativa (decisão). |
| Entitlement | **Exceção legítima documentada:** a rota **não** passa por `ensureEntitlement` — ela é o que *cria* o entitlement `trial`. Montada no núcleo, fora do prefixo de módulo, sem o middleware. | `EntitlementsService.ts:14` (só checa, não cria); montagem em `routes.ts` junto de `/auth` (sem `ensureEntitlement`). |
| Superfície pública endurecida | Rota anônima com: **rate-limit por IP** (limiter próprio, janela apertada, modelo `authRateLimiter.ts:7` / `rateLimitPublico.ts:23`); **validação forte zod** (`OnboardingInput`); **honeypot** `website` (padrão `contracts .../agendamento/index.ts:262-267`); **teto de criações por IP** (hash de IP, modelo `publicRoutes.ts:46-49`/`CriarHoldService.ts:100-110`). Exposição mínima nos erros (envelope padrão). | `errorHandler.ts:7-21`; decisão de anti-abuso. |

## Verificação de premissas

- ✅ **Sessão/cookie da 0001 reutilizáveis** — `sessionCookie.ts:24`, `AutenticarAssinanteService.ts:54-62`, `ensureAuthenticated.ts:40-45`. Vamos extrair `emitirTokenSessao` (novo ponto de reúso; não existe helper isolado hoje).
- ✅ **bcryptjs disponível** — usado em `AutenticarAssinanteService.ts:49` e `seed.ts:32` (custo 10).
- ✅ **Models Tenant/User/Subscription + enums** existem, com `slug @unique`, `email @unique` global, `Subscription @@unique([tenantId,moduleKey])`, `status default trial` — `schema.prisma:34-46,49-65,230-245`. **Sem migração.**
- ⚠️ **`Subscription` referencia `ModuleCatalog` (FK)** — criar a assinatura de `agendamento` exige a linha do catálogo existir. Hoje só o `seed.ts:37-43` garante isso. **Premissa/risco:** num banco de produção limpo, o catálogo precisa estar semeado antes do 1º onboarding. → item de risco.
- ✅ **Estado de auth no painel** — `AuthContext.tsx` (`entrar()` faz `setQueryData(["auth","me"], user)` + `setTenant`, `AuthContext.tsx:45-49`; `withCredentials:true` em `lib/api.ts:9`). Adicionaremos `estabelecerSessao(res)` análogo a `entrar` para o auto-login.
- ✅ **Rota pública no painel** — `routes.tsx:45` permite `<Route path="/onboarding">` cru, fora de `Protegida`. Tela sem `AppLayout` (casca própria, modelo `LoginPage.tsx:30-35`).
- ❗ **Trade-off (exposição vs UX):** informar "e-mail já em uso" (409 `EMAIL_IN_USE`) *revela existência* do e-mail — porém é o padrão esperado de cadastro. Mitigamos abuso com rate-limit + honeypot + teto por IP, em vez de esconder. Decisão registrada.

## Arquivos por app (criar/alterar)

### contracts
- **criar** `packages/contracts/src/core/slug.ts` — `gerarSlug` + `RESERVADOS`.
- **alterar** `packages/contracts/src/core/index.ts` — `OnboardingInput`, `OnboardingResponse`; re-exportar `slug.ts`.

### api
- **criar** `src/core/auth/services/emitirTokenSessao.ts` — extrai `jwt.sign(...)` (reúso login+onboarding).
- **alterar** `src/core/auth/services/AutenticarAssinanteService.ts` — passar a usar `emitirTokenSessao`.
- **criar** `src/core/onboarding/services/CriarEstabelecimentoService.ts` — `@injectable`, `@inject("PrismaClient")`; transação interativa (tenant→user→subscription); usa `resolverSlugUnico`, `bcrypt.hash`, `emitirTokenSessao`; erro `EMAIL_IN_USE` (409).
- **criar** `src/core/onboarding/services/resolverSlugUnico.ts` — `gerarSlug` + sufixo + retry P2002.
- **criar** `src/core/onboarding/http/onboardingRateLimiter.ts` — limiter por IP (janela apertada) + teto de criação.
- **criar** `src/core/onboarding/routes.ts` — Router público: `POST /onboarding` (limiter → parse `OnboardingInput` → `container.resolve(CriarEstabelecimentoService)` → `setSessionCookie` → `res.json({user,tenant})`).
- **alterar** `src/shared/http/routes.ts` — montar `onboardingRoutes` junto de `/auth` (`routes.ts:13`).

### painel
- **criar** `src/pages/OnboardingPage.tsx` — form (react-hook-form + `zodResolver(OnboardingInput)`), preview de slug ao vivo via `gerarSlug`, casca própria (modelo `LoginPage`), erros de API via toast + validação inline, `disabled` no submit.
- **criar** `src/lib/api/onboarding.ts` — `POST /onboarding` (axios `api`, `withCredentials`).
- **alterar** `src/contexts/AuthContext.tsx` — expor `estabelecerSessao(res)` (setQueryData `["auth","me"]` + `setTenant`).
- **alterar** `src/routes.tsx` — `<Route path="/onboarding" element={<OnboardingPage/>} />` (fora de `Protegida`).

### agendar
- Nenhum (consome só o slug resultante, já suportado por `withTenant`).

## Ordem de execução

**Passo 1 (fechado/testável):** `contracts` — `gerarSlug` + `RESERVADOS` com **testes unitários
abrangentes** (acentos, `ç`, espaços/`_`, colapso de `-`, trim de pontas, vazio→fallback,
reservados, caixa). *Não depende de nada; destrava já.*

**Passo 2:** `api` — `OnboardingInput/Response`, `emitirTokenSessao` (refactor), `resolverSlugUnico`,
`CriarEstabelecimentoService` (transação), rota pública endurecida. Testes: unit do serviço
(colisão de slug→sufixo, e-mail duplicado→409, criação atômica) + **teste HTTP da rota**
(anti-abuso: honeypot preenchido→400, rate-limit; validação zod; formato de resposta).

**Passo 3:** `painel` — `OnboardingPage` + `lib/api/onboarding.ts` + `estabelecerSessao` + rota.
(Teste funcional é do Augusto; eu cubro os automatizados de contracts/api.)

## Riscos / rollback

- **Transação interativa inédita no repo** — validar comportamento/rollback (falha no meio não
  deixa tenant órfão). Mitigação: um único `$transaction(async tx => …)` cobrindo os 3 inserts.
- **Dependência do `ModuleCatalog`** — onboarding falha se a linha `agendamento` não existir.
  Ação: garantir catálogo semeado no ambiente; considerar `upsert`/checagem amigável (erro claro).
- **Corrida no slug** — `@unique` + retry no P2002 (não confiar só na checagem prévia).
- **`COOKIE_SECURE` no túnel/HTTPS** — sessão via cookie `sameSite:lax`; hoje `COOKIE_SECURE=false`
  (aceito sobre HTTPS). Sem bloqueio; anotar para produção.
- **Sem componente de Input no `@aurea/ui`** — usar `inputClass`/`Campo` locais (padrão do painel).
- **Rollback:** feature aditiva, **sem migração** — reverter = remover rota/serviço/página. Sem
  efeito em dados existentes.
