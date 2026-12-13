# Plano — [0002] Motor de slots (+ feriados nacionais)

> Investigação: li o código real do módulo (schema, services, rotas, contratos, testes) na
> mesma sessão; as evidências abaixo citam arquivos/linhas reais. Não dupliquei leitores
> por app porque só **api + contracts** são tocados e ambos já estão mapeados.

## Design técnico

O motor é um **pipeline puro** cercado por um fino orquestrador de IO. A separação
IO ↔ cálculo é o que torna os casos de borda testáveis sem banco (o padrão de testes do
módulo já mocka o Prisma com `vi.fn()` — `expediente.spec.ts:20`).

### Camadas

```
routes.ts (GET /slots)
  → CalcularSlotsService.execute({tenantId, profissionalId, servicoId, de, ate})   [IO]
      ├─ valida posse do profissional e do serviço ({id, tenantId})
      ├─ lê AgendamentoConfig (fuso, antecedências, bufferPadrao)
      ├─ ResolverExpedienteEfetivoService → faixas efetivas (geral | específico)
      ├─ lê bloqueios aplicáveis (profissionalId = id OR null), no where com tenantId
      ├─ FeriadosProvider.doAno(ano) → Set<"YYYY-MM-DD">   (cache por ano; fail-open)
      ├─ ReservasOcupadasProvider.ocupados(...) → []        (no-op hoje; 0003 liga)
      └─ gerarSlots(...)                                     [FUNÇÃO PURA]
             ├─ para cada data na janela recortada [de', ate']:
             │    ├─ pula se feriado && !atendeFeriadosNacionais
             │    ├─ pega faixas do diaSemana (turnos múltiplos)
             │    ├─ projeta HH:mm → instante real no fuso (DST) p/ a data
             │    ├─ passo = duracao + intervalo; slot válido se inicio+duracao ≤ fimFaixa
             │    ├─ descarta slot com inicio < agora+antMin  ou > agora+antMax
             │    └─ descarta slot que sobrepõe bloqueio/ocupado ([inicio,fim) semiaberto)
             └─ agrupa por dia → SlotsDoDia[]
```

### Decisões travadas

- **Biblioteca de tempo: luxon.** Adicionar `luxon` (+ `@types/luxon`) a `apps/api`.
  Motivo: `DateTime.fromObject({ year, month, day, hour, minute }, { zone })` projeta hora
  local → instante real com o offset correto **daquela data** (DST). Trata gap
  (spring-forward → `.isValid=false`) e ambiguidade (fall-back). Aritmética de dias com
  `.plus({ days })` respeitando o fuso. Nativo (`Intl`) faria isso à mão, frágil. **Confinar
  luxon ao módulo `motor/`** — o resto do código continua com `Date`/ISO nas fronteiras.
- **`motor/` compartilhável (reuso do gancho da 0007):** `projetarLocalNoFuso(data, "HH:mm",
  tz)` e `intervalosSobrepoem(aIni, aFim, bIni, bFim)` vivem em `motor/tempo.ts`. A 0003, ao
  implementar o guard real `AGENDAMENTO_AFETADO`, reusa `projetarLocalNoFuso` para materializar
  a reserva marcada e checá-la contra o expediente alterado — **uma** fonte de projeção.
- **Função pura `gerarSlots`:** recebe apenas dados já resolvidos (faixas efetivas por dia,
  duração, intervalo, `agora`, antecedências, `tz`, `Set` de feriados, lista de intervalos
  ocupados) e devolve `SlotsDoDia[]`. Sem Prisma, sem rede, sem relógio de parede → todos os
  casos de borda são unit tests determinísticos.
- **Relógio injetável:** `interface Relogio { agora(): Date }` + `RelogioSistema`
  (token DI `"Relogio"`). Testes injetam um relógio fixo para antecedência determinística.
- **Feriados = referência global, sem `tenantId`.** Feriados nacionais são idênticos para
  todos os tenants; não são dado de tenant. Ficam em **cache em memória** (`Map<ano,
  Set<string>>`) dentro do `BrasilApiFeriadosProvider` (singleton no container) — **sem
  tabela, sem migration**. Isso evita a pergunta de isolamento (não há linha de tenant a
  vazar) e mantém a feature sem schema. Justificativa registrada na tabela de invariantes.
