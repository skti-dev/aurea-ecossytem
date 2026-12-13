# invariantes-guard — [0021] Trocar a senha logado e aviso "sua senha foi alterada"

> Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta, conferidos contra o código de `staging`
> (2026-10-05). Mandato: construir cenários concretos de violação das 3 invariantes. Não altera
> spec/plan/tasks nem código.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública / anti-abuso | **GO com ajustes** (A1–A4 obrigatórios antes de implementar; A5–A7 de registro) |
| **Geral** | **GO com ajustes** |

Nenhum cenário de **acesso a dado de outro usuário ou de outro tenant** se sustentou, e a rota da
0007 não ganha oráculo. Os achados são de anti-abuso: um balde de rate-limit que pode virar global
entre tenants (A1), um oráculo **silencioso** da senha atual que a spec declara não existir (A2) e
uma exceção síncrona que pode mudar a resposta depois do commit (A3).

---

## 1. Isolamento por tenant — GO

| # | Cenário tentado | Resultado | Evidência |
|---|---|---|---|
| I1 | Trocar a senha de **outro usuário** (mesmo tenant ou outro) mandando `userId`/`tenantId` no corpo | Falha. `TrocarSenhaInput` é `.strict()` (400) e o serviço recebe `req.user.id`/`req.tenant.id`; leitura `findFirst({ id, tenantId })` e escrita `updateMany({ id, tenantId, senhaAlteradaEm })` | plan §1 handler, §2 passos 1 e 8; contrato `.strict()` (plan:171) |
| I2 | JWT com `tenantId` forjado/divergente no payload | Falha. O tenant vem da **linha do banco**; divergência ⇒ 401 | `ensureAuthenticated.ts:65-70`, `:106-108`, `:110-114` |
| I3 | Aba que acredita em A com o cookie de B (troca de cookie entre abas) dispara a troca | Falha. O painel sempre manda `x-aurea-sessao` (`apps/painel/src/lib/api.ts:55-63`); divergente ⇒ `409` **antes** do `withTenant` e do handler. Mesmo sem o header, a troca exigiria a senha atual de B | `ensureAuthenticated.ts:140-146`, `:153-161` |
| I4 | Cookie reemitido com `tenantId`/`role` errados | Falha. `emitirTokenSessao({ id: user.id, role: user.role }, { id: tenantId })` com `user` lido por `{ id, tenantId }` e `tenantId = req.tenant.id`, que o `withTenant` resolveu de `req.user.tenantId` (linha do banco) | `withTenant.ts:18-30`, `emitirTokenSessao.ts:20-31` |
| I5 | Aviso indo para e-mail que não é o da conta | Falha. Destino = `user.email` da linha lida no servidor (troca) ou `registro.user.email` (0007); não há campo de e-mail na entrada nem feature de trocar e-mail | plan §2 passo 10, §3; `RedefinirSenhaService.ts` (include `user` no `findUnique` do token) |
| I6 | Tenant suspenso troca a senha | Falha. `withTenant` ⇒ `404 TENANT_NOT_FOUND` (allowlist `!== "ativo"`) | `withTenant.ts:22-28` |
| I7 | Colisão do contador por usuário entre tenants | Falha. Chave `auth:senha:troca:<userId>`, UUID global; `User.email` é `@unique` global | `schema.prisma:58,63` |
| I8 | Corrida troca × reset da 0007 sobrescrevendo um ao outro | Sem vazamento: a troca é condicional ao `senhaAlteradaEm` lido (409 se o reset passou antes); o reset depois da troca sobrescreve, que é o desejado (prova de caixa de entrada). `TIMESTAMP(3)` ⇒ igualdade de `Date` em ms é exata | `migrations/20260818210333_0007_recuperacao_senha/migration.sql:2` |

Nenhuma tabela nova. Garantia se sustenta.

## 2. Entitlement — GO

| # | Cenário | Resultado |
|---|---|---|
| E1 | A rota fora do `ensureEntitlement` concede recurso de módulo? | Não. Escreve só `senhaHash`/`senhaAlteradaEm` do próprio `User` e reemite uma sessão que o usuário **já tinha**; o paywall continua valendo em todo o resto. Mesmo argumento de `/assinatura`, `/estabelecimento`, `/recebimentos`. O G3 trava a ausência deliberada |
| E2 | `/conta` fora do `ExigeAssinatura` expõe algo de módulo? | Não. Lê `useAuth().user` (`GET /auth/me`, core) e `useEstabelecimento()` (`/estabelecimento`, core, fora do portão — `core/tenants/routes.ts`); nenhum endpoint de `modules/*`. Rota declarada ao lado de `assinatura`/`recebimentos` (`routes.tsx:134-139`), fora do `<ExigeAssinatura>` (`:142`) |

