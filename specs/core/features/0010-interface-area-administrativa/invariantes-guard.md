# Invariantes-guard — [0010] Interface da área administrativa

- Data: 2026-08-19
- Alvo: `spec.md` + `plan.md` + `tasks.md` da 0010, contra o código de
  `feat/0008-area-administrativa`
- Mandato: **falsificar** as 3 invariantes. Um cenário de violação plausível ⇒ NO-GO naquela
  invariante.

## Veredito

| Invariante | Veredito | Ajustes |
|---|---|---|
| **1. Isolamento por tenant** | **GO com ajustes** | A1, A2, A3 |
| **2. Entitlement** | **GO** | — |
| **3. Endurecimento da superfície** | **GO com ajustes** | A4 (🔴 registrar), A5 (verificado, não é achado) |

⚠️ Esta é a interface da **única superfície do Aurea que quebra a invariante 1 de propósito**, e
por isso o mandato aqui é diferente do usual: não é "a consulta filtra por tenant?" — é **"a
tela alarga a exceção?"**. Os três ajustes de isolamento são todos dessa forma.

---

## 1. Isolamento por tenant — GO com ajustes

### Tentativas de falsificação que **não** passaram

**F1 — "O front pode pedir dado de um tenant que não deveria ver."**
Não se sustenta, e não porque o front se comporta: porque **não existe tenant que o admin não
deva ver**. Essa é a exceção declarada da 0008 (`admin.ts:15-38`), fechada em cinco leituras
nomeadas e travada por `core/admin/routes.gate.spec.ts`. Digitar um UUID qualquer em
`/estabelecimentos/:tenantId` é uso previsto, não vazamento — a api valida o uuid e devolve 404
se não existe. Não há escalonamento a construir.

**F2 — "O front monta um `tenantId` que não veio da api e cruza dados."**
Não há campo para digitar UUID de tenant em tela nenhuma (crit. 24-33), e mesmo que houvesse,
cairia em F1. O `tenantId` da trilha é **filtro de alvo** e o plano o trata assim
(`admin.ts:325`).

**F3 — "Uma tela precisa de um dado a mais e alguém alarga o `select` da api."**
É o cenário mais plausível de todos, e é **o único caminho real de violação** desta spec. Está
barrado em três camadas: o critério 26 diz explicitamente que a resposta é uma spec e não um
`select`; o `routes.gate.spec.ts` da 0008 quebra a suíte da api; e a tarefa `x-25` repete a
regra no ponto de implementação. ⚠️ Ver **A1** — o cenário deixou de ser hipotético.

**F4 — "O app do admin alcança rota privada de tenant e o backend resolve um tenant."**
Duas travas independentes: `ensureAdmin` popula `req.admin` e **nunca** `req.user`/`req.tenant`
(`ensureAdmin.ts:87`), então nenhuma rota de `/admin` tem tenant a resolver; e um token de admin
**falha o `jwt.verify` do `ensureAuthenticated`** por ter segredo próprio (teste `a-29` da 0008,
nos dois sentidos). Some-se `withCredentials: false`: o app não manda cookie, então nem
acidentalmente ele chega autenticado como lojista.

### 🟡 A1 — a trilha não tem o nome do estabelecimento, e os três caminhos reflexos são ruins

`AuditoriaItem` traz `tenantId: string | null` e **nada mais** sobre o tenant
(`admin.ts:310-320`). O critério 30 manda a tela mostrar "sobre qual tenant". Quem implementar
tem três saídas, e a spec **não escolhe nenhuma**:

1. **UUID cru na coluna** — funciona, é honesto, é ilegível.
2. **`GET /admin/tenants/:id` por linha** — N+1 de requisições **e** N linhas no log de leitura
   cross-tenant (`registrarLeituraAdmin` está montado no router, `routes.ts:117`). Uma página de
   20 linhas da trilha viraria 21 leituras registradas. O log de leitura deixa de significar
   "o admin olhou este estabelecimento".
3. **Pedir à api para embutir o nome no `AuditoriaItem`** — é exatamente **alargar a projeção**,
   proibido pelo critério 26, e quebraria o `routes.gate.spec.ts`.

⚠️ O perigo é que **(3) é o caminho mais confortável** para quem estiver com a tela na frente e
não tiver lido a spec inteira. Uma spec que manda mostrar um dado sem dizer de onde ele vem
convida ao alargamento que ela mesma proíbe.

