# Plano — [0034] Segurança da Trilha 1a — CSRF por cabeçalho próprio, e-mail em log recusado em produção e trilha imutável no banco

## Design técnico

### #158 — `exigeCabecalhoProprio` (novo, `apps/api/src/shared/http/middlewares/exigeCabecalhoProprio.ts`)

```ts
const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

export function exigeCabecalhoProprio(req: Request, _res: Response, next: NextFunction): void {
  if (METODOS_SEGUROS.has(req.method)) return next();
  if (!req.headers.cookie) return next();               // sem credencial ambiente, sem CSRF
  if (req.header(HEADER_REQUISICAO_PROPRIA)) return next();
  next(new AppError("Requisição recusada.", 403, CODIGO_REQUISICAO_SEM_CABECALHO));
}
```

- **Função nomeada** (o gate a acha por `.name`, como o `exigeJson`).
- Lê o header **cru** `req.headers.cookie` (não `req.cookies`): independe do `cookieParser` e da posição dele, e
  qualquer cookie conta (D2). Cookie vazio (`Cookie:` sem valor) é tratado como ausente — o navegador não manda
  header vazio, e sem valor não há credencial.
- Qualquer valor não vazio do header vale: a defesa é o **preflight** que o header força, não o valor. O cliente
  manda `"1"`.
- Erro pelo `AppError` → `errorHandler` (forma `{ status, message, code }`). A mensagem é genérica e igual para
  todo caso (não revela se o cookie é válido).

**Montagem no `app.ts`** — logo depois do `app.use("/webhooks/stripe-connect", …)` e antes do `express.json()`:

```ts
// core/0034 (#158): CSRF de requisição simples. ⚠️ POSIÇÃO: depois do CORS e dos webhooks, antes do json e das rotas.
app.use(exigeCabecalhoProprio);
app.use(express.json());
```

Antes do `express.json()` de propósito: recusa sem parsear 100 kb de corpo. Depois do `corsPorOrigem`: o `403`
sai com os headers de CORS da origem permitida (o painel consegue ler o `code`). O preflight `OPTIONS` é resolvido
no `corsPorOrigem` e nem chega aqui; se chegar, é método seguro.

### #158 — contrato (`packages/contracts/src/core/requisicaoPropria.ts`, novo; exportado no índice do core)

```ts
/** Header que toda requisição do painel e do agendar manda (core/0034). … docblock: força preflight; nome
 *  único nos dois lados pelo mesmo motivo do HEADER_SESSAO_ESPERADA. */
export const HEADER_REQUISICAO_PROPRIA = "x-aurea-cliente";
export const CODIGO_REQUISICAO_SEM_CABECALHO = "REQUISICAO_SEM_CABECALHO";
```

### #158 — clientes

- **painel** (`src/lib/api.ts:27`): `axios.create({ …, headers: { [HEADER_REQUISICAO_PROPRIA]: "1" } })`. O
  interceptor do `x-aurea-sessao` (`:55-65`) só faz `set`/`delete` do **outro** header — não toca este.
- **agendar** (`src/lib/api.ts:13`): o mesmo. O `x-tenant-slug` continua por chamada (`lib/api/agendamento.ts`).
- O upload `FormData` (`painel lib/api/agendamento.ts:181-186`) passa pela mesma instância e leva o header; o axios
  só remove o `Content-Type` para o navegador pôr o boundary.
- Testes: `painel/src/lib/api.sessao.spec.ts` (ou um `api.requisicaoPropria.spec.ts` ao lado) e um
  `agendar/src/lib/api.spec.ts` novo conferem `api.defaults.headers[HEADER_REQUISICAO_PROPRIA] === "1"` e que uma
  requisição montada (adapter de teste) sai com o header, inclusive `post` sem corpo e com `FormData`.

### #158 — gate de stack (`apps/api/src/shared/http/requisicaoPropria.gate.spec.ts`, novo)