- **Passo e fim de turno:** início do próximo candidato = `inicio + duracao + intervalo`;
  slot válido sse `inicio + duracao ≤ fimFaixa`. O intervalo **após** o último slot **não**
  precisa caber (é separação entre atendimentos, não margem final).
- **Sobreposição semiaberta `[inicio, fim)`:** bloqueio/ocupado que começa exatamente no fim
  de um slot não conflita; que termina exatamente no início do slot não conflita.
- **Recorte da janela:** `de' = max(de, hojeNoFuso)`; `ate' = min(ate, dataDe(agora +
  antMaxDias))`. Largura máxima da janela validada no contrato/servidor (≤ 62 dias) contra
  cálculo desproporcional.
- **Modo de falha dos feriados: fail-open** (dia tratado como não-feriado quando a fonte
  falha e não há cache), com log de aviso. Decisão exposta ao gate (alternativa fail-closed).
- **Expediente efetivo:** `ResolverExpedienteEfetivoService` lê `profissional.segueExpedienteGeral`;
  `true` → faixas `where { tenantId, profissionalId: null }`; `false` → `where { tenantId,
  profissionalId }`. Sempre com `tenantId` (mesma armadilha do geral apontada na 0007 —
  `plan.md:129`).

### Refinamentos travados no gate (2026-07-10) — ajustes C1–C3 + prof×serviço

- **C1 (mapeamento do dia):** `diaSemanaNoFuso` usa `array[dt.weekday % 7]` com
  `DIAS = ["domingo","segunda","terca","quarta","quinta","sexta","sabado"]` — luxon
  `weekday` é 1=segunda..7=domingo; `% 7` leva domingo(7)→0. Coberto por teste.
- **C2 (config pode não existir):** `CalcularSlotsService` obtém a config via
  `ObterConfigService` (que já faz `?? AgendamentoConfigInput.parse({})` —
  `ObterConfigService.ts:19`), nunca `findUnique` cru. Tenant sem config usa os defaults.
- **C3 (offset do fuso na saída):** o motor **devolve strings ISO** já formatadas **no
  fuso do tenant** (luxon `DateTime.toISO()` → offset `-03:00`, nunca `...Z`). `projetar…`
  retorna um `DateTime` luxon internamente; a fronteira do slot serializa com `toISO()`.
  Assim a saída carrega o fuso que o assinante configurou, sempre.
- **Prof×serviço:** `CalcularSlotsService` valida o par contra `ProfissionalServico`
  (`findFirst({ where: { tenantId, profissionalId, servicoId } })`); par inválido → resposta
  vazia (`{ timezone, dias: [] }`), sem gerar slots.
- **Modo de falha dos feriados:** **fail-open** (confirmado no gate).

## Mudanças no contrato (@aurea/contracts)

Em `packages/contracts/src/modules/agendamento/index.ts` (seção nova "Motor de slots"):

- `DataISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)` — dia civil no fuso do tenant.
- `ConsultarSlotsQuery = z.object({ profissionalId: uuid, servicoId: uuid, de: DataISO,
  ate: DataISO }).refine(ate ≥ de)`. (Coerção de query string → objeto no handler.)
- `Slot = z.object({ inicio: z.string().datetime({ offset: true }), fim: z.string().datetime({ offset: true }) })`.
- `SlotsDoDia = z.object({ dia: DataISO, slots: z.array(Slot) })`.
- `ConsultarSlotsResponse = z.object({ timezone: z.string(), dias: z.array(SlotsDoDia) })`.

Re-export já é global (o índice do módulo é reexportado em `src/index.ts`). Buildar
`@aurea/contracts` antes da api.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Endpoint privado: `tenantId` de `req.tenant` (do usuário). `profissionalId`/`servicoId` da query **validados** por `findFirst({ id, tenantId })` antes do cálculo. Toda leitura (`config`, `servico`, `profissional`, `disponibilidadeSemanal`, `bloqueio`) tem `tenantId` no `where`; expediente efetivo e bloqueios usam `{ tenantId, profissionalId: id \| null }` — nunca só `profissionalId`. Feriados são referência global sem `tenantId` (não há dado de tenant a vazar). | `withTenant.ts:18` (tenant do usuário); `routes.ts:43-47` (cadeia priv.); padrão de posse `ListarDisponibilidadeService.ts:17`; armadilha do `deleteMany` sem tenantId documentada em 0007 `plan.md:129` |
| Entitlement | Rota `GET /slots` entra sob o mesmo `agendamentoRoutes.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))`. | `routes.ts:43-47`; `ensureEntitlement.ts:22` |
| Superfície pública endurecida | **N/A nesta feature:** só rota privada. Nenhuma `public/*`. A leitura pública de slots nasce na **0003** com rate-limit/validação/anti-abuso. `apps/agendar` intocado. | Decisão da spec (Superfície); `routes.ts` só privadas |

