import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { MAX_CLIENTES_EXPORTACAO } from "@aurea/contracts";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { consultaClientes, type LinhaCliente } from "./consultaClientes";
import { montarCsvClientes, nomeArquivoExportacao } from "./csvClientes";

/**
 * `POST /modules/agendamento/clientes/exportar` (agendamento/0047, P4) — a lista de clientes em CSV, SÓ para o dono
 * (`ensurePapel("owner")` na rota, que também limita 10 por hora por estabelecimento).
 *
 * O mesmo SQL da lista (a mesma ordem), sem chave e sem busca, até `MAX_CLIENTES_EXPORTACAO` clientes (R3). Sem
 * anotações e sem ids (P4; o `clientes.gate` trava que este serviço não alcança `services/anotacoes`).
 *
 * INVARIANTE 1: o tenant é o do usuário (a rota passa `req.tenant!.id`); o SQL prende reserva e item a ele antes de
 * agrupar. O log de operação não leva dado de pessoa — só tenant, autor e quantidade (R2).
 */
@injectable()
export class ExportarClientesService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({
    tenantId,
    autorId
  }: {
    tenantId: string;
    autorId: string;
  }): Promise<{ csv: string; nomeArquivo: string; quantidade: number }> {
    const agora = this.relogio.agora();
    const linhas = await this.prisma.$queryRaw<LinhaCliente[]>(
      consultaClientes({ tenantId, agora, limite: MAX_CLIENTES_EXPORTACAO, deslocamento: 0 })
    );
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;

    console.info(`[exportacao-clientes] tenant=${tenantId} autor=${autorId} quantidade=${linhas.length}`);
    return {
      csv: montarCsvClientes(linhas, tz),
      nomeArquivo: nomeArquivoExportacao(agora, tz),
      quantidade: linhas.length
    };
  }
}
