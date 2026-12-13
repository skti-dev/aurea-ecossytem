# Plano — [0006] Cadastro endurecido

> Base: `feat/0005-stripe-billing` (não a sprint).

> ⚠️ **Emenda de 2026-08-18 — o item 4 (escolha de plano no cadastro) saiu.** Ver "Mudança de
> escopo" na `spec.md`. Este plano foi corrigido no lugar; os trechos que descreviam o item 4
> estão marcados como **REMOVIDO** em vez de apagados, porque o `critique.md` e o
> `invariantes-guard.md` referenciam premissas e ajustes por identificador (**P4**, **A4**,
> **C1**) e um leitor que chegar por lá precisa encontrar o desfecho, não um vão.
>
> Consequência direta: o plano **deixou de consumir `PlanoKey` e `plano_catalog`** — a única
> dependência que sobra da 0005 é a base da branch.

## Design técnico

### 1. O fluxo, em três atos

```
                    POST /onboarding                POST /onboarding/confirmar
                    (anônimo, rate-limit)           (anônimo, rate-limit, token)
  formulário  ──────────────────────────►  e-mail ──────────────────────────►  painel
                    grava CadastroPendente          transação da 0002:
                    envia e-mail com token          Tenant + User + Subscription
                    202 (sempre igual)              apaga pendente, emite cookie
                                                    ↓
                                                  painel (/), sempre
```

O que **não** muda: a transação atômica, o `resolverSlugUnico` com retry, o cookie httpOnly,
o trial com prazo, o `MODULO_INICIAL = "agendamento"`. Tudo isso é recortado de
`CriarEstabelecimentoService.ts:52-104` e colado no segundo ato, sem edição de regra.

### 2. Senha: uma regra, duas leituras

Arquivo novo `packages/contracts/src/core/senha.ts`, **puro** (sem I/O, sem `Date`), no
espírito de `assinatura.ts` — regra compartilhada, nunca duplicada:

```ts
export const SENHA_MIN = 10;          // piso novo
export const SENHA_MAX = 72;          // teto do bcrypt — INALTERADO (0002)

export type NivelSenha = "muito_fraca" | "fraca" | "razoavel" | "forte";

/** Pontuação determinística 0..4 + rótulo. Premia comprimento e variedade. */
export function avaliarForcaSenha(senha: string, contexto?: string[]): {
  nivel: NivelSenha; pontos: 0|1|2|3|4; motivos: string[];
};

/** O PISO. Devolve os motivos da recusa (vazio = aceita). */
export function problemasDaSenha(senha: string, contexto?: string[]): string[];

/** Schema derivado de `problemasDaSenha` — a API valida pelo MESMO código da tela. */
export const SenhaForte = z.string().superRefine(/* usa problemasDaSenha */);
```

`contexto` recebe `[email, nome, nomeEstabelecimento]`: senha que contém (ou é contida por)
um deles é recusada. É o que impede `barbeariadoze1` de passar por senha forte só porque tem
13 caracteres.

Lista de bloqueio: constante local com as senhas mais comuns em PT-BR e EN (ordem de ~200
entradas, normalizada para minúsculas e sem acento). Não é um Have-I-Been-Pwned — é o teto
inferior barato. Fica em `senha.ts` para ser testável e não virar rede.

**Por que sem regra de composição:** NIST SP 800-63B §5.1.1.2 desaconselha composição
obrigatória desde 2017, porque ela produz `Senha@123` — 11 caracteres, quatro classes, e
está em qualquer lista de bloqueio. Comprimento + bloqueio + contexto barra mais senhas
ruins e recusa menos senhas boas. O indicador (`avaliarForcaSenha`) **premia** variedade; o
piso (`problemasDaSenha`) não a exige. A distinção entre os dois é o desenho todo.

**Compatibilidade:** `LoginInput.senha` continua `z.string().min(1)`
(`packages/contracts/src/core/index.ts:157`) — contas de 8 caracteres seguem entrando. O
piso novo só é montado em `OnboardingInput`.

### 3. `CadastroPendente` — a peça nova

