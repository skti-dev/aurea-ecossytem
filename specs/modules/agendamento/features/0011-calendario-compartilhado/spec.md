# [0011] Calendário compartilhado (faixa de dias + slots) — agendar #1, painel #6 e #10

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [ ] api  [x] painel  [x] agendar  [ ] contracts  [x] ui

## Problema / motivação

O **grupo C** do roadmap quer **um** componente de calendário estilo Calendly em
`packages/ui`, reusado em três telas hoje ruins:

- **#1 `agendar`** — o passo "Escolha o horário" é uma **lista vertical gigante** (todos
  os dias empilhados, `AgendarPage.tsx:271-290`). Feio e difícil no celular.
- **#6 painel › agenda** — navegação de dia por **setas ‹ ›** (`AgendaPage.tsx:126-151`),
  uma tela "horrível".
- **#10 painel › reagendar** — picker de 1 dia com **setas ‹ ›** e refetch por dia
  (`ReservaDetalheSheet.tsx:200,209`), "feio".

Os três compartilham a mesma necessidade: **escolher um dia** (Calendly: faixa de dias
rolável) e agir naquele dia (escolher horário, ou ver os atendimentos). Decisão do gate
(Augusto, 2026-08-14): **construir o seletor de dia unificado E aplicá-lo nas três telas
nesta frente** — não deixar a faixa só no agendar. Ver [[seebratech-backlog-proximos-passos]].

## Resultado esperado (critérios de aceite)

1. Componente **`SeletorDia`** (faixa horizontal rolável de datas, mobile-first) em
   `@aurea/ui`, tingido pela cor do tenant (`primaria-*`), com dia selecionado e dias
   marcáveis (com/sem disponibilidade ou conteúdo).
2. Componente **`GradeHorarios`** (grade de horários por duração) em `@aurea/ui`, com
   estados disponível/selecionado/desabilitado(+motivo)/destacado.
3. **#1 agendar:** o passo "horario" passa a mostrar a **faixa de dias + só os horários do
   dia escolhido** (via `SeletorHorario` = `SeletorDia` + `GradeHorarios`). `adicionarItem`
   e o carrinho intactos.
4. **#10 reagendar (painel):** troca as setas pela **faixa**; passa a buscar os horários
   por **janela** (uma consulta ≤ 62 dias) em vez de dia-a-dia; usa `GradeHorarios`
   preservando os estados atuais (horário **atual** desabilitado, **anterior/adiantar**
   destacado) e o resumo "de → para" (0010) intacto.
5. **#6 agenda (painel):** troca as setas + "Hoje" pela **faixa**; a faixa marca os dias
   **com atendimento** numa janela; o corpo segue a `AgendaCalendario` (timeline) atual.
6. Isolamento por tenant, entitlement e endurecimento público **preservados** (ver abaixo).
   Estados carregando/erro/vazio preservados nas três telas.
7. `pnpm typecheck`/`lint` sem novos erros; `@aurea/ui` builda; `@aurea/api test` verde;
   fluxo manual nas três telas.
8. **Setas de rolagem (web):** como o arraste não rola a faixa no desktop, o `SeletorDia`
   mostra setas ‹ › quando há overflow e mantém o dia selecionado visível ao trocar de dia
   / clicar "Hoje". Vale para as três telas.
