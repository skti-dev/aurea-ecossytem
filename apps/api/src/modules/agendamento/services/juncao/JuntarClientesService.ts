import { inject, injectable } from "tsyringe";
import type { Prisma, PrismaClient } from "@prisma/client";
import { MAX_CONTATOS_POR_CLIENTE, type ChaveCliente } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { clienteEmAlteracao, comTravaDosClientes } from "../clientes/travaCliente";
import {
  clienteExiste,
  colunasDaChave,
  colunasDaPrincipal,
  contatosJuntados,
  exigirTenant,
  mesmaChave,
  resolverPrincipal
} from "./grupoDoCliente";

const jaJuntos = () => new AppError("Esses clientes já estão juntos.", 409, "CLIENTES_JA_JUNTOS");

/**
 * `POST /modules/agendamento/clientes/juntar` (agendamento/0048, P2) — o DONO junta o cliente `outra` ao cliente
 * `chave`: a principal do grupo de `chave` fica; a de `outra` (e os contatos que ela já tinha — o grupo nunca tem dois
 * níveis) passa a apontar para ela. As reservas, os pagamentos e as notas NÃO mudam (P1); só o vínculo.
 *
 * Concorrência (D5): resolve as duas principais, trava as DUAS (a trava por cliente da 0046 — a mesma da nota, da
 * eliminação e do separar; o `comTrava` ordena as chaves) e, dentro dela, reconfere que continuam principais; se não,
 * `409 CLIENTE_EM_ALTERACAO`. Conferência, limite e escrita numa transação só.
 *
 * INVARIANTE 1: o tenant vem do usuário; as chaves só restringem dentro dele. Os dois clientes precisam existir NESTE
 * tenant (o predicado do detalhe da 0042) — chave só de outro tenant ⇒ `404`, sem escrita. Toda escrita com `tenantId`
 * e as colunas pelos helpers que lançam com valor vazio (G1). Log sem chave.
 */
@injectable()
export class JuntarClientesService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly holds: HoldStore
  ) {}

  async execute({
    tenantId,
    autorId,
    chave,
    outra
  }: {
    tenantId: string;
    autorId: string;
    chave: ChaveCliente;
    outra: ChaveCliente;
  }): Promise<void> {
    exigirTenant(tenantId);
    if (!autorId) throw new Error("autorId obrigatório para juntar clientes.");
    colunasDaChave(chave);
    colunasDaChave(outra);

    const p = await resolverPrincipal(this.prisma, tenantId, chave);
    const q = await resolverPrincipal(this.prisma, tenantId, outra);
    if (mesmaChave(p, q)) throw jaJuntos();

    let contatos: number;
    try {
      contatos = await comTravaDosClientes(this.holds, tenantId, [p, q], () =>
        this.prisma.$transaction((tx) => this.juntar(tx, { tenantId, autorId, chave, outra, p, q }))
      );
    } catch (e) {
      throw traduzirErroDoBanco(e);
    }
    // Só o tenant, o autor e o tamanho do grupo — nunca uma chave (dado pessoal) no log.
    console.info(`[juncao-cliente] tenant=${tenantId} autor=${autorId} contatos=${contatos}`);
  }

  private async juntar(
    tx: Prisma.TransactionClient,
    d: { tenantId: string; autorId: string; chave: ChaveCliente; outra: ChaveCliente; p: ChaveCliente; q: ChaveCliente }
  ): Promise<number> {
    const { tenantId, autorId, p, q } = d;
    // Dentro da trava: as principais ainda são as mesmas?
    const pAgora = await resolverPrincipal(tx, tenantId, d.chave);
    const qAgora = await resolverPrincipal(tx, tenantId, d.outra);
    if (!mesmaChave(pAgora, p) || !mesmaChave(qAgora, q)) throw clienteEmAlteracao();

    const contatosP = await contatosJuntados(tx, tenantId, p);
    const contatosQ = await contatosJuntados(tx, tenantId, q);
    if (!(await clienteExiste(tx, tenantId, [p, ...contatosP])) || !(await clienteExiste(tx, tenantId, [q, ...contatosQ]))) {
      throw new AppError("Cliente não encontrado.", 404, "CLIENTE_NAO_ENCONTRADO");
    }
    const total = 1 + contatosP.length + 1 + contatosQ.length;
    if (total > MAX_CONTATOS_POR_CLIENTE) {
      throw new AppError(
        `Um cliente pode juntar no máximo ${MAX_CONTATOS_POR_CLIENTE} contatos.`,
        409,
        "LIMITE_CONTATOS_CLIENTE"
      );
    }

    // Os contatos que B já tinha passam para A (o grupo nunca tem dois níveis — P2)…
    await tx.vinculoCliente.updateMany({
      where: { tenantId, ...colunasDaPrincipal(q) },
      data: colunasDaPrincipal(p)
    });
    // …e B passa a ser contato de A.
    await tx.vinculoCliente.create({
      data: { tenantId, ...colunasDaChave(q), ...colunasDaPrincipal(p), autorId },
      select: { id: true }
    });
    return total;
  }
}

/**
 * G3 da crítica: o único do banco (corrida que escapasse da trava) vira o mesmo `409` de "já juntos"; um erro
 * desconhecido do banco (ex.: o `CHECK`) sobe SEM a mensagem crua, que traria a linha com o e-mail para o log.
 */
function traduzirErroDoBanco(e: unknown): unknown {
  if (e instanceof AppError) return e;
  const codigo = (e as { code?: unknown } | null)?.code;
  if (codigo === "P2002") return jaJuntos();
  if (typeof codigo === "string" || (e as { name?: unknown } | null)?.name === "PrismaClientUnknownRequestError") {
    return new Error(`Falha ao gravar o vínculo de clientes (${typeof codigo === "string" ? codigo : "desconhecido"}).`);
  }
  return e;
}
