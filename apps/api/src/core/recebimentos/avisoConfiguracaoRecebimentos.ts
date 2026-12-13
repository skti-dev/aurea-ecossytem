/**
 * Aviso de boot quando a cobrança está configurada mas o webhook CONNECT não está (core/0020).
 *
 * Mesma forma do `avisoDeConfiguracaoCobranca` (0013): não derruba o arranque, mas deixa de ser
 * mudo. A diferença é a gravidade: aqui a falta do segredo NÃO congela estado nenhum — a tela de
 * Recebimentos relê a conta no Stripe sob demanda (plan T4), incluindo a perda de acesso. O que se
 * perde é a atualização sem ninguém abrir a tela. Por isso o texto diz o que continua funcionando.
 *
 * ⚠️ Como o da 0013, ele não confere se o ENDPOINT existe na conta do Stripe (isso exigiria rede no
 * boot). Quem cobre a falta do endpoint é a releitura sob demanda, por construção.
 */
export interface EstadoDosRecebimentos {
  /** Há `STRIPE_SECRET_KEY`? Sem ela o ambiente não conecta contas, e isso é legítimo. */
  configurada: boolean;
  /** Há `STRIPE_CONNECT_WEBHOOK_SECRET`? */
  temSegredoDeWebhookConnect: boolean;
}

/** Devolve o aviso, ou `null`. Separado do `console` para ser testável sem subir o `server.ts`. */
export function avisoConfiguracaoRecebimentos(estado: EstadoDosRecebimentos): string | null {
  if (!estado.configurada || estado.temSegredoDeWebhookConnect) {
    return null;
  }

  return [
    "⚠️  [recebimentos] STRIPE_CONNECT_WEBHOOK_SECRET ausente: o webhook /webhooks/stripe-connect",
    "   vai responder 503 a todo evento das contas de recebimento dos lojistas.",
    "   A tela de Recebimentos CONTINUA funcionando (relê a conta no Stripe quando é aberta), mas",
    "   mudanças feitas pelo Stripe só aparecem quando alguém abrir a tela.",
    "   Configure o endpoint de \"Events on Connected accounts\" — checklist no .env.example."
  ].join("\n");
}
