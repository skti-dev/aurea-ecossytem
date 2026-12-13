import type { PrismaClient } from "@prisma/client";
import type { AcaoAuditoria } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { decifrar } from "../../../../shared/infra/cripto/cifraSimetrica";
import { passoDoCodigoTotp } from "../../../../shared/infra/totp/totp";
import { segredosAdmin } from "../../http/exigeConfiguracaoAdmin";
import type { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import {
  erroBloqueado,
  erroCodigoInvalido,
  estaBloqueado,
  registrarFalhaSegundoFator,
  reservarTentativaSegundoFator
} from "../auth/contaDoDesafio";

interface Entrada {
  adminId: string;
  codigo: string;
  /** A ação que pediu a reautenticação — vai para a trilha se o código for recusado. */
  acao: AcaoAuditoria;
  /** E-mail da conta que a ação afetaria (`null` quando ainda não existe uma). */
  alvoAdminEmail: string | null;
  ip?: string;
}

/**
 * Reautenticação por TOTP antes de toda escrita de gestão de contas (core/0044, **D2**).
 *
 * ## Por que existe
 *
 * O bearer da sessão sozinho — um XSS no app administrativo, um token esquecido num log — não pode criar credencial
 * nova que vê todos os tenants, nem derrubar quem está de plantão. Pedir o código atual do autenticador **de quem
 * age** amarra cada uma dessas escritas ao aparelho da pessoa, não só ao token.
 *
 * ## Por que o MESMO contador do login
 *
 * Seis dígitos são 10^6 combinações: uma rota que confere código sem contar falha é um oráculo de TOTP para quem tem
 * o bearer (o mesmo achado do #55 / core/0022 sobre a ativação). Reservar no `reservarTentativaSegundoFator` põe esta
 * rota sob o teto de 5 por janela da conta, qualquer que seja a mistura de rotas e a concorrência. O custo aceito: 5
 * códigos errados aqui bloqueiam também o login daquela conta por 15 minutos — é a mesma conta, e é o comportamento
 * que um ataque com o bearer deve provocar.
 *
 * ## Um código, uma escrita (anti-replay)
 *
 * Um código TOTP casa por ~90 s (a janela ± tolerância). Sem consumo, um código capturado — um XSS que lê o campo
 * enquanto a pessoa digita — viraria várias escritas: criar um admin-porta-dos-fundos, desativar os outros. Por isso
 * o passo de tempo que o código casou é **consumido** num `updateMany` condicional (`totpUltimoPasso < passo`): o
 * banco serializa, e só uma requisição leva cada passo. A seguinte, com o mesmo código, recebe
 * `401 CODIGO_JA_USADO` e espera o próximo código (≤ 30 s).
 *
 * O login **não** consome: o código do login abre a sessão e morre ali; o que se protege aqui é a escrita. Usar na
 * escrita o mesmo código que acabou de abrir a sessão continua possível (o passo ainda não foi consumido por uma
 * escrita) — aceito: quem tem o código do login no mesmo instante é a própria pessoa.
 *
 * ⚠️ O que isto **não** fecha: um XSS que captura o código e o usa **antes** da pessoa (corrida pela mesma escrita).
 * O consumo garante uma escrita por código, não que seja a da pessoa. A trilha mostra a ação e a pessoa vê a sua
 * recusada com `CODIGO_JA_USADO`.
 *
 * ## O que a resposta diz
 *
 * Código errado é `401 CODIGO_INVALIDO`, que o app **não** trata como sessão morta (allowlist do `sessao401.ts`: só
 * `UNAUTHENTICATED`/`SESSAO_REVOGADA` derrubam). A pessoa corrige o código sem perder a sessão.
 */
export async function reautenticarAdmin(
  prisma: PrismaClient,
  auditoria: RegistrarAuditoriaService,
  { adminId, codigo, acao, alvoAdminEmail, ip }: Entrada
): Promise<{ id: string; email: string }> {
  const agora = new Date();
  const admin = await prisma.platformAdmin.findUnique({ where: { id: adminId } });

  // O `ensureAdmin` acabou de conferir isto; reconferir é barato e fecha a janela entre o portão e aqui.
  if (!admin || !admin.ativo) {
    throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
  }

  if (estaBloqueado(admin, agora)) {
    throw erroBloqueado();
  }

  // Inalcançável com sessão (sessão só nasce com TOTP ativo) — fail-closed se um dia for.
  if (!admin.totpAtivadoEm || !admin.totpSecretCifrado) {
    throw erroCodigoInvalido();
  }

  await reservarTentativaSegundoFator(prisma, auditoria, admin, agora, ip);

  const segredo = decifrar(admin.totpSecretCifrado, segredosAdmin().totp);
  const passo = passoDoCodigoTotp(codigo, segredo, agora);
  if (passo === null) {
    await registrarFalhaSegundoFator(prisma, auditoria, admin, agora, ip);
    // A tentativa recusada fica na trilha: um bearer roubado tentando códigos é exatamente o que ela existe para
    // mostrar.
    await auditoria.registrar({
      adminId: admin.id,
      adminEmail: admin.email,
      acao,
      resultado: "recusado",
      motivo: "código do autenticador recusado",
      alvoAdminEmail,
      ip
    });
    throw erroCodigoInvalido();
  }

  // Consome o passo e devolve a vaga reservada, numa escrita só e condicional: só UMA requisição leva cada passo.
  const { count } = await prisma.platformAdmin.updateMany({
    where: {
      id: admin.id,
      OR: [{ totpUltimoPasso: null }, { totpUltimoPasso: { lt: passo } }]
    },
    data: { falhasTotp: 0, totpUltimoPasso: passo }
  });

  if (count === 0) {
    // O código é certo, mas já levou uma escrita. A tentativa reservada continua contada: repetir código usado não
    // pode ser um canal gratuito de tentativas.
    await registrarFalhaSegundoFator(prisma, auditoria, admin, agora, ip);
    await auditoria.registrar({
      adminId: admin.id,
      adminEmail: admin.email,
      acao,
      resultado: "recusado",
      motivo: "código do autenticador já usado",
      alvoAdminEmail,
      ip
    });
    throw new AppError(
      "Este código já foi usado. Espere o próximo código do autenticador.",
      401,
      "CODIGO_JA_USADO"
    );
  }

  return { id: admin.id, email: admin.email };
}
