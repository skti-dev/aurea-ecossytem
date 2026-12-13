# Plano — [0007] Recuperação de senha

> Base: `staging` (`9c18130`). Baseline a preservar: **api 326 · contracts 134 · ui 30**
> testes verdes, typecheck/lint/build limpos nos três apps.

## Design técnico

O fluxo tem três atos, e cada um mora num lugar diferente de propósito.

```
[1] POST /auth/senha/esquecida   → e-mail → link (1h, uso único)   ANÔNIMA, 202 sempre
[2] POST /auth/senha/redefinir   → troca a senha, SEM sessão        ANÔNIMA, 200 {}
[3] POST /auth/login             → o caminho de entrada, intocado   já existe (0001)
```

O ato [3] não é uma etapa que estamos construindo: é a constatação de que **não construímos
uma segunda**. O `AutenticarAssinanteService` continua sendo o único lugar do sistema que emite
sessão a partir de credencial, e o `authRateLimiter` continua sendo o único lugar que limita
tentativa de entrada.

### 1. O token — promoção, não reimplementação

`gerarToken`/`hashToken` já existem e já estão certos em
`core/onboarding/services/tokenConfirmacao.ts`: 32 bytes de `randomBytes` em `base64url`,
SHA-256 sem sal em repouso, busca por igualdade do hash inteiro (sem oráculo de prefixo).

Fazer `core/auth` importar de `core/onboarding` seria um domínio dependendo de um irmão para
pegar infraestrutura — exatamente o formato que a 0006 corrigiu promovendo o quarteto de e-mail
para `shared/infra/email/`. Então: **`shared/infra/tokens/tokenOpaco.ts`**, com
`core/onboarding` passando a importar de lá.

⚠️ O docstring atual do arquivo fala de "confirmação de cadastro". Na promoção ele passa a
descrever a propriedade (**token opaco portador**) e cita os dois usos, senão o próximo leitor
acha que está usando o token errado.

**Isto é `passo 0`** — commit isolado, antes de qualquer mudança de contrato, com os 326 testes
verdes antes e depois. É a lição do achado **C2** da 0006: o critério "suíte verde antes e
depois" só é verificável enquanto a referência ainda existe.

### 2. Modelo — uma linha viva por conta

```prisma
model TokenRedefinicaoSenha {
  id        String   @id @default(uuid())
  /// INVARIANTE 1: preenchido a partir de `user.tenantId`. Diferente do CadastroPendente
  /// (0006), aqui o tenant EXISTE, então não há exceção a declarar.
  tenantId  String
  /// @unique: uma linha viva por conta. Pedir de novo SOBRESCREVE e mata o link anterior —
  /// dois links válidos ao mesmo tempo seriam duas credenciais para a mesma conta, sem ganho.
  userId    String   @unique
  tokenHash String   @unique
  expiraEm  DateTime
  /// Contador do teto por conta. `increment`, NUNCA linha recriada — foi exatamente aí que o
  /// teto da 0006 virava decorativo (achado A1). Aqui a linha nem é recriável: o `userId` é
  /// único e o usuário sempre existe.
  envios        Int      @default(1)
  ultimoEnvioEm DateTime @default(now())
  criadoEm      DateTime @default(now())

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([expiraEm])
  @@map("tokens_redefinicao_senha")
}
```

E em `User`:

```prisma
  /// Momento da última troca de senha. Comparado com o `iat` do JWT no `ensureAuthenticated`:
  /// token emitido ANTES da troca deixa de valer. Sem isto, redefinir a senha não expulsa
  /// ninguém — nem quem roubou a conta, que é o caso em que a pessoa está redefinindo.
  senhaAlteradaEm DateTime @default(now())
```

**Não-nula, com backfill `= createdAt`.** As três alternativas e por que esta:

| Opção | Efeito no deploy |
|---|---|
| Nulável, `null` = sem checagem | Funciona, mas deixa um caminho permanente em que a revogação simplesmente não roda, e ninguém lembra de removê-lo |
| Não-nula, backfill `now()` | **Desloga todo mundo** no deploy — todo `iat` existente é anterior. Viola "ninguém é trancado para fora por um deploy" |
| **Não-nula, backfill `createdAt`** | ✅ Semanticamente verdadeiro (a senha foi definida no cadastro) e nenhum `iat` vivo é anterior a ele. Checagem incondicional, sem ramo especial |

### 3. A comparação `iat` × `senhaAlteradaEm` — e a armadilha do segundo

