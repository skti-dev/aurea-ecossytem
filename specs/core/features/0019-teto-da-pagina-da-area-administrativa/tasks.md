# Tarefas — [0019] Teto na página da área administrativa

> Branch: `fix/0019-teto-da-pagina-da-area-administrativa`, a partir de `staging`.

## contracts (@aurea/contracts)
- [x] T1 — `MAX_PAGINA_ADMIN = 10_000` exportada e `.max(MAX_PAGINA_ADMIN)` em
  `PaginacaoQuery.pagina`, com docstring (por que 10 000; o `skip` máximo) — critério: C1, C2.
- [x] T2 — testes K1–K4 em `admin.spec.ts` — critério: verdes; K4 quebra se o `skip` máximo passar
  de 2³¹ − 1.
- [x] T3 — rebuild do contracts (`pnpm --filter @aurea/contracts build`).

## api
- [x] T4 — testes H1 e H2 em `admin.http.spec.ts` — critério: com `comAdmin()`, 400 `VALIDATION_ERROR` e
  nem `findMany` nem `count` chamados —
  invariante: superfície (validação forte na entrada).

## Documentação
- [x] T5 — roadmap: #97 marcado como resolvido por esta spec; R1 vira resíduo novo (#128).

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em todos os pacotes
- [ ] `pnpm test` verde em todos os pacotes
- [ ] Fluxo manual: não se aplica (nenhuma tela muda); opcional `GET /admin/tenants?pagina=10001` → 400
