import { describe, expect, it } from "vitest";
import { csvComBom, nomeArquivoExportacao } from "./exportarArquivo";

const BOM = String.fromCharCode(0xfeff);

describe("[0047] exportar a lista de clientes", () => {
  it("nome do arquivo com a data do aparelho, dois dígitos no mês e no dia", () => {
    expect(nomeArquivoExportacao(new Date(2026, 0, 5, 23, 59))).toBe("clientes-2026-01-05.csv");
    expect(nomeArquivoExportacao(new Date(2026, 10, 11, 0, 1))).toBe("clientes-2026-11-11.csv");
  });

  it("repõe o BOM que o navegador tirou, sem duplicar", () => {
    expect(csvComBom('"Nome";"E-mail"\r\n')).toBe(`${BOM}"Nome";"E-mail"\r\n`);
    expect(csvComBom(`${BOM}"Nome"`)).toBe(`${BOM}"Nome"`);
    expect(csvComBom("")).toBe(BOM);
  });
});
