# Tarefas — [0008] Área administrativa da plataforma

> Branch `feat/0008-area-administrativa` a partir de `staging`.
> Baseline a não regredir: **api 370 · contracts 149 · ui 30**, typecheck/lint/build limpos.
> Ordem obrigatória: `0 → contracts → api → painel`.
> ⚠️ **Corte do gate (2026-08-18):** o bloco `x-*` (`apps/admin`) saiu para a **0008b**.

## 0. Movimentação pura (commit próprio, ANTES de tudo)

- [x] **m-1** Promover `TOLERANCIA_REVOGACAO_S` de `ensureAuthenticated.ts` para
  `shared/auth/toleranciaRevogacao.ts`, com o docstring inteiro junto. — *aceite:* 370 testes
  verdes antes e depois; `ensureAuthenticated` só troca a definição por um import; zero mudança
  de comportamento.
- [x] **m-2** Atualizar o docstring de `tokenOpaco.ts` para listar o **terceiro** uso (códigos de
  recuperação do admin). — *aceite:* nenhuma mudança de código, só o comentário.
- [x] **m-3** Verificar a **premissa P8**: `pnpm --filter @aurea/api add otplib qrcode
  @types/qrcode -D` resolve em Node 20 sem conflito. — *aceite:* instalação limpa. **Se falhar,
  PARE e reporte** — o plano B (TOTP próprio sobre `node:crypto`) muda a tarefa a-6.

## contracts (@aurea/contracts)

- [x] **c-1** Criar `src/core/admin.ts` com `AdminLoginInput`, `AdminDesafio`,
  `AdminCodigoInput`, `AdminRecuperacaoInput`, `AdminSessao`. — *aceite:* `AdminLoginInput.senha`
  é `z.string().min(1)` **e não** `SenhaForte` (o comentário explica: schema de login não tranca
  ninguém para fora; a política vive no CLI que cria a senha).
- [x] **c-2** `TenantAdminResumo` e `TenantAdminDetalhe` — **as projeções fechadas de L1/L2**.
  — *aceite:* nenhum campo de consumidor-final, nenhum `senhaHash`, nenhum dado de módulo; o
  docstring diz que este schema **é** onde a exceção da invariante 1 fica legível de fora.
  — invariante: **isolamento**.
- [x] **c-3** `ResumoPlataforma` (só `number`), `AcaoAuditoria` (enum das 7 ações),
  `AuditoriaItem`, `AlterarStatusTenantInput` (`motivo` 3–500, com `.trim()`). — *aceite:*
  `ResumoPlataforma` não tem nenhum campo `string` de dado; motivo vazio é recusado pelo schema.
- [x] **c-4** Paginação (primeira do sistema), na forma que o zod permite (ajuste **CR5**): um
  **tipo TS** `Pagina<T> = { itens: T[]; total; pagina; porPagina }` para consumo **+** factory
  `paginaDe(item)` onde a validação de saída for exercida. — *aceite:* **nenhum** `z.array(z.any())`
  (zod não tem schema genérico, e "genérico" pedido de forma solta produz exatamente isso); o teto
  `porPagina.max(100)` mora no schema de **query**, que é a entrada.
- [x] **c-5** Exportar tudo em `src/core/index.ts` + `src/core/admin.spec.ts`. — *aceite:*
  contracts verde com os testes novos; `pnpm --filter @aurea/contracts build` limpo **antes** de
  qualquer tarefa de api.

## api

### schema + infra

- [x] **a-1** 🔴 `PlatformAdmin`, `CodigoRecuperacaoAdmin`, `AuditoriaAdmin` no `schema.prisma`,
  com **`AuditoriaAdmin.adminId` ANULÁVEL** (ajuste **CR1**) e `adminEmail` documentado como
  "o e-mail **tentado**", não "o e-mail do admin". — *aceite adicional:* o docstring explica que
  a tentativa de login com e-mail inexistente — o evento que mais importa — não tem conta atrás
  dela, e que com a coluna `NOT NULL` o critério 26 seria incumprível. Além disso, com
  os docstrings de **exceção declarada** no formato dos 3 precedentes
  (`StripeWebhookEvent`/`CadastroPendente`/`TokenRedefinicaoSenha`). — *aceite:* cada um diz
  **por que** não tem `tenantId`, e o de `AuditoriaAdmin` diz que `tenantId` é **alvo, nunca
  escopo de consulta**. — invariante: **isolamento**.
