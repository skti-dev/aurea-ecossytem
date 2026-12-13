import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type {
  RessincronizarAssinaturaSaida,
  ResultadoAuditoria,
  ResultadoRessincronizacaoAdmin
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { cobrancaConfigurada } from "../../../../shared/infra/stripe/StripeClient";
import {
  RessincronizarAssinaturaService,
  type ResultadoRessincronizacao
} from "../../../billing/services/RessincronizarAssinaturaService";
import { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";

const MODULE_KEY = "agendamento";

interface Entrada {
  tenantId: string;
  motivo: string;
  admin: { id: string; email: string };
  ip?: string;
}

/**
 * ⚠️ Trava de TIPO (core/0043, CR7): todo resultado do serviço de billing tem de existir no enum do
 * contrato. Se o `RessincronizarAssinaturaService` ganhar um resultado novo, isto deixa de ser `true`
 * e o typecheck da api quebra aqui — antes de a tela receber um valor que o `.parse` recusaria.
 */
type CabeNoContrato = Exclude<ResultadoRessincronizacao, ResultadoRessincronizacaoAdmin> extends never
  ? true
  : false;
const cabeNoContrato: CabeNoContrato = true;
void cabeNoContrato;

/**
 * Como cada desfecho vai para a trilha. Exaustivo pelo tipo: um resultado novo sem linha aqui não
 * compila.
 *
 * - `aplicado` — o estado do Stripe foi gravado (mesmo que igual ao de antes);
 * - nada a fazer (`fora_de_ordem`, `sem_*`, `tenant_suspenso`) — `sem_efeito`, como suspender quem já
 *   está suspenso;
 * - o Stripe devolveu algo que não é deste tenant/linha — `recusado`: a 0013 recusa, nunca "corrige".
 */
const NA_TRILHA: Record<ResultadoRessincronizacao | "tenant_suspenso", ResultadoAuditoria> = {
  aplicado: "aplicado",
  fora_de_ordem: "sem_efeito",
  sem_linha: "sem_efeito",
  sem_cobranca: "sem_efeito",
  sem_assinatura: "sem_efeito",
  tenant_suspenso: "sem_efeito",
  customer_divergente: "recusado",
  sub_de_outra_linha: "recusado"
};

/**
 * **E2** — ressincronizar a assinatura de um estabelecimento com o Stripe (core/0043, #72).
 *
 * É o `pnpm --filter @aurea/api ressincronizar <slug>` (0013) levado para a área administrativa: o
 * incidente "o lojista ligou dizendo que perdeu o acesso" é recorrente e voltado ao cliente, e resolvê-lo
 * por SSH era o `psql` da operação que a 0008 aboliu, com outro nome.
 *
 * ## Por que isto não é "escrever em `Subscription` por fora"
 *
 * A 0008 proíbe o admin de escrever na assinatura porque isso criaria um **segundo dono** do estado, que o
 * próximo webhook sobrescreveria. Aqui o motivo se inverte: a ressincronização reafirma que o dono é o
 * Stripe. `core/admin` não escreve **direto** em `Subscription` (o `routes.gate.spec.ts` continua
 * proibindo); a escrita é **transitiva**, pelo caminho único do billing (`RessincronizarAssinaturaService`
 * → `AplicarAssinaturaStripeService`), que confere o customer do tenant e recusa — nunca corrige — o que
 * não for dele. A E1 faz o mesmo pela convergência.
 *
 * ## Invariante 1
 *
 * Escopo = o tenant do path, lido pela PK. O alvo do billing é `(tenantId, "agendamento")`, e o passo 0
 * do serviço da 0013 impede a listagem sem `customer` no Stripe. Nada é devolvido além do desfecho.
 *
 * ## O freio de plataforma
 *
 * Tenant **suspenso** não tem a assinatura mexida — nem para corrigir —, como no script
 * (`scripts/ressincronizar.ts`). Responde `tenant_suspenso` sem chamar o Stripe, e a tentativa fica na
 * trilha como `sem_efeito`.
 *
 * ## A auditoria (CR1)
 *
 * Vai por `registrarNa`, numa transação própria, **depois** da aplicação. Não pelo `registrar`, que
 * engole a falha: com ele, uma auditoria que falhasse sumiria em silêncio com resposta `200`. Assim, se a
 * linha não for gravada, a resposta é `500` e o operador repete — a ação é idempotente. O que não existe
 * é atomicidade entre "aplicou" e "registrou" (a escrita é do billing, com a transação dele; R5 da spec).
 *
 * Exceção na ida ao Stripe: a tentativa vai para a trilha como `recusado` (pelo `registrar`, que nunca
 * lança, para não esconder o erro original) e o erro **sobe** — o `errorHandler` transforma `StripeError`
 * em `502 COBRANCA_INDISPONIVEL`.
 */
@injectable()
export class RessincronizarAssinaturaTenantService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RessincronizarAssinaturaService)
    private readonly ressincronizar: RessincronizarAssinaturaService,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ tenantId, motivo, admin, ip }: Entrada): Promise<RessincronizarAssinaturaSaida> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, status: true }
    });

    if (!tenant) {
      throw new AppError("Estabelecimento não encontrado.", 404, "TENANT_NOT_FOUND");
    }

    // Sem Stripe configurado não há o que perguntar — e nada foi tentado, então nada vai à trilha.
    if (!cobrancaConfigurada()) {
      throw new AppError(
        "A cobrança não está configurada neste ambiente.",
        503,
        "COBRANCA_INDISPONIVEL"
      );
    }

    const linhaDaTrilha = (resultado: ResultadoAuditoria) => ({
      adminId: admin.id,
      adminEmail: admin.email,
      acao: "tenant.assinatura_ressincronizada" as const,
      resultado,
      tenantId,
      motivo,
      ip
    });

    let saida: RessincronizarAssinaturaSaida;

    if (tenant.status !== "ativo") {
      saida = { tenantId, resultado: "tenant_suspenso", statusStripe: null, fimDoPeriodo: null };
    } else {
      try {
        const desfecho = await this.ressincronizar.execute({ tenantId, moduleKey: MODULE_KEY });
        saida = {
          tenantId,
          resultado: desfecho.resultado,
          statusStripe: desfecho.status ?? null,
          fimDoPeriodo: desfecho.fimDoPeriodo ?? null
        };
      } catch (erro) {
        await this.auditoria.registrar(linhaDaTrilha("recusado"));
        throw erro;
      }
    }

    await this.prisma.$transaction((tx) =>
      this.auditoria.registrarNa(tx, linhaDaTrilha(NA_TRILHA[saida.resultado]))
    );

    return saida;
  }
}
