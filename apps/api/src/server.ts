import { createApp } from "./app";
import { env } from "./env";
import { container } from "./container";
import { iniciarWorkerNotificacoes } from "./modules/agendamento/services/notificacoes/worker";
import { iniciarWorkerAvisosConta } from "./core/avisos/worker";
import { iniciarWorkerLimpeza } from "./core/limpeza/worker";
import { iniciarWorkerReconciliacao } from "./core/subscriptions/services/reconciliacao/worker";
import { avisoDeConfiguracaoCobranca } from "./core/billing/avisarConfiguracaoCobranca";
import { avisoConfiguracaoRecebimentos } from "./core/recebimentos/avisoConfiguracaoRecebimentos";
import { cobrancaConfigurada } from "./shared/infra/stripe/StripeClient";
import { iniciarWorkerPagamentos } from "./modules/agendamento/services/pagamentos/worker";
import { avisoAmbientePagamento } from "./modules/agendamento/services/pagamentos/ambientePagamento";
import { prisma } from "./shared/infra/prisma/client";
import { avisoVinculoRecebimento } from "./shared/infra/stripe/StripeClient";
import { entrarEmEncerramento } from "./shared/infra/redis/conexaoRedis";
import { registroDoProcesso } from "./shared/infra/desligamento/registro";
import { criarDesligamento, type Desligamento } from "./shared/infra/desligamento/desligamento";
import { escutarPedidosDeDesligamento } from "./shared/infra/desligamento/gatilhos";
import { preaquecerHashFicticio } from "./shared/infra/cripto/senha";

// core/0024: o app responde `Connection: close` a partir do pedido de desligamento (ver o fim do arquivo).
let desligamento: Desligamento | null = null;
const app = createApp({ desligando: () => desligamento?.emAndamento() ?? false });

// `EMAIL_TRANSPORTE` em produção: desde a core/0034 (#111) a validação do `env.ts` recusa no boot tudo que
// não é `ses` (o `log` imprimia códigos e links no log). Até ali era um aviso aqui (0006).

// core/0028: os logins comparam a senha de quem não tem conta contra um hash fictício gerado uma vez por processo.
// Gerar aqui só poupa a primeira pessoa que entrar — o oráculo já está fechado pela ordem dentro dos logins.
preaquecerHashFicticio();

const servidor = app.listen(env.API_PORT, () => {
  console.log(`[aurea-api] ouvindo em http://localhost:${env.API_PORT}`);
});

// Worker das notificações (0006). Fica AQUI (não em createApp) para os testes não subirem
// worker nem exigir Redis. Consome a fila BullMQ e envia pelo canal configurado.
iniciarWorkerNotificacoes(container);

// Avisos de conta do núcleo (core/0037, #146): senha alterada, suspensão e reativação, com retentativa.
iniciarWorkerAvisosConta(container);

// Limpeza dos cadastros pendentes e tokens de redefinição vencidos, de 6 em 6 h (core/0037, #38, #44).
void iniciarWorkerLimpeza(container);

/**
 * Reconciliação com o Stripe (0013). Mesma posição e mesmo motivo do worker acima.
 *
 * ⚠️ O `await` não é decorativo: o resultado é o que diz se o Redis respondeu, e é ele que
 * alimenta o aviso. Registrar o repetível e não olhar se deu certo seria repetir, um nível
 * acima, o erro que a feature conserta — depender de uma peça e não saber quando ela sumiu.
 */
void iniciarWorkerReconciliacao(container).then((worker) => {
  const aviso = avisoDeConfiguracaoCobranca({
    configurada: cobrancaConfigurada(),
    temSegredoDeWebhook: Boolean(env.STRIPE_WEBHOOK_SECRET),
    // `null` do iniciador significa "não subiu" — sem Redis, ou sem cobrança configurada. A
    // segunda possibilidade é neutralizada pelo `configurada` acima, que silencia o aviso.
    redisAlcancavel: worker !== null
  });

  if (aviso) {
    console.warn(aviso);
  }
});

// core/0020: webhook Connect sem segredo. Estático e barato (sem rede no boot), como o de cima.
const avisoRecebimentos = avisoConfiguracaoRecebimentos({
  configurada: cobrancaConfigurada(),
  temSegredoDeWebhookConnect: Boolean(env.STRIPE_CONNECT_WEBHOOK_SECRET)
});
if (avisoRecebimentos) {
  console.warn(avisoRecebimentos);
}

/**
 * Pagamento online na reserva (agendamento/0029): o job que fecha o que o webhook não avisou, e o aviso de
 * ambiente — chave de produção com `APP_AGENDAR_URL` sem https público desliga a oferta de pagamento.
 */
void iniciarWorkerPagamentos(container);
const avisoPagamentos = avisoAmbientePagamento(env.STRIPE_SECRET_KEY, env.APP_AGENDAR_URL);
if (avisoPagamentos) {
  console.warn(avisoPagamentos);
}
// core/0041: o vínculo de conta Stripe existente desligado por falta de URL https em produção.
const avisoVinculo = avisoVinculoRecebimento();
if (avisoVinculo) {
  console.warn(avisoVinculo);
}

/**
 * Desligamento gracioso (core/0024). SIGTERM/SIGINT/SIGHUP — e, sob o runner de dev, o pedido por IPC — fecham o HTTP
 * e os workers (esperando o job ativo, até `DESLIGAMENTO_PRAZO_MS`), depois as filas, as conexões Redis e o banco.
 * Os workers, filas e conexões não vêm dos retornos acima: entram no `registroDoProcesso` ao nascer (um repetível
 * devolve `null` sem Redis no arranque com o worker vivo). Ver `shared/infra/desligamento/`.
 */
desligamento = criarDesligamento({
  servidor,
  registro: registroDoProcesso,
  desconectarBanco: () => prisma.$disconnect(),
  entrarEmEncerramento,
  prazoMs: env.DESLIGAMENTO_PRAZO_MS,
  sair: (codigo) => {
    // stdout em TTY no Windows é assíncrono: sair só depois de ele escoar, senão as últimas linhas se perdem.
    process.exitCode = codigo;
    process.stdout.write("", () => process.exit(codigo));
  }
});
escutarPedidosDeDesligamento(process, process.env, desligamento.pedir);
