# Tarefas — [0023] Trava mais longa nos workers do BullMQ

> Branch `feat/0023-trava-longa-nos-workers-bullmq`, saindo de `staging`.
> Rodada 2 — após `spec-critique` (GO com ajustes) e `invariantes-guard` (GO).

## contracts (@aurea/contracts)
- (nada)

## api
- [x] T1 `shared/infra/redis/workerBullMq.ts`: `TRAVA_DOS_WORKERS` (120 000 / 30 000 / 30 000 / 2), `PIOR_RETOMADA_MS`, `opcoesDoWorker`, `vigiarWorker` (filtro por prefixo exato de `could not renew lock`/`Missing lock`/`Lock mismatch`/`Missing key` sobre o `vigiarErrosRedis`, `lockRenewalFailed`, `stalled` com "e vai falhar" se `deferredFailure`, contexto por `Job.fromId` best-effort) — aceite: typecheck verde — invariante: nenhuma (só log; tenant só no texto)
- [x] T2 `workerBullMq.spec.ts` (W1–W5, V1–V8) — aceite: verde; sem Redis
- [x] T3 notificações: `opcoesDoWorker({ connection, concurrency: 5 })`, `vigiarWorker(..., descreverNotificacao)`, `descreverNotificacao` exportada — aceite: K1, K4, K5
- [x] T4 pagamentos e reconciliação de assinaturas: `opcoesDoWorker({ connection, concurrency: 1 })`, `vigiarWorker(worker, rótulo)`; `Queue` intocada — aceite: K2, K3, K4
- [x] T5 `workers.spec.ts` (K1–K5): `reflect-metadata`; `bullmq`, `conexaoRedis` e `StripeClient` mockados com `importOriginal`; retorno de cada `iniciarWorker*` afirmado como o Worker falso (não `null`)
- [x] T6 `workers.gate.spec.ts` (varre `src/` e `scripts/`): lista nomeada de 3 arquivos com `new Worker`, cada um com `opcoesDoWorker(` e `vigiarWorker(`, sem número de trava literal — aceite: verde; quebra se um 4º worker nascer fora do padrão
- [x] T7 `ProcessarNotificacaoService.ts`: `export const MARCA_ENVIADO_MS` + comentário citando a 0023; `notificacoes/travaEMarca.spec.ts` (W6) — aceite: verde; shared não importa módulo

## docs
- [x] T8 `roadmap.md` (#156 ▶ spec `core/0023`; seção AN com #161 e #162, conferindo branches abertas), `glossario.md` (trava do job / stall), conferir `invariantes.md`
- [x] T9 memória `seabratech-bullmq-missing-lock-relogio.md` atualizada com a mitigação

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual (Augusto): api no dev com Redis; reserva confirmada ⇒ 1 e-mail; nenhum `Missing lock` nos saltos de relógio do dia

## Notas de implementação (2026-10-05)

- api: 1866 testes verdes (109 arquivos), incluindo `workerBullMq.spec.ts` (16), `workers.spec.ts` (5),
  `workers.gate.spec.ts` (5) e `travaEMarca.spec.ts` (1). Typecheck e lint limpos.
- Prova de que os testes pegam a regressão: com o worker de pagamentos sem `opcoesDoWorker`, caem o gate e o K2.
- O `workers.spec.ts` pegou o verde falso do CR3 na primeira execução: o `restoreAllMocks` apagava o
  `mockResolvedValue` do `aguardarRedis` e os repetíveis devolviam `null` com "NÃO SUBIU". Implementação agora no
  próprio `vi.fn`.
- Memória `seabratech-bullmq-missing-lock-relogio.md` atualizada.
