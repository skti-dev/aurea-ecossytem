# invariantes-guard — [0043] Área de clientes — falta e busca (plano, antes de implementar)

- Data: 2026-11-10 (kickoff). **Veredito geral: GO com ajustes.** Nenhum cenário concreto de violação fechou; os
  ajustes reforçam a prova do que o plano já garante.

## 1. Isolamento por tenant — GO com ajustes
- Cenários tentados e fechados: tenant de corpo/param/header (o tenant sai só do usuário, `withTenant.ts:18-20`; corpos
  `.strict()` ⇒ `400`); marcar/desfazer falta em reserva de outro tenant (`findFirst({ id, tenantId })` ⇒ `404`; os dois
  `updateMany` levam `tenantId`); reserva do A com itens do B (itens lidos por tenant; sem item do tenant,
  `reservaJaComecou([])` é `false` ⇒ `409`; o `itens.some` por tenant repete a regra na escrita); reagendar limpando a
  falta (dentro da transação existente, `{ id: reservaId, tenantId }`); busca (o `HAVING` age sobre grupos de um CTE já
  filtrado por tenant em `r` e `i`; `COUNT(*) OVER ()` depois do `HAVING`); termo virando SQL (tudo por parâmetro,
  fragmento do telefone fixo, curingas escapados com `!`, `Prisma.raw`/`Unsafe` proibidos pelo `clientes.gate`).
- **G1 (média):** a T-A10 roda a busca no Postgres de dev olhando dois tenants (o resultado e as contagens de um não
  somam reservas do outro), com termos `%` e `_a`.
- **G2 (baixa):** T-A8 separa `400` com `tenantId` no corpo de `200` sem ele (o serviço recebe o tenant da sessão).
- **G3 (baixa):** T-A7 cobre o desfazer contra reserva de outro tenant (`404`, sem escrita).

## 2. Entitlement — GO com ajustes
- As rotas ficam no `agendamentoRoutes` (`routes.ts:102-106`: `ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento")`). Tenant suspenso ⇒ `404 TENANT_NOT_FOUND` no `withTenant`.
- **G4 (baixa):** o HTTP do `PUT` cobre o tenant suspenso (`404`).

## 3. Superfície pública — GO com ajustes
- `ReservaPublica` (`montarReservaPublica.ts:66-87`) e `ReservaResumida` (`ListarMinhasReservasService.ts:136-153`)
  são montadas campo a campo; `ReservaPainel` só sai de serviços privados; nenhum serviço espalha a linha da reserva
  numa resposta. CSRF do `PUT`: `exigeCabecalhoProprio.ts:6,27-29`, global (`app.ts:92`).
- **G5 (média):** T-A3 ganha regressão: `montarReservaPublica` e "Minhas reservas" com `faltaEm` preenchido não
  devolvem chave nova (lista fechada de chaves) — trava a C12.

## Abuso interno e dado pessoal (riscos aceitos, abaixo de média)
- Busca sem rate-limit: custo cai só no próprio tenant autenticado e pagante; o painel espera 300 ms (R4).
- Erro zod de tamanho não ecoa o termo; `500` do Prisma com consulta parametrizada não leva os valores (mesmo risco
  do `/clientes/consultar`).
- `reservaId` sem validação de formato, como cancelar e reagendar hoje.
