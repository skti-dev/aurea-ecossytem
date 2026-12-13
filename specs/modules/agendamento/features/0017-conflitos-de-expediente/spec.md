# [0017] Conflitos ao mudar o expediente: resolver agendamento por agendamento (sem perder o rascunho)

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [x] ui

## Problema / motivação

Hoje mudar o expediente com agenda cheia é um **beco sem saída**, e ainda **custa o trabalho já
feito**.

**(A) Beco sem saída.** `VerificarAgendamentosAfetadosService` roda antes de gravar e, no primeiro
item de reserva que deixaria de estar coberto pelo novo expediente, lança
`409 AGENDAMENTO_AFETADO` com a frase *"A alteração invalida um horário já agendado."*
(`VerificarAgendamentosAfetadosService.ts:90,103,120-126`). O guard está **certo** — é ele que
impede a agenda de ficar inconsistente. O problema é o que sobra para o lojista: uma frase que
**não diz qual** agendamento, **nem quantos**, **nem em que dia**, e **nenhum caminho** para
resolver. Ele teria de adivinhar quais horários conflitam, sair do Expediente, ir na Agenda,
cancelar/reagendar no escuro, voltar e tentar de novo — e repetir a cada tentativa frustrada.
Na prática: **não dá para encurtar o expediente de um estabelecimento que já tem clientes**.

**(B) O rascunho é perdido no erro.** `EditorFaixas` ressincroniza o estado local com o servidor
num `useEffect([faixasServidor, padraoQuandoVazio])` (`DisponibilidadePage.tsx:117-125`), e
`faixasServidor` é **um array novo a cada render do pai** — `paraPayload(data)` é chamado inline em
`EditorGeral` (`:316`) e em `EditorProfissional` (`:406`). O pai re-renderiza sempre que a mutação
muda de estado, porque lê `definir.isPending` (`:318`, `:408`). Sequência real do 409:

1. lojista edita 4 dias → badge "● Alterações não salvas" acende (`:126`);
2. confirma → `onSalvar` → `isPending: true` → pai re-renderiza → **novo array** → efeito dispara →
   `setPorDia(baseline)`;
3. a API responde 409 → `isPending: false` → re-renderiza de novo → efeito de novo.

O `catch` (`:188-191`) nem precisa apagar nada: **o efeito já apagou**. O lojista vê um toast de
erro que não explica nada e o formulário **de volta ao estado do servidor**. Todo o trabalho
perdido — e o próximo passo dele é refazer tudo para tomar o mesmo 409.

Os dois problemas se somam: o único jeito de descobrir *que* existe conflito é tomando o erro que
apaga o rascunho.

## Resultado esperado (critérios de aceite)

**(A) Fluxo de resolução em loop**

1. Salvar um expediente que **não** afeta ninguém continua salvando **direto** — mesmo número de
   passos de hoje (a confirmação de diff da `ConfirmarAlteracoesModal` permanece), **sem** telas
   novas.
2. Salvar um expediente que afeta agendamentos **não grava nada** e abre a tela de conflitos,
   listando **todos** os atendimentos afetados com dia, horário, serviço, profissional e cliente.
3. A tela deixa explícito, **antes** de qualquer ação, que cancelar/reagendar é **imediato e
   irreversível**, e que o **cliente será avisado por e-mail**.
4. Para cada atendimento afetado, o lojista escolhe **Reagendar** (picker de horários livres) ou
   **Cancelar**. Resolvido um, o fluxo segue para o próximo — em **loop**, até a lista zerar.
5. Os horários oferecidos no reagendamento são só os que servem **nos dois** expedientes (livres no
   atual **e** cobertos pelo proposto) — reagendar para um horário que o novo expediente também
   derrubaria é **impossível** por construção.
6. Quando não há horário que sirva nos dois, o item mostra só **Cancelar**, com o caminho
   alternativo escrito ("salve o novo expediente e reagende depois pela Agenda").
7. Zerada a lista, o fluxo pergunta se **confirma a alteração do expediente** (que ficou pendente o
   tempo todo) e só então grava. Um "não" fecha a tela **mantendo o rascunho** — as resoluções já
   aplicadas continuam aplicadas (ver risco 2).
8. Se, entre a última resolução e o `PUT`, entrar uma reserva nova no horário que vai sumir, o
   `PUT` toma 409 de novo, o fluxo **reabre a lista atualizada** e continua o loop — sem perder
   nada.
