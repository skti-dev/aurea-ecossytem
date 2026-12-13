# Plano — [0021] Trocar a senha estando logado e aviso "sua senha foi alterada"

> Spec: `spec.md` (mesma pasta). Leitores por app (api, painel) rodados em 2026-10-05; as
> evidências abaixo vêm deles e foram reconferidas na fonte.

## Design técnico

### 1. Rota — `POST /auth/senha/trocar` (`core/auth/routes.ts`)

```
ensureAuthenticated → withTenant → trocarSenhaRateLimiter (por usuário) → handler
```

- `ensureAuthenticated` primeiro: a ordem do `sessaoEsperada.gate.spec.ts:105-113` vale para toda
  rota que o usa (nada chamado `withTenant` antes dele). O `409 SESSAO_DIVERGENTE` sai antes de tudo.
- `withTenant`: tenant suspenso ⇒ `404 TENANT_NOT_FOUND` (`withTenant.ts:21-27`). Ele só expõe
  `req.tenant = { id, slug }` (`:30`) — o nome do estabelecimento para a regra de contexto vem da
  leitura do serviço (abaixo), não do `req`.
- Limiter **depois** da autenticação (`express-rate-limit`, 15 min, 10), com `keyGenerator: req =>
  req.user?.id ?? req.ip` — **por usuário, não por IP** (ajuste A1 do guard: com `TRUST_PROXY`
  desligado, `env.ts:27`, o IP é o do túnel para todos e o balde seria global; mesma armadilha de
  `rateLimitAssinatura.ts:14-31`). Diverge do `rateLimitNome.ts` (por tenant, `skipFailedRequests`)
  de propósito: aqui a chave é a pessoa (um operador não gasta a cota do dono) e **toda** tentativa
  conta, porque cada uma custa um `bcrypt`.
- Handler: `TrocarSenhaInput.parse(req.body)` → `TrocarSenhaService.execute({ userId: req.user!.id,
  tenantId: req.tenant!.id, senhaAtual, senha })` → `setSessionCookie(res, token)` →
  `res.status(200).json({})`.
- O comentário do topo de `routes.ts` (`:17-33`) ganha a rota privada e o parágrafo da D1 da spec:
  "esta rota compara senha e emite sessão, mas só para quem já tem uma sessão válida do mesmo usuário".

### 2. `TrocarSenhaService` (`core/auth/services/TrocarSenhaService.ts`)

`@injectable`, recebe `PrismaClient`, `HoldStore` e `AvisarSenhaAlteradaService`. Ordem:

1. `user.findFirst({ where: { id: userId, tenantId }, include: { tenant: { select: { nome: true } } } })`.
   Ausente ⇒ `401 UNAUTHENTICATED` (não deveria acontecer depois do `ensureAuthenticated`; fail-closed).
   ⚠️ `findFirst`, não `findUnique`: o `ensureAuthenticated` já usa `user.findUnique`
   (`ensureAuthenticated.ts:65-70`) e assim o mock dos testes HTTP não precisa de sequência.
2. **Recusas que só dependem do que foi digitado, ANTES do teto e do `bcrypt`** (ajuste A2 do guard
   / CR1 da crítica):
   - `senha === senhaAtual` (os dois campos da entrada) ⇒ `400 SENHA_IGUAL_A_ATUAL`;
   - regra de contexto `problemasDaSenha(senha, [user.email, user.nome, user.tenant.nome])` ⇒ `400
     SENHA_FRACA` com a primeira mensagem (como `RedefinirSenhaService.ts:113-120`).

   ⚠️ **A posição é a defesa.** Depois do `compare`, as duas virariam um oráculo silencioso: com
   `senhaAtual = palpite` e `senha = palpite`, a resposta seria `IGUAL` no acerto e `INCORRETA` no
   erro — sem troca, sem aviso, e com o teto devolvido. Antes do `compare`, elas respondem igual
   para a senha atual certa e errada. Invariante a manter (e escrever no docstring): **depois do
   `compare` verdadeiro, o único desfecho é a troca** (ou o `409` de corrida, que também não
   distingue nada que o atacante não saiba).
