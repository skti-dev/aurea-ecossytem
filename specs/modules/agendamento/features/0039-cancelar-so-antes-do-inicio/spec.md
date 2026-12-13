# [0039] Cancelar só antes do início: reserva que já começou não pode ser cancelada

- Status: concluída (mergeada em `staging` em 2026-10-11; testada no browser em 2026-10-10 — aprovada pelo Augusto em 2026-10-10, com o R-6 aceito; critique GO com ajustes, guard GO com ajustes nas três, incorporados)
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui

> Relato do Augusto no teste funcional da `core/0034` (2026-10-10): "Tá deixando cancelar agendamento passado, não
> pode." **Pré-existente** — não nasceu na 0034: nenhum dos dois caminhos de cancelamento confere a hora. Número:
> `specs/modules/agendamento/features` termina na `0038`, e nenhuma branch aberta tem `0039`. Branch
> `fix/0039-cancelar-so-antes-do-inicio`, a partir de `staging`. **Regra do congelamento:** achado de validador abaixo
> de severidade média vai para "Riscos aceitos" — não vira item novo no roadmap.

## Problema / motivação

- **Painel** — `CancelarReservaPainelService.execute` (`:69-110`) só olha se a reserva já está `cancelada` (`:77`). O
  botão "Cancelar reserva" do `ReservaDetalheSheet` (`:55`, `:103-117`) aparece para toda reserva `confirmada`, de
  qualquer data. Uma reserva de ontem pode ser cancelada — e, se foi paga online, o cancelamento pelo lojista
  **reembolsa integralmente** (0029, D6) um atendimento que já aconteceu, e manda e-mail de cancelamento ao cliente.
- **Cliente, pelo link do e-mail** — `CancelarReservaPorTokenService.execute` (`:54-101`) idem. O
  `clientePodeCancelar` do agendar (`lib/pagamento.ts:392-402`) não tem entrada de tempo. O cliente pode "cancelar"
  depois de atendido (ou depois de faltar), mandando ao estabelecimento um aviso de cancelamento sem sentido e
  liberando um horário que já passou. Dinheiro de volta ele não consegue: o prazo de devolução termina no início
  (`previaCancelamento.ts:31`) — critique CR5.
- Nada no sistema sabe hoje que uma reserva "já começou": nem o contrato, nem os montadores
  (`montarReservaPainel.ts`, `montarReservaPublica.ts`).

## Decisões (do Augusto, 2026-10-10)

- **D1 — o corte é o início do primeiro atendimento.** "Começou" = `agora >= primeiroInicio` (menor `inicio` dos
  itens), a mesma definição da `agendamento/0038` (`descarteNoEnvio.ts:45`). A partir daí ninguém cancela.
- **D2 — vale para o painel e para o cliente**, na api (fonte de verdade) e nas telas (o botão some).

## Decisões técnicas

- **D3 — o servidor decide e conta às telas.** Os montadores ganham `jaComecou: boolean` no `ReservaPainel` e no
  `ReservaPublica`, calculado com o relógio do servidor (`Relogio`). As telas escondem o botão por ele — não pelo
  relógio do aparelho (um celular adiantado ou atrasado esconderia ou mostraria o botão errado). A página aberta antes
  do início continua com o botão; o clique recebe a recusa da api (D4) e a tela relê.
- **D4 — a recusa.** Reserva **não cancelada** que já começou ⇒ `409 RESERVA_JA_COMECOU`, "Esta reserva já começou e
  não pode mais ser cancelada.", antes de qualquer leitura de pagamento ou escrita. Reserva já `cancelada` continua
  idempotente (200, como hoje). Vale para todo status não cancelado — inclusive `hold` (D5).
- **D5 — hold que já começou.** Um hold só passa do início quando alguém reserva em cima da hora; ele vence sozinho
  (5 min; com pagamento em andamento, a ocupação é limitada a 75 min — `invariantes.md` §2). O lojista não precisa
  cancelá-lo, e uma exceção para hold seria uma segunda regra a explicar. Fica sob a mesma recusa (R-2).