9. Itens em `hold` (reserva provisória, ainda não confirmada) aparecem na lista mas **só** oferecem
   Cancelar, com o motivo visível ("provisória — expira sozinha em alguns minutos").
9b. **Cancelar derruba a reserva inteira**, não só o atendimento em conflito (não existe cancelamento
   por item — `CancelarReservaPainelService` opera por `reservaId`). Quando a reserva tem mais de um
   atendimento, o botão diz `Cancelar reserva inteira (N atendimentos)` e a confirmação **lista os
   outros atendimentos** que serão derrubados junto. *(achado F1 da crítica)*
10. O mesmo fluxo cobre "Voltar a seguir o geral" (`AlternarModoExpediente`), que hoje morre no
    mesmo 409 sem saída.

**(B) Rascunho preservado**

11. Erro de qualquer natureza ao salvar (409, 402, 500, rede) **não** apaga o que o lojista editou:
    o editor continua mostrando o rascunho e o badge "● Alterações não salvas".
12. Refetch em segundo plano (invalidação, foco na janela) **não** sobrescreve um editor sujo.
13. Trocar o escopo (geral ⇄ profissional) e voltar **preserva** o rascunho não salvo daquele
    escopo, enquanto a página do Expediente estiver aberta.
14. Existe um jeito explícito de **descartar** o rascunho e voltar ao que está no servidor.
15. Com o editor **limpo** (sem rascunho), dados novos do servidor continuam entrando normalmente —
    a proteção vale só enquanto está sujo.

## Escopo

- **Dentro:**
  - Endpoint privado **somente-leitura** que devolve os agendamentos que um expediente proposto
    afetaria (a "prévia do 409"), reusando o guard.
  - Refatoração do `VerificarAgendamentosAfetadosService` para **listar** os afetados (hoje ele só
    lança no primeiro) — `execute()` mantém o comportamento atual para todos os chamadores.
  - Tela/modal de resolução em loop no painel, reusando `cancelarReserva` e `reagendarItem`, que já
    existem (`routes.ts:292-311`).
  - Extração do `ReagendarPicker` (hoje privado em `ReservaDetalheSheet.tsx:161`) para componente
    próprio, com filtro opcional pelo expediente proposto.
  - Correção da ressincronização do `EditorFaixas` + rascunho por escopo + botão de descartar.
- **Fora:**
  - ❌ **Atomicidade** entre as resoluções e a gravação do expediente (ver risco 2) — v1 é
    sequencial, cada operação é a mesma que o lojista já podia fazer na Agenda.
  - ❌ Estender o fluxo para **bloqueios** (`POST /bloqueios` também pode dar 409). O serviço já
    fica preparado; a UI é spec própria.
  - ❌ Reagendar **em massa** ("empurrar todos 1h para a esquerda") — v1 é item a item.
  - ❌ Reagendar para um horário que **só** existe no expediente novo (ver risco 1).
  - ❌ Persistir o rascunho em `localStorage`/servidor — sobrevive a erros e à troca de escopo,
    **não** a um F5.
  - ❌ Mexer no motor de slots, no `ReagendarItemService` ou no `CancelarReservaPainelService`.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o endpoint novo é **privado** e entra sob o
  `agendamentoRoutes.use(...)` existente (`routes.ts:79-84`) — `tenantId` sempre de
  `req.tenant!.id`, derivado do **usuário autenticado**, nunca de body/param. O corpo carrega apenas
  `profissionalId` + `faixas` propostas; o `profissionalId` é **checado como do tenant** antes de
  qualquer leitura (mesmo padrão de `DefinirDisponibilidadeService.ts:33-42`). Toda consulta reusa
  as do guard, que já filtram por `tenantId` (`VerificarAgendamentosAfetadosService.ts:66-78`,
  `:113-117`), e a montagem da resposta reusa `montarReservaPainel(prisma, tenantId, …)`, que busca
  serviço e profissional **sempre com `tenantId`** e **nunca** devolve `tenantId`.
- **Entitlement:** nenhum recurso novo de módulo — a rota nasce dentro do router de agendamento, que
  já passa por `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`. Todas as
  ações do loop (cancelar, reagendar, gravar expediente) são chamadas às rotas **existentes**, todas
  já gateadas. Assinatura suspensa no meio do loop → 402 na próxima ação, e o rascunho fica intacto
  (critério 11).
