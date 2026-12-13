/**
 * Fonte de feriados NACIONAIS (0002). Dado de REFERÊNCIA GLOBAL — idêntico para todo
 * tenant, portanto SEM `tenantId` (análogo a `ModuleCatalog`). Atrás de interface para os
 * testes injetarem um fake sem rede. Token DI: "FeriadosProvider".
 */
export interface FeriadosProvider {
  /** Conjunto de datas civis "YYYY-MM-DD" que são feriado nacional no `ano`. */
  doAno(ano: number): Promise<Set<string>>;
}