```prisma
/// Cadastro aguardando confirmação de e-mail (0006). NÃO carrega `tenantId` — 2ª exceção
/// declarada do sistema (a 1ª é StripeWebhookEvent). Ele existe PORQUE o tenant ainda não
/// existe: um `tenantId` aqui seria mentira, não omissão. Nunca escopa consulta.
model CadastroPendente {
  id                  String   @id @default(uuid())
  /// Normalizado (trim + minúsculo). `@unique` = um pendente por endereço: recadastrar
  /// sobrescreve em vez de acumular, e é o que impede a tabela de virar amplificador.
  email               String   @unique
  nomeEstabelecimento String
  nome                String
  /// bcrypt, como no User. Senha em claro não existe em repouso em lugar nenhum.
  senhaHash           String
  /// SHA-256 do token. O valor em claro só existe no e-mail; um dump não confirma ninguém.
  tokenHash           String   @unique
  expiraEm            DateTime
  /// Camada (não a defesa principal): conta envios deste cadastro. NUNCA é zerado por um
  /// re-POST — `increment`, jamais `@default` numa linha recriada, senão o teto vira
  /// decorativo (ajuste A1). Quem realmente fecha e-mail-bombing é o teto POR DESTINO,
  /// em Redis, fora do alcance de quem dispara a requisição — ver §4.1.
  envios              Int      @default(1)
  ultimoEnvioEm       DateTime @default(now())
  criadoEm            DateTime @default(now())

  @@index([expiraEm])
  @@map("cadastros_pendentes")
}
```

Constantes em `senha.ts`? Não — em `contracts/src/core/cadastro.ts`, junto dos schemas do
fluxo: `HORAS_VALIDADE_CONFIRMACAO = 24`, `MAX_ENVIOS_CONFIRMACAO = 5`,
`SEGUNDOS_ENTRE_ENVIOS = 60`.

**Token:** `crypto.randomBytes(32).toString("base64url")` (256 bits). Guardado como
`sha256(token)` hex. A busca é `findUnique({ tokenHash })` — comparação de tempo constante é
desnecessária porque não há oráculo de prefixo: ou o hash inteiro casa, ou não existe linha.
O valor em claro nunca é logado, nem entra em `AppError`, nem volta em resposta.

**Uso único, à prova de corrida:** a confirmação abre a transação e a **primeira** operação é
`deleteMany({ where: { id, tokenHash } })`. Se `count === 0`, outra requisição venceu ⇒ aborta
com o erro genérico de token. Só depois vêm os três `create`. Isso torna o consumo do token e
a criação do tenant a mesma unidade atômica: não existe janela em que o token foi gasto e o
tenant não nasceu, nem o contrário.

**Limpeza:** oportunista, dentro de `IniciarCadastroService`, antes de gravar:
`deleteMany({ where: { expiraEm: { lt: agora } } })`. Roda numa rota já limitada a 5/h por IP,
é um índice-scan por `@@index([expiraEm])`, e resolve o crescimento sem job novo — mesmo
raciocínio do **#30** (a purga do ledger do Stripe). Job dedicado vira roadmap.

### 4. Motor de e-mail em `core` — a promoção

`apps/api/src/shared/infra/` já hospeda `prisma/`, `storage/` e `stripe/`. `email/` cai no
padrão existente; não é diretório inventado para esta spec.

**Movem-se, sem edição de corpo de função:**

| De | Para |
|---|---|
| `modules/agendamento/services/notificacoes/CanalNotificacao.ts` | `shared/infra/email/CanalNotificacao.ts` |
| `.../LogCanal.ts` | `shared/infra/email/LogCanal.ts` |
| `.../EmailCanal.ts` | `shared/infra/email/EmailCanal.ts` |
| `.../transporteEmail.ts` | `shared/infra/email/transporteEmail.ts` |

**Fica onde está:** `RenderizarNotificacaoService.ts` (injeta `ObterPersonalizacaoService`,
é domínio), `FilaNotificacoes`/`BullMqFilaNotificacoes`/`worker.ts`/
`ProcessarNotificacaoService.ts`/`AgendarNotificacaoService.ts`.

**Correção do escopo levantado no briefing:** a promoção é do **quarteto**, não da dupla
`transporteEmail`+`EmailCanal`. A *interface* `CanalNotificacao` (e `ConteudoNotificacao`)
mora hoje em `modules/agendamento/services/notificacoes/CanalNotificacao.ts:1-25`, e é ela
que o core precisaria importar para tipar o `@inject("CanalNotificacao")`. Deixá-la embaixo
faria a aresta proibida `core → modules` aparecer no `import type` — exatamente o que a
decisão existe para evitar. `LogCanal` sobe junto porque `container.ts:42-45` escolhe entre
os dois pela mesma env; separá-los deixaria metade da decisão em cada andar.

