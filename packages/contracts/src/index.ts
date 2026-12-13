/**
 * @aurea/contracts — fonte única de tipos e schemas (zod) compartilhados entre
 * o backend (apps/api) e os apps web (painel, agendar).
 *
 * Regra: o contrato nasce aqui. Backend valida entrada/saída com estes schemas;
 * front deriva tipos daqui. Nada de tipo duplicado espalhado pelos apps.
 */
export * from "./core/index.js";
export * from "./modules/agendamento/index.js";
