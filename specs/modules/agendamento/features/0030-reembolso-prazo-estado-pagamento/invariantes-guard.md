# invariantes-guard — [0030] (plano)

> Verificador adversarial das 3 invariantes, sobre o **plano** (antes do código). Duas rodadas em 2026-10-05, contra o HEAD
> `dc6183e` de `staging`. Não altera artefatos; os ajustes foram aplicados pelo autor e reconferidos na rodada seguinte.

## Rodada 1

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | GO com ajustes |
| 2. Entitlement | GO com ajustes |
| 3. Superfície pública / dinheiro | **NO-GO** |

- **Bloqueante 1 (inv. 3):** a H7 só barrava a **criação** do pedido; um reembolso já `reembolso_pendente` (adiado por saldo,
  até 85 dias, `ReembolsarSessaoService.ts:189-201`) seria feito pelo job depois de uma contestação — o cliente receberia duas
  vezes, por ação **nossa**.
- Importantes: a exceção do §2 ficou mais larga que o texto (gatilho anônimo na carve-out — aceitável, mas a declarar e
  travar com teste fora da carve-out ⇒ 402); sobreposição de instâncias no deploy (o job antigo reembolsaria integral um
  pedido parcial).
- Menores: `tenantId` nas relações novas; sessão amarrada ao pagamento no render; corpo do cancelar sem `exigeJson`; spam
  de e-mail de devolução (aceitável: custa a taxa ao atacante, tetos da 0006); disputa de conta desconectada no job; ordem do
  prefixo `dp_`; devolução externa integral sobre parcial.
- Sustentado: reserva por `{ tenantId, token }`; tenant do webhook por `event.account`; sessão achada no banco antes do
  Stripe; transições condicionais ⇒ uma devolução; complemento do 1% bloqueado em parcial; rotas novas sob
  `ensureAuthenticated → withTenant → ensureEntitlement` + owner.

## Rodada 2

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública / dinheiro | **GO com ajustes** |

- Bloqueante 1 resolvido: checagem de contestação no banco antes de qualquer chamada ao Stripe, em todos os motivos, e o
  mesmo filtro no job; ordem do `catch` corrigida; teste "zero chamadas" na A6.
- Ajustes 2–9 da rodada 1 conferidos nos artefatos.
- Novos, todos aplicados (`plan.md` §Ajustes da rodada 2): devolução **parcial** durante `consulta` passa a ser bloqueada;
  reembolso em curso (`reembolsoId`) só relido; `where` do `reabrirReembolso` fechado e falha `contestada` sem "já devolvi";
  chave `CANCELAMENTO_PAGO_CLIENTE` no molde enum, default `false`; releitura de disputas pula conta desconectada.
- Sem problema: `contestado` visível ao cliente (quem tem o token é quem contestou); releituras fora de ordem erram para o
  lado seguro.

**Veredito final: GO com ajustes (aplicados).**
