import { describe, expect, it, vi } from "vitest";
import { fusoValido } from "@aurea/contracts";
import {
  FUSOS,
  FUSO_UTC,
  NOMES_PT,
  REGIOES_PT,
  SUBREGIOES_PT,
  comSelecionado,
  minutosDoOffset,
  montarOpcoesFuso,
  normalizarOffset,
  offsetDe,
  opcaoDoFuso,
  opcoesIniciais,
  rotuloFuso,
  zonasDoRuntime,
  type Agendar
} from "./fusos";

/**
 * 0028 — todos os fusos. O offset depende da data (horário de verão), então TODO assert de offset
 * usa um instante fixo: janeiro (verão no sul, inverno no norte) e julho.
 */
const JANEIRO = new Date("2026-01-15T12:00:00Z");
const JULHO = new Date("2026-07-15T12:00:00Z");

/** Agenda na hora, contando as vezes — a montagem real usa tempo ocioso. */
function agendarContando() {
  const agendar = vi.fn<Agendar>((proxima) => proxima());
  return agendar;
}

describe("[0028] rótulos", () => {
  it("os 14 do Brasil mantêm o rótulo de antes", () => {
    expect(rotuloFuso("America/Sao_Paulo")).toBe("Brasília — SP, RJ, MG, Sul e Sudeste");
    expect(rotuloFuso("America/Noronha")).toBe("Fernando de Noronha — PE (arquipélago)");
  });

  it("os demais viram 'Cidade (Região)', com a cidade em português quando há exônimo (0051)", () => {
    expect(rotuloFuso("Europe/Lisbon")).toBe("Lisboa (Europa)");
    expect(rotuloFuso("America/New_York")).toBe("Nova York (América)");
    expect(rotuloFuso("Europe/London")).toBe("Londres (Europa)");
    expect(rotuloFuso("America/Mexico_City")).toBe("Cidade do México (América)");
    expect(rotuloFuso("Indian/Maldives")).toBe("Maldivas (Índico)");
    expect(rotuloFuso("America/Los_Angeles")).toBe("Los Angeles (América)");
  });

  it("três partes mostram a região do meio (0051)", () => {
    expect(rotuloFuso("America/Argentina/Buenos_Aires")).toBe("Buenos Aires (Argentina, América)");
    expect(rotuloFuso("America/Argentina/Salta")).toBe("Salta (Argentina, América)");
    expect(rotuloFuso("America/Argentina/Cordoba")).toBe("Córdoba (Argentina, América)");
    expect(rotuloFuso("America/Indiana/Knox")).toBe("Knox (Indiana, América)");
    expect(rotuloFuso("America/North_Dakota/Beulah")).toBe("Beulah (Dakota do Norte, América)");
  });

  it("TODO segmento do meio do runtime tem rótulo na tabela", () => {
    const meios = new Set(
      zonasDoRuntime()
        .filter((tz) => tz.split("/").length > 2)
        .map((tz) => tz.split("/").slice(1, -1).join("/"))
    );
    for (const m of meios) expect(SUBREGIOES_PT, `segmento sem rótulo: ${m}`).toHaveProperty(m);
  });

  it("UTC por extenso; id sem região aparece como veio", () => {
    expect(rotuloFuso("UTC")).toBe("UTC — Tempo Universal Coordenado");
    expect(rotuloFuso("XYZ")).toBe("XYZ");
  });

  it("aliases antigos e novos têm o mesmo nome em português (0051)", () => {
    expect(rotuloFuso("Asia/Calcutta")).toBe("Calcutá (Ásia)");
    expect(rotuloFuso("Asia/Kolkata")).toBe("Calcutá (Ásia)");
    expect(rotuloFuso("Europe/Kiev")).toBe(rotuloFuso("Europe/Kyiv"));
    expect(rotuloFuso("Asia/Saigon")).toBe(rotuloFuso("Asia/Ho_Chi_Minh"));
  });

  it("a tabela de exônimos só tem zona válida e nome diferente do id", () => {
    for (const [tz, nome] of Object.entries(NOMES_PT)) {
      expect(fusoValido(tz), `zona inválida: ${tz}`).toBe(true);
      const doId = tz.split("/").pop()!.replace(/_/g, " ");
      expect(nome, `exônimo igual ao id: ${tz}`).not.toBe(doId);
    }
  });

  it("nenhum dos 14 do Brasil passa pela tabela (o rótulo curado manda)", () => {
    for (const f of FUSOS) expect(rotuloFuso(f.tz)).toBe(`${f.cidade} — ${f.regiao}`);
  });

  it("TODA zona do runtime tem região traduzida — nenhum prefixo em inglês no rótulo", () => {
    const prefixos = new Set(zonasDoRuntime().map((tz) => tz.split("/")[0]!));
    for (const p of prefixos) expect(REGIOES_PT, `prefixo sem tradução: ${p}`).toHaveProperty(p);
  });
});

