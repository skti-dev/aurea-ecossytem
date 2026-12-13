# Crítica adversarial — [0050] Devolução de cortesia pelo painel

- Data: 2026-11-12 (kickoff). Leitores independentes: **api + contracts** e **painel + agendar**, com mandato de
  falsificar as premissas citando o código.
- **Veredito: GO com ajustes** · confiança **alta**.
- A primeira passada foi **NO-GO**: três premissas implícitas eram falsas (abaixo). A Fase 2 foi refeita com os ajustes
  AJ-1 a AJ-11 do `plan.md`, e o que segue é o veredito sobre o plano corrigido.

## Premissas falsas da primeira passada (corrigidas)

| Premissa implícita | Era | Evidência | Correção |
|---|---|---|---|
| "`sem_devolucao` ⇒ nada foi devolvido" | ❌ | Devolução parcial pelo Stripe não é registrada (`ProcessarEventoPagamentoService.ts:138`); `reembolsoExistente` adotaria o refund antigo como a cortesia (`ReembolsarSessaoService.ts:224-235`) | AJ-1: conferir `amount_refunded` no Stripe antes de gravar ⇒ 409 |
| "`sem_devolucao` ⇔ cortesia permitida" | ❌ | Consulta (pré-disputa) sai `sem_devolucao` (`montarPagamentoResumo.ts:44,101-103`) mas o parcial bloqueia; e o mesmo estado nasce do lojista cancelando com contestação (`CancelarReservaPainelService.ts:141-144`) | AJ-2: nenhuma contestação em qualquer situação, no servidor e no botão |
| "o `exigir` aceita um `count`" | ❌ | `exigir(p: Promise<{ count }>)` (`EscritorPagamentoReserva.ts:916-919`) | AJ-3: reserva no filtro da relação, um `updateMany` só |
| "o botão na Agenda é alcançável" | ❌ | A Agenda não lista canceladas (`AgendaPage.tsx:132-136`, `useReservas.ts:36`, `ListarReservasPainelService.ts:41`) | AJ-6: botão na tela Pagamentos e no detalhe pela área de clientes |

## Dimensões

- **Produto:** resolve o #141 (devolver pelo Aurea, com e-mail ao cliente e histórico), sem abrir caminho para pagar
  duas vezes (C4, AJ-1, AJ-2). O botão fica onde o dono procura dinheiro (Pagamentos).
- **Direção cross-app:** contracts (motivo, input, `ItemPagamento.valorServicosCentavos`) → api → painel/agendar. O
  agendar só ganha um texto (AJ-8), sem contrato novo.
- **Invariantes:** ver `invariantes-guard.md` — GO com ajustes nas três.
- **Padrões:** escritor único (`pagamentoWriters.gate`), `ensurePapel("owner")` como o reembolso manual, fail-open do
  cancelamento, modal no molde do `JuntarClienteModal` (irmão do sheet, AJ-7), toasts, linguagem leiga.
- **Escopo:** fechado (Fora: reserva ativa, segunda cortesia, taxa).
- **Tasks ↔ plano:** as tarefas cobrem os AJ (nota no topo do `tasks.md`; T5b e T10b novas).
- **Riscos / rollback:** R-1 a R-6 aceitos; `ADD VALUE` irreversível mas inofensivo; não reverter só o código depois da
  primeira cortesia (plano).

## Confirmados

P1, P2, P3 (relação `schema.prisma:1177-1178`), P4, P6–P11; migration `ADD VALUE` própria tem precedente
(`20261005123934_0030_motivo_cancelada_pelo_cliente`); códigos `RESERVA_NOT_FOUND` e `REEMBOLSO_EM_CONTESTACAO`
existem; nenhum `switch` exaustivo sobre o motivo na api; o único `Record` no painel é `MOTIVO_REEMBOLSO`; o agendar
não usa o motivo; a invalidação de `RESERVAS_KEY` + `PAGAMENTOS_KEY` refaz histórico, lista, pendências e o detalhe
do cliente.

## Ajustes baixos levados ao plano

E-mail sem repetir o valor (AJ-5); 404 só para reserva (AJ-4); botão escondido com teto < 1 e mensagem genérica do
campo (AJ-9); reexportar `textoParaCentavos` (AJ-9); texto do histórico alinhado na spec; R-6 (cortesia integral marcada
como externa pelo webhook).
