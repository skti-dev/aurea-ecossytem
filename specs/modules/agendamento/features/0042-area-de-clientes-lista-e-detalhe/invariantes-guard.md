# invariantes-guard — [0042] Área de clientes (plano, antes de implementar)

- Data: 2026-11-10. **Veredito geral: GO com ajustes.** Nenhum cenário concreto de vazamento entre tenants ou de
  rota sem portão fechou.

## 1. Isolamento por tenant — GO com ajustes
- Cenários tentados e fechados: item do tenant B com `reservaId` do A (descartado pelo filtro de `i`); reserva do
  B com item do A (descartada pelo filtro de `r`); reserva do A só com itens do B (o `JOIN` interno a derruba —
  falha fechada). As FKs não amarram o tenant (`schema.prisma:402-422`), por isso o filtro nas duas tabelas.
- `chave` do corpo: união discriminada estrita, gera um de dois fragmentos fixos parametrizados; só restringe.
- `tenantId` na query/corpo: recusado pelo `.strict()`; o tenant vem só de `withTenant.ts:18-20`.
- Detalhe: `montarReservaPainel.ts:35-42` e `lerPagamentoResumo` (`montarPagamentoResumo.ts:139-170`) por tenant.
- `ReservaPainel.pagamento` a qualquer papel **não é exposição nova**: `GET /reservas` (`routes.ts:414`) já
  devolve o mesmo. O alcance passa de uma janela de datas para o histórico do cliente — aceito pela P2.
- LGPD: coerente com a 0041 (P1, R1). `core/admin` não é tocado.
- **G1 (média):** itens do detalhe sem `tenantId` (`include: { itens: true }`) divergiriam do SQL ⇒
  `itens: { where: { tenantId } }` e `itens: { some: { tenantId } }` no `where`. Teste com item de outro tenant.
- **G2 (média):** o gate D5 não cobre o SQL cru ⇒ proibir também `agendamento_consumidores`,
  `agendamento_sessoes_consumidor`, `agendamento_codigos_acesso`, com regex de acessor.
- **G3 (baixa):** o gate exige `tenantId` em `r` **e** em `i` e um único `$queryRaw` por serviço.

## 2. Entitlement — GO
- Rotas herdam `routes.ts:98-102`. Tenant suspenso ⇒ `withTenant.ts:22-28` 404; vencido ⇒ 402.
- `cobranca.gate.spec.ts`: o grafo `montarReservaPainel → …` já é o do `GET /reservas`; rodar no DoD.
- **G4 (baixa):** teste de tenant suspenso (404) no `clientes.http.spec.ts`.

## 3. Superfície pública — GO (N/A, só privada)
- POST passa pelo `exigeCabecalhoProprio` (`app.ts:92`); chave fora da URL; `no-store`; zod estrito.
- Risco aceito (baixa): sem rate-limit na agregação; impacto só de desempenho no próprio tenant.