- **Superfície:** **só privada** — nada é adicionado ao `agendar`. Ainda assim há endurecimento a
  fazer, porque é um `POST` com corpo estruturado que dispara varredura:
  - `faixas` validadas por zod reusando `FaixaDisponibilidadeInput`, com **teto de itens** (o
    expediente tem 7 dias; um número absurdo de faixas é abuso, não uso);
  - a varredura é **naturalmente limitada** — só itens do próprio tenant, só futuros
    (`inicio: { gte: agora }`), com o índice por `tenantId` já existente;
  - **exposição**: a resposta traz dados do consumidor (nome/telefone/e-mail) — exatamente os mesmos
    que `GET /reservas` já devolve na mesma superfície autenticada, via o mesmo montador. Nenhum
    campo novo é exposto, e o `hold` não vaza segredo (o montador nunca inclui token).

## Impacto por app

- **api:** `VerificarAgendamentosAfetadosService` ganha um `listar()` (mesma lógica de cobertura,
  sem `throw`) e `execute()` passa a ser `listar()` + lança se houver algo — os três chamadores
  (`DefinirDisponibilidadeService.ts:52-55`, `DefinirExpedienteGeralService.ts:31-34`,
  `AlternarModoExpedienteService.ts:56-59`) **não mudam**. Rota nova
  `POST /modules/agendamento/expediente/impacto` + serviço de leitura que monta a resposta com
  `montarReservaPainel`. Testes novos no `guard.spec.ts` e um teste HTTP da rota.
- **painel:** `DisponibilidadePage` deixa de perder rascunho e passa a abrir o fluxo de conflitos no
  409; componente novo de resolução em loop; `ReagendarPicker` extraído de `ReservaDetalheSheet` e
  reusado com filtro; hooks novos em `useDisponibilidade.ts`; helper puro de "cobertura pela faixa
  proposta" em `lib/expediente.ts` (com teste).
- **agendar:** nenhum.
- **ui (@aurea/ui):** o fluxo empilha bottom sheets (confirmação → conflitos → `useConfirm`), o que
  destapou um bug de scroll do `BottomSheet`: cada um guardava "o overflow de antes" e o de cima
  guardava `hidden`, então fechar tudo deixava a página **sem barra de rolagem**. A trava virou
  compartilhada por contador (`scroll-lock.ts`), com teste de regressão. Achado no teste funcional
  da 0017; corrigido aqui por ser consequência direta do empilhamento que esta feature introduz.
- **contracts (@aurea/contracts):** `ImpactoExpedienteInput` e `ImpactoExpedienteResponse` novos, mais
  o teto `MAX_FAIXAS_EXPEDIENTE` aplicado também ao `DefinirDisponibilidadeInput` existente. Nenhum
  schema muda de **forma** — `ReservaPainel` e `ItemReservaPainel` são **reusados**.

## Contratos de API envolvidos

| Contrato | Mudança |
|---|---|
| `ImpactoExpedienteInput` | **novo** — `{ profissionalId: string.uuid().nullable(), faixas: FaixaDisponibilidadeInput[] }` (`null` = expediente geral) |
| `ImpactoExpedienteResponse` | **novo** — `{ afetados: { reserva: ReservaPainel, itemId: string }[] }` (um registro por **item**; a reserva vem inteira para o painel reusar picker e detalhe) |
| `ReservaPainel` / `ItemReservaPainel` | **sem mudança** — reusados como estão (`contracts/.../index.ts:577-613`) |
| `DefinirDisponibilidadeInput` | `faixas` ganha `.max(MAX_FAIXAS_EXPEDIENTE)` — endurecer só a leitura e deixar a **gravação** sem teto seria decorativo *(achado F2 da crítica)*. Forma inalterada. |
| `ReagendarItemInput` | **sem mudança** |

Rotas envolvidas: **nova** `POST /modules/agendamento/expediente/impacto`; **existentes e
inalteradas** `PUT /disponibilidade-geral`, `PUT /profissionais/:id/disponibilidade`,
`PUT /profissionais/:id/expediente-modo`, `POST /reservas/:id/cancelar`,
`POST /reservas/:id/itens/:itemId/reagendar`, `GET /reservas/:id/itens/:itemId/horarios`.

## Notificações (WhatsApp / e-mail)

Nenhum canal, template ou job novo. Mas o fluxo **dispara notificações reais**: cada cancelamento
passa por `notificacoes.aoCancelar` (`CancelarReservaPainelService.ts:49-56`) e cada reagendamento
notifica o consumidor — ou seja, resolver 5 conflitos manda **5 e-mails a clientes de verdade**.
Isso é comportamento desejado (o cliente precisa saber), mas **tem de estar escrito na tela antes
do primeiro clique** (critério 3): é a diferença entre "mexi numa configuração" e "avisei cinco
pessoas que o horário delas mudou".

