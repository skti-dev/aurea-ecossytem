import { CODIGO_ACESSO_DIGITOS } from "@aurea/contracts";

/**
 * Limpa o que a pessoa digitou ou COLOU no campo do código (0023).
 *
 * O código costuma vir copiado do e-mail como "123 456" ou "123456 " (com espaço, quebra de linha).
 * Um `maxLength=6` no input cortaria "123 456" em "123 45", e o contrato (`^\d{6}$`) recusaria.
 * Por isso: fica só com os dígitos, até o tamanho do código.
 */
export function limparCodigo(bruto: string): string {
  return bruto.replace(/\D/g, "").slice(0, CODIGO_ACESSO_DIGITOS);
}
