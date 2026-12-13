import { inject, injectable } from "tsyringe";
import { ObterConfigService } from "../config/ObterConfigService";
import type { Relogio } from "../../motor/Relogio";
import { hojeNoFuso } from "../../motor/tempo";

/** O dia civil de hoje no fuso do estabelecimento (agendamento/0044: a situação da promoção na tela). */
@injectable()
export class HojeDoTenant {
  constructor(
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute(tenantId: string): Promise<string> {
    const { timezone } = await this.obterConfig.execute({ tenantId });
    return hojeNoFuso(this.relogio.agora(), timezone);
  }
}
