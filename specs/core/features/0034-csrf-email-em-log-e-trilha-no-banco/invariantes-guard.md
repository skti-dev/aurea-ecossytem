# invariantes-guard — [0034] (plano, antes de implementar)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida (e a privada, pelo CSRF) | **GO com ajustes** (A1–A3, nenhum bloqueia; todos abaixo de médio) |

Nenhum cenário de violação de severidade média ou maior foi construído contra o desenho. Pela regra do
congelamento, os achados abaixo de médio vão como **ajustes sugeridos** (baratos, dentro dos gates que o plano já
cria) e **riscos aceitos** — nenhum vira item novo do roadmap.

## 1. Isolamento por tenant — GO

- O filtro lê só `req.method`, `req.headers.cookie` e o header novo; não escreve em `req` e não chama `next()` com
  usuário/tenant (plano §"#158 — exigeCabecalhoProprio"). O tenant privado continua vindo do usuário autenticado
  (`ensureAuthenticated.ts:23-29` lê cookie ou `authorization`, nada de header/param novo); o público, do slug.
- Cookie de terceiro (ex.: `__cf_bm` do Cloudflare, `CF_Authorization`) só **acrescenta** exigência — não entra
  em `req.cookies[aurea.token|aurea.consumidor]` com outro nome e não escolhe tenant.
- Triggers do #50 não leem nem escrevem dado de tenant.

## 2. Entitlement — GO

- O filtro vem antes de `ensureAuthenticated → withTenant → ensureEntitlement` (`modules/agendamento/routes.ts:98-102`)
  e **só recusa** (`next(err)`). Conferido o caminho do erro: o único middleware de erro do app é o `errorHandler`
  (`shared/http/errorHandler.ts:8`; grep de handlers de 4 argumentos em `src/` sem outro resultado), e o
  `Router` do Express (aridade 3) é pulado por `handle_error` — não há como um `next(err)` do filtro "voltar" à
  cadeia normal e alcançar uma rota de módulo. O `receberImagem` (`routes.ts:80-88`) converte erro do multer, mas
  roda depois do portão e não vê o erro do filtro.
- Carve-outs (token, `/consumidor/sair`) não mudam: o filtro não as libera de nada; com cookie elas passam a exigir
  o header como qualquer outra, e o agendar o manda.
- Webhooks continuam antes (`app.ts:64-82`) e fora do portão como já declarado (exceção do webhook/job em
  `invariantes.md` §2) — o filtro não altera isso.

## 3. Superfície pública endurecida (e CSRF da privada) — GO com ajustes

### Cenários tentados que se sustentam

- **Rota antes do filtro:** só helmet, CORS, o anônimo do `Connection: close` e os dois webhooks (`app.ts:27-82`),
  e o gate de lista fechada (plano, gate item 3) quebra com uma rota nova antes. Nenhuma sub-app `express()` nem
  `router.all` em `src/` (grep).
- **GET/HEAD que muta:** todos os `.get(` dos routers (`auth/routes.ts:160`, `recebimentos/routes.ts:36`,
  `subscriptions/routes.ts:56,76`, `tenants/routes.ts:23`, `agendamento/routes.ts:105-449`,
  `publicRoutes.ts:102-404`) são leituras; `HEAD` só alcança handler de `GET`. Resíduo: os `GET` com
  `comSessaoConsumidor` (`publicRoutes.ts:341,388,408`) **renovam** a sessão do consumidor; uma navegação de topo
  cross-site (cookie Lax) a estende — sem ganho para o atacante (R-G2). `GET /recebimentos` relê o Stripe (R-4).
- **Method override / métodos exóticos:** sem `method-override` (grep); `PUT/PATCH/DELETE` cross-site já exigiam
  preflight; llhttp só aceita método em maiúsculas.
- **Mutação que lê query em vez de corpo:** os `req.query` em `src/` são todos de `GET` (`admin/routes.ts:128,145`,
  `publicRoutes.ts:120,129,392`, `agendamento/routes.ts:263,342,415,452-453`).
