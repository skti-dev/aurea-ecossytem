import { COLUNAS_CSV_CLIENTES } from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import type { LinhaCliente } from "./consultaClientes";

/**
 * O CSV da exportação da lista de clientes (agendamento/0047, D3/D4). PURO: sem Prisma, sem anotações (P4 da 0045 —
 * as notas nunca saem do painel; o `clientes.gate` trava que este arquivo não importa nenhum dos dois).
 *
 * Formato para o Excel em português: BOM (UTF-8, para os acentos), separador `;`, fim de linha `\r\n`, todo campo
 * entre aspas (aspas internas dobradas). Datas `DD/MM/AAAA` no fuso do estabelecimento.
 *
 * INJEÇÃO DE FÓRMULA (D4, OWASP): o nome vem do consumidor anônimo — entrada não confiável. Toda célula de TEXTO que
 * começa com `=`, `+`, `-`, `@`, tab ou retorno ganha um `'` na frente, e a planilha a mostra como texto. Os
 * contadores são números do banco e não passam por aqui.
 */

/** O BOM do UTF-8, montado pelo código (nunca o caractere literal no fonte — memória do projeto). */
const BOM = String.fromCharCode(0xfeff);
const SEPARADOR = ";";
const FIM_DE_LINHA = "\r\n";
const INICIO_DE_FORMULA = /^[=+\-@\t\r]/;

/** Uma célula de texto: anti-fórmula, aspas dobradas, entre aspas. `null` vira célula vazia. */
export function celulaTexto(valor: string | null): string {
  if (valor === null) return '""';
  const seguro = INICIO_DE_FORMULA.test(valor) ? `'${valor}` : valor;
  return `"${seguro.replace(/"/g, '""')}"`;
}

/** Uma célula numérica (contador do banco, inteiro): entre aspas, sem prefixo. */
export function celulaNumero(valor: bigint | number): string {
  return `"${String(valor)}"`;
}

/** `Date` (UTC) → `DD/MM/AAAA` no fuso do estabelecimento; `null` ⇒ `null`. */
export function dataCurta(instante: Date | null, tz: string): string | null {
  if (!instante) return null;
  const iso = instanteISO(instante.getTime(), tz); // "AAAA-MM-DDTHH:mm…±hh:mm", já no fuso
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** O arquivo inteiro: BOM, cabeçalho do contrato e uma linha por cliente, na ordem recebida (a da lista). */
export function montarCsvClientes(linhas: LinhaCliente[], tz: string): string {
  const cabecalho = COLUNAS_CSV_CLIENTES.map(celulaTexto).join(SEPARADOR);
  const corpo = linhas.map((l) =>
    [
      celulaTexto(l.nome),
      celulaTexto(l.email),
      celulaTexto(l.telefone),
      celulaNumero(l.realizadas),
      celulaNumero(l.proximas),
      celulaNumero(l.canceladas),
      celulaNumero(l.faltas),
      celulaTexto(dataCurta(l.ultimaVisita, tz)),
      celulaTexto(dataCurta(l.proximaReserva, tz))
    ].join(SEPARADOR)
  );
  return BOM + [cabecalho, ...corpo].join(FIM_DE_LINHA) + FIM_DE_LINHA;
}

/** `clientes-AAAA-MM-DD.csv`, com a data de hoje no fuso do estabelecimento (só dígitos e hífen: seguro no header). */
export function nomeArquivoExportacao(agora: Date, tz: string): string {
  return `clientes-${instanteISO(agora.getTime(), tz).slice(0, 10)}.csv`;
}
