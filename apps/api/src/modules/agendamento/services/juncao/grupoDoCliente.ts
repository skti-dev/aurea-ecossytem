import type { Prisma, PrismaClient, TipoChaveCliente } from "@prisma/client";
import { MAX_CONTATOS_POR_CLIENTE, type ChaveCliente } from "@aurea/contracts";
import { chaveDoMapa, whereDaChave } from "../clientes/consultaClientes";

/**
 * O GRUPO de um cliente (agendamento/0048): a chave PRINCIPAL e os contatos juntados a ela (`VinculoCliente`). Só
 * leitura — quem escreve vínculo são o `JuntarClientesService`, o `SepararContatoService` e o `apagarVinculosDoGrupo`
 * (eliminação), todos nesta pasta. Só esta pasta toca `vinculoCliente` (`juncao.gate.spec.ts`).
 *
 * INVARIANTE 1 (G1 do invariantes-guard): toda leitura e escrita do vínculo passa por `colunasDaChave` /
 * `colunasDaPrincipal`, que LANÇAM com `tenantId` ou valor vazio — um `undefined` no `where` do Prisma descartaria o
 * filtro e alcançaria os vínculos de outros clientes do tenant (ou de todos os tenants). `tenantId` em todo `where`.
 */

export type Db = PrismaClient | Prisma.TransactionClient;

function valorDa(chave: ChaveCliente | undefined): string | undefined {
  if (chave?.tipo === "email") return chave.email;
  if (chave?.tipo === "telefone") return chave.telefone;
  return undefined;
}

export function exigirTenant(tenantId: string): void {
  if (!tenantId) throw new Error("tenantId obrigatório no vínculo de clientes.");
}

/** As colunas da chave JUNTADA de um vínculo. Valor vazio ⇒ lança (G1). */
export function colunasDaChave(chave: ChaveCliente): { chaveTipo: TipoChaveCliente; chaveValor: string } {
  const valor = valorDa(chave);
  if (!valor) throw new Error("Chave do cliente vazia.");
  return { chaveTipo: chave.tipo, chaveValor: valor };
}

/** As colunas da chave PRINCIPAL de um vínculo. Valor vazio ⇒ lança (G1). */
export function colunasDaPrincipal(chave: ChaveCliente): { principalTipo: TipoChaveCliente; principalValor: string } {
  const valor = valorDa(chave);
  if (!valor) throw new Error("Chave principal vazia.");
  return { principalTipo: chave.tipo, principalValor: valor };
}

/** Colunas do banco → `ChaveCliente`. Puro. */
export function chaveDoVinculo(tipo: TipoChaveCliente, valor: string): ChaveCliente {
  return tipo === "email" ? { tipo: "email", email: valor } : { tipo: "telefone", telefone: valor };
}

/** Igualdade de chaves por valor (G3 da crítica), nunca por referência. */
export function mesmaChave(a: ChaveCliente, b: ChaveCliente): boolean {
  return chaveDoMapa(a) === chaveDoMapa(b);
}

/** A principal do grupo da chave: a do vínculo, se a chave foi juntada; senão a própria chave. */
export async function resolverPrincipal(db: Db, tenantId: string, chave: ChaveCliente): Promise<ChaveCliente> {
  exigirTenant(tenantId);
  const v = await db.vinculoCliente.findFirst({
    where: { tenantId, ...colunasDaChave(chave) },
    select: { principalTipo: true, principalValor: true }
  });
  return v ? chaveDoVinculo(v.principalTipo, v.principalValor) : chave;
}

const ORDEM_CONTATOS = [{ chaveTipo: "asc" }, { chaveValor: "asc" }] as const;

/**
 * Os contatos juntados à principal, SEM teto de leitura (A6 da crítica): a eliminação e a conferência do limite precisam
 * de todos. Mais do que o teto do contrato (bug, escrita manual) ⇒ lança (falha fechada) em vez de agir sobre parte.
 */
export async function contatosJuntados(db: Db, tenantId: string, principal: ChaveCliente): Promise<ChaveCliente[]> {
  exigirTenant(tenantId);
  const linhas = await db.vinculoCliente.findMany({
    where: { tenantId, ...colunasDaPrincipal(principal) },
    select: { chaveTipo: true, chaveValor: true },
    orderBy: [...ORDEM_CONTATOS]
  });
  if (linhas.length > MAX_CONTATOS_POR_CLIENTE - 1) {
    throw new Error("Grupo de cliente acima do teto de contatos.");
  }
  return linhas.map((l) => chaveDoVinculo(l.chaveTipo, l.chaveValor));
}

/** O grupo da chave: a principal (resolvida) e todas as chaves — a principal primeiro, depois os contatos. */
export async function chavesDoGrupo(
  db: Db,
  tenantId: string,
  chave: ChaveCliente
): Promise<{ principal: ChaveCliente; contatos: ChaveCliente[]; chaves: ChaveCliente[] }> {
  const principal = await resolverPrincipal(db, tenantId, chave);
  const contatos = await contatosJuntados(db, tenantId, principal);
  return { principal, contatos, chaves: [principal, ...contatos] };
}

/**
 * As chaves de cada grupo de uma PÁGINA da lista (≤ 20 principais): `chaveDoMapa(principal)` → todas as chaves do
 * grupo (a principal incluída). Uma consulta só. Lista vazia ⇒ mapa vazio, sem consultar.
 */
export async function gruposDasPrincipais(
  db: Db,
  tenantId: string,
  principais: ChaveCliente[]
): Promise<Map<string, ChaveCliente[]>> {
  exigirTenant(tenantId);
  const mapa = new Map<string, ChaveCliente[]>(principais.map((p) => [chaveDoMapa(p), [p]]));
  if (principais.length === 0) return mapa;
  const linhas = await db.vinculoCliente.findMany({
    where: { tenantId, OR: principais.map(colunasDaPrincipal) },
    select: { chaveTipo: true, chaveValor: true, principalTipo: true, principalValor: true },
    orderBy: [...ORDEM_CONTATOS]
  });
  for (const l of linhas) {
    mapa.get(chaveDoMapa(chaveDoVinculo(l.principalTipo, l.principalValor)))?.push(chaveDoVinculo(l.chaveTipo, l.chaveValor));
  }
  return mapa;
}

/**
 * As reservas de um grupo no Prisma: o `OR` dos predicados de cada chave (o mesmo `whereDaChave` do SQL), dentro de um
 * `AND` (G4 do guard: espalhar um `OR` solto engoliria outro `OR` do mesmo `where`). Sem chave ⇒ lança.
 */
export function whereDoGrupo(chaves: ChaveCliente[]): Prisma.ReservaWhereInput {
  if (chaves.length === 0) throw new Error("Grupo sem chaves.");
  return { AND: [{ OR: chaves.map(whereDaChave) }] };
}

/**
 * O cliente (o grupo) existe NESTE tenant? O predicado do detalhe da 0042 — reserva confirmada ou cancelada, com nome e
 * telefone, com item do mesmo tenant — sobre as chaves do grupo. O mesmo que o detalhe, a nota e a eliminação usam.
 */
export async function clienteExiste(db: Db, tenantId: string, chaves: ChaveCliente[]): Promise<boolean> {
  exigirTenant(tenantId);
  const r = await db.reserva.findFirst({
    where: {
      tenantId,
      status: { in: ["confirmada", "cancelada"] },
      consumidorNome: { not: null },
      consumidorTelefone: { not: null },
      itens: { some: { tenantId } },
      ...whereDoGrupo(chaves)
    },
    select: { id: true }
  });
  return r !== null;
}
