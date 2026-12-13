# [0028] Login sem oráculo de tempo

- Status: concluída (aprovada em 2026-10-07 — rodada 2: critique GO com ajustes A1–A10, guard GO com ajustes G1–G6, todos incorporados; testada no browser e mergeada em `staging` em 2026-10-07)
- Tipo: correção (segurança — enumeração de conta pelo tempo de resposta)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#187** do roadmap (seção AV), resíduo do critique da `core/0026` deixado fora da `core/0027` de propósito (D6
> da 0027). Branch `fix/0028-login-sem-oraculo-de-tempo`, saindo de `staging` (`git branch --no-merged staging` vazio
> em 2026-10-07). **Sem migration, sem contrato, sem painel, sem rota nova.** O **#189** fica fora (D7). Itens novos do
> roadmap a partir do **#198**, seção **AX**.
>
> **Rodada 2** (2026-10-07): incorpora o `spec-critique` (GO com ajustes, A1–A10) e o `invariantes-guard` (GO com
> ajustes, G1–G6). Entram: o tenant do assinante lido **sempre**, sem o `include` que só consultava com usuário
> existente (D2a, A1/G1); D6 corrigido no CPU (G2); o motivo real do preaquecimento (G5); E1 com o custo afirmado só no
> ramo do fictício e o formato de 60 caracteres (A2/G6); E6 sem comentários, com a exceção do `senha.ts`, o estilo do
> import e a proibição de `if`/`await` entre a leitura e o `compare` (A3/A4/A6/G4); E2 com hashes reais (A8); onde mora
> o script (A9); a linha do `invariantes.md` sem prometer tempo constante à superfície inteira (G3).

## Eixo: por que core

Os dois logins (`POST /auth/login` do assinante e `POST /admin/login` da plataforma) são do núcleo. Nenhum módulo é
tocado.

## Problema / motivação

O `bcrypt.compare` é o único trabalho caro dos dois logins, e só roda num dos caminhos:

- **Assinante** — `AutenticarAssinanteService.ts:39-41` (usuário inexistente) e `:43-46` (tenant ausente ou não
  `ativo`) lançam o 401 depois de um `findUnique`; o `compare` (`:48`) só roda com usuário existente **e** tenant ativo.
- **Admin** — `AutenticarAdminService.ts:64-73` (admin inexistente ou inativo) grava a auditoria e lança o 401; o
  `compare` (`:75`) só roda com admin existente e ativo. A auditoria roda nos dois caminhos de falha (uma
  `auditoriaAdmin.create` aguardada, `RegistrarAuditoriaService.ts`), então não esconde nada: a diferença é o bcrypt.

A resposta é o mesmo 401 nos três ramos; o **relógio** não é. Medido em 2026-10-07 contra o Postgres local (serviços
reais, dentro de transação desfeita, 40 amostras intercaladas por ramo, depois de 5 de aquecimento):

| Ramo | Mediana | p10 | p90 |
|---|---|---|---|
| assinante — e-mail inexistente | 1,4 ms | 1,3 | 1,8 |
| assinante — tenant suspenso | 2,0 ms | 1,9 | 3,2 |
| assinante — senha errada | **74,7 ms** | 73,0 | 88,6 |
| admin — e-mail inexistente | 3,2 ms | 2,9 | 4,3 |
| admin — inativo | 3,1 ms | 2,9 | 3,8 |
| admin — senha errada | **75,6 ms** | 74,6 | 91,8 |

~70 ms de diferença, com p10/p90 que não se cruzam: **uma** requisição basta para separar, mesmo pela internet. O
rate-limit (10/15 min por /64 no assinante, 5/15 min no admin, com os agregados /56 da 0026) limita o volume, não a
resposta: cada tentativa responde com certeza.

**Onde está o ganho real:**

