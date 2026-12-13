# Critique — [0025] Redis pendurado e respostas passageiras

- Data: 2026-10-06
- Leitor adversarial: api (único app afetado)
- **Veredito: GO com ajustes → GO (rodada 2)** — confiança **alta**

## Rodada 1: achados e destino

| # | Sev. | Achado | Destino |
|---|------|--------|---------|
| 1 | ajuste | `import { ReplyError } from "ioredis"` quebra os mocks parciais de `conexaoRedis.spec.ts:11-24` e `contadores.spec.ts:15-26`: o vitest lança `No "ReplyError" export is defined on the mock` quando o código lê o export, e a sentinela leria. | Mocks com `importOriginal`; detector testa mensagem/`code` antes do `instanceof` (plan §1, T1) |
| 2 | ajuste | O gate do `commandTimeout` reprovaria o próprio comentário do plano. | `semComentarios` + `src`/`scripts` + regex `opção:`, mais uma asserção em tempo de execução (plan §4, T6) |
| 3 | ajuste | Rede zumbi: o `commandTimeout` não recicla o socket (`Command.js:191-199`). Com `keepAlive` = padrão do SO, o 503 duraria ~15 min. | **D11**, `socketTimeout: 3000`, provado no spike 4 (`DEBUG SLEEP 8`) |
| 4 | nota | D5 confirmado: o `error` do ready-check é o `Command timed out` original. | — |
| 5 | nota | Nenhum outro caminho de rejeição no hold. O `ReplyError` é o mesmo do parser. `OOM`/`NOREPLICAS` explícitos. | D4 |
| 6 | ajuste | "Segredo que ninguém mais conhece" é falso no NX do iniciar pagamento (`segredoHold` do cliente). | Texto corrigido em D8, Invariantes e plano §2 |
| 7 | nota/ajuste | FIFO confirmado (`sendCommand` síncrono). O `.catch` sobre o `undefined` de um mock resetado trocaria o erro. | `Promise.resolve(…)` (plan §2, T3) |
| 8 | ajuste | O gate pós-commit era fraco ("linha anterior"). O `ReconciliarPagamentosService.ts:238` ficava sem menção. | Regex em várias linhas e exceção nomeada (plan §4, T5) |
| 9 | nota | Nenhum comando longo legítimo na conexão do hold. Arranque a frio e event loop parado podem dar 503 espúrio. | Risco 4, medido no T8 |
| 10 | nota | O `quit()` rejeita com o Redis pendurado e o socket fica aberto. | **D13** |
| 11 | ajuste | "Toda rota ≤ 3 s" não se sustentava (iniciar pagamento ≈ 4 s+), e o T7 só cobria a fase de conexão. | Tabela de pior caso por rota (critério 1), D12, T7 modo (ii), limite de 6 s |
| 12 | ajuste | Viabilidade do T7: o `env.REDIS_URL` é mutável; registrar a `FilaNotificacoesMemoria`; limpeza dos sockets. | T7 |
| 13 | ajuste | O mock do T3 não capturava as opções. | T3 |
| 14 | nota | Cobertura tasks↔plano: faltavam os mocks, o caminho `ready`→mudo e o arranque a frio. | T1, T7, T8 |
| 15 | nota | Nenhum gate afrouxa. | — |
| 16 | nota | Offline queue da fila sem teto; o worker gasta no máximo uma tentativa por queda. | Risco 7 |

## Dimensões (rodada 2)

- **Produto:** resolve #174 (pendurado ⇒ 503 com prazo, sem fantasma, fila pós-commit com prazo) e #180 (LOADING,
  READONLY e MASTERDOWN ⇒ 503). A rede zumbi também entra (D11).
- **Direção cross-app:** só api, sem contrato. Os códigos 503 já existem.
- **Invariantes:** ver `invariantes-guard.md`. A ocupação segue no banco (0034).
- **Padrões:** PT-BR, gates por varredura no molde dos existentes, constantes nomeadas.
- **Escopo/rollback:** sem migration; reverter o merge basta. O que ficou fora vai para o roadmap (#183–#185; G6 = #177).
- **Premissas:** todas ✅, exceto a forma de `LOADING`/`MASTERDOWN` (⚠️ documental; o teste usa `ReplyError` real). Nenhuma ❌.