- [x] **a-2** `PlatformAdmin.senhaAlteradaEm` **sem `@default(now())`**, com comentário citando o
  achado C1 da 0007. — *aceite:* quem escreve a coluna é sempre a aplicação/CLI; o schema não
  oferece a rede que viraria o caminho.
- [x] **a-3** Migration `0008_area_administrativa` + `prisma generate`. — *aceite:* **aditiva** —
  `git diff` da migration não tem `ALTER TABLE ... DROP` nem coluna nova em tabela existente.
  ⚠️ Parar o dev server antes (Windows trava a engine); conferir se está de pé primeiro.
- [x] **a-4** `env.ts`: `ADMIN_JWT_SECRET`, `ADMIN_JWT_EXPIRES_IN` (default `8h`),
  `ADMIN_TOTP_KEY` — **opcionais no schema**, como Stripe/R2. — *aceite:* a api sobe sem elas.
- [x] **a-5** `shared/infra/cripto/cifraSimetrica.ts` (AES-256-GCM, IV por registro) +
  `.spec.ts`. — *aceite:* teste de ida-e-volta; teste de que **texto cifrado adulterado falha**
  (é a tag do GCM que faz isso, e é o motivo de ser GCM e não CBC).
- [x] **a-6** `shared/infra/totp/totp.ts` (gerar segredo, `otpauthUri`, verificar com janela ±1)
  + `.spec.ts` com vetores fixos. — *aceite:* código de um passo anterior/posterior aceito, de
  dois passos recusado. **Sem `new Date()` interno** — `agora` entra por parâmetro (lição do
  `derivarEstadoAssinatura`).
- [x] **a-7** `express.d.ts` ganha `admin?: { id: string; email: string }`. — *aceite:* o
  comentário diz **por que não é `req.user`**: `withTenant` lê `req.user.tenantId`, e um admin
  ali resolveria tenant em silêncio. — invariante: **isolamento**.

### portão

- [x] **a-8** `http/exigeConfiguracaoAdmin.ts` — `503` se faltar `ADMIN_JWT_SECRET` ou
  `ADMIN_TOTP_KEY`, **e também se `ADMIN_JWT_SECRET === JWT_SECRET`** (ajuste **A3**), montado
  **antes** de todas as rotas de `/admin`. — *aceite:* teste com as envs ausentes ⇒ `503` em
  **toda** rota de `/admin`, inclusive `/admin/login`; teste com os dois segredos iguais ⇒ `503`.
  — invariante: **superfície**.
- [x] **a-9** `http/ensureAdmin.ts` na ordem do plano §2. — *aceite:* popula `req.admin` e
  **nunca** `req.user`/`req.tenant`; `iat` ausente é fail-closed. — invariante: **isolamento**.
- [x] **a-10** `http/adminRateLimiter.ts` (login 5/15min, desafio 10/15min) com o comentário
  dizendo que **não é ele que fecha o TOTP** (D9), no formato do `authRateLimiter.ts`. —
  invariante: **superfície**.
- [x] **a-11** `shared/testing/sessaoAdmin.ts` — o par `{ token, linha de admin }`, irmão do
  `sessao.ts`. — *aceite:* existe **antes** do primeiro `.http.spec.ts` de admin, para não
  nascerem 5 cópias divergentes (lição C2 da 0007).

### autenticação do admin

