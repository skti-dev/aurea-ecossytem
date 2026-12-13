/**
 * Baixar a lista de clientes exportada (agendamento/0047, P4). As partes puras (nome do arquivo, conteúdo com BOM) são
 * testadas em `exportarArquivo.spec.ts`; `baixarArquivo` só mexe no DOM.
 */

/** O BOM do UTF-8, montado pelo código (nunca o caractere literal no fonte). */
const BOM = String.fromCharCode(0xfeff);

/**
 * `clientes-AAAA-MM-DD.csv`, com a data do APARELHO (P5 da crítica: o CORS não expõe o `Content-Disposition` da api,
 * que traz o nome no fuso do estabelecimento).
 */
export function nomeArquivoExportacao(agora: Date = new Date()): string {
  const dois = (n: number) => String(n).padStart(2, "0");
  return `clientes-${agora.getFullYear()}-${dois(agora.getMonth() + 1)}-${dois(agora.getDate())}.csv`;
}

/**
 * O texto do CSV com o BOM de volta na frente (a decodificação do navegador o tira; sem ele, o Excel em português erra
 * os acentos). Não duplica se ele já estiver lá.
 */
export function csvComBom(texto: string): string {
  return texto.startsWith(BOM) ? texto : BOM + texto;
}

/** Entrega o arquivo ao navegador (o `<a download>` de sempre — precedente no admin, `PassoCodigos.tsx`). */
export function baixarArquivo(conteudo: string, nome: string, tipo = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
