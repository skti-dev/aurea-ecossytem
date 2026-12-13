import type { CategoriaSuspensao, TenantStatus } from "@aurea/contracts";
// O tipo vem do SERVIÇO do aviso, e não do render: o G2 do `senhaAlterada.gate` só deixa um arquivo importar o render.
import type { ViaTrocaSenha } from "../auth/services/AvisarSenhaAlteradaService";

/** Nome da fila. ⚠️ Sem `:` — o BullMQ 6 rejeita dois-pontos (0006). */
export const FILA_AVISOS_CONTA = "core-avisos-conta";

/**
 * Um aviso de conta na fila (core/0037, D1, #146). **Só ids**: o worker relê o destinatário no banco por
 * `{ id, tenantId }`, então nada pessoal (e-mail, nome) fica no Redis — nem na espera, nem na retenção dos falhos.
 * O `tenantId` vem sempre do servidor (do usuário que trocou a senha, ou do tenant-alvo da alavanca do admin).
 */
export type AvisoContaJob =
  | { tipo: "senha_alterada"; tenantId: string; userId: string; via: ViaTrocaSenha }
  | {
      tipo: "status_tenant";
      tenantId: string;
      /** Um job por DONO: uma falha no envio a um só repete o envio a ele. */
      userId: string;
      novoStatus: TenantStatus;
      categoria?: CategoriaSuspensao;
    };

/**
 * A fila dos avisos de conta (core/0037). Interface atrás do token DI `"FilaAvisosConta"`: a impl BullMQ em produção,
 * o fake em memória nos testes (que não sobem Redis).
 *
 * `enfileirar` pode esperar o Redis voltar (a conexão da fila tem `maxRetriesPerRequest: null`) — por isso quem chama
 * nunca espera: os serviços de aviso disparam destacado.
 */
export interface FilaAvisosConta {
  enfileirar(job: AvisoContaJob): Promise<void>;
}

/** Desfecho do envio de um aviso (para o worker e os testes). */
export type ResultadoAviso = "enviada" | "throttle" | "ausente" | "desatualizado";

/** Contexto de um job nos logs e nos avisos de trava. Só ids e o tipo — nada pessoal. */
export function descreverAvisoConta(job: AvisoContaJob): string {
  return `tenant ${job.tenantId}, tipo ${job.tipo}, usuário ${job.userId}`;
}
