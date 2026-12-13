import { inject, injectable } from "tsyringe";
import type { PrismaClient, Prisma, ReservaServico } from "@prisma/client";
import {
  MAX_RESERVAS_LIDAS_CONSUMIDOR,
  descreverServicoComEscolhas,
  lerEscolhas,
  MESES_HISTORICO_CONSUMIDOR,
  MinhasReservasResponse,
  type ReservaResumida,
  type SecaoMinhasReservas
} from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { lerPagamentoResumo } from "../pagamentos/montarPagamentoResumo";

interface Entrada {
  /** Do `req.tenant.id` (slug). */
  tenantId: string;
  /** SEMPRE o da sessão (`req.consumidor.email`, já minúsculo) — nunca da requisição. */
  email: string;
  secao: SecaoMinhasReservas;
  pagina: number;
  porPagina: number;
}

/**
 * Início da janela de "Anteriores": 12 meses antes de `agora`. Compartilhado com o "abrir" (D3), que
 * aplica o MESMO recorte: um `id` fora da lista dá o mesmo 404.
 */
export function limitePassadoMinhasReservas(agora: Date): Date {
  const d = new Date(agora.getTime());
  d.setUTCMonth(d.getUTCMonth() - MESES_HISTORICO_CONSUMIDOR);
  return d;
}

/**
 * "Minhas reservas" (agendamento/0024, D2): as reservas de UM estabelecimento cujo e-mail é o da
 * sessão, incluindo as feitas anonimamente antes do login (P3 — o vínculo é o e-mail provado; a
 * `Reserva` não tem `consumidorId` de propósito).
 *
 * INVARIANTE 1: toda leitura leva `tenantId` **e** `consumidorEmail`; os nomes de serviço e de
 * profissional são lidos por `{ id: { in }, tenantId }`.
 *
 * INVARIANTE 3 — exposição mínima: a saída é montada campo a campo e validada pelo contrato
 * estrito (`ReservaResumida`): nada de token, `tenantId`, nome, telefone ou e-mail.
 *
 * Custo limitado: cada seção lê no máximo `MAX_RESERVAS_LIDAS_CONSUMIDOR` reservas, e a ordenação
 * (pelo item mais cedo do carrinho, que o Prisma não ordena sem SQL cru) é feita em memória.
 */
@injectable()
export class ListarMinhasReservasService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, email, secao, pagina, porPagina }: Entrada): Promise<MinhasReservasResponse> {
    const agora = this.relogio.agora();
    const limitePassado = limitePassadoMinhasReservas(agora);

    const porSecao: Prisma.ReservaWhereInput =
      secao === "proximas"
        ? { itens: { some: { tenantId, fim: { gt: agora } } } }
        : {
            AND: [
              { itens: { every: { fim: { lte: agora } } } },
              { itens: { some: { tenantId, fim: { gt: limitePassado } } } }
            ]
          };

