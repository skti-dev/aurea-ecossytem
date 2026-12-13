# [0012] Agenda do painel: ver TODOS os profissionais (timeline multi-coluna) — painel #7

- Status: em implementação
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

## Problema / motivação

O item **#7** do roadmap (grupo B, desbloqueado pelo #6/spec 0011): a agenda do painel
(`apps/painel`) só mostra **um profissional por vez**. Para o dono do estabelecimento, a
pergunta mais comum — "como está o meu dia inteiro?" — hoje exige trocar o `<select>`
profissional por profissional. O filtro padrão deveria ser **todos**.

Não é só ligar um filtro. A agenda hoje é **estruturalmente por profissional**:

- A timeline `apps/painel/src/components/AgendaCalendario.tsx` desenha **uma coluna** e o
  **eixo de horas a partir do expediente de UM profissional** (`turnos`,
  `AgendaCalendario.tsx:38-53`).
- `apps/painel/src/pages/agendamento/AgendaPage.tsx` filtra os atendimentos por
  `item.profissional.id !== profSelecionado` (`AgendaPage.tsx:102`) e o hook
  `useReservas` só habilita a consulta **com um profissional selecionado**
  (`enabled: !!params.profissionalId`, `hooks/useReservas.ts:26`).
- O seletor é um `<select>` de **um** profissional (`AgendaPage.tsx:164-176`).

Ver "todos" exige uma **timeline multi-profissional**: colunas por profissional (estilo
Google Calendar por recurso) e um eixo de horas que seja a **união** dos expedientes/
atendimentos visíveis — reconstrução da timeline, não um toggle.

Base já pronta (não reconstruir): a navegação de dia usa o **`SeletorDia`** da spec 0011
(faixa de dias com setas e "carregar mais") sobre uma janela de reservas. O #7 mexe na
**timeline/colunas**, não no seletor de dia. Ver [[seabratech-backlog-proximos-passos]].

## Resultado esperado (critérios de aceite)

1. **Filtro padrão = Todos.** Ao abrir a Agenda, o seletor vem em **"Todos os
   profissionais"** e a timeline mostra os atendimentos de **todos** os profissionais do
   dia selecionado. O `<select>` ganha a opção "Todos os profissionais" além de cada
   profissional individual.
2. **Timeline multi-coluna (recurso-view).** Em "Todos", a `AgendaCalendario` desenha
   **uma coluna por profissional** (com atendimento no dia), cada coluna com **cabeçalho =
   nome do profissional** e seus blocos de atendimento. Régua de horas **compartilhada** à
   esquerda. Com **um** profissional selecionado, a tela mantém o comportamento atual (uma
   coluna, sem regressão visual).
3. **Eixo de horas = união.** O eixo (primeiro/último marco) cobre a **união** do
   expediente de fundo com **todos** os atendimentos visíveis — nenhum atendimento é
   recortado, mesmo fora do expediente. (Mantém a fórmula de geometria por minuto já usada.)
4. **Distinção visual por profissional.** Cada coluna/bloco recebe um **acento de cor
   derivado do id do profissional** (paleta determinística no front — sem novo campo de
   contrato), legível sob qualquer cor de tenant. O nome do profissional continua explícito
   (cabeçalho da coluna); a cor é só reforço.
5. **Faixa de dias marca "tem atendimento de qualquer um".** Em "Todos", o ponto de
   "marcado" no `SeletorDia` acende se **algum** profissional tem atendimento naquele dia
   (hoje só considera o profissional selecionado, `AgendaPage.tsx:119-147`).
6. **Mobile-first.** Em telas estreitas, a régua de horas fica fixa à esquerda e a faixa de
   colunas **rola horizontalmente** (largura mínima por coluna); um profissional = coluna
   larga. Toque num bloco abre o `ReservaDetalheSheet` (reagendar/cancelar) como hoje.
7. **Isolamento por tenant preservado** (ver invariantes): a consulta sem `profissionalId`
   continua presa ao tenant do usuário autenticado. Estados carregando/vazio/erro
   preservados.