- **Tipos de corpo / `sendBeacon` / `fetch no-cors` / `<form>` `text/plain` ou `multipart`:** todos saem sem o
  header (no-cors descarta header não safelisted; `sendBeacon` não aceita header) e, com qualquer `Cookie`, caem no
  403 **antes** do `express.json()` e do multer. Os `{}` estritos (`recebimentos/routes.ts:58`,
  reembolso-manual) e as rotas sem corpo (logout, cancelar, três DELETEs) ficam cobertos sem depender do zod.
- **Cookie do consumidor com `path` do slug** (`cookieConsumidor.ts:23-29`): o filtro não olha caminho nem nome —
  qualquer `Cookie` conta. Variar a caixa do slug (Express casa sem caixa, cookie casa com caixa) só faz o cookie
  **não** ir, e aí não há credencial a sequestrar (a rota segue anônima, com rate-limit/zod de hoje).
- **`/consumidor/sair`, `/reservas/:id/confirmar`, `/reservas/:id/pagamento`, `POST /reservas` com sessão
  opcional** (`publicRoutes.ts:147-239,351`): com o cookie do consumidor ⇒ 403 sem header; o agendar já mandava
  `x-tenant-slug` (preflight), então só o `<form>`/beacon era o furo, e ele fecha.
- **Login-CSRF** (`auth/routes.ts:62`, `onboarding/routes.ts:78`, `publicRoutes.ts:319-321`): sem cookie o filtro
  não age, mas `LoginInput`/`ConfirmarCadastroInput` exigem campos e o `express.json()` deixa `{}` para qualquer
  tipo simples (incluindo `text/plain; application/json`, que o `type-is` não aceita como JSON); `/consumidor/entrar`
  tem `exigeJson`. Com cookie, 403. Sustenta-se.
- **Oráculo do 403:** o filtro não valida o cookie (só presença), a mensagem é única, e roda antes de qualquer
  leitura de sessão — não distingue cookie válido de inválido. Status de resposta cross-site não é legível.
- **Alavanca de DoS por cookie de terceiro** (`__cf_bm`, `CF_Authorization`, cookie jogado por subdomínio irmão):
  os únicos clientes de navegador são o painel e o agendar, ambos com uma única instância axios
  (`painel/src/lib/api.ts:27`, `agendar/src/lib/api.ts:13`; o `fetch` restante é BrasilAPI,
  `useFeriados.ts:16`; os `<form>` são `onSubmit` do React) e passam a mandar o header sempre — o header por
  chamada (`agendar/src/lib/api/agendamento.ts`) é mesclado com o default pelo axios. O admin não manda cookie
  (`withCredentials:false`). Stripe não guarda cookie. Não há cliente legítimo que caia no 403.
- **Rate-limit pulado pelo 403:** o filtro roda antes dos limitadores, mas a recusa não lê banco nem corpo — não é
  amplificação.

### Ajustes sugeridos (não bloqueiam; todos < médio)

