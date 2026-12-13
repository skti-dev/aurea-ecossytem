# [0008] Área administrativa da plataforma (super-admin cross-tenant)

- Status: em implementação
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- ⚠️ **Corte do gate (2026-08-18):** o app `apps/admin` saiu do escopo e virou **0008b**. Ver
  §Escopo/Fora. A 0008 entrega a API, o CLI e o painel — operável por `curl`.
- Roadmap: **#15** (épico) · resolve **#45** junto · abre a **0009**
- ⚠️ **Nota (agendamento/0041, 2026-11-10):** a alavanca passou a apagar as sessões do consumidor do tenant-alvo,
  por uma porta do núcleo (`RevogarSessoesPublicasDoTenant`) que o agendamento implementa — a única escrita da área
  administrativa numa tabela de módulo, travada pelos gates (ver `invariantes.md` §1).

## Problema / motivação

Não existe superfície administrativa. Para saber quantos estabelecimentos existem, ou para
suspender um por abuso, alguém abre o `psql`.

O detalhe que torna isso concreto: **o freio da plataforma já existe e já é aplicado, mas não
tem alavanca.**

- `TenantStatus` (`ativo | suspenso`) está no schema desde o início.
- `withTenant.ts:22` recusa tenant não-ativo com `404 TENANT_NOT_FOUND`, **antes** do
  entitlement — a precedência de `suspenso` sobre a assinatura já é fato (achado da 0004).
- `TenantAtivoService` alcança o mesmo freio de fora do HTTP, para o worker de notificação, e
  o docstring dele nomeia o propósito: *abuso, fraude, pedido do próprio lojista*.
- `AutenticarAssinanteService.ts:44` recusa login de tenant não-ativo.

E **nenhuma linha de código de produção escreve `Tenant.status`** — nasce `ativo` e fica.
Verificado em 2026-08-18: o único `tenant.update` do sistema é
`CriarCheckoutSessionService.ts:185`, e ele escreve `stripeCustomerId`.

Ou seja: três lugares aplicam um freio que ninguém pode acionar. Esta spec entrega a alavanca —
e, por isso, é a primeira feature do Aurea que **cruza tenants de propósito**.

### O que a alavanca destrava junto (#45)

O `invariantes-guard` da 0007 registrou um acoplamento latente: a recuperação de senha **não**
confere o status do tenant, e isso é inofensivo *só* porque nada suspende tenants. No dia em que
algo suspender, a rota vira armadilha — a pessoa redefine a senha com sucesso e o login recusa
com "Credenciais inválidas", porque o `AutenticarAssinanteService` barra tenant não-ativo.

**Esta spec é esse dia.** O #45 não pode ficar para depois: ele deixa de ser latente no mesmo
commit em que a suspensão passa a existir.

## Decisões do Augusto (gate de 2026-08-18) — **não reabrir**

| # | Decisão | Por quê |
|---|---|---|
| **D1** | **App novo `apps/admin`**, e a sessão do admin é um **bearer guardado em memória** do app — nunca cookie na api | Ver §Decisão D1 abaixo: um app separado com o mesmo cookie **não** separaria a credencial |
| **D2** | Super-admin é `model PlatformAdmin` — **tabela própria, sem `tenantId`** | Um super-admin como linha de `User` seria membro de um tenant qualquer com poder sobre todos |
| **D3** | 0008 = **(a)** leitura cross-tenant + **(b)** suspender/reativar + **#45**. Impersonation **fora**. Revogar sessão do lojista e disparar reset ficam para a **0009** | O corte separa "fundação auditada" de "ações sobre conta de terceiro" |
| **D4** | Auditoria: **escrita append-only** em tabela; **leitura cross-tenant em log estruturado**, declarado como não-fonte-de-verdade | A tabela só cresce com ação real; a leitura fica registrada de forma parcial e honesta |
| **D5** | **TOTP obrigatório** para a conta de admin, **com códigos de recuperação** | É a conta que enxerga todos os tenants; e acima dela não existe quem destranque |