- **Admin.** O e-mail de admin não aparece no `409 EMAIL_IN_USE` do `POST /onboarding` (E27 da 0006 olha só `User`).
  Hoje o tempo é o **único** oráculo de "este e-mail é admin da plataforma" — e é ele que dá a um atacante o alvo do
  único login que cruza tenants.
- **Assinante.** O `409` do cadastro já diz se o e-mail tem conta (aceito na E27). O que o tempo acrescenta é o **tenant
  ativo × suspenso** (que o 409 não diz) e uma sonda que não deixa rastro no cadastro. Ganho menor, conserto idêntico.

## Resultado esperado

Nos dois logins, todo caminho de falha faz **o mesmo trabalho caro**: exatamente um `bcrypt.compare` contra um hash de
**mesmo custo**, e (no admin) exatamente uma gravação de auditoria. A resposta continua o 401 único
(`INVALID_CREDENTIALS`, "Credenciais inválidas."). Nenhum teto afrouxa.

## Decisões

- **D1 — Hash fictício: válido, mesmo custo, gerado uma vez por processo, sem senha em claro no código.**
  Novo `shared/infra/cripto/senha.ts` com:
  - `BCRYPT_CUSTO = 10` — **a fonte única** para `src/`. Hoje a constante está repetida em
    `IniciarCadastroService.ts:24`, `RedefinirSenhaService.ts:15` e `TrocarSenhaService.ts:32`; os três passam a
    importá-la. `scripts/admin.ts:37` e `prisma/seed.ts:78` não importam de `src/` (são autônomos) e ficam com o literal
    `10` — o gate (E6) prova que o literal é igual à constante.
  - `hashFicticio(): Promise<string>` — memoiza a promessa de `bcrypt.hash(randomBytes(32).toString("base64url"),
    BCRYPT_CUSTO)`. A senha fictícia é **aleatória por processo** e nunca sai da função: ninguém a conhece, nem quem lê o
    código. Se a promessa rejeitar (não deveria), a memória é limpa para a próxima chamada não herdar a falha.
  - `preaquecerHashFicticio()` — chamado no boot (`server.ts`). **Não é ele que fecha o oráculo** (G5): o que garante é
    o `await hashFicticio()` rodar **antes** da leitura da conta, em todo ramo (D2, travado no E6) — assim a primeira
    requisição do processo paga a geração qualquer que seja o e-mail. O preaquecimento só tira esses ~70 ms da primeira
    pessoa que entrar.
  - Por que não um hash literal no código: um literal válido traz junto a pergunta "de que senha?" e vira um alvo
    (alguém o gera com uma senha conhecida); o aleatório não tem resposta.
  - O resultado do `compare` contra o fictício é **descartado** pela estrutura (D2): mesmo que alguém acertasse a
    senha fictícia, sem conta a resposta é 401.
- **D2 — O `compare` roda sempre, antes de qualquer desvio, e o desvio é um só.** Nos dois serviços:
  ```ts
  const ficticio = await hashFicticio();                 // antes da leitura: o mesmo em todo ramo
  const conta = await this.prisma.<modelo>.findUnique(...);
  const senhaConfere = await bcrypt.compare(senha, conta?.senhaHash ?? ficticio);
  if (!conta || <conta não utilizável> || !senhaConfere) { …; throw credenciaisInvalidas; }
  ```
  Nenhum `if`, `throw`, `return` nem outro `await` (fora das leituras de D2a) entre o `hashFicticio()` e o `compare`
  — é o que o gate trava (E6). Um `if (!conta) await algo` também seria um desvio de tempo, mesmo sem `throw` (G4).
