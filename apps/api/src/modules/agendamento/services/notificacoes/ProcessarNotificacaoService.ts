import { randomUUID } from "node:crypto";
import { inject, injectable } from "tsyringe";
import { carveOutAtiva, recursoLiberado, TipoAvisoEstabelecimento } from "@aurea/contracts";
import { EntitlementsService } from "../../../../core/subscriptions/services/EntitlementsService";
import { TenantAtivoService } from "../../../../core/tenants/services/TenantAtivoService";
import { env } from "../../../../env";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import type { CanalNotificacao } from "../../../../shared/infra/email/CanalNotificacao";
import type { Relogio } from "../../motor/Relogio";
import type { NotificacaoJob } from "./FilaNotificacoes";
import { RenderizarNotificacaoService } from "./RenderizarNotificacaoService";
import { RenderizarAvisoEstabelecimentoService } from "./RenderizarAvisoEstabelecimentoService";
import { motivoDescarte, type MotivoDescarte } from "./descarteNoEnvio";

/** Desfecho do processamento de um job (para log/teste). */
export type ResultadoProcessamento =
  | "enviada"
  | "tenant_suspenso"
  | "carve_out_expirada"
  | "reserva_ausente"
  | "sem_destino"
  | "throttle"
  // 0032 (aviso ao estabelecimento):
  | "sem_entitlement"
  | "aviso_desligado"
  | "reserva_cancelada"
  // agendamento/0054: lembrete de estabelecimento sem o Premium (guarda e pausa).
  | "fora_do_plano"
  // 0032 / #157 (todos os tipos): o job já enviou numa execução anterior.
  | "ja_enviada"
  // 0038 (e-mail ao cliente): chegou tarde ou a reserva não está mais confirmada.
  | MotivoDescarte;

/** Identidade de UMA execução de job (0032, #157) — o worker passa `job.id` e `job.timestamp`. */
export interface MetaJob {
  id?: string;
  /** `job.timestamp`: criação do job. Não muda em retentativa nem em reprocessamento de travado. */
  criadoEm?: number;
}

/**
 * Prazo da marca "já enviado" (#157): cobre retentativas e reprocessamentos com folga. Exportado para o teste de
 * coerência com a trava dos workers (core/0023, `travaEMarca.spec.ts`): reprocessar depois de um envio só acontece
 * por stall, em até `maxStalledCount × PIOR_RETOMADA_MS` — muito abaixo deste prazo.
 */
export const MARCA_ENVIADO_MS = 24 * 60 * 60 * 1000;

/** Avisos de um tenant na janela que NÃO contam no teto global (D6): movimento normal nunca é cortado por outro. */
const AVISOS_FORA_DO_GLOBAL = 10;

/** Tipos de e-mail ao CLIENTE — o que sobra quando o job não é aviso ao dono. */
type TipoCliente = Exclude<NotificacaoJob["tipo"], TipoAvisoEstabelecimento>;

