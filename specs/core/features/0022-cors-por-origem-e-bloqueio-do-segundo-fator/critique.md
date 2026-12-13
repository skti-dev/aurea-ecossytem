# Critique — [0022] CORS por origem e bloqueio do segundo fator inteiro

- **Classificação:** **GO com ajustes**
- **Confiança:** alta
- **Alvo:** `spec.md`, `plan.md`, `tasks.md` desta pasta
- **Método:** leitura adversarial do código citado (api, admin, painel, agendar) e do
  `node_modules` real (`cors@2.8.6`, `express-rate-limit@7.5.1`, `zod@3.25.76`, `vitest@^2.1.1`).

Nenhuma premissa que sustenta a feature caiu; nenhum app legítimo quebra; as invariantes ficam
garantidas e a lista fechada de cinco leituras não é tocada. Há **uma afirmação factual errada**
no plano (o preflight recusado "como hoje", CR1), sem efeito sobre apps legítimos nem sobre
segurança, e alguns ajustes de robustez nos testes e na validação.

---

## Premissas — verificação independente

| # | Premissa | Veredito | Evidência |
|---|----------|----------|-----------|
| P1 | O app admin só chama `/admin/*` | ✅ | `apps/admin/src/lib/rotasAdmin.ts:19-33` (allowlist de 10, todas `/admin/...`); único cliente HTTP é `apps/admin/src/lib/api.ts:18-21`; nenhum `fetch(`, `/health` ou outra base em `apps/admin/src` |
| P2 | O admin não precisa de credenciais | ✅ | `apps/admin/src/lib/api.ts:20` (`withCredentials: false`), bearer em memória `:36-59`; `routes.gate.spec.ts` trava "zero cookie" em `core/admin` |
| P3 | Painel e agendar seguem com credenciais | ✅ | painel usa cookie `apps/painel/src/lib/api.ts:27-30`; **agendar também** (`aurea.consumidor`, 0023) `apps/agendar/src/lib/api.ts:7-16` — ambos ficam em `CORS_ORIGINS`, política inalterada para eles (`politicaCors` testa `CORS_ORIGINS` primeiro, sem filtro de caminho) |
| P4 | `cors` aceita delegate por requisição; `origin: <string>` reflete e põe `Vary: Origin`; ACAC só com `=== true` | ✅ | `cors/lib/index.js:192-233` (delegate), `:47-56` (string ⇒ ACAO + Vary), `:84-92` (ACAC só `=== true`) |
| P5 | `origin: false` ⇒ nenhum header CORS | ✅ | `index.js:208-229`: `origin` falsy ⇒ `originCallback = null` ⇒ `next()` |
| P6 | Preflight de origem recusada cai no roteador "**como hoje**" | ⚠️ **incorreta** (ver CR1) | Hoje o `origin` é array ⇒ `index.js:212-224` sempre chama `cors()` ⇒ **todo** `OPTIONS` termina em 204 (`:163-181`). Com o delegate, o recusado **segue** para o roteador |
| P7 | `adminDesafioRateLimiter` é uma instância compartilhada pelas três rotas | ✅ | `core/admin/routes.ts:84,93,102`; `http/adminRateLimiter.ts:47-53` |
| P8 | `admin.http.spec.ts` já faz 9 requisições de desafio; singleton por arquivo | ✅ | 9 ocorrências de `login/totp|totp/ativar|login/recuperacao`; `vitest.config.ts` sem `isolate: false` (isolamento por arquivo é o default) |
| P9 | `resetKey` existe na v7 | ✅ | `express-rate-limit/dist/index.d.ts:185` (`RateLimitRequestHandler.resetKey`); chave default é `req.ip` (`index.cjs:655-660`) — no supertest, `::ffff:127.0.0.1` |
| P10 | `dotenv/config` lê o `.env` local nos testes; `test.env` do Vitest vence | ✅ | `env.ts:1`; o dotenv não sobrescreve variável já presente; `apps/api/.env:5` tem as origens do admin em `CORS_ORIGINS` — fixar as duas listas no `vitest.config.ts` é necessário e suficiente |
| P11 | `superRefine` no `z.object` não quebra `env` | ✅ | zod 3.25: vira `ZodEffects`; `.parse` e `z.infer` idênticos; nenhum uso de `schema.shape/.extend/.pick` em `src/` |
| P12 | `PlatformAdmin.falhasTotp/bloqueadoAte` existem | ✅ | `ConcluirLoginAdminService.ts:169-182` |
| P13 | `routes.gate.spec.ts` não depende do literal `"/admin"` em `shared/http/routes.ts` | ✅ | o gate lê o `stack` de `adminRoutes` (`routes.gate.spec.ts:98`) e fontes de `core/admin`; trocar o literal por `PREFIXO_ADMIN` em `shared/http/routes.ts:53` não o afeta |
| P14 | Uso único do código de recuperação é preservado pelo refactor | ✅ | a deleção condicional continua dentro da transação (`UsarCodigoRecuperacaoService.ts:68-79`); devolver `false` em vez de lançar não muda quem vence a corrida (row lock do `DELETE` em READ COMMITTED) e a transação perdedora não escreve nada |