### Decisão D1 em detalhe — por que "app novo" sozinho não bastava

O cookie de sessão do assinante é gravado pela **api**, host-only, `path:"/"`,
`sameSite:"lax"` (`core/auth/http/sessionCookie.ts`). Painel e api são o **mesmo site**
(`exemplo.dev` é o domínio registrável), então:

> O navegador anexa cookies pelo **destino** da requisição, não pela origem que a disparou.

Consequência: um `apps/admin` em outro subdomínio, usando o mesmo mecanismo de cookie, **não
reduz o raio de um XSS no painel** — o script injetado no painel continuaria conseguindo chamar
`/admin/*` com o cookie de admin anexado pelo navegador. A fronteira de app só vira fronteira de
credencial quando a credencial deixa de ser um cookie do domínio da api.

Por isso a decisão é **as duas metades juntas**: app novo **e** bearer em memória. XSS no painel
não alcança a memória de outra origem, e não existe cookie a ser anexado.

⚠️ **Custo aceito e declarado:** recarregar a página do `apps/admin` **desloga**. Não é bug; é o
preço do isolamento, e a tela de login diz isso em uma linha. Quem for "consertar" com
`localStorage` está desfazendo a decisão — `localStorage` é legível por qualquer script daquela
origem, e a origem é a única barreira que sobrou.

## Resultado esperado (critérios de aceite)

### Identidade e sessão do admin

1. Existe `model PlatformAdmin` sem `tenantId`. Nenhum `User` do assinante ganha poder novo, e
   `UserRole` **não** muda.
2. `POST /admin/login` com e-mail+senha corretos **não emite sessão**: devolve um **desafio de
   segundo fator**. Sessão só existe depois do TOTP.
3. Admin sem TOTP ativo é obrigado a ativar no primeiro login; enquanto não ativar, **nenhuma
   sessão é emitida**.
4. A sessão do admin é um JWT assinado com um segredo **próprio** (`ADMIN_JWT_SECRET`),
   distinto do `JWT_SECRET` do assinante. Um token do painel **falha na verificação** do
   `ensureAdmin`, e um token de admin **falha na verificação** do `ensureAuthenticated`.
5. A sessão do admin viaja **só** em `Authorization: Bearer`. Nenhuma rota de `/admin/*` emite
   `Set-Cookie`, em desfecho nenhum.
6. `ensureAdmin` consulta a linha do admin a cada requisição (mesmo desenho do
   `ensureAuthenticated` da 0007): admin `ativo = false` ou `senhaAlteradaEm` posterior ao `iat`
   ⇒ `401`.
7. `ensureAdmin` popula `req.admin`, **nunca** `req.user` nem `req.tenant`.
8. Sem `ADMIN_JWT_SECRET` ou sem `ADMIN_TOTP_KEY` no ambiente, **toda** a superfície `/admin/*`
   responde `503` — e em nenhum caso cai de volta no `JWT_SECRET` do assinante. **Idem se
   `ADMIN_JWT_SECRET === JWT_SECRET`**: com os dois iguais a separação criptográfica vira uma
   comparação de claim, que é justamente o que ela existe para não ser.

### Segundo fator (D5)

9. O segredo TOTP é guardado **cifrado** (AES-256-GCM, chave em `ADMIN_TOTP_KEY`). Um dump do
   banco não entrega o segundo fator de ninguém.
10. Código TOTP errado incrementa um contador **por conta**; 5 falhas bloqueiam a conta por 15
    minutos. O rate-limit por IP existe, mas **não é o que fecha** — 6 dígitos são
    força-bruteáveis e rotacionar IP é barato.
11. A ativação do TOTP entrega **10 códigos de recuperação**, exibidos **uma única vez**,
    guardados hasheados, cada um de **uso único**.
12. Usar um código de recuperação emite sessão e **grava linha de auditoria**.

### Leitura cross-tenant (a) — a exceção declarada