Lê `createApp()._router.stack` (nível do app):
1. `exigeCabecalhoProprio` aparece **exatamente uma vez**.
2. Índices: `corsPorOrigem` < webhooks (as duas camadas cujo `regexp` casa `/webhooks/stripe` e
   `/webhooks/stripe-connect`) < `exigeCabecalhoProprio` < `jsonParser` < `cookieParser` < router `routes` (por
   identidade do `handle`) < `errorHandler`.
3. **Lista fechada do que vem antes:** toda camada anterior tem `name` em `{query, expressInit, helmetMiddleware,
   corsPorOrigem}` ou é uma das **quatro** camadas de webhook (`rawParser` + `router` de cada um, pelo `regexp` do
   caminho), e, com `desligando`, a anônima do `Connection: close` (`<anonymous>`) — o gate monta o app **com** a
   opção, para cobrir o caso. Uma rota nova montada antes do filtro quebra o gate. (Nomes medidos na express 4.22.2
   instalada — critique A1.)
4. Nenhum router abaixo (walker de `sessaoEsperada.gate.spec.ts:39-62`) monta `exigeCabecalhoProprio` de novo — a
   regra é única e global.
5. O `errorHandler` é a **única** camada de 4 argumentos (`handle.length === 4`) no app e em todos os routers: um
   middleware de erro que chamasse `next()` sem erro retomaria a cadeia depois do `403` (guard A1).

### #158 — testes HTTP (`apps/api/src/shared/http/requisicaoPropria.http.spec.ts`, novo)

Com o Prisma stubado como nos demais `*.http.spec.ts`, e espiões nos serviços para provar "não chegou":
- Matriz "com `Cookie: aurea.token=qualquer`, sem header ⇒ 403 `REQUISICAO_SEM_CABECALHO`": `POST /auth/logout`;
  `POST /modules/agendamento/reservas/r1/cancelar`; `POST …/pagamentos/sessoes/s1/reembolso-manual`;
  `DELETE …/bloqueios/b1`; `POST …/personalizacao/imagem` (`.attach` multipart); `PUT /estabelecimento/nome` com
  `Content-Type: text/plain`; `POST /assinatura/portal`; `PATCH …/servicos/x/ativo`;
  `POST /modules/agendamento/public/slug/consumidor/sair` com `Cookie: aurea.consumidor=…`. Em cada uma, o
  `ensureAuthenticated`/serviço não é chamado (espião do `jwt.verify` ou do serviço com 0 chamadas).
- Mesma matriz **com** o header ⇒ status ≠ 403-deste-código (segue para 401/404/… de hoje).
- Sem cookie e sem header: `POST /auth/login` com JSON segue para o caminho de hoje; `POST …/reservas/r1/cancelar`
  com bearer ⇒ não é 403 deste filtro.
- `GET /auth/me` e `OPTIONS` com cookie e sem header ⇒ não é 403.
- O `403` sai com `Access-Control-Allow-Origin` para uma origem de `CORS_ORIGINS`.

### #158 — ajuste dos testes existentes

Os arquivos que mandam `Cookie` em mutação passam a mandar o header também (por um helper
`comCookie(req, valor)` em `apps/api/src/shared/testing/comCookie.ts` (pasta que já existe — critique A4) que faz os dois `.set`, ou `.set` direto
onde só há uma chamada): `trocaSenha.http.spec.ts` (2), `recebimentos.http.spec.ts` (2), `cobranca.http.spec.ts`
(helper `postar`, :88-90), `estabelecimento.http.spec.ts` (2), `consumidor.http.spec.ts` (~24, inclusive o `415`
de `text/plain` em :341-351, que precisa do header para continuar testando o `exigeJson`),
`minhasReservas.http.spec.ts` (2), `sessaoEsperada.http.spec.ts` (3). `assinatura.http.spec.ts` e
`oportunista.http.spec.ts` só fazem `GET` com cookie — conferir na implementação. Os testes por **bearer** não
mudam (critério 3 da spec).

### #111 — `env.ts`

No `superRefine` (`env.ts:224`), um bloco novo:

