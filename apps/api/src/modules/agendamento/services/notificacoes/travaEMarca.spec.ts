import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { PIOR_RETOMADA_MS, TRAVA_DOS_WORKERS } from "../../../../shared/infra/redis/workerBullMq";
import { MARCA_ENVIADO_MS } from "./ProcessarNotificacaoService";

/**
 * core/0023 × #157 — a trava maior não pode fazer a marca "já enviado" expirar antes de um reprocessamento
 * legítimo.
 *
 * A marca só protege "envio bem-sucedido seguido de reprocessamento": retentativa por FALHA libera a marca, então
 * o backoff não entra na conta. Reprocessar depois de sucesso só acontece por stall, e cada stall leva até
 * `PIOR_RETOMADA_MS` (trava + uma verificação). A chave usa `job.timestamp` (criação), que o stall não muda.
 *
 * Mora nas notificações (e não no shared) para a infra compartilhada não importar módulo.
 */
describe("[core/0023] trava dos workers × marca do #157", () => {
  it("W6 a pior janela de reprocessamento por stall cabe 100× no prazo da marca", () => {
    const piorJanela = TRAVA_DOS_WORKERS.maxStalledCount * PIOR_RETOMADA_MS;
    expect(piorJanela * 100).toBeLessThan(MARCA_ENVIADO_MS);
  });
});
