# Tarefas — [0027] Corrida no reagendamento de itens da mesma reserva

> Branch: `fix/0027-corrida-no-reagendamento-da-mesma-reserva`, a partir de `staging`.

## api
- [x] T1 — `ReagendarItemService`: trava `reagendar:<tenant>:<reserva>` tomada antes da leitura,
  solta logo após a gravação (falha ao soltar é logada), aviso e releitura fora dela;
  `409 RESERVA_EM_ALTERACAO` quando tomada; comentários antigos corrigidos (D2, D3) —
  critério: C1–C5, C7 —
  invariante: isolamento (chave com o tenant da sessão), superfície (fail-closed).
- [x] T2 — testes R-a…R-f (com R-c2 e R-c3) em `reagendarItem.spec.ts` — critério: verdes; os testes existentes
  seguem verdes sem ajuste de comportamento (C6).

## Documentação
- [x] T3 — roadmap: #95 implementado; R2 da spec vira resíduo (#129 — o #128 está na branch
  `fix/0019-teto-da-pagina-da-area-administrativa`, ainda aberta).

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em todos os pacotes
- [ ] `pnpm test` verde em todos os pacotes
- [ ] Fluxo manual: não reproduzível à mão com confiança (é corrida de milissegundos); o
  reagendamento comum no painel deve seguir igual
