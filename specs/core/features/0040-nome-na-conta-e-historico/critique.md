# Crítica — [0040] O nome do estabelecimento na tela Conta, com o histórico

- Data: 2026-11-13
- Leitores: api + contracts, painel (independentes, com mandato de falsificar). O agendar não é afetado.
- **Veredito: GO com ajustes** — confiança **alta**. Os ajustes abaixo já foram incorporados ao `plan.md` e ao
  `tasks.md`.

## Premissas
Todas ✅ (tabela e índice, escrita do histórico, `User.nome`, `exigirPapel`, `/conta` fora do paywall e alcançável
por todos os papéis, rota sem portão, prévia independente do card, nenhuma colisão de rota, barril já reexporta,
nenhum gate existente quebra, nenhum código de `core/admin`/`modules` cita a tabela).

Duas ❌ de **convenção** (não de invariante), corrigidas no plano:
- defesa de `tenantId` vazio como `AppError 500` vazaria a mensagem (`errorHandler.ts:9-14`) ⇒ `throw new Error(...)`,
  o padrão da casa;
- `haMais` não existe no repo ⇒ `temMais` (`PaginaPagamentos`, `ConsultarClienteService.ts:90`).

## Achados e o que foi feito
| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| A1 | média | `AppError` para `tenantId` vazio | `Error` genérico |
| A2 | média | `haMais` | `temMais` |
| A3 | média | o `prismaMock` de raiz do HTTP spec não tem `findMany` do histórico nem de `user` | registrado na task |
| A4 | baixa | `criadoEm: z.string()` frouxo | `z.string().datetime()` |
| A5 | baixa | o `.strict()` da resposta só vale no teste do contrato | tabela de invariantes: a garantia é a projeção + teste HTTP |
| A6 | baixa | autor ausente diverge da 0045 ("Alguém da equipe") | divergência deliberada, registrada no plano |
| A7 | baixa | docstring do model cita `historico.gate.spec.ts`, que não existe | corrigir junto |
| A8 | baixa | comentários "qualquer papel lê" no router e em `shared/http/routes.ts` | atualizar |
| P1 | média | hook depois do `return null` do card, sem lint de `react-hooks` | subcomponente `HistoricoNome` com o hook dentro |
| P2 | média | lógica de exibição sem teste no painel | `lib/historicoNome.ts` + spec |
| P3 | baixa | `onSuccess` que devolve a promise do `invalidateQueries` faria o toast esperar | corpo de bloco sem `return` |
| P4 | baixa | estado "carregando" indefinido | "Carregando…" |
| P5 | baixa | docstring do card fala do form "ao lado" | atualizar |
| P6 | baixa | o card some em silêncio se o `GET /estabelecimento` falhar (anterior a esta spec) | nota; não bloqueia |

## Dimensões
- **Produto:** resolve o #78 (nome fora do paywall) e a parte (a) do #77. A (b) fica fora com o gatilho do roadmap.
- **Direção cross-app:** contracts → api → painel, coerente.
- **Invariantes:** ver `invariantes-guard.md` (GO nas três).
- **Padrões:** ajustados (A1, A2, A4, P1, P2).
- **Escopo / tasks↔plano / rollback:** coerentes; sem migration nem env; rollback é reverter o merge.
