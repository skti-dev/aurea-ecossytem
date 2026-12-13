# Tarefas — [0011] Calendário compartilhado (agendar #1, painel #6 e #10)

> Primeira tarefa: criar a branch `feat/0011-calendario-compartilhado` a partir da sprint
> atual. Ordem: **ui → agendar → painel**. Não há contracts/api.

## contracts (@aurea/contracts)
- [x] Nada a fazer — reusa `ConsultarSlotsResponse`/`Slot`/`ReservaPainel`. (marcador)

## api
- [x] Nada a fazer — rotas de slots (pública) e horários-reagendar/reservas (privadas) já
      aceitam janela `de/ate` e já têm entitlement + teto `JANELA_MAX_DIAS=62`. (marcador)

## ui (@aurea/ui)
- [x] `packages/ui/src/seletor-dia.tsx`: `SeletorDia` (faixa horizontal rolável) +
      `DiaSelecionavel` (`selecionavel?`, `marcado?`). Classes `primaria-*` literais estáticas.
      — **aceite:** dia `selecionavel:false` esmaecido e não clicável; `marcado` mostra
      ponto/realce; selecionado com acento `primaria-*`; rola no mobile; sem fetch/contracts.
- [x] `packages/ui/src/grade-horarios.tsx`: `GradeHorarios` + `HorarioSelecionavel`
      (`desabilitado`/`titulo`/`destacado`), prop `colunas` (3|4).
      — **aceite:** desabilitado com `disabled` real; `destacado` usa `primaria-*`;
      `onEscolher` só dispara em habilitado.
- [x] `packages/ui/src/seletor-horario.tsx`: `SeletorHorario` (compõe os dois), controlado,
      `estado` (ok|carregando|erro|vazio) + `slotVazio`.
      — **aceite:** trocar dia via `onSelecionarDia` sem refetch obrigatório; estados
      não-ok renderizam `slotVazio`; sem import de rede/contracts.
- [x] `packages/ui/src/index.ts`: exportar `SeletorDia`, `GradeHorarios`, `SeletorHorario`
      e tipos. — **aceite:** `pnpm --filter @aurea/ui build` gera `dist` + `.d.ts` novos.
- [x] `pnpm --filter @aurea/ui typecheck`+`build` verdes.

## agendar (#1)
- [x] `apps/agendar/src/lib/slotsParaCalendario.ts` (pura): `ConsultarSlotsResponse` →
      `DiaSelecionavel[]` (1º→último dia retornado; buracos `selecionavel:false`; `marcado`
      nos dias com slot) + mapa dia→`HorarioSelecionavel[]` (`chave=inicio`,
      `rotulo=horaLocalISO`).
      — **aceite:** **chaves de dia de `d.dia`/`inicio.slice(0,10)`, NUNCA de
      `new Date()`/`janela()`**; faixa não passa do último dia retornado; função pura.
      — **superfície pública:** só transforma dados já recebidos.
- [x] `apps/agendar/src/pages/AgendarPage.tsx` (passo "horario"): trocar o **loop**
      `:271-290` por `<SeletorHorario/>`, mantendo `Secao`+estados (`:257-270`) via
      `slotVazio`; estado `diaSelecionado` (default 1º dia com slot); `onEscolherHorario`
      → `adicionarItem(inicio)` (inalterado).
      — **aceite:** só os horários do dia escolhido; carregando/erro(retry)/vazio
      preservados; cor do tenant aplicada. — **superfície pública:** trocar dia é estado
      de cliente; 429/4xx seguem em `mensagemDeErro`.
- [x] Teste unitário `slotsParaCalendario` (Vitest se houver setup): dia disponível/
      indisponível, mapeamento, e **borda de meia-noite** (slot ~23h em tenant `-03`).

## painel (#10 reagendar)
- [x] `apps/painel/src/components/ReservaDetalheSheet.tsx` (`ReagendarPicker`, `:132`):
      substituir estado `dia`+setas por consulta **por janela**
      (`horariosReagendar(reserva.id, item.id, de, ate)`, N ≤ ~30) + `SeletorHorario`;
      normalizar com a mesma regra de chaves de dia; marcar horário **atual**
      (`desabilitado`) e **anteriores** (`destacado`+`titulo` "Adiantar").
      — **aceite:** faixa de dias com disponibilidade; grade preserva atual/adiantar;
      resumo "de → para" (`useConfirm`, 0010) e `reagendar.mutateAsync` intactos.
      — **invariante:** isolamento — item por `{id,reservaId,tenantId}` inalterado.
- [x] Conferir cache TanStack Query por janela (não refetch por dia).

## painel (#6 agenda)
- [x] `apps/painel/src/pages/agendamento/AgendaPage.tsx`: trocar setas + "Hoje" (`:124-152`)
      por `<SeletorDia/>`; ampliar `useReservas` para uma **janela** e derivar
      `DiaSelecionavel[]` com `marcado` nos dias com atendimento do profissional; dia
      selecionado segue filtrando `atendimentos` para `AgendaCalendario` (`:74-92`).
      — **aceite:** navegar por faixa; dias com atendimento marcados; "Hoje" = selecionar
      a chave de hoje; timeline do dia inalterada. — **invariante:** reservas por `tenantId`.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/ui typecheck` + `--filter @aurea/agendar typecheck` +
      `--filter @aurea/painel typecheck` sem novos erros; builds verdes.
- [x] `pnpm --filter @aurea/api test` verde (não tocamos a api).
- [ ] Fluxo manual (Augusto): **agendar** (dia+horários→carrinho→confirmar), **#10**
      reagendar (faixa+adiantar+resumo), **#6** agenda (faixa+dias marcados+timeline), em
      tenant com e sem disponibilidade em alguns dias.
