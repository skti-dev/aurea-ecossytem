import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import { tokenInvalido } from "./tokenInvalido";

/**
 * Descarte do cadastro pendente pelo link (core/0027, D8).
 *
 * ## Por que existe
 *
 * Com a confirmação exigindo a senha do cadastro (#186), o atacante que sobrescreve o pendente da vítima não ganha mais
 * a conta — mas ainda podia PRENDÊ-LA: cinco sobrescritas, uma a cada 61 s e de redes diferentes, levam o pendente ao
 * teto de envios com a senha dele, e daí em diante o `POST /onboarding` e o reenvio dela ficam em silêncio. O prazo se
 * renovava a cada sobrescrita, e todo link que chegava à caixa dela pedia a senha do atacante. Sem saída (achado G2 do
 * `invariantes-guard`). Também é a saída de quem simplesmente esqueceu a senha que usou no cadastro.
 *
 * Com o descarte, qualquer link que chegue à caixa basta para apagar o pendente — e com ele o teto de envios do
 * cadastro —, e a pessoa refaz do zero.
 *
 * ## Por que é seguro sem senha
 *
 * Apagar um pedido feito em nome de uma caixa de entrada só exige provar a posse dessa caixa, e o token prova. O
 * descarte não grava senha, não escolhe nada, não dá sessão, não envia e-mail e não compara senha (não serve para
 * testar palpites contra o teto da confirmação). O pior uso de um link vazado é apagar o pendente do dono, que refaz.
 * O teto por destino do `EnviarEmailService` mora no Redis e não é tocado: descartar não abre envio novo.
 *
 * INVARIANTE 3 — o token inválido, vencido ou já usado devolve EXATAMENTE o `TOKEN_INVALIDO` da confirmação, e o
 * vencido conta mesmo com a linha ainda presente (a limpeza é oportunista, R2-1 do `invariantes-guard`): quem não tem
 * um token vivo não distingue uma rota da outra. A rota monta o mesmo par de limitadores da confirmação.
 */
@injectable()
export class DescartarCadastroService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(tokenEmClaro: string): Promise<void> {
    const { count } = await this.prisma.cadastroPendente.deleteMany({
      where: { tokenHash: hashToken(tokenEmClaro), expiraEm: { gt: new Date() } }
    });
    if (count === 0) {
      throw tokenInvalido();
    }
  }
}
