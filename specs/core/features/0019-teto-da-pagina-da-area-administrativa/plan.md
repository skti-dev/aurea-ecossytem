# Plano — [0019] Teto na página da área administrativa

## Design técnico

Uma constante e um `.max()` no contrato. A cadeia da api já faz `ListarTenantsQuery.parse` /
`ListarAuditoriaQuery.parse` no handler (`core/admin/routes.ts:123` e `:140`), e o `ZodError`
já vira 400 (o teste "a paginação tem teto" de `admin.http.spec.ts:492` prova o caminho para o
`porPagina`). Nenhum serviço muda.

**D1 — valor do teto: `MAX_PAGINA_ADMIN = 10_000`.** Critérios:

- cobre uso real com folga: 200 mil linhas no padrão da tela (20/página), 1 milhão com
  `porPagina` 100;
- o maior `skip` (`9_999 × 100 = 999_900`) é inteiro seguro e está bem abaixo de 2³¹ − 1, então
  nenhuma combinação válida chega ao Prisma como número que ele recuse;
- não é derivado de um teto de leitura (como o `MAX_PAGINA_MINHAS_RESERVAS` da 0024), porque
  aqui a leitura é no banco com `skip/take`, não em memória: não há teto de leitura a derivar.

**D2 — o teto mora em `PaginacaoQuery`**, e as duas queries o herdam pelo `.extend()` que já
existe. Não redeclarar em cada uma.

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/core/admin.ts`:

```ts
export const MAX_PAGINA_ADMIN = 10_000;
export const PaginacaoQuery = z.object({
  pagina: z.coerce.number().int().positive().max(MAX_PAGINA_ADMIN).default(1),
  porPagina: /* inalterado */
});
```

Exportado pelo barrel já existente (`core/index` reexporta `admin.ts` inteiro — conferir).

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência |
|-----------|-------------------------------|-----------|
| Isolamento por tenant | Inalterado; a superfície continua sendo a exceção fechada da 0008. Nada novo consulta dado. | `core/admin/routes.gate.spec.ts` segue travando as cinco leituras; nenhuma rota nova |
| Entitlement | Não se aplica: `/admin/*` não serve módulo | docstring de `core/admin.ts` ("contar não é servir o módulo") |
| Superfície endurecida | É o objetivo: o inteiro de entrada ganha teto e o valor fora dele é 400 antes do serviço | `admin.ts:82` + H1/H2 abaixo |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | As duas queries paginadas estendem `PaginacaoQuery` | ✅ | `admin.ts` `ListarTenantsQuery = PaginacaoQuery.extend`, `ListarAuditoriaQuery = PaginacaoQuery.extend` |
| P2 | O handler valida a query com o schema do contrato e `ZodError` vira 400 | ✅ | `routes.ts:123,140`; teste existente `admin.http.spec.ts:492` (`porPagina=999999` → 400) |
| P3 | `pagina=1e20` passa hoje | ✅ | zod resolvido 3.25.76 (testado com `"1e20"`): `.int()` usa `Number.isInteger`, e `Number.isInteger(1e20) === true` |
| P4 | Nenhum outro consumidor de `PaginacaoQuery` fica quebrado | ✅ | `grep PaginacaoQuery`: só `admin.ts` e `admin.spec.ts`; o `apps/admin` só usa os tipos |
| P5 | O `apps/admin` nunca pede página acima do teto no uso real | ✅ c/ ressalva | `Paginacao.tsx:14` limita a `ceil(total/porPagina)`; só passaria de 10 000 com >200 mil linhas (R1 da spec) |

## Arquivos por app (criar/alterar)
### contracts
- `packages/contracts/src/core/admin.ts` — constante + `.max()` + docstring.
- `packages/contracts/src/core/admin.spec.ts` — testes C1, C2, C3.
### api
- `apps/api/src/core/admin/admin.http.spec.ts` — testes H1, H2 (C4).
### painel / agendar / admin
- nenhum.

## Testes

- **K1** `pagina = MAX_PAGINA_ADMIN` aceita; `+1` recusada.
- **K2** `pagina = 1e20` (e `"1e20"` em texto, como chega da query string) recusada.
- **K3** `ListarTenantsQuery` e `ListarAuditoriaQuery` recusam `pagina` acima do teto (herança).
- **K4** `(MAX_PAGINA_ADMIN - 1) * MAX_POR_PAGINA` é `Number.isSafeInteger` e `<= 2**31 - 1`.
- **H1** `GET /admin/tenants?pagina=<teto+1>` com `comAdmin()` → 400 `VALIDATION_ERROR`;
  `tenant.findMany` e `tenant.count` não chamados.
- **H2** `GET /admin/auditoria?pagina=1e20` com `comAdmin()` → 400 `VALIDATION_ERROR`;
  `auditoriaAdmin.findMany` e `auditoriaAdmin.count` não chamados.

O parse roda **depois** do `ensureAdmin` (`routes.ts:114`): sem bearer o teste veria 401 e
não provaria nada sobre o teto.

## Ordem de execução
contracts (constante + testes) → rebuild do contracts → api (testes HTTP) → typecheck/lint/test
de todos os pacotes.

## Riscos / rollback
- R1 da spec (admin sem conhecer o teto) → resíduo no roadmap.
- Rollback: reverter o commit do contrato; sem migration, sem dado.
