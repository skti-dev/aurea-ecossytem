# Tarefas — [0033] Travas de negócio sob salto de relógio do Redis

> Branch `fix/0033-travas-sob-salto-de-relogio`, saindo de `staging`.
> Rodada 2 — após `spec-critique` (NO-GO ⇒ CR1–CR10) e `invariantes-guard` (GO com ajustes ⇒ A1–A3).

## contracts (@aurea/contracts)
- (nada)

## api
- [x] T0 criar a branch `fix/0033-travas-sob-salto-de-relogio` a partir de `staging`.
- [x] T1 `HoldStore.liberar(): Promise<boolean>` (interface + `RedisHoldStore` `Number(r) === 1` + `HoldStoreMemoria`
  `true` só se vivo e do segredo); `contadores.spec.ts` com 1/0 no Redis e dono/outro/vencido na memória — aceite: CA6;
  typecheck verde com os chamadores intocados — invariante: nenhuma (infra; chaves inalteradas)
- [x] T2 `shared/infra/contadores/comTrava.ts`: `TRAVA_DE_NEGOCIO` (120 000 / 30 000 / 10 ticks), `ResultadoTrava<T>`,
  `comTrava(holds, { rotulo, chaves }, corpo)` conforme o fluxo do plano (chaves deduplicadas e ordenadas, flag `encerrado`,
  fail-closed, tick sem sobrepor, `unref`, teto por ticks, aviso único por chave, `finally` sem esperar tick em voo,
  `liberar` engolido com aviso, erro do corpo repassado). Imports: só `crypto` e o tipo `HoldStore`; avisos só com
  rótulo, chave e `(erro as Error).message` — aceite: typecheck; `cobranca.gate.spec.ts` verde sem mudar as listas (A3)
  — invariante: superfície (fail-closed mantido)
- [x] T3 `comTrava.spec.ts` sem Redis (`HoldStoreMemoria` + `vi.useFakeTimers()`, `afterEach(useRealTimers)`,
  `console.warn` espionado; salto = `vi.setSystemTime(Date.now() + n)`, renovação = `advanceTimersByTimeAsync`; o corpo
  aguarda uma Promise resolvida pelo teste):
  - C1 coerência (CA2), com `SALTO_OBSERVADO_MS = 31_000` local;
  - C2 segura → roda → solta (chave ausente); C3 ocupada ⇒ `{ ok: false }`, corpo não roda, chave alheia intacta;
    C4 duas chaves, a 2ª ocupada ⇒ a 1ª solta; C5 ordem de tomada ordenada e chave repetida deduplicada (CR9);
  - C6 corpo curto (< 30 s) não chama `prolongar`;
  - C7 corpo de **4 min 30 s** com saltos de 31 s (inclusive 1 ms antes de um tick) ⇒ dono intacto até o fim, outro
    `tentarSegurar` falha em todo o trecho, nenhum aviso (CA3);
  - C8 salto de 95 s ⇒ 1 aviso "perdida" (não repetido no `liberar`), o corpo termina, a chave de quem entrou depois
    sobrevive ao `finally` (CA4);
  - C9 corpo de **8 min** ⇒ 10 `prolongar` (o último aos 300 s), aviso do teto exatamente aos 330 s, e outro chamador
    consegue a trava aos 420 s, antes de o corpo terminar (CA4b);
  - C9b duas chaves e `finally` com um tick em voo no meio do laço ⇒ nenhum `prolongar` depois do `encerrado`, nenhum
    aviso falso (R2-2);
  - C10 `tentarSegurar` rejeita ⇒ rejeita, corpo não roda, a já tomada é solta; C11 `prolongar` rejeita ⇒ aviso, corpo
    segue, próximo tick tenta; `liberar` rejeita ⇒ aviso, valor devolvido;
  - C12 corpo lança ⇒ solta e repassa; `vi.getTimerCount() === 0` depois de todo caso;
  - C13 avisos contêm `[trava:<rótulo>]` e a chave, e **não** contêm o segredo (CA9; segredo capturado espiando o
    `tentarSegurar`).
  — aceite: verde
- [x] T4 `travaPagamento.ts` sobre o `comTrava` (rótulo `pagamento`, docstring citando a 0033); `constantes.ts` sem
  `TRAVA_PAGAMENTO_MS` e com o comentário novo dos timeouts (limitam a espera dos outros; pior caso do job ~60 s);
  `ReconciliarPagamentosService.spec.ts:257` com `TRAVA_DE_NEGOCIO.duracaoMs` — aceite: specs do pagamento verdes sem
  outra mudança (CA7) — invariante: isolamento (escritas seguem no escritor único)
- [x] T5 `travaPagamento.spec.ts`: corpo de **4 min** (> TTL) e salto de 31 s aos 100 s ⇒ uma 2ª
  `comTravaDoPagamento` no mesmo pagamento recebe `{ ok: false }` aos 3 min 50 s (CA11); não reentrante (2ª chamada de
  dentro ⇒ `{ ok: false }`) — aceite: verde; desligando a renovação no código (prova manual da DoD), o primeiro caso cai (CR4)
