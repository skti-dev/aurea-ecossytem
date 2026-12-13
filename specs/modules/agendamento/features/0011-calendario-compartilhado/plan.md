# Plano — [0011] Calendário compartilhado (agendar #1, painel #6 e #10)

## Design técnico

### Decisão de arquitetura (gate)

Construir **um seletor de dia unificado** (`SeletorDia`, faixa Calendly) e aplicá-lo nas
três telas do grupo C, mais uma grade de horários compartilhada (`GradeHorarios`). O que
diverge entre as telas é o **corpo do dia** e a **fonte do marcador da faixa**:

| Uso | Corpo do dia | Marcador da faixa | Fetch |
|-----|--------------|-------------------|-------|
| #1 agendar | `GradeHorarios` (picker) | `disponivel` = há slot no dia | 1 consulta por janela (já é assim) |
| #10 reagendar (painel) | `GradeHorarios` (picker, estados atual/adiantar) | `disponivel` = há slot no dia | **migrar** de dia-a-dia → 1 consulta por janela |
| #6 agenda (painel) | `AgendaCalendario` (timeline atual) | `temAtendimento` = há reserva no dia | **migrar** de 1 dia → janela de `listarReservas` |

Todas as mudanças de painel são **client-side**: as rotas já aceitam janela `de/ate`
(`horariosReagendar`, `apps/painel/src/lib/api/agendamento.ts:147`; `listarReservas`,
`:131`) e o motor já impõe teto anti-abuso (`JANELA_MAX_DIAS = 62`,
`CalcularSlotsService.ts:28`). Nada de contrato/api.

### Componentes em `@aurea/ui` (presentacionais, sem contracts/date-lib)

```ts
// packages/ui/src/seletor-dia.tsx
export interface DiaSelecionavel {
  chave: string;        // id estável do dia (ex.: "2026-08-20"); key/seleção
  diaSemana: string;    // rótulo curto, ex.: "qua"
  diaMes: string;       // ex.: "20"
  mes?: string;         // ex.: "ago" (mostrado quando muda o mês na faixa)
  selecionavel?: boolean; // default true; false => esmaecido e não clicável
  marcado?: boolean;    // ponto/realce (ex.: "tem atendimento" no #6, "tem horário" no #1)
}
export function SeletorDia(props: {
  dias: DiaSelecionavel[];
  selecionado: string | null;
  onSelecionar: (chave: string) => void;
  className?: string;
}): JSX.Element;

// packages/ui/src/grade-horarios.tsx
export interface HorarioSelecionavel {
  chave: string;         // id estável (ex.: o ISO `inicio`)
  rotulo: string;        // ex.: "09:00"
  desabilitado?: boolean;
  titulo?: string;       // tooltip (ex.: "Adiantar para este horário")
  destacado?: boolean;   // acento primária (ex.: horário anterior no reagendar)
}
export function GradeHorarios(props: {
  horarios: HorarioSelecionavel[];
  selecionado?: string | null;
  onEscolher: (chave: string) => void;
  colunas?: 3 | 4;                     // 3 (agendar) / 4 (reagendar)
  className?: string;
}): JSX.Element;

// packages/ui/src/seletor-horario.tsx  (composição controlada — caso picker: #1 e #10)
export function SeletorHorario(props: {
  dias: DiaSelecionavel[];
  diaSelecionado: string | null;
  onSelecionarDia: (chave: string) => void;
  horarios: HorarioSelecionavel[];     // horários do dia selecionado
  onEscolherHorario: (chave: string) => void;
  estado?: "ok" | "carregando" | "erro" | "vazio";
  slotVazio?: React.ReactNode;         // conteúdo p/ carregando/erro/vazio (texto no app)
  colunas?: 3 | 4;
}): JSX.Element;
```

Notas:
- **Controlado**: o pai é dono de `diaSelecionado` e dos `horarios` do dia. Cobre #1
  (todos os dias numa resposta, filtra no cliente) e #10 (mesma resposta por janela).
- `SeletorDia` é reusado **solto** pelo #6 (corpo = `AgendaCalendario`, não é picker).
- **Presentacionais**: sem fetch, sem `tenantId`, sem import de `@aurea/contracts`. Cor do
  tenant só com classes `primaria-*` **literais estáticas** (Tailwind só emite tokens
  completos achados no source — padrão do `Button`, `packages/ui/src/button.tsx:16-18`).
  Datas/horas chegam **formatadas** por props (o app usa `diaLongo`/`horaLocalISO`/
  `horaDoISO`), mantendo o DS livre de locale/fuso.

