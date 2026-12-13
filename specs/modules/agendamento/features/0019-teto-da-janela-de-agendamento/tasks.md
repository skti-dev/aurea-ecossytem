# Tarefas — [0019] Teto da janela de agendamento

> Branch `fix/0019-teto-da-janela-de-agendamento` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] Criar a branch a partir de `staging`.
- [x] `MAX_ANTECEDENCIA_DIAS`, `MAX_ANTECEDENCIA_MIN_HORAS` e `MAX_BUFFER_MIN` exportadas, e os três
      `.max()` com mensagem em PT-BR em `AgendamentoConfigInput`. Critério: `pnpm --filter
      @aurea/contracts build` verde, e os padrões inalterados.
- [x] Comentário do `DIAS_CARVE_OUT` (`core/assinatura.ts`) atualizado (D4).

## api
- [x] `CalcularSlotsService`: `Math.min(config.antecedenciaMaxDias, MAX_ANTECEDENCIA_DIAS)` no
      horizonte **e** no `gerarSlots`. Critério: teste com uma linha de 400 dias devolve o
      horizonte de 365; com `2147483647`, um dia além de 365 vem vazio e o último dia do horizonte
      não tem slot depois da hora de `agora` (o `gerarSlots` recebeu o valor recortado); horizonte
      inválido devolve `dias: []`; cabeçalho do serviço corrigido. Invariante: superfície.
- [x] `contracts.spec.ts`: cada teto aceita a borda exata e recusa a borda + 1; `3000000000` é
      recusado; os padrões seguem 60/0/0.
- [x] `config.http.spec.ts` (novo): `PUT /modules/agendamento/config` → 401 sem auth, 402 sem
      assinatura, `400 VALIDATION_ERROR` acima de cada teto (e com `3000000000`) **sem** chamar o
      `upsert`, e 200 na borda com `tenantId: "t2"` no corpo gravando em `"t1"`. Invariante:
      entitlement + validação + isolamento.
- [x] Comentários de `ProcessarNotificacaoService.ts` e `notificacoes.spec.ts` (D4).

## painel
- [x] `lib/validarConfig.ts`: `erroDaConfig` com as regras dos lembretes (movidas do `onSubmit`,
      mesmo texto, mesma ordem, `?? []`) e os três tetos com `Number.isInteger`. Critério:
      `validarConfig.spec.ts` cobre `NaN`, decimal, borda e borda + 1 de
      cada regra.
- [x] `ConfigPage.tsx`: `onSubmit` usa `erroDaConfig`; os três inputs com `max`; dica "no máximo
      365". Critério: typecheck e build.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` e `pnpm --filter @aurea/painel test` verdes
- [x] Roadmap: #28 feito; itens novos para a coerência entre campos, os outros inteiros sem teto
      (reusando as constantes), `DataISO` com data impossível e o expediente sobreposto; e o
      comentário do `DIAS_CARVE_OUT` inclui a frase de `:42-43`
- [x] Fluxo manual (Augusto): salvar 366 em "Antecedência máxima" é recusado pelo navegador; 365
      salva; no `agendar`, avançar a faixa de dias não passa de hoje + 365