- **D2a — Assinante: o tenant é lido sempre, numa consulta própria** (A1/G1). Hoje o `include: { tenant: true }` vira,
  no Prisma 5.20 sem `relationJoins` (`schema.prisma:6-8`), um **segundo SELECT que só roda quando o usuário existe** —
  a tabela do problema já mostra (1,4 × 2,0 ms), e em produção é uma ida a mais ao banco. Passa a ser:
  ```ts
  const user = await this.prisma.user.findUnique({ where: { email } });
  const tenant = await this.prisma.tenant.findUnique({ where: { id: user?.tenantId ?? TENANT_INEXISTENTE } });
  ```
  com `TENANT_INEXISTENTE = "00000000-0000-0000-0000-000000000000"` (nenhum `Tenant.id` é o UUID nulo — os ids nascem
  de `uuid()`). As duas leituras rodam em todo ramo; o desvio único do D2 olha `!user || !tenant || tenant.status !==
  "ativo" || !senhaConfere`. O admin não tem `include` (uma leitura só) e não muda nisso.
- **D3 — Tenant inativo / admin inativo comparam contra o hash VERDADEIRO da conta.** Mesmo custo do fictício (D4), e
  o código fica com um desvio só (`conta?.senhaHash ?? ficticio`), sem um terceiro caminho para errar. A senha certa de
  uma conta inativa continua dando o 401 único — o `compare` responde, mas o desvio não olha só para ele. **O que muda
  para quem é legítimo: nada.** O dono de um tenant suspenso já recebia 401 com a senha certa (a 0007 trata o suspenso
  na redefinição, `RedefinirSenhaService.ts:78-100`, não no login).
- **D4 — Todos os hashes reais têm custo 10.** Conferido em 2026-10-07:
  - código: os quatro `bcrypt.hash` de produção usam 10 (`IniciarCadastroService.ts:166`, `RedefinirSenhaService.ts:126`,
    `TrocarSenhaService.ts:140`, `scripts/admin.ts:95,129`) e o seed também (`prisma/seed.ts:78`); o histórico do git
    (`git log -S "bcrypt.hash"`) só tem custo diferente de 10 em arquivos `*.spec.ts` (8 e 4 — hashes de teste);
  - banco local: `users` 4 linhas, `platform_admins` 1 linha — todas `$2a$10$`; `cadastros_pendentes` vazio.
  - **Produção:** não há produção ainda (`context-map.md` §7); a regra fica escrita para quando houver: **mudar
    `BCRYPT_CUSTO` exige uma spec que trate a mistura de custos** (rehash no login), porque um fictício de custo novo
    contra hashes legados de custo velho recria o oráculo ao contrário. Está no docstring de `senha.ts` e no gate.
- **D5 — Admin: o que mais roda só num caminho.** Levantado, por ramo de falha, antes × depois:

  | Trabalho | inexistente | inativo | senha errada | Depois |
  |---|---|---|---|---|
  | `platformAdmin.findUnique` | sim | sim | sim | igual |
  | `bcrypt.compare` | **não** | **não** | sim | **sim nos três** (D2) |
  | `auditoriaAdmin.create` | sim (`adminId: null`) | sim (`adminId`) | sim (`adminId`) | uma só, nos três, com o mesmo conteúdo de hoje |
  | bloqueio por conta (`falhasTotp`/`bloqueadoAte`, 0022) | não | não | não | igual — **só o segundo fator** o lê (`contaDoDesafio.ts:50-147`); a senha não conta falha nem consulta bloqueio (`adminRateLimiter.ts:11-17`) |
  | desafio/TOTP/`cifrar`/`qrcode` | — | — | — | só depois da senha certa **e** conta ativa: não é oráculo para quem não sabe a senha |

  A auditoria com `adminId: null` × `adminId: <uuid>`: a coluna é `String?` **sem chave estrangeira**
  (`schema.prisma`, modelo `AuditoriaAdmin`), então o insert não confere outra tabela; diferença esperada de
  microssegundos. **Aceita**, com o número medido depois do conserto nas notas (T6). Os dois `registrar` viram um só
  (o desvio é um só, D2) — a auditoria continua gravando a tentativa com e-mail inexistente (CR1 da 0008), e cada ramo
  grava o mesmo `adminId` de hoje.
