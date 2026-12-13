import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ContaRecebimentoPainel } from "@aurea/contracts";
import { cobrancaConfigurada, vinculoConfigurado } from "../../../shared/infra/stripe/StripeClient";
import {
  TOKEN_HISTORICO_COBRANCAS_DA_CONTA,
  type HistoricoCobrancasDaConta
} from "../HistoricoCobrancasDaConta";
import { podeVincular } from "./regraVinculo";
import { EscritorContaRecebimento } from "./EscritorContaRecebimento";
import { RelerContaStripeService } from "./RelerContaStripeService";
import { estadoDaLinha, projetarContaRecebimento } from "./projetarContaRecebimento";

/** Cooldown da releitura oportunista (plan T4). */
export const COOLDOWN_FORA_DE_ATIVA_MS = 60 * 1000;
export const COOLDOWN_ATIVA_OU_SEM_ACESSO_MS = 15 * 60 * 1000;
/** Teto por chamada ao Stripe no caminho da tela. */
export const TIMEOUT_TELA_MS = 3000;

interface Entrada {
  tenantId: string;
  /** `req.user.role === "owner"` — o papel vem da linha do banco (`ensureAuthenticated`). */
  dono: boolean;
}

/**
 * `GET /recebimentos` (core/0020): o estado da conta de recebimento, relido no Stripe quando vale a
 * pena. **O webhook nunca é a única fonte** — lição da 0013, em que a falta de um endpoint
 * cadastrado congelou o estado de um pagante sem nada acusar.
 *
 * INVARIANTE 1: lê pela PK `tenantId`, que vem de `req.tenant` (resolvido do usuário autenticado).
 */
@injectable()
export class ObterContaRecebimentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorContaRecebimento) private readonly escritor: EscritorContaRecebimento,
    @inject(RelerContaStripeService) private readonly reler: RelerContaStripeService,
    @inject(TOKEN_HISTORICO_COBRANCAS_DA_CONTA) private readonly historico: HistoricoCobrancasDaConta
  ) {}

  async execute({ tenantId, dono }: Entrada): Promise<ContaRecebimentoPainel> {
    await this.releituraOportunista(tenantId);

    const linha = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
    // core/0041: o botão "Já tenho conta no Stripe" — só para o dono, só com o vínculo configurado, e só se a regra
    // (com a porta das sessões de pagamento) deixa.
    const vincular = dono && vinculoConfigurado() && (await podeVincular(linha, tenantId, this.historico));
    return projetarContaRecebimento(linha, dono, vincular);
  }

  /**
   * ⚠️ **Um atalho, não uma etapa** (precedente `ObterAssinaturaService`). O `try` envolve TUDO,
   * da leitura da linha à escrita: sem chave configurada, conta divergente, rede fora, timeout —
   * qualquer falha responde o último estado conhecido, com o "atualizado em" dele. O que isto
   * nunca pode fazer é impedir a tela de responder.
   *
   * Guardas, em ordem:
   * 1. sem cobrança configurada ⇒ nem tenta (o `obterStripe` lançaria 503);
   * 2. sem linha, ou `desconectadaEm` (terminal) ⇒ nada a reler. `semAcessoDesde` CONTINUA sendo
   *    relido: é assim que uma perda de acesso inferida por engano se desfaz sozinha;
   * 3. cooldown — 60 s fora de `ativa` (é quando a tela importa: logo depois do cadastro) e 15 min
   *    em `ativa` ou sem acesso;
   * 4. reivindicação carimbada ANTES da chamada — duas abas não viram duas chamadas, e o carimbo
   *    vale mesmo se a chamada falhar.
   */
  private async releituraOportunista(tenantId: string): Promise<void> {
    if (!cobrancaConfigurada()) {
      return;
    }

    try {
      const linha = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
      if (!linha || linha.desconectadaEm) {
        return;
      }

      const janela =
        estadoDaLinha(linha) === "ativa" || linha.semAcessoDesde
          ? COOLDOWN_ATIVA_OU_SEM_ACESSO_MS
          : COOLDOWN_FORA_DE_ATIVA_MS;
      const limite = new Date(Date.now() - janela);

      if (linha.verificadoEm && linha.verificadoEm >= limite) {
        return;
      }
      if (!(await this.escritor.reivindicarVerificacao(tenantId, limite))) {
        return;
      }

      await this.reler.execute({
        tenantId,
        stripeContaId: linha.stripeContaId,
        timeoutMs: TIMEOUT_TELA_MS
      });
    } catch (erro) {
      // Log sem payload: tenant e o código/nome do erro, nunca o objeto do Stripe.
      const e = erro as { code?: string; name?: string };
      console.warn(
        `[recebimentos] releitura oportunista falhou (tenant ${tenantId}): ${e.code ?? e.name ?? "erro"}`
      );
    }
  }
}
