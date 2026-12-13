# Deploy — checklist de produção do Aurea

> Documento vivo e versionado (core/0037, itens #118 e #126 do roadmap). Junta o que antes estava espalhado em specs,
> no roadmap e nos comentários do `apps/api/.env.prod.example`. **Spec nova com passo de deploy acrescenta a linha
> aqui**, na seção 3, no mesmo commit, e não abre item novo no roadmap.
>
> Ainda não há pipeline nem orquestrador: o deploy é manual (`context-map.md` §7). Este documento diz **o quê** e **em
> que ordem**; o **como** (comandos do provedor) entra quando a infra for escolhida.

## 1. Antes do primeiro deploy (uma vez)

### 1.1 Envs da api (`apps/api/.env.prod.example`)

A api **não sobe** em produção sem:

| Env | Por quê | Origem |
|---|---|---|
| `NODE_ENV=production` | Sem ela nenhuma das recusas abaixo roda (vira `development`) | core/0034 (R-2) |
| `DATABASE_URL` (com `sslmode=require`), `JWT_SECRET` | Sem default no schema | 0001 |
| `EMAIL_TRANSPORTE=ses` | `log` e `ethereal` escrevem links e códigos no log | core/0034 (#111) |
| `SUPORTE_EMAIL` | Contato e `Reply-To` dos avisos de suspensão e reativação | core/0035 |
| `ALERTA_OPERACAO_EMAIL` | Destino dos alertas à SeabraTech (seção 4.2) | core/0035 |
| `CORS_ORIGINS` / `CORS_ORIGINS_ADMIN` | Forma exata do `Origin`; a mesma origem não pode estar nas duas | core/0022 |

Sobem sem elas, mas o produto fica errado — **trate como obrigatórias**:

- `REDIS_URL` — hold, filas, jobs repetíveis, tetos de e-mail e dedupe de alertas dependem dele (seção 1.4).
- `APP_PAINEL_URL` e `APP_AGENDAR_URL` com o domínio público https. O boot aceita `localhost` em produção, e o
  `APP_PAINEL_URL` vai no retorno do Stripe, no link de confirmação de cadastro e no link do aviso de senha
  (R-14 da core/0037). Com chave Stripe de produção e `APP_AGENDAR_URL` sem https público, o pagamento online fica
  desligado (o boot avisa).
- `EMAIL_FROM` com remetente **verificado no SES**, conta fora do sandbox. Credenciais AWS pelo ambiente ou IAM role,
  nunca no arquivo. O nome de exibição dele é a marca do "via Aurea" dos e-mails ao consumidor (core/0037).
- `COOKIE_SECURE=true`; `TRUST_PROXY=<nº de proxies>` (nunca `true`: sem o número certo o rate-limit por IP cai num
  balde só).
- `ADMIN_JWT_SECRET` (diferente do `JWT_SECRET`) e `ADMIN_TOTP_KEY` (32 bytes base64). Sem eles `/admin` responde 503.
- `R2_*` — bucket com `GetObject` anônimo, `ListBucket` negado e CORS liberando o domínio do agendar. Sem elas, o
  upload de marca fica fail-closed.
- `STRIPE_*` — sem elas a cobrança fica fail-closed e os webhooks respondem 503 (seção 1.2).
- `DESLIGAMENTO_PRAZO_MS` (padrão 8000) — ver 2.3.

Fronts (`VITE_*` entram no build): `VITE_API_URL` em painel, agendar e admin; `VITE_AGENDAR_URL` no painel. Build de
produção: `pnpm --filter <app> build:prod` (copia `.env.prod` para `.env` e builda).

### 1.2 Stripe (Dashboard)

**Endpoint de Billing** — `https://<api>/webhooks/stripe`, "Your account", segredo em `STRIPE_WEBHOOK_SECRET`:
`checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` e **`charge.dispute.created`** (core/0035).

- ⚠️ O endpoint não é opcional, e a falta dele é silenciosa: o Stripe nem enfileira o evento. Cadastrar depois não
  reentrega o passado — use `ressincronizar` (seção 4.1). Incidente de 2026-09-24 (0013).
- O `whsec_` do `stripe listen` é outro; em produção vale o do endpoint.

**Endpoint Connect** — `https://<api>/webhooks/stripe-connect`, "Events on **Connected accounts**", segredo em
`STRIPE_CONNECT_WEBHOOK_SECRET`:

- conta: `account.updated`, `capability.updated`, `account.application.deauthorized` (core/0020);
- pagamento: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.updated`, `refund.failed`,
  `charge.refunded` (agendamento/0029) — **antes** de ligar o pagamento online de qualquer estabelecimento;
- contestação: `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`,
  `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated` (agendamento/0030).

**Conta:**

- Connect ativado com plataforma **brasileira**; Platform profile e Branding preenchidos (core/0020).
- **OAuth do Connect** (core/0041, vínculo da conta Stripe que o lojista já tem) — por modo (teste e produção):
  Settings › Connect › Onboarding options › OAuth ligado; em "Redirects", `https://<painel>/recebimentos/vinculo`
  **exatamente**; o `client_id` (`ca_…`) em `STRIPE_CONNECT_CLIENT_ID`. Sem a env, o botão "Já tenho conta no Stripe"
  não aparece e criar conta (0020) segue igual. Com chave de produção, `APP_PAINEL_URL` precisa ser https público.
- Billing › Revenue recovery › "Manage failed payments": quando todas as retentativas falharem, **cancelar a
  assinatura**; anotar a janela de retentativa (core/0036, R-4).
- Customer Portal: cancelamento **no fim do período**, não imediato (core/0036, R-2).
- Customer Portal: **troca de plano ligada**, com os três preços do catálogo (e só eles) e proração **faturada na hora**
  (`always_invoice`) — o "Mudar para o Premium" do recurso travado abre direto nela (core/0039). Sem isso o Stripe recusa o
  fluxo e a api abre o portal comum (log `[portal] troca de plano indisponível…`), onde o lojista não consegue trocar.
- Três produtos recorrentes mensais em BRL, com preço padrão definido, e **`plano_catalog.stripePriceId` preenchido
  no banco** — o caminho de volta (webhook → plano) só lê o banco; as envs `STRIPE_PRICE_*` são só a rede (0005).
- Versão da API fixada no código (`2026-07-29.dahlia`, `StripeClient.ts`).
- Conferir em modo de teste: `recebimentos:fumaca` e `pagamentos:fumaca --conta acct_…` (ambos recusam chave de
  produção).

### 1.3 Banco

- `pnpm --filter @aurea/api migrate:deploy` (`prisma migrate deploy`). O Prisma não tem "down": rollback de migration
  é SQL à mão + `prisma migrate resolve --rolled-back`.
- `pnpm --filter @aurea/api seed` **com `NODE_ENV=production`**: cria só o catálogo de módulos e planos e pula o
  tenant demo (core/0037). Sem `NODE_ENV=production` ele cria `owner@demo.local` com senha pública — nunca contra o
  banco de produção assim.
- Primeiro super-admin: `pnpm --filter @aurea/api admin criar <email> "<nome>"` (senha impressa uma vez; TOTP no
  primeiro acesso).
- Antes do primeiro deploy com a core/0030 (login normaliza e-mail), as duas consultas têm de dar 0:
  `SELECT count(*) FROM users WHERE email <> lower(btrim(email))` e
  `SELECT lower(btrim(email)), count(*) FROM users GROUP BY 1 HAVING count(*) > 1`.

### 1.4 Infra

- **Redis é necessário**, mesmo com a api subindo sem ele. Sem Redis: hold de horário fail-closed, nenhuma fila
  (notificações, avisos de conta), nenhum job repetível (reconciliações, limpeza), tetos de e-mail recusando e
  alertas só no log. As filas e jobs estão na seção 4.3.
- **Uma instância da api** por enquanto (#113, #169, #203): rate-limits em memória, admissão das tarefas pós-resposta
  e relógio da ocupação são por processo.
- A api é servida **na raiz** do host (sem prefixo `/api`), no mesmo site do agendar (`SameSite=Lax`, cookie
  host-only do consumidor — agendamento/0023).
- E-mail: SPF, DKIM e DMARC do domínio do `EMAIL_FROM` (pendência — seção 5).
- Runtime: Node ≥ 20; Postgres 16 e Redis 7 (os do `docker-compose.yml` de dev).

## 2. A cada deploy

### 2.1 Ordem padrão

1. `pnpm build` na raiz (`@aurea/contracts` e `@aurea/ui` antes dos apps — os fronts consomem o `dist`).
2. Migrations (`migrate:deploy`) **antes** do código novo.
3. api.
4. Fronts (agendar, painel, admin).

Exceções por spec estão na seção 3 — confira a lista antes de cada deploy que leva uma delas.

### 2.2 Sem sobreposição

Derrube a api antiga antes de a nova assumir os workers quando a seção 3 pedir (hoje: agendamento/0030). Como regra
geral, uma instância só (1.4).

### 2.3 Desligamento

SIGTERM fecha HTTP → workers (esperando o job ativo até `DESLIGAMENTO_PRAZO_MS`) → filas → Redis → banco
(core/0024). A carência do orquestrador tem de ser ≥ `DESLIGAMENTO_PRAZO_MS` + 2 s (o `docker stop` padrão de 10 s
serve). Um deploy no meio de uma tarefa pós-resposta (pedido de link) perde aquele envio (#202).

### 2.4 Rate-limits zeram

Os limitadores por IP são `MemoryStore`: cada deploy os zera. Os tetos por destino e por conta estão no Redis e no
banco e não zeram.

## 3. Passos de uma vez, por spec

Marque a data quando o passo for feito em produção.

| Spec | Passo | Feito em |
|---|---|---|
| core/0004 | Backfill das assinaturas antes do enforcement | já no histórico de migrations |
| core/0007 | Backfill `senhaAlteradaEm = createdAt` (nunca `now()`, para não deslogar a base) | na migration |
| agendamento/0024 (#118) | O `CREATE INDEX` da migration `0024_email_reserva_minusculo` não é `CONCURRENTLY`: trava escritas em `agendamento_reservas` enquanto roda. Rodar fora do horário de movimento | |
| agendamento/0024 (#118) | **Depois** de a api nova estar no ar, rodar de novo o backfill do e-mail em minúsculas (o `UPDATE` da migration; idempotente) — reservas confirmadas pelo código antigo na janela guardariam a caixa | |
| agendamento/0025 (#126) | Ordem **api → agendar → painel**. Com o painel antes, um lojista marca um tipo obrigatório que o agendar antigo não oferece, e o serviço fica impossível de reservar (`OPCAO_OBRIGATORIA`) | |
| agendamento/0029 | Eventos de pagamento no endpoint Connect antes de ligar `pagamentoOnline` em qualquer estabelecimento | |
| agendamento/0030 | Migrations ⇒ api nova com `CANCELAMENTO_PAGO_CLIENTE=false` ⇒ **derrubar a antiga** (o job antigo reembolsaria integral um pedido parcial) ⇒ trocar para `true` e reiniciar. O `ALTER TYPE … ADD VALUE` não volta: reverter só o código quebra o Prisma antigo — corrigir à frente ou usar o freio | |
| core/0027 | Painel antes da api, ou junto (api nova com painel velho dá 400 na confirmação, sem gastar o link) | |
| core/0030 | As duas consultas de 1.3 dão 0 | |
| core/0034 | Clientes (painel, agendar) **antes** da api: abas antigas sem o header `x-aurea-cliente` recebem 403 até recarregar | |
| core/0035 | `SUPORTE_EMAIL` e `ALERTA_OPERACAO_EMAIL` antes do deploy (a api não sobe sem eles); `charge.dispute.created` no endpoint de Billing | |
| core/0036 | "Manage failed payments" cancelando; Customer Portal cancelando no fim do período (1.2) | |
| agendamento/0043 | Migration aditiva (`faltaEm`, nula) com a api; **api antes do painel** (painel novo contra api velha: "Marcar falta" e a busca respondem 404 e mostram o erro, nada grava). Sem env | |
| agendamento/0041 | Ordem **api → agendar** (o botão "Excluir minha conta" contra a api antiga recebe 404 e mostra o erro). Sem migration nem env. Pedido de exclusão de conta com o estabelecimento suspenso ou fora da carve-out é manual (R2 da spec) | |
| agendamento/0044 (#212) | Migration aditiva (`0044_promocoes`: duas tabelas, um enum e duas colunas nulas no item da reserva) com a api; **api antes do agendar e do painel** (agendar novo contra api velha só não vê promoção; painel novo contra api velha recebe 404 na tela Promoções). Sem env. Depende da core/0039 no ar | |
| agendamento/0045 | Migration aditiva (`0045_anotacoes_do_cliente`: um enum e uma tabela) com a api; **api antes do painel** (painel novo contra api velha: a seção de anotações dá erro e o quadro da agenda não aparece — nada grava). Sem env. | |
| agendamento/0046 | Migration `0046_eliminacao_cliente` com a api: uma coluna (`agendamento_reservas.anonimizadaEm`), a tabela `agendamento_eliminacoes_cliente` e a função + triggers append-only dela (como a core/0034: **não** resiste à credencial de dono do banco — R-50). **api antes do painel** (painel novo contra api velha: o botão dá `404` e nada muda). Sem env. A eliminação usa o Redis (trava por cliente): Redis fora ⇒ a ação falha sem escrever. Rollback do código: coluna e tabela ficam, inertes; **uma eliminação feita não volta**. | |
| agendamento/0050 (#141) | Migration `0050_devolucao_cortesia` (`ALTER TYPE "MotivoReembolso" ADD VALUE 'cortesia'`, própria, sem uso na mesma transação) com a api; **sem sobreposição de instâncias** (uma api antiga não lê o motivo novo). api antes do painel e do agendar (painel antigo não mostra o botão; o histórico dele mostraria o motivo vazio). Sem env, sem passo no Stripe. Rollback: o valor do enum fica inerte; **não reverter só o código depois da primeira cortesia** (o Prisma antigo não lê `cortesia`) | |
| agendamento/0049 (#94) | Migration aditiva `0049_atendimento_simultaneo` (uma coluna booleana `NOT NULL DEFAULT false` em `agendamento_config`) com a api; **api antes do painel e do agendar** (agendar novo contra api velha recebe a personalização sem o campo e fica no lado estrito, a regra da 0022). Sem env. ⚠️ R-5: o `PUT /config` substitui a config inteira — uma aba do painel antigo aberta no deploy que salve as Configurações grava a opção como desligada. Rollback do código: a coluna fica inerte; reservas sobrepostas já feitas continuam válidas | |
| core/0039 | Sem migration nem env; ordem livre (o portal sem corpo segue igual). Ligar a troca de plano no Customer Portal (1.2), em teste e produção. (a) ✅ conferido em 2026-11-11: o erro real do portal sem troca de plano vem sem `code` e sem `param` ("…the subscription update feature in the portal configuration is disabled."); o fallback abre o portal comum, onde a troca de plano também não aparece — **ligar a troca de plano no portal é obrigatório**, o fallback só evita o erro. **Pendente de conferência no Stripe de teste:** (b) R-5 — subir de plano com cartão recusado: anotar se o preço Premium é aplicado com a fatura em aberto | |
| core/0041 (#132) | Migration aditiva `0041_vinculo_conta_stripe` (enum `OrigemContaRecebimento`, três colunas em `conta_recebimento` — `origem` com default `criada`, `cobrancasHabilitadasDesde` com **backfill** das contas habilitadas ou com sessão de pagamento, `vinculadaEm` — e a tabela `estados_oauth_recebimento`) com a api; **api antes do painel** (painel novo contra api velha: os campos novos faltam e a resposta não passa pelo contrato; painel velho contra api nova só não mostra o botão). Env nova **opcional** `STRIPE_CONNECT_CLIENT_ID` + OAuth no Stripe (1.2). **Conferir no Stripe de teste antes de ligar em produção (R2 da spec):** (a) a chave restrita (`rk_`) tem permissão para `oauth/token` e `oauth/deauthorize`; (b) o redirect de teste aceita o túnel https do dev; (c) uma conta vinculada relida traz pendências e Pix como as criadas; (d) cobrança direta com `application_fee` numa conta vinculada; (e) autorizar e não trocar o código não deixa conexão. Rollback do código: as colunas e a tabela ficam inertes; contas já vinculadas continuam recebendo (são contas conectadas como as outras) | |
| core/0037 | Nada de ordem. Filas novas no mesmo Redis (`core-avisos-conta`, `core-limpeza`); o `seed` em produção com `NODE_ENV=production` | |
| core/0047 | Migration aditiva `0047_forma_personalizacao` (uma coluna `forma` `NOT NULL DEFAULT 'suave'` em `agendamento_personalizacao`) com a api; **api antes do painel** (painel novo contra api velha: o `PersonalizacaoInput` antigo é estrito e recusa a chave `forma` com 400 ao salvar). Agendar novo contra api velha só fica na forma suave. Sem env. As fontes do agendar saem no próprio `dist` (nenhuma origem nova a liberar). Rollback do código: a coluna fica, inerte | |
| core/0048 | Só front: **depois** da core/0047 (a branch é empilhada sobre ela). Sem migration nem env; ordem livre entre painel e agendar (as chaves dos fundos não mudaram). As fontes do painel saem no próprio `dist`. **Antes do deploy do agendar (R8):** conferir que nenhuma CSP do hosting (`img-src`) recusa `data:` — o grão do fundo "Malha com grão" é um SVG `data:` no CSS e sumiria em silêncio | |

## 4. Operação

### 4.1 Scripts (`pnpm --filter @aurea/api <script>`)

| Script | Para quê |
|---|---|
| `admin listar \| criar \| senha \| desativar` | Super-admins da área administrativa (0008) |
| `ressincronizar diagnostico` | O que sabemos × o que o Stripe sabe, e se o endpoint de webhook existe (0013) |
| `ressincronizar <slug>` | Puxa a verdade do Stripe e grava, para um estabelecimento |
| `reconciliar` | Uma rodada da reconciliação de assinaturas à mão (sem Redis, ou num cron externo) |
| `migrate:deploy` | Aplica as migrations pendentes (core/0037) |
| `recebimentos:fumaca`, `pagamentos:fumaca` | Conferência em modo de teste; recusam chave de produção |
| `assinatura` | **Só dev** (recusa banco não local) |

### 4.2 Alertas à operação (`ALERTA_OPERACAO_EMAIL`, dedupe de 24 h por chave)

| Chave (prefixo) | O que quer dizer | O que fazer |
|---|---|---|
| `contestacao:<disputa>` | Lojista contestou a cobrança da assinatura; tem prazo | Responder no Dashboard com evidências antes do `due_by` |
| `convergencia:<tenant>` | Suspensão/reativação não chegou ao Stripe (pausa da cobrança) | Conferir a assinatura; a reconciliação tenta de novo |
| `webhook:<desfecho>:<tenant>` | Evento recusado: customer ou assinatura que não bate com a linha | `ressincronizar diagnostico` |
| `reconciliacao:<desfecho>:<tenant>` | Assinatura presa em `customer_divergente`/`sub_de_outra_linha` | `ressincronizar <slug>` e conferir no Dashboard |
| `silencio` | Nenhum webhook há `WEBHOOK_SILENCIO_DIAS` | Conferir o endpoint (incidente de 2026-09-24) |
| `erros` | Rodada da reconciliação com erros, ou falhou depois das tentativas | Ler o log `[reconciliacao]` |
| `aviso-conta:<tipo>:<tenant>` | Aviso de senha alterada ou de suspensão/reativação não saiu depois de 6 tentativas, ou o teto por destino foi gasto pelas próprias tentativas (core/0037) | Conferir o SES; o log `[fila:avisos-conta]` tem o tenant, o tipo e o usuário |

⚠️ Os alertas saem pelo **mesmo SES** dos outros e-mails. Com o SES fora, o alerta também não sai e só o log
(`console.error`) registra — monitore o log da api, não só a caixa da operação (R-9 da core/0037).

### 4.3 Filas e jobs (BullMQ, Redis)

| Fila | O quê | Spec |
|---|---|---|
| notificações do agendamento | E-mails da reserva e avisos ao dono, com retentativa | agendamento/0006 |
| `core-reconciliacao-assinaturas` | Repetível: Stripe × banco | core/0013 |
| pagamentos da reserva | Repetível: sessões, Pix, reembolsos | agendamento/0029 |
| `core-avisos-conta` | Avisos de senha alterada, suspensão e reativação, com retentativa (6 tentativas, ~15 min) | core/0037 |
| `core-limpeza` | Repetível (6 h): apaga cadastros pendentes e tokens de redefinição vencidos | core/0037 |

Rollback da core/0037: os jobs `waiting`/`delayed` de uma fila sem worker **não** somem pela retenção (ela só vale
para concluídos e falhos). Remova o repetível com `new Queue("core-limpeza", { connection })
.removeJobScheduler("rodada-periodica")` e descarte a fila de avisos com `new Queue("core-avisos-conta", { connection
}).obliterate({ force: true })` — os avisos pendentes se perdem.

## 5. Pendências conhecidas (decisões ainda abertas)

- **Segundo papel de Postgres (R-50 da core/0034):** a api rodaria com um papel sem `UPDATE/DELETE/TRUNCATE` nas
  trilhas append-only, e o dono só nas migrations. Exige duas URLs (app e migração), `GRANT` em todas as tabelas e
  `ALTER DEFAULT PRIVILEGES`. Hoje os triggers da core/0034 são a defesa.
- **Pipeline e orquestrador:** a definir (`context-map.md` §7).
- **Várias instâncias da api:** #113, #169, #203.
- **SPF, DKIM e DMARC** do domínio do `EMAIL_FROM`. Domínio por estabelecimento (#24) ficou 🧊 — os e-mails ao
  consumidor usam só o nome de exibição (core/0037).
- **Medir em produção** o pool de senha (#211).
- **Notificação perdida num restart com o Redis fora** (#183): o log `ainda enfileirando após o prazo` diz qual
  reenviar à mão.