```ts
if (v.NODE_ENV === "production" && v.EMAIL_TRANSPORTE !== "ses") {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["EMAIL_TRANSPORTE"],
    message: `EMAIL_TRANSPORTE=${v.EMAIL_TRANSPORTE} em produção: o "log" escreve códigos de acesso e links de redefinição no log, e o "ethereal" loga a URL que abre o e-mail. Configure EMAIL_TRANSPORTE=ses.` });
}
```

- O comentário do `NODE_ENV` (`env.ts:38-40`) ganha: "e para recusar configuração insegura no boot (0034)" (o único
  uso hoje é o aviso do `server.ts:31`, que sai — critique A3).
- `server.ts:22-37`: o aviso sai, com uma linha dizendo que a validação mora no `env.ts` desde a 0034.
- `avisarConfiguracaoCobranca.ts:7` e `.spec.ts:8` citam o aviso — ajustar o texto (não muda comportamento).
- `container.ts:39-46` e `LogCanal.ts`: docblock diz "só fora de produção (0034)".
- `.env.prod.example`: `NODE_ENV=production` no topo, com a frase do R-2.
- Teste: `apps/api/src/env.email.spec.ts` (novo, no molde do `env.cors.spec.ts`, usando `schemaEnv.safeParse` com
  um objeto base válido): produção × {ausente, `log`, `ethereal`} ⇒ falha com `path` `EMAIL_TRANSPORTE`;
  produção × `ses` ⇒ ok; `development` × `log` ⇒ ok; `test` × ausente ⇒ ok.

### #50 — migration `apps/api/prisma/migrations/<timestamp>_0034_trilhas_append_only/migration.sql`

Criada com `prisma migrate dev --create-only --skip-generate` (vazia, o schema não muda) e escrita à mão:

```sql
-- core/0034 (#50): append-only garantido pelo BANCO para todo caminho de escrita do app.
-- ⚠️ Não resiste à credencial de dono (DROP/DISABLE TRIGGER) — ver R-50 da spec.
CREATE FUNCTION aurea_recusa_alteracao_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A tabela % é append-only: % recusado (core/0034).', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER auditoria_admin_sem_alteracao BEFORE UPDATE OR DELETE ON "auditoria_admin"
  FOR EACH ROW EXECUTE FUNCTION aurea_recusa_alteracao_append_only();
CREATE TRIGGER auditoria_admin_sem_truncate BEFORE TRUNCATE ON "auditoria_admin"
  FOR EACH STATEMENT EXECUTE FUNCTION aurea_recusa_alteracao_append_only();
CREATE TRIGGER historico_nome_estabelecimento_sem_alteracao BEFORE UPDATE OR DELETE ON "historico_nome_estabelecimento"
  FOR EACH ROW EXECUTE FUNCTION aurea_recusa_alteracao_append_only();
CREATE TRIGGER historico_nome_estabelecimento_sem_truncate BEFORE TRUNCATE ON "historico_nome_estabelecimento"
  FOR EACH STATEMENT EXECUTE FUNCTION aurea_recusa_alteracao_append_only();
```

- `EXECUTE FUNCTION` exige Postgres ≥ 11 — o compose usa `postgres:16-alpine`.
- O Prisma não modela trigger: `migrate dev` não acusa drift nem tenta removê-lo; `migrate reset` derruba o schema
  inteiro (não é `TRUNCATE`) e recria pela migration.
- Nenhuma FK aponta para as duas tabelas (`schema.prisma:799-848`), então nenhum `ON DELETE CASCADE` de outra
  tabela esbarra no trigger.
