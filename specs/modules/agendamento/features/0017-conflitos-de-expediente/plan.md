# Plano — [0017] Conflitos ao mudar o expediente

## Design técnico

### A ideia em uma frase

O guard continua sendo a **única** autoridade sobre "pode gravar?"; o que muda é que agora dá para
**perguntar a ele antes**, e o painel usa essa resposta para conduzir o lojista.

### 1. `listar()` no guard (api)

`VerificarAgendamentosAfetadosService` hoje lança no **primeiro** conflito
(`:90`, `:103`). Vira:

```ts
async listar(ctx: ContextoExpediente): Promise<ItemAfetadoRef[]>   // { reservaId, itemId }
async execute(ctx: ContextoExpediente): Promise<void>               // listar() + throw se houver
```

- A lógica de cobertura (projeção no fuso + `intervalosSobrepoem`) **não muda uma linha** — só sai
  de dentro do `throw` e vira acumulação num array.
- `execute()` mantém **exatamente** o contrato de hoje (`409 AGENDAMENTO_AFETADO`), então
  `DefinirDisponibilidadeService`, `DefinirExpedienteGeralService` e `AlternarModoExpedienteService`
  **não são tocados**. Custo: onde antes parava no 1º conflito, agora varre todos os itens futuros
  do escopo — conjunto já pequeno e já carregado em memória (o `findMany` é o mesmo).
- O `select` do `findMany` passa a incluir `id` e `reservaId` (hoje só `inicio`/`fim`) — mesma
  query, mesmo `where` **com `tenantId`**.

### 2. `POST /modules/agendamento/expediente/impacto` (api)

Rota **privada**, dentro do router que já aplica `ensureAuthenticated → withTenant →
ensureEntitlement("agendamento")` (`routes.ts:79-84`). Somente-leitura.

`ListarImpactoExpedienteService`:
1. Se `profissionalId != null` → confere `findFirst({ id, tenantId })` (404 se não for do tenant).
2. `guard.listar({ tenantId, mudanca: { tipo: "faixas", profissionalId, faixas } })`.
3. Carrega as reservas dos ids devolvidos — `findMany({ where: { id: { in }, tenantId }, include:
   { itens: true } })` — e monta cada uma com `montarReservaPainel(prisma, tenantId, tz, r)`.
4. Devolve `{ afetados: [{ reserva, itemId }] }`, ordenado pelo `inicio` do item (o lojista resolve
   na ordem cronológica).

Por que devolver a `ReservaPainel` inteira e não um DTO magro: o painel precisa de serviço,
profissional, duração e cliente para o passo de reagendar — e é **exatamente** o que
`ReagendarPicker` já consome hoje. Zero contrato novo de leitura, zero montador novo.

### 3. Fluxo no painel

Estado do editor (`EditorFaixas`) ganha uma máquina simples:

```
editando ──salvar──> confirmando (diff, como hoje)
                        └─ PUT ─┬─ ok  ──> salvo
                                └─ 409 AGENDAMENTO_AFETADO ──> conflitos
conflitos ──lista zerou──> confirmarFinal ──> PUT ─┬─ ok  ──> salvo
                                                   └─ 409 ──> conflitos (lista nova)
```

- **A chamada de impacto acontece só no 409.** Salvar sem conflito continua sendo um `PUT` —
  critério 1, e nenhum custo novo no caminho feliz.
- `ConflitosExpedienteSheet` (`BottomSheet`, padrão do painel — mobile-first, igual
  `ReservaDetalheSheet`): topo com o aviso de irreversibilidade + notificação (critério 3), lista de
  afetados em acordeão (um expandido por vez), rodapé com "Salvar expediente" **desabilitado
  enquanto houver pendência**.
- Cada linha: `qui, 10 jul · 09:00–10:00 · Corte · João · Maria Silva` + ações **Reagendar** /
  **Cancelar**. Item em `hold` (`reserva.consumidor == null` ou `status === "hold"`): só Cancelar,
  com a explicação (critério 9).
- **Cancelar é por reserva, não por item** (não existe rota de cancelar item — `routes.ts:292-298`).
  Com `reserva.itens.length > 1`, o rótulo vira `Cancelar reserva inteira (N atendimentos)` e a
  confirmação lista os outros atendimentos que caem junto (critério 9b). E como a mesma reserva pode
  ter **dois** itens afetados, a lista **nunca** é editada localmente: cada resolução re-consulta o
  impacto (achado F3).
