---
name: db-query
description: Consulta SOMENTE-LEITURA ao PostgreSQL do Aurea para inspecionar dados reais (conferir tenants, assinaturas/entitlements, dados de um módulo). Use quando precisar validar uma premissa contra o que existe no banco. Nunca altera dados nem expõe a connection string.
---

# db-query — inspeção read-only do banco

Você está na raiz do monorepo Aurea. Objetivo: **ler** o Postgres para conferir dados
reais. **Nunca** escreva (sem `INSERT/UPDATE/DELETE/DDL`), nunca exponha a
`DATABASE_URL`.

## Como

- Use `apps/api` (Prisma) como via de acesso: `pnpm --filter @aurea/api studio` para
  inspeção visual, ou um script Prisma pontual de leitura.
- Para SQL direto, use `SELECT` apenas.
- **Sempre filtre por `tenantId`** ao inspecionar dados de módulo — respeite o
  isolamento mesmo lendo.

## Perguntas típicas

- Este tenant tem assinatura ativa/trial do módulo `<key>`? (tabela `subscriptions`)
- Quais módulos estão no catálogo? (`module_catalog`)
- Quantos tenants ativos existem?

## Regra

Read-only, sempre. Se a tarefa exigir escrita, **pare** e devolva ao fluxo normal
(migration/serviço), não faça pelo banco.