describe("[0028] offset", () => {
  it("formata o offset do instante, inclusive meia hora e horário de verão", () => {
    expect(offsetDe("America/Sao_Paulo", JANEIRO)).toBe("GMT-3");
    expect(offsetDe("Asia/Kolkata", JANEIRO)).toBe("GMT+5:30");
    expect(offsetDe("Europe/Lisbon", JANEIRO)).toBe("GMT");
    expect(offsetDe("Europe/Lisbon", JULHO)).toBe("GMT+1");
  });

  it.each([
    ["GMT+0", "GMT"],
    ["GMT-0", "GMT"],
    ["GMT+00:00", "GMT"],
    ["GMT", "GMT"],
    ["GMT+1", "GMT+1"],
    ["GMT-10", "GMT-10"],
    ["GMT+5:30", "GMT+5:30"],
    ["", ""]
  ])("normalizarOffset(%j) = %j — o zero não depende da versão do ICU", (texto, esperado) => {
    expect(normalizarOffset(texto)).toBe(esperado);
  });

  it("offsetDe devolve 'GMT' mesmo quando o ICU escreve 'GMT+0'", () => {
    const original = Intl.DateTimeFormat.prototype.formatToParts;
    const espiao = vi
      .spyOn(Intl.DateTimeFormat.prototype, "formatToParts")
      .mockImplementation(function (this: Intl.DateTimeFormat, data) {
        return original
          .call(this, data)
          .map((p) => (p.type === "timeZoneName" ? { ...p, value: "GMT+0" } : p));
      });
    try {
      expect(offsetDe("Europe/Lisbon", JANEIRO)).toBe("GMT");
    } finally {
      espiao.mockRestore();
    }
  });

  it("fuso desconhecido fica sem offset, sem lançar", () => {
    expect(offsetDe("Marte/Olympus_Mons", JANEIRO)).toBe("");
  });

  it.each([
    ["GMT", 0],
    ["GMT-3", -180],
    ["GMT+5:30", 330],
    ["GMT-9:30", -570],
    ["GMT+14", 840],
    ["", 0]
  ])("minutosDoOffset(%j) = %i", (texto, minutos) => {
    expect(minutosDoOffset(texto)).toBe(minutos);
  });
});

describe("[0028] opção do Combobox", () => {
  it("a busca casa com cidade, região em PT-BR e em inglês, offset e id", () => {
    const o = opcaoDoFuso("Europe/Lisbon", JULHO);
    expect(o).toMatchObject({ chave: "Europe/Lisbon", rotulo: "Lisboa (Europa)", detalhe: "GMT+1" });
    for (const termo of ["Lisboa", "Lisbon", "Europa", "Europe", "GMT+1", "Europe/Lisbon"]) {
      expect(o.busca).toContain(termo);
    }
  });

  it("os do Brasil buscam pelos nomes de sempre", () => {
    const o = opcaoDoFuso("America/Bahia", JANEIRO);
    expect(o.busca).toContain("Salvador");
    expect(o.busca).toContain("Bahia");
    expect(o.detalhe).toBe("GMT-3");
  });

  it("três partes buscam também pela região do meio, em português e no original (0051)", () => {
    const o = opcaoDoFuso("America/North_Dakota/Beulah", JANEIRO);
    for (const termo of ["Beulah", "Dakota do Norte", "North Dakota", "América", "America"]) {
      expect(o.busca).toContain(termo);
    }
  });

  it("UTC: chave, rótulo, detalhe GMT e busca por utc/gmt/universal (0051, #130)", () => {
    const o = opcaoDoFuso(FUSO_UTC, JANEIRO);
    expect(o).toMatchObject({ chave: "UTC", rotulo: "UTC — Tempo Universal Coordenado", detalhe: "GMT" });
    for (const termo of ["UTC", "GMT", "Universal"]) expect(o.busca).toContain(termo);
  });

  it("sem offset conhecido, sem `detalhe`", () => {
    expect(opcaoDoFuso("Marte/Olympus_Mons", JANEIRO)).not.toHaveProperty("detalhe");
  });
});