## 3. Superfície pública / anti-abuso — GO com ajustes

### Cenários que se sustentaram contra a garantia (sem violação)

| # | Cenário | Por que não fura |
|---|---|---|
| S1 | A 0007 (`/senha/redefinir`) muda status, corpo ou limites | Não muda: o aviso entra **depois** do `$transaction` (`RedefinirSenhaService.ts:133-150`), destacado; o limiter (`authRateLimiter.ts:50`) não é tocado; nenhum `Set-Cookie`. Ver A3 para a única exceção (throw síncrono) |
| S2 | Oráculo de tempo no reset por causa do `void` | Não existe o que proteger: o desfecho do reset já é revelado pelo status (200 × 400 `TOKEN_INVALIDO`). O `/senha/esquecida` (onde o relógio importa) não é tocado (`SolicitarRedefinicaoSenhaService.ts:110-118`) |
| S3 | Oráculo de existência de conta pelo aviso | Não: o aviso só sai depois de troca real (senha atual provada ou token de 256 bits); nada responde diferente a um anônimo |
| S4 | Link do aviso explorável | Não: `${APP_PAINEL_URL}/esqueci-senha` sem parâmetro (página pública existente, `routes.tsx:100`), origem por env e não por `Host`. Sem token, sem e-mail na URL |
| S5 | Calar o aviso queimando o orçamento | O orçamento próprio (`email:aviso-senha:destino:`) só é debitado por um envio ao **mesmo** destino; cada débito é um aviso que chega ao dono. Queimar o `ORCAMENTO_CORE` com pedidos de reset não alcança o aviso (`EnviarEmailService.ts:85`, chave por prefixo) |
| S6 | Rajada paralela contra o teto por usuário | Fechada pela reserva **antes** do `bcrypt` (`INCRBY`+`PEXPIRE` em script Lua, `RedisHoldStore.ts:46-52`, `SCRIPT_INCREMENTAR`): N requisições simultâneas recebem `n = 1..N`, só `n ≤ 5` comparam |
| S7 | Redis fora | `incrementarPorIp` rejeita ⇒ 500, fail-closed antes do `bcrypt` (plan §2). Na 0007 o reset segue e o aviso se perde no `.catch` (declarado no plan §Riscos) |
| S8 | Spoof de IP (`X-Forwarded-For`) para furar o teto | Não fura a defesa principal: o teto por **usuário** é chaveado por `userId`, não por IP. Spoof (API exposta sem o túnel, ou `TRUST_PROXY` com saltos errados) só fura o limiter de custo. Ver A1 para o problema real desse limiter |
| S9 | Senha em log | `errorHandler.ts:16-23` devolve `issues` do zod 3 (sem valores de entrada; `SenhaForte` usa mensagens fixas); `:46` loga só erro inesperado. Aceitável, com o teste de spy do plano |
| S10 | CSRF de troca | `SameSite=Lax` + CORS por whitelist com credenciais (`app.ts:27`, `sessionCookie.ts:18`); e o atacante precisaria da senha atual |

### Cenários com achado