`jwt.sign` grava `iat` em **segundos inteiros** (truncado). Comparar ingenuamente
`payload.iat * 1000 < senhaAlteradaEm.getTime()` cria um bug real e reproduzível:

> Senha trocada às `10:00:00.700`. A pessoa faz login às `10:00:00.900` — `iat` = `10:00:00`
> (truncado) → `10:00:00.000 < 10:00:00.700` → **verdadeiro** → a sessão que acabou de nascer é
> recusada. A pessoa fica em loop de login logo depois de redefinir a senha.

Mas truncar os dois lados **não basta**, porque os dois lados não vêm da mesma máquina — é o
achado **C1** do `critique.md`:

- **`iat`** é gravado por `jwt.sign` (`emitirTokenSessao.ts:22-28`) — relógio do **Node**;
- **`senhaAlteradaEm`**, se vier de `@default(now())`, é gravado pelo Postgres. `@default(now())`
  do Prisma vira `DEFAULT CURRENT_TIMESTAMP` no SQL — verificado na migration da 0006
  (`20260818185714_.../migration.sql:15-16`) — logo, relógio do **banco**.

O que quebra é o **cadastro novo**, e ele não é exótico. `ConfirmarCadastroService` cria o
`User` (Postgres carimba `10:00:01.100`) e em seguida chama `emitirTokenSessao`
(`ConfirmarCadastroService.ts:118`, Node carimba `iat = 10:00:00`). Na primeira requisição
privada: `10:00:01 > 10:00:00` ⇒ **401**. A pessoa confirma o e-mail, lê "Bem-vindo(a) ao
painel" e é expulsa em seguida — **sem ter trocado senha nenhuma**.

⚠️ E basta muito pouca diferença: o truncamento ao segundo faz com que qualquer atraso que
atravesse uma fronteira de segundo já inverta a comparação. `.900` no Node e `200ms` de
transação depois no banco já caem em segundos distintos.

**A correção tem duas metades, e uma sozinha não fecha:**

**(i) Um relógio só.** `senhaAlteradaEm` é escrito **explicitamente pela aplicação**, com o mesmo
`new Date()` do serviço, em **todos** os escritores: `RedefinirSenhaService` (já faz, via
`agora`) e `ConfirmarCadastroService` no `user.create`. O `@default(now())` fica no schema apenas
como rede para escrita fora dos serviços — e o `///` precisa dizer que **não é** o caminho
normal, senão a rede vira o caminho.

**(ii) Tolerância nomeada.** Absorve a skew residual entre processos:

```ts
/**
 * Folga entre o relógio que emite o `iat` (Node) e o que grava `senhaAlteradaEm`.
 * Com os dois carimbos vindo da aplicação (i), a skew é pequena — mas o truncamento ao
 * segundo transforma qualquer atraso que cruze a fronteira do segundo em uma inversão.
 * Custo no modelo de ameaça: nenhum. A sessão que se quer derrubar foi emitida horas ou
 * dias antes, não 2 segundos antes.
 */
const TOLERANCIA_REVOGACAO_S = 2;

const alteradaEmS = Math.floor(user.senhaAlteradaEm.getTime() / 1000);
if (payload.iat === undefined || alteradaEmS > payload.iat + TOLERANCIA_REVOGACAO_S) {
  throw new AppError("Sessão encerrada. Entre novamente.", 401, "SESSAO_REVOGADA");
}
```

⚠️ A constante precisa do nome e do comentário. Um `+ 2` solto é apagado na primeira limpeza, e
o bug volta sem ninguém entender por quê.

⚠️ `payload.iat === undefined` fecha *fail-closed*: um token sem `iat` não tem como provar que
é posterior à troca, então não vale.

### 4. `ensureAuthenticated` fica assíncrono

```
antes:  jwt.verify → req.user (tenantId vindo do PAYLOAD) → next()      (zero DB)
depois: jwt.verify → findUnique(id, select senhaAlteradaEm + tenantId + role)
        → usuário sumiu? 401 · iat anterior? 401 · tenantId diverge? 401
        → req.user (tenantId vindo do BANCO) → next()
```

### 4b. O `tenantId` passa a vir do banco (ajuste **A1** do `invariantes-guard`)

Hoje o middleware monta `req.user.tenantId` a partir do **payload do JWT**
(`ensureAuthenticated.ts:41-45`). A invariante 1 manda a rota privada resolver o tenant do
"usuário autenticado, nunca de header/param" — e um payload de token portador é mais perto de
"param" do que de "usuário". Nada no sistema confere se aquele `tenantId` bate com o do usuário
no banco, e o `withTenant` (e a API inteira depois dele) herda a premissa.

