import type { PlatformAdmin, PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";
import type { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import { lerDesafioAdmin } from "./tokenAdmin";

/**
 * Resolve a conta a partir de um `desafioToken` — o passo que os **três** consumidores de
 * desafio compartilham (TOTP, ativação do TOTP, código de recuperação). O mesmo vale para a
 * reserva e o bloqueio do segundo fator, mais abaixo: um lugar só, três rotas.
 *
 * ## Por que num lugar só
 *
 * Achado **A5** do `invariantes-guard`: o plano original conferia `ativo` no passo 1 e nada
 * garantia que os passos 2 reconferissem. Um admin desativado durante os 5 minutos da janela (`MINUTOS_DESAFIO_ADMIN`)
 * concluiria o login — a sessão morreria na primeira requisição (o `ensureAdmin` confere
 * `ativo`), mas a **trilha** ficaria com um `admin.login.totp` bem-sucedido de uma conta morta.
 * E a trilha é o produto aqui.
 *
 * Três cópias desta checagem divergiriam, e a primeira a divergir passaria a deixar entrar.
 */
export async function contaDoDesafio(
  prisma: PrismaClient,
  desafioToken: string
): Promise<PlatformAdmin> {
  const adminId = lerDesafioAdmin(desafioToken);

  const admin = await prisma.platformAdmin.findUnique({ where: { id: adminId } });
  if (!admin || !admin.ativo) {
    throw new AppError(
      "Desafio inválido ou expirado. Entre novamente.",
      401,
      "DESAFIO_INVALIDO"
    );
  }

  return admin;
}

/**
 * A conta está bloqueada por excesso de falhas no segundo fator? — o **atalho barato**.
 *
 * Lê a linha carregada no começo da requisição: recusa sem escrever nada quando o bloqueio já é
 * visível. ⚠️ **Não é a garantia.** Sob palpites concorrentes todos leem "sem bloqueio" ao mesmo
 * tempo (achado A1 da core/0022); quem fecha é `reservarTentativaSegundoFator`, abaixo.
 *
 * Vale nas **três** rotas de desafio. No código de recuperação é **custo, não defesa** (128 bits
 * não se força-bruta): ele entra para quem já tem a senha não usar aquela rota como um canal
 * barato de tentativas. Quem realmente protege o TOTP — 6 dígitos — é este contador.
 */
export function estaBloqueado(admin: PlatformAdmin, agora: Date): boolean {
  return admin.bloqueadoAte !== null && admin.bloqueadoAte.getTime() > agora.getTime();
}

export const MAX_FALHAS_TOTP = 5;
export const MINUTOS_BLOQUEIO = 15;

/** Sem bloqueio vigente: nunca bloqueada, ou bloqueio já expirado. */
function semBloqueioVigente(agora: Date) {
  return { OR: [{ bloqueadoAte: null }, { bloqueadoAte: { lte: agora } }] };
}

/**
 * Reserva UMA tentativa de segundo fator **antes** de conferir o código (core/0022, D8).
 *
 * ## Por que reservar, e não contar depois do erro
 *
 * Contando depois, quem tem a senha reusa o mesmo `desafioToken` e dispara dezenas de palpites
 * ao mesmo tempo, de vários IPs: todos leem "sem bloqueio", todos são avaliados, e o palpite certo
 * ainda zera o bloqueio que os errados aplicaram. O teto de 5 vira decorativo justamente no
 * cenário que ele existe para fechar (achado A1 do `invariantes-guard`).
 *
 * Aqui o banco serializa: o `UPDATE … WHERE falhasTotp < 5` é reavaliado sob trava de linha, então
 * **no máximo 5** tentativas por janela chegam a conferir um código, qualquer que seja a
 * concorrência e a mistura de rotas. A reserva conta como falha até prova em contrário; o
 * sucesso zera (cada serviço faz isso no próprio caminho feliz).
 *
 * ⚠️ `updateMany` e não `update`: é o `updateMany` que aceita filtro em coluna que não é chave e
 * devolve **quantas** linhas mudaram — e "nenhuma" é a resposta que importa.
 *
 * Sem vaga ⇒ `429 ADMIN_BLOQUEADO`, **sem** conferir nada. E, se o contador estiver no teto sem
 * bloqueio (reserva órfã: o processo caiu entre reservar e conferir), aplica o bloqueio ali — o
 * contador nunca fica preso para sempre.
 */
export async function reservarTentativaSegundoFator(
  prisma: PrismaClient,
  auditoria: RegistrarAuditoriaService,
  admin: PlatformAdmin,
  agora: Date,
  ip?: string
): Promise<void> {
  const { count } = await prisma.platformAdmin.updateMany({
    where: { id: admin.id, falhasTotp: { lt: MAX_FALHAS_TOTP }, ...semBloqueioVigente(agora) },
    data: { falhasTotp: { increment: 1 } }
  });

  if (count === 0) {
    await aplicarBloqueioNoTeto(prisma, auditoria, admin, agora, ip);
    throw erroBloqueado();
  }
}

/**
 * Depois de um código **recusado**: a falha já foi contada na reserva; aqui só se decide se ela
 * foi a que encheu o teto.
 */
export async function registrarFalhaSegundoFator(
  prisma: PrismaClient,
  auditoria: RegistrarAuditoriaService,
  admin: PlatformAdmin,
  agora: Date,
  ip?: string
): Promise<void> {
  await aplicarBloqueioNoTeto(prisma, auditoria, admin, agora, ip);
}

/**
 * Bloqueia a conta se o contador chegou ao teto e ainda não há bloqueio vigente.
 *
 * Condicional pelo mesmo motivo da reserva: várias requisições podem chegar aqui juntas, e só a
 * que de fato aplicou o bloqueio (`count > 0`) audita — `admin.bloqueado` sai **uma** vez.
 * O contador volta a 0 junto com o bloqueio: quando ele expira, a conta recomeça do zero.
 */
async function aplicarBloqueioNoTeto(
  prisma: PrismaClient,
  auditoria: RegistrarAuditoriaService,
  admin: PlatformAdmin,
  agora: Date,
  ip?: string
): Promise<void> {
  const { count } = await prisma.platformAdmin.updateMany({
    where: { id: admin.id, falhasTotp: { gte: MAX_FALHAS_TOTP }, ...semBloqueioVigente(agora) },
    data: {
      bloqueadoAte: new Date(agora.getTime() + MINUTOS_BLOQUEIO * 60 * 1000),
      falhasTotp: 0
    }
  });

  if (count > 0) {
    await auditoria.registrar({
      adminId: admin.id,
      adminEmail: admin.email,
      acao: "admin.bloqueado",
      resultado: "aplicado",
      ip
    });
  }
}

/**
 * Erro do segundo fator recusado. Mensagem única para código errado e para conta bloqueada?
 * **Não** — e a diferença aqui é deliberada, ao contrário do login.
 *
 * Quem chegou neste passo **já provou a senha**, então não há enumeração a proteger: dizer
 * "aguarde 15 minutos" a quem é dono da conta evita que ele fique tentando um código correto
 * que continuaria sendo recusado, sem entender por quê.
 */
export function erroCodigoInvalido(): AppError {
  return new AppError("Código inválido.", 401, "CODIGO_INVALIDO");
}

export function erroBloqueado(): AppError {
  return new AppError(
    `Muitas tentativas. Tente novamente em ${MINUTOS_BLOQUEIO} minutos.`,
    429,
    "ADMIN_BLOQUEADO"
  );
}
