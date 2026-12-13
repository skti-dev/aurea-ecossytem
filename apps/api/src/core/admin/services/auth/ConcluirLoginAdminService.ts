import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AdminSessao } from "@aurea/contracts";
import { decifrar } from "../../../../shared/infra/cripto/cifraSimetrica";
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
 * Passo 2 do login do super-admin (0008): o código do TOTP ⇒ **sessão**.
 *
 * ## O bloqueio por conta é o que fecha o segundo fator (decisão D9)
 *
 * ⚠️ São 10^6 combinações de 6 dígitos numa janela de 30 segundos. O rate-limit por IP existe
 * (`adminDesafioRateLimiter`) e **não é ele que fecha**: rotacionar IP é barato. Quem fecha é
 * este contador, porque ele está preso à **conta** — e o atacante não escolhe qual conta atacar
 * sem saber a senha dela.
 *
 * O bloqueio é conferido **antes** de decifrar o segredo e antes de calcular qualquer código:
 * requisição barrada não deve custar CPU nem tocar na chave de cifra.
 *
 * ⚠️ E a tentativa é **reservada** antes da conferência, não contada depois (core/0022, D8): é o
 * que mantém o teto de 5 de pé sob palpites concorrentes. Ver `reservarTentativaSegundoFator`.
 */
@injectable()
export class ConcluirLoginAdminService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ desafioToken, codigo, ip }: Entrada): Promise<AdminSessao> {
    const agora = new Date();
    // Reconfere `ativo` — o admin pode ter sido desativado durante os 5 min do desafio (A5).
    const admin = await contaDoDesafio(this.prisma, desafioToken);

    if (estaBloqueado(admin, agora)) {
      throw erroBloqueado();
    }

    // Sem TOTP ativo não existe sessão por esta rota — a ativação tem rota própria. Se o
    // segredo sumiu (ou nunca foi ativado), o caminho é recomeçar o login.
    if (!admin.totpAtivadoEm || !admin.totpSecretCifrado) {
      throw erroCodigoInvalido();
    }

    // A partir daqui um código vai ser conferido: reserva a tentativa ANTES (sem vaga ⇒ 429).
    await reservarTentativaSegundoFator(this.prisma, this.auditoria, admin, agora, ip);

    const segredo = decifrar(admin.totpSecretCifrado, segredosAdmin().totp);

    if (!conferirCodigoTotp(codigo, segredo, agora)) {
      await registrarFalhaSegundoFator(this.prisma, this.auditoria, admin, agora, ip);
      throw erroCodigoInvalido();
    }

    // Sucesso zera o contador: o bloqueio é sobre tentativas SEGUIDAS de quem não sabe o
    // código, não uma cota vitalícia de erros de digitação.
    await this.prisma.platformAdmin.update({
      where: { id: admin.id },
      data: { falhasTotp: 0, bloqueadoAte: null }
    });

    await this.auditoria.registrar({
      adminId: admin.id,
      adminEmail: admin.email,
      acao: "admin.login.totp",
      resultado: "aplicado",
      ip
    });

    return {
      token: emitirTokenAdmin(admin.id),
      admin: { id: admin.id, nome: admin.nome, email: admin.email }
    };
  }
}
