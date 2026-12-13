# Tarefas — [0017] Conflitos ao mudar o expediente

> Primeira tarefa: criar a branch `fix/0017-conflitos-de-expediente` a partir da sprint atual.
> Ordem: contracts → api → painel. O bloco **B** (rascunho) é independente e pode ser feito e
> validado primeiro — é a parte que tira a dor imediata.

## contracts (@aurea/contracts)

- [x] **C1.** `MAX_FAIXAS_EXPEDIENTE = 70` + `ImpactoExpedienteInput`
  (`profissionalId: z.string().uuid().nullable()`, `faixas: z.array(FaixaDisponibilidadeInput).max(MAX_FAIXAS_EXPEDIENTE)`),
  **e o mesmo `.max()` no `DefinirDisponibilidadeInput`** existente (achado F2) — aceite: os dois
  schemas rejeitam 71 faixas; `ImpactoExpedienteInput` aceita `profissionalId: null`; nenhum
  expediente real (≤ 7 dias × turnos que a UI permite) é rejeitado.
- [x] **C2.** `AgendamentoAfetado` (`{ reserva: ReservaPainel, itemId: uuid }`) e
  `ImpactoExpedienteResponse` (`{ afetados: AgendamentoAfetado[] }`) — aceite: `ReservaPainel` é
  **reusado**, sem cópia de campos; `tsc` limpo em `packages/contracts`.
- [x] **C3.** `faixasCobrem(faixas, inicioISO, duracaoMin): boolean` — puro, sem `Date.now()`, lê
  dia civil e minutos locais do próprio ISO; dia da semana por âncora `T12:00:00Z` — aceite: não
  importa nada de fora de `@aurea/contracts`.
- [x] **C4.** `expediente.spec.ts` — casos: dentro da faixa; borda exata (`fim === horaFim` cobre,
  `fim > horaFim` não); antes do início; dia da semana sem faixa; **dois turnos** com o atendimento
  caindo no almoço → `false`; atendimento cruzando a meia-noite → `false`; lista de faixas vazia →
  `false`; ISO com offset diferente de `-03:00` → resultado depende da hora **local do ISO**, não do
  fuso do runner — aceite: `pnpm --filter @aurea/contracts test` verde.

## api

- [x] **A1.** `VerificarAgendamentosAfetadosService.listar(ctx): Promise<{reservaId, itemId}[]>` —
  mesma lógica de cobertura, acumulando em vez de lançar; `select` passa a incluir `id` e
  `reservaId` — aceite: `where` continua com `tenantId` em **todas** as consultas.
  — invariante: isolamento
- [x] **A2.** `execute(ctx)` reimplementado sobre `listar()` (lança `409 AGENDAMENTO_AFETADO` se a
  lista não for vazia) — aceite: `guard.spec.ts` atual passa **sem alteração de expectativa**.
  — invariante: isolamento
- [x] **A3.** `ListarImpactoExpedienteService` — confere posse do `profissionalId` (404
  `PROFISSIONAL_NOT_FOUND` se não for do tenant), chama `listar()`, carrega as reservas com
  `{ id: { in: ids }, tenantId }` e monta com `montarReservaPainel`; ordena por `inicio` do item —
  aceite: nenhuma consulta sem `tenantId`; resposta valida contra `ImpactoExpedienteResponse`.
  — invariante: isolamento
- [x] **A4.** Rota `POST /expediente/impacto` no `agendamentoRoutes` (abaixo do `use()` de
  middlewares), parseando com `ImpactoExpedienteInput` — aceite: não grava nada; comentário no
  código explica por que é `POST` sendo leitura.
  — invariante: entitlement (herdado do router) + superfície
- [x] **A5.** Registrar o serviço no `container.ts` se o padrão do módulo exigir — aceite:
  `container.resolve(ListarImpactoExpedienteService)` funciona em runtime e no teste HTTP.
- [x] **A6.** Testes do guard (`guard.spec.ts`): `listar()` devolve **todos** os afetados (2+ itens,
  não só o primeiro); devolve `[]` quando tudo continua coberto; `execute()` segue lançando 409;
  caso "geral" enumera seguidores **com `tenantId`** — aceite: asserção explícita sobre o `where`
  das duas consultas.
- [x] **A7.** Teste HTTP `impacto.http.spec.ts`: sem token → **401**; sem entitlement → **402**;
  `profissionalId` de **outro tenant** → **404** (e **nada** do outro tenant na resposta); corpo
  inválido → **400**; 71 faixas → **400**; caso feliz → lista os itens afetados do próprio tenant e
  a resposta **não** contém `tenantId` — aceite: espelha o estilo de `slots.http.spec.ts`.
  — invariante: isolamento + entitlement + superfície

