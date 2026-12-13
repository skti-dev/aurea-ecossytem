# invariantes-guard — [0019] Teto na página da área administrativa

- Data: 2026-09-25 · Alvo: plano (antes de implementar)
- **Veredito: GO** nas três.

## 1. Isolamento por tenant — GO

A superfície é a exceção declarada da 0008 (L1 e L4 cruzam tenants de propósito). A mudança não
cria rota, consulta nem projeção: só estreita a entrada das duas leituras paginadas.

- Tentativa de falsificar: um valor de `pagina` que mude o **escopo** da consulta. Não existe —
  `pagina` só entra em `skip` (`ListarTenantsService.ts:55`, `ListarAuditoriaService.ts:46`); o
  `where` vem de `busca`/`status`/`tenantId`/`acao`, que não mudam.
- A lista fechada continua travada por `core/admin/routes.gate.spec.ts`.

## 2. Entitlement — GO (não se aplica)

`/admin/*` não serve módulo; o único contato com dado de módulo é o `count` do L3, fora desta
mudança.

## 3. Superfície — GO

Não é `public/*`: `/admin/*` exige `ensureAdmin` (`routes.ts:114`), bearer em memória + TOTP. O
parse da query roda **depois** do portão (`routes.ts:123,140`), então um anônimo nunca alcança o
zod — recebe 401. A mudança é o próprio endurecimento: o inteiro de entrada ganha teto e o valor
fora dele vira 400 antes do serviço, em vez de chegar ao Prisma e virar 500 ou um `OFFSET` sem
limite.

- Tentativa de falsificar: contornar o teto pelo `coerce` (`"1e20"`, `"0x..."`, espaços). Todas as
  formas passam pelo mesmo `.max()` depois da coerção; `Infinity`/`NaN` já caem no `.int()`.
- O maior `skip` válido (999 900) está longe de 2³¹ − 1 (K4 trava).

## Resíduos

Nenhum de invariante. O R1 da spec (admin sem conhecer o teto) é ergonomia.
