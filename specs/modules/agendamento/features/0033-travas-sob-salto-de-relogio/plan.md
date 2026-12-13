# Plano — [0033] Travas de negócio sob salto de relógio do Redis

> Rodada 2 — incorpora `critique.md` (NO-GO: CR1–CR10) e `invariantes-guard.md` (GO com ajustes: A1–A3). Sem contrato, sem rota, sem migration. Ordem: `shared/infra/contadores` → agendamento → docs.

## Design técnico

### Fluxo do `comTrava`

```
comTrava(holds, { rotulo, chaves }, corpo)
  segredo = randomUUID()
  para cada chave (deduplicada e ordenada):  tentarSegurar(chave, segredo, duracaoMs)
      false  → liberar as tomadas → { ok: false }        (corpo não roda)
      lança  → liberar as tomadas (best-effort) → rejeita (fail-closed)
  timer = setInterval(renovarACadaMs).unref()
      tick (sem sobrepor; nada se `encerrado`): já renovou renovacoesMaximas vezes? → aviso (1×), para o timer
                           senão prolongar(chave, segredo, duracaoMs) para cada chave
          false → aviso "perdida" (1× por chave)     lança → aviso "falha ao renovar"
  try   valor = await corpo()
  finally
      encerrado = true; clearInterval(timer)   (não espera tick em voo — CR8)
      para cada chave: liberar(chave, segredo)
          false (e não avisada) → aviso "já não era deste processo"
          lança → aviso "falha ao soltar"   (desfecho mantido)
  → { ok: true, valor }   (ou repassa o erro do corpo)
```

### Pontos de design

- **Constante e helper num arquivo só** (`shared/infra/contadores/comTrava.ts`): `TRAVA_DE_NEGOCIO`
  `{ duracaoMs: 120_000, renovarACadaMs: 30_000, renovacoesMaximas: 10 } as const`, a função `comTrava` e o tipo de
  retorno `ResultadoTrava<T>`. Imports: só `crypto` e o **tipo** `HoldStore` (A3) — o shared não importa módulo e o
  `cobranca.gate.spec.ts` não ganha aresta.
- **Tolerância real.** O `setInterval` dispara a cada 30 s (+ atraso do event loop); cada tick devolve o prazo a 120 s.
  A menor sobra antes de um tick é 90 s. Um salto ≤ 90 s nunca derruba a trava de um processo vivo.
- **Tick sem sobreposição:** uma flag `renovando`; tick que encontra o anterior em voo é pulado (e não conta para o
  teto). O `finally` **não** espera o tick em voo (CR8): os comandos seguem em ordem pela mesma conexão, e um
  `prolongar` atrasado depois do `del` não recria nada (o compare falha com a chave apagada).
- **`encerrado`** (R2-2): ligado no `finally` antes de soltar; o tick confere antes de **cada** `prolongar` — um tick no
  meio do laço de várias chaves não renova (nem avisa "perdida") depois do `liberar`.
- **Teto por contagem de ticks** (CR2): os ticks 1–10 renovam (o último aos 300 s), o 11º (330 s) avisa e para; a chave
  vence aos 420 s (R2-1), não por relógio: `Date.now` é o que o teste adianta para simular o salto, e o
  `performance.now` não é falsificado pelo Vitest 2.1 por padrão.
- **Avisos** com `(erro as Error).message`, nunca o objeto do erro (o do ioredis carrega `command.args`, com o
  segredo — A2).
- **Aviso único por chave:** um `Set` de chaves já avisadas; o `liberar` falso só avisa se a perda não foi vista no
  tick.
- **`liberar: Promise<boolean>`** no `HoldStore`. Redis: `Number(r) === 1` do script de compare-and-delete (que já
  devolve 1/0). Memória: `true` se o segredo conferia e a entrada estava viva (expirada ⇒ `false`, alinhado ao Redis,
  onde a chave expirada já não existe). Chamadores que ignoram o retorno não mudam.
- **`comTravaDoPagamento`** vira um invólucro: `comTrava(holds, { rotulo: "pagamento", chaves: [\`pagamento:${id}\`] }, corpo)`.
  Mesma assinatura e mesmo retorno; os 5 chamadores não mudam.
- **E3 (Finalizar) — o corpo só decide (spec D2b; CR1, A1, CR6).** Hoje o `devolver`, o `aposConfirmar` e a
  releitura são `return <promessa>` sem `await` no `try/finally` e rodam **depois** de soltar. O `comTrava` aguarda o
  corpo; por isso eles saem do corpo:
  ```ts
  const r = await comTrava(this.holds, { rotulo: "horario-tardio", chaves }, async () => {
    if (!(await this.horarioLivre(tenantId, reserva.itens))) return "indisponivel" as const;
    const ok = await this.escritor.confirmarPago({ ...dadosConfirmacao, tardio: true });
    return ok ? ("confirmado" as const) : ("nao_gravou" as const);
  });
  if (!r.ok || r.valor === "indisponivel") return devolver("horario_indisponivel", { cancelarReserva: true, encerrar: true });
  if (r.valor === "confirmado") return this.aposConfirmar(tenantId, pagamento);
  return jaRelida ? this.conflito(sessao) : this.nucleo(entrada, true);
  ```
  A releitura não esbarra nas próprias chaves (já soltas), e o reembolso do `devolver` não prende os horários. O
  `gerarTokenOpaco()` do segredo sai (o helper gera o dele).