    // Duas leituras EXPLÍCITAS, confirmadas antes das canceladas (S7 do invariantes-guard): uma
    // inundação de canceladas com o e-mail de alguém não empurra as confirmadas dele para fora do
    // teto (R5). ⚠️ NÃO trocar por `orderBy: { status }`: no Postgres o enum ordena pela ordem de
    // declaração, num mock ordena alfabeticamente — e o teste "consertado" com `desc` reabriria o
    // problema em produção. O `status` explícito em cada leitura também exclui `hold`.
    const ordem: Prisma.ReservaOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }];
    const confirmadas = await this.prisma.reserva.findMany({
      where: { tenantId, consumidorEmail: email, status: "confirmada", ...porSecao },
      include: { itens: true },
      orderBy: ordem,
      take: MAX_RESERVAS_LIDAS_CONSUMIDOR
    });
    const vagas = MAX_RESERVAS_LIDAS_CONSUMIDOR - confirmadas.length;
    const canceladas =
      vagas > 0
        ? await this.prisma.reserva.findMany({
            where: { tenantId, consumidorEmail: email, status: "cancelada", ...porSecao },
            include: { itens: true },
            orderBy: ordem,
            take: vagas
          })
        : [];

    const linhas = [...confirmadas, ...canceladas]
      .filter((r) => r.itens.length > 0)
      .map((r) => ({
        reserva: r,
        inicio: Math.min(...r.itens.map((i) => i.inicio.getTime())),
        fim: Math.max(...r.itens.map((i) => i.fim.getTime()))
      }));

    // Próximas: da mais cedo para a mais tarde. Anteriores: da mais recente para a mais antiga.
    // Desempate por `id` nas duas: ordem total, estável entre páginas.
    const sinal = secao === "proximas" ? 1 : -1;
    linhas.sort(
      (a, b) =>
        sinal * (a.inicio - b.inicio) || (a.reserva.id < b.reserva.id ? -1 : a.reserva.id > b.reserva.id ? 1 : 0)
    );

    const inicioPagina = (pagina - 1) * porPagina;
    const daPagina = linhas.slice(inicioPagina, inicioPagina + porPagina);
    const temMais = linhas.length > inicioPagina + porPagina;

    if (daPagina.length === 0) return MinhasReservasResponse.parse({ itens: [], temMais });

    // Nomes só dos itens da página, em duas consultas (sem N+1), sempre pelo tenant.
    const itensDaPagina = daPagina.flatMap((l) => l.reserva.itens);
    const [servicos, profissionais] = await Promise.all([
      this.prisma.servico.findMany({
        where: { id: { in: [...new Set(itensDaPagina.map((i) => i.servicoId))] }, tenantId },
        select: { id: true, nome: true }
      }),
      this.prisma.profissional.findMany({
        where: { id: { in: [...new Set(itensDaPagina.map((i) => i.profissionalId))] }, tenantId },
        select: { id: true, nome: true }
      })
    ]);
    const nomeServico = new Map(servicos.map((s) => [s.id, s.nome]));
    const nomeProfissional = new Map(profissionais.map((p) => [p.id, p.nome]));

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;

    // 0029: pagamento online de cada item da página (visão do cliente), sempre por `{ reservaId, tenantId }`.
    const pagamentos = await Promise.all(
      daPagina.map(({ reserva }) => lerPagamentoResumo(this.prisma, tenantId, reserva.id, "cliente"))
    );

    const itens: ReservaResumida[] = daPagina.map(({ reserva, inicio, fim }, indice) => {
      const ordenados: ReservaServico[] = [...reserva.itens].sort((a, b) => a.ordem - b.ordem);
      return {
        id: reserva.id,
        status: reserva.status as "confirmada" | "cancelada",
        inicio: instanteISO(inicio, tz),
        fim: instanteISO(fim, tz),
        // Nome ausente (serviço apagado) → "", como no `montarReservaPublica` — ANTES da escolha, senão sairia
        // " (Cor: Loiro)". 0052 (#123): com a escolha congelada, pela leitura tolerante (`lerEscolhas`: JSON torto vira
        // `[]`, e os nomes passam de novo pelo `nomeExibivel`), e SEM a observação — texto livre, que fica na tela da
        // reserva, aberta pelo token (a lista mostra reservas de quem usou este e-mail, não só as do dono).
        servicos: ordenados.map((i) => {
          const nome = nomeServico.get(i.servicoId) ?? "";
          return nome ? descreverServicoComEscolhas(nome, lerEscolhas(i.escolhas)) : "";
        }),
        profissionais: [
          ...new Set(ordenados.map((i) => nomeProfissional.get(i.profissionalId) ?? ""))
        ],
        valorTotalCentavos: ordenados.reduce((s, i) => s + i.valorCentavos, 0),
        pagamento: pagamentos[indice] ?? null
      };
    });

    // O contrato estrito é a última barreira: um campo a mais aqui quebra, não vaza.
    return MinhasReservasResponse.parse({ itens, temMais });
  }
}
