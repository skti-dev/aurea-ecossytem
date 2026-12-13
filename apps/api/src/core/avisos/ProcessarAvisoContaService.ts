import { inject, injectable } from "tsyringe";
import { AvisarSenhaAlteradaService } from "../auth/services/AvisarSenhaAlteradaService";
import { AvisarStatusTenantService } from "../tenants/services/AvisarStatusTenantService";
import type { AvisoContaJob, ResultadoAviso } from "./FilaAvisosConta";

/**
 * A unidade de trabalho do worker de avisos de conta (core/0037): despacha o job ao `enviar` do serviço dono do aviso.
 * O envio mora em cada serviço (e não aqui) para que o render de cada aviso continue importado por um arquivo só — o
 * G2 do `senhaAlterada.gate.spec.ts` depende disso.
 *
 * Erro do envio PROPAGA: é o que faz o BullMQ tentar de novo.
 */
@injectable()
export class ProcessarAvisoContaService {
  constructor(
    @inject(AvisarSenhaAlteradaService) private readonly senha: AvisarSenhaAlteradaService,
    @inject(AvisarStatusTenantService) private readonly status: AvisarStatusTenantService
  ) {}

  execute(job: AvisoContaJob): Promise<ResultadoAviso> {
    switch (job.tipo) {
      case "senha_alterada":
        return this.senha.enviar({ tenantId: job.tenantId, userId: job.userId, via: job.via });
      case "status_tenant":
        return this.status.enviar({
          tenantId: job.tenantId,
          userId: job.userId,
          novoStatus: job.novoStatus,
          categoria: job.categoria
        });
    }
  }
}
