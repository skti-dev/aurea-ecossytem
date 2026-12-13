# Guarda das invariantes — [0008] Área administrativa

> `/invariantes-guard` sobre `spec.md` + `plan.md` + `tasks.md`. **Plano não implementado.**
> Mandato: falsificar. Data: 2026-08-18 · Confiança: **alta** (cenários construídos contra o
> código real, não contra o texto da spec).

## Veredito

| Invariante | Veredito |
|---|---|
| **1. Isolamento por tenant** | **NO-GO → GO com ajustes** (**A1**, **A2**) |
| **2. Entitlement** | **GO** |
| **3. Superfície endurecida** | **GO com ajustes** (**A3**, **A4**, **A5**, **A6**) |

O **A1** é um cenário de vazamento **cross-tenant dentro da própria área administrativa** —
e, ironicamente, ele existe *por causa* da exceção: quando "cruzar tenants" está autorizado, é
fácil parar de escrever `tenantId` em consultas que continuam precisando dele.

---

## 🔴 A1 — a exceção autoriza L1/L3 a cruzar; ela **não** autoriza consulta sem `tenantId`

`plan.md` §5 descreve **L2** assim:

> `tenant.findUnique` + `user.count` + `user.findFirst({role:"owner"})`

O terceiro termo não tem `tenantId`. Escrito literalmente, ele devolve **o primeiro `owner` da
tabela `users` inteira** — que é o owner de outro estabelecimento.

**Cenário concreto:**

1. Admin abre `/admin/tenants/<id-do-tenant-A>`.
2. `user.findFirst({ where: { role: "owner" } })` devolve o owner do tenant **B** (a ordem sem
   `orderBy` é a que o Postgres quiser).
3. A tela mostra **nome e e-mail do dono do tenant B** rotulados como sendo do tenant A.

O dado vazado é de terceiro, o rótulo está errado, e a decisão que o admin tomar a partir dali
(suspender por abuso, ligar para o lojista) é sobre a pessoa errada. **`user.count` tem o mesmo
defeito** — sem `tenantId` conta os usuários da plataforma inteira.

E note por que isto passou: a spec declarou a exceção **por serviço** (L1–L4), e é fácil ler
"este diretório pode cruzar tenants" como "este diretório não precisa de `tenantId`". São coisas
diferentes, e a diferença é o escopo de **cada leitura**:

| | Escopo pretendido | `tenantId` obrigatório nas consultas derivadas? |
|---|---|---|
| **L1** | todos os tenants, paginado | não se aplica (é a lista) — mas a junção com `Subscription` é por `tenantId in [...]` |
| **L2** | **exatamente um** tenant | **SIM, em todas** |
| **L3** | agregado da plataforma | não se aplica (é `count`/`groupBy`) |
| **L4** | a própria trilha | `tenantId` é **filtro de alvo** |

> **Ajuste A1 (aplicar):**
> 1. `plan.md` §5 reescreve L2 com `where: { tenantId }` **em toda** consulta derivada
>    (`user.count`, `user.findFirst`), e a tabela acima entra na spec — a exceção passa a
>    dizer *qual* é o escopo de cada leitura, não só que ela cruza.
> 2. Tarefa de teste: mock devolve um usuário de **outro** tenant e o serviço **não** pode
>    incluí-lo na resposta. É o teste que teria pego isto.
> 3. Uma linha no `spec.md` §Invariantes: *"cruzar tenants é a exceção; consultar sem
>    `tenantId` nunca foi — nem aqui."*

---

## 🟠 A2 — a lista fechada esquece a **escrita**, e o teste estrutural trava o diretório errado

Duas frestas no mecanismo que deveria tornar a exceção provável:

**(i) A escrita também lê cross-tenant.** `AlterarStatusTenantService` faz
`tenant.findUnique({ where: { id } })` com o `id` vindo do **path param** — leitura de um tenant
escolhido por quem chama. É legítima (é o ponto da feature), mas mora em `services/escrita/`, e
o teste estrutural da tarefa **a-28** trava só `services/leitura/`. A lista "fechada" não fecha
o caminho que escreve.