## Riscos / questões em aberto

| # | Risco | Mitigação |
|---|---|---|
| 1 | 🔴 **Reagendar para o expediente NOVO é impossível.** `ReagendarItemService` revalida o instante contra o expediente **gravado** (`ReagendarItemService.ts:80-90`, via `CalcularSlotsService`). Se o expediente for **deslocado** (9–18 → 12–20), o alvo natural (18–20) ainda não existe → 409 `SLOT_INDISPONIVEL`. | **Decidido:** oferecer só a **interseção** (livre no atual ∩ coberto pelo proposto) — critério 5. No caso deslocado a interseção pode ser vazia → só Cancelar, **com o caminho alternativo escrito** (critério 6). Alternativa (simular o expediente proposto no motor **e** no reagendar) foi **rejeitada para a v1**: obrigaria o `ReagendarItemService` a validar contra um expediente que não está gravado — exatamente a brecha que o guard existe para fechar. |
| 2 | 🔴 **Não é atômico.** Cancelamentos e reagendamentos são gravados **na hora**; o expediente só no fim. Abandonar o fluxo no meio (ou um 500 no `PUT`) deixa clientes cancelados **e** o expediente antigo. | Assumido e declarado. Mitigações: (a) a tela abre com a lista **inteira** e um "Continuar" explícito antes da primeira ação; (b) cada resolução é a **mesma** operação que o lojista já podia fazer pela Agenda — nada de estado meio-gravado inventado por esta feature; (c) o rascunho do expediente **não se perde** (item B), então retomar é reabrir e salvar. Atomicidade real exigiria aplicar tudo num endpoint transacional — **spec própria**, se a dor aparecer. |
| 3 | 🟠 **Cancelamento em massa por engano.** A tela torna fácil cancelar N clientes em sequência; e-mails saem a cada um. | Cancelar já passa pelo `useConfirm` com `perigo`; a tela mostra nome e horário do cliente **em cada passo** — não existe "cancelar todos", por decisão de escopo. Aviso de notificação no topo (critério 3). |
| 4 | 🟠 **A lista pode ficar velha** durante o loop (reserva nova chegando pelo link público). | A lista é **re-consultada a cada resolução** (o endpoint é a fonte de verdade, não o estado local) e o `PUT` final continua protegido pelo guard: se ainda houver conflito, 409 → reabre o loop (critério 8). O guard **nunca** é afrouxado. |
| 5 | 🟠 **Corrigir o `useEffect` pode congelar o editor** com dado velho (o inverso do bug). | Critério 15 é explícito: a proteção vale **só** enquanto sujo. A ressincronização passa a comparar **por valor** e o `baseline` é sempre atualizado — o que muda é apenas não pisar no rascunho. Precisa de teste do helper puro. |
| 6 | 🟡 **`hold` na lista.** Item em hold ativo bloqueia o expediente mas **não** pode ser reagendado (`ReagendarItemService.ts:56-62` exige `confirmada`) e nem tem consumidor (`ReservaPainel.consumidor` é `nullable`). | Critério 9: só Cancelar, com motivo visível. A UI não pode assumir `consumidor` não-nulo — o contrato é `nullable` de propósito. |
| 7 | 🟡 **Extrair o `ReagendarPicker`** mexe numa tela em produção (`ReservaDetalheSheet`). | Extração **sem mudança de comportamento**: o filtro novo é uma prop **opcional**; ausente = exatamente o de hoje. |
| 8 | 🟡 **`POST` para uma leitura** foge do estilo REST das outras rotas. | Deliberado: o expediente proposto é um corpo estruturado (até 7 dias × N turnos) que não cabe em query string. A rota **não** grava nada; nome (`/impacto`) e comentário deixam explícito. |

**Questões em aberto (não bloqueiam):**

1. A tela de conflitos deve ser um `BottomSheet` (padrão do painel, mobile-first) ou uma etapa
   dentro da própria `ConfirmarAlteracoesModal`? Decidido no plano; não muda contrato.
2. Vale mostrar, junto de cada conflito, **por que** ele conflita ("o novo expediente de terça
   termina 12:00")? Melhora a compreensão e custa pouco — entra se couber sem inchar a tela.