- [x] T6 `FinalizarPagamentoService.ts` E3 conforme o plano (D2b: corpo = `horarioLivre` + `confirmarPago`, devolve
  `"confirmado" | "indisponivel" | "nao_gravou"`; `devolver`/`aposConfirmar`/releitura **fora**); sai `TRAVA_TARDIA_MS`.
  `FinalizarPagamentoService.spec.ts`: os casos tardios de hoje verdes **sem mudança** (livre ⇒ confirma; ocupado ⇒
  devolve + cancela; motor ocupado ⇒ devolve; count 0 duas vezes ⇒ `conflito`) + novos (CA10): chaves do horário já
  soltas quando o `devolver`/`aposConfirmar` roda; `confirmarPago` falso e depois verdadeiro ⇒ `pagamento_confirmado` —
  aceite: CA7, CA10 — invariante: isolamento (chaves com o tenant do pagamento)
- [x] T7 `ReagendarItemService.ts`: trava da reserva (`reagendar-reserva`) e do slot (`reagendar-horario`) com
  `comTrava`; saem `LOCK_TTL_MS` e `soltarReserva`; mesmos 409 (`RESERVA_EM_ALTERACAO`, `SLOT_EM_HOLD`).
  `reagendarItem.spec.ts`: `:523-536` passa a esperar o aviso `[trava:reagendar-reserva] … falha ao soltar`
  (`console.warn`), `:558-563` usa `TRAVA_DE_NEGOCIO.duracaoMs`; caso novo: erro ao soltar o slot depois do `update` ⇒
  reagendamento devolvido, sem 500 (CR10) — aceite: CA7 — invariante: isolamento (chave com o tenant da sessão)
- [x] T8 `travas.gate.spec.ts` (varre `src/` e `scripts/`, sem comentários, sem `.spec.`): `.tentarSegurar(` só em
  `comTrava.ts`, `CriarHoldService.ts`, `IniciarPagamentoService.ts`, `ProcessarNotificacaoService.ts`; nenhuma
  ocorrência de `TRAVA_PAGAMENTO_MS|TRAVA_TARDIA_MS|LOCK_TTL_MS` — aceite: CA1, CA8; quebra se uma trava nova nascer
  fora do helper
- [x] T9 `apps/api/CLAUDE.md`: trava de negócio é `comTrava` (nunca `tentarSegurar` direto); o corpo só decide (D2b);
  por quê (salto de relógio, 0033)

## docs
- [x] T10 `roadmap.md`: #162 ▶ spec `agendamento/0033`; seção **AP** com #165–#168 (#165 inclui o CR5; conferir
  branches abertas antes de numerar); `glossario.md`: "trava de negócio (renovada)"; conferir `invariantes.md` (nada
  muda)
- [x] T11 memória `seabratech-bullmq-missing-lock-relogio.md`: travas de negócio cobertas pela 0033; aviso
  `[trava:<rótulo>]` = salto > 90 s, event loop parado, corpo > ~5 min ou Redis fora

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde
- [x] Prova de que os testes pegam a regressão: com a renovação desligada, C7 e T5 caem; com o E3 migrado sem a D2b,
  o "count 0 duas vezes ⇒ conflito" cai
- [x] Fluxo manual (Augusto): pagar uma reserva no dev (webhook + tela de retorno) e reagendar pelo painel; nenhum
  `[trava:…]` nos saltos de relógio do dia

## Notas de implementação (2026-10-05)

- api: **1946 testes verdes (118 arquivos)**; typecheck e lint limpos. Novos: `comTrava.spec.ts` (14),
  `travaPagamento.spec.ts` (3), `travas.gate.spec.ts` (3), `contadores.spec.ts` +5 (`liberar`),
  `FinalizarPagamentoService.spec.ts` +3 (7d, 7e, tardio falso→verdadeiro), `reagendarItem.spec.ts` +1 (soltar o
  horário sem 500). Os casos tardios de antes passaram **sem mudança**.
- Prova de que os testes pegam a regressão (mutações temporárias, revertidas):
  - renovação desligada (`renovacoesMaximas: 0`) ⇒ caem C1, C7, C8, C9, C9b, C11 e o T5;
  - sem a checagem de `encerrado` no tick ⇒ cai o C9b;
  - E3 migrado sem a D2b (ações dentro do corpo) ⇒ caem 4, incluindo "tardio com count 0 duas vezes ⇒ conflito".
- `reagendarItem.spec.ts`: o erro ao soltar a trava da reserva agora é `console.warn` com o rótulo (antes
  `console.error`); o prazo esperado é `TRAVA_DE_NEGOCIO.duracaoMs`.
- Fluxo manual feito pelo Augusto no browser em 2026-10-05.