`container.ts` mantém o registro idêntico — só mudam os caminhos de import. Nenhum
`registerSingleton` novo: o core resolve o **mesmo** token `"CanalNotificacao"`.

**Render do core** (`core/onboarding/emails/`, funções puras, sem DI):

- `montarEmailConfirmacao({ nome, nomeEstabelecimento, link })` → `ConteudoNotificacao`

(Um só. O `montarEmailContaExistente` do desenho anterior saiu junto com a proposta de
resposta não-enumerante — ver critério E27 da spec.)

**Origem das URLs (ajuste C3):** `env.APP_PAINEL_URL` (`apps/api/src/env.ts:75`), que já
existe — a 0005 a criou para as URLs de retorno do checkout. É o mesmo app, no mesmo
ambiente; criar env nova daria duas fontes para a mesma URL. ⚠️ No dev ela aponta para o
**túnel Cloudflare** (`https://seabratech-painel.exemplo.dev`), nunca localhost: um link com
`localhost` dentro chega no e-mail e não abre em lugar nenhum.

Sem personalização por tenant — **não há tenant** no momento do envio. Isso não é limitação
acidental: é a prova de que o render é domínio e não devia subir junto.

**Aviso de boot:** em `server.ts`, se `env.NODE_ENV === "production" && env.EMAIL_TRANSPORTE
=== "log"`, `console.warn` alto. Não derruba (o fail-open é escolha), mas deixa de ser mudo.

### 4.1 Teto anti-bombing por destino (ajuste A1)

O contador que fecha e-mail-bombing **não pode** morar na linha do cadastro pendente: o
atacante a recria com um `POST /onboarding`, e no caminho de "conta já existente" ela nem
chega a existir. Ele vive em Redis, chaveado pelo **endereço de destino**.

O mecanismo já existe e foi construído para isto: `ProcessarNotificacaoService.ts:75-90` faz
`incrementarPorIp("notif:destino:${destino}", janela)` (INCR+TTL) e o docstring do serviço
diz, textualmente, que ele fecha "e-mail-bombing da mesma vítima across tenants".

**Consequência de escopo que o desenho inicial não previu:** esse contador é o `HoldStore`, e
ele mora em `modules/agendamento/services/reservas/HoldStore.ts` — **em `modules`**. Ligar o
core nele reintroduz a aresta `core → modules` que a promoção do quarteto existe para evitar,
e faria a tarefa a-2 (`grep -rn "modules/" apps/api/src/core/`) falhar. Então:

- sobe `HoldStore.ts` + `RedisHoldStore.ts` + `HoldStoreMemoria.ts` para
  `shared/infra/contadores/` (é contador genérico INCR+TTL, não tem nada de reserva — o nome
  `HoldStore` é herança do primeiro uso);
- `shared/infra/email/tetoPorDestino.ts` embrulha esse contador com a política de e-mail e é
  o **único** ponto por onde o core envia. Nenhuma chamada direta a `canal.enviar` no core.
- o módulo de agendamento continua usando o `HoldStore` como sempre, só com import novo.

Envs: reusar `NOTIF_DESTINO_JANELA_MS`/`NOTIF_DESTINO_LIMITE` (`env.ts`) — é o mesmo teto e a
mesma vítima; duas configurações para a mesma pergunta divergiriam.

### 5. Plano no cadastro — **REMOVIDO** (emenda de 2026-08-18)

Esta seção descrevia `OnboardingInput.planoKey`, a validação contra o `plano_catalog`, a coluna
`Subscription.planoPretendido` e a travessia dela por `EntitlementsService` →
`ObterAssinaturaService` → `AssinaturaPainel`. Nada disso existe: ver "Mudança de escopo" na
`spec.md`.

**O que precisa continuar valendo depois da remoção** — porque metade desta seção era
salvaguarda, e salvaguarda que some sem registro vira buraco:

- `Subscription.planoKey` nasce `PLANO_TRIAL` na transação da confirmação, e é a **única**
  coisa que a rota anônima escreve sobre plano. Continua com teste.
- Nenhum campo de plano atravessa a superfície pública. Antes isso dependia de disciplina
  (`planoPretendido` era vizinho de `planoKey`, mesmo tipo, nome parecido, e o ajuste **A4**
  existia só para essa confusão não acontecer); agora é estrutural — não há o que confundir.