3. **Teto por usuário — reserva antes de comparar** (padrão de `EntrarConsumidorService.ts:65-67` e
   `:128-132`): `n = holdStore.incrementarPorIp("auth:senha:troca:" + userId, 15 min)`; `n >
   MAX_FALHAS_TROCA_SENHA` (5) ⇒ `429 RATE_LIMITED` "Muitas tentativas com a senha atual. Espere
   alguns minutos ou saia e use Esqueci minha senha." **sem** chamar o `bcrypt` (CR3). Reservar
   antes (e não contar depois do erro) fecha a rajada paralela: 20 requisições simultâneas reservam
   20 unidades, e só 5 comparam.
4. `bcrypt.compare(senhaAtual, user.senhaHash)`; falso ⇒ `400 SENHA_ATUAL_INCORRETA` (a unidade
   reservada **fica**: é uma falha).
5. Senha atual provada ⇒ `holdStore.devolver(chave)` em `try/catch` com `console.warn` (acerto não
   consome o teto — critério 8).
7. `senhaHash = bcrypt.hash(senha, 10)`; `agora = new Date()` (relógio da aplicação — C1 da 0007).
8. **Escrita condicional** (critério 12):
   `user.updateMany({ where: { id: userId, tenantId, senhaAlteradaEm: user.senhaAlteradaEm }, data:
   { senhaHash, senhaAlteradaEm: agora } })`; `count === 0` ⇒ `409 SENHA_ALTERADA_AGORA`. Uma
   operação só, sem `$transaction`.
9. `token = emitirTokenSessao({ id: user.id, role: user.role }, { id: tenantId })`.
10. `this.aviso.execute({ email: user.email, nome: user.nome, via: "troca" })` — destacado (§3) e
    **depois** do token (A3): nada que aconteça no aviso pode custar a sessão de quem trocou.
11. Retorna `{ token }`. A senha (atual ou nova) não vai para log em ponto nenhum.

**Por que o `iat` novo passa:** `agora` e `iat` são do mesmo relógio (Node); `iat = floor(t_emissão)
≥ floor(agora)`, logo `floor(agora) ≤ iat + TOLERANCIA_REVOGACAO_S`. A sessão de quem trocou vale; a
anterior (iat de horas/dias) cai.

**Redis fora do ar:** `RedisHoldStore` lança (`container.ts:30`, sem fallback em produção) ⇒ a troca
responde `500`. *Fail-closed* aceito e declarado, como no `EntrarConsumidorService.ts:47-48`: o teto
é a defesa principal da rota, e trocar a senha não é urgente a ponto de valer sem ela (o reset da
0007 continua disponível).

### 3. Aviso — `AvisarSenhaAlteradaService` + `montarEmailSenhaAlterada`

- `core/auth/emails/montarEmailSenhaAlterada.ts`: função **pura** `({ nome, via, linkRedefinir }) →
  ConteudoNotificacao`, no molde de `montarEmailRedefinicaoSenha.ts` (tabela + `bgcolor`, texto puro
  com o link, `escapar(nome)`). `via: "troca" | "redefinicao"` muda **uma** frase e, em
  `"redefinicao"`, acrescenta o parágrafo "troque a senha do seu e-mail antes" (critério 18).
- `core/auth/services/AvisarSenhaAlteradaService.ts`: `@injectable`, recebe `EnviarEmailService`.
  Método único **`execute(...)`: `void`** (padrão de um `execute()` por serviço — CR7), que faz
  `void this.email.execute(email, conteudo, ORCAMENTO_AVISO_SENHA).catch(...)`. O `void` + `.catch`
  mora **dentro** do serviço, para nenhum chamador poder esquecê-lo (rejeição solta derruba o
  processo, e um `await` no chamador da 0007 reabriria o relógio). ⚠️ **O corpo INTEIRO fica
  protegido** (A3): montar o conteúdo e ler a env acontecem dentro de um `try/catch` síncrono (ou de
  uma `Promise.resolve().then(...)`), porque um `throw` síncrono do montador escaparia do `.catch` e
  viraria `500` **depois do commit** — na 0007, uma senha trocada com resposta de erro; no #41, a
  pessoa sem o cookie novo. Teste com o montador lançando. O link é
  `${env.APP_PAINEL_URL}/esqueci-senha`, sem parâmetro.
