# Context Map — Aurea

O mapa do todo. Leia antes de planejar qualquer feature.

## 1. Produto

**Aurea** é o ecossistema SaaS da **SeabraTech**. A empresa constrói **módulos**;
**clientes (estabelecimentos)** assinam os módulos que consomem (**entitlement**).
Primeiro módulo: **agendamento**.

## 2. Dois públicos

- **Assinante** (o estabelecimento) — entra no ecossistema escolhendo ao menos um
  módulo, configura na superfície **privada** (`apps/painel`) e gera um **link público**.
- **Consumidor-final** — recebe o link e age na superfície **pública** (`apps/agendar`),
  **anônimo** por padrão (só nome/contato), sem entrar no ecossistema. Desde a
  `agendamento/0023` pode, opcionalmente, **entrar por código de e-mail** — com uma identidade
  **por estabelecimento** (um cadastro por tenant; nada cruza tenants).
- No painel, a **área de clientes** (`agendamento/0042`) mostra ao assinante quem são os consumidores dele: uma
  agregação das **reservas** do próprio tenant por e-mail (telefone nas antigas sem e-mail), não do cadastro da
  0023 — quem exclui a conta (0041) continua aparecendo pelas reservas, que são registro do estabelecimento. Desde a
  `agendamento/0043`, a área conta as **faltas** (marcadas pela equipe no detalhe da reserva, na agenda) e tem
  **busca** por nome, e-mail ou telefone (`POST /clientes/buscar`, o termo fora da URL). Desde a `agendamento/0045`,
  a equipe guarda **anotações** sobre o cliente (presas à chave do cliente, nunca ao cadastro do consumidor), lidas no
  detalhe do cliente e, a mais recente, no detalhe da reserva na agenda. Desde a `agendamento/0046`, o **dono** pode
  **eliminar os dados de um cliente** a pedido dele (R1 da 0041, LGPD): reservas e pagamentos anonimizados, anotações e
  cadastro do consumidor apagados, bloqueado por pendência, com um registro append-only sem dado da pessoa; a agenda
  mostra "Cliente removido". Desde a `agendamento/0047`, cada reserva do detalhe do cliente **abre** o mesmo detalhe da
  agenda (cancelar, reagendar, falta, WhatsApp); a agenda tem **"Ver cliente"** (a api tira a chave da reserva); a lista
  mostra quantas **anotações** cada cliente tem e a busca procura também no texto delas; e o **dono** pode **exportar a
  lista** em CSV. Desde a `agendamento/0048`, o **dono** pode **juntar** dois clientes que são a mesma pessoa (dois
  e-mails, ou um e-mail e um telefone antigo) e **separar** de volta: é um vínculo do estabelecimento, sem reescrever as
  reservas; a área mostra o grupo como um cliente (lista, busca, detalhe, notas, exportação), e eliminar um cliente
  juntado elimina todos os contatos dele. Só no painel.
- No link, por padrão o carrinho é de **uma pessoa** (0022: dois serviços não se sobrepõem). Desde a
  `agendamento/0049`, o estabelecimento pode **permitir atendimentos ao mesmo tempo** com profissionais diferentes
  (manicure e pedicure juntas); o mesmo profissional nunca. Vale também no reagendar do painel.

## 2b. E uma terceira superfície: a plataforma

Além dos dois públicos acima existe a **SeabraTech olhando o próprio ecossistema** —
`apps/admin` (spec `core/0008` + `core/0010`). Não é público de produto: é operação.

| | painel | agendar | admin |
|---|---|---|---|
| Quem entra | assinante | consumidor-final | **super-admin da SeabraTech** |
| Escopo do dado | um tenant (da sessão) | um tenant (do slug) | **cruza tenants** |
| Sessão | cookie httpOnly | anônima, ou cookie httpOnly **do consumidor, por estabelecimento** (0023) | **bearer em memória** |
| Layout | mobile-first | mobile-first | **desktop-first** |

⚠️ **É a única superfície que quebra a invariante 1 de propósito**, e a exceção é uma **lista
fechada de seis leituras nomeadas** (L1–L4 e as escritas E1/E2; a E2, ressincronizar a assinatura com o Stripe, e
os alargamentos da L2 — conta de recebimento — e da L4 — nome do alvo — são da `core/0043`; o da L2 —
`cobravelNoStripe`, um booleano — é da `core/0050`) — não um router que
dispensa `withTenant`. Ver
`specs/system/invariantes.md` e o docstring de `packages/contracts/src/core/admin.ts`.

## 3. Arquitetura (v1)

| Decisão | Escolha |
|--------|---------|
| Multi-tenancy | DB PostgreSQL compartilhado, isolamento por linha (`tenantId`) |
| Empacotamento | Monólito modular; módulos ligados por entitlement |
| Backend | `apps/api` — Express + Prisma + tsyringe + zod |
| Front | só web: `apps/painel` (privado, mobile-first), `apps/agendar` (público, mobile-first) e `apps/admin` (**plataforma, desktop-first** — ver §2b) |
| Compartilhado | `packages/contracts` (tipos/schemas), `packages/ui`, `packages/config` |
| Monorepo | pnpm workspaces + Turborepo |
| Onboarding/billing | self-serve; entitlement modelado, cobrança real depois (trial/manual na v1) |
| Recebimento (Connect) | o lojista **recebe** dos clientes por uma conta Stripe Connect própria, sendo ele o vendedor oficial (core/0020). Produto Stripe diferente do Billing da assinatura: outro webhook, outro segredo, outro ledger. A cobrança na reserva (agendamento/0029) é **direta** na conta dele, com `application_fee` de 1% para a plataforma |
| Notificações | WhatsApp + e-mail desde a v1 (provider a definir na spec do módulo) |