- `planoAtendeMinimo` segue sem chamador. Quando as travas por plano existirem, elas vão ler
  `Subscription.planoKey`, cuja única origem de escrita fora do trial é o `price_…` do evento
  do Stripe (0005).

### 6. Rotas e endurecimento

| Rota | Limite IP | Corpo | Resposta |
|---|---|---|---|
| `POST /onboarding` | 5/h (o `onboardingRateLimiter` atual) | `OnboardingInput` + honeypot | `202 { email }` · **`409 EMAIL_IN_USE`** (mantido) |
| `POST /onboarding/confirmar` | 10/h | `{ token }` | `200` user+tenant + cookie · `400 TOKEN_INVALIDO` |
| `POST /onboarding/reenviar` | 5/h + 1/min por registro | `{ email }` | `202 {}` **sempre** |

**`409 EMAIL_IN_USE` mantido (decisão do Augusto, 2026-08-18).** O caminho da 0002 continua:
`user.findUnique({ email })` antes de qualquer coisa, e e-mail ocupado ⇒ 409 claro, sem gravar
nada e sem enviar nada (`CriarEstabelecimentoService.ts:52-61`). O critério E27 da spec
registra a troca — sigilo por clareza — e o que fica em aberto.

Isso **simplifica** o desenho em três pontos: sai o e-mail de "você já tem conta"; sai a
igualação de tempo entre caminhos (ajuste A5 perde o objeto — não há o que esconder); e some
a porta de envio sem contador que o ajuste **A1** precisava cobrir, porque agora **só existe
uma saída que envia e-mail**, e ela sempre grava cadastro pendente.

**Ordem dentro do handler** (invariante 3): rate-limit → zod (inclui honeypot) → e-mail já
cadastrado ⇒ **409 e para aqui** → limpeza de expirados → hash → **teto por destino** →
gravação → envio. A rede (envio) só é tocada no fim, depois de tudo que pode recusar de graça.
*(A validação de plano no catálogo ficava entre a limpeza e o hash; saiu com o item 4.)*

### 7. Painel

- `OnboardingPage`: + `confirmacaoSenha`, + `MedidorSenha` (novo componente local, consome
  `avaliarForcaSenha`); `onSubmit` deixa de chamar `estabelecerSessao` e navega para
  `/verifique-email`. Copy do cabeçalho (`OnboardingPage.tsx:66`) corrigida. O formulário
  volta a ter só os campos da conta — o `EscolhaPlano` saiu com o item 4.
- `VerifiqueEmailPage` (`/verifique-email`): diz para qual e-mail foi, manda olhar o spam,
  botão de reenvio com trava local de 60s.
- `ConfirmarCadastroPage` (`/confirmar-cadastro?token=`): chama a API, `estabelecerSessao` e
  navega para `/` — **sempre**, como na 0002. Estado de erro com atalho para reenviar.
  **Ajuste A3 — o token é portador e não pode ficar na URL:** lê o `?token=` uma vez,
  imediatamente chama `history.replaceState` para limpar a query, a rota declara
  `Referrer-Policy: no-referrer` e a tela não carrega recurso de terceiro. Sem isso o token
  vaza por histórico do navegador, por `Referer` e pelo log de acesso de quem serve o painel.
- As três entram em `routes.tsx` dentro de `<SomenteDeslogado>`, ao lado de `/onboarding`
  (`routes.tsx:59-68`).
- `AssinaturaPage`/`SeletorPlanos`: **sem mudança** — ficam como a 0005 os deixou. (Iam ganhar
  o destaque do `planoPretendido`; saiu com o item 4.)

⚠️ Com o item 4 fora, o painel **não consulta plano nenhum antes da sessão** e `usePlanos`
volta a ser usado só onde sempre foi, atrás de `ensureAuthenticated` — é o que dissolve a
premissa **P4** (abaixo).

## Mudanças no contrato (@aurea/contracts)

```ts
// core/senha.ts (novo)
SENHA_MIN, SENHA_MAX, NivelSenha, avaliarForcaSenha, problemasDaSenha, SenhaForte

// core/cadastro.ts (novo)
HORAS_VALIDADE_CONFIRMACAO, MAX_ENVIOS_CONFIRMACAO, SEGUNDOS_ENTRE_ENVIOS
ConfirmarCadastroInput   = z.object({ token: z.string().min(20).max(200) })
ReenviarConfirmacaoInput = z.object({ email: z.string().email().max(160),
                                      website: z.string().max(0).optional() })
CadastroPendenteResponse = z.object({ email: z.string().email() })

// core/index.ts (alterado)
OnboardingInput  → senha: SenhaForte
                 + confirmacaoSenha: z.string()
                 + .superRefine(senha === confirmacaoSenha)   ⚠️ vira ZodEffects
OnboardingResponse → INALTERADO (agora é a resposta do /confirmar)
AssinaturaPainel → INALTERADO (o `planoPretendido` saiu com o item 4)
```

