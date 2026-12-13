import { injectable } from "tsyringe";
import type { CanalNotificacao, ConteudoNotificacao } from "./CanalNotificacao";

/**
 * Canal de FALLBACK (0006): não envia nada de verdade — só registra no log. É o padrão quando
 * `EMAIL_TRANSPORTE=log` (ou ausente), no mesmo espírito fail-open do R2 (0008): a API sobe e
 * funciona offline, sem provedor configurado. Nunca lança.
 *
 * ⚠️ Imprime o corpo do e-mail — código de acesso, links de redefinição e de confirmação. Por isso
 * só existe fora de produção: com `NODE_ENV=production` o `env.ts` recusa o boot com qualquer
 * transporte que não seja `ses` (core/0034, #111).
 */
@injectable()
export class LogCanal implements CanalNotificacao {
  readonly tipo = "email" as const;

  async enviar(destino: string, conteudo: ConteudoNotificacao): Promise<void> {
    console.log(
      `[notificacao:log] para=${destino} assunto="${conteudo.assunto}"` +
        (conteudo.remetente ? ` de="${conteudo.remetente}"` : "") +
        (conteudo.responderPara ? ` responder-para=${conteudo.responderPara}` : "") +
        `\n${conteudo.texto}`
    );
  }
}