## 4. Modelo de dados do núcleo

`Tenant` → `User` (assinante) · `ModuleCatalog` · `Subscription` (= entitlement:
`tenantId` + `moduleKey` + `status` + `planoKey`). Dentro de um módulo, **recurso de plano** (core/0039) é um
segundo portão por plano (`RECURSOS_DE_PLANO`, `ensureRecurso`). O primeiro é o das **Promoções** do agendamento
(agendamento/0044): o desconto entra no preço congelado do item no hold, e todo o resto (pagamento, taxa, reembolso,
painel) lê esse preço. O segundo são os **Lembretes** (agendamento/0054): a configuração fica guardada, o worker só envia
com o Premium e o `PUT /config` recusa mudar a lista sem ele. Módulos de negócio acrescentam seus modelos,
sempre com `tenantId`. Ver `apps/api/prisma/schema.prisma`.

## 5. Direção de dependência

```
contracts define o tipo → api implementa e valida → painel/agendar consomem
```
Mudou um schema em `@aurea/contracts`? Verifique consumidores em api e nos apps web.

## 6. Superfície da API

- Núcleo: auth do assinante (login, recuperação de senha da 0007, troca de senha logado e aviso de
  senha alterada da 0021), tenants (o nome do estabelecimento — 0016 — e, desde a core/0040, o histórico dele, só do
  dono, mostrados na tela Conta do painel, fora do paywall), catálogo, assinaturas (com o portal do Stripe direto na troca de plano —
  core/0039), conta de recebimento
  (`/recebimentos`, core/0020 — privada, sem entitlement, como `/assinatura`). Desde a core/0041 (#132), o dono pode
  **vincular a conta Stripe que já tem** (OAuth do Connect: `POST /recebimentos/vinculo` e `/vinculo/confirmar`, com o
  `state` de uso único preso ao estabelecimento e ao usuário), em vez de criar outra; a troca da conta atual por uma
  vinculada só vale para conta desconectada ou que **nunca cobrou** (carimbo + porta `HistoricoCobrancasDaConta`, que o
  agendamento implementa).
- Webhooks públicos do Stripe, dois e separados: `/webhooks/stripe` (Billing, 0005) e
  `/webhooks/stripe-connect` (contas de recebimento, 0020), cada um com o próprio segredo. Desde a
  agendamento/0029 o Connect recebe também os eventos de PAGAMENTO (`checkout.session.*`, `refund.*`,
  `charge.refunded`), que o core repassa ao agendamento por uma porta DI (`ProcessadorPagamentoConnect`) sem
  importar o módulo. Desde a agendamento/0030, também os de CONTESTAÇÃO (`charge.dispute.*`), achados no nosso banco
  pelo `payment_intent` antes de qualquer releitura. Desde a core/0035 o **Billing** trata `charge.dispute.created`
  (contestação da ASSINATURA): relê a cobrança, acha o tenant pelo customer e alerta a SeabraTech — o evento precisa
  estar habilitado no endpoint de Billing.
- Devolução de cortesia (agendamento/0050, #141): `POST /modules/agendamento/reservas/:reservaId/pagamento/devolver`,
  só o dono, numa reserva cancelada sem devolução. Confere no Stripe (conta da sessão) que não houve devolução por fora,
  grava `reembolso_pendente(cortesia)` pelo escritor único e devolve na hora (fail-open; o job conclui).
- Alertas à operação (core/0035): `AlertarOperacaoService` manda e-mail para `ALERTA_OPERACAO_EMAIL` (a SeabraTech,
  nunca o lojista), com dedupe de 24 h por chave. Suspender pelo admin pausa a cobrança no Stripe e avisa o dono.
- Jobs repetíveis (BullMQ, só no `server.ts`): a reconciliação de assinaturas (0013), a de pagamentos da reserva
  (0029) e a limpeza de cadastros pendentes e tokens de redefinição vencidos (core/0037, de 6 em 6 h). São
  **varreduras de sistema** que cruzam tenants — ver `invariantes.md` §1.
- Filas com retentativa: as notificações do agendamento (0006) e, desde a core/0037, os **avisos de conta** do núcleo
  (`core-avisos-conta`: senha alterada, suspensão, reativação — job só com ids, o worker relê por `{ id, tenantId }`).
- Suspender ou reativar pelo admin também apaga as **sessões do consumidor** do estabelecimento, na mesma transação
  (agendamento/0041, #108), por uma porta do núcleo (`RevogarSessoesPublicasDoTenant`) que o agendamento implementa.
  O consumidor pode **excluir a conta** dele num estabelecimento (`POST /consumidor/excluir`, #109): some o cadastro,
  as sessões e o código; as reservas ficam.
  Os e-mails com link (redefinição, confirmação de cadastro) continuam sem fila, de propósito (D2 da core/0037).
- E-mails da reserva ao consumidor saem com o nome do estabelecimento no remetente (`"<nome> via Aurea"`, mesmo
  endereço do `EMAIL_FROM` — core/0037, #24).
- Módulos sob `/modules/<key>`: rotas **públicas** (`public/:tenantSlug/...`) e
  **privadas** (`/...` com auth). Ordem de middlewares em
  [`invariantes.md`](./invariantes.md).

## 7. Deploy

Ainda não há pipeline: o deploy é manual. O checklist (envs, Stripe, banco, ordem, passos por spec, operação e
pendências) é o [`deploy.md`](./deploy.md) — spec nova com passo de deploy acrescenta a linha lá. Pense rollback.

## 8. Git

- Branches: `main` ← `sprint-NN` ← `feat|fix|chore/NNNN-slug` (espelha a pasta da spec).
- Conventional Commits em **PT-BR**.
- **Nunca** push/merge em `sprint-NN`/`main` por conta própria — só com pedido explícito.
