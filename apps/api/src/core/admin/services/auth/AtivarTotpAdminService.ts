import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AdminSessao } from "@aurea/contracts";
import { decifrar } from "../../../../shared/infra/cripto/cifraSimetrica";
import { gerarToken, hashToken } from "../../../../shared/infra/tokens/tokenOpaco";
import { conferirCodigoTotp } from "../../../../shared/infra/totp/totp";
import { segredosAdmin } from "../../http/exigeConfiguracaoAdmin";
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
 * Quantos códigos de recuperação a ativação entrega.
 *
 * 10 porque eles são de uso único e não há como pedir mais sem passar pelo próprio TOTP —
 * exatamente o fator que a pessoa perdeu quando precisa deles.
 */
const QTD_CODIGOS_RECUPERACAO = 10;

/**
 * Primeiro acesso do super-admin (0008): ativa o segundo fator e entrega os códigos de
 * recuperação — **uma única vez**.
 *
 * ## Por que os códigos existem
 *
 * ⚠️ **Acima do super-admin não há ninguém para destrancar.** Sem eles, perder o aparelho com o
 * app autenticador significaria voltar ao `psql` — que é o que esta spec veio abolir. O
 * quebra-vidro precisa existir *antes* de ser necessário, e precisa estar escrito.
 *
 * ## Uso único, e por que a deleção é condicional e dentro da transação
 *
 * Ver `UsarCodigoRecuperacaoService`. Aqui só a geração: 128 bits cada, guardados como SHA-256.
 * O valor em claro existe **apenas nesta resposta** — não há rota que os liste de novo, e o
 * banco não tem como reconstruí-los.
 *
 * ## A regeração apaga os anteriores
 *
 * Reativar o TOTP invalida os códigos velhos. Dois conjuntos vivos ao mesmo tempo seriam duas
 * gerações de credencial para a mesma conta, e a antiga poderia ter sido fotografada da tela
 * meses antes.
 */
@injectable()
export class AtivarTotpAdminService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ desafioToken, codigo, ip }: Entrada): Promise<AdminSessao> {
    const agora = new Date();
    const admin = await contaDoDesafio(this.prisma, desafioToken);

    if (estaBloqueado(admin, agora)) {
      throw erroBloqueado();
    }

    // O segredo foi gerado e cifrado no passo 1. Sem ele não há o que ativar — a pessoa
    // recomeça o login e um segredo novo nasce.
    if (!admin.totpSecretCifrado) {
      throw erroCodigoInvalido();
    }

    // ⚠️ Esta rota também confere um código de 6 dígitos — inclusive em conta JÁ ativada, que pode
    // reativar por aqui. Sem contar falha ela seria um oráculo de TOTP fora do bloqueio por conta
    // (#55 / core/0022). Mesma reserva antes de conferir que o login usa.
    await reservarTentativaSegundoFator(this.prisma, this.auditoria, admin, agora, ip);

    const segredo = decifrar(admin.totpSecretCifrado, segredosAdmin().totp);
    if (!conferirCodigoTotp(codigo, segredo, agora)) {
      await registrarFalhaSegundoFator(this.prisma, this.auditoria, admin, agora, ip);
      throw erroCodigoInvalido();
    }

    const codigos = Array.from({ length: QTD_CODIGOS_RECUPERACAO }, () => gerarToken().slice(0, 24));

    await this.prisma.$transaction(async (tx) => {
      // Apaga a geração anterior ANTES de gravar a nova — ver o docstring da classe.
      await tx.codigoRecuperacaoAdmin.deleteMany({ where: { adminId: admin.id } });
      await tx.codigoRecuperacaoAdmin.createMany({
        data: codigos.map((codigoClaro) => ({
          adminId: admin.id,
          codigoHash: hashToken(codigoClaro)
        }))
      });
      await tx.platformAdmin.update({
        where: { id: admin.id },
        data: { totpAtivadoEm: agora, falhasTotp: 0, bloqueadoAte: null }
      });
    });

    await this.auditoria.registrar({
      adminId: admin.id,
      adminEmail: admin.email,
      acao: "admin.totp.ativado",
      resultado: "aplicado",
      ip
    });

    return {
      token: emitirTokenAdmin(admin.id),
      admin: { id: admin.id, nome: admin.nome, email: admin.email },
      // ⚠️ A única vez que estes valores existem fora da cabeça de quem os guardar. A trilha
      // registra que a ativação aconteceu — jamais o payload.
      codigosRecuperacao: codigos
    };
  }
}
