---
name: kickoff
description: Orquestrador ponta-a-ponta de uma task no ecossistema Aurea (SeabraTech). Use quando o usuário só quer passar a task e deixar o agente decidir o eixo (core ou module:<key>) e os apps afetados, gerar spec+plan+tasks, auto-validar (incl. invariantes-guard), parar em UM único gate go/no-go e — após o "ok" — implementar na branch feat/NNNN-slug. Encadeia spec-new + spec-plan + spec-tasks sem gates intermediários. O humano só aprova o merge na sprint.
---

# kickoff — da task ao código, com 1 gate só

Você está na raiz do monorepo Aurea. Recebe uma **task em linguagem livre** e conduz
todo o ciclo com **um único gate** antes do código. Respeita a regra de ouro: nenhum
código de feature antes do "ok" explícito do humano.

## Fase 0 — Situar
Leia `specs/system/context-map.md`, `invariantes.md`, `glossario.md` e `MEMORY.md`.
Interprete a task; só pergunte o essencial e indecidível. Classifique tipo
(`feature|melhoria|correção`) e **eixo** (`core` | `module:<key>`).

## Fase 1 — Apps afetados (automático)
Decida entre `contracts`, `api`, `painel`, `agendar` pela direção
`contracts → api → painel/agendar`.

## Fase 2 — Gerar os 3 artefatos (sem gates no meio)
Siga `spec-new` → `spec-plan` → `spec-tasks`, incluindo a tabela de **verificação das
invariantes**, a **verificação de premissas** e a investigação paralela por app.
Numeração por eixo. `Status: rascunho`.

## Fase 3 — Verificação independente
Rode `/spec-critique` **e** `/invariantes-guard` sobre a `NNNN-slug`. Se qualquer
veredito for `NO-GO` (premissa ❌ ou invariante não garantida), **volte à Fase 2** e
corrija; só leve ao gate um plano que passou.

## Fase 4 — GATE ÚNICO (pare aqui)
Apresente enxuto: task+tipo+eixo, apps afetados, resumo de plan/tasks (links),
veredito das críticas + riscos abertos. Peça **um "ok"**. Sem aprovação: `spec.md`
segue `rascunho`, sem branch, sem código.

## Fase 5 — Implementar (só após o "ok")
Promova `spec.md → aprovada` e depois `em implementação`. Descubra a `sprint-NN` de
maior número (`git branch -a`); **se não existir, PARE e pergunte** de qual branch
criar. Crie `feat/NNNN-slug` a partir da sprint. Implemente por `tasks.md` na ordem
`contracts → api → painel/agendar`, respeitando o `CLAUDE.md` de cada app e as 3
invariantes. Commits Conventional Commits em PT-BR, pequenos.

## Fase 6 — Entregar (humano fecha)
Verifique a Definition of Done (typecheck/lint sem novos erros, `@aurea/api` test
verde, fluxo manual). **Não** mergeie: o merge de `feat/*` na sprint é ação do humano.
`concluída` só após o merge.

## Regras (não relaxe)
PT-BR; as 3 invariantes obrigatórias; **nunca** push/merge em `sprint-NN`/`main` por
conta própria; um único gate; uma feature por pasta `NNNN-slug`.
