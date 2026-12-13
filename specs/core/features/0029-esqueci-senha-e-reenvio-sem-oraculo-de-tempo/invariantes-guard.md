# invariantes-guard — [0029] Esqueci-senha e reenvio sem oráculo de tempo

- Data: 2026-10-07 · quatro passadas sobre o plano (leitores independentes a cada uma)
- **Veredito final (rodada 4): GO com ajustes** — invariante 1 GO, invariante 2 GO (n/a), invariante 3 GO com ajustes
  (todos incorporados).

## Histórico

| Rodada | Freio do plano | Veredito inv. 3 | Cenário que derrubou |
|---|---|---|---|
| 1 | descarte com 32 tarefas em andamento | **NO-GO** | **V1:** 31 vagas presas por reenvios de pendentes **próprios** elegíveis (envio longo) + reenvio da vítima + canário: o e-mail do canário chega ou não conforme a vítima tem pendente. O mesmo canal já existia no `POST /onboarding` (0027) |
| 2 | 32 + fila FIFO 1024 | **NO-GO** | V1 de novo: 1024 reenvios **baratos** (e-mail aleatório, nenhum teto por conta/destino) enchem a fila; ~1060 pedidos por rodada, ~212 redes /64 |
| 3 | admissão por chegadas (50/s) + teto físico da fila + envio fora da vaga + migração do cadastro | **NO-GO** | `bcryptjs` do cadastro na thread principal (~13 hashes/s) engasga o laço de eventos; um `await` a mais vira segundos de vaga presa e o teto físico da fila fica alcançável sem degradar o banco |
| 4 | **descarte só por chegadas**, fila sem teto, concorrência 8, cadastro **não** migra | **GO com ajustes** | — |

Lição registrada no D4: **todo descarte que lê ocupação vaza**, porque a ocupação é função da duração e a duração é
função do segredo — e o atacante consegue esticar a diferença.

## Rodada 4 — evidências

- **Inv. 1:** `tenantId` do token vem do `User` lido no servidor (`SolicitarRedefinicaoSenhaService.ts:87`); a lógica só
  muda de lugar.
- **Inv. 2:** rotas de conta/cadastro, fora do portão por desenho.
- **Inv. 3:** descarte depende só de `chegadas`; admitido sempre roda; nada aguardado antes do `202`. Teto por destino
  com chave por endereço (`EnviarEmailService.ts:102-109`) — sem contador global compartilhado. Memória da fila e custo
  de esgotar a admissão conferidos.

## Ajustes (todos incorporados)

| # | Rodada | Ajuste | Onde |
|---|---|---|---|
| G1 | 1 | Freio não pode descartar pela ocupação | D4 (rodada 4) |
| G2 | 1 | Declarar descarte silencioso sob degradação | #203 |
| G3 | 1 | Declarar corrida do teto por conta do esqueci | #204 |
| G4 | 1 | Gate por lista de permitidos | D6 |
| R2-3 | 2 | Prender argumentos do `disparar` e assinatura do `execute` | D6 |
| R3-1/2 | 3 | Tirar o bcrypt do problema; teto da fila inalcançável ou ausente | D4 (cadastro fora; fila sem teto); #205, #206 |
| R3-3 | 3 | Gate proíbe leitura de ocupação no descarte; prende construtor | D6 |
| R3-4 | 3 | Declarar cota/sockets do provedor de e-mail | #207 |
| R4-1 | 4 | Gate: `descartar(` uma vez, sob `chegadas > admissoes`; `entrar`/`comecar` com forma fixa; `estado`/`naFila` proibidos | D6, plan Gate item 5, T6 |
| R4-2 | 4 | Atraso do canário **acumula** no esqueci — aceito só porque o E27 já entrega "o `User` existe" | D4 |
| R4-3 | 4 | Custo do engasgo: o login (160/h por /56) é ~8× mais barato que o cadastro | D4 |
| R4-4 | 4 | Log de descarte uma vez por janela | D4, plan, T1 |
| R4-5 | 4 | Regex do gate tolerante ao formatador | D6 |
