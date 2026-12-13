---
name: spec-critique
description: Validador adversarial do planejamento (spec+plan+tasks) de uma feature Aurea. Use antes da aprovação final ou como fase do /kickoff. Dispara leitores independentes por app com mandato de FALSIFICAR premissas e decisões (citando arquivo:linha), percorre as dimensões (produto, direção cross-app, as 3 invariantes, padrões, escopo, tasks↔plano, riscos) e grava o veredito (GO | GO com ajustes | NO-GO) em critique.md. Não escreve código nem altera os artefatos.
---

# spec-critique — validador adversarial

Você está na raiz do monorepo Aurea. Objetivo: **tentar provar que o planejamento de
uma `NNNN-slug` está errado** antes de virar código. Não altere os artefatos.

## Passos

1. **Leia** `spec.md`, `plan.md`, `tasks.md` da feature + `context-map.md`,
   `invariantes.md`, `MEMORY.md`.
2. **Leitores adversariais por app.** Dispare subagentes (Agent tool, em paralelo) para
   `api`, `painel`, `agendar` afetados, com mandato de **falsificar** cada premissa e
   decisão, citando `arquivo:linha`.
3. **Dimensões:**
   - **Produto** — resolve o problema da spec?
   - **Direção cross-app** — `contracts → api → painel/agendar` coerente?
   - **As 3 invariantes** — isolamento por tenant, entitlement e superfície pública
     estão realmente garantidos (não só afirmados)? Rota privada resolve tenant do
     usuário (não de header)? Rota de módulo passa por `ensureEntitlement`? Superfície
     pública tem rate-limit/validação/anti-abuso?
   - **Padrões** — respeita o CLAUDE.md de cada app?
   - **Escopo / tasks↔plano / riscos-rollback.**
4. **Veredito.** Grave `.../critique.md` com confiança (`alta|média|baixa`) e
   classificação `GO | GO com ajustes | NO-GO`. Qualquer premissa ❌ ou invariante não
   garantida ⇒ **NO-GO**.

## Regra

Independência de propósito: não confie na auto-avaliação de quem escreveu o plano.