/**
 * Handler de UM job de notificação (0006) — a unidade de trabalho do worker BullMQ.
 *
 * Dois públicos, desde a 0032: o CLIENTE (`TipoEventoNotificacao`) e o DONO do estabelecimento
 * (`TipoAvisoEstabelecimento`). Mudam o portão de assinatura, o renderizador e os tetos; o resto é comum.
 *
 * INVARIANTES:
 * - **Entitlement — e-mail ao CLIENTE: CARVE-OUT DELIBERADA (0004).** Este job NÃO exige assinatura em dia.
 *   Uma confirmação ou uma remarcação dizem respeito a uma reserva que **já existe**: quem
 *   marcou foi o consumidor-final, que não tem nada a ver com o pagamento do lojista.
 *   Cortar aqui faria o cliente perder o horário por uma dívida alheia — e ainda mancharia
 *   o lojista, que levaria a culpa pelo não comparecimento.
 *
 *   A exceção é limitada por três lados, e é isso que a impede de virar tier grátis:
 *   1. **Não cria ocupação nova** — `hold`/`confirmar` seguem sob `ensureEntitlement`, então
 *      nenhuma reserva nasce depois do vencimento. O lojista não lucra com isto.
 *   2. **Teto de tempo** (`carveOutAtiva`, 90 dias após o fim do acesso). Nasceu quando
 *      `antecedenciaMaxDias` não tinha máximo; desde a 0019 o horizonte tem teto de 365 dias,
 *      que é MAIOR que 90 — então é este teto, e não o do horizonte, que limita a cauda.
 *   3. **`TenantStatus` continua valendo** — suspensão é freio de abuso da plataforma, não
 *      questão de cobrança, e para tudo na hora.
 * - **Entitlement — aviso ao DONO (0032, D7): ESTRITO, sem carve-out.** A carve-out protege o consumidor-final;
 *   o aviso é recurso do módulo para o assinante. Só sai com `situacao?.liberado` — sem assinatura (`null`) ou
 *   vencida, mesmo dentro dos 90 dias, descarta (`sem_entitlement`).
 * - **Recurso de plano — LEMBRETE (agendamento/0054).** O lembrete não é compromisso já assumido com o cliente:
 *   é recurso do plano Premium (`RECURSOS_DE_PLANO.lembretes`). Sai só com `recursoLiberado` sobre a situação do
 *   módulo — a carve-out acima NÃO o cobre (core/0039: carve-out nunca concede plano). Sem o recurso ⇒
 *   `fora_do_plano`, sem marca nem teto. Confirmação, remarcação e cancelamento seguem na carve-out.
 * - **Isolamento:** o job só carrega `tenantId`/`reservaId`; os renders releem tudo por `tenantId`.
 * - **Superfície (anti-abuso):**
 *   - cliente: teto por DESTINO (fecha e-mail-bombing da mesma vítima across tenants) e por TENANT numa janela,
 *     via contador Redis (INCR+TTL). Intocado pela carve-out: é ele, e nunca o entitlement, que segurava o abuso;
 *   - dono (0032, D6): orçamento PRÓPRIO, fora dos dois acima — `notif:aviso:tenant:<id>` (o destino é fixo e
 *     único: teto por tenant = teto por destino) e só DEPOIS, e só além do 10º aviso do tenant, o
 *     `notif:aviso:global`. Estourar o do tenant manda UM e-mail de pausa por janela (nunca calar em silêncio).
 * - **Idempotência (#157):** antes dos tetos e do envio, a marca `notif:enviado:<jobId>:<criadoEm>` (SET NX).
 *   Já marcada ⇒ `ja_enviada`, sem contar teto. QUALQUER erro depois de marcar libera a marca e relança (o
 *   BullMQ re-tenta); `enviada` e `throttle` a mantêm. O `criadoEm` entra na chave porque o lembrete é recriado
 *   com o MESMO `jobId` depois de um reagendamento — só o id calaria o lembrete novo. Residual (R5 da 0032): uma
 *   queda entre marcar e enviar perde aquele e-mail.
 *
 * - **Descarte no envio (0038, #214, #129):** e-mail ao cliente que perdeu o sentido — lembrete de atendimento que já
 *   começou, confirmação/remarcação/cancelamento de atendimento que já terminou, reserva que não está mais confirmada —
 *   é descartado (`motivoDescarte`). Vem DEPOIS do tenant ativo, da carve-out e do portão estrito do aviso ao dono, e
 *   ANTES da marca e dos tetos: só reduz envios, nunca amplia, e não gasta contador nenhum. O reembolso nunca é
 *   descartado; o aviso ao dono não passa por aqui.
 *
 * Erro do canal ao enviar → LANÇA (BullMQ re-tenta por `attempts`/backoff).
 */
