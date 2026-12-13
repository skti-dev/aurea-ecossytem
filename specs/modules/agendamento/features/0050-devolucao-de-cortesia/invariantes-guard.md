# invariantes-guard — [0050] Devolução de cortesia pelo painel

- Data: 2026-11-12 (kickoff), leitor independente sobre o plano e o código atual.
- **Veredito: GO com ajustes** nas três invariantes. Nenhum cenário de violação construído.

## 1. Isolamento por tenant — GO

- O tenant vem só do usuário: `withTenant.ts:18-20`; o roteador privado aplica `ensureAuthenticated → withTenant →
  ensureEntitlement("agendamento")` (`modules/agendamento/routes.ts:132-136`). Público e privado em montagens distintas
  (`shared/http/routes.ts:62-63`): o path novo não colide com `public/:tenantSlug/reservas/:reservaId/pagamento*`.
- **A1** dono de A com o `reservaId` de B ⇒ a leitura por `{ id, tenantId: A }` não acha ⇒ 404, sem escrita nem Stripe.
- **A2** `sessaoPagaId` de outro tenant/reserva: o id nunca vem do cliente; o `updateMany` filtra `id + tenantId +
  pagamento: { tenantId, reservaId, sessaoPagaId }` (relação `schema.prisma:1177-1178`).
- **A3** o Stripe é chamado com o `acct_` gravado na sessão (`ReembolsarSessaoService.ts:80-93`); a conferência do AJ-1
  usa o mesmo.
- **A4** webhooks filtram por `tenantId + stripeContaId` (`ProcessarEventoPagamentoService.ts:82-84, 126-128`).

## 2. Entitlement — GO com ajustes

- A rota fica abaixo do `use` do portão; assinatura vencida ⇒ 402 antes de qualquer escrita.
- O `cobranca.gate.spec.ts` pega a rota pelo grafo de imports (`DevolverCortesiaService → ReembolsarSessaoService →
  StripeClient`) e compara listas exatas: esquecê-la quebra o teste.
- **Lacuna:** o `ensurePapel("owner")` esquecido não é pego pelo grafo — a checagem `["exigirPapel", handler]`
  (`:364-369`) é lista à mão. **Ajuste obrigatório:** a rota entra em `STRIPE_PRIVADAS`, `LISTA_DO_PLANO.privadas` e no
  array do `exigirPapel`; teste HTTP de staff ⇒ 403 (AJ-10).
- A conclusão pelo job é a exceção já declarada (§2).

## 3. Superfície pública — GO

- Nenhuma rota pública nova. O motivo `cortesia` não chega a leitura pública (`motivoReembolso` só no histórico do dono,
  nos e-mails e em `SituacaoPagamentoService.ts:123`, que o resume em "devolvido"). O cliente vê `reembolsado_parcial`,
  situação existente e dado dele. O e-mail só usa valores, meio e texto fixo.

## Dinheiro / anti-abuso privado — resiste

- A sessão nunca volta a `paga` (só `confirmarPago*` escrevem `paga`, a partir de aberta/processando/encerrada,
  `EscritorPagamentoReserva.ts:308, 353-356`); `cancelada` é estado final. Segunda cortesia impossível.
- Duas abas: `updateMany` condicional serializa; Stripe inline e job ao mesmo tempo ⇒ a mesma chave de idempotência.
- `reembolsoFalhouDepois` refaz só o que falhou (`reembolsoExistente` descarta `failed`).
- C3 (1% não volta) resiste mesmo se o webhook marcar externo: `pedirDevolucaoTarifa` exige `reembolsoDevolveTarifa:
  true` (`:691-707`).

## Ajustes

- **Obrigatórios:** escritor sem `exigir` sobre `count` (AJ-3); listas do `cobranca.gate` (AJ-10); teste HTTP de tenant
  cruzado com a sessão de B intacta e o Stripe não chamado (AJ-10).
- **Recomendados (adotados):** teto também no `where` do escritor (AJ-3); teste do C3 na corrida com o webhook (AJ-10);
  log do fail-open só com o id da sessão.
