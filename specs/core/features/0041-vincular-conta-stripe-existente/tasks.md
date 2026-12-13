# Tarefas — [0041] Vincular a conta Stripe que o lojista já tem

> Branch: `feat/0041-vincular-conta-stripe-existente`, a partir de `staging`.
>
> ⚠️ As **Emendas da revisão** (E1–E20) no fim do `plan.md` valem sobre o texto do plano; as tarefas abaixo já as citam.

## contracts
- [x] `OrigemContaRecebimento`; `ContaRecebimentoPainel` com `origem` e `podeVincular`; `IniciarVinculoRecebimentoInput`,
  `ConfirmarVinculoRecebimentoInput` (estrito, com limites), `SessaoVinculoRecebimento` — aceite: build ok.
- [x] Testes: entrada válida; `code`/`state` vazios, longos ou com caracteres fora do alfabeto ⇒ recusados; campo a mais
  (`tenantId`, `account`) ⇒ recusado; fixtures do `recebimentos.spec.ts` com `origem`/`podeVincular` (E20).

## api
- [x] Migration `*_0041_vinculo_conta_stripe`: enum + `origem` (default `criada`), `vinculadaEm` (E5),
  `cobrancasHabilitadasDesde` com backfill (habilitadas ou com sessão em `agendamento_sessoes_pagamento`), tabela
  `estados_oauth_recebimento` (`tenantId @unique`, `stateHash @unique`, índice em `expiraEm`) — invariante: isolamento.
- [x] `STRIPE_CONNECT_CLIENT_ID` no `env.ts` (`^ca_`, opcional) e `.env.example`; `chaveDeProducao`/`urlPublicaHttps`
  movidos para `shared/infra/stripe/ambiente.ts` (E9); `vinculoConfigurado()` com a URL https em produção (E10).
- [x] Porta `HistoricoCobrancasDaConta` no core + implementação no agendamento + `container.ts` (E2).
- [x] Escritor: `guardarEstadoOAuth`, `consumirEstadoOAuth`, `vincular(…, origem)`, `trocarPorVinculada` (regra E1 no
  `where`), `revincularMesma` (E4), carimbo atômico no `aplicar` (E3), `reconectar` zera o carimbo e grava `criada`,
  `desconectar` respeita `vinculadaEm` (E5) — invariante: isolamento.
- [x] `regraVinculo.ts` (`podeVincularLinha`, regra E1 sem a porta) + teste de tabela e de equivalência com o `where`.
- [x] `IniciarVinculoRecebimentoService` (503, 409 com a porta, `state` por `tokenOpaco`, URL só de env).
- [x] `ConfirmarVinculoRecebimentoService`: consumir → pré-checar com a porta → trocar o código com
  `maxNetworkRetries: 0` → validar acct/scope/livemode → porta de novo → escrever (mesma conta E4, P2002 por alvo E6,
  erro E7) → reler; `desfazerSeOrfa` só sem linha viva (E8); log redigido (E12) — invariante: isolamento.
- [x] `IniciarCadastroRecebimentoService`: `409 CONTA_VINCULADA` em todo ponto que devolveria uma vinculada (E14).
- [x] Webhook: `deauthorized` com `event.created` anterior a `vinculadaEm` não desconecta (E5).
- [x] Projeção/`ObterContaRecebimentoService` com `origem` e `podeVincular` (só dono, só configurado, com a porta).
- [x] Rotas `POST /vinculo` e `POST /vinculo/confirmar`, um limitador por rota (10/h por tenant cada, E13) —
  entitlement: fora do portão (conta).
- [x] Limpeza: `estadoOAuthRecebimento.deleteMany` por `expiraEm`, no resumo e no log.
- [x] Gates: `recebimentos.gate` (rotas e pilhas exatas), `contaRecebimentoWriters.gate` (tabela nova só pelo Escritor
  e pela limpeza; `oauth.token` num arquivo; `access_token`/`refresh_token`/`stripe_publishable_key` em nenhum arquivo;
  `deauthorize` só no `desfazerSeOrfa`), `sessaoEsperada.gate` (inclui `recebimentosRoutes`), core sem import do módulo.
- [x] Testes de serviço e HTTP: uso único sem Stripe no segundo envio; `state` de outro tenant/usuário; livemode com
  `rk_live_`/`sk_test_`; scope; acct; `P2002` por alvo; `count 0` desfazendo só órfã; erro de banco; `invalid_grant`;
  `maxNetworkRetries: 0`; mesma conta mantendo origem e carimbo; conta que cobrou (carimbo ou sessão) nunca trocada;
  `semAcessoDesde` sozinho não troca; `409 CONTA_VINCULADA`; `deauthorized` velho; carimbo atômico; limpeza.

## painel
- [x] `iniciarVinculo`/`confirmarVinculo` + mutações.
- [x] `lib/recebimentos.ts`: ações por origem (`abrir_stripe` para vinculada com pendências, sem link duplicado),
  rótulos do E18, `rotuloOrigem`, `lerRetornoVinculo`, guarda de envio único com `_reiniciarParaTeste` — com testes
  (sem jargão: "OAuth", "acct", "conta conectada"); fixtures (E20).
- [x] `RecebimentosVinculoPage` (`/recebimentos/vinculo`, dentro do `AppLayout`, fora do paywall): `replaceState` em
  todo ramo antes de qualquer chamada, guarda de módulo + `useRef`, sem flag de cancelamento, `no-referrer`,
  `access_denied` local, inválido ⇒ volta em silêncio, `ehRespostaDeOutraSessao` ⇒ nada, `setQueryData` síncrono, volta
  com `?cadastro=retorno` (E16, E17).
- [x] `RecebimentosPage`: rótulos e botões do E18 (empilhados no celular, à direita no desktop, desabilitados juntos),
  `abrir_stripe` como link, confirmação ao trocar a criada (E19), origem visível.

## docs
- [x] `deploy.md` (OAuth no Connect, `redirect_uri` por modo, `client_id`, conferências do R2), glossário ("Conta
  vinculada"), context-map, invariantes, roadmap (#132), spec com status.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test`, testes do painel e do contracts verdes
- [x] Fluxo manual no browser (Augusto, 2026-11-13), em modo de teste: vincular uma conta existente; cancelar no Stripe; trocar uma
  criada pendente; F5 na página de retorno; conta já usada por outro estabelecimento