- **D6 — o dinheiro depois do início.** Reserva paga cujo atendimento começou e não aconteceu (falta, problema): o
  lojista devolve pelo próprio painel do Stripe — a cobrança é direta na conta dele (0029) —, e o webhook
  (`charge.refunded`, 0030) registra a devolução **integral** na reserva (a parcial não aparece — R-7). O cancelamento pelo painel deixa de ser um atalho de
  devolução depois do início. O cliente fala com o estabelecimento (a página diz isso). Uma ação "devolver sem
  cancelar" no painel fica fora (R-4).

## Resultado esperado (critérios de aceite)

1. `POST /modules/agendamento/reservas/:id/cancelar` com a reserva `confirmada` (ou `hold`) cujo primeiro item já
   começou ⇒ `409 RESERVA_JA_COMECOU`; nada é gravado, nenhum reembolso, nenhuma notificação, nenhuma chamada ao
   Stripe. Um minuto antes do início ⇒ cancela como hoje.
2. `POST …/public/:slug/reservas/token/:token/cancelar` idem (paga ou não, com ou sem `reembolsoEsperadoCentavos`).
3. Reserva já `cancelada`: os dois caminhos seguem idempotentes (200), começada ou não.
4. Carrinho com itens em horários diferentes: conta o **primeiro** — começou o primeiro, a reserva inteira não cancela.
5. `ReservaPainel.jaComecou` e `ReservaPublica.jaComecou` vêm do servidor em toda leitura (lista do painel, detalhe,
   impacto de expediente, página do token, respostas de cancelar/reagendar/confirmar).
6. **Painel:** o botão "Cancelar reserva" some no `ReservaDetalheSheet` e no `ConflitosExpedienteSheet` quando
   `jaComecou`; o `409` mostra a mensagem do servidor num toast e a lista é relida.
7. **Agendar:** na página do token, sem botão quando `jaComecou`, com o texto "Esta reserva já começou. Para qualquer
   ajuste, fale com o estabelecimento."; o código `RESERVA_JA_COMECOU` tem mensagem própria em `lib/format.ts`.
8. Testes: unidade do helper (limite exato `agora === primeiroInicio` conta como começou), serviço e HTTP dos dois
   caminhos, `clientePodeCancelar`, e os gates que prendem a chamada (`agendar/src/pagamento.gate.spec.ts:81`)
   atualizados.

## Escopo

- **Dentro:** o helper, a recusa nos dois serviços, o campo nos dois contratos e montadores, as três telas, testes.
- **Fora:** reagendar item que já começou (outra regra — o reagendar já só mexe em `confirmada` e procura horário
  livre no futuro); "falta"/"atendido" como status; mudar o reembolso manual; a divisão "próximas/anteriores" de
  Minhas reservas (por `fim`, 0024).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** inalterado. A recusa usa a reserva já lida por `{ id, tenantId }` (painel) e
  `{ tenantId, token }` (token); o helper só lê os itens dela.
- **Entitlement:** inalterado. O painel segue no portão (`routes.ts:98-102`); a rota do token segue na carve-out e
  continua sem alcançar o Stripe (a recusa é antes de tudo e não importa nada novo — `cobranca.gate.spec.ts`).
- **Superfície:** a rota pública do token ganha uma resposta `409` nova. Ela não revela nada que a página do token já
  não mostre (os horários dos itens). Rate-limit, zod e o resto intocados.

## Impacto por app

- **contracts:** `jaComecou: z.boolean()` em `ReservaPainel` (`modules/agendamento/index.ts:922-940`) e
  `ReservaPublica` (`:639-663`).
- **api:** helper `reservaJaComecou`; `montarReservaPainel`/`montarReservaPublica` com `agora`; recusa nos dois
  serviços; testes.
