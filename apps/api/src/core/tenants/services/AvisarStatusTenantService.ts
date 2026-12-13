import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { CategoriaSuspensao, TenantStatus } from "@aurea/contracts";
import { env } from "../../../env";
import {
  EnviarEmailService,
  ORCAMENTO_AVISO_CONTA
} from "../../../shared/infra/email/EnviarEmailService";
import { semDestino } from "../../../shared/infra/email/semDestino";
import type { FilaAvisosConta, ResultadoAviso } from "../../avisos/FilaAvisosConta";
import { montarEmailReativacao, montarEmailSuspensao } from "../emails/montarEmailStatusTenant";

/** Marcador de desenvolvimento quando `SUPORTE_EMAIL` falta (em produção a api nem sobe sem ele — D9). */
const SUPORTE_PADRAO_DEV = "suporte@aurea.app";

interface Entrada {
  tenantId: string;
  novoStatus: TenantStatus;
  /** Obrigatória ao suspender (o contrato garante na rota); ignorada ao reativar. */
  categoria?: CategoriaSuspensao;
}

interface EntradaEnvio extends Entrada {
  /** O dono a avisar — um job por dono (core/0037). */
  userId: string;
}

/**
 * Avisa o DONO do estabelecimento de que ele foi suspenso ou reativado (core/0035, #48).
 *
 * Chamado só pela alavanca do admin, e só quando a mudança de status teve efeito (o `semEfeito` não avisa:
 * repetir a suspensão não é notícia para o lojista).
 *
 * ## Duas metades (core/0037, D1, #146)
 *
 * - `execute()` — chamado na requisição do admin. Lê os donos (só o `id`) e **enfileira um job por dono**: uma falha no
 *   envio a um só repete o envio a ele. Devolve `void`, destacado: o corpo INTEIRO fica dentro do
 *   `Promise.resolve().then(...)` — um `throw` síncrono escaparia do `.catch` e viraria 500 depois do commit.
 * - `enviar()` — chamado pelo worker da fila. Relê tenant e dono e manda o e-mail; falhou ⇒ lança, e o BullMQ tenta de
 *   novo. **Aviso desatualizado é descartado**: se o `Tenant.status` atual não é mais o do job (suspendeu e reativou, e
 *   o job da suspensão atrasou numa retentativa), não sai — senão "foi suspenso" chegaria depois de "voltou ao ar".
 *   Resíduo aceito (R-10): suspender → reativar → suspender em ~15 min deixa o primeiro job casar o status de novo.
 *
 * ## Invariante 1
 *
 * Donos lidos por `{ tenantId, role: "owner" }` — o tenant é o alvo da alavanca, e o `tenantId` no `where` é o que
 * impede o `findMany` de alcançar os donos de outros estabelecimentos. O worker relê o dono por `{ id, tenantId, role }`:
 * um job com o par trocado termina em `"ausente"`. Operador e admin da conta não recebem: a decisão de falar com o
 * suporte é do dono.
 */
@injectable()
export class AvisarStatusTenantService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService,
    @inject("FilaAvisosConta") private readonly fila: FilaAvisosConta
  ) {}

  execute({ tenantId, novoStatus, categoria }: Entrada): void {
    void Promise.resolve()
      .then(() => this.enfileirar(tenantId, novoStatus, categoria))
      // Só a mensagem: o objeto do erro do ioredis/Prisma pode levar mais do que precisamos.
      .catch((e) => console.warn("[aviso-conta] falha no aviso", (e as Error)?.message ?? String(e)));
  }

  private async enfileirar(
    tenantId: string,
    novoStatus: TenantStatus,
    categoria: CategoriaSuspensao | undefined
  ): Promise<void> {
    const donos = await this.prisma.user.findMany({
      where: { tenantId, role: "owner" },
      select: { id: true }
    });
    // Sequencial e sem `Promise.all`: um dono com problema no enfileiramento não cala os outros.
    for (const dono of donos) {
      try {
        await this.fila.enfileirar({
          tipo: "status_tenant",
          tenantId,
          userId: dono.id,
          novoStatus,
          ...(categoria ? { categoria } : {})
        });
      } catch (e) {
        console.warn("[aviso-conta] falha ao enfileirar", (e as Error)?.message ?? String(e));
      }
    }
  }

  /** Chamado pelo worker. Erro de envio LANÇA, sem o destino na mensagem (G2 da 0037). */
  async enviar({ tenantId, userId, novoStatus, categoria }: EntradaEnvio): Promise<ResultadoAviso> {
    const [tenant, dono] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { nome: true, status: true } }),
      this.prisma.user.findFirst({
        where: { id: userId, tenantId, role: "owner" },
        select: { nome: true, email: true }
      })
    ]);
    if (!tenant || !dono) return "ausente";
    if (tenant.status !== novoStatus) return "desatualizado";

    const suporte = env.SUPORTE_EMAIL ?? SUPORTE_PADRAO_DEV;
    const conteudo =
      novoStatus === "suspenso"
        ? montarEmailSuspensao({
            nome: dono.nome,
            estabelecimento: tenant.nome,
            // A rota exige a categoria ao suspender; o fallback só protege um chamador futuro que a
            // esqueça — e escolhe a frase mais neutra, nunca a de "termos".
            categoria: categoria ?? "pendencia",
            suporte
          })
        : montarEmailReativacao({ nome: dono.nome, estabelecimento: tenant.nome, suporte });

    try {
      return await this.email.execute(dono.email, conteudo, ORCAMENTO_AVISO_CONTA);
    } catch (e) {
      // Erro novo, sem `cause`: a mensagem vai ao Redis (`failedReason`), ao log e ao alerta (G2).
      throw new Error(semDestino(e, dono.email));
    }
  }
}