- **D6 — O que fica, de propósito, e por quê.**
  - **Índice que acha × que não acha:** com o D2a, o **número** de consultas é o mesmo em todo ramo (duas no assinante,
    uma no admin); o que sobra é o Postgres achar ou não a linha num índice único — microssegundos, abaixo do ruído de
    qualquer rede. Igualar isso exigiria ler uma linha fictícia; não vale.
  - **Custo de CPU por tentativa (G2):** com o conserto, toda tentativa de login custa um bcrypt (~70 ms de CPU;
    `bcryptjs` é JavaScript puro e cede o laço em fatias). No **assinante** nada muda na prática: hoje qualquer um já
    paga esse custo contra nós com um e-mail que tem conta (o dele). No **admin** é novo: antes, gastar bcrypt exigia
    saber o e-mail de um admin ativo; agora qualquer anônimo gasta. O orçamento por rede passa de 10 bcrypt/15 min por
    /64 (só o login do assinante, com conta) para 15 (10 + 5 do admin, sem pré-requisito) — 60 por /56. **Aceito pelos
    tetos** (que não mudam), não por ser igual a antes.
- **D7 — O #189 fica fora.** Mover o `rateLimitCobranca` para depois do `ensureAuthenticated`
  (`core/subscriptions/routes.ts:81-84,106-109`) não é oráculo (a requisição anônima para no `ensureAuthenticated`, sem
  trabalho que dependa de conta) e pede decisões próprias: a chave (tenant ou usuário — um tenant com vários donos
  dividiria o teto), o número, e tirar o limitador da lista `CHAVE_PADRAO` do `limitadoresAnonimos.gate.spec.ts:60`.
  Seria um segundo tema com um segundo gate na mesma branch. Segue no roadmap, inalterado.
- **D8 — Os sinais menores do esqueci-senha e do reenvio ficam fora, com o número.** A varredura (abaixo) achou dois
  caminhos que aguardam uma ou duas idas ao banco a mais quando a conta / o pendente existe. Medidos do mesmo jeito (60
  amostras, Postgres local):

  | Rota | Sem conta/pendente | Com conta/pendente (sem envio) | Com conta/pendente (envia) |
  |---|---|---|---|
  | `POST /auth/senha/esquecida` | 2,5 ms | 3,7 ms (+1,2) | 5,6 ms (+3,1) |
  | `POST /onboarding/reenviar` | 1,5 ms | — | 3,0 ms (+1,5) |

  São 25 a 60 vezes menores que o do login, ficam dentro da variação de uma requisição pela internet (é preciso
  repetir muitas vezes para separar), e cada repetição gasta o teto de 5/h por /64 dessas rotas; no esqueci-senha, o
  ramo "envia" ainda manda e-mail à vítima, que fica sabendo. O conserto é diferente do daqui (levar a leitura e a
  escrita para depois da resposta, como a 0027 fez no `POST /onboarding`, com o desfazer que isso pede). Vão ao roadmap
  como **#198** e **#199** (seção AX).

## Varredura: rotas anônimas do núcleo — "só um caminho faz trabalho caro antes da resposta"

Procurado: trabalho aguardado antes da resposta (bcrypt, escrita, Redis, envio, cifra, QR) que só rode quando uma
conta, um pendente ou um token **existe**, alcançável **sem** segredo. Rotas: as 12 anônimas da lista fechada do
`limitadoresAnonimos.gate.spec.ts:134-149`, mais `POST /auth/logout` e os webhooks.

