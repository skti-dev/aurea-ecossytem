# [0022] CORS por origem e bloqueio do segundo fator inteiro

- Status: concluída (aprovada em 2026-10-05, condicionada ao GO do guard — rodada 2: GO com ajustes; testada no browser pelo Augusto e mergeada em `staging` em 2026-10-05)
- Tipo: correção
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui  (+ docs/comentários do `apps/admin`)

> Itens **#54** 🔴 e **#55** do roadmap (seção M) — o "bloco 2" de segurança da área
> administrativa. Os dois são lacunas herdadas da **0008** e encontradas na **0010** (achado **A4**
> do `invariantes-guard` e critique). Branch `feat/0022-cors-por-origem-e-bloqueio-do-segundo-fator`,
> saindo de `staging`.
>
> ⚠️ **Não toca** na lista fechada de cinco leituras cross-tenant nem no
> `core/admin/routes.gate.spec.ts`. Nenhuma rota nasce, nenhuma rota muda de forma.
>
> **Rodada 2** (2026-10-05): revisada após o `invariantes-guard` dar **NO-GO** na invariante 3
> (achado A1 — corrida no contador) e o `critique` dar **GO com ajustes**. Ver D2b, D3, D4, D8.

## Problema / motivação

### #54 — o direito de mandar cookie foi dado a quem não precisa dele

`apps/api/src/app.ts:27` é `cors({ origin: env.CORS_ORIGINS, credentials: true, maxAge: 86400 })`.
O `credentials: true` vale para **toda** origem da whitelist. Quando a origem do admin
(`http://localhost:5175`, `https://seabratech-admin.exemplo.dev`) entrou no `CORS_ORIGINS`, ela
**herdou o direito de fazer requisições com o cookie de sessão do lojista** e ler a resposta.

O admin não usa cookie nenhum — a sessão dele é bearer em memória (decisão **D1** da 0008). O
direito herdado só serve a um atacante: um script na origem do admin (XSS, dependência
comprometida) faria `fetch(api, { credentials: "include" })` e operaria a conta do lojista logado
no painel do mesmo navegador. Hoje quem segura isso é **uma regra de texto** no
`apps/admin/CLAUDE.md` (regra 2). O `withCredentials: false` do axios do admin não fecha nada: é
opção do cliente; quem concede é o navegador, a partir do header que a api devolve.

### #55 — o contador por conta só conta numa das três portas

O bloqueio por conta (`falhasTotp` + `bloqueadoAte`, decisão **D9** da 0008) é o que fecha o
segundo fator — o rate-limit por IP é custo, não defesa. As três rotas de desafio
(`/admin/login/totp`, `/admin/totp/ativar`, `/admin/login/recuperacao`) **leem** `estaBloqueado`,
mas só `ConcluirLoginAdminService` **escreve** o contador. Errar o código na ativação do TOTP, ou
queimar tentativas de código de recuperação, não bloqueia nada.

## Decisões

| # | Pergunta | Decisão |
|---|----------|---------|
| D1 | Como a api sabe qual origem é do admin? | **Env própria `CORS_ORIGINS_ADMIN`** (default **vazio**). `CORS_ORIGINS` passa a significar "origens **com credenciais**" (painel + agendar) |
| D2 | O que a origem do admin recebe? | CORS **sem** `Access-Control-Allow-Credentials`, e **só em `/admin` e `/admin/*`** |
| D2b | E as origens de `CORS_ORIGINS` em `/admin`? | **Nenhum CORS** (ajuste A3). `/admin` é exclusivo de `CORS_ORIGINS_ADMIN` — configuração velha **quebra o login do admin** em vez de manter credenciais em silêncio |
| D3 | Origem nas duas listas, `*`, `null` ou não canônica? | A api **não sobe** (validação do `env.ts`): cada entrada tem de satisfazer `new URL(o).origin === o` (ajuste A2/CR5) |
| D4 | Um middleware ou dois? | **Um**, com opções por requisição (`cors(delegate)`), num arquivo próprio testável. Sempre emite `Vary: Origin` (A4/CR2) e responde `204` sem CORS ao preflight recusado — como hoje (CR1) |
| D5 | Quais rotas contam falha no segundo fator? | **As três**, no **mesmo** contador, pelas **mesmas** funções |
| D6 | O que conta como falha? | Toda tentativa que **chega a conferir** um código. Estado inválido (segredo ausente) **não** conta |
| D7 | Rate-limit por IP | **Inalterado** — mesmo `adminDesafioRateLimiter` (10/15 min, compartilhado pelas três rotas) |
| D8 | Como o contador resiste a palpites **concorrentes**? | **Reserva antes de conferir** (ajuste A1): um `updateMany` condicional (`falhasTotp < 5` e sem bloqueio vigente) incrementa **antes** do código ser avaliado; sem linha atualizada, recusa sem conferir. Sucesso zera |