- **Gate de texto** (`apps/api/src/core/trilhasAppendOnly.gate.spec.ts`, novo): acha a pasta `*_0034_trilhas_append_only`
  e confere, no SQL, os quatro `CREATE TRIGGER` (tabela × `UPDATE OR DELETE … FOR EACH ROW` / `TRUNCATE … FOR EACH
  STATEMENT`) e que nenhuma migration **posterior**, sem diferenciar caixa, contém `DROP TRIGGER`, `DISABLE TRIGGER`,
  `ENABLE REPLICA TRIGGER`, `ENABLE ALWAYS TRIGGER`, **qualquer** menção a `aurea_recusa_alteracao_append_only`
  (pega `CREATE OR REPLACE`/`ALTER`/`DROP FUNCTION`), nem `DROP TABLE`/`RENAME` de `auditoria_admin` ou
  `historico_nome_estabelecimento` (o Prisma gera drop+create em certas mudanças de modelo, e o trigger sumiria junto).
  Sumir com o trigger exige mudar o gate, à vista (critique A2, guard A2).
- **Prova no banco** (manual, no Postgres local, registrada no fechamento): `INSERT` de uma linha de teste dentro de
  `BEGIN; … ROLLBACK;` passa; `UPDATE`, `DELETE` e `TRUNCATE` dentro de transação são recusados com a mensagem.
  Tudo em transação com `ROLLBACK` — nada fica gravado.
- Docs: `RegistrarAuditoriaService.ts:35-45`, o comentário do `HistoricoNomeEstabelecimento` (`schema.prisma:824-826`)
  e `routes.gate.spec.ts:74` trocam "garantia de código, não de banco" por "código + trigger no banco (0034); não
  contra o dono (R-50)".

### Docs

- `apps/api/CLAUDE.md` (filtro global: todo cliente de navegador manda o header) e o docblock de `shared/http/cors.ts:25-28`
  (apontar para a 0034 em vez de "registrado no roadmap") — critique A8.
- `specs/system/invariantes.md` §3: parágrafo "CSRF (core/0034)" — o filtro global, a posição, a regra
  (método não seguro + cookie ⇒ header), o gate. §1 (ou nota no admin): append-only por trigger + R-50.
- `specs/system/roadmap.md`: #158 ✅, #111 ✅, #50 ✅ (trigger; papel separado como risco aceito, volta com o #118),
  e a tabela "Próximo passo" com 1a ✅. Nenhum item novo (regra do congelamento).
- Fecho da spec com a prova do banco e os números dos testes.

## Mudanças no contrato (@aurea/contracts)

