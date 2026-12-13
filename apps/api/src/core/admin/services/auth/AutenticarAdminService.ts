import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AdminDesafio } from "@aurea/contracts";
import qrcode from "qrcode";
import { AppError } from "../../../../shared/errors/AppError";
import { cifrar } from "../../../../shared/infra/cripto/cifraSimetrica";
import { hashFicticio, senhas } from "../../../../shared/infra/cripto/senha";
import { gerarSegredoTotp, montarUriTotp } from "../../../../shared/infra/totp/totp";
import { segredosAdmin } from "../../http/exigeConfiguracaoAdmin";
import { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import { emitirDesafioAdmin } from "./tokenAdmin";

interface Entrada {
  email: string;
  senha: string;
  ip?: string;
}

/**
 * Passo 1 do login do super-admin (0008): a senha confere ⇒ **desafio**, nunca sessão.
 *
 * ⚠️ **Esta rota não emite sessão em desfecho nenhum.** É o que torna o TOTP obrigatório de
 * fato, e não uma etapa que se pode pular: não existe caminho no sistema em que uma sessão de
 * admin nasça sem o segundo fator ter sido apresentado. A decisão **D5** do Augusto.
 *
 * ## O que a resposta conta, e o que ela esconde
 *
 * Os dois ramos (`totp` e `totp_cadastro`) só são alcançáveis **depois** do `senhas.conferir`
 * passar. Quem não sabe a senha recebe sempre o mesmo 401 genérico — não descobre se o e-mail
 * existe, nem se aquela conta já ativou o segundo fator.
 *
 * ## Nem pelo relógio (core/0028)
 *
 * Com o `senhas.conferir` só para admin existente e ativo, esse ramo levava ~75 ms e os outros ~3 ms: uma requisição
 * dizia se o e-mail era admin da plataforma — e aqui não há outro oráculo, porque o `409 EMAIL_IN_USE` do cadastro só
 * olha `User` (E27 da 0006). Por isso TODO ramo de falha faz o mesmo trabalho: a leitura, um `compare` (contra o hash
 * da conta, ou contra o {@link hashFicticio} quando não há conta) e UMA gravação de auditoria. Inexistente, inativo e
 * senha errada só se separam na trilha, que é nossa.
 *
 * ⚠️ Nenhum `if`, `throw`, `return` ou `await` a mais entre o `hashFicticio()` e a conferência — o
 * `core/auth/senhaSemOraculo.gate.spec.ts` trava.
 *
 * ## O segredo é gerado aqui, e gravado aqui
 *
 * No primeiro acesso, o segredo TOTP nasce e é cifrado no banco **antes** de a pessoa confirmar
 * o código. Alternativa considerada e recusada: guardar o segredo dentro do `desafioToken` e
 * gravar só na confirmação. Isso poria o segundo fator **em claro dentro de um JWT** que
 * trafega, fica no histórico de rede e pode acabar num log — trocando uma linha a mais no banco
 * por um vazamento de canal.
 *
 * Gravar antes é seguro porque `totpAtivadoEm` continua `null` até a confirmação, e é ele — não
 * a presença do segredo — que autoriza a sessão.
 */
@injectable()
export class AutenticarAdminService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ email: emailBruto, senha, ip }: Entrada): Promise<AdminDesafio> {
    const email = emailBruto.trim().toLowerCase();
    const credenciaisInvalidas = new AppError(
      "Credenciais inválidas.",
      401,
      "INVALID_CREDENTIALS"
    );

    // Antes da leitura, em todo ramo: a primeira chamada do processo gera o hash, qualquer que seja o e-mail.
    const ficticio = await hashFicticio();
    const admin = await this.prisma.platformAdmin.findUnique({ where: { email } });
    // A senha certa de um admin inativo também dá o 401: o compare responde, mas o desvio não olha só para ele.
    const senhaConfere = await senhas.conferir(senha, admin?.senhaHash ?? ficticio);

    // ⚠️ E-mail que NÃO EXISTE é auditado com `adminId: null`, e este é o evento que mais
    // importa numa trilha de administração: é a assinatura de alguém varrendo o login da
    // plataforma com endereços chutados. Com a coluna obrigatória ele não teria onde ser
    // gravado (achado CR1 do `critique.md`).
    if (!admin || !admin.ativo || !senhaConfere) {
      await this.auditoria.registrar({
        adminId: admin?.id ?? null,
        adminEmail: email,
        acao: "admin.login",
        resultado: "recusado",
        ip
      });
      throw credenciaisInvalidas;
    }

    // A senha conferiu. A partir daqui a resposta pode diferenciar os ramos sem virar oráculo.
    const desafioToken = emitirDesafioAdmin(admin.id);

    if (admin.totpAtivadoEm && admin.totpSecretCifrado) {
      return { desafio: "totp", desafioToken };
    }

    // Primeiro acesso (ou TOTP nunca concluído): gera e cifra o segredo, mas NÃO ativa.
    // Reemitir o segredo a cada tentativa é intencional — um cadastro abandonado no meio não
    // deixa um segredo pendurado que alguém possa ter fotografado da tela.
    const segredo = gerarSegredoTotp();
    await this.prisma.platformAdmin.update({
      where: { id: admin.id },
      data: { totpSecretCifrado: cifrar(segredo, segredosAdmin().totp) }
    });

    const otpauthUri = montarUriTotp(segredo, admin.email);

    return {
      desafio: "totp_cadastro",
      desafioToken,
      otpauthUri,
      // O QR sai do servidor como data-URL para o app administrativo não precisar de uma
      // biblioteca de QR só por causa desta tela.
      qrCodeDataUrl: await qrcode.toDataURL(otpauthUri)
    };
  }
}
