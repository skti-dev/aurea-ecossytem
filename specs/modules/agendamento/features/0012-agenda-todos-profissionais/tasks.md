# Tarefas — [0012] Agenda do painel: ver TODOS os profissionais (timeline multi-coluna)

> Primeira tarefa: criar a branch `feat/0012-agenda-todos-profissionais` a partir da
> sprint atual.

## contracts (@aurea/contracts)
- [ ] Nenhuma. `ReservaPainel.itens[].profissional = { id, nome }` e
  `ListarReservasPainelQuery.profissionalId.optional()` já cobrem o caso (verificado).

## api
- [ ] Nenhuma alteração de código. O serviço já lista todos os profissionais sem
  `profissionalId`, preso a `tenantId` (`ListarReservasPainelService.ts:39-50`).
- [ ] (Rede de segurança) `pnpm --filter @aurea/api test` continua verde após a feature.

## painel
- [ ] **Destravar o hook** — `src/hooks/useReservas.ts`: `enabled: !!(params.de &&
  params.ate)`. — critério: com "Todos" (sem `profissionalId`) a consulta dispara e a
  `queryKey` distingue "todos" de cada profissional (`profissionalId ?? null`).
- [ ] **Helper de cor** — `src/lib/coresProfissional.ts`: `corDoProfissional(id: string)`
  retorna uma classe de acento de uma **lista fixa** (hash determinístico do id). — critério:
  mesmo id → mesma classe; classes são literais estáticas (o Tailwind gera o CSS); teste
  unitário de determinismo/estabilidade passa.
- [ ] **Timeline multi-coluna** — `src/components/AgendaCalendario.tsx`: aceitar
  `colunas: ColunaAgenda[]` (id, nome, acento, atendimentos) + `turnos` de fundo;
  eixo = união dos marcos de todas as colunas + turnos; render com régua de horas
  compartilhada sticky à esquerda e N colunas roláveis à direita; cabeçalho com o nome
  **só quando >1 coluna**. — critério: com 1 coluna, sem regressão visual; com N, cada
  coluna mostra nome + blocos com o acento; nenhum atendimento recortado; toque no bloco
  chama `onSelecionar(reservaId)`.
- [ ] **Página: Todos + default + agrupamento** — `src/pages/agendamento/AgendaPage.tsx`:
  `<option value="TODOS">Todos os profissionais</option>` no topo do `<select>` e
  **default = "Todos"**; `profissionalId` condicional no `useReservas`; montar
  `ColunaAgenda[]` a partir das reservas do dia (sem filtro por profissional em "Todos",
  agrupado **por item** `profissional.id`, nome vindo do item; ordenado por
  `indexOf` em `profissionais.data`, id ausente vai ao fim por nome); fundo de expediente
  = geral em "Todos" / efetivo em "um"; `diasFaixa` marca dia se **qualquer** profissional
  tem atendimento. — critério: abre em "Todos"; trocar para um profissional volta à coluna
  única; a faixa de dias marca dias com atendimento de qualquer um; estados
  carregando/vazio/erro preservados.
- [ ] **Fuso:** as chaves de dia continuam vindas de `diaCivilDoISO(item.inicio)` (relógio
  de parede), nunca de `new Date()`. — critério: dia correto perto da meia-noite.

## agendar
- [ ] Nenhuma (feature restrita ao painel).

## Validação final (Definition of Done)
- [ ] `pnpm --filter @aurea/painel typecheck` e `lint` sem novos erros.
- [ ] `pnpm --filter @aurea/api test` verde.
- [ ] Fluxo manual (Augusto, no browser): abrir Agenda → vem "Todos"; ver colunas por
  profissional num dia com atendimentos de 2+ pessoas; trocar para um profissional (coluna
  única, sem regressão); dia sem atendimento (vazio); faixa de dias marcando corretamente;
  celular (régua fixa + colunas rolando); toque no bloco abre o detalhe e reagenda/cancela.
- [ ] Isolamento por tenant conferido: a consulta "Todos" traz só reservas do próprio
  tenant (invariante 1; sem regressão no `ListarReservasPainelService`).
