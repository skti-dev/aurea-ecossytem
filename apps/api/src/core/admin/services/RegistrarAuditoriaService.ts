import { inject, injectable } from "tsyringe";
import type { PrismaClient, Prisma } from "@prisma/client";
import type { AcaoAuditoria, CategoriaSuspensao, ResultadoAuditoria } from "@aurea/contracts";

/**
 * Teto do e-mail gravado na trilha.
 *
 * ⚠️ `adminEmail` recebe **string arbitrária de anônimo** — é o e-mail TENTADO, e o ramo mais
 * importante da trilha é justamente aquele em que a conta não existe. O `z.string().email()` do
 * `AdminLoginInput` já limita a 160, mas o truncamento aqui é o que impede a tabela de virar
 * depósito de payload para qualquer chamador futuro que não passe pela rota.
 */
const MAX_EMAIL = 160;
/** Idem para o IP: `x-forwarded-for` encadeado pode chegar longo. */
const MAX_IP = 60;

export interface EntradaAuditoria {
  /** `null` quando não há conta atrás do evento — ver o docstring da classe. */
  adminId: string | null;
  /** O e-mail **tentado**. Sempre existe. */
  adminEmail: string;
  acao: AcaoAuditoria;
  resultado: ResultadoAuditoria;
  /** ALVO da ação, nunca escopo de consulta. */
  tenantId?: string | null;
  motivo?: string | null;
  /** Categoria pública da suspensão (core/0035). Só a alavanca de suspender preenche. */
  categoria?: CategoriaSuspensao | null;
  /**
   * E-mail da conta de admin que a ação AFETOU (core/0044). Só as ações de gestão de contas preenchem;
   * `adminEmail` continua sendo quem agiu.
   */
  alvoAdminEmail?: string | null;
  ip?: string | null;
}

/**
 * Trilha de auditoria da área administrativa (0008). **Append-only.**
 *
 * ## A única operação que existe
 *
 * A classe expõe `registrar()` e nada mais. Não há `atualizar`, não há `remover`, e isso é a
 * forma de garantia — não um esquecimento a ser "completado" depois. Quem precisar corrigir uma
 * linha da trilha está querendo reescrever história, e a resposta é gravar um evento novo.
 *
 * `routes.gate.spec.ts` lê o código-fonte de `src/` e falha se `auditoriaAdmin.update`,
 * `.delete`, `.deleteMany`, `.updateMany`, `.upsert` — ou SQL cru sobre `auditoria_admin` —
 * aparecerem em qualquer lugar.
 *
 * Desde a core/0034 (#50), o **banco** também recusa: triggers `BEFORE UPDATE OR DELETE` e `BEFORE
 * TRUNCATE` em `auditoria_admin` lançam erro para qualquer conexão do app (migration
 * `*_0034_trilhas_append_only`, travada por `core/trilhasAppendOnly.gate.spec.ts`).
 *
 * ⚠️ **O alcance disso, dito honestamente:** o trigger não resiste à credencial de DONO do banco
 * (`DROP`/`DISABLE TRIGGER`), e o projeto tem uma `DATABASE_URL` só, com direitos de dono. Fechar
 * isso é um segundo papel de Postgres (o app sem `UPDATE`/`DELETE`/`TRUNCATE`), que volta com o
 * deploy (R-50 da core/0034). Não vale escrever "trilha imutável" sem esta frase do lado.
 *
 * ## `registrarNa` existe por causa da transação
 *
 * A escrita da alavanca (suspender/reativar) grava o status e a trilha na **mesma transação**:
 * não pode existir desfecho em que o tenant foi suspenso e o registro não aconteceu — é a única
 * propriedade que faz a trilha valer alguma coisa. Por isso a variante que aceita o cliente da
 * transação.
 *
 * ## O que NÃO entra aqui
 *
 * Leitura cross-tenant (decisão **D4**) — ela vai para log estruturado da aplicação, declarado
 * como não-fonte-de-verdade. A tabela só cresce com ação real; se a leitura entrasse, ela
 * cresceria com navegação.
 */
@injectable()
export class RegistrarAuditoriaService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  /**
   * Grava um evento.
   *
   * ⚠️ **Nunca lança para quem chamou.** Uma falha ao auditar não pode transformar um login
   * recusado num 500, nem impedir a resposta de sair — o desfecho da ação já aconteceu. A falha
   * vai para o log de erro, que é onde alguém a vê.
   *
   * A exceção é `registrarNa`: dentro da transação, falhar é exatamente o que deve acontecer.
   */
  async registrar(entrada: EntradaAuditoria): Promise<void> {
    try {
      await this.prisma.auditoriaAdmin.create({ data: dados(entrada) });
    } catch (erro) {
      console.error("[admin:auditoria] falha ao registrar", entrada.acao, erro);
    }
  }

  /** Variante transacional: a falha PROPAGA e desfaz o efeito junto. */
  async registrarNa(tx: Prisma.TransactionClient, entrada: EntradaAuditoria): Promise<void> {
    await tx.auditoriaAdmin.create({ data: dados(entrada) });
  }
}

function dados(entrada: EntradaAuditoria) {
  return {
    adminId: entrada.adminId,
    adminEmail: entrada.adminEmail.trim().toLowerCase().slice(0, MAX_EMAIL),
    acao: entrada.acao,
    resultado: entrada.resultado,
    tenantId: entrada.tenantId ?? null,
    motivo: entrada.motivo ?? null,
    categoria: entrada.categoria ?? null,
    // Mesmo teto e normalização do `adminEmail`: é o mesmo tipo de dado.
    alvoAdminEmail: entrada.alvoAdminEmail?.trim().toLowerCase().slice(0, MAX_EMAIL) ?? null,
    ip: entrada.ip?.slice(0, MAX_IP) ?? null
  };
}
