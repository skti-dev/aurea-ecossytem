# CLAUDE.md — Aurea (monorepo umbrella)

Ecossistema SaaS modular e multi-tenant da **SeabraTech**. Estabelecimentos assinam
**módulos** e os consomem via assinatura (**entitlement**). Trabalhe a partir daqui;
cada app tem seu próprio `CLAUDE.md` com os padrões locais.

## Regra de ouro

> Antes de qualquer feature, melhoria ou correção:
> 1. Leia `specs/system/context-map.md` e `specs/system/invariantes.md`.
> 2. Garanta uma `spec.md` **aprovada** em `specs/<eixo>/features/NNNN-slug/`.
> 3. Sem spec aprovada, rode `/spec-new` (ou `/kickoff`) primeiro.

## As 3 invariantes (não negociáveis)

1. **Isolamento por tenant** — toda query/mutação filtra por `tenantId`; rota privada
   resolve o tenant do usuário autenticado (nunca de header/param).
   ⚠️ **Uma exceção, e só uma:** `apps/admin` + `/admin/*` cruzam tenants de propósito. Ela é
   uma **lista fechada de seis leituras nomeadas** (L1–L4, E1, E2 — core/0043), travada por `core/admin/routes.gate.spec.ts`
   — não um passe livre. Ver `specs/core/features/0008-area-administrativa/`. A gestão das contas de super-admin
   (G1–G5, core/0044) mora na mesma superfície mas **não** cruza tenant (`PlatformAdmin` não tem `tenantId`): é
   categoria à parte, com pasta (`core/admin/services/contas/`) e trava próprias, e toda escrita pede o TOTP de quem age.
2. **Entitlement** — todo recurso de módulo passa por `ensureEntitlement("<key>")`.
3. **Superfície pública endurecida** — rotas `public/*` (anônimas) com rate-limit,
   validação forte e anti-abuso.

Detalhes e evidências: `specs/system/invariantes.md`.

## Estrutura

| Caminho | Papel | CLAUDE.md |
|--------|-------|-----------|
| `apps/api` | backend monólito modular (Express + Prisma + tsyringe) | sim |
| `apps/painel` | web do assinante (privado, mobile-first) | sim |
| `apps/agendar` | web pública de agendamento (anônimo, com acesso opcional por código — 0023; mobile-first) | sim |
| `apps/admin` | área administrativa da SeabraTech (**cruza tenants**, desktop-first) | sim |
| `packages/contracts` | tipos/schemas zod canônicos (fonte do contrato) | — |
| `packages/ui` | design system compartilhado | — |
| `packages/config` | tsconfig/eslint/tailwind compartilhados | — |
| `specs/` | Spec-Driven Development (system + core + modules) | — |

## Fluxo Spec-Driven (rode na raiz)

```
/spec-new     → specs/<eixo>/features/NNNN-slug/spec.md   → aprovar
/spec-plan    → .../plan.md                                → aprovar
/spec-tasks   → .../tasks.md                               → aprovar
/spec-critique + /invariantes-guard → validadores adversariais
→ abrir o app afetado e implementar seguindo tasks.md + CLAUDE.md do app
```
Rápido: `/kickoff "<task>"` faz spec+plan+tasks + auto-validação e para em **1 gate**.
Módulo novo: `/module-new`. Inspeção de dados: `/db-query` (read-only).

Eixos de spec: **core** (plataforma) e **module:<key>** (negócio). Numeração `NNNN`
sequencial por eixo.

## Direção de dependência

```
@aurea/contracts define o tipo → apps/api implementa e valida → painel/agendar consomem
```

## Git — branches & commits

- `main` ← `sprint-NN` ← `feat|fix|chore/NNNN-slug` (espelha a pasta da spec).
- **Conventional Commits em PT-BR** (`feat`, `fix`, `change`, `chore`, `docs`, `test`…).
- **⚠️ NUNCA** faça push/merge em `sprint-NN`/`main` por conta própria — só com pedido
  explícito. Na dúvida, pergunte antes de escrever em remoto.

## Princípios transversais

- **Idioma:** PT-BR em código, comentários, erros, specs e UI (use o glossário).
- **Segurança primeiro:** as 3 invariantes; dados sensíveis com cuidado.
- **Multi-tenant sempre:** nenhum dado sem dono (`tenantId`).
- **Pragmatismo v1:** entregar estável e escalável; padrões importam sem travar entrega.

## Comandos

```bash
pnpm install
pnpm build        # buildar contracts/ui antes dos apps
pnpm dev          # api + painel + agendar (Turborepo)
docker compose up -d db   # Postgres local
```