| Rota | Desvio por existência antes da resposta | Exige segredo antes do desvio? | Veredito |
|---|---|---|---|
| `POST /auth/login` | `bcrypt.compare` só com conta + tenant ativo (`AutenticarAssinanteService.ts:39-48`) | não | **oráculo (~73 ms) — consertado aqui (D1–D3)** |
| `POST /admin/login` | `bcrypt.compare` só com admin ativo (`AutenticarAdminService.ts:64-75`); auditoria nos dois | não | **oráculo (~72 ms) — consertado aqui (D1–D5)** |
| `POST /auth/senha/esquecida` | +1 `findUnique` (intervalo) ou +`findUnique`+`upsert` (envia) com conta (`SolicitarRedefinicaoSenhaService.ts:60,83`); envio já disparado (`:114`) | não | sinal pequeno (+1,2 / +3,1 ms) — **fora, #198** (D8) |
| `POST /auth/senha/redefinir` | `bcrypt.hash` + transação só com token válido (`RedefinirSenhaService.ts:126-154`) | **sim** (token de 256 bits) | não é oráculo |
| `POST /onboarding` | só o `409` (E27, declarado); todo o resto depois da resposta (0027, `IniciarCadastroService.ts:115-127`) | não | não é oráculo de tempo (o 409 é o oráculo aceito) |
| `POST /onboarding/confirmar` | Redis + `bcrypt.compare` + transação só com token válido (`ConfirmarCadastroService.ts:97-214`) | **sim** (token) | não é oráculo |
| `POST /onboarding/descartar` | um `deleteMany` por `tokenHash` em todo caso (`DescartarCadastroService.ts:36`) | — | não é oráculo |
| `POST /onboarding/reenviar` | +`updateMany` aguardado com pendente elegível (`ReenviarConfirmacaoService.ts:92-100`); envio já depois | não | sinal pequeno (+1,5 ms) — **fora, #199** (D8) |
| `POST /admin/login/totp` | `decifrar` + TOTP só com `desafioToken` válido (`ConcluirLoginAdminService.ts`) | **sim** (`desafioToken`, emitido só depois do `compare` certo) | não é oráculo |
| `POST /admin/totp/ativar` | idem (`AtivarTotpAdminService.ts`) | **sim** | não é oráculo |
| `POST /admin/login/recuperacao` | sha256 + transação só com `desafioToken` válido (`UsarCodigoRecuperacaoService.ts`) — não tem bcrypt (o `:28` é comentário) | **sim** | não é oráculo |
| `POST /auth/logout` | nenhum (limpa o cookie) | — | não é oráculo |
| `/webhooks/stripe`, `/webhooks/stripe-connect` | assinatura do Stripe antes de tudo | **sim** | não é oráculo |

Fora da varredura (é do módulo, não do núcleo): o código de acesso do consumidor
(`modules/agendamento/services/consumidor/codigoAcesso.ts`, HMAC + `timingSafeEqual`) — barato nos dois ramos, não
revisto aqui (A10).

Os limitadores dessas rotas não usam `store:` (memória do processo, `express-rate-limit` v7): não acrescentam ida ao
Redis em nenhum ramo.

**Achado de passagem (não é oráculo):** o login do assinante **não normaliza o e-mail** — `LoginInput`
(`packages/contracts/src/core/index.ts:210-213`) é `z.string().email()` sem `trim`/minúsculas, o serviço usa o valor
cru, e `User.email` não é `citext`. Todo outro caminho normaliza (cadastro, esqueci, reenvio, admin). Quem digita
"Fulano@Email.com" cai no ramo "inexistente". Depois desta spec isso não vaza nada pelo tempo (todos os ramos custam o
mesmo); é um defeito de usabilidade, com contrato e painel no meio. Vai ao roadmap como **#200**.

## Critérios de aceite

