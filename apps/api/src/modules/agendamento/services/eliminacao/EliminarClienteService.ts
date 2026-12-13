import { inject, injectable } from "tsyringe";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ChaveCliente, MotivoBloqueioEliminacao } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import type { Relogio } from "../../motor/Relogio";
import { chaveDoMapa } from "../clientes/consultaClientes";
import { apagarAnotacoesDoCliente } from "../anotacoes/apagarAnotacoesDoCliente";
import { clienteEmAlteracao, comTravaDoCliente } from "../clientes/travaCliente";
import { chavesDoGrupo, clienteExiste, mesmaChave, resolverPrincipal, whereDoGrupo } from "../juncao/grupoDoCliente";
import { apagarVinculosDoGrupo } from "../juncao/apagarVinculosDoGrupo";
import { EscritorPagamentoReserva } from "../pagamentos/EscritorPagamentoReserva";

export type ResultadoEliminacao =
  | { resultado: "eliminado" }
  | { resultado: "bloqueado"; motivos: MotivoBloqueioEliminacao[] };

/** Prazo da transação (M3 da crítica): o padrão do Prisma (5 s) não cabe num cliente com centenas de reservas. */
export const TRANSACAO_ELIMINACAO = { timeout: 15_000, maxWait: 5_000 } as const;

/** Sessões de pagamento ainda abertas: o dinheiro pode estar a caminho. */
const SESSOES_EM_ANDAMENTO = ["criando", "aberta", "processando"] as const;
/** Contestações que ainda não terminaram (0030: `consulta` é a pré-disputa). */
const CONTESTACOES_EM_ABERTO = ["consulta", "aberta"] as const;

/**
 * Tira, do JSON CRU das escolhas de um item, toda chave `observacao` — o único texto livre que o cliente escreve na
 * reserva (0025, C12). Percorre arrays e objetos SEM validar (M1 da crítica): o `lerEscolhas` descartaria uma
 * observação fora do formato na leitura, mas ela continuaria gravada. Nome da opção, tipo e preços ficam (são do
 * catálogo, não da pessoa). `mudou` diz se há o que regravar.
 */
export function semObservacoes(raw: unknown): { json: unknown; mudou: boolean } {
  let mudou = false;
  const limpar = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(limpar);
    if (v !== null && typeof v === "object") {
      const saida: Record<string, unknown> = {};
      for (const [k, filho] of Object.entries(v as Record<string, unknown>)) {
        if (k === "observacao") {
          mudou = true;
          continue;
        }
        saida[k] = limpar(filho);
      }
      return saida;
    }
    return v;
  };
  const json = limpar(raw);
  return { json, mudou };
}

/**
 * `POST /modules/agendamento/clientes/eliminar` (agendamento/0046, R1 da 0041) — o DONO elimina, a pedido do cliente,
 * os dados dele no estabelecimento (LGPD, art. 18, VI).
 *
 * - **Anonimiza** (P1) as reservas da chave (nome, telefone e e-mail `NULL`, `anonimizadaEm`), o texto das observações
 *   nos itens e os pagamentos (pelo `EscritorPagamentoReserva`, o único escritor deles). As reservas, os valores, as
 *   sessões e as contestações ficam: são o registro do estabelecimento.
 * - **Apaga** as anotações da equipe (0045) e, se a chave é um e-mail, o cadastro do consumidor naquele
 *   estabelecimento, com as sessões e o código (o que a 0041 apaga).
 * - **Bloqueia** (P2) com reserva futura ou em andamento, pagamento em andamento, devolução pendente ou contestação
 *   em aberto — devolve os motivos sem escrever nada.
 * - **Registra** (P4) que uma eliminação aconteceu, sem nada da pessoa.
 *
 * Tudo numa transação só (D3), sob a trava por cliente (a mesma da criação de anotação — M2).
 *
 * 0048 (juntar clientes): o cliente é o GRUPO. A chave é resolvida para a principal, a trava é a da principal e, dentro
 * dela, o grupo é relido SEM teto e comparado com os `contatos` que o modal mostrou (A5 da crítica): diferente ⇒
 * `409 CLIENTE_EM_ALTERACAO`, sem escrever. Reservas, pagamentos, pendências, notas e cadastros são os de TODAS as
 * chaves do grupo; os vínculos do grupo também são apagados (guardam e-mail e telefone).
 *
 * INVARIANTE 1: o tenant vem do usuário (`req.tenant`); a chave só restringe DENTRO dele (chave só de outro tenant ⇒
 * `404`, igual a "não existe"). Toda leitura e escrita com `tenantId` no `where`, também nas relações; os ids das
 * escritas saem de leituras já filtradas, e a escrita repete o `tenantId`. `tenantId`/`autorId`/chave vazios lançam
 * ANTES de qualquer chamada (G1 do guard: um `undefined` no `where` do Prisma alcançaria todos os tenants). O cadastro
 * só é tocado no ramo de e-mail, com o e-mail conferido (G2).
 *
 * ⚠️ Escreve `Reserva`/`ReservaServico`: está na classe "anonimiza" do `ocupacao.gate.spec.ts` (só os campos do cliente
 * e as escolhas, nada que ocupe ou libere). Só o `routes.ts` importa este serviço (`eliminacao.gate.spec.ts`).
 */
