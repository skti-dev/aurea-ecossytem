# invariantes-guard — [0026] O reagendar do painel apaga os horários que colidem com a própria reserva

- Data: 2026-09-25 · Alvo: plano (antes de implementar)
- **Veredito: GO** nas três.

## 1. Isolamento por tenant — GO

Nenhuma consulta, rota ou campo novo. As funções leem só a `ReservaPainel` que a tela já tem, vinda
de rotas privadas (`ensureAuthenticated → withTenant → ensureEntitlement`) que montam a reserva com
`tenantId` (`ListarReservasPainelService`, `ListarImpactoExpedienteService`).

- Tentativa de falsificar: a decoração usar item de outra reserva/tenant. Não há de onde vir — a
  entrada é `reserva.itens` da própria prop.

## 2. Entitlement — GO

Nenhuma rota nova; o picker consome `horariosReagendar` e `reagendar`, já sob
`ensureEntitlement("agendamento")`.

## 3. Superfície — GO (não se aplica)

Painel é privado. A mudança é filtro de conveniência: não relaxa nada no servidor, que segue
recusando com `409 ITEM_CONFLITA_NA_RESERVA` (`ReagendarItemService.ts:77-90`). Um cliente
adulterado que ignore o filtro cai no mesmo 409 de hoje.

## Resíduos

Nenhum.