- **E1 — O caminho sem conta chama `bcrypt.compare` (espião), nos dois serviços e em cada ramo.** Unitário, com
  `vi.spyOn(bcrypt, "compare")`:
  - assinante: (i) inexistente ⇒ 1 chamada, segundo argumento = `await hashFicticio()`, e `tenant.findUnique` chamado
    com `TENANT_INEXISTENTE` (D2a); (ii) tenant suspenso ⇒ 1 chamada contra o `senhaHash` do usuário; (iii) tenant não
    encontrado ⇒ idem — **defensivo**: a relação é obrigatória com cascade, não é um ramo real de produção (A7); (iv)
    senha errada ⇒ 1 chamada; (v) **senha certa com tenant suspenso** ⇒ 1 chamada e 401; em todos, `user.findUnique`
    e `tenant.findUnique` uma vez cada;
  - admin: (i) inexistente ⇒ 1 chamada contra o fictício; (ii) inativo ⇒ 1 contra o hash do admin; (iii) senha errada
    ⇒ 1; (iv) **senha certa com admin inativo** ⇒ 1 chamada e 401, nenhum desafio emitido, nenhum `update`.
  - No ramo do fictício (os dois serviços): o hash comparado tem `bcrypt.getRounds(hash) === BCRYPT_CUSTO` e casa
    `^\$2[aby]\$10\$.{53}$` — o bcryptjs devolve `false` sem trabalho para hash de outro tamanho (G6). O custo das
    fixtures dos outros ramos não é asserção do código (A2); nos reais, vale o D4.
- **E2 — Resposta idêntica (HTTP).** `POST /auth/login` nos ramos inexistente / tenant suspenso / senha errada e
  `POST /admin/login` nos ramos inexistente / inativo / senha errada: mesmo status (401), mesmo corpo (byte a byte) e
  o mesmo conjunto de cabeçalhos com os mesmos valores, fora os que dependem da contagem do limitador
  (`RateLimit*`) e de data; nenhum `Set-Cookie`. As contas do teste usam hashes **reais de custo 10** (o
  `$2a$10$hashfalso…` de `admin.http.spec.ts:183` não tem 60 caracteres e o bcryptjs nem trabalha — A8).
- **E3 — Auditoria do admin inalterada.** Uma e só uma `auditoriaAdmin.create` por tentativa, `acao: "admin.login"`,
  `resultado: "recusado"`, com `adminId: null` no inexistente (CR1 da 0008) e o `id` no inativo e na senha errada; o
  e-mail normalizado e o IP como hoje.
- **E4 — O hash fictício.** `bcrypt.getRounds(await hashFicticio()) === BCRYPT_CUSTO`; formato `^\$2[aby]\$10\$.{53}$`;
  duas chamadas devolvem a mesma string e `bcrypt.hash` roda uma vez (memoizado); `bcrypt.compare` de `""`, de uma senha
  qualquer e de uma senha longa contra ele dá `false`; uma rejeição da geração não fica memorizada.
- **E5 — Preaquecido no boot.** `server.ts` chama `preaquecerHashFicticio()` (gate textual).
- **E6 — Gate `core/auth/senhaSemOraculo.gate.spec.ts`**, sobre o código **sem comentários** (`semComentarios`, molde
  de `senhaAlterada.gate.spec.ts:46` — A4). (i) Em `AutenticarAssinanteService.ts` e `AutenticarAdminService.ts`:
  exatamente um `bcrypt.compare(`, cujo segundo argumento contém `?? ficticio`; a **chamada** `await hashFicticio()`
  vem antes do primeiro `findUnique(`; entre ela e o `compare`, nenhum `if`, `throw`, `return`, `?.then`, e os únicos
  `await` são o do `hashFicticio()` e os de `findUnique(` (G4); nenhum `include:` no assinante (D2a); todo `throw
  credenciaisInvalidas` vem depois do `compare`. (ii) Todo `bcrypt.hash(`/`hashSync(` fora de `*.spec.ts` em `src/`
  tem `BCRYPT_CUSTO` como segundo argumento; `shared/infra/cripto/senha.ts` é o **único** arquivo de `src/` que declara
  `BCRYPT_CUSTO`, e todo outro que o usa o importa de lá (A3); todo import de `bcryptjs` em `src/` (fora de spec) é
  `import bcrypt from "bcryptjs"` — um `import { hash }` escaparia da (ii) (A6). (iii) `scripts/admin.ts` declara `BCRYPT_CUSTO = <n>` e `prisma/seed.ts` chama `bcrypt.hash(…, <n>)`
  com `<n>` igual à constante. (iv) `senha.ts` não passa string literal a `bcrypt.hash` (a senha fictícia vem de
  `randomBytes`).
