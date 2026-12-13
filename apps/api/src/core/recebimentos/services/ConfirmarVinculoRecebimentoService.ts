import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ContaRecebimentoPainel } from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";
import { chaveDeProducao } from "../../../shared/infra/stripe/ambiente";
import { obterStripe, vinculoConfigurado } from "../../../shared/infra/stripe/StripeClient";
import { hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import {
  TOKEN_HISTORICO_COBRANCAS_DA_CONTA,
  type HistoricoCobrancasDaConta
} from "../HistoricoCobrancasDaConta";
import { EscritorContaRecebimento } from "./EscritorContaRecebimento";
import { RelerContaStripeService } from "./RelerContaStripeService";
import { vinculoIndisponivel, vinculoNaoPermitido } from "./IniciarVinculoRecebimentoService";
import { projetarContaRecebimento } from "./projetarContaRecebimento";
import { podeVincular } from "./regraVinculo";

/** Teto da troca do código e da releitura. O dono está esperando. */
const TIMEOUT_TOKEN_MS = 10_000;
const TIMEOUT_RELEITURA_MS = 3000;

const ACCT = /^acct_[A-Za-z0-9]+$/;

interface Entrada {
  tenantId: string;
  userId: string;
  code: string;
  state: string;
}

function vinculoExpirado(): AppError {
  return new AppError(
    "O pedido para ligar sua conta do Stripe expirou ou já foi usado. Tente de novo.",
    400,
    "VINCULO_EXPIRADO"
  );
}

function contaEmUso(): AppError {
  return new AppError(
    "Esta conta do Stripe já está ligada a outro estabelecimento no Aurea.",
    409,
    "CONTA_STRIPE_EM_USO"
  );
}

/** O código de autorização (`ac_…`) nunca vai para o log — a mensagem de erro do Stripe costuma ecoá-lo. */
export function redigirCodigo(texto: string): string {
  return texto.replace(/ac_[A-Za-z0-9]+/g, "ac_***");
}

/** O `P2002` foi no `stripeContaId` (a conta é de outro estabelecimento)? Senão, foi na PK `tenantId`. */
function conflitoNaConta(erro: unknown): boolean {
  const alvo = (erro as { meta?: { target?: unknown } } | null)?.meta?.target;
  return String(Array.isArray(alvo) ? alvo.join(",") : alvo ?? "").includes("stripeContaId");
}

function ehViolacaoDeUnicidade(erro: unknown): boolean {
  return (erro as { code?: unknown } | null)?.code === "P2002";
}

/**
 * `POST /recebimentos/vinculo/confirmar` (core/0041, #132) — o que o Stripe devolveu ao painel depois que o dono
 * autorizou o Aurea na conta Stripe que ele já tem.
 *
 * ## A ordem é a segurança (plano, E1–E15)
 *
 * 1. **Consome o `state` ANTES de tudo** (C5): `deleteMany` pelo hash, pelo estabelecimento e pelo usuário da SESSÃO.
 *    Sem `count === 1`, `400` e **nenhuma chamada ao Stripe** — trocar o mesmo código duas vezes REVOGA a conexão
 *    (duplo envio, F5, efeito duplo do React, aba duplicada). Desvio declarado do `tokenOpaco` (E15): o consumo vem
 *    antes do efeito, fora de transação, de propósito; um `503` depois dele perde o código, e o dono recomeça.
 * 2. **Pré-checa a regra** (C9): não vale ⇒ `409` ANTES de trocar o código (o código não usado vence sozinho).
 * 3. **Troca o código** com `maxNetworkRetries: 0` (o default da casa é 2; o SDK ainda repete uma vez num
 *    `ECONNRESET` — risco R7). Da resposta, lê SÓ `stripe_user_id`, `scope` e `livemode` (C8): os tokens obsoletos
 *    nunca são lidos, guardados nem registrados.
 * 4. **Valida** `acct_…`, `read_write` e o modo (`chaveDeProducao`: `sk_live_` E `rk_live_`). Fora disso, desfaz.
 * 5. **Escreve pelo escritor único, com a regra no `where`** (C10): mesma conta ⇒ `revincularMesma` (E4); sem linha ⇒
 *    `vincular`; senão ⇒ `trocarPorVinculada`. `count 0` ou regra que deixou de valer ⇒ desfaz e `409`.
 *    `P2002` no `stripeContaId` ⇒ a conta é de outro estabelecimento ⇒ `409 CONTA_STRIPE_EM_USO` (E6).
 * 6. **Relê** a conta (fail-open) e devolve o estado da tela.
 *
 * INVARIANTE 1: `tenantId` e `userId` vêm da sessão; o `acct_…` vem SÓ da resposta do Stripe à troca do código, feita
 * com a chave da plataforma — nunca do cliente. O `deauthorize` só toca conta que nenhum estabelecimento usa (E8).
 */
@injectable()
export class ConfirmarVinculoRecebimentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorContaRecebimento) private readonly escritor: EscritorContaRecebimento,
    @inject(RelerContaStripeService) private readonly reler: RelerContaStripeService,
    @inject(TOKEN_HISTORICO_COBRANCAS_DA_CONTA) private readonly historico: HistoricoCobrancasDaConta
  ) {}

  async execute({ tenantId, userId, code, state }: Entrada): Promise<ContaRecebimentoPainel> {
    if (!vinculoConfigurado()) {
      throw vinculoIndisponivel();
    }

    // 1. Uso único — antes de qualquer outra coisa.
    const consumido = await this.escritor.consumirEstadoOAuth(tenantId, userId, hashToken(state), new Date());
    if (consumido !== 1) {
      throw vinculoExpirado();
    }

    // 2. Pré-checagem barata (a de verdade é o `where` do passo 5).
    const antes = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
    if (!(await podeVincular(antes, tenantId, this.historico))) {
      throw vinculoNaoPermitido();
    }

    // 3 e 4. Troca do código e validação da resposta.
    const conta = await this.trocarCodigo(tenantId, code);

    // 5. Escrita.
    const agora = new Date();
    await this.gravar(tenantId, conta, agora);

    // 6. Releitura (fail-open) e o estado da tela.
    await this.escritor.liberarVerificacao(tenantId);
    try {
      await this.reler.execute({ tenantId, stripeContaId: conta, timeoutMs: TIMEOUT_RELEITURA_MS });
    } catch (erro) {
      const e = erro as { code?: string; name?: string };
      console.warn(
        `[recebimentos] releitura depois do vínculo falhou (tenant ${tenantId}): ${e.code ?? e.name ?? "erro"}`
      );
    }

    const linha = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
    const vincular = await podeVincular(linha, tenantId, this.historico);
    return projetarContaRecebimento(linha, true, vincular);
  }

  /** O `acct_…` da conta autorizada — ou erro. Nunca lê os tokens da resposta (C8; gate). */
  private async trocarCodigo(tenantId: string, code: string): Promise<string> {
    let resposta: { stripe_user_id?: string; scope?: string; livemode?: boolean };
    try {
      const r = await obterStripe().oauth.token(
        { grant_type: "authorization_code", code },
        { maxNetworkRetries: 0, timeout: TIMEOUT_TOKEN_MS }
      );
      resposta = { stripe_user_id: r.stripe_user_id, scope: r.scope, livemode: r.livemode };
    } catch (erro) {
      const e = erro as { type?: string; code?: string; message?: string };
      if (e.type === "StripeInvalidGrantError") {
        // Código vencido, já usado (inclusive pela repetição automática do SDK, R7) ou de outro modo.
        throw vinculoExpirado();
      }
      // Timeout depois de o Stripe ter aceitado: a conexão pode ter ficado pendurada sem `acct_` conhecido (R6).
      console.error(
        `[recebimentos] ⚠️ troca do código do vínculo falhou (tenant ${tenantId}): ${e.type ?? "erro"}` +
          `${e.code ? ` ${e.code}` : ""} — ${redigirCodigo(e.message ?? "(sem mensagem)")}` +
          " — a conexão pode ter ficado no Stripe sem conta no Aurea."
      );
      throw vinculoIndisponivel();
    }

    const conta = resposta.stripe_user_id;
    const modoOk = resposta.livemode === chaveDeProducao(env.STRIPE_SECRET_KEY);
    if (typeof conta !== "string" || !ACCT.test(conta) || resposta.scope !== "read_write" || !modoOk) {
      console.error(
        `[recebimentos] resposta inesperada na troca do código do vínculo (tenant ${tenantId}): ` +
          `conta ${typeof conta === "string" && ACCT.test(conta) ? "ok" : "inválida"}, ` +
          `escopo ${resposta.scope ?? "?"}, modo ${modoOk ? "ok" : "divergente"}.`
      );
      if (typeof conta === "string" && ACCT.test(conta)) {
        await this.desfazerSeOrfa(tenantId, conta);
      }
      throw vinculoIndisponivel();
    }
    return conta;
  }

  /** O passo 5. Toda escrita pelo escritor único, com a regra no `where`. */
  private async gravar(tenantId: string, conta: string, agora: Date): Promise<void> {
    try {
      const atual = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });

      if (atual?.stripeContaId === conta) {
        // A MESMA conta (C12b): não troca nada — mantém a origem e o carimbo.
        await this.escritor.revincularMesma(tenantId, conta, agora);
        return;
      }

      if (!atual) {
        await this.escritor.vincular(tenantId, conta, "vinculada", agora);
        return;
      }

      // Confere de novo, agora com a porta: a conta pode ter cobrado nos minutos em que o dono estava no Stripe.
      if (!(await podeVincular(atual, tenantId, this.historico))) {
        await this.desfazerSeOrfa(tenantId, conta);
        throw vinculoNaoPermitido();
      }
      const trocou = await this.escritor.trocarPorVinculada(tenantId, atual.stripeContaId, conta, agora);
      if (trocou !== 1) {
        await this.desfazerSeOrfa(tenantId, conta);
        throw vinculoNaoPermitido();
      }
    } catch (erro) {
      if (erro instanceof AppError) {
        throw erro;
      }
      if (ehViolacaoDeUnicidade(erro)) {
        if (conflitoNaConta(erro)) {
          // Ligada a OUTRO estabelecimento. Só desfaz se nenhum a usa VIVA (E8).
          await this.desfazerSeOrfa(tenantId, conta);
          throw contaEmUso();
        }
        // Conflito na PK: um `POST /cadastro` concorrente criou a linha (E6).
        const agoraLinha = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
        if (agoraLinha?.stripeContaId === conta) {
          return;
        }
        await this.desfazerSeOrfa(tenantId, conta);
        throw vinculoNaoPermitido();
      }
      const e = erro as { code?: string; name?: string };
      console.error(
        `[recebimentos] gravação do vínculo falhou (tenant ${tenantId}): ${e.code ?? e.name ?? "erro"}`
      );
      await this.desfazerSeOrfa(tenantId, conta);
      throw vinculoIndisponivel();
    }
  }

  /**
   * Desfaz a conexão que o OAuth acabou de criar — SÓ se nenhum estabelecimento usa a conta VIVA (D6/E8). Uma conexão
   * OAuth é da PLATAFORMA, não do estabelecimento: desfazer a de uma conta que outro estabelecimento usa cortaria o
   * recebimento dele. Best-effort: falha vira log (a conexão pendurada é inofensiva — R6).
   *
   * É a segunda leitura por `stripeContaId` fora do webhook (a outra é a reconciliação de pagamentos) e não devolve
   * nada a ninguém: só decide se desfaz.
   */
  private async desfazerSeOrfa(tenantId: string, conta: string): Promise<void> {
    try {
      const viva = await this.prisma.contaRecebimento.findFirst({
        where: { stripeContaId: conta, desconectadaEm: null },
        select: { tenantId: true }
      });
      if (viva) {
        return;
      }
      await obterStripe().oauth.deauthorize(
        { client_id: env.STRIPE_CONNECT_CLIENT_ID!, stripe_user_id: conta },
        { maxNetworkRetries: 0, timeout: TIMEOUT_TOKEN_MS }
      );
    } catch (erro) {
      const e = erro as { type?: string; code?: string; name?: string };
      console.error(
        `[recebimentos] ⚠️ não deu para desfazer a conexão do vínculo recusado (tenant ${tenantId}): ` +
          `${e.type ?? e.code ?? e.name ?? "erro"} — a conexão ficou no Stripe sem conta no Aurea.`
      );
    }
  }
}
