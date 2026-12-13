import { inject, injectable } from "tsyringe";
import { carimboDaResposta, obterStripe } from "../../../shared/infra/stripe/StripeClient";
import { EscritorContaRecebimento } from "./EscritorContaRecebimento";

/**
 * - `aplicado` — a conta foi lida e gravada (ou a linha já tinha leitura mais nova);
 * - `sem_acesso_confirmado` — `account_invalid` E a chave lê contas conectadas: a conta não é mais
 *   nossa. A marca (reversível) foi gravada;
 * - `sem_acesso_nao_confirmado` — `account_invalid`, mas a confirmação também falhou: pode ser a
 *   chave ou a rede. NADA é marcado.
 */
export type DesfechoReleitura =
  | "aplicado"
  | "sem_acesso_confirmado"
  | "sem_acesso_nao_confirmado";

interface Entrada {
  tenantId: string;
  /** Do NOSSO banco, sempre (invariante 1 também no gateway). */
  stripeContaId: string;
  /** Teto POR CHAMADA: 3 s no GET/POST, 4 s no webhook (plan T4.1). */
  timeoutMs: number;
}

/** O código do erro do Stripe (`account_invalid`, …), venha de onde vier. */
export function codigoDoErroStripe(erro: unknown): string | undefined {
  const codigo = (erro as { code?: unknown } | null)?.code;
  return typeof codigo === "string" ? codigo : undefined;
}

/**
 * Relê UMA conta de recebimento no Stripe e grava pelo escritor (core/0020, plan T4). Modo DIRETO:
 * sem cooldown, e erro de rede PROPAGA — quem chama decide (o webhook precisa do erro para devolver
 * a reivindicação do ledger; o GET o engole; o POST responde 503).
 *
 * ## O ramo da perda de acesso (o conserto do B1, na forma da revisão 3)
 *
 * Sem o evento `account.application.deauthorized` (endpoint não cadastrado, o incidente da 0013), o
 * único sintoma de uma conta desconectada é a releitura falhar. Três defesas independentes contra o
 * falso positivo:
 *
 * 1. **erro estreito** — só o código `account_invalid` (acesso revogado). Qualquer outro erro de
 *    permissão sobe como erro comum;
 * 2. **a confirmação exercita a MESMA permissão** — `accounts.list` lê contas conectadas. Uma chave
 *    restrita com leitura da conta da plataforma e SEM Connect falharia aqui também, e nada seria
 *    marcado. (A revisão 2 confirmava pela conta da plataforma, e essa chave passaria);
 * 3. **a marca é reversível** — `marcarSemAcesso`, desfeita pela primeira leitura que der certo.
 */
@injectable()
export class RelerContaStripeService {
  constructor(
    @inject(EscritorContaRecebimento) private readonly escritor: EscritorContaRecebimento
  ) {}

  async execute({ tenantId, stripeContaId, timeoutMs }: Entrada): Promise<DesfechoReleitura> {
    const stripe = obterStripe();
    const opcoes = { timeout: timeoutMs, maxNetworkRetries: 0 };

    const enviadoEm = Date.now();
    let conta;
    try {
      conta = await stripe.accounts.retrieve(stripeContaId, {}, opcoes);
    } catch (erro) {
      if (codigoDoErroStripe(erro) !== "account_invalid") {
        throw erro;
      }

      try {
        await stripe.accounts.list({ limit: 1 }, opcoes);
      } catch {
        return "sem_acesso_nao_confirmado";
      }

      await this.escritor.marcarSemAcesso(tenantId, stripeContaId);
      return "sem_acesso_confirmado";
    }

    const carimbo = new Date(carimboDaResposta(conta, enviadoEm) * 1000);
    await this.escritor.aplicar(tenantId, stripeContaId, conta, carimbo);
    return "aplicado";
  }
}
