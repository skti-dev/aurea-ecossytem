import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { env } from "../../../env";
import {
  EnviarEmailService,
  ORCAMENTO_AVISO_SENHA
} from "../../../shared/infra/email/EnviarEmailService";
import { semDestino } from "../../../shared/infra/email/semDestino";
import type { FilaAvisosConta, ResultadoAviso } from "../../avisos/FilaAvisosConta";
import {
  montarEmailSenhaAlterada,
  type ViaTrocaSenha
} from "../emails/montarEmailSenhaAlterada";

/** Reexportado para a fila (core/0037): só este arquivo importa o render (G2 do `senhaAlterada.gate`). */
export type { ViaTrocaSenha };

interface Entrada {
  /** O par do SERVIDOR: o usuário que trocou a senha — nunca um campo da requisição. */
  tenantId: string;
  userId: string;
  via: ViaTrocaSenha;
}

/**
 * O aviso "sua senha foi alterada" (core/0021, #42). Chamado por TODO serviço que troca a senha de um `User` existente
 * — travado por `senhaAlterada.gate.spec.ts` (lista fechada).
 *
 * ## Duas metades (core/0037, D1, #146)
 *
 * - `execute()` — chamado na requisição. **Enfileira** o aviso (`FilaAvisosConta`) com só os ids e devolve `void`.
 * - `enviar()` — chamado pelo worker da fila. Relê o usuário por `{ id, tenantId }` e manda o e-mail. Falhou ⇒ lança, e
 *   o BullMQ tenta de novo (6 vezes, ~15 min). Até a 0037 o envio era destacado e sem retentativa: um SES fora ou um
 *   processo caindo depois do commit perdia o aviso.
 *
 * ## `execute(): void` — destacado, e não por otimização
 *
 * Quem chama já gravou a senha. A resposta não pode virar erro por causa do aviso, e na rota pública da 0007 esperar o
 * Redis (a fila espera ele voltar) faria o relógio contar o que a resposta não conta. Por isso o `void … .catch(...)`
 * mora AQUI dentro: nenhum chamador consegue esperar o enfileiramento nem esquecer o `.catch`.
 *
 * ⚠️ **O corpo INTEIRO fica protegido** (ajuste A3 do `invariantes-guard` da 0021): um `throw` síncrono escaparia do
 * `.catch` e viraria `500` DEPOIS do commit. Por isso tudo roda dentro do `Promise.resolve().then(...)`.
 *
 * O envio sai pelo `EnviarEmailService` com orçamento PRÓPRIO (`ORCAMENTO_AVISO_SENHA`, D6 da 0021): ninguém chama o
 * canal direto. E o render só é importado aqui (G2 do gate).
 *
 * ⚠️ **O destino é relido na hora do envio** (R-12 da 0037). Hoje não existe troca de e-mail de conta. A feature que a
 * criar precisa decidir para onde vai este aviso — um invasor que trocasse a senha e depois o e-mail durante as
 * retentativas receberia o aviso no endereço dele. Levar o e-mail no job, ou avisar também o antigo.
 */
@injectable()
export class AvisarSenhaAlteradaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService,
    @inject("FilaAvisosConta") private readonly fila: FilaAvisosConta
  ) {}

  execute({ tenantId, userId, via }: Entrada): void {
    void Promise.resolve()
      .then(() => this.fila.enfileirar({ tipo: "senha_alterada", tenantId, userId, via }))
      // Só a mensagem: o job não tem dado pessoal, mas o objeto do erro do ioredis leva o comando inteiro.
      .catch((e) =>
        console.warn("[senha:aviso] falha ao enfileirar", (e as Error)?.message ?? String(e))
      );
  }

  /** Chamado pelo worker. Erro de envio LANÇA, sem o destino na mensagem (G2 da 0037). */
  async enviar({ tenantId, userId, via }: Entrada): Promise<ResultadoAviso> {
    // `findFirst` com as DUAS colunas: o par veio do job, que o servidor escreveu; o `where` composto é a invariante 1.
    const user = await this.prisma.user.findFirst({
      where: { id: userId, tenantId },
      select: { nome: true, email: true }
    });
    if (!user) return "ausente";

    try {
      return await this.email.execute(
        user.email,
        montarEmailSenhaAlterada({
          nome: user.nome,
          via,
          // Sem token e sem parâmetro (nem o e-mail): é a mesma página que qualquer pessoa abre
          // pela tela de login. Não autentica, não identifica a conta, não é oráculo.
          linkRedefinir: `${env.APP_PAINEL_URL}/esqueci-senha`
        }),
        ORCAMENTO_AVISO_SENHA
      );
    } catch (e) {
      // O BullMQ grava a mensagem no Redis (`failedReason`) e o worker a loga; a do SES/SMTP traz o endereço. Erro
      // novo, sem `cause` (o `cause` do ioredis leva a chave com o e-mail — core/0026, D6a).
      throw new Error(semDestino(e, user.email));
    }
  }
}
