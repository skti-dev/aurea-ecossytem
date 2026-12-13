# Crítica — [0040] Fila de notificações sem `lazyConnect`

- Veredito: **GO com ajustes** — confiança **alta**
- Leitor adversarial único (só a api é afetada), 2026-11-10, conferido na fonte instalada (`bullmq@6.1.0`,
  `ioredis@5.11.1`). Nenhuma premissa ❌ no mecanismo nem nas invariantes. Uma afirmação da D4(b) não se sustenta
  (CR1, **média**). Os achados baixos vão para "Riscos aceitos" pela **regra do congelamento**, sem item novo no roadmap.

## Premissas conferidas (tentativas de falsificar que falharam)

- **Mecanismo do defeito.** `waitUntilReady` no estado `wait` faz `return client.connect()`
  (`bullmq/dist/cjs/classes/redis-connection.js:191-193`). O `connect()` do ioredis rejeita no primeiro `close`
  (`ioredis/built/Redis.js:218-221`). `this.initializing = this.init()` (`redis-connection.js:153`) e o `get client()`
  devolve essa promessa (`:237-239`), então a rejeição é para sempre. ✅
- **Sem `lazyConnect`, o `add` da queda espera e completa.** Status `connecting`/`reconnecting` cai no `await` de
  `ready`/`end` (`redis-connection.js:200-230`). A `retryStrategy` da fábrica nunca devolve `null`
  (`conexaoRedis.ts:200-201`), então `end` não chega sozinho e o `init` resolve no `ready`. ✅
- **O socket já abria na construção.** Com ou sem a opção, o `new Queue` chama o `init` no construtor
  (`redis-connection.js:153`), e no estado `wait` isso é `connect()`. O momento em que o socket abre não muda, e a
  reconexão em segundo plano (com os avisos da sentinela) também não. ✅
- **Desligamento (core/0024) inalterado.** Conexão passada como instância ⇒ `shared: true`
  (`bullmq/dist/cjs/utils/create-backend.js:42`), e o `close` da `RedisConnection` não mexe no cliente
  (`redis-connection.js:506`). Com o Redis fora o status fica `initializing` e o `close` não espera nada, o mesmo que
  já acontecia com o `initializing` rejeitado. A conexão é fechada pela etapa 3 (`desligamento.ts:168-180`):
  `disconnect()` fora de `ready`. ✅
- **Chamadores.** Todo uso da `AgendarNotificacaoService` em requisição passa pelos cinco `comPrazo` da D3
  (`confirmarReservaDoHold.ts:73`, `FinalizarPagamentoService.ts:362`, `CancelarReservaPainelService.ts:280`,
  `CancelarReservaPorTokenService.ts:92`, `ReagendarItemService.ts:89`). `PagarNoLocalService.ts:86` e
  `ConfirmarReservaService.ts:151` só repassam para o `confirmarReservaDoHold`. Chamada direta da fila sem prazo só existe
  em `ReconciliarPagamentosService.ts:238`, dentro do worker (R3 da spec), e ela tem `try/catch`. O `comPrazo` engole
  rejeição tardia (`comPrazo.ts:10`) e o timer tem `unref` (`:15`). ✅
- **Nenhuma suíte HTTP depende da rejeição imediata.** 17 specs fazem `registerInstance("FilaNotificacoes",
  new FilaNotificacoesMemoria())` e 2 registram uma fila própria. As que não registram (`requisicaoPropria`,
  `limitadoresAnonimos`, `onboarding`, …) param antes do serviço (401/403/rate-limit) ou não tocam reserva. O
  `workers.spec.ts` usa `Queue` falsa e `criarConexaoRedis` falso (`:21-47`). ✅
- **Escopo.** Só `BullMqFilaNotificacoes.ts:25` e `RedisHoldStore.ts:29` têm `lazyConnect` em `src/`. Os workers
  (`notificacoes/worker.ts:21`, `pagamentos/worker.ts:34`, `reconciliacao/worker.ts:70`) e as duas `new Queue` de
  repetíveis (`pagamentos/worker.ts:49`, `reconciliacao/worker.ts:132`) já nascem sem a opção. A
  `BullMqFilaAvisosConta` da 0037 também nasce sem ela (branch `feat/0037…`). O hold fica fora com razão: não usa o
  BullMQ, e o `maxRetriesPerRequest: 1` falha rápido de propósito. ✅