### D1. Por que uma env nova, e não "tudo que não é painel"

A api não conhece as URLs dos apps; quem conhece é o `.env`. Inferir "admin" por porta ou
subdomínio seria frágil e silencioso. Duas listas explícitas tornam a intenção legível no próprio
`.env`: `CORS_ORIGINS` = quem manda cookie; `CORS_ORIGINS_ADMIN` = quem fala com `/admin` sem
cookie. Default de `CORS_ORIGINS_ADMIN`: **vazio** — produção sem admin não abre nem
`localhost:5175` (CR4); o dev local configura nos `.env*.example`.

**Configuração velha falha alto (D2b):** se a origem do admin ficar só em `CORS_ORIGINS`, ela
continua com credenciais em `/auth/*` e `/modules/*` — mas **não recebe CORS em `/admin`**, então o
login do admin quebra na hora e o erro aponta para o `.env`. D3 pega o caso de estar nas duas
listas. Os `.env` locais do Augusto são migrados nesta entrega (`.env.dev` **primeiro** — o
env-switch copia ele por cima do `.env`).

### D2. Por que restringir também o caminho

O app admin só chama `/admin/*` (`apps/admin/src/lib/rotasAdmin.ts` + `api/*.ts`). Dar CORS à origem
do admin em `/auth/*` ou `/modules/*` — mesmo sem credenciais — não serve a nenhum uso, e é
superfície. Fora de `/admin`, a origem do admin é tratada como **origem desconhecida**: nenhum
header CORS. E no sentido inverso (D2b), nenhum app de `CORS_ORIGINS` chama `/admin`.

### D3. Por que derrubar o boot

Origem nas duas listas é contradição: o resultado dependeria da ordem dos `if`. `*` com
credenciais é recusado pelo navegador de qualquer jeito, e `*` sem credenciais abriria `/admin`
para qualquer site. E a comparação é **por string**: `https://x.dev/` (barra final), `HTTPS://x.dev`
ou `https://x.dev:443` nunca casam com o header `Origin` que o navegador manda — e escapariam da
checagem de sobreposição. Exigir a forma canônica (`new URL(o).origin === o`) fecha as duas
coisas; `null` (origem opaca de sandbox/`file:`) é recusado por não ser URL de origem; e só `http:`/`https:` são aceitos.

### D6. O que **não** conta

- `AtivarTotpAdminService` sem `totpSecretCifrado`: não é palpite, é estado (a pessoa recomeça o
  login e um segredo novo nasce). A resposta não depende do código enviado, então não há oráculo.
  (A conferência do segredo vem **antes** da reserva.)
- Desafio inválido/expirado: não há conta resolvida para contar.
- Conta já bloqueada: recusa antes de qualquer conferência (comportamento atual, mantido).

Sucesso em **qualquer** das três zera o contador (comportamento atual das três, mantido).