⚠️ **`OnboardingInput` vira `ZodEffects`** por causa do `superRefine`. Consequência: perde
`.extend()`/`.pick()`/`.omit()`. Nenhum consumidor usa hoje (verificado: só
`OnboardingPage.tsx:37` via `zodResolver` e `routes.ts:23` via `.parse`), e `zodResolver`
aceita `ZodEffects`. Registrado para quem for estender depois — o caminho é exportar o objeto
base e o refinado.

`confirmacaoSenha` atravessa a borda **de propósito**: a validação cruzada mora no contrato,
então a API recusa o par divergente sem confiar no navegador. O segredo já está no corpo;
mandá-lo duas vezes não cria exposição nova.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| **Isolamento por tenant** | A transação atômica que cria `Tenant`+`User`+`Subscription` é preservada e só muda de rota; `tenantId` continua vindo do id recém-gerado dentro da própria transação | recortado de `CriarEstabelecimentoService.ts:66-99` para `ConfirmarCadastroService` sem edição de regra |
| | `CadastroPendente` sem `tenantId` — **exceção declarada**, no formato que a 0005 estabeleceu. Não pode carregar tenant (não existe ainda) e nunca escopa consulta: leituras são por `tokenHash` e por `email`, e a linha é destruída na confirmação | `spec.md` §Invariantes 1; precedente `StripeWebhookEvent` em `0005/spec.md` §Invariantes 1 |
| | Rota anônima que carrega identificador (o token) não aponta para tenant algum — não há caminho, nem teórico, para escrever em tenant existente por ela | `ConfirmarCadastroService` só executa `create`; nenhum `update`/`upsert` de tenant |
| | Nenhuma das três rotas lê dado de tenant existente. O único cruzamento com dado alheio é `user.findUnique({ email })`, que devolve **só a existência** — nenhum campo do usuário/tenant alheio atravessa a borda, nem no 409 | `IniciarCadastroService`, critério E27 |
| | A confirmação **nunca** emite sessão para usuário pré-existente — senão a rota anônima viraria um login sem senha que ninguém especificou, fora do `AutenticarAssinanteService` e do `authRateLimiter` | critério B14b; **ajuste A2** |
| **Entitlement** | A exceção da 0002 não se multiplica: ela **migra** de `POST /onboarding` para `POST /onboarding/confirmar`. A rota de origem passa a não criar entitlement nenhum, ficando mais longe do portão do que estava | `shared/http/routes.ts:19` (comentário atualizado); `core/subscriptions/routes.ts:17-24` lista as exceções |
| | Nenhum campo de plano vem da superfície pública. O `planoPretendido` — que era escrito por um POST anônimo, ficava vizinho de `planoKey` e por isso precisava do ajuste **A4** para não ser confundido com direito — **deixou de existir** com a emenda de 2026-08-18. A garantia passa de disciplina para estrutura | `spec.md` §Mudança de escopo; **A4 perde o objeto** |
| | O trial continua nascendo com prazo e em `PLANO_TRIAL` — a 0005 segue sendo dona do plano em vigor, derivado do `price_` do evento | `assinatura.ts:64` (`PLANO_TRIAL`); `0005/spec.md` critério 9b |
| | Validação do plano contra o **catálogo**, não só contra o enum | `plano_catalog`, mesmo padrão de `0005` critério 5b |
| **Superfície pública endurecida** | Rate-limit por IP nas três rotas; a de cadastro reusa o teto de 5/h que já existe | `core/onboarding/http/onboardingRateLimiter.ts:14-16` |
| | **Teto por DESTINO** em Redis (INCR+TTL), cobrindo todo e-mail do core. Nem o IP nem a linha do pendente servem: os dois são recriáveis por quem ataca | §4.1; mecanismo existente em `ProcessarNotificacaoService.ts:75-90`; **ajuste A1** |
| | Teto por registro (`envios`, `ultimoEnvioEm`) como camada extra, com `increment` — nunca zerado por re-POST — e intervalo mínimo valendo nas **duas** rotas | `MAX_ENVIOS_CONFIRMACAO`, `SEGUNDOS_ENTRE_ENVIOS`; **ajuste A1(iii)** |
| | Token fora da URL depois de lido (`replaceState` + `Referrer-Policy: no-referrer`, sem recurso de terceiro) — ele é portador que cria conta e emite sessão | §7; **ajuste A3** |
| | Exposição mínima: `/reenviar` responde 202 idêntico em todo desfecho; `/confirmar` responde igual para token inválido/expirado/usado. `POST /onboarding` mantém o `409` — **exceção deliberada e registrada**, não descuido | critérios E27, B10; decisão do Augusto em `spec.md` E27 |
| | *(o ajuste A5 — igualação de tempo — perdeu o objeto com a manutenção do `409`: não há caminho a esconder)* | critério E27 |
| | Segredos em repouso: senha só como hash bcrypt; token só como SHA-256; token fora de log/erro/resposta | critérios B9, B13, E29 |
| | Validação zod forte + honeypot `website` mantidos em cadastro e reenvio | `OnboardingInput` (`core/index.ts:188`) |
| | Rede (envio de e-mail) só é tocada **depois** de rate-limit, zod, catálogo e decisão | §6 "Ordem dentro do handler" |
| | Consumo de token e criação do tenant na mesma transação, com `deleteMany` condicional primeiro ⇒ uso único à prova de corrida | §3 |