- Resolveu um → **re-consulta o impacto** (fonte de verdade, critério 4/8), a lista encolhe. Zerou →
  o rodapé habilita e o clique dispara o `PUT` pendente (critério 7).
- Fechar o sheet a qualquer momento **não** descarta o rascunho (critério 7/11).

### 4. Interseção de horários no reagendamento

`ReagendarPicker` sai de dentro de `ReservaDetalheSheet.tsx` para `components/ReagendarPicker.tsx`
**sem mudança de comportamento**, ganhando uma prop opcional:

```ts
faixasPropostas?: FaixaDisponibilidadeInput[]   // ausente = comportamento de hoje
```

Quando presente, os slots devolvidos por `GET /reservas/:id/itens/:itemId/horarios` (que já são
"livre no expediente **atual**") são filtrados no cliente por
`faixasCobrem(faixasPropostas, slot.inicio, item.servico.duracaoMin)` → sobra a **interseção**
(critério 5). Filtro **client-side de propósito**: é conveniência de UX; a autoridade continua
sendo o `ReagendarItemService` (revalida contra o expediente gravado) e o guard (revalida no `PUT`).
Um bug no filtro **não** pode gerar estado inválido — no pior caso o servidor recusa.

Dia sem nenhum slot na interseção some do seletor; nenhum dia com slot → o item mostra a mensagem
do critério 6 e só Cancelar.

### 5. `faixasCobrem` mora em `@aurea/contracts`

Função **pura**, sem I/O, sobre a hora local já embutida no ISO do tenant
(`"2026-07-10T09:00:00-03:00"` → dia civil `2026-07-10`, minutos `540`). Vai para
`packages/contracts/src/modules/agendamento/index.ts` (mesmo lugar dos helpers de concordância, que
já têm `concordancia.spec.ts` ao lado) porque:
- `apps/painel` **não tem runner de teste** (ver premissas) e `@aurea/contracts` tem `vitest`;
- é regra de contrato ("esta faixa cobre este atendimento?"), o mesmo predicado que o guard aplica
  no servidor — ter um lugar só evita as duas versões divergirem.
Regras: dia da semana derivado do dia civil com âncora `T12:00:00Z` (determinístico, imune a DST);
atendimento que cruzaria a meia-noite → `false` (faixa nunca cruza: `horaFim > horaInicio`).

### 6. Rascunho que não se perde (item B)

Três correções em `DisponibilidadePage.tsx`:

1. **Dependência por valor, não por referência.** O efeito de ressincronização passa a depender de
   `JSON.stringify(faixasServidor)`, não do array. Mata a causa raiz: re-render do pai
   (`isPending` mudando) deixa de disparar reset. (critérios 11 e 12)
2. **Nunca pisar em rascunho.** Dentro do efeito, `baseline` é **sempre** atualizado (o servidor é a
   verdade do "de"), mas `porDia` só é sobrescrito se o editor **não** estiver sujo — comparação
   contra o baseline anterior via `ref`. (critérios 12 e 15)
3. **Rascunho por escopo.** `DisponibilidadePage` guarda `rascunhos: Record<string, PorDia>`
   (chave `"geral"` ou `profissionalId`) e passa `rascunho`/`onMudarRascunho` ao `EditorFaixas`.
   Trocar de escopo e voltar reencontra o rascunho enquanto a página estiver montada. (critério 13)

Mais o botão **"Descartar alterações"**, visível só quando sujo, ao lado do badge (critério 14).

### 7. "Voltar a seguir o geral"

`EditorProfissional.voltarAoGeral` chama a mesma rota de impacto com
`{ profissionalId, faixas: <expediente geral> }` — que é **literalmente** o que
`AlternarModoExpedienteService.ts:48-59` passa ao guard. Reusa o mesmo sheet; ao zerar a lista,
executa o `PUT /expediente-modo` pendente. (critério 10)

## Mudanças no contrato (@aurea/contracts)

```ts
/** Expediente PROPOSTO cujo impacto se quer conhecer. `profissionalId: null` = expediente geral. */
export const ImpactoExpedienteInput = z.object({
  profissionalId: z.string().uuid().nullable(),
  faixas: z.array(FaixaDisponibilidadeInput).max(MAX_FAIXAS_EXPEDIENTE)   // = 70 (7 dias × 10 turnos)
});

/** Um atendimento que o expediente proposto invalidaria. A reserva vem inteira (visão do painel). */
export const AgendamentoAfetado = z.object({
  reserva: ReservaPainel,
  itemId: z.string().uuid()
});

export const ImpactoExpedienteResponse = z.object({
  afetados: z.array(AgendamentoAfetado)
});

/** Puro: as faixas propostas cobrem inteiramente o atendimento que começa em `inicioISO`? */
export function faixasCobrem(
  faixas: { diaSemana: DiaSemana; horaInicio: string; horaFim: string }[],
  inicioISO: string,
  duracaoMin: number
): boolean;
```

