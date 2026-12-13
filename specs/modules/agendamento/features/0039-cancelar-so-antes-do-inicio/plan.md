# Plano — [0039] Cancelar só antes do início: reserva que já começou não pode ser cancelada

## Design técnico

### Helper — `apps/api/src/modules/agendamento/services/reservas/inicioDaReserva.ts` (novo)

```ts
/** Menor `inicio` dos itens; `null` sem itens. */
export function primeiroInicio(itens: Array<{ inicio: Date }>): Date | null;

/** "Começou" (agendamento/0039, a mesma definição da 0038): `agora >= primeiroInicio`. Sem itens ⇒ false. */
export function reservaJaComecou(itens: Array<{ inicio: Date }>, agora: Date): boolean;

/** A recusa única dos dois caminhos de cancelar. */
export function erroReservaJaComecou(): AppError; // 409 RESERVA_JA_COMECOU
```

O `descarteNoEnvio.ts:45` (0038) tem a mesma conta inline sobre a `SituacaoReserva` já calculada pelo
`RenderizarNotificacaoService.ts:38-42`; não é tocado (escopo), mas o docblock do helper aponta para ele.

### Recusa nos serviços

- **`CancelarReservaPainelService.execute`** (`:69-110`): logo depois do `findFirst` (que já traz `itens`), dentro do
  `if (reserva.status !== "cancelada")` (`:77`) e **antes** do `pagamentoReserva.findFirst`:
  `if (reservaJaComecou(reserva.itens, this.relogio.agora())) throw erroReservaJaComecou();`. O `Relogio` já é
  injetado (`:65`). No retorno (`:109`), `montarReservaPainel(…, agora)`.
- **`CancelarReservaPorTokenService.execute`** (`:54-101`): `agora` já é lido em `:62`; a mesma linha logo depois, dentro
  do `if (reserva.status !== "cancelada")` (`:65`), antes de `situacaoDoPagamento`. Nada novo é importado além do
  helper (o helper só importa `AppError`) — o grafo de imports da rota da carve-out não alcança o Stripe
  (`cobranca.gate.spec.ts` segue verde).

### Montadores e contrato