8. `pnpm --filter @aurea/painel typecheck`/`lint` sem novos erros; `@aurea/api test` verde
   (nenhuma mudança de api, mas roda como rede de segurança); fluxo manual na Agenda
   (todos ⇄ um profissional, dia com/sem atendimento, celular).

## Escopo

- **Dentro (apenas `apps/painel`, client-side):**
  - `AgendaCalendario.tsx`: evoluir de coluna única para **N colunas** (uma por
    profissional), com régua de horas compartilhada e acento de cor por profissional. `N=1`
    = comportamento atual.
  - `AgendaPage.tsx`: opção "Todos" no seletor + **default = Todos**; deixar de filtrar por
    profissional quando "Todos"; agrupar atendimentos por profissional em colunas; eixo de
    fundo = expediente geral (ver risco/decisão); marcação da faixa de dias por "qualquer
    profissional".
  - `hooks/useReservas.ts`: habilitar a consulta por **janela** mesmo sem
    `profissionalId` (`enabled` passa a exigir `de`/`ate`, não o profissional).
- **Fora:**
  - **Qualquer mudança em `@aurea/contracts`, na api ou no motor de slots.** O endpoint
    `GET /modules/agendamento/reservas` **já aceita** `profissionalId` opcional
    (`ListarReservasPainelQuery.profissionalId.optional()`,
    `contracts/.../agendamento/index.ts:581`) e o serviço já lista **todos** quando ausente,
    sempre por `tenantId` (`ListarReservasPainelService.ts:47`).
  - Novo campo de **cor** no profissional (a cor é derivada do id no front).
  - Layout de **semana/mês** ou drag-and-drop na timeline (segue clique → sheet).
  - Mudanças no `SeletorDia`/`GradeHorarios` de `@aurea/ui` (reusados como estão).
  - Reagendamento/cancelamento em si (já entregues; #8/#9/#10).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** superfície **privada**. A consulta de reservas resolve o
  tenant do **usuário autenticado** (`withTenant` → `req.tenant.id`); o
  `ListarReservasPainelService` filtra `tenantId` na reserva **e** no `itens.some`
  (`ListarReservasPainelService.ts:39-50`) — remover o filtro por `profissionalId` **não**
  afrouxa o isolamento (o `tenantId` permanece). O painel nunca envia `tenantId`/
  `profissionalId` de outro tenant; a lista de profissionais do `<select>` já vem do
  próprio tenant.
- **Entitlement:** inalterado. A rota `GET /reservas` já passa por
  `ensureEntitlement("agendamento")` (rota privada do módulo); nenhuma rota nova.
- **Superfície:** **privada apenas**. Nenhuma rota pública tocada; nenhum dado novo
  exposto — `profissional.{id,nome}` já vêm em cada item de `ReservaPainel`
  (`contracts/.../agendamento/index.ts:537`). Sem rate-limit/anti-abuso novo a considerar.

## Impacto por app

- api: **nenhum** (schema e serviço já aceitam `profissionalId` ausente = todos).
- contracts (@aurea/contracts): **nenhum** (reusa `ReservaPainel`; cor derivada no front).
- ui (@aurea/ui): **nenhum** (`SeletorDia` reusado como está).
- painel: `AgendaCalendario` (multi-coluna), `AgendaPage` (todos + default + agrupamento +
  marcação da faixa), `useReservas` (destravar `enabled`). Opcional: um helper de paleta
  determinística por id em `src/lib`.

## Contratos de API envolvidos

Nenhuma mudança. Consome, sem alterar:
- `GET /modules/agendamento/reservas` com `ListarReservasPainelQuery` **sem**
  `profissionalId` → `ReservaPainel[]` de todos os profissionais na janela
  (`apps/painel/src/lib/api/agendamento.ts:131`; serviço em
  `ListarReservasPainelService.ts`).
- `ReservaPainel.itens[].profissional = { id, nome }` para rotular/colorir as colunas.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **DECISÃO-CHAVE (para o gate): abordagem da timeline.** Recomendo **colunas por
  profissional** (recurso-view do Google Calendar), com régua de horas compartilhada e
  scroll horizontal das colunas no mobile — é o que o item #7 descreve e preserva o caso de
  1 profissional sem regressão. Alternativa considerada e **descartada**: coluna única com
  atendimentos sobrepostos e rótulo por bloco — quebra quando 2+ profissionais têm horário
  simultâneo (disputa de espaço ilegível), justamente o caso comum de "ver todos".
- **Expediente de fundo em "Todos" (simplificação v1 proposta):** o fundo tênue de
  expediente (`bg-primaria-100/50`) hoje vem do expediente **de um** profissional. Em
  "Todos", buscar o expediente específico de **cada** profissional exigiria N consultas
  (`useDisponibilidade` é por-profissional). Proposta v1: em "Todos", o **fundo** usa o
  **expediente geral** do estabelecimento (`useExpedienteGeral`, já carregado) e o **eixo**
  é a **união(geral, todos os atendimentos)** — assim nenhum atendimento é recortado,
  mesmo de quem tem expediente específico; só o sombreado de fundo pode não refletir o
  expediente custom de cada um. Em **um** profissional, mantém o expediente exato dele
  (comportamento atual). Alternativa (fora do v1): endpoint/hook que traga todos os
  expedientes de uma vez.
- **Muitos profissionais:** com muitas colunas, a timeline rola horizontalmente (sem teto
  artificial). Colunas restritas a quem **tem atendimento no dia** evitam colunas vazias.
  Validar legibilidade no fluxo manual; se necessário, largura mínima menor no mobile.
- **Carrinho com profissionais diferentes (0009):** uma reserva pode ter itens de
  profissionais distintos (`CriarHoldService` permite; só barra sobreposição do **mesmo**
  profissional). Comportamento **esperado** (não regressão): os itens dessa reserva caem em
  **colunas diferentes**; tocar qualquer bloco abre o `ReservaDetalheSheet` com a **reserva
  inteira** (todos os itens, inclusive os de outra coluna) — igual hoje. O agrupamento é
  **por item** (`item.profissional.id`), nunca por reserva.
- **Profissionais inativos e removidos:** `listarProfissionais` já retorna **todos** (sem
  filtro `ativo`, `ListarProfissionaisService.ts:12-16`) — inativos já aparecem no `<select>`
  hoje. Decisão v1: **manter** inativos como coluna/opção quando têm atendimento (o
  compromisso é real; ocultar esconderia trabalho agendado). Ordenação das colunas: pela
  ordem de `profissionais.data` (nome asc); um profissional **fora** dessa lista (ex.:
  hard-delete com reserva histórica) usa o **nome vindo do próprio item** e vai para o
  **fim** (desempate estável), sem coluna órfã sem rótulo. Filtrar inativos do seletor fica
  **fora** do escopo (decisão de produto separada).
- **Query dispara sempre após destravar o `enabled`:** com `enabled: !!(de && ate)` a
  consulta passa a rodar mesmo antes de `profissionais.data` chegar ou com zero
  profissionais (retornaria as reservas do tenant na janela). Inócuo — a timeline é guardada
  por `!profissionais.data?.length` (`AgendaPage.tsx:203`) — mas é um disparo novo; manter o
  guard de UI.
- **Fuso na borda do dia:** manter as **chaves de dia** vindas do relógio de parede do ISO
  (`diaCivilDoISO(item.inicio)`), nunca de `new Date()` (UTC) — mesmo cuidado da spec 0011.
- **Classe primária dinâmica não sai no CSS:** o acento por profissional deve usar uma
  paleta de **classes estáticas** (lista fixa de classes Tailwind sorteada por hash do id),
  não interpolação de classe — senão o Tailwind não gera o CSS (padrão do `Button`,
  `packages/ui/src/button.tsx`).