### Regra de fuso (as três telas)

As **chaves de dia** (`DiaSelecionavel.chave` e as chaves de agrupamento) SÓ podem vir do
**relógio de parede** — `d.dia` do servidor ou `inicio.slice(0,10)` — **nunca** de
`new Date()`/`janela()` UTC. Fonte-de-verdade dos dias com conteúdo é a resposta do
servidor (fuso do tenant, `gerarSlots.ts:68`). Isso evita o dia virado na meia-noite.

### Integração — #1 `agendar`

- Manter `useSlots` (o motor omite dias vazios, `gerarSlots.ts:95`, e recorta ao horizonte
  `antecedenciaMaxDias`, `CalcularSlotsService.ts:101`).
- Nova função pura `apps/agendar/src/lib/slotsParaCalendario.ts`: `ConsultarSlotsResponse`
  → `DiaSelecionavel[]` (do 1º ao último dia retornado; buracos internos `selecionavel:false`;
  `marcado` nos dias com slot) + mapa dia→`HorarioSelecionavel[]` (`chave=inicio`,
  `rotulo=horaLocalISO(inicio)`). Chaves de `d.dia`/`inicio.slice(0,10)`.
- No passo "horario": trocar o **loop** `AgendarPage.tsx:271-290` por `<SeletorHorario/>`;
  manter `Secao`+`Carregando`/`ErroBusca`/`Vazio` (`:257-270`) via `slotVazio`; novo estado
  `diaSelecionado` (default = 1º dia com slot); `onEscolherHorario` → `adicionarItem(inicio)`.

### Integração — #10 reagendar (painel)

- `ReagendarPicker` (`ReservaDetalheSheet.tsx:132`): substituir o estado `dia` + setas por
  uma **consulta por janela** (`horariosReagendar(reserva.id, item.id, de, ate)` com
  `de = hoje`/`ate = hoje+N`, N ≤ 62) e `SeletorHorario`.
- Reaproveitar a mesma normalização (extrair para um util compartilhável do painel, ou
  espelhar a do agendar) → `DiaSelecionavel[]` + `HorarioSelecionavel[]`, marcando o
  horário **atual** como `desabilitado` e os **anteriores** ("adiantar") como `destacado`
  + `titulo` (hoje em `ReservaDetalheSheet.tsx:229-251`).
- Preservar o `useConfirm` de resumo "de → para" (0010) e `reagendar.mutateAsync`
  inalterados.

### Integração — #6 agenda (painel)

- `AgendaPage` (`apps/painel/src/pages/agendamento/AgendaPage.tsx`): trocar o bloco de
  setas + "Hoje" (`:124-152`) por `<SeletorDia/>`.
- Ampliar a consulta de reservas para uma **janela** (ex.: a semana/mês visível) via
  `useReservas({ de, ate, profissionalId })` — já aceita janela (`:54-58`) — e derivar
  `DiaSelecionavel[]` marcando `marcado` nos dias que têm atendimento do profissional.
- `dia` selecionado continua filtrando os `atendimentos` do dia para a `AgendaCalendario`
  (lógica `:74-92` intacta). "Hoje" = selecionar a chave de hoje na faixa.

## Mudanças no contrato (@aurea/contracts)

**Nenhuma.** Reusa `ConsultarSlotsResponse`/`Slot` e `ReservaPainel`. O DS não importa
contracts; recebe tipos próprios (`DiaSelecionavel`/`HorarioSelecionavel`).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência |
|-----------|------------------|-----------|
| Isolamento por tenant — agendar | Tenant pelo slug; sem query nova; DS sem `tenantId`. | `apps/agendar/src/lib/api.ts:14`; `useSlots` inalterado. |
| Isolamento por tenant — painel | Janela maior reusa rotas privadas que resolvem tenant do usuário (`withTenant`); item por `{id,reservaId,tenantId}`; reservas por `tenantId`. | `HorariosReagendamentoService.ts:31`; `ListarReservasPainelService`; rotas em `apps/api/src/modules/agendamento/routes.ts`. |
| Entitlement | Nenhuma rota nova; slots (pública), horários-reagendar e reservas (privadas) já passam por `ensureEntitlement("agendamento")`. | `routes.ts` (ordem de middlewares); `guard.spec.ts`. |
| Superfície pública endurecida | agendar não expõe dado novo; seleção de dia é estado de cliente. Janela do painel continua sob o teto anti-abuso já existente. | `JANELA_MAX_DIAS=62` (`CalcularSlotsService.ts:28,115`); `mensagemDeErro`/`ErroBusca` reusados. |

