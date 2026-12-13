import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { SenhaGeradaAdminSaida } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { senhas } from "../../../../shared/infra/cripto/senha";
import { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import { SELECT_CONTA, projetarConta } from "./ListarAdminsService";
import { reautenticarAdmin } from "./reautenticarAdmin";
import { gerarSenhaAdmin } from "./senhaGerada";
import { travarContas } from "./travarContas";

interface Entrada {
  nome: string;
  /** Já normalizado pelo `CriarAdminInput` (trim + minúsculo). */
  email: string;
  motivo: string;
  codigoTotp: string;
  admin: { id: string; email: string };
  ip?: string;
}

/**
 * **G2** — um super-admin cria outro (core/0044, #49).
 *
 * - **Senha gerada** e devolvida uma vez (D7); o banco guarda o hash. Não existe e-mail de admin no sistema: quem
 *   cria repassa a senha por canal próprio.
 * - **Sem segundo fator**: o primeiro login obriga a ativá-lo (ramo `totp_cadastro` do `AutenticarAdminService`),
 *   no aparelho da pessoa. ⚠️ Risco R1 da spec: até esse primeiro login, quem criou conhece a senha e poderia
 *   cadastrar o TOTP no próprio telefone. Aceito — é igual ao CLI, quem cria já tem os mesmos poderes, a trilha
 *   mostra quem criou, e a pessoa real percebe no primeiro login (recebe "código do autenticador" em vez do QR).
 * - **Reautenticação por TOTP** de quem cria (D2), e o ator **travado e reconferido ativo** na transação: uma conta
 *   desativada no meio do caminho não termina de criar outra.
 * - `senhaAlteradaEm` pelo **relógio da aplicação** — comparado com o `iat` do JWT no `ensureAdmin` (lição C1 da 0007,
 *   a razão de a coluna não ter `@default(now())`).
 */
@injectable()
export class CriarAdminService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ nome, email, motivo, codigoTotp, admin, ip }: Entrada): Promise<SenhaGeradaAdminSaida> {
    const ator = await reautenticarAdmin(this.prisma, this.auditoria, {
      adminId: admin.id,
      codigo: codigoTotp,
      acao: "admin.criado",
      alvoAdminEmail: email,
      ip
    });

    // Fora da transação: o bcrypt roda no pool de workers (~75 ms) e não deve segurar a trava.
    const senha = gerarSenhaAdmin();
    const senhaHash = await senhas.gerarHash(senha);

    try {
      const criada = await this.prisma.$transaction(async (tx) => {
        const travadas = await travarContas(tx, [ator.id]);
        if (!travadas.get(ator.id)?.ativo) {
          throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
        }

        const conta = await tx.platformAdmin.create({
          data: { email, nome, senhaHash, senhaAlteradaEm: new Date() },
          select: SELECT_CONTA
        });

        await this.auditoria.registrarNa(tx, {
          adminId: ator.id,
          adminEmail: ator.email,
          acao: "admin.criado",
          resultado: "aplicado",
          motivo,
          alvoAdminEmail: email,
          ip
        });

        return conta;
      });

      return { admin: projetarConta(criada, new Date()), senha };
    } catch (erro) {
      if (ehEmailJaCadastrado(erro)) {
        throw new AppError("Já existe um administrador com este e-mail.", 409, "EMAIL_EM_USO");
      }
      throw erro;
    }
  }
}

/**
 * `P2002` no `email` (`@unique`): a conta já existe. Pelo código e pelo alvo, sem `instanceof` (num monorepo com pnpm
 * ele depende da cópia do `@prisma/client`; mesmo cuidado do `SolicitarRedefinicaoSenhaService`).
 */
function ehEmailJaCadastrado(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const e = erro as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== "P2002") return false;
  const alvo = e.meta?.target;
  return Array.isArray(alvo) ? alvo.includes("email") : String(alvo ?? "").includes("email");
}
