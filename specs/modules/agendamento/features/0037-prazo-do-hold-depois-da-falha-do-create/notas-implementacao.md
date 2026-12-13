# Notas de implementação — [0037] Prazo do hold depois de uma falha do `create`

Branch `fix/0037-prazo-do-hold-depois-da-falha-do-create`, a partir de `staging`. Os validadores deram GO com ajustes
(sem NO-GO), e a rodada 2 foi incorporada antes do código.

## Conferido fora dos testes

- **Mutação nos testes de unidade:** com o F7 trocado para "encurta" e o piso zerado, 4 casos novos falham (U9, U11,
  U11b, U12). Revertido.
- **`prolongar` encurta o TTL:** `RedisHoldStore` (`PEXPIRE` pelo segredo) e `HoldStoreMemoria` (`expiraMs = agora +
  ttl`) aceitam um TTL menor. É o que faz o `restaurar` espelhar o prazo devolvido.
- **Gate:** antes da classificação, o G2 do `ocupacao.gate.spec.ts` acusou o `encurtarPrazoDoHold` como "ocupa", o que
  prova que o detector o via. O G2c tem uma contraprova e 7 variantes plantadas.

## Desvios do plano

- Nenhum de comportamento.
- Além das tarefas, o teste HTTP tem um **H4**: outra sessão viva ⇒ o prazo não volta. Prova o A1 pela cadeia real, com
  o Escritor de verdade.

## Resultado

- `pnpm --filter @aurea/api` typecheck e lint (arquivos tocados) limpos.
- Testes: 2200 em 126 arquivos, mais os 4 HTTP novos (o `pagamento.http.spec.ts` foi de 49 para 53).
- Falta o teste no browser (Augusto): pagamento recusado pelo Stripe (ex.: Pix desligado na conta de teste) ⇒ desistir
  ⇒ o horário volta a aparecer em ≤ 5 min.
