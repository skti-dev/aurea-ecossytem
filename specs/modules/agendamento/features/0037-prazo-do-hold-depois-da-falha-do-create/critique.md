# Crítica — [0037] Prazo do hold depois de uma falha do `create`

- Veredito: **GO com ajustes** — confiança **média-alta**
- Leitor adversarial independente (api), 2026-10-06. Todos os ajustes incorporados na rodada 2 do spec/plan/tasks.

| # | Severidade | Achado | Evidência | Incorporado |
|---|-----------|--------|-----------|-------------|
| CR1 | ajuste (quase bloqueante) | A leitura do `antes` com `select` colide com o mock que trata "toda `reserva.findFirst` com `select`" como a releitura do `restaurar`, e com o `toHaveLength(1)` das releituras | `IniciarPagamentoService.spec.ts:777-783`, `:917-918` | Conferido na fonte. O `antes` é lido **sem `select`** (linha inteira). `encurtarPrazoDoHold` entra no mock base do escritor |
| CR2 | ajuste | A igualdade de `expiraEm` não identifica "a minha extensão": `prazoReserva` tem resolução de **segundo**, e duas execuções no mesmo segundo (trava `pagamento:<id>` perdida) gravam o mesmo valor | `IniciarPagamentoService.ts:223-224` | Mesmo achado que o A1 do guard. Escritor confere "nenhuma sessão viva no pagamento" na mesma transação (D3) |
| CR3 | nota | O 9b pode **encurtar** sozinho (X grava `P_X < P_Y`). Nesse caso o desfazer não escreve nada, porque `antes > gravado` | `:303-306` | Registrado como R4 |
| CR4 | nota | Premissas conferidas: piso seguro; leitura no corpo segura com repetição; `TIMESTAMP(3)`; zumbi do F7; retry do idempotência; detectores só 4xx | `ocupacao.ts:81-83`, `idempotencia.ts:33-43`, `errosStripe.ts:29-51` | — |
| CR5 | ajuste | Faltava documentar: erro lançado por dentro do `falhaNoCreate`; `registrarSessao` com `count 0` (é sucesso); 401/403/429 em F7; F4 é praticamente inalcançável; a regra do F8 é "nenhum Checkout vivo", não "os tetos"; `RedisIndisponivel` | `:351-358` | Spec, tabela de desfechos e D1 |
| CR6 | ajuste | O G2c afrouxaria se só listasse o método por nome | `ocupacao.gate.spec.ts:171` | O G2c exige o `>=` antes da escrita, `expiraEm` por igualdade no `where` e `data` só com `expiraEm`. O G4 planta as variantes |
| CR7 | nota | Fixar a ordem encerrar → devolver → reler conta → desfazer. O U1 prova a ligação com o `restaurar`, não o TTL real (o banco é mock) | — | U17 (ordem). U1 reformulado |
| CR8 | nota | O T6 é viável com `$transaction` reimplementado. O desfazer se distingue do 9b pelo `expiraEm` no `where` | `pagamento.http.spec.ts:250-252` | T6 |
| CR9 | nota | O piso muda a semântica do título quando o `antes` está perto de vencer | — | Título e D2 |