Isso **nunca foi explorável** — forjar o payload exige o `JWT_SECRET`, e quem o tem forja
qualquer coisa. O que muda agora é o **preço da correção**: a consulta ao banco vai acontecer de
qualquer jeito por causa do `senhaAlteradaEm`. Ler mais duas colunas da mesma linha custa zero.

Então: `select: { senhaAlteradaEm: true, tenantId: true, role: true }`, `req.user` montado a
partir da linha, e **divergência entre payload e banco ⇒ 401** (*fail-closed* — significa token
forjado ou estado inconsistente, e nenhum dos dois deve seguir).

Com isso a invariante 1 passa a valer **por construção** na superfície privada inteira, e não
por confiança no segredo do JWT.

Dois pontos de implementação:

- **`express-async-errors` já está no bootstrap** (`app.ts:2`), então um `throw` dentro de
  middleware assíncrono cai no `errorHandler` normalmente. Não é preciso `try/catch` novo nem
  mudar a assinatura para `(req,res,next)` com `next(e)`.
- **`ensureAuthenticated.spec.ts` passa a precisar de `await`** nos três casos. É mudança de
  teste existente, não regressão.

O código de erro é **`SESSAO_REVOGADA`**, distinto de `UNAUTHENTICATED`, para o painel poder
dizer "sua senha foi alterada, entre de novo" em vez de um 401 mudo.

### 5. `SolicitarRedefinicaoSenhaService` — a rota que nunca conta nada

`Promise<void>`, nenhum `AppError`, todos os desvios saem em silêncio pelo mesmo `return`.
Assinatura de retorno `void` de propósito, no mesmo espírito do `ReenviarConfirmacaoService`:
não existe resultado que alguém possa vazar na resposta por descuido.

Ordem, e ela importa — **esta é a ordem já corrigida pelo ajuste A3** do
`invariantes-guard.md`:

1. normaliza o e-mail (`trim().toLowerCase()`);
2. **limpeza oportunista dos tokens vencidos** (`deleteMany({ expiraEm: { lt: agora } })`);
3. `user.findUnique({ email })` → **sem conta ⇒ `return`** (nada gravado, nada enviado);
4. teto por conta: `envios >= MAX_ENVIOS_REDEFINICAO` ou `ultimoEnvioEm` recente ⇒ `return`;
5. `upsert` por `userId` — token novo, `expiraEm = agora + 1h`, `envios: { increment: 1 }`;
6. **dispara** `EnviarEmailService.execute(...)` — teto por destino e envio — **sem esperar**.

⚠️ **A limpeza é o passo 2, antes do desvio, e não depois.** Ela precisa rodar de qualquer
forma; rodando antes ela deixa de ser trabalho que só acontece para quem tem conta. Este é
literalmente o ajuste **A5** da 0006 — que lá perdeu o objeto quando o `409` foi mantido, e
aqui volta a ter objeto porque a decisão sobre enumeração foi a **oposta**.

⚠️ **O envio não é aguardado, e isso é a defesa, não uma otimização.** Esperar o SMTP faria o
caminho "tem conta" demorar centenas de milissegundos contra ~1ms do caminho "não tem conta" —
duas a três ordens de grandeza, mensuráveis sem estatística nenhuma. A resposta `202` idêntica
não esconderia nada: **o relógio contaria tudo**. Cenário construído no ataque (a) do
`invariantes-guard.md`.

Forma obrigatória do disparo — promessa solta que rejeita **derruba o processo** no Node:

```ts
void this.email
  .execute(email, montarEmailRedefinicaoSenha({ nome: user.nome, link }))
  // Sem o destino no log: é dado pessoal, e a falha já diz o que precisamos saber.
  .catch((e) => console.warn("[senha:reset] falha no envio", e));
```

⚠️ O passo 6 é o **único** caminho de envio. Chamar `CanalNotificacao.enviar` direto contorna o
teto por destino e reabre o cenário do A1 da 0006 pela porta nova.

⚠️ **Falha de envio não propaga** — o `.catch` acima é o desfecho. Diferente do cadastro, onde
a pessoa precisa saber que o e-mail não saiu porque é o único passo do fluxo, aqui propagar
seria a mesma enumeração por outra porta: um 500 só aconteceria para endereços **com** conta.

**Resíduo de tempo que sobra, e é o que a spec pode afirmar:** depois de (2) e (6), o caminho
positivo faz um `upsert` a mais que o negativo. Trabalho de banco na casa do milissegundo,
contra um caminho negativo que já faz duas operações. O delta dominante está fechado; o resíduo
é pequeno e local — e é isso que deve estar escrito, não "o tempo não denuncia".

