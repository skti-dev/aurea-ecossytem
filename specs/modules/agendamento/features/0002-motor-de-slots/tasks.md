# Tarefas — [0002] Motor de slots (+ feriados nacionais)

> Primeira tarefa de cada app: criar/estar na branch `feat/0002-motor-de-slots` a partir da
> sprint atual (⚠️ **não** existe `sprint-NN` hoje — decidir a branch-base no gate; ver plano).
> Ordem global: **contracts → api**. `painel`/`agendar` não são tocados nesta feature.

## contracts (@aurea/contracts)
- [x] Adicionar `DataISO`, `ConsultarSlotsQuery` (`profissionalId`, `servicoId`, `de`,
      `ate`; refine `ate ≥ de`), `Slot` (`inicio`/`fim` datetime com offset), `SlotsDoDia`,
      `ConsultarSlotsResponse` (`{ timezone, dias }`) em
      `src/modules/agendamento/index.ts` — **aceite:** tipos exportados e `pnpm --filter
      @aurea/contracts build` verde.

## api
- [x] Adicionar dependência `luxon` + `@types/luxon` a `apps/api` — **aceite:** `import
      { DateTime } from "luxon"` compila; nada fora de `motor/` importa luxon.
- [x] `motor/tempo.ts` — `projetarLocalNoFuso`, `diaSemanaNoFuso`, `hojeNoFuso`,
      `intervalosSobrepoem` (semiaberto `[ini,fim)`). — **aceite:** funções puras, sem IO;
      documentam a política de gap de DST (avançar para o instante válido). — invariante: —
- [x] `motor/Relogio.ts` — `interface Relogio { agora(): Date }` + `RelogioSistema`. —
      **aceite:** injetável por token `"Relogio"`. — invariante: —
- [x] `motor/gerarSlots.ts` — **função pura** `gerarSlots(entrada): SlotsDoDia[]` cobrindo:
      turnos múltiplos, passo `duracao + intervalo`, descarte de slot que cruza fim do
      turno, antecedência mín/máx, feriado (pula dia quando `!atendeFeriadosNacionais`),
      sobreposição com bloqueios/ocupados, projeção no fuso (DST). — **aceite:** sem Prisma,
      sem rede, sem `Date.now()` direto (recebe `agora`). — invariante: —
- [x] `services/slots/ResolverExpedienteEfetivoService.ts` — faixas efetivas: `segueExpedienteGeral`
      → geral (`{tenantId, profissionalId:null}`) senão específico (`{tenantId, profissionalId}`).
      — **aceite:** where **sempre** com `tenantId`. — invariante: **isolamento**
- [x] `services/feriados/FeriadosProvider.ts` (interface `doAno(ano): Promise<Set<string>>`)
      + `BrasilApiFeriadosProvider.ts` (fetch `/feriados/v1/{ano}`, cache `Map<ano,Set>`,
      **fail-open** + log em erro). — **aceite:** cache por ano; testável com fake sem rede.
      — invariante: — (referência global, sem `tenantId`)
- [x] `services/slots/ReservasOcupadasProvider.ts` (interface `ocupados(ctx):
      Promise<{ini,fim}[]>`) + impl **no-op** (`[]`), com TODO apontando a 0003. —
      **aceite:** retorna `[]`; teste fixa o no-op. — invariante: —
- [x] `services/slots/CalcularSlotsService.ts` — orquestra: valida posse de
      `profissional` e `servico` (`findFirst {id, tenantId}` → 404 se não do tenant);
      valida o par via `ProfissionalServico` (`{tenantId, profissionalId, servicoId}`) →
      par inválido devolve `{ timezone, dias: [] }`; obtém config via `ObterConfigService`
      (fallback default — C2); resolve expediente efetivo, lê bloqueios aplicáveis
      (`{tenantId, profissionalId: {in:[id,null]}}`), busca feriados, ocupados; recorta a
      janela ao horizonte; chama `gerarSlots`; devolve `{ timezone, dias }`. — **aceite:**
      toda leitura com `tenantId` no where. — invariante: **isolamento**
- [x] `routes.ts` — `GET /slots` (parse `ConsultarSlotsQuery` de `req.query`; largura da
      janela ≤ 62 dias na validação; resolve `CalcularSlotsService`; responde). —
      **aceite:** entra sob a cadeia `ensureAuthenticated → withTenant →
      ensureEntitlement("agendamento")` já existente. — invariante: **entitlement**
- [x] `container.ts` — registrar `"Relogio"`, `"FeriadosProvider"`,
      `"ReservasOcupadasProvider"` (singletons). — **aceite:** `container.resolve(CalcularSlotsService)`
      funciona. — invariante: —
- [x] Testes (Vitest) — `motor.spec.ts` (função pura, **todos** os casos de borda:
      turnos múltiplos, cruza fim de turno, bloqueio semiaberto, feriado ×
      `atendeFeriadosNacionais`, antecedência mín/máx, DST spring-forward + fall-back,
      `bufferMin ?? bufferPadrao`) + `slots.spec.ts` (serviço com Prisma/provedores
      mockados: profissional/serviço de outro tenant → 404; where sempre com `tenantId`;
      geral × específico; recorte da janela; no-op de reservas não altera resultado). —
      **aceite:** verde. — invariante: **isolamento + entitlement**

## painel
- [x] Nenhuma (consumo da prévia fica para 0004/painel).

## agendar
- [x] Nenhuma (leitura pública de slots é 0003, com endurecimento).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em `contracts` e `api`
- [x] `pnpm --filter @aurea/api test` verde (motor + serviço)
- [ ] Fluxo manual: `GET /modules/agendamento/slots` autenticado no tenant demo devolve
      slots coerentes (turnos, feriado pulado, bloqueio descontado, antecedência aplicada)
- [x] Sem migration criada (feature sem mudança de schema)
