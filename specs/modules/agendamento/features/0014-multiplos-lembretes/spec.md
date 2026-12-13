# [0014] Múltiplos lembretes antes do atendimento (até 3)

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

A spec **0006** entregou o motor de notificações com **um único lembrete** por reserva:
a config guarda `lembreteHorasAntes` (um `Int` escalar) e o agendador enfileira **um** job
de lembrete por reserva, sob um `jobId` determinístico único (`lembrete:${reservaId}`).

Evidências do estado atual (1 lembrete só):
- Schema: `lembreteHorasAntes Int @default(24)` — `apps/api/prisma/schema.prisma:193`.
- Contrato: `lembreteHorasAntes: z.number().int().min(0).max(720)` —
  `packages/contracts/src/modules/agendamento/index.ts:181`.
- Agendador: lê **1** valor `horas`, calcula **1** instante, agenda **1** job —
  `AgendarNotificacaoService.ts:56-75`; `jobId` único por reserva —
  `FilaNotificacoes.ts:31-33`.
- Cancelar/reagendar removem/recriam **exatamente 1** `jobId` —
  `AgendarNotificacaoService.ts:36-45`.
- UI: um único `<input type="number">` — `apps/painel/src/pages/agendamento/ConfigPage.tsx:250`.

Um lembrete só não cobre bem o no-show: um aviso "24h antes" e outro "2h antes" reduzem
falta muito mais do que qualquer um sozinho. O lojista precisa poder configurar **mais de um**
lembrete — com um **teto** (anti-abuso) de **3**.

> Recorte deliberado: a **identidade visual do e-mail** (item #14 do roadmap — cor do tenant +
> espaço p/ logo, eixo `core`) **NÃO** entra aqui. Compartilha o path de render, mas é outro
> eixo e outro concern; vira spec própria. Ver "Fora".

> **Atualização (2026-08-15):** a unidade passou de **horas** para **minutos** (piso de 10 min),
> a pedido do lojista, para permitir lembretes curtos (ex.: "10 minutos antes"). O armazenamento
> é em minutos (`lembretesMinutosAntes`, `10..43200`); o painel deixa digitar em horas ou minutos.
> Ver o addendum no fim desta spec e o plan.

## Resultado esperado (critérios de aceite)

1. **Config com até 3 lembretes:** o lojista configura de **0 a 3** lembretes, cada um em
   **minutos antes** (inteiro, `10..43200` — de 10 min a 720 h), podendo digitar em horas ou
   minutos no painel. **Lista vazia = desligado** (não envia nenhum lembrete).
2. **Sem duplicatas:** a config rejeita dois lembretes com o mesmo número de horas.
3. **Agenda N:** ao confirmar uma reserva, é agendado **um job por lembrete configurado**,
   cada um ancorado no **item mais cedo** da reserva (mesma âncora da 0006), no instante
   `inicioMaisCedo − horas`. Só agenda os que ainda estão **no futuro** (instante já passado
   é pulado — mantém a regra da 0006, agora por-lembrete).
4. **Reagendamento recalcula todos:** ao reagendar um item pelo painel, **todos** os lembretes
   pendentes da reserva são recalculados para o novo horário do item mais cedo.
5. **Cancelamento limpa todos:** ao cancelar (painel ou token), **todos** os lembretes pendentes
   da reserva são cancelados (nenhum dispara depois).
6. **Idempotência forte:** reconfirmar/reagendar não duplica lembretes e não deixa órfãos —
   inclusive quando a **quantidade de lembretes mudou** entre um agendamento e o seguinte
   (ex.: tinha 3, passou a 1 → os 2 antigos somem).
7. **Painel:** a tela de Configuração permite adicionar/remover linhas de lembrete (até 3),
   valida no cliente (1..720, sem duplicata, máx. 3) e mostra a mudança no **modal de diff**.
8. **Não regride a 0006:** confirmação/cancelamento/reagendamento imediatos, worker, entitlement,
   throttle e isolamento seguem idênticos.

## Escopo
- Dentro:
  - Contrato: `lembreteHorasAntes` (escalar) → **`lembretesHorasAntes: number[]`** (lista),
    `1..720` cada, **máx. 3**, **sem duplicatas**; default `[24]`; `[]` = desligado.
  - Schema Prisma: coluna escalar → **`Int[]`**; migration que **converte** o valor atual
    (`0` → `[]`; `N>0` → `[N]`) e mantém default `[24]` para linhas novas.
  - Agendador (`AgendarNotificacaoService`): enfileira **N** jobs de lembrete com `jobId`
    **por slot de índice** (`lembrete:${reservaId}:${i}`, `i ∈ 0..MAX-1`); ao (re)programar,
    **remove sempre os MAX slots** antes de reagendar a lista atual (idempotência + limpa órfão).
  - `jobIdLembrete(reservaId, i)` passa a receber o índice; `MAX_LEMBRETES` como constante única.
  - Config services (`Obter`/`Atualizar`), `configSelect`, normalização (ordena desc. e dedupe).
  - UI do painel (`ConfigPage`): editor de até 3 lembretes + `diffConfig` do novo campo.
  - Testes Vitest do agendador (N jobs, pular passado, idempotência ao encolher a lista,
    cancelar limpa todos) e do contrato (teto, duplicata, vazio).
