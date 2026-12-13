# Crítica — [0019] Teto na página da área administrativa

- Data: 2026-09-25
- Leitores: um subagente independente (contracts + api + consumidores no `apps/admin`), com
  mandato de falsificar. Painel e agendar não são afetados.
- **Veredito: GO com ajustes (aplicados).** Confiança: alta.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | ✅ Fecha o #97: o único inteiro de entrada sem teto na área administrativa. |
| Direção cross-app | ✅ Só contracts; a api consome pelo `parse` que já existe (`routes.ts:123,140`). |
| Invariantes | ✅ Ver `invariantes-guard.md`. Nada muda no isolamento nem no entitlement. |
| Padrões | ✅ Constante exportada, herança por `.extend()`, testes travando a decisão (padrão da 0008). |
| Escopo / tasks↔plano | ✅ T1/T2 = K1–K4, T4 = H1/H2, T5 = roadmap. Não há outra rota `/admin/*` paginada. |
| Riscos / rollback | ✅ R1 vira resíduo; rollback é reverter o `.max()`. |

## Premissas

P1–P5 confirmadas. P3 testada na prática: zod resolvido **3.25.76**,
`z.coerce.number().int().positive().safeParse("1e20")` → `success: true`. A página do admin vive
em `useState` (não na URL), então R1 é o único caminho da tela até o teto.

## Achados

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| 1 | ajuste | O parse roda **depois** do `ensureAdmin` (`routes.ts:114`); sem bearer o H1/H2 veria 401 e não provaria o teto. | Plano e tasks exigem `comAdmin()` e `code === "VALIDATION_ERROR"`. |
| 2 | ajuste | Os serviços chamam `count` e `findMany` em `Promise.all`; "serviço não chamado" fica mais forte com os dois. | H1/H2 conferem `findMany` **e** `count`. |
| 3 | nota | O K4 não quebra "se subir uma constante sem a outra", só se o produto passar de 2³¹ − 1. | Texto do C3/T2 corrigido. |
| 4 | nota | "0019" na lista de precedentes era ambíguo (esta spec também é 0019, no eixo core). | Qualificado como `agendamento/0019`. |
| 5 | nota | `"0x10"` vira 16 e `" 5 "` vira 5 no `coerce`. Inofensivo, fora do escopo. | Registrado. |
| 6 | nota | Roadmap vai até #127; #128 livre (conferir no commit). | — |
