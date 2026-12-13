import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Personalizacao, TipoImagemPersonalizacao } from "@aurea/contracts";
import type { IStorageProvider } from "../../../../shared/infra/storage/IStorageProvider";
import { mapPersonalizacao, personalizacaoSelect } from "../selects";

interface Entrada {
  tenantId: string;
  tipo: TipoImagemPersonalizacao;
}

/**
 * Remove a imagem de marca (logo/ícone) do tenant (0008): zera a chave no banco e apaga o
 * objeto no R2. Isolamento por `tenantId` (da sessão). Sem linha ⇒ nada a fazer (padrões).
 */
@injectable()
export class RemoverImagemPersonalizacaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("StorageProvider") private readonly storage: IStorageProvider
  ) {}

  async execute({ tenantId, tipo }: Entrada): Promise<Personalizacao> {
    const atual = await this.prisma.personalizacaoAgendamento.findUnique({
      where: { tenantId },
      select: { logoKey: true, iconeFundoKey: true }
    });
    if (!atual) {
      return mapPersonalizacao(null);
    }

    const chave = tipo === "logo" ? atual.logoKey : atual.iconeFundoKey;
    const dados = tipo === "logo" ? { logoKey: null } : { iconeFundoKey: null };
    const row = await this.prisma.personalizacaoAgendamento.update({
      where: { tenantId },
      data: dados,
      select: personalizacaoSelect
    });

    if (chave && this.storage.configurado()) {
      try {
        await this.storage.remover(chave);
      } catch {
        // best-effort: um objeto órfão no bucket não deve falhar a remoção lógica.
      }
    }

    return mapPersonalizacao(row);
  }
}