## Verificação de premissas

| # | Premissa | Verificação | Situação |
|---|---|---|---|
| P1 | `PlanoKey` e `PLANO_TRIAL` existem e são importáveis de `@aurea/contracts` | `packages/contracts/src/core/assinatura.ts:58,64` | ✅ |
| P2 | `plano_catalog` existe com PK `(moduleKey, key)` e flag `ativo` | `apps/api/prisma/schema.prisma` model `PlanoCatalog`, `@@id([moduleKey, key])`, `ativo Boolean @default(true)` | ✅ |
| P3 | O checkout que o painel vai oferecer pós-confirmação já existe e funciona com acesso vencido | `core/subscriptions/routes.ts:64-88` (`POST /assinatura/checkout`, sem `ensureEntitlement`) | ✅ |
| P4 | ~~O painel consegue listar planos **antes** de haver sessão, para o seletor no cadastro~~ | ❌ **NÃO.** `GET /assinatura/planos` é `ensureAuthenticated → withTenant` (`subscriptions/routes.ts:57`). No cadastro não há sessão | **DISSOLVIDA** pela emenda de 2026-08-18 — não há mais seletor. Ver abaixo |
| P5 | `shared/infra/` é lugar consumível por `core` e por `modules` | `shared/infra/{prisma,storage,stripe}` já são consumidos pelos dois (`ProcessarEventoStripeService`, `R2StorageProvider`) | ✅ |
| P6 | O token DI `"CanalNotificacao"` é global e resolvível pelo core | `container.ts:42-45` registra no container único da API | ✅ |
| P7 | `EMAIL_TRANSPORTE`/`EMAIL_FROM` são envs globais (não por módulo) | `apps/api/src/env.ts:47-50`; confirmado pelo spike do #17 | ✅ |
| P8 | `resolverSlugUnico` aceita o `tx` da transação | `CriarEstabelecimentoService.ts:67` chama `resolverSlugUnico(tx, …)` | ✅ |
| P9 | `setSessionCookie` é reusável fora da rota atual | `core/auth/http/sessionCookie.ts`, já usado por login e onboarding | ✅ |
| P10 | `OnboardingInput` não é estendido por ninguém (pode virar `ZodEffects`) | consumidores: `OnboardingPage.tsx:37`, `onboarding/routes.ts:23`, `lib/api/onboarding.ts:1` — nenhum usa `.extend()` | ✅ |
| P11 | Existe teste HTTP do onboarding para servir de molde | `core/onboarding/onboarding.http.spec.ts` | ✅ |
| P12 | Nenhuma conta existente é trancada pelo piso novo de senha | `LoginInput.senha` é `min(1)` (`core/index.ts:157`) e não muda | ✅ |

### Decisão sobre a premissa ❌ (P4) — **DISSOLVIDA** (emenda de 2026-08-18)

