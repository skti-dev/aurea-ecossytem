import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../../shared/errors/AppError";
import { hashFicticio, senhas } from "../../../shared/infra/cripto/senha";
import { emitirTokenSessao } from "./emitirTokenSessao";

/** Id que nenhum tenant tem (os ids nascem de `uuid()` v4): a leitura do tenant roda também sem conta (core/0028, D2a). */
const TENANT_INEXISTENTE = "00000000-0000-0000-0000-000000000000";

interface Entrada {
  email: string;
  senha: string;
}

interface Saida {
  token: string;
  user: { id: string; nome: string; email: string; role: string };
  tenant: { id: string; nome: string; slug: string; status: string };
}

/**
 * Autentica um usuário do assinante e emite um JWT.
 * INVARIANTE 1 (isolamento): o e-mail é único globalmente, então a conta identifica
 * o tenant; carregamos o tenant do usuário e o token leva `tenantId`. Falhas retornam
 * 401 genérico (não revela se o e-mail existe nem se o tenant está ativo).
 *
 * ## Nem pelo relógio (core/0028)
 *
 * A resposta igual não basta se o tempo não for: com o `senhas.conferir` só no ramo "conta existe e tenant ativo",
 * esse ramo levava ~75 ms e os outros ~2 ms — uma requisição separava. Por isso TODO ramo faz o mesmo trabalho: lê o
 * usuário, lê o tenant (sem `include`, que viraria um segundo SELECT só quando o usuário existe) e compara a senha —
 * contra o hash da conta, ou contra o {@link hashFicticio} quando não há conta. Só então há UM desvio.
 *
 * ⚠️ Nenhum `if`, `throw`, `return` ou `await` a mais entre o `hashFicticio()` e a conferência: um "atalho" ali reabre o
 * oráculo e a suíte funcional continua verde. Quem pega é o `core/auth/senhaSemOraculo.gate.spec.ts`.
 */
@injectable()
export class AutenticarAssinanteService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ email, senha }: Entrada): Promise<Saida> {
    const credenciaisInvalidas = new AppError(
      "Credenciais inválidas.",
      401,
      "INVALID_CREDENTIALS"
    );

    // Antes da leitura, em todo ramo: a primeira chamada do processo gera o hash, qualquer que seja o e-mail.
    const ficticio = await hashFicticio();
    const user = await this.prisma.user.findUnique({ where: { email } });
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: user?.tenantId ?? TENANT_INEXISTENTE }
    });
    // A senha certa de um tenant suspenso também dá o 401: o compare responde, mas o desvio não olha só para ele.
    const senhaConfere = await senhas.conferir(senha, user?.senhaHash ?? ficticio);

    if (!user || !tenant || tenant.status !== "ativo" || !senhaConfere) {
      throw credenciaisInvalidas;
    }

    const token = emitirTokenSessao(user, tenant);

    return {
      token,
      user: { id: user.id, nome: user.nome, email: user.email, role: user.role },
      tenant: {
        id: tenant.id,
        nome: tenant.nome,
        slug: tenant.slug,
        status: tenant.status
      }
    };
  }
}