describe("[0028] montarOpcoesFuso", () => {
  it("os 14 do Brasil primeiro, na ordem de hoje, depois o UTC; o resto por offset e rótulo, sem repetir", async () => {
    const zonas = ["Asia/Tokyo", "America/Sao_Paulo", "Europe/Lisbon", "America/New_York", "Europe/London", "UTC"];
    const r = await montarOpcoesFuso({ zonas, quando: JANEIRO, agendar: agendarContando() });

    expect(r.slice(0, FUSOS.length).map((o) => o.chave)).toEqual(FUSOS.map((f) => f.tz));
    expect(r.slice(FUSOS.length).map((o) => o.chave)).toEqual([
      "UTC", // fixo, logo depois do Brasil — mesmo que o runtime um dia o liste
      "America/New_York", // GMT-5
      "Europe/Lisbon", // GMT, "Lisboa" < "Londres"
      "Europe/London",
      "Asia/Tokyo" // GMT+9
    ]);
    expect(new Set(r.map((o) => o.chave)).size).toBe(r.length);
  });

  it("monta em fatias e dá a vez ao navegador entre elas", async () => {
    const zonas = zonasDoRuntime();
    const agendar = agendarContando();
    const r = await montarOpcoesFuso({ zonas, quando: JANEIRO, agendar, fatia: 40 });

    const resto = zonas.filter((tz) => !FUSOS.some((f) => f.tz === tz)).length;
    expect(agendar).toHaveBeenCalledTimes(Math.ceil(resto / 40) - 1);
    expect(r).toHaveLength(FUSOS.length + 1 + resto); // + o UTC
  });

  it("navegador sem a lista (Safari < 15.4): ficam os 14 do Brasil e o UTC", async () => {
    const r = await montarOpcoesFuso({ zonas: [], quando: JANEIRO, agendar: agendarContando() });
    expect(r.map((o) => o.chave)).toEqual([...FUSOS.map((f) => f.tz), "UTC"]);
  });
});

describe("[0028] comSelecionado", () => {
  const lista = opcoesIniciais(JANEIRO);

  it("o salvo que não está na lista entra no topo", () => {
    // O Chrome lista o antigo `Asia/Calcutta`; um fuso salvo como `Asia/Kolkata` não estaria lá.
    const r = comSelecionado(lista, "Asia/Kolkata", JANEIRO);
    expect(r[0]).toMatchObject({ chave: "Asia/Kolkata", rotulo: "Calcutá (Ásia)" });
    expect(r).toHaveLength(lista.length + 1);
  });

  it("o salvo que já está na lista não duplica — a chave é o `key` da lista", () => {
    expect(comSelecionado(lista, "America/Sao_Paulo", JANEIRO)).toBe(lista);
  });

  it("o UTC salvo já está na lista inicial — não duplica (0051)", () => {
    expect(comSelecionado(lista, "UTC", JANEIRO)).toBe(lista);
  });

  it("sem fuso salvo, a lista volta intacta", () => {
    expect(comSelecionado(lista, null, JANEIRO)).toBe(lista);
    expect(comSelecionado(lista, "", JANEIRO)).toBe(lista);
  });
});