- `ORCAMENTO_AVISO_SENHA` em `EnviarEmailService.ts`, ao lado dos dois existentes (`:13-33`):
  `{ rotulo: "email:aviso-senha", prefixo: "email:aviso-senha:destino:", limite: () =>
  env.NOTIF_DESTINO_LIMITE }`. Mesmo teto numérico, **chave separada** (D6 da spec). O docstring da
  classe ganha a terceira exceção ao "mesmo teto", com o porquê, e o "pior caso por vítima" de
  `EnviarEmailService.ts:58` passa a ser **a soma dos três tetos** (A4).
- `RedefinirSenhaService`: injeta `AvisarSenhaAlteradaService` e chama `execute({ ..., via:
  "redefinicao" })` **depois** do `$transaction` (`:139-150`), com `user.email`/`user.nome` já
  carregados. Nada mais muda na rota da 0007.

### 4. Gate estrutural — `core/auth/senhaAlterada.gate.spec.ts`

No molde de `core/recebimentos/contaRecebimentoWriters.gate.spec.ts:17-80` (`semComentarios`,
`fontes`, anti-vacuidade):

- **G1 — lista FECHADA de quem menciona `senhaHash` em `src/`** (CR4/A7: regex de escrita não pega
  `upsert`, `data` montado em variável, espaço antes do `{`, SQL cru). O gate lista todo fonte de
  `src/` (fora `.spec.`) que contém `senhaHash` e compara com uma lista exata, cada arquivo
  classificado: **troca de senha de `User`** — `RedefinirSenhaService.ts`, `TrocarSenhaService.ts` —
  que têm de conter `AvisarSenhaAlteradaService`; **leitura/criação** — `AutenticarAssinanteService`,
  `ConfirmarCadastroService` (conta nova), `IniciarCadastroService` (cadastro pendente),
  `AutenticarAdminService` (super-admin). Um arquivo novo que mencione `senhaHash` quebra o gate e
  obriga a decidir de que lado ele fica. `scripts/admin.ts` (`platformAdmin`) e `prisma/seed.ts`
  ficam fora de `src/` e fora do escopo do aviso, declarados no comentário do gate.
- **G2 — ninguém chama o canal direto pelo aviso:** `montarEmailSenhaAlterada` só é importado por
  `AvisarSenhaAlteradaService.ts`.
- **G3 — a rota privada nova**, lida **por identidade** dos middlewares com o `rotasDe` de
  `sessaoEsperada.gate.spec.ts:43-62` (CR4): `post /senha/trocar` do `authRoutes` tem
  `ensureAuthenticated` antes de `withTenant`, e **não** tem `ensureEntitlement` nem a variante
  `SemSessaoEsperada`. Asserção pontual, porque o G-api2 (`:93-96`) não cobre o `authRoutes` (e não
  pode cobri-lo inteiro: as rotas anônimas e o `/me` falhariam).
- Anti-vacuidade: a lista encontrada não é vazia e inclui o `RedefinirSenhaService`; a rota é achada.

### 5. Painel

- **`routes.tsx`:** `<Route path="conta" element={<ContaPage />} />` ao lado de `assinatura` e
  `recebimentos` (`routes.tsx:134-139`), fora do `<ExigeAssinatura>` (`:142`).
