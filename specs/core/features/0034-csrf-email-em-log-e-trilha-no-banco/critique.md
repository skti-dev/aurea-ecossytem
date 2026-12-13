# spec-critique — [0034] (plano, antes de implementar)

**Veredito: GO com ajustes** · confiança alta (~0,85). Um leitor adversarial (api + painel + agendar + admin), com
conferência no `node_modules` instalado (express 4.22.2, cors 2.8.x, helmet 8) e nos arquivos `.env*` (só chaves,
nenhum valor impresso). Nenhuma premissa ❌; nenhum achado de severidade alta ou média. Pela **regra do
congelamento**, todos os achados abaixo são baixos: vão para "Riscos aceitos"/ajustes de texto da spec, **nenhum**
vira item novo no roadmap.

## Premissas conferidas (tentativas de falsificar que falharam)

### #158 — CSRF
- **O CORS reflete os headers pedidos.** `politicaCors` só devolve `origin`/`credentials`/`maxAge`
  (`apps/api/src/shared/http/cors.ts:65-75`); sem `allowedHeaders`, o pacote reflete o
  `Access-Control-Request-Headers` (`node_modules/cors/lib/index.js:95-99`). Origem fora da lista ⇒ `origin:false` e o
  preflight termina `204` sem CORS (`cors.ts:94-105`) ⇒ o navegador não manda o `POST` com `x-aurea-cliente`. ✅
- **Não há como mandar header próprio cross-site sem preflight.** `<form>`, `fetch` `no-cors` e `sendBeacon` só
  levam headers "safelisted"; `x-aurea-cliente` não é. Nenhuma rota da api serve HTML de conteúdo do usuário (o
  `errorHandler` responde JSON; imagens ficam no R2), então não há página "same-origin" da api para um atacante. ✅
- **Nada é montado fora da cadeia.** Um único `express()` (`app.ts:25`); o `server.ts` só faz `createApp` e
  `listen` (`server.ts:20,43`); `routes.ts:12-63` é um `Router` montado em `app.ts:87`. Sem `express.urlencoded`,
  `express.text`, `bodyParser` nem `method-override` em `src/` (grep vazio); o único outro parser é o `multer` da
  imagem (`modules/agendamento/routes.ts:76`), que fica abaixo do filtro. ✅
- **Clientes.** Um `axios.create` por app (`painel/src/lib/api.ts:27`, `agendar/src/lib/api.ts:13`, ambos
  `withCredentials:true`); o único `fetch` é a BrasilAPI (`painel/src/hooks/useFeriados.ts:16`); nenhum
  `sendBeacon`/`EventSource`/`<form action>`; `window.location.assign` só para rotas internas e Stripe
  (`painel/src/lib/api.ts:117,138`; `agendar/src/lib/api/agendamento.ts:209`). O upload `FormData` passa pela
  instância (`painel/src/lib/api/agendamento.ts:181-186`); headers por chamada se **mesclam** ao default do axios. O
  interceptor (`painel/src/lib/api.ts:55-65`) só toca o `x-aurea-sessao`. Admin `withCredentials:false`
  (`admin/src/lib/api.ts:18`). ✅
- **Login-CSRF.** `/auth/login` faz `LoginInput.parse(req.body)` antes de tudo (`core/auth/routes.ts:62-63`);
  `/onboarding/confirmar` faz `ConfirmarCadastroInput.parse` (`core/onboarding/routes.ts:78-79`);
  `/consumidor/entrar` tem `exigeJson` (`publicRoutes.ts:319-321`) e é a única que grava o cookie do consumidor
  (`:331`). `/senha/redefinir` não emite cookie (`core/auth/routes.ts:100-110`). Como o `express.json()` só casa
  `application/json` — tipo que uma requisição simples não pode ter —, o corpo chega `{}` e o zod recusa. ✅