- **K7 fica vermelho com a classe antiga.** `toHaveBeenCalledWith("notificacoes", { maxRetriesPerRequest: null })`
  compara contra `{ maxRetriesPerRequest: null, lazyConnect: true }` e falha, porque `lazyConnect: true` não é
  `undefined`. O `not.toHaveProperty("lazyConnect")` do K6 também falha. ✅
- **Invariantes.** Sem rota, query, payload nem job novo. Na confirmação anônima, a resposta continua limitada a ~3 s
  pelo `comPrazo`, e antes era imediata (com a fila morta). Nada novo fica observável pelo anônimo além do tempo, que
  já valia para a fila nascida com o Redis no ar. ✅

## Achados

| # | Severidade | Achado | Evidência | Ajuste sugerido |
|---|-----------|--------|-----------|-----------------|
| CR1 | **média** | A D4(b) diz que o K6 com `not.toHaveProperty("lazyConnect")` impede que "um worker ou fila futura" reintroduza a opção. **Falso:** o K6 só constrói as quatro peças fixas e ainda trava a lista exata de rótulos (`workers.spec.ts:131-137`). Uma fila nova não entra no laço. O defeito chegou na 0037 justamente por cópia ("mesma forma da `BullMqFilaNotificacoes`", CR1 da 0037), e a `BullMqFilaAvisosConta` não é construída por nenhum teste deste tipo. | `workers.spec.ts:128-143`; `commandTimeout.gate.spec.ts:20,27-30,56-62` (o padrão de lista fechada que já existe para opções de conexão) | Pôr a guarda onde ela pega o futuro: estender o `commandTimeout.gate.spec.ts` (ou criar um gate irmão) com `/\blazyConnect\s*:/` e lista FECHADA = `["src/shared/infra/contadores/RedisHoldStore.ts"]`, sobre os mesmos arquivos `TOCA_O_REDIS`, com o comentário apontando esta spec e o CR1 da 0037. Manter K6/K7 como estão. Acrescentar o gate ao T2 e ao "Dentro" do escopo. |

## Riscos aceitos (baixos — regra do congelamento, sem item no roadmap)

- **CR2 — rótulo K7 repetido.** `workers.spec.ts` já tem um `K7` (`:185`, core/0024) e dois `K6` (`:128`, `:168`).
  Um terceiro rótulo repetido confunde quem lê a falha. Sugestão sem custo: chamar o novo de `K8` ou prefixar
  `[agendamento/0040]` no nome.
- **CR3 — a D4 diz que o teste comportamental "precisa de um Redis real". Isso só vale pela metade.** A metade que
  distingue o defeito dispensa Redis: com uma porta fechada, `add` rejeita na hora com `Connection is closed.` quando há
  `lazyConnect`, e fica pendente sem ele. Isso pegaria também uma troca de semântica numa atualização do BullMQ ou uma
  opção padrão nova na fábrica (o K7 mocka o `criarConexaoRedis` e não vê nenhuma das duas). Aceito: com o CR1, a regressão
  provável (alguém copiar a opção) já fica coberta, e a medição de T3 cobre o resto.
- **CR4 — `add` pendente durante o desligamento.** Com o Redis fora, um `add` em espera resolve o `init` no `end` do
  `disconnect()` da etapa 3 (`redis-connection.js:212-224`, status `end` sem `lastError`) e depois rejeita com
  `Connection is closed.`. Nos ganchos, o `comPrazo` engole. No `avisarDevolucao`, sai um
  `console.warn("e-mail de devolução não enfileirado…")` durante o encerramento, e o aviso se perde (a marca já foi
  gravada). Antes era pior: a fila morta perdia o aviso na hora, mesmo sem desligamento. Ruído de log apenas.
- **CR5 — confirmação anônima mais lenta durante a queda** (~3 s, contra a rejeição imediata da fila morta). É o
  desenho da 0036 para a fila nascida no ar. O hold, que é fail-closed com prazo próprio, continua decidindo antes.

## Tasks ↔ plano

T1 e T2 batem com o plano. Com o CR1, o T2 ganha o gate (vermelho com um `lazyConnect:` plantado numa fila BullMQ
qualquer, verde com só o hold), e o "Arquivos por app" do plano ganha `commandTimeout.gate.spec.ts` (ou o arquivo do
gate novo). Sem rollback especial: a correção é uma opção e um comentário.
