import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { ITENS_POR_PAGINA_CLIENTES, PaginaClientes } from "@aurea/contracts";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { chavesComAnotacao, chaveDoMapa, contarAnotacoes, somarAnotacoes } from "../anotacoes/anotacoesDosClientes";
import { gruposDasPrincipais } from "../juncao/grupoDoCliente";
import { chaveDaLinha, consultaClientes, mapearCliente, type LinhaCliente } from "./consultaClientes";

/**
 * `GET /modules/agendamento/clientes` (agendamento/0042) — a lista de clientes do estabelecimento, por atividade
 * recente (P3), `ITENS_POR_PAGINA_CLIENTES` por página (lê um a mais para o `temMais`). Também atende a busca
 * (`POST /clientes/buscar`, 0043): a mesma consulta, só os clientes que casam com o termo — desde a 0047 também pelo
 * texto das anotações (as chaves vêm de `chavesComAnotacao`, no mesmo tenant). Cada cliente traz quantas notas tem.
 *
 * 0048: cada linha é um GRUPO (a chave é a principal); a contagem de notas soma as de todas as chaves do grupo.
 *
 * INVARIANTE 1: `tenantId` só do usuário autenticado (a rota passa `req.tenant!.id`); o SQL filtra reserva e item
 * por ele antes de agrupar (`consultaClientes`). Saída montada campo a campo e validada pelo contrato estrito.
 */
@injectable()
export class ListarClientesService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({
    tenantId,
    pagina,
    busca
  }: {
    tenantId: string;
    pagina: number;
    /** 0043: a busca (`POST /clientes/buscar`); ausente na lista. */
    busca?: string;
  }): Promise<PaginaClientes> {
    const agora = this.relogio.agora();
    const porPagina = ITENS_POR_PAGINA_CLIENTES;
    // 0047 (P6): os clientes achados pela nota. A releitura do total (abaixo) usa as MESMAS chaves (A7 da crítica).
    const chavesDaBusca = busca === undefined ? undefined : await chavesComAnotacao(this.prisma, tenantId, busca);
    const ler = (limite: number, deslocamento: number) =>
      this.prisma.$queryRaw<LinhaCliente[]>(
        consultaClientes({ tenantId, agora, busca, chavesDaBusca, limite, deslocamento })
      );

    const linhas = await ler(porPagina + 1, (pagina - 1) * porPagina);
    const daPagina = linhas.slice(0, porPagina);

    // `COUNT(*) OVER ()` só vem nas linhas devolvidas: além do fim, relê a 1ª linha só para o total (A5).
    let total = linhas[0] ? Number(linhas[0].total) : 0;
    if (linhas.length === 0 && pagina > 1) {
      const [primeira] = await ler(1, 0);
      total = primeira ? Number(primeira.total) : 0;
    }

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const grupos = await gruposDasPrincipais(this.prisma, tenantId, daPagina.map(chaveDaLinha));
    const notas = await contarAnotacoes(this.prisma, tenantId, [...grupos.values()].flat());
    const chavesDe = (l: LinhaCliente) => grupos.get(chaveDoMapa(chaveDaLinha(l))) ?? [chaveDaLinha(l)];
    return PaginaClientes.parse({
      itens: daPagina.map((l) => mapearCliente(l, tz, somarAnotacoes(notas, chavesDe(l)))),
      total,
      temMais: linhas.length > porPagina
    });
  }
}
