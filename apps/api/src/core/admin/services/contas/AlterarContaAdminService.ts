import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AcaoAuditoria, AdminConta } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { senhas } from "../../../../shared/infra/cripto/senha";
import { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";
import { SELECT_CONTA, projetarConta } from "./ListarAdminsService";
import { reautenticarAdmin } from "./reautenticarAdmin";
import { gerarSenhaAdmin } from "./senhaGerada";
import { travarContas } from "./travarContas";

export type OperacaoConta = "senha" | "desativar" | "reativar";

interface Entrada {
  operacao: OperacaoConta;
  alvoId: string;
  motivo: string;
  codigoTotp: string;
  admin: { id: string; email: string };
  ip?: string;
}

/** `senha` e `reativar` devolvem a senha gerada; `desativar`, só a conta. */
export type SaidaAlterarConta = { admin: AdminConta; senha?: string };

const ACAO: Record<OperacaoConta, AcaoAuditoria> = {
  senha: "admin.senha_redefinida",
  desativar: "admin.desativado",
  reativar: "admin.reativado"
};

/**
 * **G3, G4, G5** — redefinir a senha, desativar e reativar uma conta de super-admin (core/0044, #49).
 *
 * Um serviço e não três, pelo motivo do `AlterarStatusTenantService`: um caminho de escrita e **um** caminho de
 * auditoria. Três quase iguais divergiriam, e o que divergiria primeiro é a trava do último admin.
 *
 * ## A ordem, e o que cada passo fecha
 *
 * 1. **Reautenticação por TOTP** de quem age (D2), no contador por conta do login, com o código consumido.
 * 2. **Auto-desativação recusada** (D3), na trilha como `recusado` — depois do código, para a trilha append-only não
 *    virar um canal de escrita sem custo para quem só tem o bearer (CR5).
 * 3. **Hash fora da transação** (bcrypt no pool, ~75 ms) — não segura a trava.
 * 4. **Transação com as duas linhas travadas** (`travarContas`, `FOR UPDATE` em ordem de id): o ator tem que estar
 *    ativo e o alvo existir, lidos **depois** da trava. É o que faz "A desativa B enquanto B desativa A" terminar com
 *    um dos dois ativo (D5).
 * 5. **Escrita + trilha na mesma transação** (`registrarNa`): não existe desfecho em que a conta mudou sem registro.
 *
 * ## O que cada operação faz — e o que NÃO faz
 *
 * - `senha`: hash novo + `senhaAlteradaEm` ⇒ o `ensureAdmin` derruba as sessões abertas daquela conta. ⚠️ **Não
 *   toca o segundo fator** (D4): quem redefine conhece a senha nova, mas não tem o aparelho da pessoa. Trocar senha e
 *   TOTP de outra pessoa seria virar ela — isso fica no CLI/`psql`.
 * - `desativar`: `ativo: false`; o `ensureAdmin` recusa na requisição seguinte. Conta e trilha ficam.
 * - `reativar`: `ativo: true` **com senha nova** (D6) — a credencial que vigorava quando a conta foi desligada, talvez
 *   por suspeita, não volta a valer. O TOTP e os códigos de recuperação da pessoa ficam.
 */
@injectable()
export class AlterarContaAdminService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService
  ) {}

  async execute({ operacao, alvoId, motivo, codigoTotp, admin, ip }: Entrada): Promise<SaidaAlterarConta> {
    const acao = ACAO[operacao];

    // O e-mail do alvo para a trilha da recusa, se o código vier errado. Leitura de `platform_admins` só.
    const alvoAntes = await this.prisma.platformAdmin.findUnique({
      where: { id: alvoId },
      select: { email: true }
    });

    const ator = await reautenticarAdmin(this.prisma, this.auditoria, {
      adminId: admin.id,
      codigo: codigoTotp,
      acao,
      alvoAdminEmail: alvoAntes?.email ?? null,
      ip
    });

    // D3 — DEPOIS da reautenticação (CR5 da crítica / G7 do guard): a recusa vai para a trilha append-only, e as
    // rotas autenticadas não têm rate-limit; antes do código, um bearer roubado gravaria linhas sem custo. Aqui cada
    // tentativa já gastou um código válido e não reaproveitável.
    if (operacao === "desativar" && alvoId === ator.id) {
      await this.auditoria.registrar({
        adminId: ator.id,
        adminEmail: ator.email,
        acao,
        resultado: "recusado",
        motivo: "auto-desativação",
        alvoAdminEmail: ator.email,
        ip
      });
      throw new AppError(
        "Você não pode desativar a própria conta. Peça a outro administrador.",
        409,
        "AUTO_DESATIVACAO"
      );
    }

    const senha = operacao === "desativar" ? undefined : gerarSenhaAdmin();
    const senhaHash = senha ? await senhas.gerarHash(senha) : undefined;

    const conta = await this.prisma.$transaction(async (tx) => {
      const travadas = await travarContas(tx, [ator.id, alvoId]);

      // D5: o ator é relido DEPOIS da trava. Se outra transação o desativou enquanto esta esperava, ele não age.
      if (!travadas.get(ator.id)?.ativo) {
        throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
      }

      const alvo = travadas.get(alvoId);
      if (!alvo) {
        throw new AppError("Administrador não encontrado.", 404, "ADMIN_NAO_ENCONTRADO");
      }

      if (operacao === "reativar" && alvo.ativo) {
        throw new AppError("Esta conta já está ativa.", 409, "ADMIN_ATIVO");
      }
      if (operacao !== "reativar" && !alvo.ativo) {
        throw new AppError(
          operacao === "senha"
            ? "Esta conta está desativada. Reative-a — a reativação já gera uma senha nova."
            : "Esta conta já está desativada.",
          409,
          "ADMIN_INATIVO"
        );
      }

      // Relógio da APLICAÇÃO (lição C1 da 0007): `senhaAlteradaEm` é comparado com o `iat` do JWT.
      const data =
        operacao === "desativar"
          ? { ativo: false }
          : {
            ...(operacao === "reativar" ? { ativo: true } : {}),
            senhaHash: senhaHash!,
            senhaAlteradaEm: new Date()
          };

      const atualizada = await tx.platformAdmin.update({
        where: { id: alvoId },
        data,
        select: SELECT_CONTA
      });

      await this.auditoria.registrarNa(tx, {
        adminId: ator.id,
        adminEmail: ator.email,
        acao,
        resultado: "aplicado",
        motivo,
        alvoAdminEmail: alvo.email,
        ip
      });

      return atualizada;
    });

    const saida: SaidaAlterarConta = { admin: projetarConta(conta, new Date()) };
    if (senha) saida.senha = senha;
    return saida;
  }
}
