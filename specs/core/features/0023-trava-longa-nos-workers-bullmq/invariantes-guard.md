# invariantes-guard — [0023] Trava mais longa nos workers do BullMQ

- Alvo: `spec.md` + `plan.md` + `tasks.md` (antes de implementar)
- Data: 2026-10-05
- Veredito geral: **GO** (as três invariantes)

## Superfície que o plano toca

`shared/infra/redis/workerBullMq.ts` (novo), os três `worker.ts`, um `export` em
`ProcessarNotificacaoService.ts`, testes e docs. Nenhum arquivo de rota, middleware, `app.ts`, `routes.ts`,
schema Prisma ou `@aurea/contracts`. `new Worker` só existe nos três arquivos do escopo
(`core/subscriptions/services/reconciliacao/worker.ts:62`, `modules/agendamento/services/notificacoes/worker.ts:17`,
`modules/agendamento/services/pagamentos/worker.ts:34`).

## 1. Isolamento por tenant — GO

Tentativas de violação:

- **Leitura nova com dado de tenant?** Só `Job.fromId(worker, id)` sobre a **própria** fila, com o id que o
  BullMQ acabou de emitir. Resultado vai para `console.warn` (log interno do servidor), não para resposta HTTP
  nem para outro tenant. Não há caminho de entrada de usuário até o id.
- **Reprocessamento entrega dado de um tenant a outro?** O reprocessamento usa o **mesmo** `job.data`
  (`tenantId` gravado pelo servidor no enfileiramento) e o processador relê tudo por `tenantId`
  (`FilaNotificacoes.ts:5-8`, `ProcessarNotificacaoService`). A trava maior não altera dados do job. As
  varreduras de pagamento/assinatura já são globais por desenho (0013/0029) e escrevem com `tenantId` em todo
  `updateMany` (`EscritorPagamentoReserva.ts:545-590`).
- **Log com dado pessoal?** Só ids (`tenantId`, `reservaId`) e o tipo — mesmo padrão dos logs existentes
  (`ReembolsarSessaoService.ts:82`, `falhaGenerica`). Nenhum e-mail/nome/telefone.

Não consegui construir cenário de vazamento.

## 2. Entitlement — GO

Nenhum recurso de módulo novo. O worker não é rota; o que ele faz (enviar aviso, reconciliar) não muda, e a
decisão de enviar continua nos portões do `ProcessarNotificacaoService` (intocados). Reprocessar um job não
cria envio que a primeira execução não faria: a marca do #157 pula o repetido.

## 3. Superfície pública — GO

Nenhuma rota `public/*` nasce ou muda; nenhum rate-limit, schema zod ou contador anti-abuso é tocado. Efeito
indireto conferido: o teto `notif:destino:*` não conta envio pulado (#157) — e a trava maior **reduz** os
reprocessamentos, ou seja, reduz pressão sobre esse teto em vez de aumentar.

## Observações (não bloqueiam)

- G1 O `vigiarWorker` não pode engolir erro que não seja de trava: o filtro tem de ser por **prefixo exato**
  das mensagens do BullMQ 6.1 (`could not renew lock for job `, `Missing lock for job `), com V4–V6 cobrindo.
  Regex frouxa esconderia erro operacional (não invariante, mas observabilidade).