- [x] **a-12** `emitirTokenAdmin.ts` (`typ:"admin"`, `ADMIN_JWT_SECRET`) e `desafioAdmin.ts`
  (`typ:"desafio"`, 5 min). — *aceite:* `ensureAdmin` recusa um `desafioToken`; um token de
  admin **falha o `jwt.verify` do `ensureAuthenticated`** e vice-versa. — invariante:
  **isolamento**.
- [x] **a-13** `AutenticarAdminService` — senha ⇒ desafio, **nunca sessão**. — *aceite:* resposta
  genérica para e-mail inexistente e senha errada; o ramo `totp_cadastro` só é alcançável
  **depois** do `bcrypt.compare` passar. — invariante: **superfície**.
- [x] **a-14** `ConcluirLoginAdminService` (TOTP ⇒ sessão) com `falhasTotp`/`bloqueadoAte`. —
  *aceite:* 5 códigos errados bloqueiam por 15 min; a 6ª tentativa recusa **sem calcular** o
  código; sucesso zera os dois campos.
- [x] **a-14b** Os **três** consumidores de desafio (`ConcluirLoginAdmin`, `AtivarTotpAdmin`,
  `UsarCodigoRecuperacao`) reconferem `ativo` **e** `bloqueadoAte` (ajuste **A5**). — *aceite:*
  teste em que a conta é desativada **depois** do desafio emitido e **antes** do código —
  nenhuma sessão nasce, e a trilha não ganha um `admin.login.totp` bem-sucedido de conta morta.
- [x] **a-15** `AtivarTotpAdminService` — primeiro login: valida o código, cifra e grava o
  segredo, gera **10** códigos de recuperação e devolve **uma vez**. — *aceite:* segredo em claro
  não existe em repouso; os códigos voltam só nesta resposta e nunca mais.
- [x] **a-16** `UsarCodigoRecuperacaoService` — **uso único por deleção condicional dentro da
  transação** que emite a sessão. — *aceite:* teste de que o mesmo código não serve duas vezes;
  teste de que não há desfecho "código gasto, sessão não emitida".
- [x] **a-17** `core/admin/routes.ts` com as 4 rotas de login. — *aceite:* teste afirmando que
  **nenhuma resposta de `/admin/*` traz `set-cookie`**, em desfecho nenhum. — invariante:
  **superfície**.

### auditoria

- [x] **a-18** `RegistrarAuditoriaService` — expõe **só** `registrar()`, que só faz `create`;
  `adminEmail` desnormalizado. — *aceite:* o docstring explica que a desnormalização existe para
  a trilha sobreviver ao admin sumir.
- [x] **a-19** Auditar os eventos de autenticação (`admin.login` ok/recusado,
  `admin.login.totp`, `admin.login.recuperacao`, `admin.totp.ativado`, `admin.bloqueado`). —
  *aceite:* login recusado **também** grava linha — é o evento que mais importa numa trilha.
- [x] **a-19b** 🔴 Login com **e-mail inexistente** grava auditoria com `adminId = null`,
  `adminEmail` = o e-mail tentado (normalizado e **truncado**) e `resultado = "recusado"`
  (ajuste **CR1**). — *aceite:* teste explícito; e o truncamento impede a tabela de virar
  depósito de payload, já que o campo passa a receber string arbitrária de anônimo.
- [x] **a-20** `http/registrarLeituraAdmin.ts` — middleware que loga a leitura cross-tenant
  (estruturado, após a resposta). — *aceite:* montado no **router** de leitura, não chamado nos
  handlers; o comentário diz, literalmente, que **não é fonte de verdade** (D4).

### leitura cross-tenant (a exceção)

- [x] **a-21** Extrair `situacaoDaLinha(sub, agora)` do `EntitlementsService`; `situacao()` passa
  a delegar. — *aceite:* **commit próprio**, assinatura pública inalterada, suíte de assinatura
  verde antes e depois. — invariante: **entitlement**.
- [x] **a-22** `ListarTenantsService` (**L1**) — `findMany` paginado + **um** `findMany` de
  assinaturas + `situacaoDaLinha` por linha. — *aceite:* teste provando que **não há N+1** (o
  mock conta as chamadas ao Prisma e o número não cresce com o nº de tenants).
