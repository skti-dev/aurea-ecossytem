# Invariantes-guard — [0037] Prazo do hold depois de uma falha do `create`

Guardião adversarial independente, 2026-10-06. Leu specs e código; não rodou nada.

| Invariante | Veredito | Resumo |
|-----------|----------|--------|
| 1. Isolamento por tenant | **GO** | A escrita usa `{ id, tenantId, status: "hold", expiraEm }`. A leitura do `antes` usa `{ id, tenantId, status: "hold" }`, no mesmo `tx`. `reservaId` e `tenantId` vêm do pagamento e da reserva já validados por `{ …, tenantId }` (`IniciarPagamentoService.ts:127-135`) |
| 2. Entitlement | **GO** | Nenhum caminho novo ao Stripe nem rota nova. `pagamentoWriters.gate` não é afetado (o método grava `reserva`, no escritor único) |
| 3. Superfície e overbooking | **GO com ajustes** | Nenhum cenário de violação plausível para um atacante anônimo. Há um cenário raro e interno de overbooking, o A1 |

## Achados

- **A1 (média, baixa probabilidade): a igualdade de valor não prova que o prazo é nosso.**
  - Com a trava `pagamento:<id>` perdida (0033), A e B fazem o 9b no mesmo segundo e gravam o mesmo `P`.
  - B cria o Checkout `C_B`, vivo e pagável. A falha em F3, F5 ou F6, e a escrita condicional casa.
  - O horário volta à agenda com `C_B` vivo, e o pagamento tardio vira `"conflito"`.
  - **Incorporado (D3):** `encurtarPrazoDoHold` só encurta, na mesma transação, se o pagamento não tem **nenhuma** sessão viva (`SESSOES_VIVAS`, inclui `criando`). É o mesmo padrão do `liberarReserva` do `encerrarSessao` (`EscritorPagamentoReserva.ts:213-226`). U16 cobre a colisão.
- **3a, alongar ou reocupar:** sem violação.
  - O banco guarda o `gravado` (futuro) a chamada inteira, e o predicado de ocupação é `expiraEm > agora` (`ocupacao.ts:88-90`).
  - O `restaurar` só faz `prolongar` com o segredo (`RedisHoldStore.ts:86-88`), nunca NX.
- **3b, F1–F9:** só o A1 quebrava a regra.
- **3c, atacante anônimo:** sem violação.
  - O desfazer roda depois da prova de dono (`conferirDonoDoHold` ou o hash) e só mexe na reserva do próprio chamador.
  - Nunca gera um prazo maior que o de hoje.
- **3d, resposta pública:** sem mudança e sem vazamento. O log leva só os ids, como o `restaurar`.
- **3e, gate:** o G2c tem que **apertar**.
  - `expiraEm` por igualdade no `where`, recusando `{ gt… }`.
  - `data` só com `expiraEm`.
  - O G4 planta essas variantes.
  - **Incorporado** (plan §4).
- **Menores:**
  - Ler o `antes` no `tx`: incorporado.
  - Trocar o U12 irreal por um caso de colisão: incorporado (U16).
  - A trava `pagamento:<id>` cobre `relerConta` mais o desfazer, porque é renovada pelo `comTrava` (0033) enquanto o corpo roda.