**(ii) O único toque em dado de módulo não está travado.** `reserva.count()` de **L3** é a única
consulta do sistema sobre um modelo de módulo **sem `tenantId`**. Hoje isso é aceitável porque é
`count`. Nada impede que amanhã alguém acrescente `reserva.findMany` ao lado — e nenhum teste
reclamaria, porque a asserção que existe é sobre nomes de arquivo, não sobre o que eles fazem.

**(iii) O padrão da casa já existe e não foi usado.** O projeto tem
`modules/agendamento/publicRoutes.gate.spec.ts` e `core/billing/webhookRoutes.gate.spec.ts`:
testes que leem o **stack real do router** e o comparam com uma allowlist nomeada. A tarefa
a-28 inventa `admin.superficie.spec.ts`. Nome novo para um padrão existente é como padrões
divergem.

> **Ajuste A2 (aplicar):**
> - O teste estrutural cobre **`core/admin/` inteiro**, não só `leitura/`.
> - Acrescenta uma asserção sobre **modelos de módulo**: dentro de `core/admin/`, a única
>   chamada Prisma sobre modelo de módulo permitida é `reserva.count`. Qualquer outra
>   (`reserva.findMany`, `reservaServico.*`, `servico.*`, `profissional.*`) quebra a suíte.
> - Renomear para `core/admin/routes.gate.spec.ts`, no padrão dos dois `*.gate.spec.ts` que já
>   existem, e reusar a forma deles (allowlist nomeada + leitura do stack).
> - `spec.md` §Invariantes nomeia a leitura da escrita junto das quatro (são **cinco** leituras
>   cross-tenant, não quatro).

---

## 🟠 A3 — "separação criptográfica" é aspiracional enquanto nada impede os dois segredos serem iguais

A **D8** justifica o segredo próprio dizendo que um token do painel *"não passa nem no
`jwt.verify`"*. Isso depende de um fato que o plano nunca verifica: que
`ADMIN_JWT_SECRET !== JWT_SECRET`. Copiar o valor do assinante para a env nova é o caminho mais
provável de configuração — é o que alguém faz para "fazer subir".

Com os dois iguais, a defesa vira **uma comparação de claim** (`typ === "admin"`), que é
exatamente o que a D8 diz não querer. Ela ainda segura (verifiquei os dois sentidos):

- token do painel em `/admin/*`: `typ` ausente ⇒ 401 ✅
- token de admin em rota privada: `user.findUnique(sub = adminId)` não acha ⇒ 401 ✅

Ou seja, **não construí violação** — mas a garantia declarada deixou de ser a que está escrita, e
a segunda camada passa a ser a única. Isso é degradação silenciosa, o modo de falha que a 0005
nomeou e a 0007 repetiu.

> **Ajuste A3 (aplicar):** `exigeConfiguracaoAdmin` recusa (503, com log claro no boot) quando
> `ADMIN_JWT_SECRET === JWT_SECRET`. Duas linhas, e a frase da D8 passa a ser verdade verificada
> em vez de intenção.

---

## 🟡 A4 — o `503` fail-closed depende da **ordem de montagem**, e nada a trava

`exigeConfiguracaoAdmin` protege a superfície inteira *se* for o primeiro middleware do router
de `/admin`. Uma rota acrescentada acima dele (ou um `router.post("/login", …)` antes do
`router.use(…)`) fura o portão sem erro nenhum — e o caso perigoso é justamente `/admin/login`,
que é anônima.

O precedente é literal: `shared/http/routes.ts` carrega um comentário `⚠️ ORDEM (C1)` porque a
0003 já foi mordida por ordem de montagem.