- **Reagendar:** a trava da reserva vira `comTrava(…, { rotulo: "reagendar-reserva", chaves: [chaveReserva] }, () => this.moverItem(entrada))`;
  `!r.ok` ⇒ o mesmo 409 `RESERVA_EM_ALTERACAO`. O `soltarReserva` sai (o helper já engole e avisa o erro do
  `liberar`, a mesma regra). A trava do slot vira `comTrava(…, { rotulo: "reagendar-horario", chaves: [chave] }, () => update)`;
  `!r.ok` ⇒ 409 `SLOT_EM_HOLD`. Ordem fixa reserva → slot mantida. Erro ao soltar o slot depois do `update` deixa de
  virar 500 (CR10; declarado na spec D2).
- **`constantes.ts`:** sai `TRAVA_PAGAMENTO_MS`; o comentário dos `TIMEOUT_*` passa a dizer que eles limitam quanto
  tempo os outros esperam (a trava é renovada — `comTrava`, agendamento/0033), e cita o pior caso do job (~60 s).
- **Fake timers:** `vi.useFakeTimers()` falsifica `Date` e os timers. `vi.setSystemTime(Date.now() + 31_000)`
  adianta o relógio que o `HoldStoreMemoria` consulta **sem** disparar o `setInterval` — é o salto do Redis, isolado.
  `vi.advanceTimersByTimeAsync(30_000)` dispara a renovação.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência (arquivo:linha / decisão) |
|------------|------------------|-------------------------------------|
| Isolamento por tenant | Chaves inalteradas (`reagendar:<tenant>:<reserva>`, `hold:<tenant>:…` com o tenant da sessão/do pagamento; `pagamento:<id>` só depois de ler por `{ id, tenantId }`). A trava não lê nem grava linha; as escritas seguem no escritor único com `tenantId` | `ReagendarItemService.ts:62`, `conferirDonoDoHold.ts:10-12`, `FinalizarPagamentoService.ts:68-74`, `pagamentoWriters.gate.spec.ts` |
| Entitlement | Nenhuma rota nova nem alterada; os serviços seguem atrás dos mesmos portões; a exceção do webhook/job (invariantes §2) não muda | `cobranca.gate.spec.ts` intocado; D4 |
| Superfície pública | Sem rota. A trava segue fail-closed (ocupada ⇒ 409/503/pula; Redis fora ao segurar ⇒ rejeita). O que muda é só o tempo de bloqueio após um crash (D3), sempre fechado. Avisos sem dado pessoal (CA9) | spec D2, D3, D6 |

## Verificação de premissas

| Premissa | ✅/❌ | Evidência |
|---|---|---|
| `prolongar` é compare-and-PEXPIRE e devolve `boolean` | ✅ | `RedisHoldStore.ts:41-44, 61-63`; `HoldStoreMemoria.ts` `prolongar` |
| O script do `liberar` já devolve 1/0 (só falta propagar) | ✅ | `RedisHoldStore.ts:30-39` (`del` ⇒ 1, senão 0) |
| `HoldStore` só tem as duas implementações (nenhum fake ad hoc nos specs) | ✅ | grep `implements HoldStore` ⇒ só `RedisHoldStore` e `HoldStoreMemoria` |
| Os 5 chamadores da trava do pagamento só usam `comTravaDoPagamento` | ✅ | `FinalizarPagamentoService.ts:74`, `IniciarPagamentoService.ts:154`, `PagarNoLocalService.ts:106`, `ReconciliarPagamentosService.ts:154`, `CancelarReservaPainelService.ts:182` |
| `tentarSegurar(` direto só em: travaPagamento, Finalizar E3, Reagendar ×2, CriarHold, Iniciar (re-trava do hold), notificações ×2 | ✅ | grep da spec (inventário) |
| Os holds de 5 min/prolongado não abrem overbooking ao perder 31 s | ✅ | `ReservasOcupadasProvider.ts:61-75`; `ConfirmarReservaService.ts:74-118`; `Relogio.ts:12-15` |
| O `vi.useFakeTimers` controla o `Date.now()` do `HoldStoreMemoria` | ✅ | `contadores.spec.ts:97-107` (`advanceTimersByTime` vence a chave) |
| Os specs que pré-ocupam `pagamento:p1` com `60_000` seguem válidos com qualquer TTL; mudam só o `toHaveBeenCalledWith(…, 60_000)` do Reconciliar e os dois casos do reagendar (CR10) | ✅ | `ReconciliarPagamentosService.spec.ts:257`; `reagendarItem.spec.ts:523-536, 558-563` |
| Não há logger dedicado (padrão `console.warn` com prefixo `[área]`) | ✅ | `EnviarEmailService.ts:107-108`, `workerBullMq.ts:96` |

