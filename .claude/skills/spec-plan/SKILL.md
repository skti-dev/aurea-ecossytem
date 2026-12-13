---
name: spec-plan
description: Gera o plano técnico (plan.md) de uma spec já aprovada no ecossistema Aurea. Use após uma spec.md ser aprovada. Define o contrato primeiro (@aurea/contracts), preenche a tabela de verificação das invariantes e de premissas, lista arquivos por app e a ordem de execução. NÃO escreve código.
---

# spec-plan — planejar a implementação

Você está na raiz do monorepo Aurea. Objetivo: produzir o `plan.md` de uma spec
**aprovada**. Não escreva código.

## Passos

1. **Leia** a `spec.md`, o `context-map.md`, as `invariantes.md` e o `MEMORY.md`.
2. **Contrato primeiro.** Defina o que muda em `@aurea/contracts` (schemas zod + tipos).
   Backend valida por ele; front deriva. Se houver, espelhe em
   `specs/system/contracts/<dominio>.md`.
3. **Investigação em paralelo (time de leitores).** Dispare um subagente leitor por app
   afetado (`api`, `painel`, `agendar`) via Agent tool, em paralelo, para trazer
   nomes/padrões reais e evidências (`arquivo:linha`), lendo também o `CLAUDE.md` do app.
4. **Verificação das invariantes (evidências).** Preencha a tabela do template: para
   isolamento por tenant, entitlement e superfície pública, diga **como** cada uma é
   garantida e a evidência. Uma feature de módulo sem as três resolvidas **não** passa.
5. **Verificação de premissas.** Para cada dependência consumida (endpoint, dado,
   entitlement, permissão), prove que existe e é alcançável pela superfície/papel
   pretendidos. Premissa ❌ vira risco bloqueante ou spec dependente.
6. **Arquivos por app + ordem.** `contracts → api → painel/agendar`. Liste arquivos a
   criar/alterar respeitando o `CLAUDE.md` de cada app.
7. **Gere** `.../plan.md` de `specs/_templates/plan.md`. Resuma e peça aprovação
   (próximo: `/spec-tasks`).

## Regras

- Respeite os padrões locais (CLAUDE.md de cada app) e as 3 invariantes.
- Não adivinhe: dúvida real vira item explícito de risco.
