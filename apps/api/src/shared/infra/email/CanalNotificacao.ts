import type { CanalNotificacao as TipoCanal } from "@aurea/contracts";

/**
 * Conteúdo já RENDERIZADO de uma notificação, pronto para o canal despachar. O canal não
 * conhece o domínio (reserva, evento) — só recebe destino + este payload.
 */
export interface ConteudoNotificacao {
  assunto: string;
  texto: string;
  html: string;
  /**
   * `Reply-To` (core/0035). O remetente é `nao-responda@`; o aviso de suspensão pede ao lojista que
   * responda, e a resposta tem de cair no suporte. Endereço NOSSO (env), nunca vindo de requisição.
   */
  responderPara?: string;
  /**
   * Nome de exibição do remetente (core/0037, D5): o do estabelecimento, nos e-mails da reserva ao consumidor. Vira
   * `"<nome> via <marca>"`, com o endereço do `EMAIL_FROM` (`montarRemetente`). Chega JÁ neutralizado por quem renderiza
   * (`nomeParaRemetente`); ausente = o `EMAIL_FROM` de sempre.
   */
  remetente?: string;
}

/**
 * Adapter de canal de notificação (0006). ANÁLOGO a `FeriadosProvider`/`StorageProvider`:
 * interface pura atrás do token DI `"CanalNotificacao"`. v1 registra o canal de e-mail; o
 * WhatsApp pluga depois como outra impl do MESMO contrato, sem tocar os serviços de reserva.
 *
 * `enviar` LANÇA em falha real de entrega — quem chama (o worker) decide re-tentar.
 */
export interface CanalNotificacao {
  readonly tipo: TipoCanal;
  enviar(destino: string, conteudo: ConteudoNotificacao): Promise<void>;
}