Mais o mesmo teto na **gravação** (achado F2 da crítica — endurecer só a leitura seria decorativo):

```ts
export const DefinirDisponibilidadeInput = z.object({
  faixas: z.array(FaixaDisponibilidadeInput).max(MAX_FAIXAS_EXPEDIENTE)   // era sem teto
});
```

Nenhum schema muda de **forma**. `ReservaPainel`, `ItemReservaPainel`, `FaixaDisponibilidadeInput` e
`ReagendarItemInput` seguem idênticos.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | A rota nova entra **sob** o `use()` do router de agendamento, então `tenantId` vem de `req.tenant!.id` (do usuário autenticado) e o handler **nunca** lê tenant do body. `profissionalId` do corpo é validado como **pertencente ao tenant** antes de qualquer leitura. As duas consultas do guard já filtram por `tenantId`; a busca das reservas usa `{ id: { in: ids }, tenantId }` (o `in` **sozinho** seria a falha clássica — nunca sem `tenantId`); a montagem reusa `montarReservaPainel`, que consulta serviço/profissional com `tenantId` e **não** devolve `tenantId`. | `routes.ts:79-84`; `VerificarAgendamentosAfetadosService.ts:66-78,113-117`; padrão de posse em `DefinirDisponibilidadeService.ts:33-42`; `montarReservaPainel.ts:31-41,63-70` |
| Entitlement | Nenhum recurso novo: a rota nasce dentro do router que aplica `ensureEntitlement("agendamento")` **depois** de `withTenant`. As ações do fluxo (cancelar/reagendar/gravar) são as rotas existentes, já gateadas. Assinatura suspensa no meio do loop → 402 na ação seguinte, rascunho preservado. | `routes.ts:79-84`; `apps/api/src/core/subscriptions/services/EntitlementsService.ts` |
| Superfície pública endurecida | **Nada** é adicionado ao `agendar`; nenhuma rota `public/*` é tocada. Na superfície privada: zod estrito reusando `FaixaDisponibilidadeInput` + teto `MAX_FAIXAS_EXPEDIENTE` (impede corpo absurdo virar varredura cara), leitura limitada a itens **futuros** do **próprio** tenant, e **zero campo novo exposto** (mesmo montador de `GET /reservas`). Rota não grava nada. | `contracts/.../index.ts:107-117`; `VerificarAgendamentosAfetadosService.ts:70` (`inicio: { gte: agora }`); `montarReservaPainel.ts` |

## Verificação de premissas

| # | Premissa | Prova | Veredito |
|---|---|---|---|
| 1 | Existe rota privada para **cancelar** reserva pelo painel | `routes.ts:292-298` → `CancelarReservaPainelService`; idempotente e já usada por `ReservaDetalheSheet` | ✅ |
| 2 | Existe rota privada para **reagendar item** | `routes.ts:300-311` → `ReagendarItemService` | ✅ |
| 3 | Existe rota de **horários livres para reagendar** um item, por janela | `routes.ts:314-329` → `HorariosReagendamentoService` (exclui o próprio item da ocupação) | ✅ |
| 4 | Reagendar só funciona em reserva **confirmada** | `ReagendarItemService.ts:56-62` lança 409 `RESERVA_NAO_EDITAVEL` | ✅ (→ critério 9: `hold` só cancela) |
| 5 | O guard já enumera **itens** (0009), não reservas, e já resolve seguidores do geral | `VerificarAgendamentosAfetadosService.ts:66-78,108-118` | ✅ |
| 6 | `montarReservaPainel` é reusável fora do fluxo de reservas | função livre, recebe `(prisma, tenantId, tz, reserva)`; já usada por 3 serviços | ✅ |
| 7 | O ISO devolvido pela API carrega o **offset do tenant**, então dia/hora locais saem por `slice` | `montarReservaPainel.ts:47-48` usa `instanteISO(ms, tz)`; `lib/horario.ts:8-17` já depende disso | ✅ |
| 8 | `apps/painel` tem runner de teste | `apps/painel/package.json` — **sem** `vitest`, **sem** script `test` | ❌ → o helper puro vai para `@aurea/contracts` (tem `vitest`, precedente em `concordancia.spec.ts`); a UI é validada em teste funcional pelo Augusto |
| 9 | `@aurea/ui` tem `BottomSheet`, `SeletorHorario` e `useConfirm` exportados | `packages/ui/src/{bottom-sheet,seletor-horario,confirm}.tsx`, usados em `ReservaDetalheSheet.tsx:3` | ✅ |
| 10 | A mensagem do 409 é distinguível de outros erros no painel | `AppError` serializa `code` (`errorHandler.ts:9-13`); painel hoje só lê `message` (`lib/erros.ts`) → **precisa de um `codigoErro()`** novo ao lado de `mensagemErro()` | ⚠️ vira tarefa (P1) |
| 11 | O `PUT` de expediente é a **única** porta de gravação afetada | `routes.ts:168-175,184-190,152-159` (disponibilidade, geral, modo) — todos passam pelo guard | ✅ |
| 12 | Cancelar/reagendar **notificam** o consumidor | `CancelarReservaPainelService.ts:49-56`; `ReagendarItemService` injeta `AgendarNotificacaoService` | ✅ (→ critério 3) |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — **alterar**: `MAX_FAIXAS_EXPEDIENTE`,
  `ImpactoExpedienteInput`, `AgendamentoAfetado`, `ImpactoExpedienteResponse`, `faixasCobrem`.
