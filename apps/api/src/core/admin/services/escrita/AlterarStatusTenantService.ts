import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type {
  AlterarStatusTenantSaida,
  CategoriaSuspensao,
  ResultadoCobrancaSuspensao,
  TenantStatus
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ConvergirCobrancaDoTenantService } from "../../../billing/services/ConvergirCobrancaDoTenantService";
import { AvisarStatusTenantService } from "../../../tenants/services/AvisarStatusTenantService";
import {
  TOKEN_REVOGAR_SESSOES_PUBLICAS,
  type RevogarSessoesPublicasDoTenant
} from "../../../tenants/RevogarSessoesPublicasDoTenant";
import { RegistrarAuditoriaService } from "../RegistrarAuditoriaService";

interface Entrada {
  tenantId: string;
  novoStatus: TenantStatus;
  motivo: string;
  /** Categoria PÚBLICA (core/0035, D6). A rota de suspender a exige; a de reativar não a aceita. */
  categoria?: CategoriaSuspensao;
  /**
   * A tela pede para REPETIR a ação no status atual (core/0050, C5) — o conserto da cobrança fora do status. Com o
   * status já diferente do pedido, a resposta é `409 STATUS_MUDOU`, sem escrita, sem auditoria e sem Stripe.
   */
  repeticao?: boolean;
  admin: { id: string; email: string };
  ip?: string;
}

/**
 * **A alavanca** (0008): escreve `Tenant.status`.
 *
 * ## O que ela destrava
 *
 * O freio da plataforma já existia e já era aplicado em quatro lugares — mas **nenhuma linha de
 * código de produção escrevia esta coluna**. `TenantStatus` nascia `ativo` e ficava. Este
 * serviço é o primeiro escritor, e é por isso que a spec inteira existe.
 *
 * O efeito é imediato e não depende de mais nada:
 * - `withTenant.ts:22` → `404` em toda rota privada, **antes** do entitlement;
 * - `publicRoutes.ts` monta `withTenant` para TODAS as rotas públicas → `404` também nas de
 *   carve-out;
 * - `ProcessarNotificacaoService` → `"tenant_suspenso"`, antes da carve-out;
 * - `AutenticarAssinanteService` → login recusado.
 *
 * ## A cobrança acompanha o status (core/0035, #47)
 *
 * Até a 0035 esta alavanca cortava o acesso e **não** interrompia a cobrança — atender "quero pausar"
 * terminava em chargeback, e o botão dizia "abuso ou fraude" para estreitar a alavanca por texto (CR3).
 * Agora, depois do commit, a alavanca chama `ConvergirCobrancaDoTenantService`: suspenso ⇒ a cobrança é
 * pausada no Stripe (`pause_collection: void`); reativado ⇒ retomada. Serve aos três motivos, inclusive ao
 * pedido do próprio lojista (decisão do Augusto, 2026-10-11).
 *
 * Isto NÃO escreve em `Subscription` (o espelho do Stripe, 0005): a convergência pede ao Stripe e aplica o
 * objeto devolvido pelo caminho único. O gate da 0008 continua de pé.
 *
 * - Roda **depois** do commit e **fora** da transação: é chamada externa, e o status vale mesmo que o
 *   Stripe falhe. Falhou ⇒ `cobranca: "pendente"`, e a rodada da reconciliação converge depois.
 * - Roda **também no `semEfeito`**: suspender de novo um tenant suspenso antes desta spec é como o admin
 *   repara a cobrança dele.
 *
 * ## O aviso ao dono (core/0035, #48)
 *
 * Só com efeito real, destacado (`AvisarStatusTenantService`): a resposta nunca vira erro por causa do
 * e-mail. Leva a **categoria pública**, nunca o `motivo`, que é escrito para a SeabraTech.
 *
 * ## As sessões do consumidor (agendamento/0041, #108)
 *
 * Suspender apagava o acesso do lojista, mas as sessões do consumidor-final (agendamento/0023) ficavam no
 * banco, inertes, e voltavam a valer se a reativação viesse dentro dos 30 dias. Agora a alavanca chama a
 * porta `RevogarSessoesPublicasDoTenant` (o núcleo não importa o módulo; a implementação do agendamento é
 * registrada no `container.ts`), que apaga as sessões do tenant-alvo sem ler nem devolver nada:
 * - **com efeito, nas duas direções**, DENTRO da transação: falhou ⇒ a mudança de status desfaz, como a
 *   auditoria. A reativação alcança as sessões que sobreviveram a uma suspensão anterior ao deploy, ou a de
 *   um `entrar` que passou pelo `withTenant` antes do commit da suspensão (B3 da crítica);
 * - **suspender sem efeito**, DEPOIS da auditoria e tolerante a falha: esse ramo é o reparo da cobrança, e
 *   uma falha nas sessões não pode impedi-lo (B1/G3).
 * A saída ao admin não muda: nenhum dado de consumidor, nem a contagem (C15).
 *
 * ## Uma transação, os dois efeitos
 *
 * ⚠️ O `update` e a linha de auditoria vivem na **mesma transação**. Não pode existir desfecho
 * em que o estabelecimento foi cortado e a trilha não registrou — é a única propriedade que faz
 * a trilha valer alguma coisa. Por isso o `registrarNa` (variante transacional) em vez do
 * `registrar` tolerante a falha que o resto da área administrativa usa.
 *
 * ## Idempotente, mas com registro
 *
 * Suspender quem já está suspenso **não é erro**: responde o estado atual. Mas grava auditoria
 * com `resultado: "sem_efeito"`, porque a tentativa repetida é um fato que a trilha deve
 * guardar. A forma do campo vem do `StripeWebhookEvent` da 0005 (`aplicado | ignorado | …`) —
 * o precedente da casa para "a ação chegou, e este foi o desfecho".
 *
 * ⚠️ **A saída é `AlterarStatusTenantSaida`, do contrato** (0010). Ela era uma interface local
 * daqui: a 0008 contratou a *entrada* e esqueceu a saída, e a tela precisa de `semEfeito` para
 * dizer "nada mudou" em vez de "suspenso com sucesso". Redeclarar o formato no front seria a
 * segunda definição do mesmo objeto, e ela diverge na primeira mudança.
 *
 * ## O que ela NÃO faz
 *
 * **Não derruba as sessões abertas do lojista.** Isso é a 0009. Não é lacuna de segurança: o
 * `withTenant` recusa a requisição seguinte de qualquer sessão daquele tenant, então o acesso
 * fecha na prática — o que falta é o token deixar de ser criptograficamente válido, que é outra
 * conversa.
 */