@injectable()
export class EliminarClienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva
  ) {}

  async execute({
    tenantId,
    autorId,
    chave,
    contatos = []
  }: {
    tenantId: string;
    autorId: string;
    chave: ChaveCliente;
    /** 0048: os contatos juntados que o modal mostrou ao dono. */
    contatos?: ChaveCliente[];
  }): Promise<ResultadoEliminacao> {
    if (!tenantId) throw new Error("tenantId obrigatório para eliminar os dados de um cliente.");
    if (!autorId) throw new Error("autorId obrigatório para eliminar os dados de um cliente.");
    const valor = chave?.tipo === "email" ? chave.email : chave?.tipo === "telefone" ? chave.telefone : undefined;
    if (!valor) throw new Error("Chave do cliente vazia.");

    const principal = await resolverPrincipal(this.prisma, tenantId, chave);
    const out = await comTravaDoCliente(this.holds, tenantId, principal, () =>
      this.prisma.$transaction(
        (tx) => this.eliminar(tx, tenantId, autorId, chave, principal, contatos),
        TRANSACAO_ELIMINACAO
      )
    );
    if (out.resultado === "eliminado") {
      // Só contagens e o tenant — nunca a chave (dado pessoal) no log.
      console.info(
        `[eliminacao-cliente] tenant=${tenantId} reservas=${out.contagens.reservas} pagamentos=${out.contagens.pagamentos} anotacoes=${out.contagens.anotacoes} cadastro=${out.contagens.cadastroApagado}`
      );
      return { resultado: "eliminado" };
    }
    return out;
  }

  private async eliminar(
    tx: Prisma.TransactionClient,
    tenantId: string,
    autorId: string,
    chave: ChaveCliente,
    principal: ChaveCliente,
    contatosVistos: ChaveCliente[]
  ): Promise<
    | { resultado: "eliminado"; contagens: { reservas: number; pagamentos: number; anotacoes: number; cadastroApagado: boolean } }
    | { resultado: "bloqueado"; motivos: MotivoBloqueioEliminacao[] }
  > {
    const agora = this.relogio.agora();

    // 0. O GRUPO (0048), relido dentro da trava e sem teto: a principal é a mesma? Os contatos são os que o dono viu?
    const grupo = await chavesDoGrupo(tx, tenantId, chave);
    const mapa = (cs: ChaveCliente[]) => cs.map(chaveDoMapa).sort().join("|");
    if (!mesmaChave(grupo.principal, principal) || mapa(grupo.contatos) !== mapa(contatosVistos)) {
      throw clienteEmAlteracao();
    }
    const chaves = grupo.chaves;
    const emails = chaves.flatMap((c) => (c.tipo === "email" ? [c.email] : []));

    // 1. O cliente existe NESTE tenant? O predicado do detalhe da 0042 (o mesmo do `CriarAnotacaoClienteService`).
    if (!(await clienteExiste(tx, tenantId, chaves))) {
      throw new AppError("Cliente não encontrado.", 404, "CLIENTE_NAO_ENCONTRADO");
    }

    // 2. As reservas do grupo (todas: confirmadas, canceladas e o que mais casar), com os itens do tenant.
    const reservas = await tx.reserva.findMany({
      where: { tenantId, ...whereDoGrupo(chaves) },
      select: { id: true, status: true, itens: { where: { tenantId }, select: { fim: true } } }
    });
    const idsReservas = reservas.map((r) => r.id);

    // 3. Os pagamentos: os dessas reservas e, na chave de e-mail, os de holds nunca confirmados (o dado mora só no
    //    pagamento). O `tenantId` fica FORA do `OR`.
    const ramos: Prisma.PagamentoReservaWhereInput[] = [{ reservaId: { in: idsReservas } }];
    for (const email of emails) ramos.push({ consumidorEmail: email });
    const pagamentos = await tx.pagamentoReserva.findMany({
      where: { tenantId, OR: ramos },
      select: { id: true, status: true, reservaId: true }
    });
    const idsPagamentos = pagamentos.map((p) => p.id);

    // 4. Pendências (P2), em ordem fixa.
    const motivos: MotivoBloqueioEliminacao[] = [];
    if (reservas.some((r) => r.status === "confirmada" && r.itens.some((i) => i.fim > agora))) {
      motivos.push("reserva_futura");
    }
    if (idsPagamentos.length > 0) {
      const sessoesAbertas = await tx.sessaoPagamento.count({
        where: { tenantId, pagamentoId: { in: idsPagamentos }, status: { in: [...SESSOES_EM_ANDAMENTO] } }
      });
      if (pagamentos.some((p) => p.status === "em_andamento") || sessoesAbertas > 0) {
        motivos.push("pagamento_em_andamento");
      }
      // O mesmo `where` do `PendenciasPagamentoService` (A1 da crítica): a falha por contestação PERDIDA é final.
      const devolucoes = await tx.sessaoPagamento.count({
        where: {
          tenantId,
          pagamentoId: { in: idsPagamentos },
          OR: [
            { status: "reembolso_pendente" },
            { status: "reembolso_falhou", NOT: { reembolsoFalha: "contestacao_perdida" } }
          ]
        }
      });
      if (devolucoes > 0) motivos.push("devolucao_pendente");
      const contestacoes = await tx.contestacaoPagamento.count({
        where: {
          tenantId,
          situacao: { in: [...CONTESTACOES_EM_ABERTO] },
          sessao: { tenantId, pagamentoId: { in: idsPagamentos } }
        }
      });
      if (contestacoes > 0) motivos.push("contestacao_aberta");
    }
    if (motivos.length > 0) return { resultado: "bloqueado", motivos };

    // 5. As reservas perdem os dados do cliente, para sempre.
    const anonimizadas = await tx.reserva.updateMany({
      where: { tenantId, id: { in: idsReservas } },
      data: { consumidorNome: null, consumidorTelefone: null, consumidorEmail: null, anonimizadaEm: agora }
    });

    // 6. O texto das observações sai dos itens — também dos itens dos holds achados pelo pagamento (B3).
    const reservasComItens = [...new Set([...idsReservas, ...pagamentos.map((p) => p.reservaId)])];
    const itens = await tx.reservaServico.findMany({
      where: { tenantId, reservaId: { in: reservasComItens } },
      select: { id: true, escolhas: true }
    });
    for (const item of itens) {
      const limpo = semObservacoes(item.escolhas);
      if (!limpo.mudou) continue;
      await tx.reservaServico.updateMany({
        where: { id: item.id, tenantId },
        data: { escolhas: limpo.json as Prisma.InputJsonValue }
      });
    }

    // 7. Os pagamentos, pelo escritor único deles.
    const pagamentosAnonimizados = await this.escritor.anonimizarConsumidor(tx, { tenantId, pagamentoIds: idsPagamentos });

    // 8. As anotações da equipe (0045).
    const anotacoes = await apagarAnotacoesDoCliente(tx, tenantId, chaves);

    // 9. O cadastro do consumidor de CADA e-mail do grupo (em telefone não há cadastro).
    let cadastroApagado = false;
    for (const email of emails) {
      await tx.codigoAcessoConsumidor.deleteMany({ where: { tenantId, email } });
      await tx.sessaoConsumidor.deleteMany({ where: { tenantId, consumidor: { tenantId, email } } });
      const cadastro = await tx.consumidor.deleteMany({ where: { tenantId, email } });
      cadastroApagado = cadastroApagado || cadastro.count > 0;
    }

    // 9b. Os vínculos do grupo (0048): guardam e-mail e telefone.
    await apagarVinculosDoGrupo(tx, tenantId, principal);

    // 10. O registro (P4): quem, quando e as contagens — nada da pessoa.
    await tx.eliminacaoCliente.create({
      data: {
        tenantId,
        autorId,
        reservas: anonimizadas.count,
        pagamentos: pagamentosAnonimizados,
        anotacoes,
        cadastroApagado
      }
    });

    return {
      resultado: "eliminado",
      contagens: { reservas: anonimizadas.count, pagamentos: pagamentosAnonimizados, anotacoes, cadastroApagado }
    };
  }
}