⚠️ **Consequência de teste, decidida aqui e não na implementação** (ajuste A3-iv). Com o envio
destacado, o canal fake pode ainda não ter registrado a mensagem quando a resposta HTTP chega —
`senha.http.spec.ts` ficaria instável. A saída é **do lado do teste**: `await vi.waitFor(() =>
expect(enviados).toHaveLength(1))`. A assinatura de produção continua `Promise<void>`,
justamente para não existir resultado que alguém possa vazar na resposta por descuido.

O que **não** pode acontecer, e por isso está escrito aqui: alguém "estabilizar" o teste pondo
`await` de volta no caminho da requisição. Isso reabre o oráculo inteiro, e o teste continuaria
verde — é o formato de erro mais perigoso desta spec, porque a suíte não o pega.

### 6. `RedefinirSenhaService` — token e senha na mesma transação

1. `hashToken(tokenEmClaro)` → `findUnique({ tokenHash })`, incluindo `user` e `user.tenant`;
2. linha ausente **ou** `expiraEm` vencido ⇒ **a mesma** `AppError` de token inválido;
3. **regra de contexto da senha** — `problemasDaSenha(senha, [user.email, user.nome,
   tenant.nome])`. É aqui, e não no schema, porque a requisição anônima não carrega esses
   campos. Sem este passo, `barbeariadoze1` é recusada no cadastro e aceita no reset;
4. `bcrypt.hash(senha, 10)` — mesmo custo do login/seed;
5. **uma transação**:
   - `deleteMany({ id, tokenHash })` **primeiro**; `count === 0` ⇒ token inválido. É o que
     torna o uso único à prova de corrida — quem apagar a linha vence;
   - `user.update({ senhaHash, senhaAlteradaEm: agora })`.
6. retorna `void`. A rota responde `200 {}` **sem** `setSessionCookie`.

O par deleção-condicional + escrita na mesma transação é recortado do
`ConfirmarCadastroService.ts:74-86`, e pelo mesmo motivo: não pode existir desfecho em que o
token foi gasto e a senha não mudou (nem o contrário).

### 7. O link

`${env.APP_PAINEL_URL}/redefinir-senha?token=${encodeURIComponent(token)}`

`env.APP_PAINEL_URL` (`apps/api/src/env.ts:78`) — a **mesma** env que a 0005 criou para o
retorno do checkout e que a 0006 usa no link de confirmação. Não criar env nova (ajuste **C3**
da 0006).

⚠️ **No dev ela aponta para o túnel** (`https://seabratech-painel.exemplo.dev`), não para
localhost — um link com `localhost` dentro chega no e-mail e não abre em lugar nenhum.

### 8. Painel

- **`LoginPage`** — link "Esqueci minha senha" abaixo do campo de senha, visível sem precisar
  errar antes.
- **`EsqueciSenhaPage`** (`/esqueci-senha`) — uma página com **dois estados** internos
  (formulário → "olhe sua caixa"), não duas rotas. A 0006 usou rota separada + `location.state`
  porque o e-mail vinha de outra tela; aqui ele é digitado na própria página, então o state
  externo seria cerimônia. Reenvio com trava local de `SEGUNDOS_ENTRE_ENVIOS`, copiada da
  `VerifiqueEmailPage`.
- **`RedefinirSenhaPage`** (`/redefinir-senha`) — lê o token, aplica o **A3 da 0006**
  (`replaceState` imediato, `<meta name="referrer" content="no-referrer">`, nenhum recurso de
  terceiro), mostra senha + confirmação + indicador de força, e no sucesso manda para `/login`
  com toast. **Nada de `estabelecerSessao`** — é a diferença central em relação à
  `ConfirmarCadastroPage`, e o comentário do arquivo precisa dizer isso, senão alguém "completa"
  o fluxo copiando a outra tela.

  ⚠️ **Dois estados de falha distintos, não um** (ajuste **A2** deste guard). O transplante do
  A3 traz uma diferença que a `ConfirmarCadastroPage` não tem: lá o token é **consumido na
  montagem** (janela de milissegundos); aqui ele fica em memória **enquanto a pessoa digita a
  senha**, por segundos ou minutos. Nesse intervalo cabe um F5 — e depois do `replaceState` a
  URL está limpa, então nem o reload nem o botão "voltar" trazem o token de volta.

  O link do e-mail **continua válido** (não foi consumido), então o caminho certo é reabrir o
  e-mail. Oferecer "pedir outro link" aqui daria o conselho errado e faria a pessoa **queimar
  um dos 3 envios** do teto por conta — o mesmo teto que a spec dimensionou para sobrar folga à
  vítima. Portanto:

  | Estado | Copy | Ação principal |
  |---|---|---|
  | **token ausente na URL** (reload, acesso direto) | "Abra novamente o link do e-mail." | voltar ao e-mail · pedir outro link é secundário |
  | **token recusado pelo servidor** (inválido/expirado/já usado) | a mensagem da API | pedir outro link |