## Arquivos por app (criar/alterar)

### api
- **criar** `src/shared/infra/contadores/comTrava.ts` — `TRAVA_DE_NEGOCIO`, `comTrava`, `ResultadoTrava<T>`.
- **criar** `src/shared/infra/contadores/comTrava.spec.ts` — coerência e comportamento (C1–C13 das tasks).
- **criar** `src/shared/infra/contadores/travas.gate.spec.ts` — lista fechada de `.tentarSegurar(` em `src/` + `scripts/`
  e nenhum `TRAVA_PAGAMENTO_MS`/`TRAVA_TARDIA_MS`/`LOCK_TTL_MS`.
- **alterar** `src/shared/infra/contadores/HoldStore.ts`, `RedisHoldStore.ts`, `HoldStoreMemoria.ts` — `liberar: Promise<boolean>`.
- **alterar** `src/shared/infra/contadores/contadores.spec.ts` — `liberar` devolve `true`/`false` (Redis 1/0; memória).
- **alterar** `src/modules/agendamento/services/pagamentos/travaPagamento.ts` — sobre o `comTrava`.
- **alterar** `src/modules/agendamento/services/pagamentos/constantes.ts` — sai `TRAVA_PAGAMENTO_MS`; comentário dos timeouts.
- **alterar** `src/modules/agendamento/services/pagamentos/FinalizarPagamentoService.ts` — E3 com `comTrava`; sai `TRAVA_TARDIA_MS`.
- **alterar** `src/modules/agendamento/services/reservas/ReagendarItemService.ts` — as duas travas com `comTrava`; saem `LOCK_TTL_MS` e `soltarReserva`.
- **alterar** `src/modules/agendamento/services/pagamentos/ReconciliarPagamentosService.spec.ts` — `60_000` ⇒ `TRAVA_DE_NEGOCIO.duracaoMs`.
- **alterar** `reagendarItem.spec.ts` — `:523-536` (erro ao soltar a trava da reserva: `console.error` ⇒ o aviso
  `[trava:reagendar-reserva] … falha ao soltar` em `console.warn`) e `:558-563` (`30_000` ⇒ `TRAVA_DE_NEGOCIO.duracaoMs`) (CR10).
- **alterar** `FinalizarPagamentoService.spec.ts` — novos casos do E3 (CA10): ordem soltar → `devolver`; `confirmarPago`
  falso e depois verdadeiro ⇒ `pagamento_confirmado`. O caso "count 0 duas vezes ⇒ conflito" tem de seguir verde **sem**
  mudança.
- **criar** teste de chamador `travaPagamento.spec.ts` — corpo de 4 min (maior que o TTL), salto de 31 s aos 100 s:
  uma 2ª chamada no mesmo pagamento recebe `{ ok: false }` aos 3 min 50 s; com a renovação desligada, cai (CR4).
- **docs da api:** `apps/api/CLAUDE.md` — trava de negócio = `comTrava` (nunca `tentarSegurar` direto).

### painel / agendar / contracts
- nada.

### specs / memória
- `specs/system/roadmap.md` — #162 ▶ spec `agendamento/0033`; seção **AP** com #165–#168 (conferir branches abertas).
- `specs/system/glossario.md` — "trava de negócio (renovada)".
- memória `seabratech-bullmq-missing-lock-relogio.md` — a mitigação das travas de negócio.

## Ordem de execução

1. `HoldStore.liberar: boolean` (+ testes) — base.
2. `comTrava.ts` + `comTrava.spec.ts`.
3. `travaPagamento.ts` + `constantes.ts` + teste do chamador.
4. Finalizar E3; Reagendar.
5. Gate; ajustes nos specs existentes; suíte inteira.
6. Docs e memória.

## Riscos / rollback

- **Rollback:** reverter o merge; nada persiste (sem migration, sem chave nova no Redis — as chaves são as mesmas).
- Teste com fake timers que esquece `useRealTimers` contamina outros: `afterEach(() => vi.useRealTimers())`.
- Um corpo que **nunca** termina seguraria a trava renovada para sempre — por isso o teto de 10 ticks (~5 min): depois
  dele a trava some no TTL (pior bloqueio ~7 min, só no caso patológico). O timer `unref()` não segura o desligamento.
- Um `prolongar` pendurado (o ioredis do hold não tem `commandTimeout`) trava a renovação daquele corpo (a flag
  `renovando` fica de pé) e a chave some em ≤ 120 s, **sem** aviso no tick. O `liberar` falso no fim avisa. Aceito.
