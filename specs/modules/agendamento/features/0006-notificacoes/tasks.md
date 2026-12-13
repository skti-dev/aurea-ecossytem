# Tarefas — [0006] Notificações do agendamento

> Primeira tarefa de cada app: criar a branch `feat/0006-notificacoes` a partir da sprint atual.

## contracts (@aurea/contracts)
- [ ] `lembreteHorasAntes` (`z.number().int().min(0).max(720).default(24)`) em
      `AgendamentoConfigInput`. — critério: `AgendamentoConfig` expõe o campo.
- [ ] Enums `TipoEventoNotificacao` e `CanalNotificacao`. — critério: exportados/tipados, sem
      quebrar consumidores.
- [ ] **Rebuild:** `pnpm --filter @aurea/contracts build` — critério: `dist/` regenerado ANTES do
      typecheck de api/painel (leem o `dist`, não o `src`).

## api
- [ ] **Deps:** `bullmq`, `nodemailer` (+ `@types/nodemailer` dev), `@aws-sdk/client-ses`. —
      critério: `pnpm install` ok; `pnpm --filter @aurea/api typecheck` enxerga os tipos.
- [ ] **Schema/migration:** coluna `lembreteHorasAntes Int @default(24)` em `agendamento_config`
      (migration aditiva hand-written, **sem tabela nova**). — critério: migration aplica limpa;
      `prisma generate` ok. — invariante: isolamento (config já é por tenant).
- [ ] **Config:** incluir o campo em `selects.ts`, `ObterConfigService`, `AtualizarConfigService`.
      — critério: `GET/PUT /config` roundtrip do campo.
- [ ] **env.ts:** `EMAIL_TRANSPORTE` (`log|ethereal|ses`, default `log`), `EMAIL_FROM`,
      `AWS_REGION`, `APP_AGENDAR_URL`, `NOTIF_MAX_TENTATIVAS`, `NOTIF_DESTINO_LIMITE`,
      `NOTIF_DESTINO_JANELA_MS` — todas opcionais/`default`. — critério: `env.parse` sobe sem nada
      novo obrigatório.
- [ ] **Canal:** `CanalNotificacao.ts` (interface + `ConteudoNotificacao`), `transporteEmail.ts`
      (factory nodemailer ethereal/ses), `EmailCanal.ts`, `LogCanal.ts`. — critério: sem
      `EMAIL_TRANSPORTE` a API sobe e usa `LogCanal`; `ethereal` loga URL de preview.
- [ ] **Fila (adapter):** `FilaNotificacoes.ts` (interface + `NotificacaoJob`),
      `BullMqFilaNotificacoes.ts` (conexão ioredis dedicada, `maxRetriesPerRequest: null`),
      `FilaNotificacoesMemoria.ts` (fake). — critério: espelha o padrão `HoldStore`; fake usável
      em teste sem Redis. — invariante: isolamento (`tenantId` no job).
- [ ] **DI:** registrar `"CanalNotificacao"` e `"FilaNotificacoes"` no `container.ts` conforme
      env. — critério: `container.resolve` devolve as impls certas.
- [ ] **Enfileirar (fachada):** `AgendarNotificacaoService` com `aoConfirmar`/`aoCancelar`/
      `aoReagendar` (enfileira imediato + agenda/cancela/recalcula lembrete por `jobId`
      `lembrete:{reservaId}`; lê início mais cedo + `lembreteHorasAntes` com `tenantId`). —
      critério: coberto por teste com fila fake. — invariante: isolamento.
- [ ] **Renderizar:** `RenderizarNotificacaoService` — `ConteudoNotificacao` PT-BR por `tipo`,
      lendo reserva/itens/tenant/personalização **com o `tenantId` do job**; horários no fuso;
      link self-service (`APP_AGENDAR_URL`+slug+token) na confirmação. — critério: textos corretos
      por evento (teste leve). — invariante: **isolamento**.
- [ ] **Processar (handler):** `ProcessarNotificacaoService` — (a) revalida entitlement
      (`assertAtiva` em try/catch → 402 descarta, sem retry); (b) **teto por destino e por
      tenant/janela** (INCR Redis) → acima descarta; (c) destino vazio → descarta; (d) renderiza e
      `canal.enviar`; erro do canal → **lança** (BullMQ re-tenta). — critério: testes com canal
      fake (sucesso, erro→retry, descarta). — invariante: **isolamento** + **entitlement** +
      **superfície** (tetos anti-abuso).
- [ ] **Worker:** `worker.ts` (`iniciarWorkerNotificacoes`, `attempts`/`backoff`) + **start em
      `server.ts`**, não em `app.ts`. — critério: `createApp` (usado nos testes) NÃO sobe o worker.
- [ ] **Ganchos (4):** injetar `AgendarNotificacaoService` e chamar em `ConfirmarReservaService`
      (`aoConfirmar`), `CancelarReservaPorTokenService` + `CancelarReservaPainelService`
      (`aoCancelar`), `ReagendarItemService` (`aoReagendar`); chamada **em try/catch** (não derruba
      a mutação). — critério: cada fluxo enfileira o esperado; falha de enfileirar não falha a
      operação. — invariante: isolamento (usam o `tenantId` da rota).
- [ ] **Testes por construtor:** atualizar os 5 `new ReagendarItemService(...)` posicionais em
      `reagendarItem.spec.ts` (~linhas 77/123/138/152/163) com o novo dep (fila/fachada fake). —
      critério: `reagendarItem.spec.ts` compila e passa. (Os outros 3 serviços só têm teste HTTP —
      `@inject` transparente.)
- [ ] **Testes (Vitest):** enfileiramento por evento; dedupe/cancelamento/recálculo do lembrete
      por `jobId`; processamento (canal fake: sucesso, erro→retry, destino vazio); **isolamento no
      worker** (job de outro tenant não vaza dados); **entitlement no worker** (sem assinatura →
      descarta); teto por destino; fail-open (fila fora → gancho não quebra a mutação). —
      critério: `pnpm --filter @aurea/api test` verde.

## painel
- [ ] Campo `lembreteHorasAntes` na `ConfigPage.tsx` (input número + copy leiga: "Enviar lembrete
      ao cliente … horas antes; 0 desliga") + entrada no `diffConfig` (rótulo "Lembrete (horas
      antes)"), comparando com fallback (`?? 24`) — `obterConfig` é cast, não parse zod, então o
      `.default` não roda no cliente (evita alteração-fantasma se a API omitir). — critério: salva
      via `PUT /config`, aparece no modal de confirmação, respeita a convenção de UI do painel.

## agendar
- [ ] Sem alteração de código na v1 (a confirmação por e-mail cobre; link segue na tela). —
      endurecimento: nenhuma rota nova; disparos usam rotas já endurecidas.

## Validação final (Definition of Done)
- [ ] `pnpm --filter @aurea/contracts build` rodado após mexer no contrato (pré-req do typecheck).
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts/api/painel.
- [ ] `pnpm --filter @aurea/api test` verde (inclui os testes de invariantes acima).
- [ ] Fluxo manual (Augusto): confirmar agendamento com e-mail (`EMAIL_TRANSPORTE=ethereal`) →
      chega confirmação com link (URL de preview no log); reagendar/cancelar pelo painel → chega
      aviso; o lembrete aparece como job atrasado no Redis com a âncora correta.
