# invariantes-guard — [0022] Carrinho sem horários sobrepostos

- **Alvo:** `spec.md`, `plan.md` e `tasks.md` desta pasta, contra o código de `staging`
  (2026-09-24). Nenhum arquivo alterado.

## Veredito

| Invariante | Veredito | Resumo |
|---|---|---|
| 1. Isolamento por tenant | **GO** | Nenhuma consulta nova. O hold compara só os itens do próprio corpo, cujos serviços são lidos por `{ id, tenantId }`. O reagendamento compara com `reserva.itens`, lidos por `{ id: reservaId, tenantId }`. |
| 2. Entitlement | **GO** | Nenhuma rota nova ou alterada. Hold com `rateLimitPublicoCriacao, comEntitlement`; router privado com `ensureAuthenticated → withTenant → ensureEntitlement`. |
| 3. Superfície pública endurecida | **GO** | A rota pública fica mais estrita, sem I/O novo e sem dado novo exposto. |

## Cenários tentados (invariante 3)

- **Mesmo instante com offsets diferentes** (`14:00-03:00` e `17:00Z`): falha. Os dois viram ms
  por `DateTime.fromISO(...).toMillis()`, e a comparação é numérica.
- **Truque de duração:** falha. O `fimMs` vem do snapshot do serviço no servidor, não do cliente.
- **`permiteServicosRepetidos`:** só pula a checagem de serviço repetido; a de sobreposição roda
  sempre.
- **DoS:** no máximo 10 pares em memória (`MAX_ITENS_CARRINHO = 5`), sem I/O no laço.
- **Oráculo:** a checagem roda antes da revalidação no motor, então o `409` só reflete o próprio
  corpo e não revela nada de outras reservas.
- **Agendar:** nenhuma chamada de rede nova; o lembrete usa o estado local do carrinho.

## Achados

- **A1 — corrida no reagendamento** (travas por profissional e instante). → R3 da spec, aceita.
- **A2 — o teste do próprio item** deve dizer que passa porque o item é excluído da comparação. →
  T-API-2.

## Observações para o roadmap

- **O1 — carrinho dividido:** duas reservas de um item cada, no mesmo horário, continuam
  possíveis (a regra é por carrinho; o agendar é anônimo). → R4 da spec.
- **O2 — duração divergente:** se o lojista mudar a duração no meio da sessão, o bloqueio do
  cliente pode divergir do servidor. O servidor continua sendo a barreira (e o `fim` agora vem do
  slot, que o servidor calculou).
- **O3 — `ReagendarPicker` sem desabilitar** os horários que colidem com a própria reserva.
- **O4 — flag por tenant** para atendimento simultâneo (R1 da spec).