- **Nomes das camadas** (medido num app montado como o `app.ts`): `query`, `expressInit`, `<anonymous>` (o
  `desligando`), `helmetMiddleware`, `rawParser`, `router`, `jsonParser`, `cookieParser`. Batem com o plano. ✅
- **Testes que mandam `Cookie` em mutação.** grep de `.set("Cookie"`/`cookie:` nos `*.spec.ts`: os sete arquivos do
  T5 são exatamente os que fazem mutação com cookie (`trocaSenha:100`, `recebimentos:61`, `cobranca:89`,
  `estabelecimento:59`, `consumidor` (vários, incl. `:341-351`), `minhasReservas:114,118,244`,
  `sessaoEsperada:55`). `assinatura` (`:75,91,102,142`) e `oportunista` (`:77`) só fazem `GET`. Os demais que citam
  cookie só leem `set-cookie` da resposta ou são unitários (`ensureAuthenticated.spec.ts` via `fakeReq`). Nenhum spec
  existente lê `app._router.stack` (o gate é novo). ✅
- Rotas da matriz do T4 existem (`agendamento/routes.ts:128,295,361,426`; `tenants/routes.ts:37`;
  `subscriptions/routes.ts:107`). `AppError(message, status, code)` (`shared/errors/AppError.ts:6`) é a forma usada. ✅

### #111 — e-mail em produção
- `NODE_ENV` só é lido no `server.ts:31` (grep); o `superRefine` (`env.ts:224-248`) é o lugar certo. Nenhum spec
  usa `"production"` (grep vazio) — a regra nova não quebra a suíte. ✅
- Outros vazamentos de segredo independentes do transporte: nenhum. O worker loga só `err.message`
  (`notificacoes/worker.ts:39`); os `console.*` restantes não levam código/link. Os únicos vazadores são o `LogCanal`
  (`LogCanal.ts:14-16`) e o preview do `EmailCanal` (`EmailCanal.ts:32-33`), exatamente os cobertos. ✅
- Scripts que importam `env` (`scripts/reconciliar.ts:3`, `ressincronizar.ts:3`, via `container`) passam a exigir
  `ses` quando rodados com `NODE_ENV=production` — mesmo `.env` da api, comportamento desejado. ✅
- Não existe `apps/api/.env.prod` local; `.env.prod.example` já tem `EMAIL_TRANSPORTE=ses` e não tem `NODE_ENV`. ✅

### #50 — triggers
- Nenhuma FK de/para `auditoria_admin` e `historico_nome_estabelecimento` (`schema.prisma:799-848`, relação
  ausente de propósito, `:830-834`) ⇒ nenhum `ON DELETE CASCADE` esbarra no trigger. ✅
- Nenhum `UPDATE`/`DELETE`/`TRUNCATE`/`deleteMany` nelas em `scripts/` e `prisma/seed.ts` (grep);
  `scripts/admin.ts:102,132,154` só `create`. Os gates de texto excluem `*.spec.*` (`routes.gate.spec.ts:90`,
  `estabelecimento.gate.spec.ts:46`), então o gate novo citando os nomes das tabelas não os dispara. ✅
- `postgres:16-alpine` (`docker-compose.yml:3`); suíte com Prisma stubado. `migrate dev --create-only` gera
  migration vazia para SQL manual (fluxo da memória "migrations no dev"). ✅

## Ajustes (todos baixos — riscos aceitos / texto, sem item novo no roadmap)

- **A1 (baixa).** O gate (plano §gate, item 3) fala em "as duas camadas de webhook", mas cada `app.use(caminho, raw,
  router)` vira **duas** camadas: são **quatro** (`rawParser`+`router` × 2), todas com o `regexp` do caminho. Escrever
  a lista fechada por (`name` ∈ {`rawParser`,`router`} **e** `regexp` casando `/webhooks/stripe` ou
  `/webhooks/stripe-connect`), e o `desligando` como `<anonymous>`.