**C1 — balde de IP global entre tenants (→ A1).** O plano monta `trocarSenhaRateLimiter` com
`keyGenerator` **padrão (IP)**, "no padrão de `rateLimitNome.ts`" (plan §1) — mas o `rateLimitNome`
é **por tenant** (`rateLimitNome.ts:22`). A casa já documentou a armadilha
(`rateLimitAssinatura.ts:14-31`): `TRUST_PROXY` tem default `"false"` (`env.ts:27`, `app.ts:21`) e a
api roda atrás de túnel, então sem a env `req.ip` é o IP do túnel para todos. Cenário: um lojista
qualquer (conta própria, até trial) faz 10 `POST /auth/senha/trocar` com senha errada a cada 15 min
⇒ **todos os tenants** recebem 429 na troca de senha, indefinidamente. Com a env certa, o mesmo
efeito vale para quem divide NAT/CGNAT (painel é mobile-first; operadoras usam CGNAT). É a função de
segurança que a spec quer disponível "com a assinatura vencida, desconfiando de invasão". O reset por
e-mail continua de saída, por isso não é NO-GO — mas a ameaça que o limiter diz conter ("várias
sessões") já está limitada por vítima no teto por usuário.

**C2 — oráculo silencioso da senha atual (→ A2).** Ordem do plano §2: compara (passo 3) → `devolver`
(4) → `SENHA_IGUAL_A_ATUAL` (5) → contexto `SENHA_FRACA` (6) → escreve. Cenário: atacante com cookie
roubado manda `{ senhaAtual: <palpite>, senha: <palpite>, confirmacaoSenha: <palpite> }` (ou uma
senha nova que contenha o e-mail da conta). Erro ⇒ `400 SENHA_ATUAL_INCORRETA`; acerto ⇒ `400
SENHA_IGUAL_A_ATUAL`/`SENHA_FRACA`, **sem troca, sem aviso, sem derrubar sessão e com a unidade
devolvida**. O atacante descobre a senha (o próprio modelo de ameaça da D4: "vale também fora do
Aurea") sem o dono saber. O critério 7 da spec afirma "não revela nada" — falso. O teto continua
limitando as falhas (por isso não é NO-GO), mas o acerto fica invisível.

**C3 — throw síncrono depois do commit (→ A3).** `disparar` é `void` e o `.catch` cobre só a
promessa de `email.execute`. Montar o conteúdo (`montarEmailSenhaAlterada`, leitura de
`env.APP_PAINEL_URL`) roda **antes**, de forma síncrona. Se lançar: na 0007 a senha já mudou e a rota
pública responde **500** em vez de `200 {}` (muda a resposta, contra o plan §Verificação); na troca
o `updateMany` já gravou `senhaAlteradaEm` e, se o aviso vier antes do `setSessionCookie`, a pessoa
recebe 500 **e perde a própria sessão** (todas revogadas, nenhuma reemitida).

**C4 — "não há como bombardear" (→ A4).** D6 afirma que o aviso não serve a bombing. Vale para contas
verificadas; para contas **anteriores à 0006 sem e-mail verificado** (#43, fora do escopo) um
atacante que criou a conta com o e-mail de um terceiro e sabe a senha faz trocas em laço (o teto por
usuário só conta falhas; acerto é devolvido) e cada uma manda um aviso ao terceiro, até o teto
`NOTIF_DESTINO_LIMITE` por janela. Limitado, mas é um terceiro orçamento somado por vítima, e o
docstring atual diz "a soma dos dois tetos" (`EnviarEmailService.ts:58`).

**C5 — trancar o dono fora da troca (→ A5).** Quem tem o cookie roubado erra 5 vezes a cada 15 min e
mantém o dono em 429 na troca. Auto-limitado (o reset da 0007 derruba o atacante), mas não declarado.

**C6 — sessão sobrevivente com laço ativo (→ A6).** A tolerância de 2 s (`toleranciaRevogacao.ts:29`,
`ensureAuthenticated.ts:81-90`) é justificada por "a sessão a derrubar tem horas ou dias". Um atacante
**ativo** que sabe a senha e reemite sessão em laço (login, ou agora também a troca alternando X↔Y,
com o teto por usuário sem custo para acertos) tem sempre um token com `iat` de < 2 s; quando o dono
redefine pela 0007, esse token sobrevive até o `exp` (7 d). **Pré-existente** (o laço de `/login` já
fazia isso na 0007); a 0021 só acrescenta um segundo emissor. Contido por IP (10/15 min por rota),
que se contorna rotacionando IP.

**C7 — Bearer.** A troca via `Authorization: Bearer` revoga o próprio Bearer e devolve só
`Set-Cookie`: a integração perde o acesso. Não é vazamento; é efeito a declarar.

## Ajustes

**Obrigatórios antes de implementar**

- **A1 — Chave do limiter secundário.** Trocar o `keyGenerator` padrão (IP) por `req.user.id`
  (ou `req.tenant.id`), com fallback `req.ip`, no padrão de `rateLimitAssinatura.ts:51` /
  `rateLimitNome.ts:22`, montado depois do `withTenant` (como já está). Atualizar D4/critério 9 da
  spec e plan §1 (a citação "no padrão de `rateLimitNome.ts`" hoje contradiz o "por IP"). Se se quiser
  manter um balde por IP para custo, ele tem de ser **adicional** e com teto alto o bastante para não
  virar global com `TRUST_PROXY` ausente — e declarado assim.
- **A2 — Fechar o oráculo silencioso.** Antes do `bcrypt.compare`: (i) `senha === senhaAtual` ⇒
  `400 SENHA_IGUAL_A_ATUAL` (compara o que a pessoa **digitou**, não revela a senha real) e (ii) a
  regra de contexto `problemasDaSenha(senha, [email, nome, tenant.nome])` ⇒ `400 SENHA_FRACA` (os
  dados já vêm do passo 1). Depois do compare só sobram **escrita** ou `409` de corrida. Assim todo
  acerto troca a senha, dispara o aviso e derruba as outras sessões. Corrigir o critério 7 da spec
  e os passos 5–6 do plan §2; teste HTTP: "senha atual correta + nova com o e-mail ⇒ 400 **sem**
  `bcrypt.compare`" e "senha nova = senha atual digitada ⇒ 400 sem compare". (As validações que não
  dependem da senha atual também não devem consumir o teto: rodam antes da reserva.)
- **A3 — `disparar` não lança, nunca.** Todo o corpo de `AvisarSenhaAlteradaService.disparar`
  (montar conteúdo, ler env, chamar `execute`) dentro de `try/catch` + `.catch`, ou montado dentro da
  cadeia assíncrona (`void Promise.resolve().then(() => …).catch(log)`). No `TrocarSenhaService`, o
  aviso vem **depois** de `emitirTokenSessao`. Teste: `montarEmailSenhaAlterada` mockado para lançar
  ⇒ 0007 continua `200 {}` e a troca continua `200` com `Set-Cookie`.
- **A4 — Corrigir a afirmação da D6 e o docstring.** Trocar "não há como bombardear um endereço" por
  "só quem controla uma conta com aquele e-mail dispara o aviso; o pior caso (contas do #43) é o
  `NOTIF_DESTINO_LIMITE` por janela", e o docstring de `EnviarEmailService` passar a "o pior caso por
  vítima é a soma dos **três** tetos". Citar no #43 do roadmap.

**De registro (sem mudar o desenho)**

- **A5 — Declarar na spec (Riscos)** que o portador de um cookie roubado pode manter o dono em 429
  na troca (C5), e que a saída é o reset da 0007, que o derruba.
- **A6 — Declarar o resíduo do laço ativo** (C6) na spec, sem chamá-lo de "sessão de horas ou dias",
  e abrir item de roadmap: revogação estrita (claim de emissão em ms ou `jti` comparado com
  `senhaAlteradaEm` sem tolerância, agora que os dois lados são do relógio da aplicação — C1 da 0007).
  Não bloqueia: é pré-existente.
- **A7 — Declarar o efeito em Bearer** (C7) no comentário da rota em `routes.ts`, e endurecer o G1
  do gate: além de `.user.(update|updateMany)({…senhaHash`, casar `senhaHash` em qualquer objeto
  passado a `user.update*`/`upsert` (um `data: dados` montado fora escapa do padrão de 400 chars).

## Evidências principais (arquivo:linha)

- `apps/api/src/shared/http/middlewares/ensureAuthenticated.ts:22-31` (cookie antes de Bearer),
  `:65-70`, `:81-90` (revogação + tolerância), `:106-108` (tenant da linha), `:140-161` (sessão esperada)
- `apps/api/src/shared/http/middlewares/withTenant.ts:18-30`
- `apps/api/src/core/auth/routes.ts:33-37` (comentário "único emissor de sessão" que a D1 altera), `:80-89`
- `apps/api/src/core/auth/services/RedefinirSenhaService.ts:96-102`, `:113-120`, `:133-150`
- `apps/api/src/core/auth/services/emitirTokenSessao.ts:20-31`; `apps/api/src/core/auth/http/sessionCookie.ts:14-27`
- `apps/api/src/core/auth/http/authRateLimiter.ts:7,22-28,50`
- `apps/api/src/shared/infra/email/EnviarEmailService.ts:21-32,52-58,75-93`
- `apps/api/src/shared/infra/contadores/HoldStore.ts:29-35`; `RedisHoldStore.ts:46-56` + scripts; `apps/api/src/container.ts:30`
- `apps/api/src/core/subscriptions/http/rateLimitAssinatura.ts:14-31,51`; `apps/api/src/core/tenants/http/rateLimitNome.ts:22`
- `apps/api/src/env.ts:27` (`TRUST_PROXY` default `"false"`); `apps/api/src/app.ts:21,27`
- `apps/api/src/shared/http/errorHandler.ts:16-23,46`
- `apps/api/prisma/schema.prisma:58-70`; `prisma/migrations/20260818210333_0007_recuperacao_senha/migration.sql:2`
- `apps/api/src/shared/auth/toleranciaRevogacao.ts:29`
- `apps/painel/src/lib/api.ts:55-63`; `apps/painel/src/routes.tsx:100,134-152`

---

## Ajustes aplicados (2026-10-05, antes do gate)

- **A1** → limiter por `req.user.id` (fallback IP), spec D4/critério 9, plano §1, teste "outro usuário do mesmo IP".
- **A2** → recusas da senha nova antes do teto e do `bcrypt` (spec D4/critério 7, plano §2 passo 2), com teste.
- **A3** → `AvisarSenhaAlteradaService.execute()` com o corpo inteiro protegido e chamado depois do `emitirTokenSessao` (plano §2/§3), teste com o montador lançando.
- **A4** → spec D6 corrigida; docstring do `EnviarEmailService` passa a "soma dos três tetos".
- **A5** → spec Riscos 8. **A6** → spec Riscos 9 + roadmap #148. **A7** → spec Riscos 10 + G1 em lista fechada.