⚠️ `/admin/totp/ativar` aceita conta **já ativada** (não confere `totpAtivadoEm`) — hoje isso é um
oráculo de TOTP **sem contador** (CR8). Com a 0022 ele passa a contar; não se muda o comportamento
de reativação (é o caminho de quem perdeu o aparelho, descrito no `UsarCodigoRecuperacaoService`).

### D8. Por que reservar, e não contar depois (achado A1 do `invariantes-guard`)

Hoje as três rotas leem `bloqueadoAte` **antes** do palpite e contam **depois**. Quem tem a senha
reusa o mesmo `desafioToken` (5 min) e dispara dezenas de palpites ao mesmo tempo, de vários IPs:
todos leem "sem bloqueio" e todos são avaliados. Pior: o palpite certo grava `bloqueadoAte: null`
e desfaz o bloqueio que os errados acabaram de aplicar. O teto de 5 vira decorativo exatamente no
cenário que ele existe para fechar.

Com a reserva, o banco serializa: o `UPDATE ... WHERE falhasTotp < 5` é reavaliado sob trava de
linha, então **no máximo 5** tentativas por janela chegam a conferir um código, não importa a
concorrência. A reserva conta como falha até prova em contrário; o sucesso zera. A tentativa que
reservou e **errou** aplica o bloqueio se o contador chegou ao teto (`updateMany` condicional —
só uma requisição audita `admin.bloqueado`). Se uma reserva morrer no meio (queda do processo) e o
contador ficar no teto sem `bloqueadoAte`, a próxima recusa **aplica** o bloqueio — o contador
nunca fica preso para sempre.

Efeito aceito: um duplo clique com o mesmo código de recuperação gasta 2 reservas (quem perde a
corrida pelo `deleteMany` conta 1 falha).

## Resultado esperado (critérios de aceite)

**#54**
1. Preflight de `/admin/login` vindo da origem do admin responde `Access-Control-Allow-Origin`
   igual à origem e **sem** `Access-Control-Allow-Credentials`.
2. Requisição real (não-preflight) da origem do admin a `/admin/*`: idem.
3. Preflight de rota do painel (`/auth/me`, `/modules/agendamento/config`) e do agendar
   (`/public/...`) vindo das origens de `CORS_ORIGINS`: continua com
   `Access-Control-Allow-Credentials: true` e a origem refletida.
4. Origem do admin fora de `/admin` (`/auth/me`): **nenhum** header CORS.
5. Origem desconhecida: nenhum header CORS, em qualquer rota; o preflight dela recebe `204` (como
   hoje), sem CORS.
6. `/admin/*` vindo de origem de `CORS_ORIGINS` (painel/agendar): **nenhum** header CORS (D2b).
7. Env com origem nas duas listas, `*`, `null` ou não canônica (barra final, caminho, maiúscula,
   porta default): `env.ts` lança no parse.
8. `Vary: Origin` presente em **todas** as respostas, com ou sem CORS.

**#55**
9. Toda tentativa que chega a conferir um código, nas três rotas, **reserva** antes uma falha com
   `updateMany` condicional (`falhasTotp < 5` e sem bloqueio vigente).
10. Reserva negada ⇒ `429 ADMIN_BLOQUEADO` **sem** conferir o código (nem decifrar o segredo, nem
    tocar em `codigoRecuperacaoAdmin`); se o contador estiver no teto sem `bloqueadoAte`, o bloqueio
    é aplicado ali.
11. Código errado no teto ⇒ bloqueio de 15 min aplicado por `updateMany` condicional, e
    `admin.bloqueado` auditado **uma** vez.
12. Falhas **misturadas** contam no mesmo contador (mesmas funções, mesmo campo).
13. Conta bloqueada por falhas na ativação/recuperação recusa o **login por TOTP** com `429`.
14. Com 10 palpites **concorrentes** (o teto do rate-limit por IP) sobre o mesmo desafio, no máximo 5 chegam a conferir o código
    (teste com o `updateMany` simulando a condição atômica).