13. A leitura cross-tenant existe **apenas** nestes quatro serviços nomeados, cada um com
    projeção fixa (ver §Invariantes):
    - **L1** `ListarTenantsService` — lista paginada de estabelecimentos;
    - **L2** `DetalharTenantService` — um estabelecimento;
    - **L3** `ResumoPlataformaService` — **agregados** da plataforma (contagens);
    - **L4** `ListarAuditoriaService` — a própria trilha.
14. Nenhuma resposta de `/admin/*` devolve dado de **consumidor-final** (nome, telefone ou
    e-mail de quem agendou), nem conteúdo de reserva, nem configuração de módulo. O único
    contato com dado de módulo é a **contagem** de reservas em L3.
15. O estado da assinatura mostrado ao admin vem de `derivarEstadoAssinatura`
    (`@aurea/contracts`) — a mesma função que o painel e o `EntitlementsService` usam. **Não há
    segunda implementação da regra.**
16. Um teste **estrutural** (`core/admin/routes.gate.spec.ts`, no padrão dos `*.gate.spec.ts`
    que já existem) trava a lista sobre **`core/admin/` inteiro** — leitura e escrita: uma
    leitura nova, uma rota nova ou uma consulta Prisma sobre modelo de módulo que não seja
    `reserva.count` **quebram a suíte**, com mensagem apontando para esta spec.

### Escrita (b) — a alavanca

17. `POST /admin/tenants/:id/suspender` e `POST /admin/tenants/:id/reativar` escrevem
    `Tenant.status`. **Motivo é obrigatório** (3–500 caracteres).
17b. A alavanca é rotulada **"Suspender por abuso ou fraude"**, e quem a aciona é avisado de que
    **a cobrança no Stripe não é interrompida**. Sem o `apps/admin`, o lugar desse aviso é o
    **docstring das duas rotas** e o `--help` do CLI (o app o levaria para o modal, e é o que a
    0008b fará). Suspensão *a pedido do lojista* **não é
    caso de uso desta alavanca** — o caminho dele é o Customer Portal da 0005, que já existe.
    Sem esse aviso, atender "quero pausar" com uma suspensão corta o acesso e continua cobrando
    o cartão, e o próximo passo é chargeback (achado **CR3**).
18. A mudança de status e a linha de auditoria acontecem na **mesma transação**. Não existe
    desfecho em que o tenant foi suspenso e a trilha não registrou.
19. Suspender um tenant já suspenso (ou reativar um já ativo) **não é erro**: responde o estado
    atual e grava auditoria com `resultado: "sem_efeito"`. A tentativa repetida é um fato que a
    trilha guarda.
20. Suspender **não** derruba as sessões abertas do lojista — isso é a 0009. O que acontece hoje
    já basta para cortar o acesso: `withTenant` recusa toda rota privada na requisição seguinte.

### Consequência da suspensão no painel

21. O painel, ao receber `404 TENANT_NOT_FOUND` numa rota privada com sessão válida, mostra uma
    tela **"Estabelecimento suspenso — fale com o suporte"** em vez de um erro genérico.
    Não é vazamento: quem está nessa tela já provou ser dono da conta.
22. A mensagem do **login** não muda. Ela é anônima e continua genérica — decisão da 0001,
    reafirmada aqui.

### Trilha de auditoria (D4)

23. Existe `model AuditoriaAdmin`: quem (`adminId` **anulável** + `adminEmail`, o e-mail
    **tentado**), o quê (`acao`), quando (`criadoEm`), sobre qual tenant (`tenantId`, opcional),
    motivo, resultado e IP. `adminId` é anulável porque o evento mais importante da trilha —
    tentativa de login com **e-mail que não existe**, a assinatura de quem sonda a plataforma —
    não tem conta atrás dele.
24. `adminEmail` é **desnormalizado de propósito**: a trilha tem que sobreviver ao admin deixar
    de existir. Uma trilha que perde o autor quando a conta é removida não é trilha.
