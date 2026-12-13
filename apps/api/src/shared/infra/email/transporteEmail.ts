import nodemailer, { type Transporter } from "nodemailer";
import type SESTransport from "nodemailer/lib/ses-transport";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { env } from "../../../env";

/**
 * Fábrica do transporte de e-mail (0006), escolhido por `EMAIL_TRANSPORTE`:
 * - `ethereal` (dev/teste): conta de teste do nodemailer; cada envio gera uma URL de preview
 *   (logada pelo `EmailCanal`). Requer rede para criar a conta.
 * - `ses` (produção): AWS SES via `@aws-sdk/client-ses` (o SDK v3 já usado pelo R2). Credenciais
 *   vêm do ambiente/role — NUNCA do repo.
 *
 * Assíncrona porque o ethereal cria a conta sob demanda. O `EmailCanal` memoiza o resultado.
 *
 * **Timeouts de 10 s nos dois transportes (agendamento/0023).** O pedido de código do consumidor
 * roda fora da resposta, sob um limite de serviços em voo; um envio pendurado prenderia uma vaga.
 * Um `Promise.race` na chamada soltaria a vaga mas deixaria a conexão aberta (o padrão do
 * nodemailer vai a 10 min), então o timeout tem de ser DO transporte. Vale para todo e-mail da
 * api: nenhum envio legítimo precisa de mais que isso, e o do agendamento tem retentativa na fila.
 */
export const TIMEOUT_EMAIL_MS = 10_000;

export async function criarTransporteEmail(): Promise<Transporter> {
  if (env.EMAIL_TRANSPORTE === "ses") {
    // O SES v2 é HTTP (SDK), não SMTP: o timeout mora no `requestHandler` do cliente.
    const sesClient = new SESv2Client({
      region: env.AWS_REGION,
      requestHandler: { requestTimeout: TIMEOUT_EMAIL_MS, connectionTimeout: TIMEOUT_EMAIL_MS }
    });
    const opcoes: SESTransport.Options = { SES: { sesClient, SendEmailCommand } };
    return nodemailer.createTransport(opcoes);
  }

  // ethereal
  const conta = await nodemailer.createTestAccount();
  return nodemailer.createTransport({
    host: conta.smtp.host,
    port: conta.smtp.port,
    secure: conta.smtp.secure,
    auth: { user: conta.user, pass: conta.pass },
    connectionTimeout: TIMEOUT_EMAIL_MS,
    greetingTimeout: TIMEOUT_EMAIL_MS,
    socketTimeout: TIMEOUT_EMAIL_MS
  });
}