- [x] **a-23** 🔴 `DetalharTenantService` (**L2**) — **toda** consulta derivada leva
  `where: { tenantId }` (`user.count`, `user.findFirst({role:"owner"})`). Ajuste **A1**. —
  *aceite:* projeção exata do `TenantAdminDetalhe`; **e um teste em que o mock devolve um usuário
  de OUTRO tenant** — o serviço não pode incluí-lo. Sem `tenantId`, o `findFirst` devolve o owner
  de um estabelecimento qualquer e a tela o rotula como sendo deste. — invariante: **isolamento**.
- [x] **a-24** `ResumoPlataformaService` (**L3**) — só `count`/`groupBy`. — *aceite:* teste
  afirmando que a resposta **não contém nenhuma string vinda de linha de dado** — só números. —
  invariante: **isolamento**.
- [x] **a-25** `ListarAuditoriaService` (**L4**) com filtro por `tenantId`/`acao` e paginação.
  — *aceite:* `tenantId` é **filtro de alvo**, e o teste confirma que ele não escopa nada além da
  própria trilha.
- [x] **a-26** Rotas `GET /admin/{tenants, tenants/:id, resumo, auditoria}`. — *aceite:* as 4
  passam por `ensureAdmin`; **nenhuma** monta `withTenant` nem `ensureEntitlement`.
- [x] **a-27** **Teste de projeção por leitura** — para cada uma das 4, afirmar que a resposta
  **não** contém `senhaHash`, `tokenHash`, `consumidorNome`, `consumidorTelefone`,
  `consumidorEmail`, nem chave de config de módulo. — *aceite:* o teste falha se alguém alargar
  um `select`. — invariante: **isolamento**.
- [x] **a-28** 🔴 **Teste estrutural `core/admin/routes.gate.spec.ts`** — nome e forma no padrão
  dos `*.gate.spec.ts` que já existem (`modules/agendamento/publicRoutes.gate.spec.ts`,
  `core/billing/webhookRoutes.gate.spec.ts`): allowlist nomeada + leitura do **stack real** do
  router. Ajustes **A2/A4/A6**. Trava:
  (i) a lista de serviços de **`core/admin/services/` inteiro** — leitura **e** escrita, porque a
  escrita também lê um tenant escolhido por quem chama;
  (ii) a lista de rotas montadas em `/admin`, **e a ordem**: `exigeConfiguracaoAdmin` é a
  **primeira** camada do stack, e toda rota fora das 4 de login tem `ensureAdmin`;
  (iii) ausência de `auditoriaAdmin.(update|delete|deleteMany|updateMany|upsert)` **e** de
  `auditoria_admin` perto de `$executeRaw`/`$queryRaw` em `src/`;
  (iv) ausência de `subscription.(update|create|upsert)` dentro de `core/admin/`;
  (v) 🔴 dentro de `core/admin/`, a **única** chamada Prisma sobre modelo de módulo permitida é
  `reserva.count` — `reserva.findMany`, `reservaServico.*`, `servico.*`, `profissional.*`
  quebram a suíte.
  — *aceite:* cada asserção falha com mensagem apontando para `spec.md` §Invariantes, e
  **acrescentar uma 5ª leitura quebra a suíte**. — invariante: **isolamento + entitlement**.
- [x] **a-29** Teste: **token de lojista em cada rota de `/admin` ⇒ 401**; **token de admin em
  rota privada do painel ⇒ 401**. — *aceite:* os dois sentidos, rota a rota. — invariante:
  **isolamento**.

### escrita (a alavanca)

- [x] **a-30** `AlterarStatusTenantService` — `$transaction` com `tenant.update` + auditoria. —
  *aceite:* teste provando que **falha na auditoria desfaz a mudança de status** (é a única
  propriedade que faz a trilha valer algo).
