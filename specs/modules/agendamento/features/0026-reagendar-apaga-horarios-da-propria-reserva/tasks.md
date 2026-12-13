# Tarefas — [0026] O reagendar do painel apaga os horários que colidem com a própria reserva

> Branch: `fix/0026-reagendar-apaga-horarios-da-propria-reserva`, a partir de `staging`.

## painel
- [x] T1 — `src/lib/reagendar.ts` com `outroItemQueColide` (D1), `textoColisao` e
  `decorarHorariosReagendar` (D2) — critério: C1–C5, C9.
- [x] T2 — `src/lib/reagendar.spec.ts` com T-a…T-k — critério: verdes.
- [x] T3 — `ReagendarPicker`: o `useMemo` chama `decorarHorariosReagendar` e aplica o
  `isPending` por cima — critério: C1, C5.
- [x] T4 — `ReagendarPicker`: linha "Os horários apagados coincidem com outro serviço desta
  reserva." pelo `algumApagado` (da colisão, nunca de `desabilitado`); linha do "adiantar" pelo
  `algumDestacado` — critério: C6, C10.
- [x] T5 — `ReagendarPicker`: defesa no `escolher` (toast com `textoColisao` + return antes da
  confirmação) — critério: C7.

## Documentação
- [x] T6 — roadmap: #93 implementado.

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em todos os pacotes
- [ ] `pnpm test` verde em todos os pacotes
- [ ] Fluxo manual (Augusto): reserva com 2 serviços de profissionais diferentes → reagendar um
  → os horários em cima do outro aparecem apagados, com o motivo; o encostado continua livre
