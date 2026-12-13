# Tarefas — [0054] Lembretes no Premium e ajustes do teste

> Branch `feat/0054-lembretes-no-premium` a partir de `feat/0053-vitrine-do-premium` (core), que sai de `staging`.

## contracts (@aurea/contracts)

- [x] `RECURSOS_DE_PLANO.lembretes` (agendamento, premium, nome e descrição leigos); `recursoPlano.spec.ts` cobre a
      entrada nova. Rebuild do contracts. — critério: `recursoLiberado(basico, "lembretes") === false`, premium ⇒ true

## api

- [x] `ProcessarNotificacaoService` — `fora_do_plano` no ramo do lembrete, antes do render, da marca e dos tetos. —
      invariante: entitlement
- [x] Mock padrão da `situacao` em `notificacoes.spec.ts:271` ganha `planoKey: "premium"` (hoje sem plano, os testes
      de lembrete existentes — `:460-475`, `:722` — passariam a dar `fora_do_plano`); conferir que seguem verdes
- [x] Testes do worker: lembrete no Básico/teste/Standard/sem assinatura ⇒ `fora_do_plano`, sem envio, sem marca, sem
      incremento de teto; Premium ⇒ `enviada`; Premium vencido na carve-out ⇒ `fora_do_plano` e a confirmação do
      mesmo tenant ⇒ `enviada`; confirmação/remarcação/cancelamento no Básico ⇒ `enviada` (não regride)
- [x] `AtualizarConfigService` — compara a lista (ordenada) com a gravada / `[1440]`; mudou ⇒ `assertRecurso`. —
      invariante: isolamento (lê por `tenantId` da sessão) + entitlement
- [x] Ajustar `config.spec.ts:13` (construtor novo; casos `[120,1440]` e `[]` com Premium) e o mock do
      `config.http.spec.ts:21-27` (`agendamentoConfig.findUnique` e `planoKey` na `subscription`)
- [x] Testes da config (HTTP): Básico com lista igual em outra ordem ⇒ 200 e grava os outros campos; Básico mudando
      (inclusive para `[]`) ⇒ 402 `PLANO_INSUFICIENTE` e nada gravado; Básico sem linha mandando `[1440]` ⇒ 200; Básico
      omitindo o campo com outra lista gravada ⇒ 402 (o contrato preenche `[1440]`); Premium mudando ⇒ 200
- [x] `lembretes.gate.spec.ts` — prova por regex que o worker chama `recursoLiberado(…, "lembretes")` no ramo do
      lembrete e que o `AtualizarConfigService` chama `assertRecurso(…, "lembretes")`; e que
      `RECURSOS_DE_PLANO.lembretes.moduleKey === "agendamento"` (o worker usa a constante)
- [x] Reescrever o comentário da carve-out em `ProcessarNotificacaoService.ts:59-63` (D4)

## painel

- [x] Agenda vazia com o link "Cadastrar profissional". — AC1
- [x] `lib/abasDesktop.ts` + `abasDesktop.spec.ts` (dono liberado: Pagamentos depois de Configurações; não-dono e
      bloqueado como hoje); `AppLayout` usando a função; comentários atualizados. — AC2
- [x] `RecursoTravado` variante `embutido`. — AC7
- [x] ConfigPage: campo de lembretes travado sem o Premium (leitura, selo, "Pausados…", convite embutido), sem tocar o
      valor do form; com o Premium como hoje. — AC7, AC8
- [x] Demo dos Lembretes no registro (3 passos, só e-mail). — AC9

## Docs

- [x] `invariantes.md` (recurso por plano: lembretes + checagem no serviço; `:197` carve-out exceto lembrete) e
      `context-map.md` §4

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` verde; `pnpm --filter @aurea/painel test` verde
- [ ] Teste no browser (Augusto): Agenda sem profissional; menu do dono no desktop; Configurações no Básico (lembretes
      travados, salvar outra config) e no Premium; "Como funciona" dos Lembretes