## Verificação de premissas

| Premissa | Estado | Evidência |
|----------|--------|-----------|
| agendar já recebe os horários (troca de UI) | ✅ | `useSlots` → `ConsultarSlotsResponse` (`hooks/useAgendamento.ts:41`); render atual `AgendarPage.tsx:271-290`. |
| Motor omite dias vazios → derivar faixa no cliente é necessário | ✅ | `gerarSlots.ts:95` (`if slots.length>0 push`); testes `slots.spec.ts:86,203`. |
| Rota de reagendar já aceita janela `de/ate` e devolve `ConsultarSlotsResponse` | ✅ | `apps/painel/src/lib/api/agendamento.ts:147-158`; serviço reusa o motor (`HorariosReagendamentoService.ts:39`). |
| Janela maior cabe no teto anti-abuso | ✅ | `JANELA_MAX_DIAS=62` (`CalcularSlotsService.ts:28`); usar N ≤ ~30. |
| `listarReservas` já aceita janela (para o marcador do #6) | ✅ | `ListarReservasParams { de, ate, ... }` (`apps/painel/src/lib/api/agendamento.ts:123-132`); `AgendaPage` já monta `janela` (`:49-52`). |
| `GradeHorarios` cobre os estados do #10 | ✅ | atual→`desabilitado`, anterior→`destacado`+`titulo`, `colunas:4` (mapeia `ReservaDetalheSheet.tsx:229-251`). |
| `primaria-*` sai no CSS de agendar e painel (classes estáticas) | ✅ | preset `packages/config/tailwind/preset.js:23-29`; tailwinds escaneiam `packages/ui/src/**`; exemplar `Button` (`button.tsx:16-18`). |
| Chaves de dia no fuso do tenant (join correto) | ⚠️→✅ mitigado | risco `new Date()` UTC (`useAgendamento.ts:11-14`) vs `d.dia` no fuso (`gerarSlots.ts:68`); mitigação: chaves de `d.dia`/`inicio.slice(0,10)`. |

## Arquivos por app (criar/alterar)

### api / contracts
- (nenhum)

### ui (@aurea/ui)
- **criar** `packages/ui/src/seletor-dia.tsx` (`SeletorDia` + `DiaSelecionavel`).
- **criar** `packages/ui/src/grade-horarios.tsx` (`GradeHorarios` + `HorarioSelecionavel`).
- **criar** `packages/ui/src/seletor-horario.tsx` (`SeletorHorario`).
- **alterar** `packages/ui/src/index.ts` (exports + tipos).

### agendar
- **criar** `apps/agendar/src/lib/slotsParaCalendario.ts` (normalização pura).
- **alterar** `apps/agendar/src/pages/AgendarPage.tsx` (passo "horario").

### painel
- **alterar** `apps/painel/src/components/ReservaDetalheSheet.tsx` (#10: `ReagendarPicker`
  → faixa + janela + `GradeHorarios`).
- **alterar** `apps/painel/src/pages/agendamento/AgendaPage.tsx` (#6: navegação de dia →
  `SeletorDia` sobre janela de reservas).
- **criar (se útil)** um util de normalização do painel (ou compartilhar a lógica de
  chaves de dia), evitando duplicar a regra de fuso.

## Ordem de execução

ui (componentes + export + build) → agendar (#1) → painel (#10 e #6) → typecheck/lint +
`@aurea/api test` + fluxo manual nas três telas.

## Riscos / rollback

- **Fuso na borda do dia:** chaves só do relógio de parede; teste unitário com slot ~23h
  em tenant `-03`. Vale para agendar e #10.
- **Volume de dados no painel:** janela sensata (~21–30 dias ≤ 62) + cache por janela no
  TanStack Query.
- **Semântica atual/indisponível no #10:** um só `desabilitado`; validar no fluxo manual.
- **Escopo cross-app maior:** três telas numa spec. Rollback é modular — cada integração é
  isolada (passo "horario" no agendar; `ReagendarPicker` no #10; bloco de dia no #6);
  reverter uma não derruba as outras. `@aurea/ui` é puramente aditivo.
- **`@aurea/ui` precisa buildar antes dos apps consumirem tipos** — rodar `pnpm build`/
  `--filter @aurea/ui build` na ordem (regra do monorepo).