**Ajuste exigido:** a spec escolhe **(1) com link**, explicitamente:
- na **aba do detalhe**, o nome já é conhecido (estamos na página daquele tenant) → mostra o nome;
- na **tela própria**, mostra o id abreviado como **link** para `/estabelecimentos/:id` — zero
  requisição extra, zero linha de log, e um clique resolve;
- chegando pelo chip, o nome vem da navegação.

E registrar no roadmap, com o custo escrito: *"nome do estabelecimento na trilha exige embutir a
identidade no `AuditoriaItem` — alargamento da projeção fechada, precisa de spec própria"*.

### 🟡 A2 — `refetchOnWindowFocus` faz o log de leitura cross-tenant medir foco de janela

O TanStack Query v5 traz `refetchOnWindowFocus: true` por padrão. O plano manda usar TanStack
Query (§Dados do servidor) e **não desliga isso**.

Consequência concreta: `registrarLeituraAdmin` (`routes.ts:117`) registra **toda** leitura
cross-tenant em log estruturado — é a metade da decisão **D4** que cobre leitura. Com o padrão
ligado, cada alt-tab de volta ao navegador dispara refetch de todas as queries montadas e
**grava linhas de leitura que ninguém pediu**. Numa investigação de meia hora com a aba indo e
voltando, o log passa a dizer que o admin olhou aquele estabelecimento quarenta vezes.

Não é vazamento — o admin podia ler. É **corrupção do registro**: a D4 declara o log como
não-fonte-de-verdade, mas "não é fonte de verdade" não é licença para ele medir a coisa errada.

**Ajuste exigido:** `refetchOnWindowFocus: false` no `QueryClient` do app, com o comentário
citando o `registrarLeituraAdmin` como razão — não como preferência de performance.

### 🟡 A3 — o teste estrutural do front casa literais, e concatenação escapa

A tarefa `x-11` (ii) afirma que "todo literal `/admin/...` em `src/lib/api/**` está na
allowlist". Um `api.get("/admin" + caminho)` ou um `api.get(rotaVindaDeOutroLugar)` **não casa o
padrão** e passa pelo teste.

O teste é o espelho, do lado do front, do `routes.gate.spec.ts` — e aquele lê o **stack real do
router**, não o texto. O do front não tem stack para ler, então precisa da asserção pelo outro
lado.

**Ajuste exigido:** `x-11` (ii) ganha a metade inversa — **todo call-site de
`api.get/post/put/delete` em `src/lib/api/**` recebe um identificador importado de
`rotasAdmin.ts`**, nunca um literal de string nem uma expressão montada. Assim a fuga por
concatenação quebra a suíte em vez de passar por ela.

---

## 2. Entitlement — GO

Nada a falsificar, e a razão é estrutural, não comportamental.

- **Não existe assinatura da SeabraTech com a SeabraTech.** `ensureEntitlement` não aparece em
  rota nenhuma de `/admin` e não deve aparecer (`routes.ts:36-40`).
- O app **não consome rota de módulo**. A allowlist de `rotasAdmin.ts` tem 10 entradas, todas
  sob `/admin`, e o teste estrutural (com o ajuste **A3**) trava isso.
- O único contato de toda a superfície com um modelo de módulo é o `reserva.count` do L3
  (`ResumoPlataformaService.ts:56`), que **já existe**, não é tocado por esta spec, e é travado
  pelo item (v) do `routes.gate.spec.ts` — `reserva.findMany`, `servico.*` ou `profissional.*`
  dentro de `core/admin/` quebram a suíte.
- Não há caminho por onde o admin **conceda** entitlement: escrever em `Subscription` está fora
  de escopo desde a 0008 e o item (iv) do gate spec trava
  `subscription.(update|create|upsert)` dentro de `core/admin/`.
- Esta spec **não acrescenta rota de api nenhuma**, então não há rota nova que pudesse nascer
  sem o portão.

---

## 3. Endurecimento da superfície — GO com ajustes

### O que se sustenta

O `apps/admin` não é superfície pública: é privada de **plataforma**. O endurecimento que vale
está na api, **já existe e não é tocado** — rate-limit 5/15min no login e 10/15min no desafio
(`adminRateLimiter.ts`), bloqueio por conta no segundo fator (`contaDoDesafio.ts:47-49`), TOTP
obrigatório, zod em toda entrada, resposta genérica no passo 1 (`AutenticarAdminService.ts:52`),
zero `Set-Cookie` em desfecho nenhum, e `503` fail-closed sem segredo próprio
(`exigeConfiguracaoAdmin.ts`).

