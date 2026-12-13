import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Estabelecimento } from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";
import { cobrancaConfigurada, obterStripe } from "../../../shared/infra/stripe/StripeClient";

interface Entrada {
  /** De `req.tenant.id` — nunca da requisição (invariante 1). */
  tenantId: string;
  /** De `req.user.id` — vai para o histórico como autor. */
  userId: string;
  /** Já validado e com trim pelo `NomeEstabelecimento` do contrato. */
  nome: string;
}

/**
 * O dono altera o nome do estabelecimento (core/0016).
 *
 * ## O que muda e o que NÃO muda
 *
 * Muda `Tenant.nome` — e com ele, sem código novo, o `agendar`, os e-mails e o WhatsApp, que leem
 * o nome do banco a cada chamada. **O `slug` não muda**: é o link que o lojista já divulgou.
 *
 * ## Histórico sempre encadeado (guard A6)
 *
 * A leitura do nome anterior e o update moram na MESMA transação, e o update é CONDICIONAL ao
 * nome que foi lido (`updateMany where { id, nome: anterior }`). Duas abas salvando ao mesmo
 * tempo (A→B e A→C) não produzem um histórico que "pula" de A para C: a segunda encontra o nome
 * já trocado, não atualiza nada, e responde `409`. Toda linha do histórico começa onde a anterior
 * terminou.
 */
@injectable()
export class AlterarNomeEstabelecimentoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, userId, nome }: Entrada): Promise<Estabelecimento> {
    const resultado = await this.prisma.$transaction(async (tx) => {
      const atual = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { nome: true, slug: true, stripeCustomerId: true }
      });
      if (!atual) {
        throw new AppError("Estabelecimento não encontrado.", 404, "TENANT_NOT_FOUND");
      }

      // Mesmo nome (o contrato já aplicou o trim): nada a gravar, nada a registrar.
      if (atual.nome === nome) {
        return { ...atual, alterou: false };
      }

      const { count } = await tx.tenant.updateMany({
        where: { id: tenantId, nome: atual.nome },
        data: { nome }
      });
      if (count === 0) {
        throw new AppError(
          "O nome acabou de ser alterado em outra janela. Recarregue a página e tente de novo.",
          409,
          "NOME_ALTERADO_EM_PARALELO"
        );
      }

      await tx.historicoNomeEstabelecimento.create({
        data: { tenantId, nomeAnterior: atual.nome, nomeNovo: nome, alteradoPor: userId }
      });

      return { ...atual, nome, alterou: true };
    });

    // DEPOIS do commit: o Stripe nunca participa da transação, e nunca a desfaz.
    if (resultado.alterou) {
      await this.sincronizarNoStripe(tenantId, resultado.stripeCustomerId, nome);
    }

    return { nome: resultado.nome, slug: resultado.slug };
  }

  /**
   * O nome do customer no Stripe — o que sai nas faturas. **Best-effort** (C7): é cosmético, e o
   * dono do estado é o nosso banco. Falhou ⇒ log, e o lojista recebe o `200` que merece.
   *
   * ⚠️ O `try` envolve TAMBÉM o `obterStripe()` (critique 11): qualquer erro que escapasse daqui
   * viraria `502`/`503` pelo `errorHandler` DEPOIS de o nome já ter sido gravado — o lojista veria
   * "falhou" sobre uma alteração que aconteceu.
   *
   * ⚠️ `timeout` curto e SEM retry (critique 1): os padrões do SDK são 80s × 3 tentativas, e esta
   * chamada é aguardada dentro do `PUT`. Um Stripe degradado prenderia a tela por minutos por
   * causa de um detalhe de fatura.
   */
  private async sincronizarNoStripe(
    tenantId: string,
    stripeCustomerId: string | null,
    nome: string
  ): Promise<void> {
    if (!stripeCustomerId || !cobrancaConfigurada()) return;
    try {
      await obterStripe().customers.update(
        stripeCustomerId,
        { name: nome },
        { timeout: 5000, maxNetworkRetries: 0 }
      );
    } catch (e) {
      // Sem o nome no log: é dado do lojista, e o `tenantId` basta para achar o caso.
      console.warn("[estabelecimento:nome] falha ao sincronizar no Stripe", {
        tenantId,
        erro: e instanceof Error ? e.message : String(e)
      });
    }
  }
}