## painel

### Bloco B — rascunho preservado (independente, entregar primeiro)

- [x] **P1.** `lib/erros.ts`: `codigoErro(e): string | undefined` lendo `response.data.code` —
  aceite: `codigoErro(erro409) === "AGENDAMENTO_AFETADO"`.
- [x] **P2.** `EditorFaixas`: efeito de ressincronização passa a depender do **valor**
  (`JSON.stringify(faixasServidor)`) e **não sobrescreve** `porDia` quando o editor está sujo;
  `baseline` continua sempre atualizado — aceite: com o editor sujo, um refetch/erro **não** muda
  os campos; com o editor limpo, dado novo do servidor entra.
- [x] **P3.** Rascunho por escopo em `DisponibilidadePage` (`Record<string, PorDia>`, chave
  `"geral"` | `profissionalId`) — aceite: editar o geral, trocar para um profissional e voltar
  mantém o rascunho e o badge "● Alterações não salvas".
- [x] **P4.** Botão "Descartar alterações" (só quando sujo, ao lado do badge), com `useConfirm` —
  aceite: descartar volta ao estado do servidor e apaga o rascunho daquele escopo.

### Bloco A — fluxo de conflitos

- [x] **P5.** `lib/api/agendamento.ts`: `impactoExpediente(input: ImpactoExpedienteInput)` +
  `hooks/useDisponibilidade.ts`: `useImpactoExpediente()` (mutation, sem cache) — aceite: tipos
  vindos de `@aurea/contracts`, nada redeclarado.
- [x] **P6.** Extrair `ReagendarPicker` para `components/ReagendarPicker.tsx` **sem mudar
  comportamento** (commit próprio) e importar em `ReservaDetalheSheet` — aceite: a tela de detalhe
  da reserva continua idêntica no browser.
- [x] **P7.** Prop opcional `faixasPropostas` no `ReagendarPicker`: filtra os slots por
  `faixasCobrem(faixasPropostas, slot.inicio, item.servico.duracaoMin)` antes do
  `slotsParaCalendario`; dia sem slot restante não aparece — aceite: sem a prop, comportamento
  idêntico ao de hoje.
- [x] **P8.** `ConflitosExpedienteSheet`: `BottomSheet` com (a) aviso de que cancelar/reagendar é
  **imediato, irreversível e notifica o cliente por e-mail**; (b) lista dos afetados em acordeão,
  cada um com dia/hora/serviço/profissional/cliente; (c) ações Reagendar (picker com
  `faixasPropostas`) e Cancelar (com `useConfirm` perigo); (d) rodapé "Salvar expediente"
  desabilitado enquanto houver pendência — aceite: item em `hold` (ou `consumidor == null`) mostra
  só Cancelar, com o motivo; item sem horário na interseção mostra a mensagem do critério 6;
  **reserva com mais de um atendimento** mostra `Cancelar reserva inteira (N atendimentos)` e a
  confirmação lista os outros que caem junto (critério 9b / achado F1).
- [x] **P9.** Loop: cada resolução dispara **nova** consulta de impacto (não remove do estado
  local); lista vazia habilita o rodapé; o clique executa o `PUT` pendente; um 409 no `PUT` final
  **reabre** a lista atualizada em vez de fechar — aceite: cenário do critério 8 não perde o
  rascunho nem trava.
- [x] **P10.** Ligar no `EditorFaixas`: `catch` do salvar checa
  `codigoErro(e) === "AGENDAMENTO_AFETADO"` → consulta impacto e abre o sheet; qualquer outro erro
  segue no toast de hoje — aceite: 402/500/rede continuam com o comportamento atual (e agora sem
  perder o rascunho).
- [x] **P11.** Mesmo tratamento no `voltarAoGeral` do `EditorProfissional`, passando as faixas do
  expediente geral como propostas — aceite: o 409 do `AlternarModoExpediente` abre o mesmo sheet e,
  ao zerar, executa o `PUT /expediente-modo`.

## agendar

- Nenhuma tarefa.

## Validação final (Definition of Done)

- [x] `pnpm build` (contracts/ui antes dos apps) sem erros.
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em `contracts`, `api` e `painel`.
- [x] `pnpm --filter @aurea/contracts test` verde.
- [x] `pnpm --filter @aurea/api test` verde.
- [x] Fluxo manual no painel (Augusto): (1) encurtar o expediente **sem** conflito → salva direto;
  (2) encurtar **com** conflito → sheet lista os afetados; reagendar um, cancelar outro; salvar;
  (3) tomar erro no meio → o rascunho continua na tela; (4) trocar de escopo e voltar → rascunho
  intacto; (5) "voltar a seguir o geral" com conflito → mesmo fluxo.