> **Ajuste A4 (aplicar):** o `*.gate.spec.ts` do A2 afirma que **toda** camada do stack de
> `/admin` tem `exigeConfiguracaoAdmin` como primeira, e que toda rota fora das 4 de login tem
> `ensureAdmin`. Mesma forma do `publicRoutes.gate.spec.ts`.

---

## 🟡 A5 — o segundo passo do login não reconfere `ativo`

`AutenticarAdminService` confere `ativo` e emite o desafio (5 min). `ConcluirLoginAdminService`
confere `bloqueadoAte` e o código — mas o plano não diz que ele reconfere `ativo`. Um admin
desativado durante a janela conclui o login.

O impacto é pequeno: `ensureAdmin` confere `ativo` na primeira requisição da sessão, então a
sessão nasce e morre no ato. Mas "nasce e morre" é diferente de "não nasce", e a diferença
aparece na **trilha**: um `admin.login.totp` bem-sucedido de uma conta desativada.

> **Ajuste A5 (aplicar):** os três serviços que consomem desafio (`ConcluirLoginAdmin`,
> `AtivarTotpAdmin`, `UsarCodigoRecuperacao`) reconferem `ativo` e `bloqueadoAte`. O
> `bloqueadoAte` valendo também para o código de recuperação é custo, não defesa — 128 bits não
> se força-bruta —, e o comentário deve dizer isso para ninguém achar que é ele que segura.

---

## 🟡 A6 — o grep de append-only não cobre SQL cru

A tarefa a-28 proíbe `auditoriaAdmin.(update|delete|deleteMany|updateMany|upsert)`. O Prisma tem
duas portas a mais: `$executeRaw` e `$queryRaw`. Um `DELETE FROM auditoria_admin` passa reto.

Não é ataque de adversário (quem escreve o código pode fazer o que quiser) — é **tripwire**, e um
tripwire com um vão do tamanho de um `DELETE` avisa menos do que parece.

> **Ajuste A6 (aplicar):** o mesmo teste falha se `auditoria_admin` (o nome da **tabela**)
> aparecer perto de `$executeRaw`/`$queryRaw` em qualquer arquivo de `src/`.

---

## ✅ Invariante 1 — o que **sustenta** (tentei e não furei)

| Ataque | Resultado |
|---|---|
| XSS no painel chama `/admin/*` com o cookie de sessão | **Fecha.** `ensureAdmin` só lê `Authorization: Bearer`; o navegador não anexa header, só cookie. A separação da **D1** é real — e é a metade *bearer*, não a metade *app novo*, que fecha |
| Token de admin usado em rota privada do painel | **Fecha** (duas camadas: segredo diferente e `user.findUnique(sub)` não acha) |
| Token de lojista em `/admin/*` | **Fecha** (segredo diferente; e `typ` como segunda camada) |
| `ensureAdmin` populando `req.user` e `withTenant` resolvendo tenant em silêncio | **Fecha por desenho** — `req.admin` é campo separado (a-7). ⚠️ É a decisão mais importante do plano nesta invariante, e ela está explícita |
| Modelos novos sem `tenantId` alargando a exceção | **Sustenta.** `AuditoriaAdmin.tenantId` é alvo e nunca escopo (família do `StripeWebhookEvent`); `PlatformAdmin`/`CodigoRecuperacaoAdmin` não podem ter dono (família do `CadastroPendente`) |

## ✅ Invariante 2 — **GO**

- **Nenhuma exceção nova, nenhuma usada.** `/admin/*` não serve recurso de módulo.
- O admin **não escreve** em `Subscription` (fora de escopo), então não existe caminho de
  concessão de entitlement pela área administrativa.
- `situacaoDaLinha` extraída do `EntitlementsService` é **refatoração pura** — a fonte da
  invariante 2 continua sendo uma só. ⚠️ Exige o que a a-21 já pede: commit isolado, suíte de
  assinatura verde antes e depois.
- `reserva.count` de L3 não consome o módulo: não renderiza, não notifica, não devolve linha.

