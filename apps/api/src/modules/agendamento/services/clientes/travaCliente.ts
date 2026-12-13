import { createHash } from "crypto";
import type { ChaveCliente } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { comTrava } from "../../../../shared/infra/contadores/comTrava";

/**
 * Trava curta POR CLIENTE (agendamento/0046, M2 da crítica). Serializa o que muda QUEM o cliente é ou o que ele tem: a
 * criação de uma anotação (0045), a eliminação dos dados (0046) e, desde a 0048, juntar e separar clientes. Sem ela,
 * uma nota salva durante a eliminação nasceria com a chave em claro e sobreviveria, e um contato juntado no meio de uma
 * eliminação escaparia dela.
 *
 * 0048 (A1 da crítica): mora em `services/clientes/` (neutra) — as anotações, a eliminação e a junção importam daqui,
 * sem que a junção precise importar a pasta das anotações (fechada pelo `anotacoes.gate`).
 *
 * A chave do Redis leva o `tenantId` e um sha256 da chave do cliente — **nunca** o e-mail ou o telefone em claro (a
 * chave da trava aparece no aviso do `comTrava`). Quem trava passa a chave PRINCIPAL do grupo (0048, D5).
 *
 * Ocupada ⇒ `409 CLIENTE_EM_ALTERACAO`, sem rodar o corpo. Redis fora ao segurar ⇒ o erro sobe (fail-closed, como
 * toda trava da 0033). Várias chaves: o `comTrava` deduplica e ordena (sem deadlock).
 */
export function chaveDaTravaDoCliente(tenantId: string, chave: ChaveCliente): string {
  if (!tenantId) throw new Error("tenantId obrigatório na trava do cliente.");
  const valor = chave.tipo === "email" ? chave.email : chave.telefone;
  const hash = createHash("sha256").update(`${chave.tipo}:${valor}`).digest("hex");
  return `agendamento:cliente:${tenantId}:${hash}`;
}

/** O erro de "alguém está mexendo neste cliente agora" — o mesmo da trava ocupada e da reconferência (0048, D5). */
export function clienteEmAlteracao(): AppError {
  return new AppError("Este cliente está sendo alterado agora. Tente de novo em instantes.", 409, "CLIENTE_EM_ALTERACAO");
}

export async function comTravaDosClientes<T>(
  holds: HoldStore,
  tenantId: string,
  chaves: ChaveCliente[],
  corpo: () => Promise<T>
): Promise<T> {
  if (chaves.length === 0) throw new Error("Ao menos uma chave na trava do cliente.");
  const r = await comTrava(
    holds,
    { rotulo: "cliente", chaves: chaves.map((c) => chaveDaTravaDoCliente(tenantId, c)) },
    corpo
  );
  if (!r.ok) throw clienteEmAlteracao();
  return r.valor;
}

export function comTravaDoCliente<T>(
  holds: HoldStore,
  tenantId: string,
  chave: ChaveCliente,
  corpo: () => Promise<T>
): Promise<T> {
  return comTravaDosClientes(holds, tenantId, [chave], corpo);
}
