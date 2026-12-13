import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AnotacaoCliente } from "@aurea/contracts";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { anotacaoNaoEncontrada, anotacaoSelect, montarAnotacoes } from "./montarAnotacoes";

/**
 * `PUT /modules/agendamento/clientes/anotacoes/:id` (agendamento/0045) — troca o texto e grava `editadaEm`; o autor
 * continua o original (a nota mostra "editada"). Toda a equipe (P2).
 *
 * INVARIANTE 1: `updateMany({ id, tenantId })`, `count === 0` ⇒ `404` (o mesmo de um id inexistente); a releitura
 * também por `{ id, tenantId }` — se a nota sumiu entre as duas, o mesmo `404`, não `500`.
 */
@injectable()
export class EditarAnotacaoClienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, id, texto }: { tenantId: string; id: string; texto: string }): Promise<AnotacaoCliente> {
    const { count } = await this.prisma.anotacaoCliente.updateMany({
      where: { id, tenantId },
      data: { texto, editadaEm: this.relogio.agora() }
    });
    if (count === 0) throw anotacaoNaoEncontrada();

    const linha = await this.prisma.anotacaoCliente.findFirst({ where: { id, tenantId }, select: anotacaoSelect });
    if (!linha) throw anotacaoNaoEncontrada();

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const [montada] = await montarAnotacoes(this.prisma, tenantId, tz, [linha]);
    return AnotacaoCliente.parse(montada);
  }
}
