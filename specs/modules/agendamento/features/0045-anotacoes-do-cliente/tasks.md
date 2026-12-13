# Tarefas — [0045] Área de clientes — anotações sobre o cliente

> Branch `feat/0045-anotacoes-do-cliente`, a partir de `staging` (não existe `sprint-NN`).
> Depois do checkout: rebuildar `@aurea/contracts` e `@aurea/ui`.
> Ajustes da crítica (A1–A2 + baixos) e do guard (G1–G5) incorporados.

## contracts (@aurea/contracts)
- [x] **T-C1.** `MAX_TEXTO_ANOTACAO`, `MAX_ANOTACOES_POR_CLIENTE`, `AnotacaoCliente`, `ListarAnotacoesInput`,
  `ListaAnotacoesCliente`, `CriarAnotacaoInput`, `EditarAnotacaoInput`, `ResumoAnotacoesReserva` + tipos (plano,
  "Mudanças no contrato").
- [x] **T-C2.** `clientes.spec.ts`: texto aparado; vazio/só espaços e 501 caracteres recusados; 500 aceito; campo a mais
  recusado (inclusive `tenantId` e `autorId`); `AnotacaoCliente` com campo a mais recusada; `editadaEm` nulo aceito.
- [x] **T-C3.** Build do pacote.

## api
- [x] **T-A1.** `TipoChaveCliente` + `AnotacaoCliente` no `schema.prisma` e a migration `0045_anotacoes_do_cliente` (D1) —
  invariante: isolamento (`tenantId` + índice).
- [x] **T-A2.** `consultaClientes.ts`: `chaveDaReserva` e `chaveParaColunas` puras (D2); teste de que
  `whereDaChave(chaveDaReserva(r))` casa a própria reserva (e-mail; telefone sem e-mail) e `null` sem os dois.
- [x] **T-A3.** `montarAnotacoes` (uma leitura de autores por `{ id in, tenantId }`, "Alguém da equipe", saída campo a
  campo sem `tenantId`/`autorId`/chave; teste de que `criadaEm` sai com o offset do fuso do tenant, não com `Z`) e `ListarAnotacoesClienteService` (D3) — invariante: isolamento.
- [x] **T-A4.** `CriarAnotacaoClienteService`: 404 sem reserva do cliente no tenant (predicado da 0042); teto em
  transação (409 `LIMITE_ANOTACOES`); autor da sessão — invariante: isolamento.
- [x] **T-A5.** `EditarAnotacaoClienteService` e `ExcluirAnotacaoClienteService` por `{ id, tenantId }`, `count = 0` ⇒
  404 `ANOTACAO_NAO_ENCONTRADA`; editar grava `editadaEm` e mantém o autor — invariante: isolamento.
- [x] **T-A6.** `ResumoAnotacoesReservaService`: reserva por `{ id, tenantId }` (404 `RESERVA_NOT_FOUND`), chave da
  reserva, `total` + `ultima` no mesmo tenant; sem chave ⇒ `{ 0, null }`.
- [x] **T-A7.** Rotas (D4): cinco rotas no bloco da área de clientes; uuid no `:id`/`:reservaId`; `201`/`204`; `no-store`
  nas duas leituras; autor de `req.user!.id`.
- [x] **T-A8.** `anotacoes.spec.ts` (serviços com prisma mock: cada `where` com o `tenantId` da sessão, inclusive o
  `user.findMany`; outro tenant ⇒ 404 sem escrita; resumo com reserva de outro tenant ⇒ 404 sem nenhuma chamada a
  `anotacaoCliente`; criar com chave que só existe em outro tenant ⇒ 404 sem `$transaction`/`create`; releitura vazia
  no editar ⇒ 404, não 500 — G2; teto; autor sumido; ordem) e `anotacoes.http.spec.ts` (401 e 402 nas cinco rotas por `it.each` (G4), 403 sem header próprio, 400 com
  `tenantId` no corpo / campo a mais / texto vazio / id não-uuid sem tocar o banco, 201, 204, 404, 409, `no-store`,
  resposta sem `tenantId`/`autorId`).
- [x] **T-A9.** `anotacoes.gate.spec.ts` (D5: lista fechada de quem toca o modelo, importadores diretos = só
  `routes.ts`, grafo transitivo a partir de `publicRoutes.ts`, `services/notificacoes/` e `core/admin/`, forma do acesso
  (G1), nenhum `import(`/`require(` dinâmico (G5), fixtures que reprovam; varre `src`, `scripts` e o seed; único importador do `routes.ts` do módulo =
  `shared/http/routes.ts` — A2) e `clientes.gate.spec.ts` estendido a `services/anotacoes/` — invariantes: superfície, isolamento.
- [x] **T-A10.** Regressão C8: `montarReservaPublica` e "Minhas reservas" seguem com a mesma lista fechada de chaves
  (nenhum campo de nota) — cobertos pelos testes existentes; conferir que passam.
- [x] **T-A11.** Migration aplicada no dev + `prisma generate`.

## painel
- [x] **T-P1.** `lib/api/agendamento.ts`: as cinco chamadas (chave sempre no corpo).
- [x] **T-P2.** `lib/anotacoesCliente.ts` + `.spec.ts`: `textoAnotacaoValido`, `rotuloAnotacao` (autor · dia, ano fora
  do atual, "· editada"), `restantesNoResumo`, `atingiuLimite`.
- [x] **T-P3.** `hooks/useAnotacoesCliente.ts` (D6: chaves em memória, invalidação pelo prefixo `ANOTACOES_KEY`, `onError`
  em 404/409).
- [x] **T-P4.** `components/AnotacoesCliente.tsx` no `ClienteDetalheSheet` (C1–C4: lista, campo com contador e dica de
  LGPD, adicionar, editar inline, excluir com confirmação, limite).
- [x] **T-P5.** Quadro "Anotação do cliente" no `ReservaDetalheSheet` como subcomponente `QuadroAnotacoesCliente`
  (hook nunca condicional; só com `reserva.consumidor` — A1); C5; nada em carregamento/erro/zero.

## docs
- [x] **T-D1.** `context-map.md`, `invariantes.md`, `glossario.md` (Anotação do cliente), `deploy.md`,
  `apps/api/CLAUDE.md` (gate novo), roadmap (#155 com a 3ª fatia; R1 da 0041 inclui as notas).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e lint sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` (inclui `anotacoes.gate`, `clientes.gate`, `ocupacao.gate`), `@aurea/contracts` e
  `@aurea/painel` test verdes
- [x] Fluxo manual no painel (Augusto): criar, editar, excluir, limite, quadro na agenda — testado em 2026-11-11; o
  ajuste pedido ("Ver todas" no quadro da agenda) está no `plan.md`
