# spec-critique — [0023] Trava mais longa nos workers do BullMQ

- Data: 2026-10-05
- Leitor adversarial: api (único app afetado), independente de quem escreveu o plano
- **Veredito (rodada 1): GO com ajustes — confiança alta**
- **Rodada 2:** todos os ajustes incorporados em `spec.md`/`plan.md`/`tasks.md` ⇒ **GO**

## Dimensões

| Dimensão | Resultado |
|----------|-----------|
| Produto | Resolve: tolerância nominal de ~90 s contra o salto de 31 s; `maxStalledCount` 2 tira o "stalled more than allowable limit" do dev |
| Direção cross-app | Só api; nenhuma mudança em contracts. Rodada 1 tinha `shared` importando de `modules` no teste (CR5) — corrigido |
| Invariantes | Intocadas (ver `invariantes-guard.md`, GO nas três) |
| Padrões | PT-BR, gate no molde da casa; faltavam `reflect-metadata` (CR4) e `scripts/` no gate (CR6) — corrigidos |
| Escopo / tasks↔plano | Coerente; a ordem T2→T7 dependia de trás para frente (CR5) — corrigida |
| Riscos / rollback | Frase de rollback imprecisa (CR11) — corrigida |

## Achados

| # | Sev. | Achado | Evidência | Rodada 2 |
|---|------|--------|-----------|----------|
| CR1 | ajuste | A execução antiga também recebe `Lock mismatch` (B ainda rodando — o caso típico da rodada de pagamentos) e `Missing key` (job podado); o filtro só pegava `Missing lock` | `bullmq/dist/esm/classes/finished-errors.js:14-29`; `includes/removeLock.lua` (-6) | Filtro e V5 cobrem os três prefixos |
| CR2 | ajuste | Cada execução antiga gera **dois** erros (`moveToFinished` + `moveToDelayed`/`retryJob` do `handleFailed`) | `worker.js:566-577` | Documentado em D6 e R5; sem dedupe (aceito) |
| CR3 | ajuste | Mock de `conexaoRedis` sem `vigiarErrosRedis`; nos repetíveis o `try/catch` engoliria e daria verde falso (`null`) | `pagamentos/worker.ts:75`, `reconciliacao/worker.ts:131` | `importOriginal` em todos os mocks; retorno afirmado ≠ `null` |
| CR4 | ajuste | Falta `import "reflect-metadata"` (grafo com `@injectable`, vitest sem `setupFiles`) | `vitest.config.ts`; `notificacoes.spec.ts:1` | Incluído no T5 |
| CR5 | ajuste | W6 fazia `shared` importar de `modules/agendamento`; T2 dependia do T7 | plan rodada 1 | W6 movido para `notificacoes/travaEMarca.spec.ts` |
| CR6 | ajuste | Gate só varria `src/`; a casa varre `scripts/` também | `pagamentoWriters.gate.spec.ts:31` | CA4/T6 incluem `scripts/` |
| CR7 | ajuste | Tipo do erro do Stripe na corrida de reembolso não comprovado; o ramo `invalid_request_error` adota com `externo = true`, e o `reembolsoFalhouDepois` ignora externos | `ReembolsarSessaoService.ts:153-166`; `EscritorPagamentoReserva.ts:592` | Os dois ramos descritos; residual registrado. Sem dinheiro em dobro |
| CR8 | nota | Citações erradas (marca liberada em `:180-185`; finalização sob trava em `FinalizarPagamentoService.ts:74`) | — | Corrigidas |
| CR9 | nota | Tolerância real = 90 s menos latência/atraso do timer | `lock-manager.js:71` | Seção "Tolerância real" |
| CR10 | nota | Host recuando S segundos reduz a tolerância para ~90 − S; hibernar pode exceder | `lock-manager.js:71` (`Date.now()`) | Residual do dev registrado |
| CR11 | nota | No deploy, o job em voo fica com a trava do processo que morre | — | Rollback reescrito |
| CR12 | nota | "voltou à fila" engana quando o job vai falhar por `defa` | Lua `moveStalledJobsToWait-9.lua:96-98` | `stalled` diz "e vai falhar" com `deferredFailure` (V8) |

## Premissas

Todas ✅ após a rodada 2. As que estavam ❌ na rodada 1: "execução antiga só vê `Missing lock`" (CR1), "um
aviso por ocorrência" (CR2), "mocks como descritos" (CR3/CR4), "corrida dá `idempotency_error`" (CR7, agora
descrita pelos dois ramos). Nenhuma era de invariante; todas eram de observabilidade/teste.

Confirmadas pelo leitor: padrões do 6.1; cadência de renovação; `lockRenewalFailed` + `error` duplicado;
só job sem trava é movido; pior retomada `lockDuration + stalledInterval`; repetível de agendador nunca falha
por stall; `defa`; `Job.fromId` aceita `Worker` (`queue-base.d.ts:11`); stall e retentativa não mudam
`job.timestamp`; nenhuma devolução em dobro; só três `new Worker(` em `src` + `scripts`; numeração `core/0023`
e #161/#162 livres.
