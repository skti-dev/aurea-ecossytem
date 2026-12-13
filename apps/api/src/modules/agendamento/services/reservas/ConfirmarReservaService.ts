import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ConfirmarReservaResponse } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import type { Relogio } from "../../motor/Relogio";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { OfertaPagamentoService } from "../pagamentos/OfertaPagamentoService";
import { conferirDonoDoHold } from "./conferirDonoDoHold";
import { posConfirmacao } from "./confirmarReservaDoHold";
import {
  OcupacaoEmDisputa,
  OcupacaoIndisponivel,
  comTransacaoDeOcupacao,
  erroDisputaNoProprioHold,
  garantirOcupacaoLivre
} from "./ocupacao";

interface Entrada {
  tenantId: string;
  reservaId: string;
  nome: string;
  telefone: string;
  email?: string;
  segredoHold: string;
  /**
   * Sessão do consumidor (0023), vinda SÓ da rota (`req.consumidor`, já conferida contra o tenant
   * do slug). Com ela: o e-mail gravado é o da sessão — provado — e não o do corpo (D8), e nome e
   * telefone ficam lembrados no cadastro (D12).
   */
  sessao?: { consumidorId: string; email: string };
}

/**
 * Confirma um hold → cria a reserva `confirmada` + revela o token self-service. (0003)
 *
 * INVARIANTE 1: busca por `{ id, tenantId, status: hold }` (nunca `findUnique(id)`). Valida
 * que o hold ainda é válido (não expirou) E que o segredo é o dono da trava no Redis — só
 * quem segurou pode confirmar. Libera a trava efêmera (o slot passa a ser protegido pela
 * reserva confirmada no banco, via `ReservasOcupadasPrisma`).
 *
 * 0029 (pagamento online), ANTES de qualquer escrita ou liberação de trava:
 * - estabelecimento com cobrança OBRIGATÓRIA e oferta não nula ⇒ `409 PAGAMENTO_OBRIGATORIO` (senão o
 *   cliente pularia o pagamento chamando a rota direto). Só a oferta nula — estado do servidor — dispensa;
 * - já existe pagamento em andamento para a reserva ⇒ `409 PAGAMENTO_EM_ANDAMENTO`: depois de tentar
 *   pagar, o caminho do "pagar no local" é `…/pagamento/no-local`.
 * E a transição virou CONDICIONAL (`status: hold` e `expiraEm > agora` no `where`): com a finalização do
 * pagamento pelo webhook, duas confirmações da mesma reserva ficaram possíveis.
 */
@injectable()
export class ConfirmarReservaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject(AgendarNotificacaoService)
    private readonly notificacoes: AgendarNotificacaoService,
    @inject(OfertaPagamentoService) private readonly ofertas: OfertaPagamentoService
  ) {}

  async execute({
    tenantId,
    reservaId,
    nome,
    telefone,
    email,
    segredoHold,
    sessao
  }: Entrada): Promise<ConfirmarReservaResponse> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId, status: "hold" },
      include: { itens: true }
    });
    if (!reserva) {
      throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    }

    const agora = this.relogio.agora();
    if (!reserva.expiraEm || reserva.expiraEm <= agora) {
      throw new AppError("A reserva expirou. Escolha o horário novamente.", 409, "HOLD_EXPIRADO");
    }

    // TODAS as travas do carrinho têm de pertencer a este segredo (só quem segurou confirma).
    if (!(await conferirDonoDoHold(this.holds, tenantId, reserva.itens, segredoHold))) {
      throw new AppError("A reserva expirou. Escolha o horário novamente.", 409, "HOLD_EXPIRADO");
    }

    // --- 0029: portões do pagamento, antes de qualquer escrita ---
    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { reservaId, tenantId },
      select: { status: true }
    });
    if (pagamento?.status === "em_andamento") {
      throw new AppError(
        "Há um pagamento em andamento para esta reserva.",
        409,
        "PAGAMENTO_EM_ANDAMENTO"
      );
    }
    const { oferta } = await this.ofertas.execute({ tenantId, itens: reserva.itens });
    if (oferta?.modo === "obrigatorio") {
      throw new AppError(
        "Este estabelecimento pede o pagamento na hora de reservar.",
        409,
        "PAGAMENTO_OBRIGATORIO"
      );
    }

    // 0034: confirmar OCUPA a agenda (o hold deixa de vencer). A transição roda sob a trava da ocupação do profissional,
    // relendo por intervalo (a própria reserva fora), e o `agora` do prazo é relido lá dentro: o de cima veio antes do
    // Redis e das consultas, e um hold sobreposto pode ter sido gravado no meio (crítica CR1).
    let confirmou: { count: number };
    try {
      confirmou = await comTransacaoDeOcupacao(this.prisma, { tenantId, reservaId }, async (tx) => {
        const agoraNaTrava = this.relogio.agora();
        await garantirOcupacaoLivre(tx, {
          tenantId,
          agora: agoraNaTrava,
          itens: reserva.itens,
          ignorar: { reservaId }
        });
        return tx.reserva.updateMany({
          where: { id: reservaId, tenantId, status: "hold", expiraEm: { gt: agoraNaTrava } },
          data: {
            status: "confirmada",
            consumidorNome: nome,
            consumidorTelefone: telefone,
            // 0023 (D8): com sessão, o e-mail provado vence o do corpo — a confirmação vai para um
            // endereço cuja posse foi provada. Sem sessão, como sempre foi.
            consumidorEmail: sessao ? sessao.email : (email ?? null),
            expiraEm: null
          }
        });
      });
    } catch (erro) {
      if (erro instanceof OcupacaoIndisponivel) confirmou = { count: 0 };
      else if (erro instanceof OcupacaoEmDisputa) throw erroDisputaNoProprioHold();
      else throw erro;
    }
    if (confirmou.count !== 1) {
      throw new AppError("A reserva expirou. Escolha o horário novamente.", 409, "HOLD_EXPIRADO");
    }

    return posConfirmacao(
      {
        prisma: this.prisma,
        obterConfig: this.obterConfig,
        holds: this.holds,
        notificacoes: this.notificacoes
      },
      {
        tenantId,
        reservaId,
        segredoHold,
        consumidor: sessao ? { id: sessao.consumidorId, nome, telefone } : undefined
      }
    );
  }
}