---

## Invariantes

| Invariante | Veredito | Comentário |
|-----------|----------|------------|
| Isolamento por tenant | ✅ garantida | Nada de tenant é lido/escrito. Contador por `PlatformAdmin` (exceção da 0008, não ampliada). Nenhuma rota nova, `core/admin/routes.ts` sem diff, `routes.gate.spec.ts` sem diff (P13) |
| Entitlement | ✅ N/A | nenhum recurso de módulo |
| Superfície endurecida | ✅ garantida (com CR2/CR5 como reforço) | credenciais só para `CORS_ORIGINS`; admin sem ACAC e só em `/admin`; boot falha em sobreposição/`*`; bloqueio por conta nas três rotas de desafio; rate-limit por IP inalterado |

Observação que **reforça** a prioridade do #55: `AtivarTotpAdminService.ts:252-269` não confere
`totpAtivadoEm` — uma conta **já ativada** aceita `/admin/totp/ativar` com o mesmo `desafioToken`
de tipo `totp`, e o código certo ali emite sessão e regenera os códigos. Hoje isso é um segundo
oráculo de TOTP **sem contador**. A correção da 0022 fecha exatamente isso (ver CR8 para o teste).

---

## Achados

### CR1 — média — Preflight recusado deixa de terminar no `cors` (o plano diz "como hoje")
**Evidência:** `plan.md:216` ("o preflight de origem recusada cai no roteador (404/sem CORS),
como hoje"). Hoje: `cors/lib/index.js:212-224` + `:163-181` — com `origin` array, **todo** `OPTIONS`
termina em 204 dentro do `cors`, aceito ou não. Depois: `origin: false` ⇒ `next()` (`:227-228`), e
o `OPTIONS` percorre o roteador. Em `/admin/*` ele passa por `exigeConfiguracaoAdmin` e cai no
`adminRoutes.use(ensureAdmin)` (`core/admin/routes.ts:113`) ⇒ **401 JSON**; em `/modules/*`, no
`ensureAuthenticated`; middlewares `router.use(...)` (inclusive limitadores montados por `use`)
passam a ver preflights de origens recusadas. Também vale para `OPTIONS` sem `Origin`.
**Impacto:** nenhum app legítimo é afetado (navegador sempre manda `Origin`; origens válidas
seguem terminando em 204) e nenhum header CORS vaza. É mudança de comportamento não declarada.
**Ajuste:** escolher e declarar uma das duas:
(a) no `corsPorOrigem`, se `req.method === "OPTIONS"` e a política recusou, responder `204` sem
headers CORS (mantém o "como hoje"); ou
(b) corrigir o texto do plano ("o preflight recusado segue para o roteador; pode responder
401/404/200 sem CORS") e acrescentar ao C5–C7 a asserção de status esperada.
Recomendo (a): menos superfície exercitada por tráfego que o navegador vai descartar.

### CR2 — baixa/média — `Vary: Origin` some das respostas sem CORS
**Evidência:** hoje, com `origin` array, `index.js:58-67` acrescenta `Vary: Origin` a **toda**
resposta (inclusive de origem recusada ou sem `Origin`). Com `origin: false`, nenhuma linha do
`cors` roda ⇒ resposta sem `Vary`. O critério 8 (`spec.md:102`) só cobre "respostas com CORS".
**Impacto:** a resposta passa a variar por `Origin` (e por caminho) e a versão sem ACAO não
declara isso. Um cache compartilhado (CDN do túnel, se um dia cachear GET público) poderia servir
a resposta sem ACAO ao painel. Hoje o risco é baixo (sem `Cache-Control: public` na api; os
GET sensíveis usam `no-store` — `modules/agendamento/http/semCache.ts:13`).
**Ajuste:** no `corsPorOrigem`, chamar `vary(res, "Origin")` **sempre** (pacote `vary`, já
dependência do `cors`) antes de delegar; acrescentar ao C5/C6 `Vary` contém `Origin`.

### CR3 — média — T10 "`admin.http.spec.ts` verde **sem mudança**" passa por vazamento de mock
**Evidência:** depois do refactor, o teste "segundo uso do mesmo código falha"
(`admin.http.spec.ts:391-401`, `deleteMany → { count: 0 }`) passa a chamar
`registrarFalhaSegundoFator` ⇒ `prismaMock.platformAdmin.update` **raiz**. O `beforeEach` do
describe de recuperação (`:360-370`) não o configura; ele só devolve `{ falhasTotp: 1 }` porque o
`beforeEach` do describe anterior (`:256-259`) fez `mockResolvedValue` e o `vi.clearAllMocks()`
(`:76`) **não** reseta implementação (só chamadas). Rodado isolado (`-t "segundo uso"`) ou com
ordem alterada, `update` devolve `undefined` ⇒ `TypeError` em `atualizado.falhasTotp` ⇒ **500**,
não 401.
**Ajuste:** aceitar a mudança mínima no `admin.http.spec.ts`: no `beforeEach` de "códigos de
recuperação", `prismaMock.platformAdmin.update.mockResolvedValue({ falhasTotp: 1 })`, e no teste
"segundo uso" afirmar o `increment` na raiz. Ajustar o aceite do T10 para "verde, com o mock do
contador explícito no bloco de recuperação".

### CR4 — baixa — Default de `CORS_ORIGINS_ADMIN` e migração dos `.env`
**Evidência:** `apps/api/.env:5` e `apps/api/.env.dev:5` têm `http://localhost:5175` **e**
`https://seabratech-admin.exemplo.dev` dentro de `CORS_ORIGINS`. `apps/api/scripts/env-switch.mjs:47`
**sobrescreve** `.env` com `.env.dev` a cada `dev:server` (`apps/api/package.json:10`).
- Não migrado: o default `http://localhost:5175` colide com o `CORS_ORIGINS` ⇒ o boot cai (D3).
  Isso é **bom** (falha alta, mensagem diz o que fazer), mas só por acaso: a origem do **túnel**
  do admin, sozinha em `CORS_ORIGINS`, segue recebendo credenciais em silêncio (o resíduo já
  declarado em `spec.md:60-64`).
- Produção: `.env.prod.example:14` não tem admin; sem a variável, o default dá CORS (sem
  credenciais) a `http://localhost:5175` em `/admin` de produção. Inócuo na prática (bearer), mas
  é origem de dev aberta em prod.
**Ajuste:** (1) no T6, migrar **primeiro o `.env.dev`** (fonte do `env-switch`) e só então o
`.env`; (2) `.env.prod.example` com `CORS_ORIGINS_ADMIN=""` explícito e comentário; (3) citar no
plano que o default é o que faz o `.env` não migrado derrubar o boot.

### CR5 — baixa — Validação das listas deveria recusar `null` e origem não canônica
**Evidência:** D3 (`spec.md:46`) só cobre sobreposição e `*`. A string `null` numa lista seria
casada pela origem `null` de iframes sandbox/`file:` de **qualquer** site — em `CORS_ORIGINS`,
com credenciais. E uma origem com barra final/caminho (`https://x.dev/`) nunca casa (`index.js`
compara por igualdade) e falha em silêncio — o sintoma do README "a tela não faz nada".
**Ajuste:** no `superRefine`, recusar `"null"` e exigir `new URL(o).origin === o` para cada
entrada; acrescentar os dois casos ao `env.cors.spec.ts`.

### CR6 — baixa — Comentários que ficam falsos e não estão nas tarefas
**Evidência:** `apps/admin/src/lib/api.ts:13-16` ("O cors da api é `credentials: true` global
(`app.ts:26`)"); `apps/admin/src/guardas.gate.spec.ts:183-185` (mesma frase);
`apps/api/src/modules/agendamento/http/exigeJson.ts:10` ("o preflight só passa para
`CORS_ORIGINS`" — passa também para `CORS_ORIGINS_ADMIN` em `/admin`). A spec põe fora de escopo
"qualquer mudança no app admin além do `CLAUDE.md`" (`spec.md:121-122`).
**Ajuste:** permitir edição **só de comentário** nesses três pontos e listá-los no T11/T12 (as
asserções do `guardas.gate.spec.ts` continuam iguais).

### CR7 — baixa — C2 (`POST /admin/login` real) pode tocar banco
**Evidência:** `cors.http.spec.ts` sobre `createApp()` sem `vi.mock` do Prisma (o plano não diz
que mocka). `AutenticarAdminService` consulta `platformAdmin` ⇒ conexão com
`postgresql://test:test@localhost:5432/test` (`vitest.config.ts:8`) — falha lenta ou, com o
Postgres do Docker de pé, auth recusada. O header CORS sai de qualquer jeito (vem antes), mas o
teste fica lento/flaky.
**Ajuste:** em C2 mandar corpo inválido (o `AdminLoginInput.parse` responde 400 antes do banco)
ou mockar `shared/infra/prisma/client` como o `admin.http.spec.ts:23-46`.

### CR8 — baixa — Testes do segundo fator: cobrir o oráculo real e explicitar a chave do limitador
**Evidência:** S1 (`plan.md:341`) não distingue conta **já ativada**; é ela que torna
`/totp/ativar` um oráculo (ver "Invariantes" acima, `AtivarTotpAdminService.ts:252-269`). O
`resetKey` depende da chave `req.ip` (`index.cjs:659`), que no supertest é `::ffff:127.0.0.1`.
**Ajuste:** acrescentar S1b "ativação em conta com `totpAtivadoEm` preenchido e código errado ⇒
incrementa"; no helper de reset, documentar/derivar a chave (ou usar `req.rateLimit` de uma
requisição para capturá-la) em vez de literal mágico. Registrar no plano o efeito colateral
aceitável: duplo clique com o **mesmo** código de recuperação válido conta 1 falha para o
perdedor da corrida (e pode deixar `falhasTotp = 1` depois do sucesso, se o `increment` do
perdedor vier após o zero do vencedor).

---

## Dimensões

- **Produto:** resolve #54 (credencial só para quem usa cookie; admin restrito a `/admin`) e #55
  (as três portas escrevem o mesmo contador). ✅
- **Direção cross-app:** sem contrato; `api` muda, `painel`/`agendar` nada, `admin` só docs. ✅
- **Padrões (`apps/api/CLAUDE.md`):** PT-BR, arquivo próprio testável, teste HTTP de rota,
  comentário explicando o porquê. ✅
- **Escopo:** enxuto; CSRF de requisição simples corretamente declarado fora (`spec.md:152-157`).
  ✅ (exceto CR6)
- **Tasks ↔ plano:** T1–T12 cobrem todos os arquivos do plano. Faltam os pontos de CR6 e o ajuste
  de mock de CR3 no aceite do T10.
- **Riscos / rollback:** declarados e corretos (reverter exige devolver as origens do admin a
  `CORS_ORIGINS`; variável sobrando é ignorada pelo zod). ✅

## Para virar GO

Obrigatórios: **CR1** (decidir e declarar o destino do preflight recusado) e **CR3** (aceite do
T10). Recomendados: CR2, CR4, CR5. Cosméticos: CR6, CR7, CR8.
