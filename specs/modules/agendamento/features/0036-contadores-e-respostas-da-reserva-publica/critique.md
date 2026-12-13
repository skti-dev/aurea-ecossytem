# Crítica — [0036] Contadores e respostas da reserva pública

Leitores independentes: **api** (premissas, D1–D4, tasks) e **agendar/painel** (consumo das respostas que mudam).
Achados conferidos na fonte antes de entrar aqui.

**Veredito: GO com ajustes** (confiança: alta). Nenhuma premissa ❌; o NO-GO desta rodada vem do guard (A1, ver
`invariantes-guard.md`).

## Achados

- **CR1 — ajuste (alto).** D4/critério 5 prometem "responde e enfileira a notificação" com o Redis fora, mas a fila
  (`BullMqFilaNotificacoes.ts:22-25`, `maxRetriesPerRequest: null`) **espera** o Redis voltar: o `aoConfirmar`
  (`confirmarReservaDoHold.ts:63`) pendura e o cliente fica em "Confirmando…" até o timeout do proxy (~100 s, 524 sem
  CORS). Hoje o `liberarTravas` falha antes e dá 500 rápido — o D4 trocaria isso por um spinner. Mesmo vetor no
  `aposConfirmar` do Finalizar (`FinalizarPagamentoService.ts:358-362`) e no `aoCancelar` do cancelar por token.
  **Correção:** prazo no enfileiramento pós-commit (fail-open com aviso); critério 5 reescrito; teste com fila que
  nunca resolve; `aoCancelar` registrado como resíduo.
- **CR2 — ajuste.** O D3.4 quebra três testes da 0035 que a A4 dava como verdes (`IniciarPagamentoService.spec.ts:813`,
  `:823`, `:860` injetam `new Error(...)` e esperam 503). **Correção:** fixtures com `RedisIndisponivel` + um caso com
  `Error` cru ⇒ relançado.
- **CR3 — ajuste.** O invólucro do Iniciar troca desfechos já decididos por 503 quando o `devolverTudo` que vem depois
  lança: `429` (`:240`), `limite` (`:307`), `422 DADOS_RECUSADOS_PELO_PAGAMENTO` no `falhaNoCreate` (`:605-635`). E se o
  `incrementarPorIp(chaveIp)` lança, o `pagamentotenant` já contado não volta. **Correção:** devolução melhor-esforço
  nesses pontos; o contador do tenant (incremento conhecido) é devolvido.
- **CR4 — ajuste.** A1 das tasks não roda: o mock de `contadores.spec.ts:15-26` não tem `ReplyError` nem `set`/`get`.
  **Correção:** `vi.importActual("ioredis")` para o `ReplyError`; `set`/`get` no mock.
- **CR5 — ajuste.** `minhasReservas.http.spec.ts:83` também reseta por endereço; o `::1` vira `0:0:0:0::/64`.
  **Correção:** na A6, reset por `chaveDoIp`.
- **CR6 — nota.** Com `keyGenerator` próprio o `express-rate-limit` 7.5.1 deixa de rodar `validations.ip`/`trustProxy`/
  `xForwardedForHeader` (`dist/index.cjs:655-660`) nos cinco limitadores — some o aviso do túnel sem `TRUST_PROXY`.
  **Correção:** registrar; guarda estrutural "todo `rateLimit({` de `rateLimitPublico.ts` tem `keyGenerator: …chaveDoIp`".
- **CR7 — nota.** Falta um teste HTTP com dois IPv6 do mesmo /64 dividindo o `holdsip` no `/reservas/hold` (a A6 só
  prova o import). **Correção:** acrescentar.
- **CR8 — nota.** `tentarSegurar` que lança no meio do laço NX (`CriarHoldService.ts:199-210`) deixa as chaves já
  tomadas por 5 min. **Correção:** o mesmo `desfazer(false)`, incluindo a chave que lançou (compare-and-delete).
- **CR9 — nota.** Tabela do D3 incompleta: também passam a 503 o cancelar/reagendar do painel, o webhook (via
  `comTrava`), `POST /onboarding` e `/onboarding/reenviar` (`EnviarEmailService.ts:105`). Painel: só melhora a
  mensagem (`painel/src/lib/erros.ts`, mutations com `retry: 0`). Comentário de `EntrarConsumidorService.ts:49-50`
  ("responde 500") fica obsoleto. `ReplyError` `LOADING`/`READONLY` segue 500 (resíduo).
- **CR10 — nota.** Um aviso por requisição com o Redis fora inunda o log, ao contrário da sentinela. **Correção:**
  aviso no máximo uma vez por minuto, com a contagem suprimida.
- **CR11 — nota (agendar).** A premissa "o agendar não muda" se sustenta: mutations com `retry: 0`, mensagem do servidor
  para código desconhecido, `503` passageiro; nenhuma tela reage a `500` especificamente. A situação melhora (D4).

## Rodada 2 — incorporação

CR1–CR11 incorporados em spec (D4, D5, critério 5, tabela do D3, resíduos), plan (T2, T5, T6, T7) e tasks (A1–A9).