- As três entram como `SomenteDeslogado` no `routes.tsx`.

O indicador de força **já está extraído** (`components/MedidorSenha.tsx`, criado pela 0006) e
chama `avaliarForcaSenha` de `@aurea/contracts`. Nada a extrair: importar e usar.

⚠️ **Assimetria conhecida, e ela é do desenho, não um bug a "consertar".** O `MedidorSenha`
recebe `contexto: string[]` — no cadastro são nome, e-mail e estabelecimento, digitados na
mesma tela. **No reset a tela não tem nada disso**: a pessoa chega por link, possivelmente de
outro aparelho, e a requisição é anônima. Então o componente vai com `contexto={[]}` e pode
mostrar "Forte" para uma senha que o servidor recusa pela regra de contexto (§6, passo 3).

Consequência aceita: nesse caso raro a pessoa recebe o erro do servidor, que **diz exatamente
o motivo** ("Não use seu nome, seu e-mail ou o nome do estabelecimento na senha"). A
alternativa — mandar o contexto para a tela — exigiria uma rota que devolve nome e e-mail da
conta a quem apresenta o token, ou seja, transformar o token num leitor de dados da conta antes
de a senha ser trocada. Não vale o preço. **O que não se pode fazer é o inverso**: afrouxar a
regra no servidor para casar com o medidor.

## Mudanças no contrato (@aurea/contracts)

Arquivo novo `packages/contracts/src/core/redefinicaoSenha.ts`, reexportado no `core/index.ts`.
**Nenhum contrato existente muda.**

```ts
/** Validade do link. 1h, não 24h como a confirmação: este token abre conta EXISTENTE. */
export const HORAS_VALIDADE_REDEFINICAO = 1;

/**
 * Teto de envios do mesmo pedido de reset. Estritamente MENOR que NOTIF_DESTINO_LIMITE (5)
 * de propósito: quem martela o reset de uma vítima conhecida queima no máximo 3 dos 5 envios
 * dela na janela, deixando 2 para o que ela realmente precise receber.
 */
export const MAX_ENVIOS_REDEFINICAO = 3;

/** Pedido do link. Honeypot `website` — rota anônima que dispara e-mail é alvo de bot. */
export const EsqueciSenhaInput = z.object({
  email: z.string().email().max(160),
  website: z.string().max(0).optional()
});

/**
 * Campos do FORMULÁRIO. `senha` usa a MESMA SenhaForte do cadastro (0006) — piso 10, teto
 * 72, lista de bloqueio. ⚠️ A regra de CONTEXTO (nome/e-mail/estabelecimento) NÃO cabe aqui:
 * a requisição é anônima e não carrega esses campos. Ela roda no servidor, em
 * RedefinirSenhaService. Confiar só neste schema rebaixaria a política no reset.
 */
export const RedefinirSenhaCampos = z
  .object({ senha: SenhaForte, confirmacaoSenha: z.string() })
  .superRefine(/* senha !== confirmacaoSenha → "As senhas não conferem." */);

/** Entrada da ROTA: os campos + o token, que vem da URL e não do formulário. */
export const RedefinirSenhaInput = z
  .object({
    token: z.string().min(20).max(200),
    senha: SenhaForte,
    confirmacaoSenha: z.string()
  })
  .superRefine(/* idem */);
```

⚠️ **São dois schemas de propósito** (achado **C4** do `critique.md`), e não é asseio: `token`
vem da query string, então `zodResolver(RedefinirSenhaInput)` reprovaria **todo** submit do
formulário por falta de um campo que nunca vai estar lá. O desfecho provável na hora do aperto
seria afrouxar o `token` para `optional()` — no **contrato da API**, fazendo a rota passar a
aceitar requisição sem token.

