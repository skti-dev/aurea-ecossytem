import { injectable } from "tsyringe";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../../../env";
import type { CanalNotificacao, ConteudoNotificacao } from "./CanalNotificacao";
import { criarTransporteEmail } from "./transporteEmail";
import { montarRemetente } from "./remetente";

/**
 * Canal de e-mail (0006) via nodemailer. O transporte real (ethereal/ses) é resolvido
 * PREGUIÇOSAMENTE no primeiro envio e memoizado — a API sobe sem tocar a rede/SES. `enviar`
 * LANÇA se a entrega falhar (o worker re-tenta por `attempts`/backoff do BullMQ).
 */
@injectable()
export class EmailCanal implements CanalNotificacao {
  readonly tipo = "email" as const;
  private transporte?: Promise<Transporter>;

  private obterTransporte(): Promise<Transporter> {
    if (!this.transporte) this.transporte = criarTransporteEmail();
    return this.transporte;
  }

  async enviar(destino: string, conteudo: ConteudoNotificacao): Promise<void> {
    const transporte = await this.obterTransporte();
    const info = await transporte.sendMail({
      from: montarRemetente(env.EMAIL_FROM, conteudo.remetente),
      to: destino,
      subject: conteudo.assunto,
      text: conteudo.texto,
      html: conteudo.html,
      ...(conteudo.responderPara ? { replyTo: conteudo.responderPara } : {})
    });

    // No ethereal, a URL de preview é o "onde foi parar" o e-mail em dev/teste.
    const preview = nodemailer.getTestMessageUrl(info);
    if (preview) console.log(`[notificacao:email] preview=${preview}`);
  }
}