- Fora:
  - **Item #14** (identidade visual do e-mail: cor do tenant + logo, fallback Aurea) — eixo
    `core`, spec própria. Aqui o **render do lembrete permanece igual** (0006).
  - Novos canais (WhatsApp — item #17), texto diferenciado por lembrete ("faltam X h"),
    lembrete por-item (mantém âncora no item mais cedo, como na 0006).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** inalterado. A config é lida por `tenantId` (`ObterConfigService`),
  o job de lembrete carrega só `tenantId`/`reservaId`, e o render relê tudo por `tenantId`
  (`RenderizarNotificacaoService`). Nenhuma query nova sem `tenantId`.
- **Entitlement:** inalterado. O worker (`ProcessarNotificacaoService`) revalida
  `assertAtiva(tenantId, "agendamento")` por job — vale para cada um dos N lembretes.
- **Superfície:** só superfície **privada** (config no painel, sob `ensureAuthenticated →
  withTenant → ensureEntitlement`). Não há superfície pública nova. **Anti-abuso:** o teto de
  **3** lembretes na config (imposto no `route.parse` do contrato) + o throttle por destino
  (`NOTIF_DESTINO_LIMITE`, default **5** por janela de **1h** — `env.ts`, consumido em
  `ProcessarNotificacaoService.ts:64`) e por tenant já existentes limitam o volume. Como os
  lembretes disparam em instantes distintos (ex.: 24h/2h/1h antes), raramente caem na mesma
  janela → 3 lembretes por reserva não estouram o teto.

## Impacto por app
- **api:** schema + migration; agendador (N jobs + idempotência por slots); `jobIdLembrete`;
  `configSelect`; `Obter`/`Atualizar` config (normalização); testes.
- **painel:** editor de até 3 lembretes na `ConfigPage` + diff no modal.
- **agendar:** nenhum.
- **contracts (@aurea/contracts):** `lembretesHorasAntes: number[]` + `MAX_LEMBRETES`.

## Contratos de API envolvidos
- `AgendamentoConfigInput` / `AgendamentoConfig` (mesma rota privada de config já existente —
  `GET`/`PUT` da config do módulo). Sem rota nova.

## Notificações (WhatsApp / e-mail)
- Só **e-mail** (canal atual). Conteúdo do lembrete **idêntico** ao da 0006 — nada de visual
  novo aqui. O que muda é **quantos** lembretes e **quando**, não **o que** eles dizem.

## Riscos / questões em aberto
- **Migração de dados:** converter escalar→array preservando semântica (`0` = desligado → `[]`).
  Coberto pela migration (aditiva + `UPDATE` + drop da coluna antiga). Rollback = restaurar
  coluna escalar a partir do 1º elemento (documentar no plan).
- **Idempotência ao encolher a lista:** resolvida removendo **todos os MAX slots** antes de
  reagendar (não depende de conhecer a config anterior). Testar explicitamente.
- **Renomear o campo** (`lembreteHorasAntes`→`lembretesHorasAntes`) toca vários arquivos e
  2 arquivos de teste; é mudança de contrato consciente (fonte única em `@aurea/contracts`).

## Addendum (2026-08-15) — unidade em minutos (piso 10 min)

A pedido do lojista, os lembretes passaram de **horas** para **minutos**, para permitir avisos
curtos (ex.: "10 minutos antes"). Mudanças sobre a implementação inicial (mesma branch, ainda
não mergeada):

- **Contrato:** `lembretesHorasAntes` → **`lembretesMinutosAntes`**: `z.array(int.min(10).max(43200))`,
  teto 3, sem duplicata, default `[1440]` (24 h). `10..43200` = de 10 min a 720 h/30 dias.
- **Schema/migration:** coluna renomeada; migration converte os valores existentes **× 60**
  (horas→minutos); lista vazia continua vazia. Mesmo padrão (backfill + `DROP DEFAULT` + drop antiga).
- **Agendador:** `delayMs = inicioMaisCedo − minutos × 60_000` (antes era `× 3600_000`). Todo o
  resto (slots por índice, remover MAX antes, pular instante passado, idempotência) é idêntico.
- **UI (painel):** cada lembrete é uma linha **valor + unidade (horas/minutos)**; o número é
  literal e a unidade o interpreta (2 + horas = 120 min). Guarda-se minutos; validação cliente
  `10..43200`, sem duplicata (por minutos), máx. 3. Diff mostra "24 h" / "10 min".
- **Invariantes:** inalteradas — a mudança é só de unidade/escala; config segue **privada**,
  teto 3 no `route.parse`, isolamento/entitlement intactos. Não exigiu novo gate.
