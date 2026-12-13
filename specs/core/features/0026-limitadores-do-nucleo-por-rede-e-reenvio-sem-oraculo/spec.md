# [0026] Limitadores anônimos do núcleo por rede e reenvio sem oráculo

- Status: concluída (aprovada em 2026-10-06 — rodada 2; mergeada em `staging` em 2026-10-07; testada no browser em 2026-10-07)
- Tipo: correção (endurecimento da superfície anônima)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Itens **#176** e **#177** do roadmap (seção AS), apontados pelo `invariantes-guard` da `agendamento/0036`
> (achados A3 e A4). Branch `feat/0026-limitadores-do-nucleo-por-rede-e-reenvio-sem-oraculo`, saindo de `staging`.
> Sem rota nova, sem mudança de contrato, sem migration.
>
> **Rodada 2** (2026-10-06): incorpora o `spec-critique` (2 leitores, sem bloqueante) e o `invariantes-guard`
> (GO / GO / GO com ajustes). Entram: o gate ligando nome → chave → teto e enumerando toda rota anônima (D5); o
> desfazer da rotação quando o e-mail não sai e o disparo depois da resposta (D6); o `semDestino` em `shared/`, também
> nos dois moldes que já vazavam o e-mail pelo `cause` (D6a); o aviso do proxy com `TRUST_PROXY=0` (D4); e quatro
> achados pré-existentes fora do escopo, levados ao roadmap (D7) — um deles **grave** (tomada de conta pelo cadastro
> pendente, #186).

## Eixo: por que core

As rotas afetadas são do núcleo: login do assinante, esqueci/redefinir senha, cadastro (iniciar, confirmar,
reenviar) e login/desafio do admin. A função que agrupa o IP sai do módulo de agendamento para `shared/`, porque
o núcleo não importa de módulo; o agendamento passa a importá-la de lá sem mudar nada do que faz.

## Problema / motivação

### #176 — o /64 escapa dos limitadores do núcleo

A `agendamento/0036` (D1) passou todo limitador público do agendamento a contar pela **rede /64** do IPv6
(`chaveDoIp`), mais um **agregado pelo bloco /56** com teto 4× (`chaveDoIp56`). Motivo: um cliente IPv6 recebe uma
rede /64 inteira (2^64 endereços) e, em geral, uma delegação /56 (256 redes). Contando por endereço, o teto vira
enfeite: basta trocar o endereço a cada requisição.

Os oito limitadores anônimos do núcleo continuam sem `keyGenerator`, isto é, com o padrão do `express-rate-limit`,
que conta por `req.ip` cru:

| Limitador | Arquivo | Rotas | Teto |
|---|---|---|---|
| `authRateLimiter` | `core/auth/http/authRateLimiter.ts:8` | `POST /auth/login` | 10 / 15 min |
| `esqueciSenhaRateLimiter` | `core/auth/http/authRateLimiter.ts:38` | `POST /auth/senha/esquecida` | 5 / h |
| `redefinirSenhaRateLimiter` | `core/auth/http/authRateLimiter.ts:51` | `POST /auth/senha/redefinir` | 10 / h |
| `onboardingRateLimiter` | `core/onboarding/http/onboardingRateLimiter.ts:23` | `POST /onboarding` | 5 / h |
| `confirmacaoRateLimiter` | `core/onboarding/http/onboardingRateLimiter.ts:39` | `POST /onboarding/confirmar` | 10 / h |
| `reenvioRateLimiter` | `core/onboarding/http/onboardingRateLimiter.ts:48` | `POST /onboarding/reenviar` | 5 / h |
| `adminLoginRateLimiter` | `core/admin/http/adminRateLimiter.ts:33` | `POST /admin/login` | 5 / 15 min |
| `adminDesafioRateLimiter` | `core/admin/http/adminRateLimiter.ts:47` | `POST /admin/login/totp`, `/totp/ativar`, `/login/recuperacao` | 10 / 15 min |

Nenhum deles é o que fecha o abuso de fundo (o teto por destino no `EnviarEmailService`, o bloqueio por conta do
TOTP, a força dos tokens de 256 bits), e os comentários já dizem isso. Eles existem para **custo** (bcrypt, banco,
envio) e para conter **varredura** — e é exatamente isso que o /64 escapa: um atacante com uma rede IPv6 doméstica
faz login por força bruta ou cria cadastros em massa sem nunca encostar no teto.

### #177 — `/onboarding/reenviar` vira oráculo com o Redis fora

A rota promete "sempre `202`, mesmo corpo, exista ou não cadastro pendente" (`ReenviarConfirmacaoService.ts:13-26`).
Mas o serviço **espera** o envio (`ReenviarConfirmacaoService.ts:67`, `await this.email.execute(...)`), e o
`EnviarEmailService` passa pelo teto por destino no Redis (`HoldStore.incrementarPorIp`):

- **Redis fora ou pendurado:** com pendente elegível, o `RedisIndisponivel` sobe e o `errorHandler` responde `503`;
  sem pendente, `202`. Quem varre e-mails descobre quais têm cadastro pendente. (Antes da 0036 era `500 × 202`.)
- **Redis no ar (achado desta spec):** o caminho com pendente espera o SMTP — centenas de milissegundos contra ~1 ms do
  caminho sem pendente. É o mesmo oráculo **de tempo** que o ajuste A3 da `core/0007` fechou no esqueci-senha
  (`SolicitarRedefinicaoSenhaService.ts:98-122`).
- Qualquer falha do canal (SMTP) também vira `500` só para quem tem pendente.

O molde certo já existe na casa: o envio **disparado e não aguardado**, com `.catch` que loga sem o destino
(`SolicitarRedefinicaoSenhaService.ts:110-122`; mais robusto ainda em `AvisarSenhaAlteradaService.ts:42-58`, que
envolve tudo num `Promise.resolve().then(...)` para que nem um `throw` síncrono escape).

## Decisões

### D1 — `ipAnonimo.ts` vai para `shared/http/`, sem mudar uma saída

`apps/api/src/modules/agendamento/http/ipAnonimo.ts` é **movido** para `apps/api/src/shared/http/ipAnonimo.ts`
(com o spec dele), junto com a constante `FATOR_AGREGADO_56` (hoje em `rateLimitPublico.ts:21`). O agendamento
importa de lá; `rateLimitPublico.ts` reexporta `FATOR_AGREGADO_56` para os chamadores atuais.

As funções (`hashIp`, `hashIpAgrupado`, `grupoDoIp`, `chaveDoIp`, `chaveDoIp56`) **não mudam de comportamento**. Isso
importa por um motivo concreto: `hashIpAgrupado` entra em chaves **persistentes no Redis** (`ipHash`/`ipHash56` dos
tetos do hold, `publicRoutes.ts:158-159`). Mudar o formato zeraria os contadores em produção no deploy (o contador
antigo morre pelo TTL e o novo começa do zero). Um teste **de referência** fixa a saída hexadecimal de
`hashIpAgrupado` para um IPv4, um IPv6 /64 e um /56, com os valores tirados do código de `staging` **antes** da
mudança.

Os limitadores, por outro lado, são `MemoryStore` (nenhum `store:` no projeto): a troca de chave não deixa nada órfão
fora do processo; o reinício do deploy já zera esses contadores hoje.

### D2 — Os oito limitadores ganham o par /64 + /56, todos

Cada limitador da tabela vira **dois**: o de rede (`keyGenerator: chaveDoIp`, **mesmo teto e mesma janela de hoje**) e
o agregado do bloco (`keyGenerator: chaveDoIp56`, teto `FATOR_AGREGADO_56` × o de rede, mesma janela, nome
`<limitador>Agregado`). A rota monta os dois em sequência, o de rede primeiro — igual à 0036. IPv4 (inclusive o
mapeado `::ffff:a.b.c.d`) continua contando pelo endereço inteiro, nos dois.

| Limitador | Rede /64 | Bloco /56 (4×) |
|---|---|---|
| login do assinante | 10 / 15 min | 40 / 15 min |
| esqueci a senha | 5 / h | 20 / h |
| redefinir senha | 10 / h | 40 / h |
| cadastro | 5 / h | 20 / h |
| confirmação | 10 / h | 40 / h |
| reenvio | 5 / h | 20 / h |
| login do admin | 5 / 15 min | 20 / 15 min |
| desafio do admin | 10 / 15 min | 40 / 15 min |

**O admin também leva o /56.** O login do admin é o alvo mais valioso do sistema (uma conta que vê todos os tenants);
sem o agregado, quem tem um /56 tenta 256 × 5 senhas por 15 min. O custo para o uso legítimo é nulo: um punhado de
operadores internos não chega a 20 tentativas em 15 min. Uniformizar também deixa o gate simples (D5): "toda rota
anônima do núcleo tem o par".

**Fica fora:** o `trocarSenhaRateLimiter` (é por usuário, depois do `ensureAuthenticated`), os por tenant
(`rateLimitAssinatura`, `rateLimitNome`, `rateLimitRecebimentos`, `rateLimitCadastroRecebimento` — privados), o
`rateLimitCobranca` (privado) e os dois webhooks (`rateLimitWebhook`, `rateLimitWebhookConnect` — o remetente é o
Stripe; agrupar não muda nada). Eles ficam numa **lista fechada** no gate (D5).

### D3 — Os tetos não mudam; o efeito em redes compartilhadas

O número de cada limitador de rede é o de hoje; só a chave muda. Quem é afetado:

- **IPv4 atrás de NAT/CGNAT: nada muda.** `grupoDoIp` devolve o IPv4 inteiro; o mapeado `::ffff:x` vira `x`, que é o
  mesmo cliente.
- **Uma rede IPv6 compartilhada por muita gente num só /64** (Wi-Fi de escritório ou café com SLAAC, alguns VPS):
  passa a dividir o balde. É **exatamente** o que a mesma rede já sofre pelo IPv4, onde o NAT põe todos atrás de um
  endereço — o IPv6 deixa de ser uma porta mais folgada que o IPv4, não fica mais apertado que ele.
- **Operadoras móveis** dão um /64 por aparelho tirado de um bloco comum, e aparelhos estranhos podem cair no mesmo /56.
  Foi o que levou a 0036 a não agrupar **só** pelo /56 (opção (b) recusada) e a dar ao agregado 4× de folga. Nestas
  rotas o risco é menor que no agendamento: login, cadastro e recuperação são ações raras por pessoa, e um falso `429`
  aqui pede só esperar a janela. Aceito, como na 0036 (D1).

### D4 — Diagnóstico do `TRUST_PROXY` preservado

O `express-rate-limit` 7.5.1 só roda as validações `trustProxy` e `xForwardedForHeader` dentro do gerador **padrão**
(`dist/index.cjs:655-659`). Hoje o aviso `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` — que é como se descobre a api atrás do
túnel com `TRUST_PROXY` desligado (memória do projeto; `rateLimitPublico.ts:12-14` diz que ele "sai pelos limitadores
do núcleo") — vem do login. Com `keyGenerator` próprio nos oito, ele só sairia pelos webhooks e pela cobrança.

Por isso a chave compartilhada (`chaveDoIp`/`chaveDoIp56`) passa a conferir as mesmas duas condições e emitir um
`console.warn` equivalente, **uma vez por processo para cada condição** (sem IP nem cabeçalho no texto, com o código da
lib para quem procura pelo diagnóstico de sempre):
- `X-Forwarded-For` presente e `trust proxy` **desligado** (`false` **ou** `0` — o `env.ts:59-64` transforma `"0"` no
  número `0`, que a lib deixa passar calada) ⇒ `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`: atrás do túnel sem `TRUST_PROXY`,
  todo mundo divide um balde (defina `TRUST_PROXY=1`);
- `trust proxy === true` ⇒ `ERR_ERL_PERMISSIVE_TRUST_PROXY`: confia em qualquer `X-Forwarded-For`; use o número de saltos.

Só avisa; nunca recusa nem muda a chave. Diferente da lib, que só valida a **primeira** requisição de cada limitador
(`dist/index.cjs:799`), confere toda requisição até o primeiro aviso — um XFF que só aparece depois não passa calado.
**Vale também para o agendamento**, que usa as mesmas funções: é o único efeito do D1 fora do núcleo (um `console.warn`,
nenhuma chave muda). O comentário de `rateLimitPublico.ts:12-14` é corrigido — sem escrever o literal `rateLimit({`,
que o `publicRoutes.gate.spec.ts:252-253` conta sem tirar comentários.

### D5 — Gate: a superfície anônima do núcleo conta por rede

Um `core/limitadoresAnonimos.gate.spec.ts`, no padrão do `publicRoutes.gate.spec.ts`, trava três coisas:

1. **Fonte, nome a nome:** nos três arquivos (`authRateLimiter.ts`, `onboardingRateLimiter.ts`, `adminRateLimiter.ts`),
   sem comentários, cada `export const <nome> = rateLimit({…})`:
   - nome terminado em `Agregado` ⇒ `keyGenerator: chaveDoIp56` **e** `max: <n> * FATOR_AGREGADO_56`, com `<n>` igual
     ao `max` do limitador de rede de mesmo prefixo e a mesma `windowMs`;
   - os demais ⇒ `keyGenerator: chaveDoIp`, exceto o `trocarSenhaRateLimiter` (por usuário, nomeado).
   Um agregado com a chave /64 nunca dispararia (o de rede barra antes) e a proteção do /56 sumiria calada; por isso
   o nome amarra a chave e o teto. Total: 17 limitadores; e o número de `rateLimit(` no arquivo bate com o de
   `export const … = rateLimit({` (ninguém declara um com objeto em variável ou sem `export`).
2. **Varredura do núcleo:** todo `\brateLimit\(` sob `src/core/**` (sem `.spec.`) é um `export const X = rateLimit({`
   que declara `keyGenerator`, ou `X` está na lista fechada dos que contam pela chave padrão (`rateLimitWebhook`,
   `rateLimitWebhookConnect`, `rateLimitCobranca`).
3. **Montagem, rota a rota:** no stack real de `authRoutes`, `onboardingRoutes` e `adminRoutes` (neste, as rotas antes
   do `ensureAdmin`), **toda** rota sem `ensureAuthenticated`/`ensureAuthenticatedSemSessaoEsperada` é anônima. As
   anônimas formam uma lista fechada: as 10 da tabela e `post /logout` (sem limitador, nomeada — só limpa o cookie).
   Cada uma das 10 tem um limitador de rede seguido **imediatamente** do seu agregado (por identidade), e todo
   middleware de rate-limit nelas (reconhecido por ter `resetKey`) é um dos 16 conhecidos. Uma rota anônima nova, com
   limitador de fora ou sem o agregado, quebra o teste.

### D6 — `/onboarding/reenviar` dispara o envio e responde `202` sempre (#177)

`ReenviarConfirmacaoService` troca o `await this.email.execute(...)` por um envio **disparado depois da resposta**:
`setImmediate(() => void Promise.resolve().then(() => this.email.execute(...)).then(...).catch(...))`. A rota responde
`202 {}` antes do envio começar, com pendente ou sem, com o Redis no ar, fora ou pendurado, e com o SMTP falhando.

- **Por que `setImmediate` e não só `Promise.resolve().then` (G2 do guard).** A microtarefa do `then` roda **antes** da
  continuação do `await` no controller: a montagem do e-mail e a parte síncrona do `EnviarEmailService` (chave, `eval`
  do ioredis) ainda aconteceriam antes do `202`, só no caminho com pendente. O `setImmediate` empurra tudo para depois
  da escrita da resposta. O `Promise.resolve().then` continua dentro dele, para que nem um `throw` síncrono escape do
  `.catch` (o motivo do molde do `AvisarSenhaAlteradaService.ts:23-31`).
- **Rotação condicional e calada.** O `update` vira `updateMany({ where: { id, tokenHash: <o lido> } })`: dois reenvios
  simultâneos não rotacionam duas vezes, e um pendente que sumiu entre a leitura e a escrita (confirmação concorrente)
  dá `count: 0` em vez de `P2025` — e `500` só para quem tem pendente (G5). `count: 0` ⇒ retorna em silêncio. Uma
  falha do banco nesse ponto também é capturada e logada sem o destino; o serviço segue sem lançar nada (a promessa da
  docstring). Banco fora derruba a leitura antes, igual para todos.
- **O e-mail não saiu ⇒ desfaz a rotação.** Se o envio falhar **ou** voltar `"throttle"`, o mesmo encadeamento, depois
  da resposta, devolve o pendente ao estado de antes: `updateMany({ where: { id, tokenHash: <novo> }, data: { tokenHash:
  <antigo>, expiraEm: <antigo>, envios: { decrement: 1 } } })` (`ultimoEnvioEm` fica: o intervalo de 60 s vale). O link
  antigo, que está na caixa da pessoa, volta a valer até o prazo dele, e o envio que não saiu não gasta o teto. Sem isso
  (achado 1 do critique), numa queda do Redis cada clique em "reenviar" gastava um dos 5 envios e matava o link — uns
  4 cliques travavam a pessoa por 24 h (o `POST /onboarding` responde `429 LIMITE_DE_ENVIOS` com o pendente vivo,
  `IniciarCadastroService.ts:87-93`, e cada reenvio empurra o `expiraEm` para +24 h). O `where` pelo token novo garante
  que o desfazer não pisa num recadastro ou reenvio que veio depois. Não é oráculo: roda depois da resposta. Resíduo:
  o processo morrer entre a rotação e o desfazer (desligamento, crash) deixa o estado rotacionado — o caso de hoje.
  Não fazemos "rotacionar só se enviou": exigiria esperar o envio, que é o oráculo.
- **Resíduo de tempo.** O caminho com pendente ainda faz um `UPDATE` que o sem pendente não faz (alguns ms). É o mesmo
  resíduo aceito no esqueci-senha (o `upsert` antes do `void`); fica registrado, não consertado.
- **Desligamento.** Nenhum registro de tarefas em voo existe (`shared/infra/desligamento/registro.ts:20-29`); um envio em
  voo no encerramento vira uma linha "falha no envio" ou some no exit — igual ao esqueci-senha.

### D6a — Log de falha de envio sem o e-mail, nos três serviços

O `.catch` loga `[cadastro:reenvio] falha no envio` com `semDestino(e, destino)`: só `name: message` do erro, com o
endereço trocado por `<destino>` numa busca **sem diferenciar maiúsculas** e com o endereço escapado para regex. Nunca o
objeto do erro: o ioredis grava `err.command = { name, args }` em todo `ReplyError` (`ioredis/built/DataHandler.js:40-43`),
os `args` levam a chave `email:core:destino:<email>` (`EnviarEmailService.ts:102`), o `RedisIndisponivel` guarda o
original em `cause` (`conexaoRedis.ts:53`), e o `console.warn(…, e)` imprime `cause` e as propriedades (inclusive
`rejected`/`response` do nodemailer).

Os dois moldes que esta spec cita **já vazam** o e-mail assim: `SolicitarRedefinicaoSenhaService.ts:122` e
`AvisarSenhaAlteradaService.ts:58` passam `e` inteiro. O `semDestino` mora em `shared/infra/email/semDestino.ts` e os
três passam a usá-lo — o mesmo defeito, três linhas, e um teste que prova a ausência do endereço com um
`RedisIndisponivel` cuja `cause` carrega `command.args`.

### D7 — Varredura de oráculos do mesmo tipo no núcleo: nenhum outro (e quatro pré-existentes de outro tipo)

Procurado: resposta (status ou corpo) que dependa de o e-mail existir **e** só apareça com o Redis fora ou o envio
falhando — o tipo do #177. Rotas anônimas do núcleo: as 10 da tabela do #176, `POST /auth/logout` (`204` fixo) e
`/health`; os webhooks exigem a assinatura do Stripe.

| Rota | Toca Redis/envio? | Com o Redis fora | Oráculo novo? |
|---|---|---|---|
| `POST /auth/login` | não (`AutenticarAssinanteService` não usa `HoldStore`) | igual | não |
| `POST /auth/senha/esquecida` | envio disparado (`void`) | `202` sempre | não |
| `POST /auth/senha/redefinir` | aviso disparado (`AvisarSenhaAlteradaService`, `void`) | igual; exige token de 256 bits | não |
| `POST /onboarding` | `await` do envio (`IniciarCadastroService.ts:130`) | conta existente ⇒ `409` (antes do Redis); sem conta ⇒ `503` | **não** — a partição `409 × resto` é a mesma com o Redis no ar (o `409 EMAIL_IN_USE` é o oráculo aceito do E27 da 0006). O `503` aqui é honesto: quem cadastrou acabou de agir e precisa saber que o e-mail não saiu |
| `POST /onboarding/confirmar` | não | igual | não |
| `POST /onboarding/reenviar` | `await` do envio | `503 × 202` | **sim — #177, D6** |
| `/admin/*` anônimas | não (bloqueio por conta no banco, D9 da 0008) | igual | não |

O `POST /onboarding` com o Redis fora deixa um pendente gravado sem e-mail e a próxima tentativa recebe o `429
AGUARDE_PARA_REENVIAR` por um minuto — comportamento já existente desde a 0036, fora do escopo.

**Achados pré-existentes de OUTRO tipo, fora do escopo, levados ao roadmap (T9)** — nenhum depende do Redis nem é
criado ou piorado por esta spec:

- **#186 (grave) — tomada de conta pelo cadastro pendente** (G3 do guard). A vítima se cadastra; mais de 60 s depois, o
  atacante faz `POST /onboarding` com o e-mail dela e uma senha dele: o `upsert` sobrescreve `senhaHash`, `nome` e
  `nomeEstabelecimento` do pendente (`IniciarCadastroService.ts:102-121`) e responde `202`. A vítima recebe o link novo,
  clica, e o `ConfirmarCadastroService.ts:106` cria a conta com `senhaHash: pendente.senhaHash` — a senha do atacante —
  e a deixa logada. O atacante entra com e-mail e senha. A 0006 tratou a sobrescrita só como negação de registro
  (`0006/invariantes-guard.md:148`). O conserto muda o fluxo do cadastro (não sobrescrever a senha de um pendente vivo,
  ou pedir a senha na confirmação — painel e contrato), por isso é spec própria e **prioritária**.
- **#187 — oráculo de tempo no login** (achado 3 do critique). Usuário inexistente ou tenant inativo sai sem
  `bcrypt.compare` (`AutenticarAssinanteService.ts:39-45` × `:48`); o admin, igual (`AutenticarAdminService.ts:64-72` ×
  `:75`). Conserto: comparar contra um hash fictício.
- **#188 — `POST /onboarding` revela pendente com o Redis no ar.** O `429 AGUARDE_PARA_REENVIAR`/`LIMITE_DE_ENVIOS`
  (`IniciarCadastroService.ts:79-91`) diz a um terceiro que aquele e-mail tem cadastro pendente. O comentário chama o
  429 de "honesto" pensando em quem acabou de agir; vale reavaliar junto com o #186.
- **#189 — `rateLimitCobranca` antes do `ensureAuthenticated`** (`subscriptions/routes.ts:81-84,106-109`): conta
  anônimos por `req.ip` cru, numa rota privada. Fica na lista fechada do gate (D5) até a revisão.

### D8 — O IP de auditoria do admin não é agrupado

A trilha do admin grava `ipDe(req.ip)` (`core/admin/routes.ts:63`) — o endereço é evidência, não chave de teto. Nada
muda ali; o gate não olha a trilha.

## Resultado esperado (critérios de aceite)

- **E1** — Nas 10 rotas anônimas do núcleo, dois endereços IPv6 da **mesma rede /64** dividem o balde do limitador
  com o teto de hoje; um endereço de **outra /64** segue livre.
- **E2** — Redes /64 diferentes do mesmo **bloco /56** esgotam o agregado em `4 ×` o teto; outro /56 segue livre.
- **E3** — IPv4 e o mapeado `::ffff:IPv4` contam pelo endereço, como hoje (o mesmo cliente nas duas formas).
- **E4** — `chaveDoIp`/`chaveDoIp56`/`grupoDoIp`/`hashIpAgrupado` devolvem exatamente o que devolviam em `staging`
  (teste de referência com os hashes fixos); os testes da 0036 seguem verdes sem alteração de asserção.
- **E5** — Com `X-Forwarded-For` e `trust proxy` desligado (`false` ou `0`), sai um aviso único no log com o código
  `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`; com `trust proxy === true`, outro; nenhum dos dois cita IP.
- **E6** — `POST /onboarding/reenviar` com o Redis fora (o `HoldStore` rejeitando com `RedisIndisponivel`) responde
  `202 {}` **idêntico** com pendente elegível e sem pendente; o mesmo com o canal de e-mail rejeitando; e a resposta
  sai antes de um envio que nunca termina.
- **E6a** — Quando o e-mail do reenvio não sai (falha ou `"throttle"`), o pendente volta ao token, ao prazo e à
  contagem de envios de antes: o link anterior confirma o cadastro. Um recadastro/reenvio posterior não é desfeito.
- **E7** — A falha de envio no reenvio, no esqueci-senha e no aviso de senha alterada é logada sem o endereço —
  inclusive quando o erro carrega o endereço em `cause.command.args` ou com outra caixa.
- **E8** — O gate (D5) quebra se um limitador anônimo do núcleo perder o `keyGenerator`, se um agregado usar a chave
  /64 ou outro teto, se um `rateLimit` novo sob `core/` nascer com a chave padrão fora da lista fechada, se uma rota
  anônima montar o de rede sem o agregado, ou se nascer uma rota anônima nova nos três routers.
- **E9** — Nenhum teto existente afrouxa; os gates existentes (travas, ocupação, publicRoutes, pagamentoWriters,
  workers, desligamento, commandTimeout, notificacoesPosCommit, senhaAlterada, admin routes) seguem verdes sem
  alteração de asserção.

## Escopo

- **Dentro:** mover `ipAnonimo.ts` para `shared/http/`; par /64 + /56 nos oito limitadores (dez rotas); aviso do
  `TRUST_PROXY` na chave compartilhada; reenvio disparado depois da resposta, com rotação condicional e desfazer quando
  o e-mail não sai; `semDestino` em `shared/` aplicado nos três serviços que logam falha de envio; gate novo; ajuste dos
  testes que zeram os limitadores; itens #186–#189 no roadmap.
- **Fora:** os achados pré-existentes #186–#189 (D7) — em especial a tomada de conta pelo cadastro pendente; rotação por /48 e pool de proxies IPv4 (#175); os limitadores por usuário/tenant e os webhooks; o
  comportamento do `POST /onboarding` com o Redis fora; tetos persistentes (Redis) para os limitadores; mais de uma
  instância da api (os `MemoryStore` são por processo, como hoje).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** inalterado. As rotas afetadas são anônimas e anteriores a qualquer tenant (login,
  cadastro, recuperação) ou da exceção do admin (que não muda: as mesmas 10 rotas, os mesmos portões). Nenhuma
  consulta nova; a chave do limitador não leva tenant porque essas rotas não têm um.
- **Entitlement:** não se aplica — nenhuma rota de módulo é tocada; o agendamento só muda o caminho de um import.
- **Superfície:** **aperta**. Pública/anônima: os tetos por endereço passam a ser por rede /64 com o mesmo número e
  ganham um agregado /56; nenhum teto sobe. O reenvio deixa de diferenciar desfechos também com o Redis fora e no
  tempo. Exposição mínima: o log do reenvio não carrega o endereço; o aviso do proxy não carrega IP.

## Impacto por app

- **api:** `shared/http/ipAnonimo.ts` (+spec, movidos), três arquivos de limitadores do núcleo, três routers (montar o
  agregado), `ReenviarConfirmacaoService.ts`, `shared/infra/email/semDestino.ts` (novo) e o log de
  `SolicitarRedefinicaoSenhaService.ts`/`AvisarSenhaAlteradaService.ts`, `rateLimitPublico.ts` e `publicRoutes.ts`
  (import), gate novo, specs HTTP.
- **painel / agendar / contracts / ui:** nada. O painel já trata `429 RATE_LIMITED` e `202` do reenvio.

## Contratos de API envolvidos

Nenhum muda. `429 { code: "RATE_LIMITED" }` com as mesmas mensagens; `202 {}` do reenvio.

## Notificações (WhatsApp / e-mail)

O e-mail de confirmação do reenvio continua o mesmo, pelo mesmo `EnviarEmailService` (teto por destino intacto); só
deixa de ser aguardado.

## Riscos / questões em aberto

- **R1** — Falso `429` numa rede IPv6 compartilhada (um /64 de escritório, um /56 de operadora móvel), e um atacante
  **no mesmo /56** da vítima (4 ou mais redes /64 de uma operadora móvel) que esgota o agregado de propósito: login e
  cadastro da vizinhança travam por 15 min / 1 h (G6 do guard). Mirar uma vítima escolhida exige cair no /56 dela; o
  freio real das contas continua outro (tokens de 256 bits, TOTP com bloqueio por conta). No admin, o operador só se
  tranca fora com o atacante na mesma LAN ou no mesmo /56 — a saída é trocar de rede. Aceito (D3), como na 0036.
- **R2** — Rotação por /48 e pools IPv4 seguem escapando (#175).
- **R3** — Reenvio cujo e-mail não sai: o desfazer (D6) devolve o link e o envio; resta o processo morrer entre a
  rotação e o desfazer (o estado de hoje).
- **R5** — #186: tomada de conta pelo cadastro pendente, pré-existente e grave, fora desta spec (D7).
- **R4** — Os `MemoryStore` são por processo: com mais de uma instância, cada uma conta o seu (pré-existente).
