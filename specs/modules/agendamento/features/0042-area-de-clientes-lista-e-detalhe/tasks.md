# Tarefas — [0042] Área de clientes no painel — lista e detalhe

> Branch `feat/0042-area-de-clientes-lista-e-detalhe`, a partir de `staging` (não existe `sprint-NN`).
> Depois do checkout: rebuildar `@aurea/contracts` e `@aurea/ui`.

## contracts (@aurea/contracts)
- [x] **T-C1.** `ChaveCliente`, `ClienteResumo`, `ListarClientesQuery`, `PaginaClientes`, `ConsultarClienteInput`,
  `ClienteDetalhe` e as constantes (plano, "Mudanças no contrato") — todos `.strict()`.
- [x] **T-C2.** `clientes.spec.ts`: e-mail da chave aparado e em minúsculas; chave vazia/longa recusada; chave "suja"
  (fora de E.164) aceita na saída (A2); campo a mais recusado (entrada e saída); `pagina` fora do limite recusada; `pagina` default 1.
- [x] **T-C3.** Build do pacote.

## api
- [x] **T-A1.** `consultaClientes.ts`: SQL do D1 com `tenantId` em reserva e item, filtro da chave por fragmento
  fixo, `mapearCliente` puro (bigint → number, ISO no fuso, chave) e `whereDaChave`; `agora` pelo fragmento UTC (A1); **sem `$queryRaw` neste
  arquivo** (A3, `ocupacao.gate`) — invariante: isolamento.
- [x] **T-A2.** `ListarClientesService` (D2) — paginação com um a mais, `total` (relido além do fim, A5), saída pelo contrato.
- [x] **T-A3.** `ConsultarClienteService` (D3) — 404 sem linha; reservas por `{ tenantId, itens: { some: { tenantId } }, ...whereDaChave }`
  com `include: { itens: { where: { tenantId } } }` (G1);
  ordem pelo primeiro início desc; página de 20; `montarReservaPainel` — invariante: isolamento.
- [x] **T-A4.** Rotas `GET /clientes` e `POST /clientes/consultar` no `routes.ts` (D4), com `no-store` —
  invariante: entitlement (herdado do router).
- [x] **T-A5.** `clientes.spec.ts` (serviços): o SQL leva o `tenantId` da entrada (valores do `Prisma.Sql`);
  chave por e-mail e por telefone geram o fragmento certo; reservas do detalhe pedidas com `tenantId` e a chave;
  404 sem linha (chave de outro tenant); ordem do detalhe e `temMais`; `mapearCliente` com `null`s e linha "suja"; `total`
  além do fim; item de outro tenant fora do detalhe.
- [x] **T-A6.** `clientes.http.spec.ts`: 401 sem sessão; 402 sem assinatura; 404 com tenant suspenso (G4); 400 `pagina=0`/chave inválida/
  campo a mais; 403 no POST com cookie e sem header próprio (core/0034); 200 com `Cache-Control: no-store`;
  o serviço recebe o `tenantId` do usuário mesmo com `tenantId` na query/corpo; resposta sem `tenantId`/`token`.
- [x] **T-A7.** `clientes.gate.spec.ts` (D5): regex de acessor e nomes de tabela do cadastro proibidos (positivo e
  negativo plantados); `tenantId` em `r` e em `i`; um `$queryRaw` por serviço, nenhum no SQL; sem `$queryRawUnsafe`/`Prisma.raw`.
- [x] **T-A8.** Conferir o SQL no Postgres de dev, só leitura (`/db-query`), com um tenant real: roda, conta
  clientes (não reservas) e respeita P1; `SHOW timezone` e uma reserva na fronteira de agora (A1).

## painel
- [x] **T-P1.** `lib/api/agendamento.ts`: `listarClientes`, `consultarCliente`.
- [x] **T-P2.** `hooks/useClientes.ts` com as chaves sob `["agendamento", "reservas", ...]`; detalhe por
  `useInfiniteQuery` (A4).
- [x] **T-P3.** `lib/clientes.ts` (`seloReservaCliente`, `resumoCliente`, `rotuloDataCliente`, plurais) +
  `clientes.spec.ts` (ano fora do atual, singular/plural, vazio por `total`) — A8.
- [x] **T-P4.** `ClientesPage` (C2, C4) e `ClienteDetalheSheet` (C5), chave fora da URL.
- [x] **T-P5.** Rota `agendamento/clientes` atrás do mesmo portão da Agenda; aba "Clientes" depois da Agenda (C1);
  `abasMobile.spec.ts` e o comentário de `abasMobile.ts` com 9 abas (A7).

## docs
- [x] **T-D1.** `context-map.md`, `invariantes.md` (leitura agregada por tenant), roadmap (#155 ▶, fatia 1).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e lint sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` (inclui `ocupacao.gate` e `cobranca.gate`), `@aurea/contracts` e `@aurea/painel` test verdes
- [x] Fluxo manual no painel (Augusto, 2026-11-10)