9. **Carregar mais (agenda #6):** a janela da faixa deixa de ser fixa — botões "＋" nas
   pontas estendem a janela de reservas (30 dias por clique, para trás/para frente).

## Escopo

- **Dentro:**
  - `@aurea/ui`: `SeletorDia`, `GradeHorarios` e a composição `SeletorHorario`
    (presentacionais, sem `@aurea/contracts` nem lib de datas).
  - `agendar`: integrar `SeletorHorario` no passo "horario" + normalização da resposta.
  - `painel`: **#10** migra o `ReagendarPicker` para faixa + janela + `GradeHorarios`;
    **#6** (`AgendaPage`) troca a navegação de dia por `SeletorDia` sobre uma janela de
    reservas. Ambas as mudanças são **client-side** (as rotas já aceitam janela `de/ate`).
- **Fora:**
  - Qualquer mudança em `@aurea/contracts`, na API ou no motor de slots — as rotas
    existentes (`horariosReagendar` e `listarReservas`) **já aceitam** janela `de/ate`.
  - Redesenho da timeline `AgendaCalendario` em si (#6) além da troca do seletor de dia.
  - Paginação/scroll infinito além do horizonte que o servidor já recorta.
  - Demais passos do agendar (serviço/profissional/carrinho/dados).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:**
  - `agendar` (pública): tenant segue pelo **slug** (`x-tenant-slug`), sem query nova.
  - `painel` (privada): as consultas de janela reusam rotas que resolvem o tenant do
    **usuário autenticado** (`withTenant`); o item do reagendar é buscado por
    `{ id, reservaId, tenantId }` (`HorariosReagendamentoService.ts:31`) e as reservas por
    `tenantId` (`ListarReservasPainelService`). Nenhuma mudança nesse filtro.
  - `@aurea/ui`: componentes presentacionais, sem rede, sem `tenantId`.
- **Entitlement:** inalterado. As rotas privadas de reagendar/reservas e a pública de
  slots já passam por `ensureEntitlement("agendamento")`; nenhuma rota nova.
- **Superfície pública endurecida:** o `agendar` não expõe dado novo (faixa/horários
  derivam da resposta já recebida; seleção de dia é estado de cliente). No `painel`,
  ampliar a janela de consulta continua **dentro** do teto anti-abuso já existente
  (`JANELA_MAX_DIAS = 62`, `CalcularSlotsService.ts:28,115`) — nada a afrouxar.

## Impacto por app

- api: **nenhum** (rotas já aceitam janela `de/ate`; teto de janela já existe).
- contracts (@aurea/contracts): **nenhum** (reusa `ConsultarSlotsResponse`/`Slot`).
- ui (@aurea/ui): **novos** `SeletorDia` (com setas de rolagem e props opcionais
  `onCarregarInicio`/`onCarregarFim`), `GradeHorarios`, `SeletorHorario` + export.
- agendar: passo "horario" usa `SeletorHorario`; normalização `ConsultarSlotsResponse`→props.
- painel: **#10** (`ReservaDetalheSheet` / `ReagendarPicker`) migra para faixa + janela +
  `GradeHorarios`; **#6** (`AgendaPage`) troca navegação de dia por `SeletorDia` sobre
  janela de reservas.

## Contratos de API envolvidos

Nenhuma mudança. Consome, sem alterar:
- `ConsultarSlotsResponse` = `{ timezone, dias: { dia, slots }[] }`
  (`packages/contracts/src/modules/agendamento/index.ts:249`), tanto na rota pública de
  slots (agendar) quanto na privada de horários de reagendamento (painel, já com `de/ate`,
  `apps/painel/src/lib/api/agendamento.ts:147`).
- `ReservaPainel[]` de `listarReservas({ de, ate, ... })` (#6), já por janela.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **Fuso na borda do dia (correção obrigatória):** as **chaves de dia** que casam a faixa
  com a disponibilidade têm de vir do **relógio de parede** (`d.dia` do servidor /
  `inicio.slice(0,10)`), **nunca** de `new Date()`/`janela()` (UTC) — senão, perto da
  meia-noite (tenant `-03`), a chave client diverge da do servidor (`gerarSlots.ts:68`) e
  slots ficam órfãos / dia inicial errado. Vale para agendar e para o #10.
- **Volume de dados no #6/#10:** trocar dia-a-dia por janela aumenta o payload (dias/mês
  em vez de 1). Fica dentro do teto de 62 dias; escolher uma janela sensata (ex.: ~21–30
  dias) e manter caching por janela no TanStack Query.
- **`disponivel` só existe quando se recebe a janela inteira:** por isso o #10 precisa
  migrar para consulta por janela (senão a faixa não sabe quais dias têm horário). Para
  #6, o marcador da faixa é "tem atendimento" (derivado das reservas da janela), não
  disponibilidade de slot.
- **Semântica "atual" vs "indisponível" no #10:** hoje o horário atual tem visual próprio
  (cinza) distinto de "indisponível". `GradeHorarios` modela via `desabilitado` +
  `titulo`; o caso tem só um "atual", então o colapso visual é tolerável — validar no
  fluxo manual.
- **Classe primária dinâmica não sai no CSS:** usar apenas classes `primaria-*` literais
  estáticas nos componentes novos (padrão do `Button`, `packages/ui/src/button.tsx:16`).