Ordem de middlewares (herdada): `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`.

## Verificação de premissas

| Premissa | Status | Evidência / ação |
|----------|--------|------------------|
| Expediente efetivo é resolúvel dos dados existentes (flag + faixas) | ✅ | `schema.prisma` `Profissional.segueExpedienteGeral`; faixas `profissionalId null\|id` (`ObterExpedienteGeralService.ts:15`) |
| Bloqueios têm instantes reais (DateTime) para sobrepor | ✅ | `schema.prisma` `Bloqueio.inicio/fim DateTime`; `bloqueioSelect` (`selects.ts:52`) |
| `intervalo entre atendimentos` = buffer do serviço com fallback na config | ✅ | `Servico.bufferMin?` + `AgendamentoConfig.bufferPadraoMin` (`schema.prisma`); `intervalo = bufferMin ?? bufferPadraoMin` |
| Config traz fuso e antecedências mín/máx | ✅ | `AgendamentoConfig` (`configSelect` em `selects.ts:60`) |
| Padrão de testes permite mockar Prisma/serviços sem DB | ✅ | `expediente.spec.ts:20` (Prisma via `vi.fn()`) |
| `withTenant` resolve tenant do usuário na privada | ✅ | `withTenant.ts:18` |
| Biblioteca de fuso/DST disponível na api | ❌ **AÇÃO** | luxon **não** está instalada (só `express-rate-limit`, `zod` no `package.json`). Ação: `pnpm --filter @aurea/api add luxon && add -D @types/luxon`. |
| Cliente HTTP para BrasilAPI | ✅ (nativo) | `fetch` global do Node ≥18. Atrás de `FeriadosProvider` para teste com fake; sem dep nova. |
| Entidade de agendamento/reserva p/ descontar horários marcados | ❌ (esperado) | Não existe (chega na 0003). `ReservasOcupadasProvider` **no-op** hoje, espelhando o guard no-op da 0007 (`VerificarAgendamentosAfetadosService.ts:20`). |

> As premissas ❌ são **tratadas**, não ignoradas: luxon vira tarefa explícita de setup;
> o desconto de reservas fica atrás de um provider no-op documentado (ligado na 0003).

## Arquivos por app (criar/alterar)

### contracts (@aurea/contracts)
- **alterar** `packages/contracts/src/modules/agendamento/index.ts` — `DataISO`,
  `ConsultarSlotsQuery`, `Slot`, `SlotsDoDia`, `ConsultarSlotsResponse`.

### api (apps/api)
- **dep** — adicionar `luxon` + `@types/luxon`.
- **criar** `src/modules/agendamento/motor/tempo.ts` — `projetarLocalNoFuso(dataISO,
  "HH:mm", tz): Date`, `diaSemanaNoFuso(dataISO, tz): DiaSemana`, `hojeNoFuso(agora, tz)`,
  `intervalosSobrepoem(aIni,aFim,bIni,bFim): boolean` (semiaberto). Usa luxon internamente.
- **criar** `src/modules/agendamento/motor/gerarSlots.ts` — **função pura** `gerarSlots(entrada):
  SlotsDoDia[]` (sem IO). Entrada: `{ janela:{de,ate}, tz, agora, antMinHoras, antMaxDias,
  duracaoMin, intervaloMin, atendeFeriados, feriados:Set, faixasPorDia, bloqueios:[{ini,fim}],
  ocupados:[{ini,fim}] }`.
- **criar** `src/modules/agendamento/motor/Relogio.ts` — `interface Relogio { agora(): Date }`
  + `RelogioSistema`; token `"Relogio"`.
