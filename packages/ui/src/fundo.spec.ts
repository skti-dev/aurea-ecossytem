import { describe, expect, it } from "vitest";
import { ALTURA_CAPA, fundoEhCapa, fundoPreset } from "./fundo.js";

/**
 * core/0048 — os fundos da página pública (Malha com grão, Arcos, Capa), nas MESMAS chaves do contrato. O que importa
 * aqui é a barreira da superfície pública: a chave só escolhe entre desenhos fixos do código; nenhum valor recebido
 * vira CSS. E as regras do desenho: ancorado no topo em px, sem `fixed`, e o `data:` do grão bem formado (um caractere
 * inválido descartaria a declaração inteira em silêncio).
 */
const CHAVES_DESENHADAS = ["bolhas", "grade", "ondas"] as const;

/** Tira os `url(...)` (o grão) para olhar só os gradientes. */
const semUrl = (s: string) => s.replace(/url\("[^"]*"\)/g, "");

describe("fundoPreset", () => {
  it.each(CHAVES_DESENHADAS)("%s desenha sobre a base", (k) => {
    const f = fundoPreset(k);
    expect(f.backgroundColor).toBeTruthy();
    expect(f.backgroundImage).toBeTruthy();
  });

  it.each(["aurea", "", "x); background: url(https://evil/a.png", "ONDAS", "capa"])(
    "%j (o Limpo, ou qualquer coisa fora das chaves) ⇒ nada",
    (k) => expect(fundoPreset(k)).toEqual({})
  );

  it("nenhum fundo anima, usa `fixed` ou carrega imagem de fora", () => {
    for (const k of CHAVES_DESENHADAS) {
      const tudo = JSON.stringify(fundoPreset(k));
      expect(tudo).not.toMatch(/attachment|animation|fixed/i);
      // Tirando os `data:` do código, não sobra nenhum `url(` — nada busca imagem em outra origem.
      expect(semUrl(fundoPreset(k).backgroundImage as string)).not.toContain("url(");
    }
  });

  it("o grão é um data: bem formado (sem aspa dupla nem # crus depois da vírgula)", () => {
    const img = fundoPreset("bolhas").backgroundImage as string;
    const m = img.match(/url\("data:image\/svg\+xml,([^"]*)"\)/);
    expect(m).not.toBeNull();
    const corpo = m![1]!;
    expect(corpo).not.toMatch(/[#"]/);
    expect(decodeURIComponent(corpo)).toContain("feTurbulence");
    expect(fundoPreset("bolhas").backgroundRepeat).toBe("repeat, no-repeat, no-repeat, no-repeat, no-repeat");
  });

  it("toda cor vem da rampa do tenant (var) ou da base — sem cor fixa fora do fallback", () => {
    for (const k of CHAVES_DESENHADAS) {
      const img = semUrl(fundoPreset(k).backgroundImage as string);
      // Toda ocorrência de um hex está dentro de um `var(--cor-primaria-N, #hex)` (o fallback índigo) ou da base.
      const hexSoltos = img.replace(/var\(--cor-primaria-\d{3}, #[0-9a-f]{6}\)/gi, "").replace(/#f7f7f9/gi, "");
      expect(hexSoltos).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });

  it("nenhuma posição de gradiente usa % no eixo vertical (o desenho não estica com a página)", () => {
    for (const k of CHAVES_DESENHADAS) {
      const img = semUrl(fundoPreset(k).backgroundImage as string);
      for (const m of img.matchAll(/at ([^,]+?),/g)) {
        const partes = m[1]!.trim().split(/\s+(?![^(]*\))/);
        const y = partes[partes.length - 1]!;
        expect(y, `${k}: "at ${m[1]}"`).not.toMatch(/%$/);
      }
    }
  });

  it("Capa: faixa sólida no 600, de 196 px, sem repetir e sem color-mix", () => {
    const f = fundoPreset("ondas");
    expect(f.backgroundImage).toContain("var(--cor-primaria-600");
    expect(f.backgroundImage).not.toContain("color-mix");
    expect(f.backgroundSize).toBe(`100% ${ALTURA_CAPA}px`);
    expect(f.backgroundRepeat).toBe("no-repeat");
  });

  it("Capa com semCapa (páginas com texto direto sobre o fundo) ⇒ só a base lisa", () => {
    const f = fundoPreset("ondas", { semCapa: true });
    expect(f.backgroundImage).toBeUndefined();
    expect(f.backgroundColor).toBeTruthy();
  });

  it("semCapa não muda os outros fundos", () => {
    expect(fundoPreset("bolhas", { semCapa: true })).toEqual(fundoPreset("bolhas"));
    expect(fundoPreset("grade", { semCapa: true })).toEqual(fundoPreset("grade"));
  });
});

describe("fundoEhCapa", () => {
  it("só a chave da Capa", () => {
    expect(fundoEhCapa("ondas")).toBe(true);
    for (const v of ["bolhas", "grade", "aurea", "capa", "Ondas", "", undefined, null, 1, {}]) {
      expect(fundoEhCapa(v)).toBe(false);
    }
  });
});
