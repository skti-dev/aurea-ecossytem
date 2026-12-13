import type { OrigemDoPedido } from "./desligamento";

/** A única mensagem que o runner de dev manda ao filho (`scripts/dev-servidor.mjs`). */
export const MENSAGEM_DESLIGAR = "aurea:desligar";

/** Posta pelo runner de dev no ambiente do filho. Sem ela, o IPC não é ouvido. */
export const FLAG_RUNNER_DEV = "AUREA_RUNNER_DEV";

const SINAIS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;

export interface Processo {
  on(evento: string, ouvinte: (...args: unknown[]) => void): unknown;
}

/**
 * O ÚNICO lugar de `src/` que escuta o processo (core/0024, D8) — o `desligamento.gate.spec.ts` trava. O
 * `server.ts` chama uma vez, passando `process` e `process.env`.
 *
 * - `SIGTERM` (deploy, orquestrador), `SIGINT` (Ctrl+C) e `SIGHUP` (fechar a janela do console no Windows, com
 *   ~5 s de folga) são pedidos de origem `sinal`. Ao registrar `SIGINT` o Node deixa de sair sozinho: o segundo
 *   Ctrl+C chega aqui como segundo sinal e força a saída.
 * - **Só com `AUREA_RUNNER_DEV=1`**: a mensagem `{ tipo: "aurea:desligar" }` (restart do runner de dev) e o
 *   `disconnect` do canal (em POSIX, o runner morreu sem pedir — o filho órfão seguraria a porta). A flag, e não
 *   `typeof process.send`: o canal IPC existe também sob PM2, `cluster` e alguns PaaS, e lá um `disconnect` do
 *   daemon derrubaria todas as instâncias (G1).
 *
 * Por que importa no dev: no Windows, `kill("SIGTERM")` do pai é `TerminateProcess` — o filho morre sem rodar
 * ouvinte nenhum. O pedido por IPC é o único jeito de o restart do dev esperar o job ativo.
 */
export function escutarPedidosDeDesligamento(
  processo: Processo,
  ambiente: Record<string, string | undefined>,
  pedir: (motivo: string, origem: OrigemDoPedido) => void
): void {
  for (const sinal of SINAIS) {
    processo.on(sinal, () => pedir(sinal, "sinal"));
  }

  if (ambiente[FLAG_RUNNER_DEV] !== "1") return;

  processo.on("message", (mensagem: unknown) => {
    if (
      typeof mensagem === "object" &&
      mensagem !== null &&
      (mensagem as { tipo?: unknown }).tipo === MENSAGEM_DESLIGAR
    ) {
      pedir("pedido do runner de dev", "ipc");
    }
  });
  processo.on("disconnect", () => pedir("runner de dev fechou o canal", "ipc"));
}