`HEADER_REQUISICAO_PROPRIA` e `CODIGO_REQUISICAO_SEM_CABECALHO` (constantes; nenhum schema zod). Consumidores: api
(middleware), painel e agendar (`axios.create`). Rebuild do contracts antes dos apps (memória "dist velho").

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Inalterado. O filtro só recusa, roda antes de qualquer leitura de sessão e não escreve em `req`. Os triggers não leem dado. | `app.ts:85-89` (posição nova antes de `routes`); `ensureAuthenticated.ts:52-161` intocado; `withTenant` intocado |
| Entitlement | Inalterado. Filtro vem antes da cadeia `ensureAuthenticated → withTenant → ensureEntitlement`; recusar nunca libera recurso. | `modules/agendamento/routes.ts:98-102` intocado; gate G-api2 de `sessaoEsperada.gate.spec.ts:89-111` segue verde |
| Superfície pública endurecida | O cookie do consumidor (`aurea.consumidor`, 0023) cai na mesma regra; anônimas sem cookie mantêm rate-limit, zod e `exigeJson`. O `403` é uniforme. | `publicRoutes.ts:297,321,353` (`exigeJson`) intocado; `publicRoutes.gate.spec.ts:221-234` segue verde; `cookieConsumidor.ts:23-37` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O CORS não fixa `allowedHeaders`, então reflete o `Access-Control-Request-Headers` e o preflight com `x-aurea-cliente` passa para `CORS_ORIGINS` | ✅ | `shared/http/cors.ts:60-75` (só `origin`, `credentials`, `maxAge`) |
| Uma origem fora de `CORS_ORIGINS` não passa no preflight com header próprio | ✅ | `cors.ts:94+` (preflight recusado = 204 sem headers CORS); `core/0022` |
| Painel e agendar têm **uma** instância axios cada, e toda chamada à api passa por ela | ✅ | `painel/src/lib/api.ts:27`, `agendar/src/lib/api.ts:13` (únicos `axios.create`; único `fetch` é BrasilAPI em `painel/src/hooks/useFeriados.ts:16`) |
| Nenhum fluxo do browser faz mutação na api sem axios (form, `sendBeacon`, navegação) | ✅ | leitor do painel/agendar: `window.location.assign` só para URLs do Stripe e rotas internas |
| O admin não manda cookie | ✅ | `admin/src/lib/api.ts:18-20` (`withCredentials:false`), `admin/src/guardas.gate.spec.ts:179-181`; `admin.http.spec.ts:164-174` (sem `Set-Cookie`) |
| Os webhooks terminam a resposta antes do filtro e o Stripe não manda cookie | ✅ | `app.ts:64-82` |
| Rotas anônimas que criam sessão recusam corpo não-JSON | ✅ | `express.json()` sem opções (`app.ts:84`) deixa `{}`; `/consumidor/entrar` tem `exigeJson` (`publicRoutes.ts:321`); login/confirmar validam por zod |
| Nenhum `GET` muta estado por escolha de quem chama | ✅ (R-4) | lista de `.get(` dos routers: leituras; `GET /recebimentos` relê o Stripe (idempotente) |
| Nada usa `method-override` | ✅ | `grep` sem resultado |
| Postgres ≥ 11 (`EXECUTE FUNCTION`) | ✅ | `docker-compose.yml` `postgres:16-alpine` |
| Nada faz `UPDATE`/`DELETE`/`TRUNCATE` legítimo nas duas tabelas | ✅ | gates de texto `routes.gate.spec.ts:224-230`, `estabelecimento.gate.spec.ts:102`; `scripts/admin.ts:102,132,154` só `create` |
| Os testes não tocam banco real (o trigger não quebra a suíte) | ✅ | `vitest.config.ts` ("o Prisma é stubado") |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/core/requisicaoPropria.ts` (novo) + export no índice.

### api
- `src/shared/http/middlewares/exigeCabecalhoProprio.ts` (novo); `src/app.ts` (montagem).
- `src/shared/http/requisicaoPropria.gate.spec.ts`, `src/shared/http/requisicaoPropria.http.spec.ts` (novos).
- `src/shared/testing/comCookie.ts` (novo, se usado em mais de um arquivo) + os ~7 specs por cookie.
- `src/env.ts`, `src/env.email.spec.ts` (novo), `src/server.ts`, `.env.prod.example`, docblocks (`container.ts`,
  `LogCanal.ts`, `avisarConfiguracaoCobranca.ts/.spec.ts`).
- `prisma/migrations/<ts>_0034_trilhas_append_only/migration.sql` (novo); `src/core/trilhasAppendOnly.gate.spec.ts`
  (novo); docblocks (`RegistrarAuditoriaService.ts`, `schema.prisma` — só comentário, `routes.gate.spec.ts`).

### painel
- `src/lib/api.ts` (header padrão) + teste.

### agendar
- `src/lib/api.ts` (header padrão) + `src/lib/api.spec.ts` (novo).

## Ordem de execução

contracts (constantes, build) → api #158 (middleware, montagem, gate, HTTP, ajuste dos specs) → painel/agendar
(header + testes) → api #111 (env + spec + server) → api #50 (migration, aplicar no dev, prova, gate, docs) → docs
(invariantes, roadmap, fecho).

## Riscos / rollback

- **Rollback do #158:** tirar a linha do `app.ts` (o header nos clientes é inofensivo sem o filtro). Ordem de deploy
  segura: clientes primeiro, api depois (R-3).
- **Rollback do #111:** reverter o bloco do `superRefine`.
- **Rollback do #50:** migration nova com `DROP TRIGGER … ; DROP FUNCTION …` (e ajuste do gate, que a proíbe de
  propósito).
- Migration no dev: seguir a memória "migrations no dev" (`--skip-generate`, não derrubar o pai do `ts-node-dev`).
- Riscos aceitos R-50, R-1 a R-4: ver a spec.
