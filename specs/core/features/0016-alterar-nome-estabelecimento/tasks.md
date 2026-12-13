# Tarefas — [0016] Alterar o nome do estabelecimento

> Branch `feat/0016-alterar-nome-estabelecimento` a partir de `staging`.

## contracts (@aurea/contracts)
- [x] Criar a branch a partir de `staging`.
- [x] `NomeEstabelecimento`, `AlterarNomeEstabelecimentoInput` (`.strict()`), `Estabelecimento`;
      `OnboardingInput` passa a usar `NomeEstabelecimento`. Critério: Z1–Z6 verdes. Invariante:
      superfície (o dado é exibido no público).
- [x] Build dos contracts.

## api
- [x] Model `HistoricoNomeEstabelecimento` (com `tenantId` + índice) + migration + `prisma generate`.
      Invariante: isolamento.
- [x] `ensurePapel` + spec (401 sem user, 403 com papel fora, `next` com papel dentro).
- [x] `ObterEstabelecimentoService` e `AlterarNomeEstabelecimentoService` (transação, no-op, Stripe
      best-effort depois do commit). Invariante: isolamento.
- [x] `rateLimitNome` e as rotas em `core/tenants/routes.ts`, montadas em `/estabelecimento`.
      Invariante: isolamento + superfície.
- [x] `estabelecimento.http.spec.ts` H1–H11 e `historico.gate.spec.ts`.

## painel
- [x] `lib/api/estabelecimento.ts` + `hooks/useEstabelecimento.ts`.
- [x] Card "Estabelecimento" na Personalização: confirmação de → para, desabilitado para quem não
      é dono, prévia com o nome real.
- [x] `ReservaDetalheSheet` lê o nome da query nova (conserta o WhatsApp depois de um F5).

## Roadmap
- [x] Item novo: exibir o histórico de nomes (para o lojista e/ou como 6ª leitura na admin, que
      exige decisão de spec).

## Validação final (Definition of Done)
- [x] `typecheck` e `lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` verde; testes de contracts e do painel verdes
- [x] Builds verdes
- [x] Migration aplicada no dev
- [x] Fluxo manual (Augusto): renomear como dono. O painel, a prévia, o `agendar` (em até 5 min) e
      o WhatsApp de uma reserva (também depois de um F5) mostram o nome novo. O link público não
      muda. Nome com quebra de linha colada é recusado