Do lado do front o endurecimento é **negativo** e é testado: sem storage (`x-11` i), sem cookie
(`withCredentials: false`, `x-9`), sem persistir `desafioToken` (`x-13`), sem guardar os códigos
de recuperação (`x-19`).

**F5 — "O túnel do N2 abre superfície de ataque nova."**
Não se sustenta como a spec já argumenta: `/admin/*` **já está na internet** pelo túnel da api
desde a 0008. O front serve JavaScript estático. Quem quiser atacar a área administrativa ataca
a api diretamente — e encontra o mesmo rate-limit, o mesmo TOTP e a mesma trilha.

### 🔴 A4 — `credentials: true` é global no cors, e a origem nova herda o direito

`app.ts:26`:
```
app.use(cors({ origin: env.CORS_ORIGINS, credentials: true, maxAge: 86400 }));
```

`credentials: true` vale para **toda** origem da whitelist, não por origem. Acrescentar
`https://seabratech-admin.exemplo.dev` ao `CORS_ORIGINS` (tarefa `a-2`) concede àquela origem o
direito de fazer requisições **com cookie** à api.

⚠️ **O `withCredentials: false` do app não é o que fecha isso.** Ele é uma opção do cliente
axios — quem concede é o navegador, a partir do cabeçalho que a api devolve. Um script rodando
na origem do admin pode fazer `fetch(api, { credentials: "include" })`, e o navegador **enviará
o cookie de sessão do lojista** de quem estiver logado no painel no mesmo navegador. É o
espelho exato do raciocínio do **D1** — o cookie é anexado pelo **destino**, e agora há uma
terceira origem autorizada a pedir esse destino com credencial.

**Calibragem honesta:** não é classe nova. As origens do painel e do agendar já têm esse mesmo
direito hoje, e a superfície de XSS do `apps/admin` é pequena (React, sem
`dangerouslySetInnerHTML`, e a única entrada externa renderizada é o `qrCodeDataUrl` num
`<img src>`, onde `javascript:` não executa). O que muda é que passa a haver **três** origens
com o direito, e a terceira é pública pelo túnel do N2.

**Não é NO-GO** porque não existe cenário de violação sem um XSS prévio na origem do admin, e
porque o remédio (cors por origem, com `credentials` só para painel e agendar) é **mudança de
comportamento da api** — fora do escopo declarado desta spec, que promete "zero mudança de
comportamento na api" e é o que torna o rollback trivial.

**Ajuste exigido:**
1. A spec **declara** este efeito na §Invariante 3, em vez de dizer só "duas origens nomeadas,
   sem curinga" — que é verdade e é insuficiente.
2. Vai para o roadmap com o custo escrito: *"`credentials: true` é global no cors; a origem do
   `apps/admin` não precisa dele. Estreitar exige um segundo middleware de cors e teste próprio"*.
3. O `apps/admin/CLAUDE.md` registra que o app **nunca** usa `credentials: "include"`, em fetch
   nenhum — porque a partir de agora isso funcionaria.

### ✅ A5 — o túnel serve o dev server do Vite; `.env` **não** é alcançável (verificado)

Pergunta legítima que o N2 levanta: num monorepo pnpm, o `server.fs.allow` do Vite tem como
default a **raiz do workspace**, e o dev server serve `/@fs/<caminho>`. Um túnel público para o
dev server tornaria `apps/api/.env` — que carrega `DATABASE_URL`, `JWT_SECRET`,
`ADMIN_JWT_SECRET`, `ADMIN_TOTP_KEY` e as chaves do Stripe — alcançável da internet.

**Verificado: não é.** O Vite 5.4.21 (o instalado) tem
`server.fs.deny = [".env", ".env.*", "*.{crt,pem}"]` por padrão
(`node_modules/.pnpm/vite@5.4.21_*/node_modules/vite/dist/node/chunks/dep-BK3b2jBa.js:63488`),
e `fs.strict` é `true`. Os `.env` são recusados.

O que **fica** exposto é o código-fonte do app pelo dev server — o que também vale para os
túneis do painel e do agendar desde que existem, e não é segredo (é o cliente de uma api cujas
rotas estão documentadas na spec). Registrado como fato, não como achado.

