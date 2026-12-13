import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { SessaoCadastroRecebimento } from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";
import { cobrancaConfigurada, obterStripe } from "../../../shared/infra/stripe/StripeClient";
import { comChaveDeIdempotencia } from "../../../shared/infra/stripe/idempotencia";
import { EscritorContaRecebimento } from "./EscritorContaRecebimento";
import { RelerContaStripeService, type DesfechoReleitura } from "./RelerContaStripeService";
import { estadoDaLinha } from "./projetarContaRecebimento";

/** Teto das chamadas deste fluxo (criar conta, gerar link, reler). O dono está esperando. */
const TIMEOUT_CADASTRO_MS = 10_000;
const TIMEOUT_RELEITURA_MS = 3000;

interface Entrada {
  tenantId: string;
}

function indisponivel(): AppError {
  return new AppError(
    "O recebimento online não está disponível no momento. Tente de novo mais tarde.",
    503,
    "RECEBIMENTOS_INDISPONIVEL"
  );
}

function emAndamento(): AppError {
  return new AppError(
    "Seu cadastro já está sendo preparado. Tente de novo em instantes.",
    409,
    "CADASTRO_EM_ANDAMENTO"
  );
}

/**
 * core/0041 (C14, E14): a conta que o lojista JÁ TINHA no Stripe (vinculada pelo OAuth) não foi criada pela plataforma,
 * e o link de cadastro hospedado (Account Link) não serve para ela. Pendências se resolvem no Stripe dele.
 */
function contaVinculada(): AppError {
  return new AppError(
    "Esta é a conta que você já tinha no Stripe. Resolva as pendências pelo seu Stripe.",
    409,
    "CONTA_VINCULADA"
  );
}

function ehViolacaoDeUnicidade(erro: unknown): boolean {
  return (erro as { code?: unknown } | null)?.code === "P2002";
}

/**
 * `POST /recebimentos/cadastro` (core/0020, plan T7) — o link do cadastro HOSPEDADO pelo Stripe.
 * Cria a conta conectada na primeira vez; depois, reusa. O link é gerado na hora e nunca guardado.
 *
 * (Não confundir com o `IniciarCadastroService` do onboarding — o cadastro do ESTABELECIMENTO, 0006.)
 *
 * INVARIANTE 1: o `tenantId` vem de `req.tenant`; toda chamada ao Stripe leva um `acct_…` do NOSSO
 * banco, e a única sem ele — a criação — leva a chave de idempotência derivada do tenant.
 */