E `.omit({ token: true })` não é saída: o `superRefine` faz de `RedefinirSenhaInput` um
`ZodEffects`, que não aceita `.omit()`/`.pick()`/`.extend()`. É exatamente a armadilha que
`OnboardingInput` já documenta (`packages/contracts/src/core/index.ts:200-204`: *"Quem for
estender: exporte o objeto base separado e refine de novo"*) — seguindo o conselho em vez de
recriar a situação.

`SEGUNDOS_ENTRE_ENVIOS` é **reusada** de `cadastro.ts` (o número responde à mesma pergunta:
intervalo mínimo entre dois e-mails para a mesma pessoa). Seu docstring passa a dizer que vale
para os dois fluxos.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| **Isolamento por tenant** | `TokenRedefinicaoSenha` carrega `tenantId` com índice — **sem exceção declarada**, ao contrário de `CadastroPendente` (0006) e `StripeWebhookEvent` (0005). O tenant vem de `user.tenantId` no servidor, nunca do corpo | §2 deste plano · contraste com `schema.prisma:420-444` |
| **Isolamento por tenant** | Nenhuma das rotas aceita tenant/usuário como entrada. Os caminhos são `email → User` e `tokenHash → linha → userId`; a única escrita é no usuário dono do token | §5 e §6 deste plano · critério **A/B** da spec |
| **Isolamento por tenant** | A revogação é por usuário e lida do banco pelo `id` do próprio token da sessão — não há parâmetro por onde outro usuário entraria | §4 deste plano |
| **Isolamento por tenant** | ⬆️ **Reforçada**: `req.user.tenantId` passa a vir da **linha do banco**, não do payload do JWT; divergência ⇒ 401. A invariante deixa de depender do segredo do JWT na superfície privada inteira | §4b · ajuste **A1** do `invariantes-guard.md` |
| **Entitlement** | **Nenhuma exceção nova e nenhuma usada.** As rotas não tocam `Subscription`, não servem recurso de módulo e não vivem sob `/modules/*` — mesma natureza do `POST /auth/login` (0001) | `shared/http/routes.ts:15` · spec §Invariantes 2 |
| **Entitlement** | Redefinir senha não concede acesso: `derivarEstadoAssinatura` segue sendo a única fonte de `liberado`, e nenhum campo de plano é escrito | spec §Invariantes 2 |
| **Superfície pública endurecida** | Rate-limit por IP nas duas rotas, modelado no existente | `core/onboarding/http/onboardingRateLimiter.ts` |
| **Superfície pública endurecida** | Teto por **destino** não-recriável (Redis INCR+TTL) — o e-mail sai só pelo ponto único de envio do core | `shared/infra/email/EnviarEmailService.ts:47-56` |
| **Superfície pública endurecida** | Teto por **conta** (3) **abaixo** do teto por destino (5), em linha que quem ataca não recria (`userId @unique` + `increment`) | §2 deste plano · resposta direta ao achado **A1** da 0006 |
| **Superfície pública endurecida** | `202` idêntico em todo desfecho no pedido — inclusive envio recusado pelo teto, porque o teto pode ter sido gasto por um terceiro | §5 · molde em `IniciarCadastroService.ts:112-115` |
| **Superfície pública endurecida** | O `202` idêntico **não é desfeito pelo relógio**: o envio sai do caminho da resposta e a limpeza roda antes do desvio, fechando o delta dominante (SMTP, centenas de ms) | §5 · ajuste **A3** do `invariantes-guard.md` |
| **Superfície pública endurecida** | Token: 256 bits, SHA-256 em repouso, uso único por deleção condicional **dentro** da transação, 1h | §1, §6 · `tokenConfirmacao.ts` |
| **Superfície pública endurecida** | Token fora de log/erro/resposta **e fora da URL** após leitura (`replaceState` + `Referrer-Policy: no-referrer` + sem recurso de terceiro) | §8 · ajuste **A3** da 0006, `ConfirmarCadastroPage.tsx:38-45` |
| **Superfície pública endurecida** | Zod forte nas duas entradas + honeypot `website` no pedido | §Mudanças no contrato |
| **Superfície pública endurecida** | `POST /auth/senha/redefinir` **não emite sessão** — o `AutenticarAssinanteService` segue sendo o único emissor | §6 · precedente **A2** da 0006, `ConfirmarCadastroService.ts:154-166` |

## Verificação de premissas

| # | Premissa | Prova | ✅/❌ |
|---|----------|-------|------|
| P1 | `gerarToken`/`hashToken` existem, são puras e não têm teste próprio a mover | `core/onboarding/services/tokenConfirmacao.ts` — sem `.spec.ts` irmão; exercidas via `onboarding.http.spec.ts` | ✅ |
| P2 | `EnviarEmailService` já aplica teto por destino chaveado pelo endereço normalizado, e serve a qualquer chamador do core | `EnviarEmailService.ts:47-56` (`email:core:destino:${destino.trim().toLowerCase()}`) | ✅ |
| P3 | O teto por destino é **compartilhado** com o e-mail de confirmação | mesma chave, mesmo prefixo — nenhuma distinção por origem em `EnviarEmailService` | ✅ (e é o desejado — ver spec §Invariantes 3) |
| P4 | `NOTIF_DESTINO_LIMITE` = 5 e a janela = 1h, então `MAX_ENVIOS_REDEFINICAO = 3` é de fato menor | `env.ts:59-61` (`default(5)`, `default(3600000)`) | ✅ |
| P5 | `express-async-errors` está no bootstrap, então middleware assíncrono pode lançar | `app.ts:2` | ✅ |
| P6 | `jwt.sign` emite `iat` (o payload não o desliga) | `emitirTokenSessao.ts:20-28` — sem `noTimestamp` | ✅ |
| P7 | `env.APP_PAINEL_URL` existe e é a origem correta do link | `env.ts:78` | ✅ |
| P8 | `SenhaForte`, `problemasDaSenha` e `avaliarForcaSenha` são exportadas de `@aurea/contracts` | `packages/contracts/src/core/index.ts:18` (`export * from "./senha.js"`) | ✅ |
| P9 | `HoldStore` está registrado no container e há fake em memória para teste | `container.ts:31` · `shared/infra/contadores/HoldStoreMemoria.ts` | ✅ |
| P10 | `User.email` é `@unique` global, então e-mail resolve conta sem ambiguidade | `schema.prisma:61` | ✅ |
| P11 | Existe padrão de teste HTTP de rota anônima com prisma mockado e canal fake para copiar | `core/onboarding/onboarding.http.spec.ts:17-57` | ✅ |
| P12b | O indicador de força já é componente reusável, não código inline a extrair | `apps/painel/src/components/MedidorSenha.tsx` | ✅ |
| P13 | O medidor consegue avaliar a regra de **contexto** na tela de reset | ❌ — ele exige `contexto: string[]`, e a tela de reset não tem nome/e-mail/estabelecimento (requisição anônima, possivelmente outro aparelho) | ❌ |
| P12 | Toda conta tem e-mail **provado** | **3 de 4 contas no dev antecedem a migration da 0006** — para elas o e-mail nunca foi verificado, e não há coluna que as distinga | ❌ |

**P13 não bloqueia** e está tratada em §8: o servidor continua aplicando a regra inteira; o que
falta é só o aviso adiantado na tela. A saída de "consertar" seria devolver dados da conta a
quem apresenta o token — pior do que o problema.

**P12 é a ❌ que importa, e ela não bloqueia** — mas exige que a decisão fique escrita em vez de
assumida. Não há como gatear o reset em "e-mail confirmado": a 0006 prova a posse **por
construção** (o tenant só nasce depois da confirmação) e não gravou nenhum
`emailConfirmadoEm`. Criar a coluna agora exigiria decidir o que fazer com as contas legadas —
e a única resposta que as protegeria é trancá-las para fora, que é exatamente o que a 0006 se
recusou a fazer com `LoginInput.senha`. Registrado como risco 2 da spec e item de roadmap.

## Arquivos por app (criar/alterar)

### contracts
- **criar** `src/core/redefinicaoSenha.ts` — constantes + `EsqueciSenhaInput` + `RedefinirSenhaInput`
- **criar** `src/core/redefinicaoSenha.spec.ts`
- **alterar** `src/core/index.ts` — `export * from "./redefinicaoSenha.js"`
- **alterar** `src/core/cadastro.ts` — docstring de `SEGUNDOS_ENTRE_ENVIOS` (vale para os dois fluxos)

### api
- **criar** `src/shared/infra/tokens/tokenOpaco.ts` — **movido** de `core/onboarding/services/tokenConfirmacao.ts` (passo 0)
- **remover** `src/core/onboarding/services/tokenConfirmacao.ts`
- **alterar** `IniciarCadastroService.ts`, `ReenviarConfirmacaoService.ts`, `ConfirmarCadastroService.ts` — só o caminho do import (passo 0)
- **alterar** `prisma/schema.prisma` — `TokenRedefinicaoSenha` + `User.senhaAlteradaEm` + relação
- **criar** `prisma/migrations/<ts>_0007_recuperacao_senha/migration.sql` — tabela + coluna com backfill `= createdAt`
- **criar** `src/core/auth/emails/montarEmailRedefinicaoSenha.ts`
- **criar** `src/core/auth/emails/montarEmailRedefinicaoSenha.spec.ts`
- **criar** `src/core/auth/services/SolicitarRedefinicaoSenhaService.ts`
- **criar** `src/core/auth/services/RedefinirSenhaService.ts`
- **alterar** `src/core/auth/http/authRateLimiter.ts` — `esqueciSenhaRateLimiter` (5/h) e `redefinirSenhaRateLimiter` (10/h)
- **alterar** `src/core/auth/routes.ts` — as duas rotas, com o comentário de invariantes no topo
- **alterar** `src/shared/http/middlewares/ensureAuthenticated.ts` — assíncrono + `senhaAlteradaEm`
- **alterar** `src/shared/http/middlewares/ensureAuthenticated.spec.ts` — `await` + casos de revogação e usuário apagado
- **alterar** `src/core/onboarding/services/ConfirmarCadastroService.ts` — grava `senhaAlteradaEm` no `user.create`
- **criar** `src/core/auth/senha.http.spec.ts` — teste HTTP das duas rotas (cadeia real rate-limit → zod → serviço)

### painel
- **criar** `src/lib/api/senha.ts`
- **criar** `src/pages/EsqueciSenhaPage.tsx`
- **criar** `src/pages/RedefinirSenhaPage.tsx`
- **alterar** `src/pages/LoginPage.tsx` — link "Esqueci minha senha"
- **alterar** `src/routes.tsx` — duas rotas `SomenteDeslogado`

### agendar
- Nenhuma mudança.

## Ordem de execução

**Passo 0 — movimentação pura** (antes de contracts, lição do achado **C2** da 0006).
`tokenConfirmacao.ts` → `shared/infra/tokens/tokenOpaco.ts`, só caminhos de import mudam.
Critério: **326 testes verdes antes e depois**, e o diff do commit não contém edição de corpo
de função.

**1. contracts** — arquivo novo + reexport + testes. `pnpm build` do pacote antes da api.

**2. api** — schema/migration → serviços → rotas + rate-limiters → `ensureAuthenticated` →
testes. A migration exige derrubar o dev server (Windows trava a engine do Prisma);
ele **já está parado**.

**3. painel** — `lib/api/senha.ts` → telas (reusando `MedidorSenha`) → rotas → link no login.

**4. Roadmap** — marcar **#37** e abrir os itens que esta spec declara fora de escopo (trocar
senha logado · e-mail de "sua senha foi alterada" · contas pré-0006 com e-mail não verificado).