- **painel:** `ReservaDetalheSheet`, `ConflitosExpedienteSheet`; fixtures de teste com o campo novo.
- **agendar:** `ReservaTokenPage`, `clientePodeCancelar`, `lib/format.ts`; gate e testes.

## Contratos de API envolvidos

Campo novo `jaComecou` nas duas respostas de reserva; erro novo `409 RESERVA_JA_COMECOU` nas duas rotas de cancelar.

## Notificações (WhatsApp / e-mail)

Nenhuma nova. A recusa evita o e-mail de cancelamento de um atendimento que já aconteceu.

## Riscos / questões em aberto

- **R-1 (aceito).** Entre a conferência e a escrita há milissegundos: um clique exatamente no instante do início pode
  passar. Fechar exigiria a condição de tempo dentro do `where` de cada escrita, inclusive as do escritor de pagamento
  (gate `pagamentoWriters`) — custo desproporcional ao efeito (um cancelamento no segundo do início).
- **R-2 (aceito).** Hold começado (reserva em cima da hora, cliente ainda pagando) não pode ser cancelado pelo
  lojista; vence sozinho (D5). Se o cliente pagar dentro do teto de 75 min, a reserva confirma já começada e só se
  devolve pelo Stripe (guard S4).
- **R-3 (aceito).** A tela aberta antes do início mostra o botão até reler; o clique recebe o `409` (D3).
- **R-4 (aceito).** Devolver o pagamento de uma reserva já começada passa a ser só pelo painel do Stripe (D6); se o
  Augusto quiser isso dentro do painel, é feature à parte.
- **R-5 (aceito).** O reagendar não confere se o item movido já começou (`ReagendarItemService.ts:106-133`): o lojista
  pode mover o primeiro item, já começado, para o futuro e então cancelar com devolução integral. Só ele, sobre o
  próprio dinheiro — e pela D6 ele já devolve pelo Stripe (guard S1).
- **R-6 (CR1, severidade MÉDIA — decisão do Augusto no gate).** Carrinho com o primeiro item em andamento e um item
  futuro no caminho de um expediente ou bloqueio novo: o impacto o lista (`VerificarAgendamentosAfetadosService:92`), o
  "Salvar" fica travado até resolver (`ConflitosExpedienteSheet:125`) e cancelar deixa de ser saída. Se o reagendar
  também não achar horário, o lojista não consegue salvar o expediente novo. Proposta: aceitar (carrinho em horários
  distantes + um item em andamento + nenhum horário livre é raro) e trocar o texto do conflito quando `jaComecou`
  ("Já começou — reagende este atendimento ou fale com o cliente"). A alternativa é uma exceção à D1 só nesse fluxo.
- **R-7 (aceito).** Devolução **parcial** feita pelo Stripe não é registrada na reserva (`charge.refunded` só marca com
  `refunded === true`, `ProcessarEventoPagamentoService:139`) — critique CR4.

## Fechamento (2026-10-10)

- **Prova pela quebra:** sem a recusa no `CancelarReservaPainelService`, 4 dos 13 testes de
  `cancelarJaComecou.http.spec.ts` falham (revertido).
- **Números:** `@aurea/api` 147 → **148** arquivos, 2576 → **2589** testes (helper 5 + HTTP 13; nenhum teste
  existente mudou — as fixtures são de datas futuras); `@aurea/painel` +4 (`cancelamentoReserva.spec.ts`); `@aurea/agendar`
  +9 (`clientePodeCancelar` com `jaComecou` e o gate da página/hook). `typecheck` e `lint` limpos nos quatro.
- **Gate do agendar mudado à vista:** `pagamento.gate.spec.ts:81` prende a chamada com `r.jaComecou`, e um teste novo
  prende a mensagem da página e a releitura no hook.
- **Implementação feita num worktree** (`.claude/worktrees/fix-0039`), para não trocar a branch do checkout em que o
  dev do Augusto testava a `core/0034`.