A P4 era a única premissa ❌ do plano, e ela existia por um motivo só: o seletor de plano ficava
numa tela **anônima**, e a rota que lista planos com preço é privada. Com o item 4 fora, **não
há mais tela anônima que precise de planos** — a premissa não é resolvida, ela some.

Registro do que se decidiu e do que a decisão custava, porque é isto que volta à mesa se o
**#35** for retomado algum dia:

1. **Abrir `GET /assinatura/planos` para anônimo.** Recusada: transformaria uma rota privada em
   superfície pública por conveniência de tela, e ela chama o Stripe (custo por requisição
   anônima). Seria criar exatamente o tipo de porta que a invariante 3 existe para não deixar
   aparecer sem pensar.
2. **Rota pública nova `GET /onboarding/planos`** com rate-limit próprio. **Foi a escolhida** e
   chegou a ser implementada, servindo `PlanosService.paraCadastro` (ajuste **C1**) em vez de
   `disponiveis` — porque `disponiveis` esconde o plano que não consegue cobrar, e com a
   escolha obrigatória (C16) um ambiente sem `price_` cadastrado deixaria o formulário
   **insubmissível**. Note o tamanho do que foi preciso para sustentar o item: uma superfície
   pública nova, um rate-limiter próprio e uma segunda projeção do catálogo, existindo só para
   não deixar a configuração do dashboard trancar a porta de entrada do produto.
3. **Cadastro sem preço** — três cartões sem valor, zero superfície nova. Recusada porque pedir
   decisão de plano sem mostrar preço é pedir decisão no escuro.

**Desfecho:** a rota nunca chega a existir em `main`. Saem com ela o `planosPublicosRateLimiter`
e o `PlanosService.paraCadastro`, e o `PlanosService` volta a ter **uma** projeção
(`disponiveis`, do paywall) — que era o desenho antes de o item 4 aparecer, e é o desenho em
que a duplicação não precisa ser defendida por comentário.

⚠️ Consequência que vale escrever: com a rota fora, a 0006 **não acrescenta nenhuma superfície
pública de leitura**. As três rotas que ela adiciona são de escrita, todas atrás de rate-limit,
e nenhuma delas serve dado de catálogo.

## Arquivos por app (criar/alterar)

### contracts
- **criar** `src/core/senha.ts` + `senha.spec.ts`
- **criar** `src/core/cadastro.ts` + `cadastro.spec.ts`
- **alterar** `src/core/index.ts` — reexportar os dois; `OnboardingInput`

### api
- **criar** `prisma/migrations/…` — `cadastros_pendentes` (+ a migration de reversão que
  derruba as colunas `planoPretendido` criadas na primeira volta; ver §Riscos/rollback)
- **alterar** `prisma/schema.prisma`
- **mover** `modules/agendamento/services/notificacoes/{CanalNotificacao,LogCanal,EmailCanal,transporteEmail}.ts` → `shared/infra/email/` (+ imports em `container.ts`, `ProcessarNotificacaoService.ts`, `worker.ts` e specs do módulo)
- **mover** `modules/agendamento/services/reservas/{HoldStore,RedisHoldStore,HoldStoreMemoria}.ts` → `shared/infra/contadores/` (ajuste A1(ii): é contador INCR+TTL genérico, e o core precisa dele para o teto por destino)
- **criar** `shared/infra/email/tetoPorDestino.ts` + spec — único ponto de envio do core
- **criar** `core/onboarding/emails/montarEmailConfirmacao.ts` + spec
- **criar** `core/onboarding/services/{IniciarCadastroService,ConfirmarCadastroService,ReenviarConfirmacaoService}.ts` + specs
- **criar** `core/onboarding/services/tokenConfirmacao.ts` (gerar + hashear) + spec
- **excluir** `core/onboarding/services/CriarEstabelecimentoService.ts` (a regra migra; o spec vira o do `ConfirmarCadastroService`)
- **alterar** `core/onboarding/routes.ts` (+ `http/rateLimitConfirmacao.ts`)
- `core/subscriptions/` — **nenhuma alteração.** `EntitlementsService`, `ObterAssinaturaService`
  e `PlanosService` ficam como a 0005 os deixou (as mudanças de `planoPretendido` e o
  `paraCadastro` saíram com o item 4).
- **alterar** `server.ts` (aviso de boot), `shared/http/routes.ts` (comentário da exceção)
- **criar** `core/onboarding/onboarding.http.spec.ts` (reescrito: 3 rotas, anti-abuso, exposição mínima)

