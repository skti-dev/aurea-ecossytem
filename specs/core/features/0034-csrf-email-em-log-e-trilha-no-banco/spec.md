# [0034] Segurança da Trilha 1a — CSRF por cabeçalho próprio, e-mail em log recusado em produção e trilha imutável no banco

- Status: concluída (mergeada em `staging` em 2026-10-11; testada no browser em 2026-10-10 — aprovada pelo Augusto em 2026-10-10, escopo inteiro, #158, #111 e #50 com triggers; critique GO com ajustes, guard GO/GO/GO com ajustes, incorporados)
- Tipo: correção (segurança)
- Eixo: core
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui

> Fatia **1a** da Trilha 1 do roadmap ("Próximo passo", decidido em 2026-10-10): itens **#158**, **#111** e **#50**.
> Número: `specs/core/features` termina na `0033`, e nenhuma branch aberta tem `specs/core/features/0034*` (as
> `fix/0034-…` existentes são do eixo `agendamento`). **Regra do congelamento:** achado de validador abaixo de
> severidade média vai para "Riscos aceitos" abaixo — não vira item novo no roadmap.
> Uma migration (só triggers, sem mudança de modelo), uma constante no contrato, nenhuma rota nova, nenhuma
> dependência nova.

## Eixo: por que core

Os três itens são da plataforma: a cadeia de middlewares do `app.ts` e o cookie de sessão (#158), a validação de
ambiente e o canal de notificação (#111), a trilha da área administrativa e o histórico do nome (#50). O módulo de
agendamento só é tocado como consumidor da regra global (rotas dele passam pelo mesmo filtro; nada muda no router).

## Problema / motivação

### #158 — CSRF de requisição simples

O CORS da `core/0022` só decide quem **lê** a resposta e quem passa no **preflight**. Uma requisição *simples*
(`<form>` ou `fetch` sem header próprio, com `text/plain`, `multipart/form-data` ou sem corpo) não tem preflight: de
qualquer página do mesmo site (`*.exemplo.dev`, cookie `SameSite=Lax`) ela sai **com o cookie** do lojista ou do
consumidor e a api executa. Mitigações de hoje e onde elas não alcançam:

- O `express.json()` (`app.ts`) ignora corpo que não é `application/json` e deixa `req.body = {}`. Rotas cujo zod
  exige campos recusam (400) — mas **não** as que não leem corpo, ou leem `{}` estrito:
  - `POST /auth/logout` (fora do `ensureAuthenticated`; derruba a sessão);
  - `POST /assinatura/portal`;
  - `POST /modules/agendamento/reservas/:reservaId/cancelar` (**cancela reserva de cliente**);
  - `POST /modules/agendamento/pagamentos/sessoes/:sessaoId/reembolso-manual` (`{}` estrito);
  - `POST /recebimentos/cadastro` (`{}` estrito);
  - `DELETE /modules/agendamento/tipos/:id`, `DELETE …/bloqueios/:id`, `DELETE …/personalizacao/imagem/:tipo`;
  - `POST …/personalizacao/imagem` é `multipart/form-data` — tipo "simples" por definição; um `<form enctype>`
    troca o logo do estabelecimento.
- O `exigeJson` (`modules/agendamento/http/exigeJson.ts`) só está em `POST /consumidor/{codigo,entrar,sair}`.
- O `x-aurea-sessao` (core/0018) **ausente é aceito** de propósito (abas antigas, bearer) — então não serve de
  prova de origem.

### #111 — o `LogCanal` imprime código e links

Com `EMAIL_TRANSPORTE` ausente o padrão é `log` (`env.ts:97`), e o `LogCanal` escreve o corpo do e-mail no log:
código de acesso do consumidor, link de redefinição de senha, link de confirmação de cadastro. Em produção, isso
transforma o log em credencial. Hoje o `server.ts:31` só **avisa** (0006). O `ethereal` tem o mesmo defeito por
outro caminho: o `EmailCanal` loga a URL de preview, que abre o e-mail inteiro — e não entrega nada ao destinatário.

### #50 — append-only só pelo código

`AuditoriaAdmin` (0008) e `HistoricoNomeEstabelecimento` (0016) são append-only por construção de código (serviço
que só expõe `create`) e por gates de texto (`core/admin/routes.gate.spec.ts`, `core/tenants/estabelecimento.gate.spec.ts`).
O banco aceita `UPDATE`, `DELETE` e `TRUNCATE` de qualquer conexão do app. O projeto tem **uma** `DATABASE_URL`, com
direitos de dono, usada pelo app **e** pelas migrations.

## Decisões

### D1 (#158) — cabeçalho próprio, não `application/json`

| Critério | Exigir `application/json` | Exigir cabeçalho próprio (`x-aurea-cliente`) |
|---|---|---|
| POST/DELETE sem corpo (logout, cancelar, três DELETEs) | **recusa** (o `type-is` devolve `null` sem corpo) — obriga mudar o cliente para mandar `{}` em todo lugar | passa (o header vai em toda requisição) |
| Upload `multipart` da imagem | **impossível** — não pode ser JSON; precisaria de exceção | passa |
| Força preflight | sim | sim (header fora da lista "safelisted" do Fetch) |
| Mudança no cliente | toda chamada sem corpo | **um** header padrão no `axios.create` do painel e do agendar |

**Escolha: cabeçalho próprio.** `x-aurea-cliente: 1`, nome no `@aurea/contracts` (como o `HEADER_SESSAO_ESPERADA`, e
pelo mesmo motivo: nome escrito diferente nos dois lados seria uma divergência silenciosa).

### D2 (#158) — onde e quando a regra vale

- **Um middleware global** no `app.ts` (`exigeCabecalhoProprio`), montado **depois** dos dois webhooks e do CORS e
  **antes** do `express.json()` e do `routes` — a posição cobre toda rota presente e futura, sem lista por router.
  É o "gate de stack": um teste lê `app._router.stack` e prende a posição.
- **Vale quando:** método não seguro (`POST`, `PUT`, `PATCH`, `DELETE` — tudo que não é `GET`/`HEAD`/`OPTIONS`)
  **e** a requisição traz **qualquer** header `Cookie`. Sem o `x-aurea-cliente` ⇒ `403`
  `REQUISICAO_SEM_CABECALHO`, antes de parsear o corpo e antes de qualquer autenticação.
- **Por que "qualquer cookie" e não a lista dos nossos:** um cookie novo (de sessão ou não) nasceria protegido sem
  ninguém lembrar de atualizar uma lista. Os únicos clientes que mandam cookie para a api são o painel e o agendar,
  e os dois passam a mandar o header sempre.
- **Por que não exigir de quem não tem cookie:** sem cookie não há credencial ambiente para sequestrar. As rotas
  anônimas que **criam** sessão (`/auth/login`, `/onboarding/confirmar`, `/consumidor/entrar`) exigem corpo JSON
  com campos — uma requisição simples chega com `{}` e cai no zod (400) ou no `exigeJson` (415). O bearer (testes,
  integrações) e o admin (bearer em memória, `withCredentials:false`) não mandam cookie e seguem como hoje.
- Os webhooks do Stripe são montados **antes** e terminam a resposta — não passam pelo filtro (e não mandam cookie).
- O `x-aurea-sessao` ausente continua aceito: o papel dele é a sessão trocada entre abas (0018), não a origem.

### D3 (#111) — produção só com `ses`, derrubando o boot

No `superRefine` do `schemaEnv`: `NODE_ENV=production` com `EMAIL_TRANSPORTE` diferente de `ses` (inclusive
ausente, que vira `log`) é **erro de validação** — a api não sobe, com mensagem que diz o que configurar. O aviso
do `server.ts` sai (vira código morto). Em `development`/`test` nada muda: `log` e `ethereal` seguem livres.

O comentário do `NODE_ENV` em `env.ts` ("nunca para mudar regra de negócio") continua verdadeiro: isto é regra de
**configuração**, não de negócio. Não se usa `COOKIE_SECURE=true` como segundo sinal de produção: o túnel HTTPS do
dev liga o `COOKIE_SECURE` com `ethereal`/`log` de propósito (guard A3 — ver R-2).

### D4 (#50) — triggers no banco agora; o segundo papel quando houver deploy

| Opção | O que fecha | Custo agora |
|---|---|---|
| **A. Segundo papel de Postgres** (`aurea_app` sem `UPDATE/DELETE/TRUNCATE` nas duas tabelas; o dono só nas migrations) | tudo que passa pela conexão do app, inclusive quem tem a `DATABASE_URL` do app | duas URLs (`DATABASE_URL` do app + uma de migração), `GRANT` em toda tabela, `ALTER DEFAULT PRIVILEGES` para as tabelas futuras, ajuste do `docker-compose`, dos `.env*`, dos worktrees, do `scripts/admin.ts` e do seed. O deploy ainda é "a definir" (`context-map.md` §7): seria desenhar privilégio de infra sem saber onde ela roda |
| **B. Triggers `BEFORE UPDATE OR DELETE` (por linha) e `BEFORE TRUNCATE` (por instrução) que lançam erro** | todo `UPDATE`/`DELETE`/`TRUNCATE` vindo do app, do Prisma, de SQL cru, do `psql` de operação e de qualquer script — sem precisar acertar uma lista no código | uma migration |
| C. Só declarar | nada | zero |

**Escolha: B agora, A registrada.** O trigger move a garantia do código para o banco contra **todo** caminho de
escrita do app — o que o #50 pede. Ele **não** resiste a quem tem a credencial de dono: `DROP TRIGGER` ou
`ALTER TABLE … DISABLE TRIGGER` desligam (o `session_replication_role` exige superusuário). Fechar isso é a opção A,
que só faz sentido junto com o deploy: fica como **risco aceito R-50** abaixo, com o gatilho de volta explícito
(definição do deploy / checklist do #118). As duas tabelas entram juntas — a do histórico tem a mesma ressalva
escrita no `schema.prisma`.

## Resultado esperado (critérios de aceite)

### CSRF (#158)
1. `POST`/`PUT`/`PATCH`/`DELETE` com header `Cookie` (qualquer valor) e **sem** `x-aurea-cliente` ⇒ `403
   { code: "REQUISICAO_SEM_CABECALHO" }`, sem chegar à autenticação nem ao serviço — provado por HTTP em:
   `POST /auth/logout`, `POST /modules/agendamento/reservas/:id/cancelar`,
   `POST …/pagamentos/sessoes/:id/reembolso-manual`, `DELETE …/bloqueios/:id`, `POST …/personalizacao/imagem`
   (multipart), `PUT /estabelecimento/nome` (`text/plain`), `POST …/public/:slug/consumidor/sair` e
   `POST /assinatura/portal`.
2. Os mesmos pedidos **com** `x-aurea-cliente: 1` seguem o caminho de hoje (o teste confere que não é `403` deste
   filtro).
3. Sem `Cookie`, nada muda: anônimas, bearer e admin respondem como hoje (testes existentes verdes sem mudar).
4. `GET`, `HEAD` e `OPTIONS` com cookie e sem o header passam (o preflight do CORS continua respondendo).
5. Gate de stack (`shared/http/requisicaoPropria.gate.spec.ts`): no `createApp()`, `exigeCabecalhoProprio` aparece
   **uma** vez na pilha do app, depois do `corsPorOrigem` e dos dois webhooks, antes do `jsonParser` e do router
   `routes`; e nenhuma camada antes dele, fora uma lista fechada (as de infraestrutura e os dois webhooks), serve
   rota.
6. Painel e agendar mandam `x-aurea-cliente: 1` em **toda** requisição à api (default do `axios.create`), travado
   por teste em cada app.
7. Os testes HTTP que autenticam por cookie passam a mandar o header pelo caminho normal (helper), e cada um dos
   arquivos tocados continua verde.

### E-mail em produção (#111)
8. `schemaEnv` com `NODE_ENV=production` e `EMAIL_TRANSPORTE` ausente, `log` ou `ethereal` ⇒ falha de validação
   com mensagem citando `EMAIL_TRANSPORTE=ses`; com `ses` ⇒ passa; `development`/`test` com `log` ⇒ passa.
9. O aviso do `server.ts` sai; `.env.prod.example` traz `NODE_ENV=production`.

### Trilha no banco (#50)
10. Migration com uma função `aurea_recusa_alteracao_append_only()` e, em `auditoria_admin` e
    `historico_nome_estabelecimento`, triggers `BEFORE UPDATE OR DELETE … FOR EACH ROW` e `BEFORE TRUNCATE … FOR EACH
    STATEMENT` que lançam erro com o nome da tabela.
11. Aplicada no Postgres local: `INSERT` passa; `UPDATE`, `DELETE` e `TRUNCATE` (dentro de `BEGIN … ROLLBACK`) são
    recusados — conferido e registrado no fechamento.
12. Gate de texto lê a migration e prende os quatro triggers (as duas tabelas, os dois tipos).
13. `invariantes.md`, o docblock do `RegistrarAuditoriaService` e o comentário do `schema.prisma` deixam de dizer
    "garantia de código, não de banco" e passam a dizer exatamente o que o banco garante e o que não (R-50).

## Escopo

- **Dentro:** o middleware global e o gate; a constante e o código de erro no contrato; o header nos dois
  clientes; o ajuste dos testes HTTP por cookie; a regra do `schemaEnv` e a remoção do aviso; a migration dos
  triggers e o gate dela; docs (`invariantes.md`, roadmap #158/#111/#50, comentários).
- **Fora:** segundo papel de Postgres (R-50); token CSRF por sessão (o header próprio + CORS por origem bastam —
  ver R-1); mandar o `x-aurea-sessao` sempre; mexer no `exigeJson`; o admin (sem cookie); tratamento de UI
  específico para o `403` (o painel já mostra o erro genérico).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nada muda na resolução do tenant. O filtro global **só recusa** e roda antes de
  qualquer leitura de sessão; não escolhe usuário nem tenant. Os triggers não leem dado de tenant.
- **Entitlement:** nada muda. O filtro vem antes do `ensureAuthenticated → withTenant → ensureEntitlement`, como o
  CORS; uma recusa dele nunca libera recurso.
- **Superfície:** as duas. Na privada, fecha o CSRF por cookie. Na pública, o cookie do consumidor (0023) fica sob
  a mesma regra; rotas anônimas sem cookie não mudam (rate-limit, zod e `exigeJson` intactos). O `403` não revela
  nada (mesma resposta para qualquer rota e qualquer cookie, válido ou não).

## Impacto por app

- **contracts:** `HEADER_REQUISICAO_PROPRIA = "x-aurea-cliente"` e `CODIGO_REQUISICAO_SEM_CABECALHO` em
  `src/core/` (exportados no índice).
- **api:** `shared/http/middlewares/exigeCabecalhoProprio.ts` (novo) e a montagem no `app.ts`; gate + HTTP spec;
  helper de teste para cookie; `env.ts` (superRefine) + spec; `server.ts` sem o aviso; migration dos triggers +
  gate; comentários.
- **painel:** header padrão no `axios.create` (`src/lib/api.ts`) + teste.
- **agendar:** header padrão no `axios.create` (`src/lib/api.ts`) + teste.

## Contratos de API envolvidos

Nenhuma rota nova nem schema de corpo novo. Novo requisito transversal: header `x-aurea-cliente` em mutação com
cookie; nova resposta `403 REQUISICAO_SEM_CABECALHO`.

## Notificações (WhatsApp / e-mail)

Nenhuma mudança de conteúdo. Em produção, só `ses` sobe.

## Riscos / questões em aberto

- **R-50 (aceito, gatilho declarado).** Os triggers não resistem à credencial de dono (`DROP`/`DISABLE TRIGGER`).
  O segundo papel (`REVOKE UPDATE, DELETE, TRUNCATE` no papel do app; dono só nas migrations) volta quando o deploy
  for definido — entra no checklist de deploy do #118 (fatia 1c). Até lá, "imutável" no código e nas docs vem com
  esta frase do lado.
- **R-1 (aceito).** A defesa depende do CORS por origem (`CORS_ORIGINS` sem origem controlável por terceiro). Uma
  origem da lista comprometida (XSS no painel/agendar) manda o header — isso é XSS, não CSRF, e nenhum token CSRF
  resolveria.
- **R-2 (aceito).** `NODE_ENV` esquecido em produção vira `development` (padrão do `env.ts`) e o `log` volta a ser
  aceito. Mitigação: `.env.prod.example` com `NODE_ENV=production`; o checklist de deploy (#118) confere. O
  `COOKIE_SECURE=true` não serve de segundo sinal (o túnel do dev o liga).
- **R-3 (aceito).** Aba do painel **ou do agendar** aberta antes do deploy (bundle antigo, sem o header) recebe
  `403` nas mutações até recarregar — no agendar, também nas mutações anônimas se houver qualquer cookie no domínio
  da api (ex.: de Cloudflare). Sem cliente em produção hoje; ordem de deploy: clientes antes da api.
- **R-5 (aceito).** Todo cliente de navegador novo que fale com a api com cookie precisa mandar o header (pelo
  `HEADER_REQUISICAO_PROPRIA` do contrato) — dito no `CLAUDE.md` da api e no `invariantes.md`.
- **R-6 (aceito).** O trigger também recusa backfill, correção ou anonimização futura das duas tabelas: quem precisar
  (ex.: LGPD, #109) faz por migration que desliga e religa o trigger à vista, mudando o gate do T12.
- **R-7 (aceito, pré-existente).** Login-CSRF por *cookie tossing*: JS num subdomínio irmão grava um `aurea.token`
  com a sessão de quem ataca. Vítima já logada recebe `409 SESSAO_DIVERGENTE` (0018). O fechamento seria o prefixo
  `__Host-` no cookie — fora desta fatia.
- **R-8 (aceito).** O conteúdo dos e-mails (com códigos e links) fica no Redis da fila do BullMQ por até 1 h
  (concluído) / 24 h (falho). Não é log; fora do escopo do #111.
- **R-4 (aceito).** `GET`s continuam fora do filtro; alguns releem estado externo e gravam (ex.: `GET /recebimentos`
  relê a conta no Stripe; os `GET` com sessão do consumidor a renovam), mas nenhum muda estado por escolha de quem
  chama.

## Fechamento (2026-10-10)

### Prova no banco (T11)

Postgres 16 local (`aurea-db`), migration `20261010202104_0034_trilhas_append_only` aplicada (`migrate status` em dia).
Cada comando numa transação com `ROLLBACK` — nada ficou gravado (contagem final das linhas de prova: 0 e 0).

| Tabela | `INSERT` | `UPDATE` | `DELETE` | `TRUNCATE` |
|---|---|---|---|---|
| `auditoria_admin` | `INSERT 0 1` | `ERROR: A tabela auditoria_admin é append-only: UPDATE recusado (core/0034).` | idem, `DELETE` | idem, `TRUNCATE` |
| `historico_nome_estabelecimento` | `INSERT 0 1` | `ERROR: A tabela historico_nome_estabelecimento é append-only: UPDATE recusado (core/0034).` | idem, `DELETE` | idem, `TRUNCATE` |

### Gates provados pela quebra

- `requisicaoPropria.gate.spec.ts`: com o filtro movido para depois do `express.json()`, 2 testes falham (revertido).
- `trilhasAppendOnly.gate.spec.ts`: sem o `CREATE TRIGGER historico_nome_estabelecimento_sem_truncate`, 1 teste falha
  (revertido).
- Achado da implementação: o `express-async-errors` embrulha todo handle da pilha (`newFn`), então o gate de stack
  compara pelo `name` da camada e, nos routers, pela identidade da `stack` (copiada pelo embrulho) — documentado no
  próprio gate.

### Números

| | antes | depois |
|---|---|---|
| `@aurea/api` | 146 arquivos / 2571 testes | **150 / 2616** (gate de stack 6, matriz HTTP 24, env 8, migration 7) |
| `@aurea/painel` | — | 21 / 343 (+5 do header) |
| `@aurea/agendar` | — | 17 / 240 (+5 do header) |
| `@aurea/contracts` | — | 21 / 491 |

`typecheck` e `lint` limpos nos quatro. Ao ligar o filtro, 7 arquivos de teste por cookie quebraram (103 testes),
exatamente os previstos no T5; voltaram ao verde com o `CABECALHO_PROPRIO`, sem mudar nenhum teste por bearer.

