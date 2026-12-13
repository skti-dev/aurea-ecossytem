import { Prisma } from "@prisma/client";

/**
 * Retentativas da rodada de reconciliação.
 *
 * Uma rodada que falha por causa passageira (Postgres ainda subindo, conexão derrubada) não pode
 * esperar o intervalo inteiro para rodar de novo — nem despejar no log o erro de várias linhas do
 * Prisma, com trecho de código e tudo. O BullMQ refaz o job com espera crescente; aqui mora o
 * cálculo e a linha que diz o que houve, qual tentativa foi e quando é a próxima.
 *
 * Refazer a rodada é seguro: é o mesmo trabalho que o agendamento repetível já faz a cada
 * intervalo, e as assinaturas já visitadas estão carimbadas.
 */
export const TENTATIVAS_POR_RODADA = 4;
export const ESPERA_INICIAL_MS = 15_000;

/** Espera antes da próxima tentativa, no mesmo cálculo do backoff `exponential` do BullMQ. */
export function esperaAposTentativa(tentativasFeitas: number): number {
  return ESPERA_INICIAL_MS * 2 ** (tentativasFeitas - 1);
}

const CODIGOS_BANCO_FORA = new Set(["P1001", "P1002", "P1017"]);

/** O banco não estava disponível (e não é erro de consulta/dado)? */
export function ehBancoIndisponivel(erro: unknown): boolean {
  if (erro instanceof Prisma.PrismaClientInitializationError) return true;
  if (
    erro instanceof Prisma.PrismaClientKnownRequestError &&
    CODIGOS_BANCO_FORA.has(erro.code)
  ) {
    return true;
  }
  const msg = erro instanceof Error ? erro.message : String(erro);
  return /database system is (starting up|shutting down|in recovery)|Can't reach database server|Server has closed the connection|ECONNREFUSED/i.test(
    msg
  );
}

/** Uma linha só: a última linha significativa da mensagem (o Prisma põe a causa no fim). */
export function resumirErro(erro: unknown): string {
  const msg = erro instanceof Error ? erro.message : String(erro);
  const linhas = msg
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const causa = linhas[linhas.length - 1] ?? "erro desconhecido";
  return ehBancoIndisponivel(erro) ? `banco indisponível (${causa})` : causa;
}

/** A linha de log de uma tentativa que falhou. */
export function linhaDeFalha(
  erro: unknown,
  tentativasFeitas: number,
  intervaloMin: number
): string {
  const quando = `tentativa ${tentativasFeitas}/${TENTATIVAS_POR_RODADA}`;
  if (tentativasFeitas < TENTATIVAS_POR_RODADA) {
    const s = Math.round(esperaAposTentativa(tentativasFeitas) / 1000);
    return `[reconciliacao] rodada falhou (${quando}): ${resumirErro(erro)} — nova tentativa em ${s}s.`;
  }
  return (
    `[reconciliacao] ⚠️  rodada DESISTIU (${quando}): ${resumirErro(erro)}. ` +
    `Próxima rodada no intervalo normal (${intervaloMin} min); à mão: pnpm --filter @aurea/api reconciliar`
  );
}
