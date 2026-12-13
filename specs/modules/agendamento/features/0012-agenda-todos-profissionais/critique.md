# Crítica — [0012] Agenda do painel: ver TODOS os profissionais

- Classificação: **GO** (ajustes recomendados já incorporados à spec/plan/tasks)
- Confiança: **alta**
- Método: leitores adversariais por app (mandato de falsificar, citando arquivo:linha) +
  verificação manual dos call-sites e da cadeia de middlewares.

## Produto
Resolve o item #7: filtro padrão = todos + timeline que mostra o dia inteiro. A abordagem
multi-coluna (recurso-view) é fiel ao pedido e preserva o caso de 1 profissional. **GO.**

## Direção cross-app
`contracts → api → painel`: as camadas a montante **não mudam** (verificado, não só
afirmado). Mudança isolada no painel. **GO.**

## Invariantes (do invariantes-guard)
- **Isolamento por tenant: GO.** Rota `/reservas` sob `ensureAuthenticated → withTenant →
  ensureEntitlement` (`routes.ts:80-84`); serviço filtra `tenantId` na reserva e no
  `itens.some` (`ListarReservasPainelService.ts:39-50`); remover `profissionalId` alarga só
  dentro do tenant. `montarReservaPainel` refaz lookups com `where: { id, tenantId }`
  (`montarReservaPainel.ts:28-35`).
- **Entitlement: GO.** Sem rota nova.
- **Superfície pública: GO (N/A).** Feature 100% privada; nenhum dado novo exposto.

## Premissas (veredito adversarial)
| # | Premissa | Status |
|---|----------|--------|
| 1 | Trocar `enabled` no `useReservas` | ✅ CONFIRMADA — único consumidor da query é `AgendaPage:78`; `ReservaDetalheSheet` usa `useReservaMutations`/query própria. Nota: passa a disparar sempre (guardado por `!profissionais.data?.length`). |
| 2 | `AgendaCalendario` 1→N sem regressão | ✅ CONFIRMADA — único call-site `AgendaPage:210`; zero testes no painel. |
| 3 | Fundo = expediente geral + fallback | ✅ CONFIRMADA — `useExpedienteGeral` já carregado; `agruparFaixas` sempre devolve `PorDia` completo; fallback 8h–18h cobre marcos vazios. |
| 4 | Agrupar por profissional (id/nome no item) | ✅ CONFIRMADA — `ItemReservaPainel.profissional={id,nome}` (`contracts:537`). **Lacuna corrigida:** carrinho multi-profissional (0009) agora documentado (itens em colunas distintas; sheet mostra a reserva inteira). |
| 5 | Ordenar por `profissionais.data` | ⚠️ PARCIAL — lista é estável (nome asc), mas **sem filtro `ativo`** (inativos entram) e profissional deletado não tem desempate. **Corrigido:** decisão v1 (manter inativos com atendimento) + desempate `indexOf===-1` → fim, nome do item. |

Nenhuma premissa ❌. As duas lacunas (carrinho multi-profissional; inativos/desempate) eram
de **documentação/decisão de produto**, não de viabilidade — incorporadas à spec (Riscos),
ao plan (design) e às tasks.

## Escopo / tasks↔plano / rollback
Coerentes. Tasks espelham o plano (painel-only; api/contracts/ui = nenhuma). Rollback
trivial (3–4 arquivos, sem migração/contrato/estado). **GO.**

## Riscos abertos levados ao gate
- **Decisão de abordagem da timeline** (colunas vs. sobreposição) — recomendação: colunas.
- **Simplificação do fundo de expediente** em "Todos" (geral, não o específico de cada um).
- **Inativos no seletor**: mantidos na v1; filtrar seria decisão de produto separada.