@injectable()
export class ProcessarNotificacaoService {
  constructor(
    @inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @inject(TenantAtivoService) private readonly tenantAtivo: TenantAtivoService,
    @inject("HoldStore") private readonly contadores: HoldStore,
    @inject(RenderizarNotificacaoService) private readonly render: RenderizarNotificacaoService,
    @inject("CanalNotificacao") private readonly canal: CanalNotificacao,
    @inject(RenderizarAvisoEstabelecimentoService)
    private readonly renderAviso: RenderizarAvisoEstabelecimentoService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute(job: NotificacaoJob, meta: MetaJob = {}): Promise<ResultadoProcessamento> {
    // 1) Freio da plataforma: tenant suspenso para tudo, na hora (não é cobrança).
    if (!(await this.tenantAtivo.execute(job.tenantId))) {
      return "tenant_suspenso";
    }

    const situacao = await this.entitlements.situacao(job.tenantId, "agendamento");

    const aviso = TipoAvisoEstabelecimento.safeParse(job.tipo);
    if (aviso.success) {
      // 2) Aviso ao dono: assinatura liberada, sem carve-out (D7). `null` (sem assinatura) também barra.
      if (!situacao?.liberado) return "sem_entitlement";

      // 3) Render do aviso: interruptor, reserva, dono.
      const render = await this.renderAviso.execute({
        tenantId: job.tenantId,
        reservaId: job.reservaId,
        tipo: aviso.data
      });
      if (render === "desligado") return "aviso_desligado";
      if (render === "reserva_cancelada") return "reserva_cancelada";
      if (!render) return "reserva_ausente";
      if (!render.destino) return "sem_destino";
      const { destino, conteudo } = render;
      return this.comMarca(meta, async () => {
        if (!(await this.dentroDoTetoDoAviso(job.tenantId))) return "throttle";
        await this.canal.enviar(destino, conteudo);
        return "enviada";
      });
    }

    // 0038: um só "agora" para a carve-out e o descarte.
    const agora = this.relogio.agora();

    // 2) Carve-out com prazo: honra compromisso já assumido, mas não para sempre.
    if (
      situacao &&
      !situacao.liberado &&
      !carveOutAtiva({ fimDoAcesso: situacao.fimDoAcesso, agora })
    ) {
      return "carve_out_expirada";
    }

    // 2b) agendamento/0054: o LEMBRETE é recurso de plano (Premium). Conferido AQUI, na hora do envio, e não ao
    //     programar o job: os jobs seguem programados para toda reserva, então quem assina o Premium depois passa a
    //     ter os lembretes das reservas que já existiam (D3). Sem o recurso — teste, Básico, Standard, sem assinatura
    //     ou vencido na carve-out (a carve-out nunca concede plano, core/0039) — descarta antes da marca e dos tetos.
    //     A situação é a já lida acima, do módulo do recurso (`RECURSOS_DE_PLANO.lembretes.moduleKey`, travado no
    //     `lembretes.gate.spec.ts`). Confirmação, remarcação e cancelamento não dependem de plano.
    if (job.tipo === "lembrete" && !(situacao && recursoLiberado(situacao, "lembretes"))) {
      return "fora_do_plano";
    }

    // 3) Renderiza (relê a reserva por tenantId) — reserva sumiu → descarta. Aqui o tipo é sempre de cliente
    //    (o ramo do aviso retornou acima).
    const render = await this.render.execute({ ...job, tipo: job.tipo as TipoCliente });
    if (!render) return "reserva_ausente";
    if (!render.destino) return "sem_destino";
    const { destino, conteudo } = render;

    // 3b) 0038: o e-mail ainda faz sentido? Um job atrasado (worker parado, Redis fora, backoff) chega depois do
    //     horário; a reserva pode ter sido cancelada depois do enfileiramento (#129). Descarta sem marca nem teto.
    const descarte = motivoDescarte(job.tipo as TipoCliente, render.atendimento, agora);
    if (descarte) return descarte;

    return this.comMarca(meta, async () => {
      // 4) Anti-abuso: teto por destino e por tenant na janela.
      //
      // 0020: a CHAVE do destino é normalizada (aparada, minúsculas). Com o e-mail cru, "A@b.com" e
      // "a@b.com" contavam separado — a mesma caixa de entrada, e o teto por vítima multiplicado
      // pelas variações de caixa. O ENVIO continua para o endereço gravado (passo 5).
      const janela = env.NOTIF_DESTINO_JANELA_MS;
      const nDestino = await this.contadores.incrementarPorIp(
        `notif:destino:${destino.trim().toLowerCase()}`,
        janela
      );
      const nTenant = await this.contadores.incrementarPorIp(`notif:tenant:${job.tenantId}`, janela);
      if (nDestino > env.NOTIF_DESTINO_LIMITE || nTenant > env.NOTIF_TENANT_LIMITE) {
        console.warn(
          `[notificacao:throttle] tenant=${job.tenantId} tipo=${job.tipo} destino=${nDestino} tenantN=${nTenant}`
        );
        return "throttle";
      }

      // 5) Envia (erro propaga → BullMQ re-tenta).
      await this.canal.enviar(destino, conteudo);
      return "enviada";
    });
  }

  /**
   * Marca idempotente por execução de job (#157). Sem `meta.id` (só em teste) roda sem marca. A marca vem DEPOIS
   * dos portões e do render (job descartado não marca) e ANTES dos tetos (envio pulado não conta). Qualquer erro
   * dentro de `fn` — contador do teto ou canal — libera a marca e relança.
   */
  private async comMarca(
    meta: MetaJob,
    fn: () => Promise<"enviada" | "throttle">
  ): Promise<ResultadoProcessamento> {
    if (!meta.id) return fn();
    const chave = `notif:enviado:${meta.id}:${meta.criadoEm ?? 0}`;
    const segredo = randomUUID();
    if (!(await this.contadores.tentarSegurar(chave, segredo, MARCA_ENVIADO_MS))) return "ja_enviada";
    try {
      return await fn();
    } catch (e) {
      await this.contadores.liberar(chave, segredo).catch(() => undefined);
      throw e;
    }
  }

  /**
   * Tetos do aviso ao dono (D6), NESTA ordem: o do tenant; estourado, o e-mail de pausa (uma vez por janela). Só
   * depois, e só além do 10º aviso do tenant, o global — um tenant não gasta o orçamento dos outros.
   */
  private async dentroDoTetoDoAviso(tenantId: string): Promise<boolean> {
    const janela = env.NOTIF_DESTINO_JANELA_MS;
    const nTenant = await this.contadores.incrementarPorIp(`notif:aviso:tenant:${tenantId}`, janela);
    if (nTenant > env.NOTIF_AVISO_TENANT_LIMITE) {
      await this.pausar(tenantId, janela);
      return false;
    }
    if (nTenant <= AVISOS_FORA_DO_GLOBAL) return true;
    const nGlobal = await this.contadores.incrementarPorIp("notif:aviso:global", janela);
    if (nGlobal > env.NOTIF_AVISO_GLOBAL_LIMITE) {
      console.warn(`[notificacao:aviso-global] teto global de avisos estourado: ${nGlobal} na janela`);
      return false;
    }
    return true;
  }

  /** O e-mail de pausa, uma vez por janela por tenant (SET NX). Sem conteúdo de cliente; fora de todo teto. */
  private async pausar(tenantId: string, janela: number): Promise<void> {
    if (!(await this.contadores.tentarSegurar(`notif:aviso:pausa:${tenantId}`, randomUUID(), janela))) return;
    console.warn(`[notificacao:aviso-pausa] tenant=${tenantId} teto de avisos estourado; pausa enviada`);
    const pausa = await this.renderAviso.pausa(tenantId, new Date(Date.now() + janela));
    if (pausa?.destino) await this.canal.enviar(pausa.destino, pausa.conteudo);
  }
}
