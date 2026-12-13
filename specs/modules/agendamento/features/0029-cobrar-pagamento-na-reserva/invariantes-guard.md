# invariantes-guard — [0029] Cobrar o pagamento na reserva

> Verificador adversarial das 3 invariantes, independente de quem escreveu o plano, sobre spec + plan +
> tasks (antes da implementação). Cada rodada tentou construir cenários concretos de violação citando o
> código atual (`HEAD 2fab852`).

## Veredito por rodada

| Invariante | Rodada 1 (rev. 1) | Rodada 2 (rev. 2) | Rodada 3 (rev. 3) |
|---|---|---|---|
| 1. Isolamento por tenant | GO com ajustes | **GO** | _(abaixo)_ |
| 2. Entitlement | GO com ajustes | **GO** | _(abaixo)_ |
| 3. Superfície pública | **NO-GO** | **NO-GO** (motivo novo) | _(abaixo)_ |

## Rodada 1

**NO-GO na superfície — horário preso para sempre.** Um anônimo fazia o hold, abria o pagamento e, perto do
minuto 30, trocava de meio: a trava não contava a troca e o hold era prolongado de novo. Repetindo, 5 horários
por carrinho ficavam presos indefinidamente e o contador por IP zerava a cada 30 min, acumulando. Os ataques ao
isolamento (sessão criada pelo lojista A para confirmar reserva de B; reembolso na conta errada depois de
reconexão; segredo de outro tenant) **não passaram**: o tenant sai de `event.account` assinado, `stripeContaId`
é `@unique`, o pagamento é achado por `{ tenantId, stripeContaId, id }` e a metadata nunca é lida.

Ajustes: teto por IP fraco e contornável (IPv6), polling contra o rate-limit, redirecionamento aberto não
aplicado no agendar, contradição da situação (carve-out × portão), gate de cobrança por "pagamento no caminho"
deixando `/confirmar` e o cancelar do painel de fora, resumo lido sem `tenantId`, job cruzando tenants sem
declaração, `client_reference_id`, prefixo do id sem amarração ao tipo, ordem do obrigatório no `/confirmar`,
tempo da situação, pagamento tardio sem registro, limite do webhook Connect.

## Rodada 2

**Isolamento GO** — duas tabelas com `tenantId`, escritor único, busca no banco antes do Stripe; o
`charge.refunded` usando o `payment_intent` do corpo como chave é seguro (evento assinado, `event.account`
delimita, `paymentIntentId` `@unique`), com a releitura amarrando os ids.
**Entitlement GO** — as 6 rotas que alcançam o Stripe na lista exata atrás do portão; a exceção (finalização e
reembolso por webhook e job) é aceitável: nenhuma cobrança nova nasce sem o portão, e a ocupação depois do
vencimento é limitada a 75 min / 3 sessões.

**NO-GO na superfície — R2-1:** o teto de 30 sessões vivas por estabelecimento era alcançável com ~6 IPs. No
modo obrigatório, isso parava **toda** reserva (o `/confirmar` e o no-local recusam com oferta não nula) — e a
spec prometia "cai no pagar no local", o que, implementado, viraria um **desvio do obrigatório** (saturar o
teto, ou provocar um 503 com um e-mail que o zod aceita e o Stripe recusa, liberaria reservar sem pagar).

Ajustes: fail-closed de `APP_AGENDAR_URL` só com `sk_live_` (chave restrita `rk_live_` passaria), contador por
IP gasto em falha, teto por tenant não atômico (nota), `keyGenerator` com string arbitrária, `pixInstrucoesUrl`
sem refine no contrato, FKs sem tenant, tenant suspenso na finalização, definição do gate por import transitivo,
pendências atrás do paywall (nota), no-local sem pagamento.

**Correções na revisão 3** (mapa em `plan.md` §Emendas rev. 3): o modo obrigatório só é dispensado por **estado
do servidor** (oferta nula); erro visto pelo cliente ⇒ só "tentar de novo"; o teto vira **disjuntor** de 200
sessões/h que nunca dispensa o obrigatório, com o DoS residual declarado (risco 1 da spec, risco 2 do plano) e
teste HTTP "disjuntor + obrigatório ⇒ nenhuma rota confirma sem pagar"; produção = qualquer chave que não seja de
teste; devolução do contador; demais ajustes.

## Rodada 3

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública | **GO com ajustes** |

**R2-1 resolvido.** Todos os caminhos até `confirmada` foram percorridos: `/confirmar` e `no-local` recusam pelo
modo recalculado com oferta não nula; `confirmarPago`/`confirmarPagoTardio` exigem sessão relida `paid` com valor,
moeda e tarifa conferidos; `confirmarPagoSemReserva` só parte de `encerrado(no_local)`. Os estados que anulam a
oferta (conta, ambiente, preço) não estão ao alcance de um anônimo. O 422 do e-mail e os 503 não liberam nada.
**Não há rota nem sequência que confirme sem pagar no modo obrigatório.**

As rotas novas da revisão 3 se sustentam: `reembolso-manual` (router do módulo, dono, sessão por `{ id, tenantId }`,
só `reembolso_falhou`) e `pendencias` (contagem para todos, itens só para o dono, nenhum id do Stripe). A prova de
dono pelo `segredoHash` não abre nada (o mesmo token de 192 bits, só com pagamento existente e reserva vigente).

Achados (todos aplicados, exceto R3-1, que é decisão do gate):
- **R3-1 (ajuste):** o DoS residual do disjuntor no modo obrigatório (~20 /64 por hora) está declarado; ou o
  Augusto o aceita explicitamente, ou se adota o refinamento proposto (ao estourar, recusar só os grupos de IP que
  já abriram sessões na janela, com um segundo teto para grupos novos) — **decisão G2**;
- **R3-2:** a declaração manual "já devolvi" nunca devolve o 1% da plataforma (senão o lojista forçaria a falha e
  declararia) — aplicado: só reembolso **lido** no Stripe devolve;
- R3-3 (re-trava pelo hash), R3-4 (`take: 50`), R3-5 (`charge.refunded` com pré-filtro no banco) — aplicados.

**Veredito final: GO / GO / GO com ajustes.**