**Ajuste (barato):** o `.env` do próprio `apps/admin` não guarda segredo nenhum — só
`VITE_API_URL` — e por construção tudo que é `VITE_*` vai para o bundle público. Vale uma linha
no `CLAUDE.md` do app: **nunca colocar segredo num `VITE_*`**.

---

## Resumo dos ajustes a aplicar antes da implementação

| # | Onde | Ajuste |
|---|---|---|
| **A1** | `spec.md` crit. 30-32, `tasks.md` `x-29`/`x-31` | A trilha mostra id-link (tela própria) / nome (aba). **Nunca** embutir identidade no `AuditoriaItem`. Roadmap com o custo. |
| **A2** | `plan.md` §Dados do servidor, `tasks.md` `x-12` | `refetchOnWindowFocus: false`, com o comentário citando `registrarLeituraAdmin`. |
| **A3** | `tasks.md` `x-11` (ii) | Acrescentar a asserção inversa: todo call-site usa identificador de `rotasAdmin.ts`, nunca literal nem expressão montada. |
| **A4** | `spec.md` §Invariante 3, `x-4` (CLAUDE.md), roadmap | Declarar que `credentials: true` é global no cors e que a origem nova herda o direito; proibir `credentials: "include"` no app; custo no roadmap. |
| **A5** | `x-4` (CLAUDE.md) | Uma linha: nunca segredo em `VITE_*`. |

---

## Reverificação (2026-08-19, após o `/spec-critique`)

Os cinco ajustes foram aplicados, e o `critique.md` acrescentou um achado que **reforça** a
invariante 1 por um caminho que este guard não tinha visto.

| # | Aplicado em | Confere? |
|---|---|---|
| **A1** — trilha por id-link, nunca N+1 nem nome embutido | `spec.md` crit. 33 · `tasks.md` `x-30` | ✅ com as duas saídas fáceis nomeadas e proibidas |
| **A2** — `refetchOnWindowFocus: false` citando `registrarLeituraAdmin` | `plan.md` §Dados do servidor · `tasks.md` `x-10` | ✅ |
| **A3** — asserção inversa no teste de rotas | `plan.md` §Os testes · `tasks.md` `x-11` (ii) | ✅ as duas metades |
| **A4** — `credentials: true` global declarado + proibido no app | `spec.md` §Invariante 3 · `tasks.md` `x-3` (regra 4) · `r-4` (roadmap) | ✅ |
| **A5** — nunca segredo em `VITE_*` | `tasks.md` `x-3` (regra 5) | ✅ |

### 🟢 O achado do critique que fortalece a invariante 1

O **B1** (datas atravessando a borda como `string` tipadas como `Date`) parecia bug de
formatação. A correção — validar a saída com os schemas do contrato no cliente do admin — tem um
efeito de invariante que nenhum dos dois validadores tinha antecipado:

> **O zod remove chave desconhecida.** Com o `.parse()` no cliente, a projeção fechada deixa de
> ser uma promessa escrita na spec e vira **mecanismo de runtime no front**. Um campo que a api
> passasse a devolver por engano — ou por alguém alargando um `select` sem passar por spec — é
> **descartado antes de chegar à tela**.

Isso fecha o cenário **F3** (o único caminho real de violação que este guard encontrou) por uma
quarta camada, além do critério, do `routes.gate.spec.ts` e da tarefa: agora o alargamento
também **não teria efeito visível**, o que remove o incentivo.

### 🟡 Um ajuste que a reverificação acrescenta

**A6 — o varredor cego para `.tsx`** (achado **B6** do critique). Não é achado de invariante no
sentido usual, mas é uma **trava de invariante que não travava**: o guarda de `localStorage`
copiado do modelo da casa filtra `.endsWith(".ts")`, e o `SessaoAdminContext` — o arquivo que a
D1 existe para proteger — é `.tsx`. Aplicado em `tasks.md` `x-11` (i), com o aceite exigindo que
`localStorage` **num `.tsx`** quebre a suíte.

## Veredito final

| Invariante | Veredito |
|---|---|
| **1. Isolamento por tenant** | **GO** — ajustes A1, A2, A3, A6 aplicados; e o B1 acrescenta uma camada. |
| **2. Entitlement** | **GO** — sem exceção nova, sem rota nova, sem rota de módulo consumida. |
| **3. Endurecimento da superfície** | **GO** — A4 declarado e mitigado por regra + roadmap; A5 aplicado; a exposição do túnel verificada (`.env` bloqueado pelo `fs.deny` do Vite). |
