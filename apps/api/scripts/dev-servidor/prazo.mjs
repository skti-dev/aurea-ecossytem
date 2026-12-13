import { existsSync, readFileSync } from "node:fs";
import dotenv from "dotenv";

/** O padrão do `DESLIGAMENTO_PRAZO_MS` da api (`src/env.ts`). */
export const PRAZO_PADRAO_MS = 8_000;

/**
 * O prazo de desligamento que a API vai usar, lido do MESMO lugar que ela lê (core/0024, CR-B5): o ambiente vence,
 * depois o `.env` (o `dotenv/config` não sobrescreve variável já definida), depois o padrão. Sem isso, um prazo
 * maior no `.env` faria o runner matar a api antes de ela terminar.
 *
 * @param {{ ambiente: Record<string, string | undefined>, caminhoDoEnv: string }} d
 */
export function lerPrazo({ ambiente, caminhoDoEnv }) {
  const doAmbiente = Number(ambiente.DESLIGAMENTO_PRAZO_MS);
  if (Number.isFinite(doAmbiente) && doAmbiente > 0) return doAmbiente;

  if (existsSync(caminhoDoEnv)) {
    const doArquivo = Number(dotenv.parse(readFileSync(caminhoDoEnv)).DESLIGAMENTO_PRAZO_MS);
    if (Number.isFinite(doArquivo) && doArquivo > 0) return doArquivo;
  }
  return PRAZO_PADRAO_MS;
}