## Riscos / rollback

| Risco | Mitigação |
|---|---|
| **A movimentação do passo 0 quebra o cadastro em silêncio** | Duas funções puras, sem estado nem I/O; commit isolado com a suíte verde como referência antes e depois |
| **`ensureAuthenticated` assíncrono quebra rota que dependia da execução síncrona** | `express-async-errors` já no bootstrap (P5). Em **produção** a mudança é num arquivo só — o middleware é um |
| **⚠️ Mas em TESTE o raio é grande** (achado **C2** do `critique.md`) | O middleware passa a chamar `prisma.user.findUnique`, e os `.http.spec.ts` de rota privada mockam o Prisma inteiro **sem a chave `user`**: `cobranca` (~30 testes, só tem `user.findFirst`), `assinatura` (~9), `reservasPainel` (~8), `impacto` (~8), `personalizacao` e `slots` (parte). O erro nem é 401 legível — é `Cannot read properties of undefined` ⇒ **500 em toda rota privada testada**. É trabalho mecânico e espalhado, e está em tarefa própria (**a-29b**) com helper compartilhado para os 6 arquivos não divergirem |
| **Relógios diferentes deslogam toda conta nova** (achado **C1**) | §3, nas duas metades: carimbo pela aplicação em todos os escritores **e** `TOLERANCIA_REVOGACAO_S` nomeada. Teste do **cadastro novo** (criar conta → sessão → requisição privada passa), que é o cenário que pegaria o bug — a fronteira da troca de senha sozinha não pega |
| **Migration desloga a base inteira** | Backfill `= createdAt`, nunca `now()` — §2. Teste manual: sessão aberta antes do deploy continua valendo depois |
| **Custo do `findUnique` por requisição privada** | Aceito e escrito na spec (risco 1). É `select` de uma coluna por PK |
| **Rollback** | A migration é **aditiva** (tabela nova + coluna nova) — reverter o deploy dos dois apps não perde dado. A coluna sobra inerte; se for removida depois, `DROP COLUMN` declarado, como a 0006 fez com `planoPretendido`, em vez de deixar coluna morta |
