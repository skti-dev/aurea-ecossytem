# Crítica — [0014] Múltiplos lembretes

- Confiança: **alta**
- Veredito: **GO** (era "GO com ajustes"; os ajustes foram incorporados no plan/tasks)

## Método
- `/invariantes-guard` (self) sobre spec+plan, verificando o boundary real (`routes.ts:234`,
  cadeia de middlewares `routes.ts:80-84`).
- `/spec-critique` com dois leitores adversariais independentes (Agent/Explore) — api e painel —
  com mandato de falsificar citando arquivo:linha.

## Invariantes (invariantes-guard) — **GO** nas três
- **Isolamento — GO.** Config lida por `tenantId`; item mais cedo por `{tenantId, reservaId}`;
  job carrega só `tenantId`/`reservaId`; render relê por `tenantId`. `reservaId` é UUID global →
  `jobId` `lembrete:${reservaId}:${i}` não colide entre tenants. Todos os callers resolvem a
  reserva por tenant antes de notificar (`ConfirmarReservaService.ts:47-53`,
  `ReagendarItemService.ts:46-49`, `CancelarReservaPainelService.ts:32-35`,
  `CancelarReservaPorTokenService.ts:31-37`).
- **Entitlement — GO.** Sem rota nova; `PUT /config` sob `ensureEntitlement("agendamento")`
  (`routes.ts:80-84`); worker revalida `assertAtiva` por job → vale para cada um dos N lembretes.
- **Superfície pública — GO.** Nenhuma superfície pública nova. Teto de 3 imposto no boundary
  (`routes.ts:234` faz `AgendamentoConfigInput.parse` → `.max(MAX_LEMBRETES)` + refine duplicata).

## Achados adversariais (spec-critique) e resolução

### api (veredito do leitor: GO com ajustes → resolvido)
- **A1 (alta) — dedupe morto + teste inalcançável.** O `.refine` de duplicata roda no
  `route.parse` antes do service, então `[2,24,2]` toma 400 e nunca chega ao `AtualizarConfig`.
  → **Resolvido:** normalização passa a **só ordenar**; critério de teste vira `[2,24]→[24,2]`
  (plan "Modelo do dado"; tasks/api).
- **A2 (média) — schema × migration no default do array.** → **Resolvido:** schema **sem
  `@default`**; migration backfilla com default e depois **`DROP DEFAULT`** (evita drift +
  suporte irregular de default de scalar-list no Prisma). O default `[24]` vive no contrato.
- **A3 (média) — `MAX_LEMBRETES` com duas fontes → órfão latente.** → **Resolvido:** api
  **importa** `MAX_LEMBRETES` de `@aurea/contracts` (fonte única).
- **A4 (média) — re-envio ao reagendar na janela `removeOnComplete`.** Pré-existente na 0006,
  amplificado por N slots. → **Documentado** como risco aceito v1 (plan "Riscos / rollback").
- **A5 (média) — faltava teste de reordenação.** → **Resolvido:** teste `[2,24]↔[24,2]` sem
  órfão adicionado às tasks.
- **A6/A7 (baixa)** — citar número do throttle (feito na spec) e cliente antigo mandando
  `lembreteHorasAntes:0` (só afeta cliente externo ao painel; baixo). Aceitos.
- **Vetores que passaram sem furo:** isolamento por reservaId; encolher/reordenar (robusto por
  construção via "remove todos os MAX slots"); nome antigo esquecido (grep confere: todos os
  arquivos de código estão no plano).

### painel (veredito do leitor: GO com ajustes → resolvido)
- **ALTA-1 — `useFieldArray` não casa com `number[]`.** → **Resolvido:** `useState<number[]>`
  no padrão de `DisponibilidadePage.tsx`.
- **ALTA-2 — form sem `zodResolver`.** → **Resolvido:** validação **manual** antes do submit
  especificada; servidor é a barreira real.
- **MÉDIA-3 — cast (não parse) → `.default([24])` inerte; risco de `.map` sobre `undefined`.**
  → **Resolvido:** fallback `?? []` obrigatório na leitura/diff.
- **MÉDIA-4 — `diffConfig` `!==` sobre array = alteração-fantasma.** → **Resolvido:** comparar
  por conteúdo ordenado.
- **BAIXA-5 — cópia "0 desliga" legada.** → **Resolvido:** troca de cópia + `min=1` nas tasks.

## Riscos abertos (não bloqueadores)
- **A4** (re-envio no reagendamento dentro de ~1h) — aceito e documentado; endereçamento futuro
  opcional (não reprogramar slot cujo instante já passou).
- **Migração de dados** — testar em banco com linhas reais (tenant com `0` → `[]`).
