# invariantes-guard — [0035] Miudezas do pagamento na reserva

**Rodada 1 — veredito: GO com ajustes** (isolamento GO, entitlement GO, superfície GO com ajustes; agenda 0034 GO).

## Por que se sustenta

- **Isolamento:** as três leituras novas são por `{ id, tenantId }` (sessão no `devolucaoNaoCasou`, reserva com
  `status: "hold"` no `restaurar`, pagamento na pré-conferência). Chaves de `chavesDoHold(tenantId, itens)`
  (`conferirDonoDoHold.ts:10-12`), itens da reserva lida com `tenantId` (`IniciarPagamentoService.ts:111-114`), segredo
  sempre `entrada.segredoHold`; `prolongar`/`liberar` comparam o segredo (`HoldStore.ts:14-23`). Nenhuma escrita nova.
- **Entitlement:** POST em `rateLimitPublicoCriacao` + `comEntitlement` (`publicRoutes.ts:186-190`); o D3 só tira
  alcance da exceção webhook/job.
- **D3 sem dinheiro sem destino:** `devolverSessao` só falha fora de `aberta|processando|encerrada`
  (`EscritorPagamentoReserva.ts:398-410`); `criando` não chega ao `aoPagar` (`Finalizar:89`); `paga` tem destino;
  `reembolso_pendente` é do passo 2 do job; `reembolsada`/`reembolso_falhou` são terminais.
- **Agenda (0034):** o banco segue o único árbitro (9b inalterado); a ordem Redis → banco → compensação no Redis é a do
  `CriarHoldService` (`:200`, `:232`, `:270`).
- **D2b sem abuso:** pré-conferência antes de disjuntor/IP; o 9a sempre depois deles; responde só códigos existentes;
  fecha o caso `expirarOuFinalizar` → `encerrarPorFalha` (pagamento encerrado) antes de re-travar.

## Achados

- **A1 — ajuste.** O desenho do 9a (plan T3.2) chama `devolverTudo` dentro do `try`; se ele lançar no ramo "negou"
  (Redis instável), o `catch` roda `devolverTudo` de novo ⇒ crédito indevido no disjuntor/IP. **Correção:** o `try`
  envolve só `prolongar`/`tentarSegurar`; fora dele, `restaurar` + um único `semFalhar(devolverTudo)` + o erro. Teste.
- **A2 — ajuste de redação.** "Redis fora ⇒ 503 sem tocar banco nem Stripe" promete demais: Redis fora desde o início
  falha antes (500 no `conferirDonoDoHold`/`comTravaDoPagamento`, pré-existente); na janela do 9a, `abrir` e
  `tratarAnterior` podem já ter escrito. **Correção:** "no passo 9, Redis falhando ⇒ 503, sem estender a reserva nem
  criar sessão no Stripe".
- **A3 — nota.** O NX pelo hash passa a ocorrer antes da conferência do banco: se o hold venceu entre o passo 1 e o 9a,
  a chave fica com TTL longo até o `restaurar` soltá-la (ms; ~43 min só se o `restaurar` também falhar). Sem
  overbooking, não repetível como bloqueio.
- **A4 — nota.** Soltar a chave no `restaurar` não prejudica o dono: `ConfirmarReservaService` já recusa com
  `PAGAMENTO_EM_ANDAMENTO` quando há pagamento (`:91-100`); `PagarNoLocal` (`:71-72`) e `Situacao` (`:50`) aceitam o
  hash. Citar na D2.
- **A5 — nota.** D1 é estritamente mais segura (o `where` do `confirmarPago` e o passo 6 usam o mesmo `agora`).

Gates: `travas.gate.spec.ts:31` já lista o Iniciar; `pagamentoWriters.gate` não confunde leitura com escrita
(`:127-128`). Listas inalteradas.