### painel
- **alterar** `src/pages/OnboardingPage.tsx`, `src/routes.tsx`, `src/lib/api/onboarding.ts`
- **criar** `src/pages/VerifiqueEmailPage.tsx`, `src/pages/ConfirmarCadastroPage.tsx`, `src/components/MedidorSenha.tsx`
- `AssinaturaPage.tsx` e `SeletorPlanos.tsx` — **não tocados** (saíram com o item 4)

### agendar
- nenhum

## Ordem de execução

⚠️ **A movimentação vem ANTES de contracts** (ajuste **C2** do `critique.md`). O critério que
prova que ela não mudou comportamento é "a suíte segue em 303 verde", e alterar
`OnboardingInput` primeiro quebraria `onboarding.http.spec.ts` e
`CriarEstabelecimentoService.spec.ts` — a referência deixaria de existir exatamente quando é
necessária. Nada na movimentação depende de contracts: são caminhos de import.

0. **api — movimentação pura** do quarteto de e-mail **e do trio de contadores**
   (`HoldStore`). Commit isolado, suíte verde antes e depois (**303**). Se este commit mudar
   comportamento, foi feito errado.
0b. **api — `tetoPorDestino`** em `shared/infra/email`, com teste. Código novo, mas
   pré-requisito de tudo que envia no core.
1. **contracts** — `senha.ts`, `cadastro.ts`, `OnboardingInput` (+ build).
3. **api — schema + migration.**
4. **api — serviços** (token, iniciar, confirmar, reenviar, e-mails).
5. **api — rotas + rate-limiters + aviso de boot** + testes HTTP.
6. **painel** — contrato novo, telas, rotas.
7. Typecheck/lint/build nos três apps.

**8. Emenda de 2026-08-18 — remoção do item 4.** Executada depois de 1-7, na mesma ordem
(contracts → api → painel), com a migration de reversão entre a api e o painel. A ordem
importa pelo mesmo motivo da ida: tirar `OnboardingInput.planoKey` primeiro faz o `tsc` do
painel e da api apontarem **todos** os pontos que ainda dependem do campo, o que transforma o
typecheck na lista de tarefas em vez de deixá-la para a memória.

## Riscos / rollback

- **Rollback de código:** a branch é isolada e nada é mergeado por conta própria.
- **Rollback de banco:** a migration da ida é **aditiva** (tabela nova + coluna anulável), então
  reverter o código sem reverter a migration é inofensivo.
  ⚠️ **A emenda de 2026-08-18 acrescentou uma segunda migration, e essa NÃO é aditiva:** ela
  faz `DROP COLUMN` em `subscriptions.planoPretendido` e em `cadastros_pendentes.planoPretendido`.
  O `DROP` é declarado de propósito, em vez de deixar as colunas mortas no schema:
  - `cadastros_pendentes.planoPretendido` é `NOT NULL`. Deixá-la ficando exigiria continuar
    gravando um valor que nada mais lê — uma coluna obrigatória sem dono, que a próxima pessoa
    teria de decifrar;
  - `subscriptions.planoPretendido` é anulável e poderia ficar sem quebrar nada, mas é
    justamente o campo vizinho de `planoKey` que o ajuste **A4** existia para ninguém
    confundir. Deixá-lo no banco preservaria a armadilha depois de remover a defesa.
  **Perda de dado:** nenhuma em produção — a 0006 nunca foi mergeada, então as duas colunas só
  existem em bancos de dev, com dados de teste. Em produção a segunda migration roda sobre uma
  coluna que a primeira acabou de criar e que nunca recebeu escrita de usuário real.
- **Ponto de não-retorno funcional:** enquanto a 0006 estiver ativa, cadastro **exige** e-mail
  entregue. Se a entregabilidade falhar em produção, o desligamento de emergência é reverter
  o deploy do painel+api juntos — não há flag, e uma flag aqui seria um caminho de criação de
  conta sem verificação, ou seja, a própria coisa que a spec remove. Registrado como escolha.
- **Movimentação de arquivos em código de notificação:** risco de import quebrado que só
  aparece em runtime do worker. Mitigado por `pnpm typecheck` (o worker é TS) e pela suíte.
- ~~**P4 virou escopo novo** (rota pública de planos).~~ **Resolvido pela emenda de
  2026-08-18:** a rota saiu junto com o item 4 e a 0006 deixou de acrescentar qualquer
  superfície pública de leitura. O risco não foi mitigado — deixou de existir.
