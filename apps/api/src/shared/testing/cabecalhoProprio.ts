import { HEADER_REQUISICAO_PROPRIA } from "@aurea/contracts";

/**
 * O header que o painel e o agendar mandam em TODA requisição (core/0034, #158).
 *
 * Mutação com cookie sem ele é recusada com `403` pelo `exigeCabecalhoProprio`, antes de qualquer rota.
 * Os testes que autenticam por cookie fazem o que o navegador faz: `.set(CABECALHO_PROPRIO)` junto do
 * `.set("Cookie", …)`. A ausência dele é provada em `shared/http/requisicaoPropria.http.spec.ts`.
 */
export const CABECALHO_PROPRIO = { [HEADER_REQUISICAO_PROPRIA]: "1" } as const;
