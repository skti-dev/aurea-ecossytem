---
name: spec-tasks
description: Quebra um plano aprovado (plan.md) em um checklist executável (tasks.md) por app no ecossistema Aurea. Use após o plano ser aprovado. Tarefas pequenas e verificáveis agrupadas por app na ordem contracts→api→painel/agendar, cada uma com critério de aceite, ponteiro de invariante e a Definition of Done.
---

# spec-tasks — quebrar em tarefas

Você está na raiz do monorepo Aurea. Objetivo: produzir o `tasks.md` de um `plan.md`
**aprovado**. Não escreva código.

## Passos

1. **Leia** o `plan.md` e a `spec.md`.
2. **Quebre por app**, na ordem `contracts → api → painel/agendar`. Cada tarefa:
   pequena, com **critério de aceite** e, quando for de módulo, o **ponteiro de
   invariante** que ela respeita (isolamento / entitlement / superfície).
3. **Backend inclui** testes (Vitest) das regras e das invariantes, e migrations Prisma
   quando houver modelo novo (sempre com `tenantId`).
4. **Primeira tarefa de cada app:** criar `feat/NNNN-slug` a partir da sprint atual.
5. **Definition of Done:** `typecheck` + `lint` sem novos erros nos apps afetados;
   `@aurea/api test` verde; fluxo manual validado quando aplicável.
6. **Gere** `.../tasks.md` de `specs/_templates/tasks.md`. Resuma e peça aprovação.

## Regras

- PT-BR. Uma tarefa = um resultado verificável. Sem tarefa que assuma premissa ❌.