- [x] **a-31** Idempotência com registro: status já igual ⇒ `resultado:"sem_efeito"`, sem erro. —
  *aceite:* a linha de auditoria **existe** mesmo quando nada mudou.
- [x] **a-32** Rotas `POST /admin/tenants/:id/{suspender,reativar}` com `motivo` obrigatório. —
  *aceite:* motivo ausente/curto ⇒ `400` do zod; tenant inexistente ⇒ `404`. **E o docstring da
  rota de suspender carrega a mitigação do CR3**, migrada do modal que a 0008b terá: a alavanca é
  **para abuso ou fraude**, e **a cobrança no Stripe não é interrompida** — suspensão a pedido do
  lojista é caso do Customer Portal da 0005, não desta rota.
- [x] **a-33** Teste de trava: suspender um tenant faz `withTenant` recusar a rota privada dele
  na requisição seguinte (`404 TENANT_NOT_FOUND`) e `AutenticarAssinanteService` recusar o login.
  — *aceite:* prova que a alavanca **tem** efeito, em vez de supor. — invariante: **isolamento**.

### #45

- [x] **a-34** 🔴 `RedefinirSenhaService`: `403 ESTABELECIMENTO_SUSPENSO` **antes** do
  `$transaction`, escrito como `!== "ativo"` (**allowlist**) com o comentário dizendo por que
  **não** pode virar `=== "suspenso"` (ajuste **CR2**). — *aceite:* o token **não é consumido**
  quando a recusa acontece (teste afirmando que a linha ainda existe depois do 403).
- [x] **a-34b** 🔴 Atualizar o fixture `TOKEN_ROW` de `core/auth/senha.http.spec.ts:90-99` com
  `tenant.status = "ativo"` (ajuste **CR2**). — *aceite:* **nenhum dos 13 testes do bloco de
  `/senha/redefinir` muda de semântica** — só ganham o campo que o serviço novo lê. ⚠️ Sem esta
  tarefa, ~10 deles ficam vermelhos com `403` e a correção mais curta é inverter a checagem para
  fail-open.
- [x] **a-34c** Teste que **trava a allowlist**: tenant com um status que não é `ativo` nem
  `suspenso` também recebe `403`. — *aceite:* é o único teste que distingue allowlist de denylist
  hoje, e é o que impede a inversão de passar despercebida. — invariante: **superfície**.
- [x] **a-35** Teste em `senha.http.spec.ts`: passo 1 para conta de tenant suspenso **continua
  `202` e continua enviando** (D6 — o passo 1 não é tocado). — *aceite:* falha se alguém
  "otimizar" barrando no passo 1 e reintroduzir o desvio na rota anônima. — invariante:
  **superfície**.

### CLI

- [x] **a-36** `scripts/admin.ts` com `criar` e `senha`, e o `--help` repetindo o aviso do CR3
  (é o que o operador de 0008 lê, já que não há tela). — *aceite:* `criar` imprime a senha
  **uma vez** e deixa `totpSecretCifrado = null` (o 1º login obriga a ativação); `senha` carimba
  `senhaAlteradaEm` com o relógio da aplicação e **derruba as sessões** daquele admin; ambos
  gravam auditoria.
- [x] **a-37** `package.json`: script `admin` + deps. — *aceite:* `pnpm --filter @aurea/api admin
  criar <email> <nome>` funciona no dev.

## painel

- [x] **p-1** Ramo novo no interceptor de `src/lib/api.ts`: reage **só** a `404` +
  `TENANT_NOT_FOUND`, e não redireciona se já estamos na rota destino — as mesmas duas travas do
  ramo de 402. — *aceite:* um 404 qualquer continua caindo no `mensagemErro` de sempre.