- **criar** `src/modules/agendamento/services/slots/ResolverExpedienteEfetivoService.ts` —
  faixas efetivas por profissional (geral | específico), sempre com `tenantId`.
- **criar** `src/modules/agendamento/services/slots/CalcularSlotsService.ts` — orquestra:
  posse profissional+serviço, config, expediente efetivo, bloqueios aplicáveis, feriados,
  ocupados; chama `gerarSlots`; devolve `ConsultarSlotsResponse` (com `timezone`).
- **criar** `src/modules/agendamento/services/feriados/FeriadosProvider.ts` (interface
  `{ doAno(ano): Promise<Set<string>> }`) + `BrasilApiFeriadosProvider.ts` (fetch
  `https://brasilapi.com.br/api/feriados/v1/{ano}`, cache `Map<ano,Set>`, fail-open + log).
  Token DI `"FeriadosProvider"`.
- **criar** `src/modules/agendamento/services/slots/ReservasOcupadasProvider.ts` (interface
  `{ ocupados(ctx): Promise<{ini:Date;fim:Date}[]> }`) + impl **no-op** (retorna `[]`);
  token DI `"ReservasOcupadasProvider"`. Comentário apontando a 0003 (espelha o guard no-op).
- **alterar** `src/modules/agendamento/routes.ts` — `GET /slots` (parse
  `ConsultarSlotsQuery` do `req.query`, resolve `CalcularSlotsService`, responde).
- **alterar** `src/container.ts` — registrar `"Relogio"`, `"FeriadosProvider"`,
  `"ReservasOcupadasProvider"` (instâncias/singletons).
- **criar** testes:
  - `src/modules/agendamento/motor.spec.ts` — função pura, todos os casos de borda:
    turnos múltiplos, slot cruzando fim de turno, sobreposição com bloqueio (semiaberto),
    feriado (pula) × `atendeFeriadosNacionais`, antecedência mín e máx, DST (spring-forward
    e fall-back num fuso com DST), passo `duracao+intervalo`, `bufferMin ?? bufferPadrao`.
  - `src/modules/agendamento/slots.spec.ts` — `CalcularSlotsService` com Prisma/provedores
    mockados: **isolamento** (where sempre com `tenantId`; profissional/serviço de outro
    tenant → 404), **entitlement** (via rota), resolução geral × específico, recorte da
    janela ao horizonte, `ReservasOcupadasProvider` no-op não altera resultado.

### painel / agendar
- Nenhum.

## Ordem de execução

1. **contracts** — DTOs de slots; `pnpm --filter @aurea/contracts build`.
2. **api** — (a) add luxon; (b) `motor/tempo.ts` + `gerarSlots.ts` + `Relogio.ts`;
   (c) providers (feriados, reservas no-op) + resolver; (d) `CalcularSlotsService`;
   (e) rota + container; (f) testes (motor puro primeiro, depois serviço).

Sem migration (feature sem schema). Buildar contracts antes da api.

## Riscos / rollback

- **luxon (dep nova):** confinada ao `motor/`. Rollback = remover a dep e os arquivos do
  motor; nada mais depende dela. Alternativa nativa fica documentada mas não recomendada.
- **BrasilAPI indisponível:** mitigado por cache + fail-open + log; testes usam
  `FeriadosProvider` fake (sem rede). Alternativa fail-closed exposta ao gate.
- **DST / hora local inexistente (gap):** se `projetarLocalNoFuso` cair num gap
  (`DateTime.isValid=false`), a política é **avançar** para o instante válido seguinte
  (luxon já normaliza) e o teste fixa esse comportamento; documentar no `tempo.ts`.
- **Abuso/perf no privado:** janela recortada ao horizonte + largura ≤ 62 dias na
  validação; o cálculo é O(dias × faixas × slots) e limitado.
- **Confusão futura "por que o motor não desconta reservas?":** mitigado pelo
  `ReservasOcupadasProvider` **nomeado** + comentário/TODO apontando a 0003, e um teste que
  fixa o no-op — mesmo remédio contra dívida silenciosa que a 0007 usou no guard.
- **Reuso na 0003:** `motor/tempo.ts` e `CalcularSlotsService` são os pontos que a 0003
  consome (rota pública + guard real). Mantê-los livres de dependência de `req`/Express.