@injectable()
export class IniciarCadastroRecebimentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorContaRecebimento) private readonly escritor: EscritorContaRecebimento,
    @inject(RelerContaStripeService) private readonly reler: RelerContaStripeService
  ) {}

  async execute({ tenantId }: Entrada): Promise<SessaoCadastroRecebimento> {
    if (!cobrancaConfigurada()) {
      throw indisponivel();
    }

    try {
      const conta = await this.resolverConta(tenantId);

      /**
       * core/0041 (E14): conferido em TODO caminho que devolve a conta da linha (também depois da releitura) — aqui,
       * pelo `acct_…` que vai receber o link. Uma conta recém-criada pela troca é `criada` e passa.
       */
      const destino = await this.prisma.contaRecebimento.findUnique({
        where: { tenantId },
        select: { stripeContaId: true, origem: true }
      });
      if (destino?.stripeContaId === conta && destino.origem === "vinculada") {
        throw contaVinculada();
      }

      const link = await obterStripe().accountLinks.create(
        {
          account: conta,
          type: "account_onboarding",
          // Só de env do servidor: não existe redirecionamento aberto.
          refresh_url: `${env.APP_PAINEL_URL}/recebimentos?cadastro=expirado`,
          return_url: `${env.APP_PAINEL_URL}/recebimentos?cadastro=retorno`
        },
        { timeout: TIMEOUT_CADASTRO_MS }
      );

      // A primeira leitura na volta do Stripe precisa reler, mesmo dentro do cooldown.
      await this.escritor.liberarVerificacao(tenantId);

      return { url: link.url };
    } catch (erro) {
      if (erro instanceof AppError) {
        throw erro;
      }
      if ((erro as { type?: unknown } | null)?.type === "StripeIdempotencyError") {
        // A mesma chave ainda em voo: com os parâmetros determinísticos (sem `email`, plan T1),
        // só acontece em concorrência de verdade.
        throw emAndamento();
      }
      /**
       * A MENSAGEM do Stripe vai para o log (e só para o log): é ela que diz o que falta — o caso
       * real de 2026-09-25 foi "You can only create new accounts if you've signed up for Connect",
       * sem `code` nenhum, e só o tipo do erro não dizia nada. As mensagens do Stripe descrevem a
       * CONFIGURAÇÃO da plataforma, não dado de ninguém.
       */
      const e = erro as { code?: string; type?: string; name?: string; message?: string };
      console.error(
        `[recebimentos] cadastro falhou (tenant ${tenantId}): ${e.type ?? e.name ?? "erro"}` +
          `${e.code ? ` ${e.code}` : ""} — ${e.message ?? "(sem mensagem)"}`
      );
      // O detalhe fica no log; a resposta não diz nada do gateway.
      throw indisponivel();
    }
  }

  /** O `acct_…` que vai receber o link — criando ou trocando a conta quando for o caso. */
  private async resolverConta(tenantId: string): Promise<string> {
    const linha = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });

    if (!linha) {
      return this.criarPrimeira(tenantId);
    }

    // core/0041 (C14): vinculada que não foi desconectada pelo evento ⇒ nem chama o Stripe.
    if (linha.origem === "vinculada" && !linha.desconectadaEm && !linha.semAcessoDesde) {
      throw contaVinculada();
    }

    // Terminal (evento assinado): conectar de novo é criar outra conta.
    if (linha.desconectadaEm) {
      return this.trocarConta(tenantId, linha.stripeContaId, linha.desconectadaEm);
    }

    /**
     * Viva ou sem acesso inferido: relê DIRETO antes de decidir (o banco pode estar até 15 min
     * atrasado — nota 9 do painel na crítica). A troca de conta por perda de acesso exige a ação do
     * dono (este POST) E duas confirmações: se a linha ainda não estava marcada, a primeira
     * releitura só marca, e confirmamos de novo antes de trocar.
     */
    let desfecho: DesfechoReleitura;
    try {
      desfecho = await this.relerDireto(tenantId, linha.stripeContaId);
      if (desfecho === "sem_acesso_confirmado" && !linha.semAcessoDesde) {
        desfecho = await this.relerDireto(tenantId, linha.stripeContaId);
      }
    } catch (erro) {
      if (linha.semAcessoDesde) {
        // Na dúvida, NUNCA cria conta nova.
        throw erro;
      }
      // Viva: não decide o 409 por dado velho. Segue para o link, e quem decide é o Stripe.
      const e = erro as { code?: string; name?: string };
      console.warn(
        `[recebimentos] releitura antes do cadastro falhou (tenant ${tenantId}): ${e.code ?? e.name ?? "erro"}`
      );
      return linha.stripeContaId;
    }

    if (desfecho === "sem_acesso_confirmado") {
      const marcada = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
      return this.trocarConta(
        tenantId,
        linha.stripeContaId,
        marcada?.semAcessoDesde ?? new Date()
      );
    }

    if (desfecho === "sem_acesso_nao_confirmado") {
      if (linha.semAcessoDesde) {
        throw indisponivel();
      }
      return linha.stripeContaId;
    }

    // Aplicado: decide pelo estado RECÉM-lido.
    const atual = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
    if (atual && estadoDaLinha(atual) === "ativa" && atual.pendenciasAbertas === 0) {
      throw new AppError(
        "Sua conta de recebimento já está ativa. Para mudar algum dado, use o seu Stripe.",
        409,
        "CONTA_JA_ATIVA"
      );
    }
    return atual?.stripeContaId ?? linha.stripeContaId;
  }

  private relerDireto(tenantId: string, stripeContaId: string): Promise<DesfechoReleitura> {
    return this.reler.execute({ tenantId, stripeContaId, timeoutMs: TIMEOUT_RELEITURA_MS });
  }

  /**
   * A primeira conta. Dois cliques simultâneos recebem a MESMA conta do Stripe (mesma chave de
   * idempotência) e um deles bate `P2002` no `create` — nesse caso relê POR TENANT e só segue se a
   * linha tiver o mesmo `acct_`. Nunca "segue com a linha que achou" por outra chave (ajuste 1 do
   * isolamento no `invariantes-guard`).
   */
  private async criarPrimeira(tenantId: string): Promise<string> {
    const conta = await this.criarContaStripe(tenantId, 0);
    try {
      await this.escritor.vincular(tenantId, conta);
      return conta;
    } catch (erro) {
      if (!ehViolacaoDeUnicidade(erro)) {
        throw erro;
      }
      const atual = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
      if (atual?.stripeContaId === conta) {
        return conta;
      }
      console.error(
        `[recebimentos] P2002 ao vincular com conta divergente (tenant ${tenantId}).`
      );
      throw emAndamento();
    }
  }

  /**
   * Reconexão EXPLÍCITA do dono. A `geracao` (o instante da perda de acesso) entra na chave de
   * idempotência: uma reconexão legítima NÃO recebe a conta antiga de volta pelo cache do Stripe.
   */
  private async trocarConta(
    tenantId: string,
    stripeContaIdAntigo: string,
    marco: Date
  ): Promise<string> {
    const nova = await this.criarContaStripe(tenantId, marco.getTime());
    const trocou = await this.escritor.reconectar(tenantId, stripeContaIdAntigo, nova);
    if (trocou === 1) {
      return nova;
    }

    // Outra requisição já reconectou: segue com o que está lá, se for outra conta.
    const atual = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } });
    if (atual && atual.stripeContaId !== stripeContaIdAntigo) {
      return atual.stripeContaId;
    }
    throw emAndamento();
  }

  /**
   * Accounts v1 com propriedades de CONTROLADOR (plan T1) — o modelo D1: o lojista é o vendedor
   * oficial, com painel Stripe completo (IMUTÁVEL depois de criada), paga as tarifas, e o risco de
   * saldo negativo é do Stripe.
   *
   * - **sem `email`**: parâmetros determinísticos por tenant, então a mesma chave de idempotência
   *   nunca chega com parâmetros diferentes. O cadastro do Stripe coleta o e-mail, com prova;
   * - **sem `capabilities`**: com painel completo, quem as gerencia são o Stripe e o titular;
   * - `metadata.tenantId` existe só para achar conta órfã pelo dashboard. **Nunca é lido de volta**
   *   (gate `contaRecebimentoWriters.gate.spec.ts`).
   */
  private async criarContaStripe(tenantId: string, geracao: number): Promise<string> {
    /**
     * ⚠️ O Stripe guarda por 24 h a resposta de uma chave de idempotência — INCLUSIVE quando é
     * erro. Caso real (2026-09-25, teste funcional): o primeiro clique foi antes de o Connect
     * estar ativado, e o "signed up for Connect" ficou gravado na chave do estabelecimento; depois
     * de ativar, todo clique recebia o mesmo erro do cache (`idempotent-replayed: true`).
     *
     * O ramo "erro repetido do cache ⇒ uma tentativa com chave nova" mora em
     * `shared/infra/stripe/idempotencia.ts` desde a agendamento/0029, que o usa também. A dedupe do
     * clique duplo continua valendo no caminho normal; o que se perde é só ela no raro "erro antigo +
     * clique duplo" — e aí o `P2002` do `vincular` segura o banco (a conta extra fica inerte no Stripe).
     */
    return comChaveDeIdempotencia(
      `aurea-conta-recebimento:${tenantId}:${geracao}`,
      (chave) => this.criarComChave(tenantId, chave),
      `conta de recebimento, tenant ${tenantId}`
    );
  }

  private async criarComChave(tenantId: string, idempotencyKey: string): Promise<string> {
    const conta = await obterStripe().accounts.create(
      {
        country: "BR",
        controller: {
          stripe_dashboard: { type: "full" },
          fees: { payer: "account" },
          losses: { payments: "stripe" },
          requirement_collection: "stripe"
        },
        metadata: { tenantId }
      },
      { idempotencyKey, timeout: TIMEOUT_CADASTRO_MS }
    );
    return conta.id;
  }
}