**Ataque tentado — suspender um tenant deixa acesso vivo por alguma porta?** Não. Verifiquei as
quatro:

| Porta | Estado com tenant suspenso |
|---|---|
| Rota privada (painel) | `withTenant.ts:22` ⇒ `404`, **antes** do entitlement |
| Superfície pública (`agendar`) | `publicRoutes.ts:57` monta `withTenant` para **todas** as rotas, inclusive as de carve-out ⇒ `404` |
| Worker de notificação | `ProcessarNotificacaoService.ts:57` ⇒ `"tenant_suspenso"`, **antes** da carve-out |
| Login | `AutenticarAssinanteService.ts:44` ⇒ 401 genérico |

A precedência do freio da plataforma sobre a cobrança é fato em todas as quatro. **A alavanca
tem efeito real**, que era a premissa da spec inteira.

## ✅ Invariante 3 — **GO com ajustes**

- Rate-limit por IP nas rotas anônimas de `/admin`, com o comentário dizendo que **não é ele que
  fecha** o TOTP (D9) — forma correta, e é a mesma do `authRateLimiter.ts`.
- Bloqueio **por conta** é o que fecha os 10⁶ do TOTP. Sustenta.
- Segredo TOTP cifrado em repouso: o AES-GCM torna o dump inútil. A limitação (chave no mesmo
  host) está declarada.
- **Zero `Set-Cookie`** em `/admin` — travado por teste (a-17).
- **#45:** o `403 ESTABELECIMENTO_SUSPENSO` **não reabre enumeração**. Chegar ao passo 2 exige
  portar o token de 256 bits que foi enviado por e-mail, ou seja, já provou acesso à caixa do
  dono; a mensagem não conta nada que essa pessoa não descobrisse tentando entrar. E a **D6**
  está certa em não tocar no passo 1: um desvio novo ali reabriria o oráculo de tempo que a 0007
  fechou disparando o envio sem `await`.
- ⚠️ Confirmado que a recusa vai **antes** do `$transaction` (a-34): depois dela, o token teria
  sido consumido por uma requisição que não fez nada.

---

## ⚪ O1 — fora das 3 invariantes, mas registrado

**Suspender um tenant não para a cobrança dele no Stripe.** O webhook (`webhookRoutes.ts`) não
confere `Tenant.status` — nem deveria, é ledger de plataforma —, então uma assinatura paga segue
renovando e cobrando o cartão de quem foi cortado por abuso. Não viola invariante nenhuma
(suspensão não concede nada, e o acesso está fechado nas quatro portas acima), mas é uma
consequência que ninguém vai lembrar no dia. **Encaminhar ao `spec-critique` / roadmap** — é
decisão de produto, não de invariante.

## Ajustes a aplicar antes do gate

| # | Invariante | Ajuste |
|---|---|---|
| **A1** 🔴 | 1 | L2 leva `tenantId` em **toda** consulta derivada; tabela de escopo por leitura na spec; teste com usuário de outro tenant no mock |
| **A2** 🟠 | 1 | Teste estrutural cobre `core/admin/` inteiro + proíbe Prisma sobre modelo de módulo exceto `reserva.count`; renomear para `routes.gate.spec.ts` (padrão da casa); spec nomeia **cinco** leituras cross-tenant |
| **A3** 🟠 | 3 | `503` também quando `ADMIN_JWT_SECRET === JWT_SECRET` |
| **A4** 🟡 | 3 | O `gate.spec` afirma a **ordem**: `exigeConfiguracaoAdmin` primeiro, `ensureAdmin` em tudo fora das 4 de login |
| **A5** 🟡 | 3 | Os três consumidores de desafio reconferem `ativo`/`bloqueadoAte` |
| **A6** 🟡 | 1/3 | O grep de append-only cobre `$executeRaw`/`$queryRaw` sobre `auditoria_admin` |
| **O1** ⚪ | — | Encaminhado ao critique: suspensão não cancela cobrança |