- **A1 (baixa — regressão futura do #158).** Um middleware de erro (4 argumentos) que um dia chame `next()` **sem**
  erro dentro de `routes` retomaria a cadeia normal depois do `next(err)` do filtro e alcançaria a rota — bypass
  silencioso. Hoje não existe (só `errorHandler`). Sugestão: o gate de stack (T3) também afirma que, no app e em
  todo router abaixo (o mesmo walker do item 4), a única camada com `handle.length === 4` é o `errorHandler`.
- **A2 (baixa — regressão futura do #50).** O gate do T12 promete que "sumir com o trigger exige mudar o gate", mas
  só proíbe `DROP TRIGGER`/`DISABLE TRIGGER`/`DROP FUNCTION`. Passam: `CREATE OR REPLACE FUNCTION
  aurea_recusa_alteracao_append_only` (corpo que faz `RETURN OLD`), `ALTER FUNCTION … `, `DROP TABLE
  "auditoria_admin"`/`"historico_nome_estabelecimento"` (o Prisma gera drop+create em certas mudanças de modelo — os
  triggers somem com a tabela), `ALTER TABLE … RENAME`, `ENABLE REPLICA TRIGGER`. Sugestão: casar sem caixa e com
  espaço flexível, e incluir esses padrões (função por nome; as duas tabelas com `DROP TABLE`/`RENAME`/`TRIGGER`).
- **A3 (baixa — reforço do R-2/#111).** Hoje nada mais depende de `NODE_ENV` (só o aviso do `server.ts:31`), então
  esquecê-lo em produção é plausível e reabre o `log`. Sugestão barata: tratar `COOKIE_SECURE=true` como segundo
  sinal de produção na mesma regra (produção **ou** `COOKIE_SECURE` ⇒ `ses`), ou registrar no R-2 por que não.
  Caso contrário fica como está, aceito no R-2.

### Riscos aceitos sugeridos (abaixo de médio — sem item novo no roadmap)

- **R-G1 (baixa, pré-existente) — login-CSRF por cookie tossing.** Quem executa JS num subdomínio irmão do mesmo
  site pode gravar `aurea.token=<sessão do atacante>` com `Domain=` do site e `path` mais longo; o painel da vítima
  passa a operar na conta do atacante, **com** o header (o próprio painel o manda). Não é CSRF de requisição
  simples e não é aberto pela 0034. Mitigação parcial já existe: vítima logada recebe `409 SESSAO_DIVERGENTE`
  (0018). Fechamento futuro possível: prefixo `__Host-` no `aurea.token` (`sessionCookie.ts:5`, `path:"/"` já
  compatível). Precondição forte (JS num irmão do site).
- **R-G2 (baixa) — `GET` renova a sessão do consumidor.** Navegação de topo cross-site estende a sessão; nenhuma
  escolha do atacante, nenhum dado lido (cabe no R-4).
- **R-G3 (baixa, fora do #111) — conteúdo do e-mail na fila.** O job de notificação guarda o conteúdo no Redis
  (`BullMqFilaNotificacoes.ts:32-33`: 1 h concluído, 24 h falho). Não é log; Redis é infraestrutura interna.

## #111 — outros caminhos de log

`LogCanal.ts:14-16` e `EmailCanal.ts:34` (preview do ethereal) são os únicos que imprimem conteúdo; a regra do
`superRefine` recusa os dois em produção. Os demais `console.*` de `src/` levam ids e mensagens de erro do
Stripe/BullMQ (`workerBullMq.ts:62,96` monta contexto "só ids e tipo"; `publicRoutes.ts:313` só `e.message`). O
`criarTransporteEmail` não tem fallback de `ses` para `ethereal` (`transporteEmail.ts:23-45`). Sustenta-se, com o
R-2 (A3).

## #50 — caminhos legítimos e bypass pela conexão do app

- Escritas nas duas tabelas: só `create` (`RegistrarAuditoriaService.ts:76,84`, `AlterarNomeEstabelecimentoService.ts:63`,
  `scripts/admin.ts:102,132,154`); leitura em `ListarAuditoriaService.ts:42-43`. O `seed.ts` não as toca. Nenhuma
  FK em nenhum sentido (`schema.prisma:799-848`, "sem relação Prisma … de propósito") — nenhum cascade de
  `DELETE`/`TRUNCATE … CASCADE` esbarra no trigger. Nada no repositório faz `TRUNCATE`/`migrate reset` scriptado.
- SQL cru em `src/`: só `$queryRaw` tagueado do `pg_try_advisory_xact_lock` (`ocupacao.ts:121`); **nenhum**
  `$executeRawUnsafe`/`$queryRawUnsafe` — não há caminho do app até `ALTER TABLE … DISABLE TRIGGER`. O dono da
  `DATABASE_URL` ainda pode (R-50, aceito na spec).
- Testes com Prisma stubado: o trigger não quebra a suíte.
