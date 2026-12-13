import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AdminSessao } from "@aurea/contracts";
import { hashToken } from "../../../../shared/infra/tokens/tokenOpaco";
import { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import {
  contaDoDesafio,
  erroBloqueado,
  erroCodigoInvalido,
  estaBloqueado,
  registrarFalhaSegundoFator,
  reservarTentativaSegundoFator
} from "./contaDoDesafio";
import { emitirTokenAdmin } from "./tokenAdmin";

interface Entrada {
  desafioToken: string;
  codigo: string;
  ip?: string;
}

/**
 * Quebra-vidro do super-admin (0008): entrar com um código de recuperação quando o aparelho do
 * segundo fator não está mais à mão.
 *
 * ⚠️ **Continua exigindo a senha.** O código de recuperação substitui o *segundo* fator, não os
 * dois — ele só é aceito com um `desafioToken` válido, que só existe depois do
 * `senhas.conferir`. Um caminho que dispensasse a senha seria uma segunda porta de entrada para
 * a conta mais poderosa do sistema, e ninguém especificou uma.
 *
 * ## Uso único, à prova de corrida
 *
 * A deleção é **condicional** (`deleteMany` pelo hash) e mora **dentro** da transação que
 * conclui o login: quem apagar a linha vence, e duas requisições simultâneas com o mesmo código
 * não podem ambas "encontrá-lo". Mesmo desenho do `ConfirmarCadastroService` (0006) e do
 * `RedefinirSenhaService` (0007) — não existe desfecho em que o código foi gasto e a sessão não
 * saiu, nem o contrário.
 *
 * ## Não zera o TOTP
 *
 * Entrar por aqui **não** desativa o segundo fator nem gera segredo novo: quem achar o telefone
 * continua entrando normalmente, e quem o perdeu de vez reativa pela tela, gastando um código
 * por vez. Zerar o TOTP automaticamente transformaria um código de recuperação vazado numa
 * tomada permanente da conta.
 */
@injectable()
export class UsarCodigoRecuperacaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ desafioToken, codigo, ip }: Entrada): Promise<AdminSessao> {
    const agora = new Date();
    const admin = await contaDoDesafio(this.prisma, desafioToken);

    // O bloqueio vale aqui também, e esta rota CONTA no mesmo contador (#55 / core/0022). ⚠️ Mas
    // é CUSTO, não defesa: 128 bits não se força-bruta. Ele existe para a rota de recuperação não
    // virar um canal barato de tentativas para quem já tem a senha — e, como o contador é um só,
    // para errar aqui também pesar no bloqueio do TOTP.
    if (estaBloqueado(admin, agora)) {
      throw erroBloqueado();
    }

    await reservarTentativaSegundoFator(this.prisma, this.auditoria, admin, agora, ip);

    const codigoHash = hashToken(codigo.trim());

    // A transação DEVOLVE se consumiu, em vez de lançar: a falha precisa ser registrada FORA dela
    // (lá dentro o rollback a desfaria), e um `catch` misturaria "código errado" com erro de banco
    // — que passaria a contar como falha. Duplo clique com o mesmo código: quem perde a corrida
    // pelo `deleteMany` conta 1 falha (aceito, spec D8).
    const consumiu = await this.prisma.$transaction(async (tx) => {
      const consumido = await tx.codigoRecuperacaoAdmin.deleteMany({
        where: { adminId: admin.id, codigoHash }
      });
      if (consumido.count === 0) {
        return false;
      }
      await tx.platformAdmin.update({
        where: { id: admin.id },
        data: { falhasTotp: 0, bloqueadoAte: null }
      });
      return true;
    });

    if (!consumiu) {
      await registrarFalhaSegundoFator(this.prisma, this.auditoria, admin, agora, ip);
      throw erroCodigoInvalido();
    }

    // Auditado com ação PRÓPRIA, distinta do login por TOTP: entrar por quebra-vidro é um fato
    // operacional que alguém deve conseguir enxergar na trilha sem ler o resto.
    await this.auditoria.registrar({
      adminId: admin.id,
      adminEmail: admin.email,
      acao: "admin.login.recuperacao",
      resultado: "aplicado",
      ip
    });

    return {
      token: emitirTokenAdmin(admin.id),
      admin: { id: admin.id, nome: admin.nome, email: admin.email }
    };
  }
}