- **`AppLayout.tsx`:** o `<span className="hidden … sm:inline">{user?.nome}</span>` (`:111`) vira um
  `NavLink to="/conta"` (ícone `UserRound`, existe no `lucide-react` 1.24.0; nome em `sm:inline`,
  `aria-label="Conta"`), visível no celular só com o ícone. Não entra em `abas` (barra de baixo).
  Estado ativo com `primaria-*` (white-label, memória), nunca `aurea-*`. Conferir em 375 px: selo +
  Ajuda + Conta + Sair cabem (o ícone sozinho ocupa ~32 px) (CR8).
- **`pages/ContaPage.tsx`:** `TituloSecao` "Conta"; `Card` com nome e e-mail (`useAuth().user`, que
  vem do `/auth/me` e sobrevive ao F5); `<CardSenha />`.
- **`components/CardSenha.tsx`:** fechado mostra "Senha" + texto de apoio ("Trocar a senha
  desconecta os outros aparelhos em que você entrou.") e o botão "Trocar senha" à direita. Aberto:
  `useForm({ resolver: zodResolver(TrocarSenhaCampos) })`, três campos com o `verSenha` inline (como
  `RedefinirSenhaPage.tsx:179-229`), `autoComplete="current-password"`/`"new-password"`,
  `<MedidorSenha senha={watch("senha")} contexto={[user.email, user.nome, estabelecimento?.nome ??
  ""]}>` (`useEstabelecimento()`, nunca `tenant.nome` — `estabelecimento.gate.spec.ts:38-42`). Ações
  à direita: Cancelar, "Trocar senha". Mutação em `hooks/useTrocarSenha.ts` (padrão do CLAUDE.md do
  painel — CR7), sem `onSuccess` de cache (não há o que tocar):
  - sucesso ⇒ `toast.sucesso(...)`, `reset()`, fecha;
  - erro ⇒ `campoDoErroTrocaSenha(codigoErro(e))` decide: `"senhaAtual"` para
    `SENHA_ATUAL_INCORRETA`, `"senha"` para `SENHA_IGUAL_A_ATUAL`/`SENHA_FRACA` ⇒ `setError` no campo
    **e** `toast.erro` (padrão de `OnboardingPage.tsx:68-75`, que faz os dois); qualquer outro ⇒ só
    `toast.erro(mensagemErro(e))`.
  - ⚠️ **Nada de `aplicarSessao`, `invalidateQueries`, `AUTH_ME`** — o usuário é o mesmo (D1). O
    `sessao.gate.spec.ts` já proíbe `["auth"`/`AUTH_ME`/`.clear(`/`removeQueries(` fora de
    `lib/sessao.ts`, e nada nele exige `aplicarSessao`.
- **`lib/api/senha.ts`** (já existe, `:11-24`): + `trocarSenha(input: TrocarSenhaInput)`.
- **`lib/trocaSenha.ts`** (+ `.spec.ts`): a função pura `campoDoErroTrocaSenha`. O painel não tem
  testing-library/jsdom (só vitest em node), então a lógica testável sai do componente.
- Mutações não re-tentam (`retry.ts:139-156`, `mutations.retry: 0`): um `429` ou `400` não vira rajada.

### 6. Roadmap e docs

- `roadmap.md`: #41 e #42 ✅ (spec core/0021); seção **AI** com itens novos a partir do **#145**
  (nenhuma branch aberta: `git branch --no-merged staging` vazio em 2026-10-05):
  - **#145** avisar a SeabraTech de trocas de senha (opção (c) do #42);
  - **#146** fila com retentativa para os e-mails de segurança do core (aviso perdido se o processo cair);
  - **#147** "desconectar os outros aparelhos" sem trocar a senha (hoje só trocando);
  - **#148** revogação estrita, sem a tolerância de 2 s, para o token emitido em laço (A6 do guard);
  - nota no **#65** (sobe de prioridade: a 0021 torna o `SESSAO_REVOGADA` frequente) e no **#78**
    (a tela "Conta" existe; falta mover o nome).
- `invariantes.md` §2: uma linha na lista de rotas fora do portão de entitlement por serem de conta.
- `glossario.md`: **Tela Conta** e **Aviso de senha alterada**.
- `context-map.md` §6: "auth do assinante" ganha "troca de senha logado".

## Mudanças no contrato (@aurea/contracts)

Arquivo novo `packages/contracts/src/core/trocaSenha.ts`, exportado no `core/index.ts`:

```ts
/** Teto de falhas da senha atual, por usuário, na janela. */
export const MAX_FALHAS_TROCA_SENHA = 5;
export const MINUTOS_JANELA_TROCA_SENHA = 15;

export const CODIGO_SENHA_ATUAL_INCORRETA = "SENHA_ATUAL_INCORRETA";
export const CODIGO_SENHA_IGUAL_A_ATUAL = "SENHA_IGUAL_A_ATUAL";
export const CODIGO_SENHA_ALTERADA_AGORA = "SENHA_ALTERADA_AGORA";

/** Objeto base (sem refine) — o .strict() vive aqui. */
const camposBase = {
  senhaAtual: z.string().min(1).max(SENHA_MAX),
  senha: SenhaForte,
  confirmacaoSenha: z.string()
};

/** Formulário do painel. */
export const TrocarSenhaCampos = z.object(camposBase).superRefine(confere);
/** Rota: mesmos campos, .strict() — userId/tenantId no corpo são RECUSADOS. */
export const TrocarSenhaInput = z.object(camposBase).strict().superRefine(confere);
```

- `senhaAtual` **não** passa por `SenhaForte`: a senha atual pode ser anterior à 0006 (piso antigo);
  exigir força dela trancaria contas legadas fora da troca — mesmo princípio do `LoginInput.senha:
  min(1)`. `max(SENHA_MAX)` porque o `bcrypt` ignora além de 72 bytes, e um corpo enorme é só CPU.
- `confere` = o mesmo `superRefine` de `redefinicaoSenha.ts` (confirmação ⇒ `"As senhas não
  conferem."` em `confirmacaoSenha`), extraído para uma função local.
- Testes em `trocaSenha.spec.ts`: `.strict()` recusa `userId`; `senhaAtual` curta (legada) aceita;
  confirmação divergente; senha nova fraca recusada.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Rota privada `ensureAuthenticated → withTenant`. `req.user.tenantId` vem da **linha do banco** e diverge ⇒ 401; o tenant é resolvido do usuário, nunca do corpo. O serviço lê e escreve com `{ id: req.user.id, tenantId: req.tenant.id }`. Corpo `.strict()`. O aviso sai para o `email` da linha. Sem tabela nova; contador Redis chaveado pelo `userId` (UUID global). Sessão esperada (0018) recusa a aba de outro usuário antes de tudo | `ensureAuthenticated.ts:65-104` (A1 da 0007), `withTenant.ts:18-30`, `sessaoEsperada.gate.spec.ts:105-113`; plano §2 passos 1 e 8; contrato `TrocarSenhaInput.strict()`; gate G3 |
| Entitlement | **Sem `ensureEntitlement`, de propósito, sem exceção nova**: gestão de conta, não recurso de módulo; funciona com assinatura vencida, como `/assinatura`, `/estabelecimento` e `/recebimentos`. Não concede nada além da sessão que o usuário já tinha. Tela `/conta` fora do `ExigeAssinatura` | `core/tenants/routes.ts:11-18` (mesmo argumento), `routes.tsx:134-142`; gate G3 trava a ausência |
| Superfície pública endurecida | **Nenhuma rota pública nova.** A `POST /auth/senha/redefinir` (0007) muda só depois do commit: envio destacado, sem `await`, sem mudar status/corpo/tempo/limiters. Link do aviso para página pública existente, sem parâmetro. Rota privada endurecida mesmo assim: teto por usuário em Redis reservado antes do `bcrypt`, teto de requisições por usuário (não IP — A1), zod; recusas da senha nova antes do `compare` (A2) `.strict()`, senha fora de log, `429` sem comparar | plano §2 passo 2, §3; `RedefinirSenhaService.ts:139-150`; `senha.http.spec.ts` (teste novo de que a 0007 segue `200 {}` sem cookie com o aviso) |

## Verificação de premissas

| # | Premissa | Estado | Evidência |
|---|----------|--------|-----------|
| P1 | `senhaAlteradaEm` derruba sessões anteriores e aceita a emitida depois, no mesmo relógio | ✅ | `ensureAuthenticated.ts:79-89`, `toleranciaRevogacao.ts` |
| P2 | `emitirTokenSessao` + `setSessionCookie` reutilizáveis fora do login | ✅ | `emitirTokenSessao.ts:20`, `sessionCookie.ts:25-27`; já usados pela `ConfirmarCadastroService` |
| P3 | `HoldStore.incrementarPorIp`/`devolver` com janela fixa, atômico, e fake em memória para teste | ✅ | `HoldStore.ts` (docstring 0023/D2c), `HoldStoreMemoria.ts`; uso em `EntrarConsumidorService.ts:65-67,128-132` |
| P4 | `EnviarEmailService` aceita orçamento por parâmetro | ✅ | `EnviarEmailService.ts:13-33,79-83` |
| P5 | `RedefinirSenhaService` aceita nova dependência por DI sem registro | ✅ | `@injectable`, resolvido por `container.resolve` (`routes.ts:80`) |
| P6 | `withTenant` não traz `tenant.nome` | ⚠️ contornado | `withTenant.ts:30` — o serviço lê `tenant.nome` na própria consulta (§2 passo 1) |
| P7 | `/auth/me` devolve `nome` e `email` (sobrevive ao F5) | ✅ | `core/auth/routes.ts:105-113`; `UserPublic` em `contracts/core/index.ts:193-198` |
| P8 | `lib/api/senha.ts` existe no painel | ✅ | `apps/painel/src/lib/api/senha.ts:11-24` (função nova entra nele) |
| P9 | Uma rota fora do `ExigeAssinatura` funciona como `/assinatura` | ✅ | `routes.tsx:122-152` |
| P10 | Mutação com 4xx não é re-tentada | ✅ | `retry.ts:139-156` (`mutations.retry: 0`) |
| P14 | `.strict().superRefine` é válido no zod do repo; `senhaAlteradaEm` é `TIMESTAMP(3)` (igualdade exata no `updateMany`) | ✅ | zod 3.23; migration da 0007 (verificado pela crítica e pelo guard) |
| P11 | Painel tem infra de teste de componente | ❌ → contornado | só vitest em node, sem jsdom; a lógica de erro vira função pura (`lib/trocaSenha.ts`) |
| P12 | Nenhuma branch aberta colide na numeração do roadmap | ✅ | `git branch --no-merged staging` vazio em 2026-10-05 |
| P13 | O `G-api2` cobre o `authRoutes` | ❌ → gate próprio | `sessaoEsperada.gate.spec.ts:93-96`; G3 do gate novo |

## Arquivos por app (criar/alterar)

### contracts
- **criar** `packages/contracts/src/core/trocaSenha.ts`, `trocaSenha.spec.ts`
- **alterar** `packages/contracts/src/core/index.ts` (export)

### api
- **criar** `src/core/auth/services/TrocarSenhaService.ts`
- **criar** `src/core/auth/services/AvisarSenhaAlteradaService.ts`
- **criar** `src/core/auth/emails/montarEmailSenhaAlterada.ts`, `.spec.ts`
- **criar** `src/core/auth/trocaSenha.http.spec.ts`
- **criar** `src/core/auth/senhaAlterada.gate.spec.ts`
- **alterar** `src/core/auth/routes.ts` (rota + comentário do topo)
- **alterar** `src/core/auth/http/authRateLimiter.ts` (`trocarSenhaRateLimiter`)
- **alterar** `src/core/auth/services/RedefinirSenhaService.ts` (aviso depois do commit)
- **alterar** `src/shared/infra/email/EnviarEmailService.ts` (`ORCAMENTO_AVISO_SENHA` + docstring)
- **alterar** `src/core/auth/senha.http.spec.ts` (aviso no caminho da 0007; `200 {}` sem cookie)

### painel
- **criar** `src/pages/ContaPage.tsx`, `src/components/CardSenha.tsx`
- **criar** `src/lib/trocaSenha.ts`, `src/lib/trocaSenha.spec.ts`
- **alterar** `src/routes.tsx`, `src/components/AppLayout.tsx`, `src/lib/api/senha.ts`

### agendar
- nenhuma mudança.

### docs
- `specs/system/roadmap.md`, `invariantes.md`, `glossario.md`, `context-map.md`.

## Ordem de execução

1. contracts (`trocaSenha.ts` + spec) → `pnpm --filter @aurea/contracts build`.
2. api: `ORCAMENTO_AVISO_SENHA` → e-mail puro + spec → `AvisarSenhaAlteradaService` → aviso no
   `RedefinirSenhaService` + teste na `senha.http.spec.ts` → `TrocarSenhaService` + limiter + rota →
   `trocaSenha.http.spec.ts` → gate. Suíte inteira verde.
3. painel: `lib/trocaSenha.ts` + spec → `lib/api/senha.ts` → `CardSenha` → `ContaPage` → rota →
   cabeçalho. Typecheck, lint, testes.
4. docs (roadmap, invariantes, glossário, context-map).

## Testes (o que cada um trava)

`trocaSenha.http.spec.ts` (cadeia real, prisma mockado, `HoldStoreMemoria`, canal fake):
- sem cookie ⇒ 401; tenant suspenso ⇒ 404; header `x-aurea-sessao` divergente ⇒ 409 e **nenhum**
  `updateMany`;
- assinatura vencida não importa (nenhuma consulta a `subscription`; o mock nem a tem);
- corpo com `userId`/`tenantId` ⇒ 400 e nenhum `updateMany`;
- senha atual errada ⇒ 400 `SENHA_ATUAL_INCORRETA`, sem `Set-Cookie`, sem escrita;
- 6ª falha ⇒ 429 **e `bcrypt.compare` não chamado** (spy), **também com a senha certa** na 6ª (CR3);
  acerto depois de 4 falhas não consome (contador volta); rajada paralela de 10 com senha errada ⇒ no
  máximo 5 comparações;
- 11ª requisição do mesmo **usuário** ⇒ 429; um **segundo usuário** do mesmo IP não é afetado (A1);
- **oráculo fechado (A2/CR1):** nova igual à atual digitada ⇒ o mesmo `400 SENHA_IGUAL_A_ATUAL` com
  a senha atual certa e com ela errada, `bcrypt.compare` não chamado, teto intocado; nova com o nome
  do estabelecimento ⇒ o mesmo `400 SENHA_FRACA` nos dois casos, idem;
- montador do aviso lançando (mock) ⇒ a troca responde 200 com `Set-Cookie` (A3);
- sucesso ⇒ 200 `{}`, `Set-Cookie` `aurea.token` httpOnly; `updateMany` com `where` exatamente
  `{ id: "u1", tenantId: "t1", senhaAlteradaEm: <lida> }`; `senhaAlteradaEm` gravado é `Date`;
- **o cookie novo passa** no `ensureAuthenticated` com `senhaAlteradaEm` = o gravado; **o token
  antigo** recebe 401 `SESSAO_REVOGADA` (usa o middleware real);
- `updateMany.count = 0` ⇒ 409 `SENHA_ALTERADA_AGORA`, sem `Set-Cookie`, sem aviso;
- aviso enviado uma vez para o e-mail da **linha** (não do corpo), com o link de `/esqueci-senha`
  sem `?`; canal que rejeita ⇒ resposta continua 200 com cookie;
- nenhum log contém as senhas (spy em `console.*`).

`senha.http.spec.ts` (0007): redefinição bem-sucedida dispara o aviso `via: "redefinicao"`; a resposta
continua `200 {}` sem `Set-Cookie`, também com o canal travado (resposta antes do envio), com o canal
rejeitando e com o montador lançando; token inválido ⇒ nenhum aviso. ⚠️ Os casos de sucesso já
existentes passam a gerar um envio destacado: cada um **espera** o aviso (`vi.waitFor`) antes de
terminar, senão ele cai no `enviados` do teste seguinte (`beforeEach` em `:153`, asserção em `:597`
— CR5). A `trocaSenha.http.spec.ts` chama `resetKey` do limiter (ou recria o app) por caso.

`montarEmailSenhaAlterada.spec.ts`: as duas variações; link sem parâmetro; `nome` com `<script>`
escapado; corpo sem horário, sem e-mail de destino, sem nome do estabelecimento no assunto.

`EnviarEmailService.spec.ts`: o orçamento do aviso tem chave própria (esgotar o core não cala o aviso).

Painel `lib/trocaSenha.spec.ts`: mapeamento código → campo, e desconhecido ⇒ toast.

## Riscos / rollback

- **Rollback:** sem migration. Reverter o merge remove a rota, a tela e o aviso; nenhuma coluna ou
  tabela fica para trás. Sessões emitidas pela rota nova são JWT comuns e continuam válidas.
- **Redis fora** ⇒ troca de senha responde 500 (fail-closed, §2) e o aviso não sai (o `.catch` loga).
- **Gate.** A única pergunta de produto é a opção do #42 (D5 da spec). Se for (b), este plano é
  refeito: rota pública com token, modelo novo com `tenantId`, testes de superfície pública.

## Notas de implementação (2026-10-05)

- **Commits:** contrato → aviso (orçamento, e-mail, serviço, chamada na 0007) → troca logado (serviço,
  limiter, rota, teste HTTP, gate) → painel → docs. Sem migration.
- **Suítes:** contracts 446 · api 1677 (99 arquivos; +21 em `trocaSenha.http.spec.ts`, +6 em
  `senha.http.spec.ts`, +9 no gate, +4 do e-mail, +2 do orçamento) · painel 291. Typecheck e lint limpos
  nos três; `pnpm --filter @aurea/painel build` ok.
- **Mutação conferida:** movendo as recusas da senha nova para depois do `bcrypt.compare`, os dois
  testes do oráculo (A2/CR1) falham; restaurado, passam. O teste trava a ordem, não só a afirma.
- **`AvisarSenhaAlteradaService.execute()`** embrulha tudo num `Promise.resolve().then(...)`: um
  `throw` síncrono do montador (testado com `vi.mock` do módulo) cai no `.catch` e a resposta segue
  `200` — na 0007 sem cookie, na troca com o cookie novo.
- **`senha.http.spec.ts`** ganhou um `afterEach` que espera os envios em curso zerarem (contador no
  canal fake): o aviso destacado da redefinição não vaza mais para o teste seguinte (CR5).
- **G1 do gate** virou lista fechada de quem menciona `senhaHash` em `src/` (6 arquivos, 2 trocam e
  avisam). **G3** lê a pilha real do `authRoutes` por identidade e confere a ausência do portão pelo
  nome da closure (`portaoEntitlement`/`portaoCarveOut`), já que `ensureEntitlement(key)` devolve uma
  função nova a cada chamada.
- **Painel:** o nome no cabeçalho virou o `NavLink` "Conta" (ícone `UserRound`; nome a partir de
  `sm`, truncado em 12rem). Sem teste de componente no painel (P11): a decisão de qual campo recebe o
  erro saiu para `lib/trocaSenha.ts`, testada.
- **Não verificado por mim:** o fluxo no navegador (trocar em `/conta`, outro navegador caindo,
  recebimento dos dois avisos) — fica com o Augusto, como combinado.
