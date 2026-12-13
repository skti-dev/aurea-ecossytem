import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { podeCobrar, type TenantAdminDetalhe } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { situacaoDaLinha } from "../../../subscriptions/services/EntitlementsService";
import { estadoDaLinha } from "../../../recebimentos/services/projetarContaRecebimento";

const MODULE_KEY = "agendamento";

/**
 * **L2** — um estabelecimento, em detalhe (0008).
 *
 * ⚠️ **O escopo desta leitura é UM tenant, e isso muda tudo sobre as consultas derivadas.**
 *
 * A exceção declarada autoriza L1 e L3 a **cruzar** tenants. Ela nunca autorizou **consultar
 * sem `tenantId`** — e a diferença é fácil de perder de vista justamente aqui, onde o
 * diretório inteiro tem licença para não filtrar. Achado **A1** do `invariantes-guard`, que
 * construiu o cenário:
 *
 * > `user.findFirst({ where: { role: "owner" } })` — sem `tenantId` — devolve o primeiro owner
 * > da tabela `users` inteira, ou seja, o dono de OUTRO estabelecimento. A tela o mostra como
 * > dono deste, e o admin liga para a pessoa errada, ou suspende com base nela.
 *
 * Por isso **todas** as consultas derivadas abaixo carregam `where: { tenantId }`, e há um
 * teste que devolve um usuário de outro tenant no mock para provar que ele não entra na
 * resposta.
 *
 * ## O que entra, e por quê
 *
 * Só o que atendimento precisa: com quem falar (`owner`), quantas contas existem, as datas da
 * cobrança e o ponteiro do Stripe para achar o cliente no dashboard. **Nenhum** dado de
 * consumidor-final, de reserva ou de configuração de módulo — ver `spec.md` §Invariantes.
 *
 * ## core/0043
 *
 * - Os dois carimbos da assinatura (`sincronizadoEm`, `reconciliadoEm`, #72), direto da linha.
 * - A conta de recebimento (#133), pela PK `tenantId`, com `select` explícito: só os campos que decidem
 *   o estado + `stripeContaId`, `origem`, `sincronizadoEm`. ⚠️ A api **não** passa esta saída pelo zod
 *   (`routes.ts`), então quem fecha a projeção é o `select` + o objeto literal abaixo, campo a campo e
 *   **sem spread** — um `{ ...conta }` mandaria para a rede a verificação financeira do titular
 *   (pendências, prazo, Pix, repasses), que o painel não mostra nem ao operador do lojista (G1).
 *
 * ## core/0050
 *
 * - `cobranca.cobravelNoStripe` (#230): a assinatura tem cobrança viva no Stripe (id gravado ∧ espelho `ativa`). O
 *   `select` passa a ler o `stripeSubscriptionId` só para derivar o booleano; o `routes.gate.spec.ts` trava que ele
 *   não aparece em outro lugar deste arquivo e que não há spread de `sub`, `situacao` ou `conta`.
 */
@injectable()
export class DetalharTenantService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(tenantId: string): Promise<TenantAdminDetalhe> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        nome: true,
        slug: true,
        status: true,
        createdAt: true,
        stripeCustomerId: true
      }
    });

    if (!tenant) {
      throw new AppError("Estabelecimento não encontrado.", 404, "TENANT_NOT_FOUND");
    }

    const [usuarios, owner, sub, conta] = await Promise.all([
      // ⚠️ `tenantId` obrigatório — sem ele isto contaria os usuários da plataforma inteira.
      this.prisma.user.count({ where: { tenantId } }),
      // ⚠️ `tenantId` obrigatório — ver o bloco no topo da classe. É O achado A1.
      this.prisma.user.findFirst({
        where: { tenantId, role: "owner" },
        select: { nome: true, email: true },
        orderBy: { createdAt: "asc" }
      }),
      this.prisma.subscription.findUnique({
        where: { tenantId_moduleKey: { tenantId, moduleKey: MODULE_KEY } },
        select: {
          status: true,
          trialEndsAt: true,
          fimDoPeriodo: true,
          cancelaNoFimDoPeriodo: true,
          pagamentoPendente: true,
          cobrancaPausada: true,
          // core/0050: só para derivar `cobravelNoStripe` — o id NUNCA sai na resposta (ver o literal abaixo).
          stripeSubscriptionId: true,
          planoKey: true,
          sincronizadoEm: true,
          reconciliadoEm: true
        }
      }),
      // core/0043: PK = `tenantId` (`schema.prisma`, `ContaRecebimento`). `select` explícito — ver o topo.
      this.prisma.contaRecebimento.findUnique({
        where: { tenantId },
        select: {
          desconectadaEm: true,
          semAcessoDesde: true,
          recusada: true,
          cadastroEnviado: true,
          cobrancasHabilitadas: true,
          pendenciasAbertas: true,
          stripeContaId: true,
          origem: true,
          sincronizadoEm: true
        }
      })
    ]);

    const estadoConta = estadoDaLinha(conta);

    const situacao = sub ? situacaoDaLinha(sub, new Date()) : null;

    return {
      id: tenant.id,
      nome: tenant.nome,
      slug: tenant.slug,
      status: tenant.status,
      criadoEm: tenant.createdAt,
      stripeCustomerId: tenant.stripeCustomerId,
      usuarios,
      owner,
      assinatura: situacao
        ? { estado: situacao.estado, plano: situacao.planoKey, liberado: situacao.liberado }
        : null,
      cobranca:
        situacao && sub
          ? {
            trialEndsAt: situacao.trialEndsAt,
            fimDoPeriodo: situacao.fimDoPeriodo,
            cancelaNoFimDoPeriodo: situacao.cancelaNoFimDoPeriodo,
              pagamentoPendente: situacao.pagamentoPendente,
              // core/0035: o espelho da pausa, direto da linha (não é regra de acesso).
              cobrancaPausada: sub.cobrancaPausada,
              // core/0050 (#230): o MESMO filtro da varredura da reconciliação
              // (`core/subscriptions/services/ReconciliarAssinaturasService.ts`, `convergirCobrancas`). Um booleano,
              // nunca o id nem o status cru. `Boolean(...)`, não `!== null`: num mock sem o campo daria `true`.
              cobravelNoStripe: Boolean(sub.stripeSubscriptionId) && sub.status === "ativa",
              // core/0043 (#72): espelhos da linha, não regra de acesso.
              sincronizadoEm: sub.sincronizadoEm,
              reconciliadoEm: sub.reconciliadoEm
            }
          : null,
      // core/0043 (#133): literal campo a campo, SEM spread (ver o topo da classe).
      recebimento: {
        estado: estadoConta,
        podeCobrar: podeCobrar(estadoConta),
        origem: conta?.origem ?? null,
        stripeContaId: conta?.stripeContaId ?? null,
        sincronizadoEm: conta?.sincronizadoEm ?? null
      }
    };
  }
}