- **A2 (baixa).** O gate da migration proíbe `DROP TRIGGER`/`DISABLE TRIGGER`/`DROP FUNCTION` posteriores, mas um
  `CREATE OR REPLACE FUNCTION aurea_recusa_alteracao_append_only` que devolva `OLD`/`NEW` neutraliza os quatro
  triggers sem nenhuma dessas palavras. Proibir também qualquer menção posterior ao nome da função e
  `DROP TABLE` das duas tabelas.
- **A3 (baixa).** O plano (§#111) manda o comentário do `NODE_ENV` dizer "(0022, 0034)", e a D3 compara com "a
  sobreposição de origens do CORS" — mas a regra da 0022 **não** depende de `NODE_ENV` (`env.ts:239-247`; único uso
  é `server.ts:31`). Citar só a 0034.
- **A4 (baixa, padrão).** O helper `comCookie` está planejado em `src/shared/http/testes/`, mas já existe
  `src/shared/testing/` (`sessao.ts`, `sessaoAdmin.ts`, `contaRecebimentoFalsa.ts`) — pôr lá (ex.: junto do
  `tokenDeSessao`), sem criar pasta nova de teste.
- **A5 (baixa).** R-3 cita só o painel; o agendar com bundle antigo e **qualquer** cookie na api (inclusive de
  terceiros no domínio, ex.: Cloudflare) também leva `403` nas mutações anônimas (reservar, pagar) até recarregar.
  Mesma mitigação (sem cliente em produção; clientes antes da api).
- **A6 (baixa).** A regra "qualquer cookie" faz o `x-aurea-cliente` virar requisito para toda mutação de browser
  com qualquer cookie no host da api — inclusive anônimas. Correto por desenho (D2), mas registrar na spec que um
  cliente novo de browser (ex.: um app futuro) **precisa** usar o header ou recebe `403`.
- **A7 (baixa).** O trigger torna impossível, sem mexer no gate, qualquer backfill/anonimização futura dessas tabelas
  (`adminEmail`, `ip`, nomes) — p.ex. uma exclusão de conta do lojista. É o comportamento pretendido ("à vista");
  registrar ao lado do R-50.
- **A8 (baixa, docs).** `apps/api/CLAUDE.md:23-25` ("Ordem dos middlewares") não menciona o filtro global; incluir
  uma linha (`helmet → cors → webhooks → exigeCabecalhoProprio → json → rotas`) no T14. O docblock do
  `cors.ts:25-28` diz que o CSRF same-site "está registrado no roadmap" — atualizar para apontar a 0034.

## Dimensões

- **Produto:** fecha os três itens da fatia 1a como o roadmap os descreve (`roadmap.md:36`): header próprio com gate
  de stack; recusa do `log` em produção; e, para o #50, a alternativa "declaração explícita de por que não" o
  segundo papel (R-50 com gatilho no #118).
- **Direção cross-app:** `contracts` (duas constantes, ao lado de `core/sessaoEsperada.ts:16`) → api → painel/agendar.
  Rebuild do contracts antes dos apps está no plano.
- **Invariantes:** isolamento e entitlement intocados (filtro só recusa, antes de qualquer leitura de sessão;
  `ensureAuthenticated`/`withTenant`/`ensureEntitlement` não mudam). Superfície pública: endurecida (cookie do
  consumidor sob a mesma regra; anônimas sem cookie seguem com rate-limit + zod + `exigeJson`; `403` uniforme).
- **Padrões:** `AppError` PT-BR, função nomeada para gate, gates por forma — conforme `apps/api/CLAUDE.md`. Ver A4/A8.
- **Escopo / tasks ↔ plano:** coerentes; T2–T5 cobrem os critérios 1–7, T8–T9 os 8–9, T10–T13 os 10–13. A DoD
  inclui o fluxo manual do Augusto (memória "quem testa").
- **Rollback:** #158 = uma linha no `app.ts`; #111 = um bloco no `superRefine`; #50 = migration nova com `DROP` +
  ajuste do gate (proibição consciente). Ordem de deploy segura declarada (clientes → api).