- **contracts** (`packages/contracts/src/modules/agendamento/index.ts`): `jaComecou: z.boolean()` em `ReservaPainel`
  (`:922-940`) e `ReservaPublica` (`:639-663`), com docblock ("calculado pelo relógio do servidor; a tela esconde o
  cancelar — agendamento/0039").
- **`montarReservaPainel(prisma, tenantId, tz, r, agora = new Date())`**: `jaComecou: reservaJaComecou(r.itens, agora)`.
  Quem tem `Relogio` passa `this.relogio.agora()`: `CancelarReservaPainelService` e `ReagendarItemService` (`:100`).
  `ListarReservasPainelService` (`:57`) e `ListarImpactoExpedienteService` (`:66`) **não** injetam `Relogio` hoje e
  ficam com o padrão `new Date()` — o `RelogioSistema` de produção é o mesmo `new Date()`; injetar só para teste não
  compensa (guard S3/G2).
- **`montarReservaPublica(…, opcoes: { pagamento; agora? })`**: `jaComecou: reservaJaComecou(r.itens, opcoes.agora ??
  new Date())`. O token já passa `agora` (`:100`).

### Painel

- `ReservaDetalheSheet.tsx`: `const cancelavel = editavel && !reserva.jaComecou;` controla só o botão do rodapé
  (`:103-117`); o "Reagendar" por item (`:190`) segue no `editavel` (fora do escopo). O `catch` (`:91`) já mostra
  `mensagemErro(e)`; no `409 RESERVA_JA_COMECOU` invalida a query das reservas (a tela relê e o botão some).
- `ConflitosExpedienteSheet.tsx`: o botão "Cancelar reserva (inteira)" (`:180-195`) só com `!afetado.reserva.jaComecou`;
  sem ele, a linha "Já começou — reagende este atendimento ou fale com o cliente." (o item afetado é futuro, mas outro
  item da mesma reserva pode ter começado), e o texto `vazio` (`:208-211`, "cancelar agora") também muda nesse caso
  (R-6). A lista vem do estado da mutação de impacto (`useConflitosExpediente.ts:20-29`): no `409`, chamar
  `onResolvido()` para refazer o impacto — invalidar a query de reservas não basta (critique CR2).
- Fixtures de teste do painel que montam `ReservaPainel` ganham `jaComecou: false`.

### Agendar

- `lib/pagamento.ts`: `clientePodeCancelar(status, pagamento, cancelamento, jaComecou)` — `jaComecou` ⇒ `false` logo
  depois de `cancelada`. `MENSAGEM_RESERVA_JA_COMECOU = "Esta reserva já começou. Para qualquer ajuste, fale com o
  estabelecimento."`.
- `ReservaTokenPage.tsx:108`: `clientePodeCancelar(r.status, pagamento, r.cancelamento ?? null, r.jaComecou)`; o bloco
  `:197-201` mostra `MENSAGEM_RESERVA_JA_COMECOU` quando `r.jaComecou`, senão a mensagem de pago de hoje.
- `lib/format.ts:90-110`: `RESERVA_JA_COMECOU` → a mesma mensagem. No `409`, a página relê a reserva: a releitura em
  erro mora no hook `useCancelarReserva` (`hooks/useAgendamento.ts:98-104`) — estender lá (critique CR2).
- `pagamento.gate.spec.ts:81`: o regex passa a prender a chamada com o 4º argumento `r.jaComecou` (mudança deliberada,
  à vista).

O helper importa **só** `AppError` — é o que mantém a rota da carve-out fora do grafo do Stripe (guard G1).

### Testes

- **api, unidade** (`inicioDaReserva.spec.ts`): sem itens ⇒ false; `agora` 1 ms antes ⇒ false; `agora === inicio` ⇒
  true; carrinho — conta o menor `inicio`, não o primeiro do array.
- **api, serviço/HTTP**: nos specs existentes do painel (`reservasPainel.http.spec.ts`, `pagamentoPainel.http.spec.ts`)
  e do token (`superficie.http.spec.ts` ou o spec do cancelamento por token): confirmada começada ⇒ 409 e nenhum
  `updateMany`/`escritor`/`aoCancelar`/Stripe; paga começada ⇒ 409 sem reembolso; cancelada começada ⇒ 200; 1 min antes
  ⇒ cancela. Os specs HTTP de cancelamento usam o `RelogioSistema` real (`container.ts:27`; só o
  `superficie.http.spec:43` fixa um relógio): os itens dos casos novos são relativos a `Date.now()` (critique CR3).
  Mais (guard G3): token desconhecido ou de outro tenant e id de outro tenant no painel ⇒ `404`, não `409`; no `409`,
  nenhuma leitura de `pagamentoReserva`/`sessaoPagamento`; `prazoHoras = 0` com `agora === inicio` ⇒ `409`.
- **api, montadores**: `jaComecou` true/false nas duas formas.
- **agendar**: `pagamento.spec.ts` (`clientePodeCancelar` com `jaComecou`), gate atualizado.
- **painel**: teste de lib, se a regra do botão for extraída para `lib/` (ex.: `podeCancelarNoPainel(reserva)`), no
  padrão dos `lib/*.spec.ts`.

## Mudanças no contrato (@aurea/contracts)

`jaComecou: boolean` em `ReservaPainel` e `ReservaPublica`. Consumidores: api (montadores), painel (sheets, fixtures),
agendar (página do token, `clientePodeCancelar`). Rebuild do contracts antes dos apps.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | A recusa usa a reserva já lida com `tenantId`; nenhuma consulta nova. | `CancelarReservaPainelService.ts:70-73` (`{ id, tenantId }`); `CancelarReservaPorTokenService.ts:55-58` (`{ tenantId, token }`) |
| Entitlement | Portão do painel intocado; a rota do token segue na carve-out sem alcançar o Stripe (helper só importa `AppError`). | `routes.ts:98-102`; `cobranca.gate.spec.ts` |
| Superfície pública endurecida | Só uma resposta `409` nova na rota do token, sem dado além do que a página já mostra; limitadores e zod intocados. | `publicRoutes.ts:265-280` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Os dois serviços leem a reserva **com itens** antes de decidir | ✅ | `CancelarReservaPainelService.ts:70-73`, `CancelarReservaPorTokenService.ts:55-58` (`include: { itens: true }`) |
| Os dois têm o `Relogio` injetado | ✅ | `CancelarReservaPainelService.ts:63`, `CancelarReservaPorTokenService.ts:51,62` |
| "Começou" já tem definição no módulo | ✅ | `descarteNoEnvio.ts:45` (0038) |
| As telas recebem as reservas pelos montadores (onde o campo nasce) | ✅ | callers listados: `ListarReservasPainelService:57`, `ListarImpactoExpedienteService:66`, `ReagendarItemService:100`, `ConsultarReservaPorTokenService:36`, `confirmarReservaDoHold:69`, `PagarNoLocalService:218` |
| Minhas reservas não oferece cancelar (só abre a página do token) | ✅ | leitor do agendar: `MinhasReservasPage` sem cancelar |
| Devolver depois do início continua possível fora do cancelamento | ✅ | cobrança direta na conta do lojista (0029); `charge.refunded` registrado (`EscritorPagamentoReserva.ts`, 0030) |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/index.ts` (dois campos).

### api
- `services/reservas/inicioDaReserva.ts` (+ `.spec.ts`), `montarReservaPainel.ts`, `montarReservaPublica.ts`,
  `CancelarReservaPainelService.ts`, `CancelarReservaPorTokenService.ts`, callers com `Relogio`; specs HTTP/serviço.

### painel
- `src/components/ReservaDetalheSheet.tsx`, `src/components/ConflitosExpedienteSheet.tsx`, fixture
  `src/lib/mensagensWhatsApp.spec.ts:7` (a única que monta `ReservaPainel`).

### agendar
- `src/lib/pagamento.ts` (+ spec), `src/pages/ReservaTokenPage.tsx`, `src/hooks/useAgendamento.ts`, `src/lib/format.ts`,
  `src/pagamento.gate.spec.ts`.

## Ordem de execução

contracts → api (helper, montadores, recusa, testes) → painel → agendar → docs (roadmap: item novo do relato,
✅; `invariantes.md` não muda).

## Riscos / rollback

- Rollback: reverter a branch (sem migration).
- R-1 a R-4: ver a spec.