- `packages/contracts/src/modules/agendamento/expediente.spec.ts` — **criar**: testes de
  `faixasCobrem` (dentro, borda exata, fora, dia errado, cruzando meia-noite, faixa vazia).

### api
- `services/guard/VerificarAgendamentosAfetadosService.ts` — **alterar**: `listar()` + `execute()`
  sobre ele; `select` passa a trazer `id`/`reservaId`.
- `services/disponibilidade/ListarImpactoExpedienteService.ts` — **criar**.
- `routes.ts` — **alterar**: `POST /expediente/impacto`.
- `guard.spec.ts` — **alterar**: `listar()` devolve **todos** (não para no 1º); `execute()` segue
  lançando; leitura sempre com `tenantId`.
- `impacto.http.spec.ts` — **criar**: teste HTTP da rota (401 sem auth, 402 sem entitlement,
  `profissionalId` de outro tenant → 404, corpo inválido → 400, teto de faixas → 400).

### painel
- `src/lib/api/agendamento.ts` — **alterar**: `impactoExpediente(input)`.
- `src/hooks/useDisponibilidade.ts` — **alterar**: `useImpactoExpediente()` (mutation).
- `src/lib/erros.ts` — **alterar**: `codigoErro(e)`.
- `src/components/ReagendarPicker.tsx` — **criar** (extraído de `ReservaDetalheSheet.tsx:161-273`),
  prop opcional `faixasPropostas`.
- `src/components/ReservaDetalheSheet.tsx` — **alterar**: passa a importar o picker extraído.
- `src/components/ConflitosExpedienteSheet.tsx` — **criar**: lista + acordeão + rodapé.
- `src/pages/agendamento/DisponibilidadePage.tsx` — **alterar**: efeito por valor, rascunho por
  escopo, descartar, e o 409 abrindo o sheet (no editor **e** no "voltar a seguir o geral").

### agendar
- Nenhum.

## Ordem de execução

`contracts` (schemas + `faixasCobrem` + spec) → `api` (guard `listar()` → serviço → rota → testes)
→ `painel` (erros/api/hook → `ReagendarPicker` extraído → `ConflitosExpedienteSheet` →
`DisponibilidadePage`, com o item **B** podendo ser feito e validado **primeiro**, já que independe
de todo o resto).

## Riscos / rollback

- **Rollback trivial e por partes.** A rota nova é aditiva (ninguém depende dela no servidor); o
  `execute()` do guard preserva o comportamento; o item **B** é isolado no `DisponibilidadePage`.
  Reverter o commit do painel devolve exatamente o comportamento de hoje.
- **Sem migration, sem mudança de schema Prisma.** Nada a desfazer no banco.
- **A extração do `ReagendarPicker`** é o único ponto que toca uma tela em produção. Mitigação:
  extrair **sem** alterar nada (commit próprio), só depois adicionar a prop opcional.
- **Risco 2 da spec (não-atomicidade) permanece aberto por decisão** — está declarado na UI, não
  escondido no código.