25. A trilha é **append-only**: o código nunca faz `update`, `delete`, `deleteMany` ou `upsert`
    sobre ela, e **um teste sobre o próprio código-fonte trava isso**.
26. São auditados: **toda escrita** (suspender/reativar) e **todo evento de autenticação** do
    admin (login ok, senha recusada, TOTP recusado, código de recuperação usado, conta
    bloqueada).
27. **Leitura cross-tenant não vai para a tabela** — vai para **log estruturado** da aplicação,
    declarado na spec e no código como **não-fonte-de-verdade**. Fecha o buraco de forma parcial
    e honesta, em vez de fingir que fecha.

### #45 — a armadilha do reset

28. `POST /auth/senha/redefinir` com token válido de conta cujo **tenant não está ativo** recusa
    com `403 ESTABELECIMENTO_SUSPENSO` e mensagem acionável ("Este estabelecimento está
    suspenso. Fale com o suporte."), **antes** de consumir o token e antes de gravar senha.
    A condição é `!== "ativo"` (**allowlist**) e nunca `=== "suspenso"` (denylist): hoje as duas
    se comportam igual, e é isso que tornaria a troca invisível — um terceiro valor no enum
    reabriria a armadilha.
29. `POST /auth/senha/esquecida` **não muda** — segue `202` sempre, e segue enviando o link.
    Ver §Decisão D6.

### App `apps/admin` — ⚠️ **cortado do escopo no gate; é a 0008b**

Os critérios 30–32 foram para a **0008b** e estão preservados lá com os ajustes **CR3** e
**CR4** já embutidos. O corte é de **usabilidade, não de segurança**: o portão (`ensureAdmin`),
a trilha e a exceção declarada vivem inteiros do lado da api, e nenhum deles depende de tela.

⚠️ **O que o corte quase levou junto (e não pode levar):** a mitigação do **CR3** — o rótulo
"Suspender por abuso ou fraude" e o aviso de que a cobrança não para — morava no modal do app.
Sem app, ela não desaparece: migra para o **docstring das duas rotas de escrita** e para o
`--help` do CLI, que são o que o operador de 0008 realmente lê. Ver o critério **17b**.


## Escopo

### Dentro
- `PlatformAdmin` + TOTP obrigatório + códigos de recuperação + `ensureAdmin` (primeiro RBAC do
  sistema).
- Script CLI de bootstrap do primeiro admin.
- Leitura cross-tenant: os quatro serviços nomeados (L1–L4), com projeção fixa e teste
  estrutural.
- Escrita: suspender / reativar tenant, com motivo obrigatório e auditoria transacional.
- `AuditoriaAdmin` append-only + log estruturado de leitura.
- `#45` no `RedefinirSenhaService`.
- Tela de "estabelecimento suspenso" no painel.
- `apps/admin` completo (5 telas).

### Fora (declarado, com motivo)
- **Impersonation** ("entrar como o lojista") — não foi marcada no gate. Cria um caminho
  legítimo para uma sessão de tenant nascer sem a senha do dono, e cada sub-decisão (o lojista
  é avisado? é leitura-só? quanto dura?) é uma spec dentro da spec.
- **Revogar sessão do lojista** e **disparar reset de senha pelo admin** — são a **0009** (D3).
- **Gerenciar admins pela UI** (criar, desativar, rotacionar) — o bootstrap é por CLI e está
  declarado. Sem isso, "quem é o primeiro admin" seria uma pergunta sem resposta; com isso, a
  rotação continua sendo trabalho manual e isso está registrado como dívida.
- **Escrever em `Subscription`** (conceder cortesia, cortar acesso por fora) — colide com a
  0005: a assinatura é espelho do Stripe, e escrever nela por fora cria um segundo dono do
  estado que o próximo webhook sobrescreve. Precisa de desenho próprio.
- **Suspender também pausar/cancelar a cobrança** — mesma colisão acima. Por isso o escopo da
  alavanca é estreitado por copy (critério 17b) em vez de alargado por código, e o item vai para
  o roadmap com o custo já escrito.
- **Append-only garantido pelo banco** (`REVOKE UPDATE, DELETE`) — exigiria um segundo papel de
  banco, que o projeto não tem (uma `DATABASE_URL` só, com direitos de dono). A garantia aqui é
  de código + teste, e está dito assim em vez de superdimensionada.
- **Métricas de produto / analytics** — o #36 continua aberto; L3 entrega contagens, não
  instrumentação.
- **`apps/admin` (a interface)** — cortado no gate de 2026-08-18 e promovido a **0008b**, com os
  critérios 30–32, as 8 tarefas `x-*` e os ajustes CR3/CR4 preservados. Enquanto ela não existe,
  a área administrativa é operada por `curl` + o CLI de bootstrap — que já é estritamente melhor
  que o `psql`, porque passa pelo portão, pelo TOTP e pela trilha.
- **Exportar a trilha** (CSV, SIEM) — a trilha é lida na tela; exportar é fundação para um
  problema que ainda não existe (mesmo raciocínio do #30 e do #38).

## Decisões desta spec (novas, para o gate confirmar)

### D6 — o #45 é resolvido no **passo 2**, não no passo 1

O reflexo é barrar no pedido do link (`POST /auth/senha/esquecida`): tenant suspenso ⇒ não
manda e-mail. **Está errado**, por dois motivos:

1. **Cria um beco sem saída.** A pessoa pede o link, nada chega, ela pede de novo. Nenhuma tela
   diz a verdade — é exatamente o defeito **C3** que o `critique.md` da 0007 encontrou para
   quem abandonou o cadastro.
2. **Acrescenta um desvio numa rota anônima.** O passo 1 é a rota que a 0007 desenhou para
   **não** ter desfechos distinguíveis: 202 sempre, envio disparado e não aguardado, para o
   relógio não contar o que a resposta não conta. Um `if` novo ali é dívida na invariante 3 em
   troca de nada.

A saída é o **passo 2**. Chegar nele exige **portar o token de 256 bits que foi enviado por
e-mail**, ou seja, já provou acesso à caixa de entrada do dono. Para quem chegou até ali,
"este estabelecimento está suspenso" não revela nada que ele não pudesse descobrir tentando
entrar — e é a única mensagem que **encerra o assunto** em vez de mandar a pessoa tentar de novo.

Custo: **zero consultas novas.** O `RedefinirSenhaService` já carrega
`include: { user: { include: { tenant: true } } }` para aplicar a regra de contexto da senha —
o `status` já está na mão.

⚠️ E a checagem vai **antes** da transação. Depois dela, o token teria sido consumido por uma
requisição que não fez nada.

### D7 — a exceção à invariante 1 é uma **lista fechada de serviços**, não um router

A tentação é montar um `adminRoutes` sem `withTenant` e considerar a exceção declarada. Isso é
"o admin vê tudo", que é largo demais (e é o que esta spec foi instruída a não fazer).

O desenho é o oposto: **toda** leitura cross-tenant mora em `core/admin/services/leitura/`, um
serviço por leitura, cada um com `select` explícito e fechado. A lista é **quatro**, está nesta
spec, e um teste estrutural compara o conteúdo do diretório e as rotas montadas contra a lista
gravada. Acrescentar a quinta leitura sem passar por uma spec quebra a suíte.

Não é cerimônia: é a diferença entre uma exceção que se pode auditar lendo um arquivo e uma
exceção que se auditaria lendo a API inteira.

### D8 — segredo de JWT **separado**, não uma claim

`ensureAdmin` poderia verificar o mesmo `JWT_SECRET` e conferir uma claim `typ: "admin"`. Com
segredo separado, um token do painel **não passa nem no `jwt.verify`** — a separação é
criptográfica, não uma comparação que alguém pode esquecer numa refatoração.

⚠️ E `ADMIN_JWT_SECRET` **nunca** cai de volta no `JWT_SECRET` quando ausente. O fallback
"conveniente" transformaria um deploy sem a env em uma superfície de admin assinada pelo mesmo
segredo do assinante — sem erro nenhum aparecer. Ausente ⇒ `503` na superfície inteira, mesmo
padrão fail-closed do Stripe e do R2.

### D9 — o bloqueio do TOTP é **por conta**, não por IP

O `express-rate-limit` por IP entra (custo, varredura), mas dizer que ele fecha o TOTP seria
mentira: são 10⁶ combinações numa janela de 30s, e rotacionar IP é barato. Quem fecha é o
contador **por conta** (`falhasTotp` + `bloqueadoAte`). Mesma forma de argumento que o
`authRateLimiter.ts` já usa para o e-mail-bombing — o limitador por IP existe, e está escrito
que não é ele que fecha.

## Invariantes (obrigatório — ver `system/invariantes.md`)

### 1. Isolamento por tenant — ⚠️ **exceção deliberada, a única do Aurea**

Esta é a única superfície do ecossistema que cruza tenants **de propósito**. Todas as outras
derivam o tenant da sessão (privada) ou do slug do link (pública). A exceção é declarada aqui,
**estreita e provável**:

| Leitura | Serviço | Escopo | Projeção (fechada) |
|---|---|---|---|
| **L1** | `ListarTenantsService` | todos os tenants, paginado | `id, nome, slug, status, criadoEm` + estado derivado da assinatura + `planoKey` |
| **L2** | `DetalharTenantService` | um tenant, por id | L1 + `stripeCustomerId` + contagem de usuários + `email`/`nome` do **owner** + `trialEndsAt`, `fimDoPeriodo`, `cancelaNoFimDoPeriodo`, `pagamentoPendente` |
| **L3** | `ResumoPlataformaService` | plataforma inteira | **só `count`**: tenants por status, assinaturas por estado derivado, reservas nos últimos 30 dias |
| **L4** | `ListarAuditoriaService` | a trilha, paginada | as colunas de `AuditoriaAdmin` |

⚠️ **Cruzar tenants é a exceção; consultar sem `tenantId` nunca foi — nem aqui.** Autorizar
estes serviços a cruzar tenants é fácil de ler como "aqui não precisa de `tenantId`", e a
leitura errada vaza dado de terceiro **dentro** da própria área administrativa: **L2** é
escopada a **um** tenant, então toda consulta derivada dela (usuários, owner) carrega
`tenantId`. Achado **A1** do `invariantes-guard`, que construiu o cenário.

**Escritas cross-tenant:** exatamente **duas rotas** (suspender / reativar) atendidas por **um
serviço só** (`AlterarStatusTenantService`), sobre `Tenant.status`, com auditoria na mesma
transação. Ele também **lê** um tenant escolhido por quem chama (`findUnique` pela PK do param)
— então são **cinco** leituras cross-tenant no total, e a quinta entra na lista travada pelo
teste estrutural junto com as outras (achado **A2**). Um serviço e não dois: assim existe **um** caminho de escrita e **um** caminho de
auditoria — dois serviços quase idênticos divergiriam, e o que divergiria primeiro é o registro.

O que **não** é alcançável por `/admin/*` nesta spec: reserva individual, consumidor-final
(nome/telefone/e-mail), serviços, profissionais, expediente, personalização, `senhaHash`, token
de redefinição, conteúdo de e-mail. **L3 é o único contato com dado de módulo, e é `count`.**

`AuditoriaAdmin` é o **quarto** modelo sem `tenantId` obrigatório. A exceção é da mesma família
do `StripeWebhookEvent` (0005): o `tenantId` aqui é **auditoria** — "qual tenant esta ação
afetou" — e **nunca escopo de consulta**. Nenhuma leitura de dado de tenant passa por esta
tabela.

`PlatformAdmin` e `CodigoRecuperacaoAdmin` são o **quinto** e o **sexto**, e o argumento é o
mais forte da série — mais próximo do `CadastroPendente` (0006) que do `StripeWebhookEvent`:
eles **não podem** carregar `tenantId`, porque a conta de plataforma não pertence a
estabelecimento nenhum. Um `tenantId` ali seria mentira, não omissão.

### 2. Entitlement

**Nenhuma exceção nova e nenhuma usada.** `/admin/*` não é rota de módulo: é a plataforma
olhando para si mesma, e nenhum recurso de módulo é consumido. `ensureEntitlement` não aparece
em rota nenhuma de `/admin` — e não deve aparecer, porque não existe assinatura da SeabraTech
com a SeabraTech.

⚠️ **A leitura L3 conta reservas — e isso não é consumir o módulo.** Contar não renderiza,
não notifica, não agenda e não devolve linha nenhuma. Se um dia o admin precisar **ver** uma
reserva, a pergunta muda, e é outra spec.

O estado da assinatura que o admin **vê** vem de `derivarEstadoAssinatura`, a mesma fonte do
gate. Não existe caminho por onde o admin conceda entitlement: escrever em `Subscription` está
**fora** desta spec (§Escopo).

### 3. Endurecimento da superfície

`/admin/*` é **privada, com portão próprio** — mas herda o tratamento da superfície pública
porque o login do admin é anônimo e é o alvo mais valioso do sistema:

- **Rate-limit** em `/admin/login` (5 por IP / 15 min) e nas rotas de desafio (10 / 15 min).
- **Bloqueio por conta** no TOTP (D9) — o que realmente fecha.
- **Validação zod forte** em toda entrada, dos schemas de `@aurea/contracts`.
- **Exposição mínima:** o login não distingue "e-mail não existe" de "senha errada" (mesmo
  desenho do assinante); o desafio não revela se a conta tem TOTP ativo antes da senha conferir.
- **Sem `Set-Cookie`**, em desfecho nenhum (D1).
- **CORS:** a origem do `apps/admin` entra na whitelist do `CORS_ORIGINS`. Como a credencial é
  bearer e não cookie, `credentials` deixa de ser o que protege — a whitelist protege.

Nenhuma rota `public/*` é criada ou alterada. As duas rotas anônimas da 0007 são tocadas em
**um ponto só** (o `403` do passo 2), e o passo 1 fica intacto de propósito (D6).

## Impacto por app

- **api** — `core/admin/` novo (rotas, `ensureAdmin`, serviços de leitura/escrita/auditoria,
  TOTP, cifra do segredo); 4 modelos Prisma novos + migration; `env.ts` com 2 envs;
  `RedefinirSenhaService` ganha o `403` do #45; `express.d.ts` ganha `req.admin`; script CLI de
  bootstrap.
- **`apps/admin`** — ⚠️ **fora da 0008** (é a 0008b).
- **painel** — tela "estabelecimento suspenso" + tratamento de `TENANT_NOT_FOUND` no
  interceptor. Nada mais.
- **agendar** — **intocado**. O consumidor-final não tem conta e não vê nada disto. (O tenant
  suspenso já é barrado por `withTenant` na superfície pública desde a 0004.)
- **contracts** — `core/admin.ts` novo: entrada e saída de todas as rotas de `/admin`, o enum de
  ações de auditoria e a paginação.

## Contratos de API envolvidos

| Rota | Portão | Descrição |
|---|---|---|
| `POST /admin/login` | anônima, rate-limit | e-mail + senha ⇒ **desafio**, nunca sessão |
| `POST /admin/login/totp` | desafio, rate-limit | código de 6 dígitos ⇒ sessão |
| `POST /admin/login/recuperacao` | desafio, rate-limit | código de recuperação ⇒ sessão + auditoria |
| `POST /admin/totp/ativar` | desafio, rate-limit | 1º login: ativa o TOTP ⇒ sessão + códigos (uma vez) |
| `GET /admin/tenants` | `ensureAdmin` | **L1** |
| `GET /admin/tenants/:id` | `ensureAdmin` | **L2** |
| `GET /admin/resumo` | `ensureAdmin` | **L3** |
| `GET /admin/auditoria` | `ensureAdmin` | **L4** |
| `POST /admin/tenants/:id/suspender` | `ensureAdmin` | escrita + auditoria transacional |
| `POST /admin/tenants/:id/reativar` | `ensureAdmin` | escrita + auditoria transacional |

**Alterada:** `POST /auth/senha/redefinir` ganha o desfecho `403 ESTABELECIMENTO_SUSPENSO`.
Nenhum contrato existente muda de forma — é acréscimo de um código de erro.

## Notificações (WhatsApp / e-mail)

**Nenhuma.** Esta spec não envia e-mail para ninguém:

- O lojista **não** é avisado da suspensão por e-mail nesta spec. O aviso é uma decisão de
  produto (o que ele deve fazer? a quem recorrer?) da mesma família do **#42**, e ela não foi
  tomada. O caminho hoje é o mesmo de sempre: atendimento humano — só que agora a suspensão é
  uma ação registrada, não um `UPDATE` invisível.
- O admin **não** recebe e-mail de nada; ele é uma conta operacional interna.

Registrado como follow-up de roadmap ao fim da implementação.

## Riscos / questões em aberto

| # | Risco | Tratamento |
|---|---|---|
| **R1** | **Tamanho.** É a maior spec do core até aqui: app novo + pilha de autenticação com 2FA + 4 modelos + auditoria + 6 leituras/escritas + mudança no painel + o #45 | O gate recebe a estimativa honesta e uma linha de corte sugerida (§Gate). Não escondo o tamanho atrás de "é só um CRUD" |
| **R2** | **Primeiro RBAC do sistema.** `role` nunca foi conferido em lugar nenhum; `ensureAdmin` é o primeiro portão de papel | Ele é um portão **novo e separado**, não uma mudança no `ensureAuthenticated`. Nada que hoje funciona passa a depender dele |
| **R3** | **Bootstrap por CLI continua sendo acesso direto ao banco** | Declarado. A spec abole o `psql` da **operação**, não do **provisionamento**. Rotação de admin fica como dívida de roadmap |
| **R4** | **Perder o telefone com os códigos de recuperação perdidos = quebra-vidro no banco** | 10 códigos de uso único, exibidos uma vez, com aviso explícito na tela. O caminho de emergência existe e está escrito, em vez de ser descoberto no pior dia |
| **R5** | **Suspensão sem aviso ao lojista** | §Notificações. O painel passa a dizer "suspenso" a quem tem sessão (critério 21), então o silêncio não é total |
| **R6** | **Append-only é garantia de código, não de banco** | Declarado em §Escopo/Fora, com o motivo (uma `DATABASE_URL` só). O teste sobre o código-fonte é o que existe, e é honesto sobre o que cobre |
| **R7** | **Rollback** | Migration **aditiva** (4 tabelas novas, nenhuma coluna em tabela existente). Reverter = reverter o deploy da api + painel e não subir o `apps/admin`. As tabelas novas ficam órfãs sem quebrar nada |
| **R8** | **A alavanca é perigosa por definição** — um admin comprometido suspende todos os tenants | TOTP obrigatório (D5), sessão curta, bloqueio por conta (D9), motivo obrigatório e trilha append-only. Nenhum desses impede; todos deixam rastro e encarecem |
| **R9** | **`apps/admin` sem túnel significa que só quem está na máquina de dev acessa** | É a intenção. Expor a área administrativa é uma decisão que ninguém tomou ainda, e ela não deve ser tomada por descuido de configuração |

### Premissa a verificar no plano

- **P1** — O painel hoje trata `404` de rota privada como erro genérico? (critério 21 depende
  disso.) Verificar em `apps/painel/src/lib/api.ts`.
- **P2** — `derivarEstadoAssinatura` é chamável fora do contexto de um tenant só, em lote?
  (L1/L3 chamam para N tenants.)
- **P3** — O `Reserva` tem índice que torne a contagem de L3 barata sem `tenantId`?
