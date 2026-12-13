import { container } from "tsyringe";
import { prisma } from "./shared/infra/prisma/client";
import { RelogioSistema } from "./modules/agendamento/motor/Relogio";
import { BrasilApiFeriadosProvider } from "./modules/agendamento/services/feriados/BrasilApiFeriadosProvider";
import { ReservasOcupadasPrisma } from "./modules/agendamento/services/slots/ReservasOcupadasProvider";
import { RedisHoldStore } from "./shared/infra/contadores/RedisHoldStore";
import { R2StorageProvider } from "./shared/infra/storage/R2StorageProvider";
import { env } from "./env";
import { BullMqFilaNotificacoes } from "./modules/agendamento/services/notificacoes/BullMqFilaNotificacoes";
import { BullMqFilaAvisosConta } from "./core/avisos/BullMqFilaAvisosConta";
import { EmailCanal } from "./shared/infra/email/EmailCanal";
import { LogCanal } from "./shared/infra/email/LogCanal";
import { TOKEN_PROCESSADOR_PAGAMENTO_CONNECT } from "./core/recebimentos/ProcessadorPagamentoConnect";
import { ProcessarEventoPagamentoService } from "./modules/agendamento/services/pagamentos/ProcessarEventoPagamentoService";
import { TOKEN_REVOGAR_SESSOES_PUBLICAS } from "./core/tenants/RevogarSessoesPublicasDoTenant";
import { TOKEN_HISTORICO_COBRANCAS_DA_CONTA } from "./core/recebimentos/HistoricoCobrancasDaConta";
import { HistoricoCobrancasDaContaService } from "./modules/agendamento/services/pagamentos/HistoricoCobrancasDaContaService";
import { RevogarSessoesConsumidorDoTenantService } from "./modules/agendamento/services/consumidor/RevogarSessoesConsumidorDoTenantService";

/**
 * Registro de dependências (tsyringe). Importado uma vez no bootstrap.
 * Serviços recebem o Prisma via `@inject("PrismaClient")`.
 */
container.registerInstance("PrismaClient", prisma);

/**
 * Motor de slots do agendamento (0002/0003). O provedor de feriados é singleton para o cache
 * por ano sobreviver entre requisições. `ReservasOcupadasProvider` já é a impl REAL (0003):
 * desconta reservas confirmadas + holds ativos. `HoldStore` é a trava atômica do hold (Redis,
 * conexão preguiçosa — a api sobe sem Redis; testes sobrescrevem por um fake em memória).
 */
container.registerSingleton("Relogio", RelogioSistema);
container.registerSingleton("FeriadosProvider", BrasilApiFeriadosProvider);
container.registerSingleton("ReservasOcupadasProvider", ReservasOcupadasPrisma);
container.registerSingleton("HoldStore", RedisHoldStore);

/**
 * Storage de imagens de marca (0008). Singleton (reusa o cliente S3). Fail-closed se as
 * env de R2 faltarem — a api sobe normal; só o upload recusa com erro claro.
 */
container.registerSingleton("StorageProvider", R2StorageProvider);

/**
 * Notificações (0006). O CANAL é escolhido por env: `EMAIL_TRANSPORTE=log` (default, offline —
 * fail-open; recusado em produção pelo `env.ts` desde a core/0034) usa `LogCanal`; `ethereal`/`ses` usam `EmailCanal` (nodemailer). A FILA é BullMQ
 * sobre o mesmo Redis do hold (conexão preguiçosa; enfileirar é fail-open no gancho). O worker
 * consumidor sobe só no `server.ts`.
 */
container.registerSingleton(
  "CanalNotificacao",
  env.EMAIL_TRANSPORTE === "log" ? LogCanal : EmailCanal
);
container.registerSingleton("FilaNotificacoes", BullMqFilaNotificacoes);

/**
 * Avisos de conta do núcleo (core/0037, #146): senha alterada, suspensão e reativação, por uma fila BullMQ com
 * retentativa. Os testes registram a `FilaAvisosContaMemoria` no lugar — o singleton real abre conexão com o Redis.
 */
container.registerSingleton("FilaAvisosConta", BullMqFilaAvisosConta);

/**
 * Pagamento online na reserva (agendamento/0029): o webhook Connect é do core, mas os eventos de pagamento
 * são regra do agendamento. O core declara a porta (`ProcessadorPagamentoConnect`) e não importa o módulo;
 * a implementação entra aqui.
 */
container.register(TOKEN_PROCESSADOR_PAGAMENTO_CONNECT, { useClass: ProcessarEventoPagamentoService });

/**
 * Sessões do consumidor na alavanca do admin (agendamento/0041, #108): suspender (ou reativar) apaga as
 * sessões públicas do tenant, na transação da mudança de status. O core declara a porta
 * (`RevogarSessoesPublicasDoTenant`) e não importa o módulo; a implementação entra aqui.
 */
container.register(TOKEN_REVOGAR_SESSOES_PUBLICAS, { useClass: RevogarSessoesConsumidorDoTenantService });

/**
 * "Esta conta de recebimento já cobrou?" (core/0041): a troca de conta pelo vínculo só vale para conta que nunca
 * cobrou. As sessões de pagamento são do agendamento; o core declara a porta e não importa o módulo.
 */
container.register(TOKEN_HISTORICO_COBRANCAS_DA_CONTA, { useClass: HistoricoCobrancasDaContaService });

export { container };