@injectable()
export class AlterarStatusTenantService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RegistrarAuditoriaService) private readonly auditoria: RegistrarAuditoriaService,
    @inject(ConvergirCobrancaDoTenantService)
    private readonly convergir: ConvergirCobrancaDoTenantService,
    @inject(AvisarStatusTenantService) private readonly avisar: AvisarStatusTenantService,
    @inject(TOKEN_REVOGAR_SESSOES_PUBLICAS)
    private readonly sessoesPublicas: RevogarSessoesPublicasDoTenant
  ) {}

  async execute({
    tenantId,
    novoStatus,
    motivo,
    categoria,
    repeticao,
    admin,
    ip
  }: Entrada): Promise<AlterarStatusTenantSaida> {
    const acao = novoStatus === "suspenso" ? "tenant.suspenso" : "tenant.reativado";

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, status: true }
    });

    if (!tenant) {
      throw new AppError("Estabelecimento não encontrado.", 404, "TENANT_NOT_FOUND");
    }

    // core/0050 (C5, invariantes-guard V1): a repetição nunca vira a ação OPOSTA. Uma tela velha mostrando "ativo"
    // pediria "reativar de novo" num tenant que outro admin acabou de suspender por fraude — e o caminho de baixo
    // reativaria de verdade, com e-mail ao dono. Recusa antes de qualquer escrita.
    if (repeticao && tenant.status !== novoStatus) {
      throw new AppError(
        "O status deste estabelecimento mudou. Confira e tente de novo.",
        409,
        "STATUS_MUDOU"
      );
    }

    if (tenant.status === novoStatus) {
      await this.auditoria.registrar({
        adminId: admin.id,
        adminEmail: admin.email,
        acao,
        resultado: "sem_efeito",
        tenantId,
        motivo,
        categoria: categoria ?? null,
        ip
      });
      if (novoStatus === "suspenso") await this.revogarSemEfeito(tenantId);
      return {
        tenantId,
        status: tenant.status,
        semEfeito: true,
        cobranca: await this.cobranca(tenantId)
      };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id: tenantId }, data: { status: novoStatus } });
      // 0041 (#108): na mesma transação — falhou, a mudança de status desfaz.
      await this.sessoesPublicas.revogar(tx, tenantId);
      // ⚠️ Falha aqui DESFAZ a mudança de status. É o ponto do parágrafo "uma transação".
      await this.auditoria.registrarNa(tx, {
        adminId: admin.id,
        adminEmail: admin.email,
        acao,
        resultado: "aplicado",
        tenantId,
        motivo,
        categoria: categoria ?? null,
        ip
      });
    });

    const cobranca = await this.cobranca(tenantId);
    this.avisar.execute({ tenantId, novoStatus, categoria });

    return { tenantId, status: novoStatus, semEfeito: false, cobranca };
  }

  /** Suspender sem efeito (0041, C12): repara as sessões, sem impedir o reparo da cobrança. */
  private async revogarSemEfeito(tenantId: string): Promise<void> {
    try {
      await this.sessoesPublicas.revogar(this.prisma, tenantId);
    } catch (erro) {
      console.error(
        `[admin:sessoes] falha ao apagar as sessões do consumidor (tenant ${tenantId}): ${(erro as Error).message}`
      );
    }
  }

  /** A convergência, com a falha traduzida para `pendente`: o status já valeu, e a rodada tenta de novo. */
  private async cobranca(tenantId: string): Promise<ResultadoCobrancaSuspensao> {
    try {
      return await this.convergir.execute(tenantId);
    } catch (erro) {
      console.error(
        `[admin:cobranca] convergência falhou (tenant ${tenantId}): ${(erro as Error).message}`
      );
      return "pendente";
    }
  }
}
