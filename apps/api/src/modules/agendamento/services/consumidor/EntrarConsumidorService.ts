import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  DIAS_SESSAO_CONSUMIDOR,
  MAX_ENTRADAS_POR_EMAIL_DIA,
  MAX_TENTATIVAS_CODIGO,
  type ConsumidorPublico
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { gerarToken, hashToken } from "../../../../shared/infra/tokens/tokenOpaco";
import type { Relogio } from "../../motor/Relogio";
import { codigoConfere } from "./codigoAcesso";

interface Entrada {
  /** Do `req.tenant.id` (slug) — nunca do corpo. */
  tenantId: string;
  /** Já normalizado pelo contrato (`EmailConsumidor`). */
  email: string;
  codigo: string;
}

interface Saida {
  /** Token da sessão em claro: vai SÓ para o cookie, nunca para o corpo da resposta. */
  token: string;
  consumidor: ConsumidorPublico;
}

const UM_DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Um único erro para todo desfecho de falha (C9): vencido, inexistente, errado, esgotado ou
 * acima do teto por e-mail. Status, código e mensagem iguais — nenhum deles diz qual foi.
 */
function codigoInvalido(): AppError {
  return new AppError("Código inválido ou expirado. Peça um novo.", 400, "CODIGO_INVALIDO");
}

/**
 * Entrar com o código (agendamento/0023, D4).
 *
 * INVARIANTE 3 — as tentativas são **reservadas antes de comparar**, nos dois tetos:
 * - por e-mail, entre estabelecimentos (`INCR` atômico no Redis): N palpites simultâneos gastam N
 *   tentativas antes de qualquer comparação;
 * - por código (`updateMany … tentativas < MAX`): o sexto palpite nem compara (A1 da crítica).
 * Na entrada CERTA, a tentativa por e-mail é devolvida — só depois do commit, para que N entradas
 * simultâneas com o mesmo código (só uma passa da deleção condicional) não gerem N créditos.
 *
 * Redis fora do ar: o `INCR` do passo 1 lança e a rota responde `503` (`RedisIndisponivel`, 0036) para TODO endereço, antes de
 * qualquer leitura por e-mail — fail-closed e uniforme, de propósito (sem o teto não se confere).
 *
 * INVARIANTE 1 — tudo por `(tenantId, …)`: o código do estabelecimento A não entra no B (a busca é
 * por par, e o HMAC amarra o `tenantId`).
 */
@injectable()
export class EntrarConsumidorService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly contadores: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({ tenantId, email, codigo }: Entrada): Promise<Saida> {
    // (1) Reserva da tentativa por e-mail, ANTES de olhar se existe código: a resposta não pode
    // depender de haver um.
    const chaveTeto = `consumidor:entrar:${email}`;
    const n = await this.contadores.incrementarPorIp(chaveTeto, UM_DIA_MS);
    if (n > MAX_ENTRADAS_POR_EMAIL_DIA) throw codigoInvalido();

    const agora = this.relogio.agora();

    // (2) O código vivo deste par.
    const linha = await this.prisma.codigoAcessoConsumidor.findUnique({
      where: { tenantId_email: { tenantId, email } },
      select: { id: true, codigoHash: true, expiraEm: true }
    });
    if (!linha || linha.expiraEm <= agora) throw codigoInvalido();

    // (3) Reserva da tentativa no código, antes de comparar. `count 0` = esgotado.
    const reservada = await this.prisma.codigoAcessoConsumidor.updateMany({
      where: { id: linha.id, tenantId, tentativas: { lt: MAX_TENTATIVAS_CODIGO } },
      data: { tentativas: { increment: 1 } }
    });
    if (reservada.count === 0) throw codigoInvalido();

    // (4) Errado: se esta foi a última tentativa, o código morre. Sem ler o valor de volta — a
    // condição `gte` decide no banco, e sob corrida só apaga quem esgotou de fato.
    if (!codigoConfere(linha.codigoHash, tenantId, email, codigo)) {
      await this.prisma.codigoAcessoConsumidor.deleteMany({
        where: { id: linha.id, tenantId, tentativas: { gte: MAX_TENTATIVAS_CODIGO } }
      });
      throw codigoInvalido();
    }

    // (5) Certo: uso único + cadastro + sessão, numa transação. A deleção CONDICIONAL é o que
    // serializa entradas simultâneas com o mesmo código (o desenho do `RedefinirSenhaService`): só
    // uma apaga a linha; as outras veem `count 0` e recebem o mesmo erro. Por isso também o upsert
    // do consumidor não corre em paralelo consigo mesmo.
    const token = gerarToken();
    const consumidor = await this.prisma.$transaction(async (tx) => {
      const gasto = await tx.codigoAcessoConsumidor.deleteMany({
        where: { id: linha.id, tenantId, codigoHash: linha.codigoHash }
      });
      if (gasto.count === 0) throw codigoInvalido();

      const c = await tx.consumidor.upsert({
        where: { tenantId_email: { tenantId, email } },
        create: { tenantId, email },
        update: {},
        select: { id: true, email: true, nome: true, telefone: true }
      });

      await tx.sessaoConsumidor.create({
        data: {
          tenantId,
          consumidorId: c.id,
          tokenHash: hashToken(token),
          expiraEm: new Date(agora.getTime() + DIAS_SESSAO_CONSUMIDOR * UM_DIA_MS),
          renovadaEm: agora,
          // Do `Relogio`, não do `@default(now())`: é a âncora do teto absoluto (0024, D5).
          criadoEm: agora
        }
      });
      return c;
    });

    // Depois do commit: a entrada certa devolve a tentativa (só as erradas contam no dia). Falha
    // aqui não pode derrubar uma entrada que já aconteceu.
    try {
      await this.contadores.devolver(chaveTeto);
    } catch (e) {
      console.warn("[consumidor:entrar] falha ao devolver a tentativa", (e as Error).message);
    }

    // Limpeza oportunista das sessões vencidas deste estabelecimento (invariante 1).
    await this.prisma.sessaoConsumidor.deleteMany({ where: { tenantId, expiraEm: { lt: agora } } });

    return {
      token,
      consumidor: { email: consumidor.email, nome: consumidor.nome, telefone: consumidor.telefone }
    };
  }
}
