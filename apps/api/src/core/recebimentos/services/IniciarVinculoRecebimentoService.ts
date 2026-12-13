import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { SessaoVinculoRecebimento } from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";
import { obterStripe, vinculoConfigurado } from "../../../shared/infra/stripe/StripeClient";
import { gerarToken, hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import {
  TOKEN_HISTORICO_COBRANCAS_DA_CONTA,
  type HistoricoCobrancasDaConta
} from "../HistoricoCobrancasDaConta";
import { EscritorContaRecebimento } from "./EscritorContaRecebimento";
import { podeVincular } from "./regraVinculo";

/** Quanto vale o pedido de vínculo. O código do Stripe vale 5 min; 10 dá folga para o login no Stripe. */
export const VALIDADE_ESTADO_OAUTH_MS = 10 * 60 * 1000;

/** O caminho do painel para onde o Stripe devolve o dono. Cadastrado no Stripe (por modo) — ver `.env.example`. */
export const CAMINHO_RETORNO_VINCULO = "/recebimentos/vinculo";

export function vinculoIndisponivel(): AppError {
  return new AppError(
    "Ligar uma conta do Stripe que você já tem não está disponível no momento. Tente de novo mais tarde.",
    503,
    "RECEBIMENTOS_INDISPONIVEL"
  );
}

export function vinculoNaoPermitido(): AppError {
  return new AppError(
    "Sua conta de recebimento atual já recebeu pagamentos e não pode ser trocada. Para mudar algum dado, use o seu Stripe.",
    409,
    "VINCULO_NAO_PERMITIDO"
  );
}

interface Entrada {
  tenantId: string;
  userId: string;
}

/**
 * `POST /recebimentos/vinculo` (core/0041, #132) — a URL de autorização do OAuth do Stripe, para o dono ligar ao Aurea
 * a conta Stripe que ele JÁ TEM.
 *
 * - **A regra antes de tudo** (C9): sem conta, conta desconectada, ou conta que nunca cobrou (carimbo + porta das
 *   sessões de pagamento). Senão `409`, sem `state` nenhum gravado.
 * - **O `state`** é um portador de uso único (`tokenOpaco`): 32 bytes aleatórios, só o HASH no banco, preso ao
 *   estabelecimento E ao usuário da sessão, 10 minutos. Um pedido novo substitui o anterior.
 * - **A URL é montada no servidor só com dado de env** (`client_id`, `redirect_uri`): não existe redirecionamento
 *   aberto. `authorizeUrl` do SDK é local, sem rede. O `state` em claro só existe nesta resposta.
 */
@injectable()
export class IniciarVinculoRecebimentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorContaRecebimento) private readonly escritor: EscritorContaRecebimento,
    @inject(TOKEN_HISTORICO_COBRANCAS_DA_CONTA) private readonly historico: HistoricoCobrancasDaConta
  ) {}

  async execute({ tenantId, userId }: Entrada): Promise<SessaoVinculoRecebimento> {
    if (!vinculoConfigurado()) {
      throw vinculoIndisponivel();
    }

    const linha = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
    if (!(await podeVincular(linha, tenantId, this.historico))) {
      throw vinculoNaoPermitido();
    }

    const state = gerarToken();
    await this.escritor.guardarEstadoOAuth(
      tenantId,
      userId,
      hashToken(state),
      new Date(Date.now() + VALIDADE_ESTADO_OAUTH_MS)
    );

    const url = obterStripe().oauth.authorizeUrl({
      response_type: "code",
      // Explícito: o cliente memoizado não tem `clientId` global, e o SDK cairia num valor vazio.
      client_id: env.STRIPE_CONNECT_CLIENT_ID!,
      // A Stripe recusa `read_only` para plataformas; `read_write` é o escopo de quem cobra direto na conta.
      scope: "read_write",
      redirect_uri: `${env.APP_PAINEL_URL}${CAMINHO_RETORNO_VINCULO}`,
      state
    });
    return { url };
  }
}
