# invariantes-guard — [0027] Corrida no reagendamento de itens da mesma reserva

- Data: 2026-09-25 · Alvo: plano (antes de implementar)
- **Veredito: GO** nas três.

## 1. Isolamento por tenant — GO

- A chave é `reagendar:<tenantId da sessão>:<reservaId>`. O `tenantId` vem do `withTenant`
  (`req.user.tenantId`), nunca do param.
- Tentativa de falsificar (um tenant trancando reserva de outro): mandar o `reservaId` de outra
  empresa só gera `reagendar:<meu tenant>:<id alheio>` — chave que nenhum reagendamento do outro
  tenant usa. A leitura segue `findFirst({ id, tenantId })` → 404.
- Tentativa (DoS no próprio tenant): um operador pode segurar reserva do próprio estabelecimento
  por até 30 s por requisição — já pode, hoje, mover/cancelar essas reservas. Não é escalada.

## 2. Entitlement — GO

Rota inalterada: `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`
(`routes.ts:89-92`).

## 3. Superfície — GO (privada)

Fail-closed: store indisponível → exceção antes de ler ou gravar. A trava não relaxa nenhuma
checagem; só acrescenta uma. O `409` novo não carrega dado nenhum além da mensagem fixa.

## Resíduos

Nenhum de invariante. O R2 (cancelamento concorrente → aviso e lembretes de cancelada) é
de notificação ao próprio consumidor da reserva, não vaza dado de terceiros; vai como #129.
