# Crítica — [0030] Reembolso pelo prazo do lojista, estado do pagamento e contestação

> `/spec-critique` (2026-10-05). Quatro leitores independentes com mandato de falsificar, contra o HEAD `dc6183e` de
> `staging`: crítica da **api/contracts**, crítica dos **apps web** (painel + agendar), revisor do **fluxo de dinheiro no
> Stripe** (docs + SDK `stripe@22.5.0`) e o **`invariantes-guard`** (ver `invariantes-guard.md`). Cada achado foi
> reconferido na fonte pelo autor antes de entrar no plano.

## Rodada 1 — vereditos

| Leitor | Veredito | Confiança | Bloqueantes |
|---|---|---|---|
| api / contracts | GO com ajustes | alta (~85%) | B1: jobId `reembolso:<id>` rejeitado pelo BullMQ (`job.js:909-912`) — o e-mail do #136 se perderia sempre |
| apps web | GO com ajustes | média-alta | — (7 importantes) |
| fluxo de dinheiro (Stripe) | GO com ajustes | média-alta | B1: `charge_disputed`/saldo caem no ramo `invalid_request` de `ReembolsarSessaoService.ts:120-133` (defeito herdado da 0029; a recusa do Pix por saldo nunca adiava) |
| `invariantes-guard` | GO c/ aj. · GO c/ aj. · **NO-GO** (superfície) | — | 1: um reembolso já pendente (por saldo, até 85 dias) seria feito pelo job depois de uma contestação — o cliente receberia duas vezes |

**Consolidado da rodada 1: NO-GO** (três bloqueantes, um deles de invariante).

## Dimensões

- **Produto:** resolve os quatro buracos da 0029. O achado do kickoff (o "prazo do lojista" da D6 não existia) virou H1–H3.
  As críticas apontaram estados que mentiam (cancelada com disputa como "fora do prazo", "devolução em andamento" com o
  total pago) — corrigidos no T10.
- **Direção cross-app:** contracts → api → agendar/painel coerente. O campo `OfertaPagamento.devolucao` obrigatório quebraria
  o `SituacaoPagamento.parse` do agendar contra uma api antiga — virou opcional.
- **Invariantes:** isolamento e entitlement sustentados com ajustes (relações com `tenantId`, sessão amarrada ao pagamento no
  render, exceção do §2 reescrita para o gatilho novo). Superfície: o bloqueante do guard foi resolvido com a checagem no
  banco antes de qualquer chamada ao Stripe (T7). O H6 — o cancelar por token não chama o Stripe — é o que mantém a rota
  na carve-out e fora do grafo do `cobranca.gate.spec.ts:372-399`.
- **Padrões:** gate G2 do agendar (forma exata do corpo), convenção de chaves do painel, `primaria` × âmbar, ações à direita
  e modal de/para mantidos.
- **Escopo:** #138/#139/#140 fora, sem motivo para puxar. Tarefas cobrem os critérios depois da revisão 2 (tela de retorno,
  fixtures que quebram, roteiro de deploy).
- **Riscos/rollback:** reverter só o código depois da migration quebra o Prisma antigo (enum novo) e uma instância antiga
  sobreposta reembolsaria integral um pedido parcial: a chave `CANCELAMENTO_PAGO_CLIENTE` e o roteiro de deploy cobrem.

## Resolução

Todos os achados entraram na **revisão 2** (`plan.md` §Emendas, tabela com origem e lugar). Rodada 2 do
`invariantes-guard` registrada em `invariantes-guard.md`.

## Rodada 2 e veredito final

`invariantes-guard` na rodada 2: **GO / GO / GO com ajustes** — o NO-GO caiu; cinco ajustes menores aplicados (`plan.md`
§Ajustes da rodada 2). As três críticas já eram GO com ajustes na rodada 1, e seus achados entraram na revisão 2.

**Veredito: GO com ajustes (aplicados). Confiança: média-alta.** Riscos abertos para o gate: Q1 (o 1% no parcial), premissas
⚠️ do Stripe (prefixo/MED da disputa, Pix parcial) conferidas pela fumaça F6/F7, e deploy sem sobreposição.