15. Ativação em conta já ativada também conta (CR8).
16. O `adminDesafioRateLimiter` continua: 10 por IP/15 min, **compartilhado** pelas três rotas;
    a 11ª requisição dá `429 RATE_LIMITED`.

## Escopo

- **Dentro:** middleware de CORS por origem; env `CORS_ORIGINS_ADMIN` com validação; migração dos
  `.env*` e docs; reserva + registro de falha num lugar só; as três rotas usando; testes HTTP;
  correção de **comentários** que ficam falsos (`apps/admin/src/lib/api.ts`,
  `apps/admin/src/guardas.gate.spec.ts`, `modules/agendamento/http/exigeJson.ts` — só texto, CR6).
- **Fora:** #53 (reuso de TOTP na janela); mudar limites (5 falhas / 15 min / 10 por IP); trilha
  de cada falha individual (hoje só o bloqueio é auditado — mantido); qualquer mudança de código no
  app admin; CSRF de requisições simples (ver Riscos — vira item novo de roadmap).

## Invariantes

- **Isolamento por tenant:** sem dado de tenant novo. O contador é por `PlatformAdmin` (conta de
  plataforma, sem `tenantId` por definição — exceção da 0008, **não ampliada**). A lista fechada
  de cinco leituras e o `routes.gate.spec.ts` ficam intocados.
- **Entitlement:** não se aplica (nenhum recurso de módulo).
- **Superfície:** #54 **reduz** a superfície que recebe credenciais de três origens para duas e a
  do admin a um prefixo exclusivo. #55 fecha o anti-abuso por conta nas três rotas de desafio,
  inclusive sob concorrência. Rate-limit e zod inalterados.

## Impacto por app

- **api:** `shared/http/cors.ts` (novo), `app.ts`, `env.ts`, `vitest.config.ts`,
  `core/admin/services/auth/*` (3 serviços + `contaDoDesafio.ts`), testes, `.env*.example`.
- **admin:** `CLAUDE.md` (regra 2 vira defesa em profundidade) + dois comentários.
- **painel / agendar / contracts:** nada.

## Contratos de API envolvidos

Nenhum muda. Mesmos corpos e códigos de erro (`CODIGO_INVALIDO` 401, `ADMIN_BLOQUEADO` 429,
`RATE_LIMITED` 429).

## Notificações

Nenhuma.

## Riscos / questões em aberto

- **Requisições simples ainda levam o cookie (CSRF same-site, pré-existente).** CORS controla
  **ler** a resposta e **liberar** requisições com preflight; um `fetch` simples com
  `credentials: "include"` da origem do admin ainda sai com o cookie (o navegador só bloqueia a
  leitura). E as mitigações não cobrem tudo (achado A5): `X-Sessao-Esperada` ausente é aceito
  (`ensureAuthenticated.ts`), `exigeJson` só existe no agendamento público, e há `POST` sem corpo
  (`reservas/:id/cancelar`, `reembolso-manual`, `logout`). O problema **não nasce** na 0022 e vale
  para qualquer subdomínio de `*.exemplo.dev` — vira **item novo do roadmap** (CSRF de requisição
  simples nas rotas com cookie).
- **Origem do admin esquecida em `CORS_ORIGINS` que ninguém usa** (ex.: a do túnel, quando se testa só local) mantém credenciais fora de `/admin` em silêncio até alguém logar por ela. Mitigado pelos `.env` migrados e pelo README.
- **Cache de preflight (A6).** Um preflight cacheado antes do deploy dispensa novo preflight por até
  24 h naquele navegador; a **leitura** continua barrada pela ausência do ACAC na resposta real.
- **Ativação bloqueada** trava o primeiro acesso por 15 min após 5 erros. Aceitável — o README já
  documenta o destravamento em dev.
- **Rollback:** reverter os commits volta ao cors global — e exige devolver as origens do admin a
  `CORS_ORIGINS`, senão o login do admin para por CORS. `CORS_ORIGINS_ADMIN` sobrando no `.env` é
  ignorada pelo zod.
