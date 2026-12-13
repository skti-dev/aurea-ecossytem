import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DIAS_MAXIMOS_SESSAO_CONSUMIDOR, DIAS_SESSAO_CONSUMIDOR } from "@aurea/contracts";
import { hashToken } from "../../../../shared/infra/tokens/tokenOpaco";
import type { Relogio } from "../../motor/Relogio";

interface Entrada {
  /** Do `req.tenant.id` (slug). */
  tenantId: string;
  /** Valor do cookie, como veio do navegador (não confiável). */
  token: string;
  /** `false` no `sair`: renovar e limpar o cookie na mesma resposta seria contraditório. */
  renovar: boolean;
}

export interface SessaoLida {
  consumidor: { id: string; email: string; nome: string | null; telefone: string | null };
  sessaoId: string;
  /** `true` quando a validade foi estendida agora: a rota regrava o cookie. */
  renovada: boolean;
}

const UM_DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Resolve o cookie `aurea.consumidor` numa sessão (agendamento/0023, D6), ou `null` = anônimo.
 *
 * INVARIANTE 1 — a sessão só vale no estabelecimento do slug: `sessao.tenantId` **e**
 * `consumidor.tenantId` têm de ser o `tenantId` da requisição. Qualquer divergência — cookie de
 * outro estabelecimento, sessão forjada, linha inconsistente — vira **anônimo, sem erro**: a tela
 * pública segue funcionando e ninguém descobre nada pela diferença. O `path` do cookie por slug é
 * defesa em profundidade; a barreira é esta comparação.
 *
 * Renovação (C14): no máximo uma escrita por dia por sessão, não uma por requisição.
 *
 * Teto absoluto (0024, C12 / #106): a sessão morre `DIAS_MAXIMOS_SESSAO_CONSUMIDOR` dias depois da
 * entrada, por mais que seja usada — a renovação nunca passa dele. Com "Minhas reservas" a sessão
 * expõe histórico, e um aparelho esquecido não pode ficar com esse acesso para sempre.
 */
@injectable()
export class LerSessaoConsumidorService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({ tenantId, token, renovar }: Entrada): Promise<SessaoLida | null> {
    // O token de sessão é `gerarToken()` (43 chars base64url). Lixo nem chega ao banco.
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

    const sessao = await this.prisma.sessaoConsumidor.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        tenantId: true,
        expiraEm: true,
        renovadaEm: true,
        criadoEm: true,
        consumidor: {
          select: { id: true, tenantId: true, email: true, nome: true, telefone: true }
        }
      }
    });

    const agora = this.relogio.agora();
    if (
      !sessao ||
      sessao.expiraEm <= agora ||
      sessao.tenantId !== tenantId ||
      sessao.consumidor.tenantId !== tenantId
    ) {
      return null;
    }

    const limite = sessao.criadoEm.getTime() + DIAS_MAXIMOS_SESSAO_CONSUMIDOR * UM_DIA_MS;
    if (agora.getTime() >= limite) return null;

    let renovada = false;
    if (renovar && agora.getTime() - sessao.renovadaEm.getTime() >= UM_DIA_MS) {
      const novoExpira = Math.min(agora.getTime() + DIAS_SESSAO_CONSUMIDOR * UM_DIA_MS, limite);
      // Encostada no teto, a validade não cresce mais: não escreve nem regrava o cookie à toa.
      if (novoExpira > sessao.expiraEm.getTime()) {
        await this.prisma.sessaoConsumidor.updateMany({
          where: { id: sessao.id, tenantId },
          data: { expiraEm: new Date(novoExpira), renovadaEm: agora }
        });
        renovada = true;
      }
    }

    const { id, email, nome, telefone } = sessao.consumidor;
    return { consumidor: { id, email, nome, telefone }, sessaoId: sessao.id, renovada };
  }
}
