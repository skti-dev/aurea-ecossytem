# spec-critique — [0035] Miudezas do pagamento na reserva

**Rodada 1 — veredito: GO com ajustes (confiança alta).** Nenhum bloqueante. Leitor adversarial único (só api).

## Achados

- **CR1 — ajuste.** `restaurar(tocadas)` não cobre a chave em que o Redis lançou: o `eval` do `prolongar`
  (`RedisHoldStore.ts:42-45`) ou o `SET NX` pode ter sido aplicado antes do timeout/reset (`maxRetriesPerRequest: 1`,
  `:17`) ⇒ chave com ~43 min e banco não estendido. **Correção:** restaurar **todas** as `chavesDoHold` (seguro:
  compare-por-segredo e prazo do banco).
- **CR2 — ajuste.** `devolverTudo` dentro do `try` do 9a pode rodar duas vezes (crédito indevido no disjuntor); no 9b,
  `OcupacaoIndisponivel` cai no `catch` e depois no `count !== 1` — compensação em dois pontos rodaria duas vezes.
  **Correção:** `try` só nas chamadas ao Redis, resultado `ok|negou|lancou`; compensação única fora; ponto único no 9b.
  Teste com `devolver` lançando depois de 1 decremento. (= A1 do guard.)
- **CR3 — ajuste (decidir).** Com `sessoesCriadas = 3` e anterior `aberta` de outro meio (ou perto de vencer), o
  `tratarAnterior` expira no Stripe (irreversível) uma URL ainda pagável e só então a D2b responde `LIMITE`. Proposta:
  ler `sessoesCriadas` no `atual` e, no teto, responder `LIMITE` sem `expirarOuFinalizar`. Também: o "4º buraco" está
  superdimensionado — os ~43 min já vêm da 3ª sessão; o ganho real é não gastar contadores e responder honesto.
- **CR4 — nota.** A "devolução indevida por hold alheio recém-vencido" (D1) é praticamente inalcançável depois da 0034:
  exige que o hold alheio tenha o `expiraEm` encurtado (`encerrarSessao` com `liberarReserva`) dentro dos ≤ 8 s do
  `retrieve`. O efeito real da D1 é a leniência do passo 6. Reescrever a linha da tabela e não exigir prova no A2.
- **CR5 — nota.** O `devolver` tem **8** chamadores (`:207, :214, :238, :249, :252, :273, :284, :287`). Testar `false`
  num ramo com `cancelarReserva`/`encerrar` (nada se aplica: a transação inteira é desfeita, `emTransacao`).
- **CR6 — nota.** A D2b também troca `HOLD_EXPIRADO` por `PAGAMENTO_ENCERRADO` quando o `tratarAnterior` encerra o
  pagamento (`expired` ⇒ `encerrarPorFalha` ⇒ `vivas = 0`). Listar em "Contratos" e testar no A4.
- **CR7 — nota.** Com o Redis fora, `restaurar` + `devolverTudo` + `soltar` podem esperar a reconexão em sequência
  (`esperaMaximaMs: 2_000`). Parar o `restaurar` na primeira exceção do Redis.
- **CR8 — nota (testes).** `HoldStoreMemoria` usa `Date.now()` — conferir o `restaurar` pelos argumentos de um spy no
  `prolongar`; "hold vencido ⇒ solta" precisa de 2ª leitura diferente do `reserva.findFirst`; `pagamentoBase` sem
  `sessoesCriadas`; no Finalizar, `sessaoPagamento.findFirst` precisa de `mockImplementationOnce` na releitura.

## Conferido e correto

Redis estendido antes da releitura não decide ocupação (`CriarHoldService.ts:236, :270`); `ConfirmarReserva` já barra
com pagamento `em_andamento` (`:95`); `soltar` do `comTrava` nunca lança (`comTrava.ts:124-139`); `novaSessao` só em
`IniciarPagamentoService.ts:290`; ledger do webhook grava `"nada"`/`"conflito"` com 200 (`webhookRoutes.ts:92-98`), só
`"ocupado"` reentrega; status relido após `false` sempre tem destino; D4 consistente; gates sem mudança de lista.

## Rodada 2 — incorporação

Todos incorporados na spec/plan/tasks (rodada 2): CR1 (restaurar todas as chaves), CR2 (compensação única), CR3
(decidido: no teto, `LIMITE` sem expirar a anterior; texto do 4º buraco corrigido), CR4 (tabela e D1 reescritas), CR5,
CR6, CR7, CR8 (nos critérios e tarefas). Do guard: A1 (= CR2), A2 (redação), A4 (citado na D2); A3 registrado como R5.