- [x] **p-2** `SuspensoPage.tsx` + rota `/suspenso`. — *aceite:* texto leigo ("Este
  estabelecimento está suspenso. Fale com o suporte."), sem jargão e sem código de erro na tela.
- [x] **p-3** Não mexer na mensagem de login. — *aceite:* nenhum diff em `LoginPage`/
  `AutenticarAssinanteService` quanto à mensagem (critério 22).

## apps/admin — ⚠️ FORA DA 0008 (promovido a 0008b no gate)

> Preservado aqui como ponto de partida da 0008b, **não** como trabalho desta branch.
> ⚠️ O ajuste **CR3** (rótulo "Suspender por abuso ou fraude" + aviso de que a cobrança não
> para) foi migrado para as tarefas **a-32** e **a-36** da api, porque sem app ele não teria
> onde morar — e é a mitigação de um problema que existe com ou sem tela.


- [ ] **x-1** Scaffold espelhando `apps/painel`: vite, **preset tailwind de `@aurea/config`**
  (requisito, não conveniência — é dele que vem o fallback do CR4), tsconfig, eslint,
  `index.html`, porta **5175**. — *aceite:* **sem `dev:tunnel`** no `package.json` (critério 32); `pnpm dev` na
  raiz sobe 4 processos e isso está no README.
- [ ] **x-2** `CORS_ORIGINS` do dev inclui `http://localhost:5175`. — *aceite:* documentado no
  `.env.example`/README, não só na máquina.
- [ ] **x-3** `SessaoAdminContext` — token em `useState`. — *aceite:* ⚠️ **nenhuma** ocorrência
  de `localStorage`/`sessionStorage`/`document.cookie` no app; um comentário no contexto explica
  que recarregar desloga **de propósito** (D1).
- [ ] **x-4** `lib/api.ts` — axios com `withCredentials: false`, header `Authorization: Bearer`,
  interceptor de `401` que limpa a sessão e volta ao login. — *aceite:* o app nunca envia cookie.
- [ ] **x-5** `LoginPage` — senha → TOTP → (1º acesso) ativação com QR + os 10 códigos. —
  *aceite:* os códigos aparecem com aviso de que não voltam; a tela não os guarda em lugar nenhum.
- [ ] **x-6** `TenantsPage` (lista + busca + filtro por status) e `ResumoPage`. — *aceite:* o app
  **não seta `--cor-primaria-*`** em lugar nenhum, então a rampa cai no fallback Aurea do preset
  de `@aurea/config` (ajuste **CR4**). ⚠️ `@aurea/ui` continua usando `primaria-*` por dentro e
  isso está certo — a regra é sobre as CSS vars, não sobre as classes.
- [ ] **x-7** `TenantDetalhePage` com suspender/reativar em modal de confirmação **exigindo
  motivo**. — *aceite:* segue a convenção do painel para ação destrutiva (confirmação explícita);
  o botão mostra estado de carregamento. **Rótulo "Suspender por abuso ou fraude"** e aviso no
  modal de que **a cobrança no Stripe não é interrompida** (ajuste **CR3**) — sem isso, atender
  "quero pausar" com uma suspensão corta o acesso e segue cobrando o cartão.
- [ ] **x-8** `AuditoriaPage` paginada, com filtro por tenant e por ação. — *aceite:* mostra
  quem, o quê, quando, sobre qual tenant, motivo e resultado.

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em **api, painel, contracts**
- [x] `pnpm --filter @aurea/api test` verde — **≥ 370** (baseline) + os novos
- [x] `pnpm --filter @aurea/contracts test` verde — **≥ 149**
- [x] `pnpm build` limpo nos 3 apps
- [x] Migration aplicada no dev + `pnpm --filter @aurea/api admin criar` executado uma vez
- [x] `roadmap.md`: **#15** marcado, **#45** fechado, e a seção L aberta com o que ficou de fora
      (aviso de suspensão ao lojista, **suspender também pausar a cobrança no Stripe**, rotação
      de admin pela UI, índice de `Reserva.createdAt`, append-only no banco, exportar trilha)
- [x] `roadmap.md`: **0008b** aberta com os critérios 30–32 e as 8 tarefas `x-*`
- [ ] Fluxo manual no browser — **o Augusto** valida (Claude não dirige a app)