- **E7 — Nada afrouxa.** Verdes sem mudar asserção: `limitadoresAnonimos.gate/http`, `senhaAlterada.gate`,
  `admin/routes.gate`, `cadastroPendente.gate`, `cadastroPendente.tomada.http`, `publicRoutes.gate`, travas, ocupação,
  `pagamentoWriters`, workers, desligamento, `commandTimeout`, `notificacoesPosCommit`, `admin.http`, `onboarding.http`,
  `senha.http`, `trocaSenha.http`. Os testes atuais de `AutenticarAssinanteService.spec.ts` continuam passando (o de
  "tenant suspenso" passa a afirmar também a chamada ao `compare`). **Fixture pode mudar, asserção não:** os fakes do
  Prisma dos testes HTTP que passam pelo `/auth/login` devolvem hoje o usuário com o tenant embutido; com o D2a eles
  ganham `tenant.findUnique` (e o fake do `user.findUnique` deixa de precisar do `include`).
- **E8 — Medição real, fora da suíte.** O mesmo script de medição desta spec (serviços reais contra o Postgres local,
  dentro de uma transação desfeita no fim — não grava nada), rodado depois do conserto. O script **não é commitado**
  (fica no scratchpad: em `scripts/` ele cria `platformAdmin` e cairia nas listas fechadas dos gates); o código vai
  transcrito nas notas de implementação junto com os números (A9): os três ramos de cada login com medianas a menos de ~2 ms uma da outra. Nenhum teste de
  tempo na CI.

## Invariantes

- **Isolamento por tenant:** inalterado. O login do assinante continua resolvendo o tenant pela conta do e-mail (único
  global) e o token leva o `tenantId` do servidor. O hash fictício não pertence a tenant nenhum e nunca vira sessão.
- **Entitlement:** não se aplica (login é rota de conta, fora do portão, como hoje).
- **Superfície pública endurecida:** é o objeto da spec — fecha um oráculo de enumeração em duas rotas anônimas.
  Nenhum teto muda: `authRateLimiter`/`…Agregado` (10/40 por 15 min), `adminLoginRateLimiter`/`…Agregado` (5/20 por 15
  min), pares /64 + /56 da 0026, bloqueio por conta do segundo fator (0022). Nenhuma rota anônima nova; a lista
  fechada do `limitadoresAnonimos.gate` não muda. Validação zod inalterada.

## Impacto por app

- **api:** `shared/infra/cripto/senha.ts` (novo), os dois serviços de login, `server.ts` (preaquecer), três serviços
  passam a importar `BCRYPT_CUSTO`, testes e o gate novo.
- **painel / agendar / admin / contracts:** nada.

## Contratos de API envolvidos

Nenhum muda. `POST /auth/login` e `POST /admin/login` respondem exatamente o que respondem hoje em todo desfecho.

## Notificações

Nenhuma.

## Fora do escopo

- #189 (D7). Os sinais do esqueci-senha e do reenvio (D8, #198/#199). Normalização do e-mail no login (#200). Trocar
  `bcryptjs` por `bcrypt` nativo ou mudar o custo. Bloqueio por conta no passo da senha do admin.

## Resíduos (vão ao roadmap, seção AX)

- **#198 — `POST /auth/senha/esquecida`: +1,2 a +3,1 ms com conta** (D8). Conserto: levar a leitura do token e o
  `upsert` para depois da resposta, junto do envio.
- **#199 — `POST /onboarding/reenviar`: +1,5 ms com pendente elegível** (D8). Conserto: levar a rotação para depois da
  resposta (o desfazer já está lá).
- **#200 — Login do assinante não normaliza o e-mail** (achado de passagem). `trim` + minúsculas no `LoginInput` ou no
  serviço; conferir o painel.
- (Regra, não item) Mudar `BCRYPT_CUSTO` pede spec com rehash no login (D4).
