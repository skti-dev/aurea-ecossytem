# Spec-Driven Development — Aurea

Nenhum código de feature nasce sem uma **spec aprovada**. Este diretório guarda o
contexto do todo e o histórico de decisões.

## Regra de ouro

> Antes de qualquer feature, melhoria ou correção:
> 1. Leia [`system/context-map.md`](./system/context-map.md) e
>    [`system/invariantes.md`](./system/invariantes.md).
> 2. Garanta que existe uma `spec.md` **aprovada** para o trabalho.
> 3. Sem spec aprovada, rode `/spec-new` (ou `/kickoff`) primeiro.

## Dois eixos de spec

- **core/** — plataforma-núcleo (tenants, auth, catálogo, assinaturas/entitlements).
- **modules/<key>/** — um módulo de negócio (ex.: `agendamento`).

```
specs/
  system/                         # o "todo": context-map, glossário, invariantes, contracts
  core/features/NNNN-slug/        # features da plataforma
  modules/<key>/features/NNNN-slug/
  _templates/                     # spec.md, plan.md, tasks.md
```

Cada feature vive em `.../features/NNNN-slug/` com `spec.md`, depois `plan.md`, depois
`tasks.md`. Numeração `NNNN` é sequencial **por eixo** (core tem sua sequência; cada
módulo tem a sua).

## Fluxo

**Granular (3 gates):**
```
/spec-new  → spec.md   → aprovar
/spec-plan → plan.md   → aprovar
/spec-tasks→ tasks.md  → aprovar
/spec-critique → critique.md  (validador adversarial, opcional antes de aprovar)
→ implementar seguindo tasks.md + o CLAUDE.md do app afetado
```

**Rápido (`/kickoff`, 1 gate):** task em linguagem livre → gera spec+plan+tasks,
auto-valida (incl. `/invariantes-guard`), para em UM gate go/no-go, e após o "ok"
implementa.

**Módulo novo:** `/module-new` cria o esqueleto de um módulo no padrão do monólito
modular (rotas das 2 superfícies, registro no catálogo, entitlement, migrations base).

## As 3 invariantes

Todo spec/plan/tasks tem seção obrigatória de invariantes:
**(1)** isolamento por tenant · **(2)** entitlement · **(3)** superfície pública
endurecida. Detalhes em [`system/invariantes.md`](./system/invariantes.md).
