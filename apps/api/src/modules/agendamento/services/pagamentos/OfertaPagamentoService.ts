import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  PIX_MAX_DIAS_ATE_ATENDIMENTO,
  PRAZO_REEMBOLSO_HORAS,
  TABELA_TARIFAS_PAGAMENTO_ONLINE,
  calcularTaxaPagamentoOnline,
  type ModoPagamentoOnline,
  type OfertaPagamento,
  type OpcaoPagamento
} from "@aurea/contracts";
import { env } from "../../../../env";
import { situacaoCobranca } from "../../../../core/recebimentos/services/situacaoCobranca";
import { ObterConfigService } from "../config/ObterConfigService";
import type { Relogio } from "../../motor/Relogio";
import { ambientePermitePagamento } from "./ambientePagamento";

/** O mínimo que a oferta precisa de cada item da reserva: o snapshot do valor e o início. */
export interface ItemOferta {
  valorCentavos: number;
  inicio: Date;
}

export interface OfertaCalculada {
  oferta: OfertaPagamento | null;
  /** O modo CONFIGURADO (mesmo quando a oferta é nula). */
  modoConfigurado: ModoPagamentoOnline;
  /** A conta de onde sai a cobrança (snapshot para a sessão), quando há oferta. */
  stripeContaId: string | null;
}

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * A oferta de pagamento online de uma reserva (agendamento/0029, plan T4). Recalculada pelo servidor em
 * TODA ação (hold, iniciar, no-local, `/confirmar`): o cliente nunca manda valor, e a oferta que o agendar
 * guardou do hold é só para exibir.
 *
 * `oferta: null` = fluxo de hoje. É ESTADO DO SERVIDOR — modo desligado, conta sem `podeCobrar`, ambiente
 * mal configurado, preço zero, abaixo do mínimo — e é a única coisa que dispensa o modo obrigatório (E4;
 * guard R2-1). Nenhum erro visto pelo cliente entra aqui.
 */
@injectable()
export class OfertaPagamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({ tenantId, itens }: { tenantId: string; itens: ItemOferta[] }): Promise<OfertaCalculada> {
    const { pagamentoOnline: modo, prazoReembolsoHoras } = await this.obterConfig.execute({ tenantId });
    const nula = (stripeContaId: string | null = null): OfertaCalculada => ({
      oferta: null,
      modoConfigurado: modo,
      stripeContaId
    });

    if (modo === "desligado") return nula();
    // Ambiente (T4.3): chave de produção sem `APP_AGENDAR_URL` https público ⇒ sem oferta.
    if (!ambientePermitePagamento(env.STRIPE_SECRET_KEY, env.APP_AGENDAR_URL)) return nula();

    const cobranca = await situacaoCobranca(this.prisma, tenantId);
    if (!cobranca.podeCobrar || !cobranca.stripeContaId) return nula(); // E4

    const preco = itens.reduce((s, i) => s + i.valorCentavos, 0);
    if (preco <= 0 || itens.length === 0) return nula();

    const tabela = TABELA_TARIFAS_PAGAMENTO_ONLINE;
    const opcoes: OpcaoPagamento[] = [];

    const cartao = calcularTaxaPagamentoOnline(preco, "cartao");
    if (cartao.totalCentavos >= tabela.minimoCentavos) {
      opcoes.push({ meio: "cartao", taxaCentavos: cartao.taxaCentavos, totalCentavos: cartao.totalCentavos });
    }

    // E5: Pix só com o Pix ativo na conta, dentro dos limites e com o reembolso cabendo nos 90 dias.
    const pix = calcularTaxaPagamentoOnline(preco, "pix");
    const ultimoInicio = Math.max(...itens.map((i) => i.inicio.getTime()));
    const diasAteAtendimento = (ultimoInicio - this.relogio.agora().getTime()) / DIA_MS;
    if (
      cobranca.pixAtivo &&
      pix.totalCentavos >= tabela.minimoCentavos &&
      pix.totalCentavos <= tabela.pixMaximoCentavos &&
      diasAteAtendimento <= PIX_MAX_DIAS_ATE_ATENDIMENTO
    ) {
      opcoes.push({ meio: "pix", taxaCentavos: pix.taxaCentavos, totalCentavos: pix.totalCentavos });
    }

    if (opcoes.length === 0) return nula();
    return {
      oferta: {
        modo,
        valorServicosCentavos: preco,
        opcoes,
        // 0030 (H2): a regra de devolução que o cliente vê antes de pagar; o mesmo prazo é carimbado na sessão.
        devolucao: { prazoHoras: prazoReembolsoHoras ?? PRAZO_REEMBOLSO_HORAS.padrao, valorCentavos: preco }
      },
      modoConfigurado: modo,
      stripeContaId: cobranca.stripeContaId
    };
  }
}
