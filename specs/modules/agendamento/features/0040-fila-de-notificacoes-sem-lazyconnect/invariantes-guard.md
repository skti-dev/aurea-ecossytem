# Invariantes-guard — [0040] Fila de notificações sem `lazyConnect`

- Veredito: **GO** em isolamento e entitlement; **GO com ajustes** em superfície pública (só redação/teste, nenhum
  NO-GO). Leitura de spec+plan+tasks e do código atual da `apps/api`, 2026-11-10. Nenhum achado de severidade média
  ou maior; os baixos vão para "Riscos aceitos" (regra do congelamento) ou como ajuste de tarefa.

## 1. Isolamento por tenant — GO

A mudança é uma opção de conexão (`BullMqFilaNotificacoes.ts:23-26`). Nenhuma query, payload ou job novo: o job
segue `{ tenantId, reservaId, tipo }` (`AgendarNotificacaoService.ts`, `this.job(tenantId, reservaId, …)`) e o
render relê por tenant. A fila é um singleton por processo, não por tenant — já era; um job atrasado pela queda entra
com o mesmo `tenantId` que tinha. Não há caminho em que a espera troque ou misture donos. Não falsifica.

## 2. Entitlement — GO

Nenhuma rota nova ou alterada. Os cinco ganchos (`confirmarReservaDoHold.ts:73`, `FinalizarPagamentoService.ts:362`,
`CancelarReservaPainelService.ts:280`, `CancelarReservaPorTokenService.ts:92`, `ReagendarItemService.ts:89`) rodam
depois da decisão de negócio já tomada atrás dos mesmos guardas de hoje (`ensureEntitlement("agendamento")` no
painel; carve-out do token no público). O `BullMqFilaNotificacoes` não importa nada de cobrança — o grafo do
`cobranca.gate.spec.ts` não ganha aresta. Não falsifica.

## 3. Superfície pública endurecida — GO com ajustes

Comparação pedida: **fila nascida com o Redis no ar** (hoje, caso comum) × **fila nascida com o Redis fora** (hoje
morta; depois da correção, igual ao caso comum). A correção não cria comportamento novo — leva o caso raro ao
desenho que a 0036 já validou para o caso comum.

Cenários tentados:
- **Oráculo de tempo.** Com o Redis fora, a rota anônima de cancelar por token passa de "responde na hora" (fila
  morta) para "responde em ~3 s" (`comPrazo`, `PRAZO_ENFILEIRAR_POS_COMMIT_MS`). O bit exposto é "a infra de fila está
  fora" — nenhum dado de tenant, e o mesmo bit já é exposto hoje (a) pela fila nascida no ar, com o mesmo 3 s, e (b)
  de forma muito mais direta pelo `503` do hold (`RedisHoldStore.ts:18-19,96`, `RedisIndisponivel`). O atraso só
  ocorre na **transição real** (`if (cancelou)`, `CancelarReservaPorTokenService.ts:89`), depois do `404` de token
  desconhecido/de outro tenant (`:62-64`) ⇒ não distingue token válido de inválido além do que o status já diz. Não
  falsifica.
- **Acúmulo de promessas / fila offline do ioredis.** Cada `add` pendente fica na fila offline até o Redis voltar
  (`comPrazo.ts:10` engole a rejeição tardia). Volume que um anônimo controla: **um** enfileiramento por transição
  real de reserva (cancelar já cancelada é idempotente e não renotifica — `:85-89`; a transição é condicional). Criar
  reserva nova durante a queda exige o hold, que falha rápido (`maxRetriesPerRequest: 1`, `503`) ⇒ o anônimo só
  consegue gastar os tokens que já tinha antes da queda, cada um uma vez, e ainda sob `rateLimitPublicoCriacao(+Agregado)`.
  Teto ≈ nº de reservas confirmáveis/canceláveis existentes — o mesmo do caso "nascida no ar" (R2 da spec). Não
  falsifica.
- **Contorno de rate-limit.** Os limitadores públicos usam `MemoryStore` (`rateLimitPublico.ts`, sem
  `rate-limit-redis` em `src/`) ⇒ a queda do Redis não os desliga nem os afrouxa, e a mudança não os toca. O tempo da
  resposta não entra na janela do limitador (conta na entrada). Não falsifica.
- **Pendurar a resposta / esgotar conexões HTTP.** Limitado a 3 s pelo `comPrazo` (inalterado), com o timer
  `unref`. O `aoCancelarPeloCliente` encadeia `aoCancelar` → `finally { removerSePendente; enfileirar }`
  (`AgendarNotificacaoService.ts:68-77`): tudo isso corre **dentro** da promessa vigiada pelo prazo, então o
  encadeamento só atrasa o trabalho em segundo plano, não a resposta. Não falsifica.

## Achados

- **A1 — nome de teste colide (baixo).** O plano cria o "K7" em `workers.spec.ts`, mas já existe `K7`
  (`workers.spec.ts:185`, "em encerramento…") e `K7b` (`:213`); `K6` também já aparece duas vezes (`:128`, `:168`).
  Usar um id livre (ex.: `K8 [agendamento/0040]`) e citar o K6 como "o de `:128` (core/0025)".
- **A2 — R2 sem teto explícito (baixo, aceito).** A spec diz "volume = reservas confirmadas/canceladas durante a
  queda"; vale registrar no R2 por que o anônimo não amplia esse volume (hold `503` na queda + uma notificação por
  transição real + rate-limit em memória), para a premissa ficar auditável.
- **A3 — comentário do `comPrazo` (baixo, informativo).** `comPrazo.ts:5-6` já descreve o comportamento correto
  ("a fila espera o Redis voltar"); depois da 0040 passa a ser verdade sempre. Nenhuma mudança necessária.

## Ajustes

| # | Ajuste | Onde |
|---|--------|------|
| G1 | Renomear o teste novo para um id livre (`K8`), sem colidir com o `K7`/`K7b` existentes; referenciar o K6 pela linha | plan / T2 |
| G2 | Complementar o R2 com o teto do anônimo (A2) | spec (riscos) |
