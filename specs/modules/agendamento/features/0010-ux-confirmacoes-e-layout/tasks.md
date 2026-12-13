# Tarefas — [0010] Polish de UX: confirmações destrutivas e layout de botões

> Primeira tarefa: criar a branch `feat/agendamento-0010-ux-confirmacoes-e-layout` a
> partir da branch base atual (a confirmar no gate — provável `staging`).

## contracts (@aurea/contracts)
- (nenhuma)

## api
- (nenhuma)

## ui (packages/ui)
- [x] Mover `BottomSheet` do painel para `packages/ui/src/bottom-sheet.tsx` (sem alterar
  comportamento) — critério: componente idêntico compila em `@aurea/ui`.
- [x] Mover `ConfirmProvider` + `useConfirm` para `packages/ui/src/confirm.tsx`, usando o
  `BottomSheet` do próprio pacote — critério: `useConfirm` retorna `Promise<boolean>` e
  respeita `perigo`/`textoConfirmar`/`textoCancelar` como hoje.
- [x] Exportar ambos em `packages/ui/src/index.ts` — critério: `import { BottomSheet,
  ConfirmProvider, useConfirm } from "@aurea/ui"` resolve.

## painel
- [x] Repontar todos os consumidores de `BottomSheet`/`useConfirm` para `@aurea/ui`
  (`ReservaDetalheSheet`, `GuiaAgendamento`, `ConfirmarAlteracoesModal`,
  `DisponibilidadePage`, `main.tsx`) e **remover** `src/components/BottomSheet.tsx` e
  `src/contexts/ConfirmContext.tsx` — `grep` sem imports antigos; `typecheck` verde.
- [x] #12 — `PersonalizacaoPage.onRemoverLogo` confirma antes de remover, com
  `pedirConfirmacao({ perigo: true, titulo: "Remover o logo?", textoConfirmar: "Remover" })`
  (renomeado por colisão com a `function confirmar()` de salvar); só remove no "Confirmar".
- [x] #8 — `ReagendarPicker.escolher` mostra resumo "de → para" (serviço, profissional,
  horário atual riscado → novo) via `useConfirm` antes de `reagendar.mutateAsync`; só
  reagenda no "Reagendar"; "Voltar" fecha sem efeito.

## agendar
- [x] Montar `ConfirmProvider` de `@aurea/ui` no topo da árvore (`main.tsx`) —
  endurecimento da superfície pública: só client-side, nenhuma entrada/endpoint novo.
- [x] #4 — na reserva confirmada, "Compartilhar"/"Copiar link" full-width (`size="lg"
  w-full`) iguais ao "Cancelar reserva", empilhados; comportamento inalterado.
- [x] #5 — "Cancelar reserva" chama `aoCancelar` → confirmação (`perigo`) antes de
  `cancelar.mutate()`, texto avisando que é irreversível; só cancela no "Confirmar".

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em `@aurea/ui`, `painel` e `agendar`
- [x] `pnpm --filter @aurea/api test` verde (152 testes; nada da api mudou — sanity)
- [x] `pnpm --filter @aurea/ui build` verde (contracts/ui buildam antes dos apps)
- [ ] Fluxo manual (Augusto, no browser): (a) agendar — botões alinhados + confirmação ao
  cancelar; (b) painel — confirmação ao remover logo
