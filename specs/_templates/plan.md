# Plano — [NNNN] <título>

## Design técnico

## Mudanças no contrato (@aurea/contracts)
Defina o contrato PRIMEIRO (schemas zod + tipos). Backend valida por ele; front deriva.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | | |
| Entitlement | | |
| Superfície pública endurecida | | |

## Verificação de premissas
Para cada dependência consumida (endpoint, dado, permissão, entitlement), prove que
existe e é alcançável pelo papel/superfície pretendidos. Premissa ❌ vira risco
bloqueante ou spec dependente — nunca uma tarefa que assume o contrário.

## Arquivos por app (criar/alterar)
### api
### painel
### agendar
### contracts

## Ordem de execução
contracts → api (contrato + serviço + invariantes + testes) → painel/agendar

## Riscos / rollback
