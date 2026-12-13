---
name: module-new
description: Faz o scaffold de um MÓDULO de negócio novo no monólito modular do Aurea, no padrão do módulo de agendamento. Use quando for iniciar um módulo novo do catálogo (após a spec do módulo existir/estar aprovada). Cria a pasta src/modules/<key> com as rotas das duas superfícies (pública anônima + privada), registra a chave no catálogo/contracts, prepara o entitlement e os modelos Prisma base (sempre com tenantId). Segue as 3 invariantes desde o esqueleto.
---

# module-new — esqueleto de um módulo novo

Você está na raiz do monorepo Aurea. Objetivo: criar o **esqueleto** de um módulo de
negócio no padrão existente, já dentro das 3 invariantes. Só rode com a spec do módulo
definida (rode `/spec-new` no eixo `module:<key>` antes, se não existir).

## Passos

1. **Leia** a spec do módulo, `context-map.md`, `invariantes.md` e o módulo de
   agendamento existente (`apps/api/src/modules/agendamento/`) como referência de padrão.
2. **Registre a chave.** Adicione `<key>` ao enum `ModuleKey` em
   `packages/contracts/src/core/index.ts` e ao `ModuleCatalog` (seed/migration).
3. **Backend — `apps/api/src/modules/<key>/`:**
   - `routes.ts` com as **duas superfícies**, na ordem correta de middlewares:
     - pública: `withTenant` → `ensureEntitlement("<key>")` → handler;
     - privada: `ensureAuthenticated` → `withTenant` → `ensureEntitlement("<key>")` → handler.
   - `services/` (um `@injectable` por ação, `execute()`), `dtos/` (zod).
   - Registre as rotas em `src/shared/http/routes.ts` sob `/modules/<key>`.
4. **Modelos Prisma** (se houver): sempre com `tenantId` + índice; migration versionada.
5. **Contracts:** schemas/tipos do módulo em `packages/contracts/src/modules/<key>/`.
6. **Front:** superfície privada em `apps/painel`, pública em `apps/agendar`, conforme a
   spec (só o esqueleto de páginas/rotas se a spec pedir).
7. **Não implemente a regra de negócio** aqui — só o esqueleto no padrão. A lógica sai
   das tasks da feature.

## Regra

Todo endpoint criado já nasce com isolamento por tenant + entitlement; público já nasce
com validação e ganchos de rate-limit. Se algo não couber nas invariantes, **pare e
sinalize** em vez de contornar.
