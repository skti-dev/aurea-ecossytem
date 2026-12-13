import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito: prova que `tipos.ts` e `limites.ts` chegam lá sem ciclo e sem
// nome colidindo.
import {
  ConsultarSlotsQuery,
  CriarHoldInput,
  DefinirTiposDoServicoInput,
  MAX_DURACAO_MIN,
  MAX_OPCOES_POR_ITEM,
  MAX_OPCOES_POR_TIPO,
  MAX_TIPOS_POR_SERVICO,
  MAX_VALOR_CENTAVOS,
  ServicoInput,
  MAX_OBSERVACAO,
  TextoObservacao,
  TipoInput,
  descreverServicoComEscolhas,
  lerEscolhas
} from "../../index.js";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const tipoValido = {
  nome: "Cor",
  multipla: false,
  opcoes: [{ nome: "Loiro", acrescimoCentavos: 4000, acrescimoMin: 30 }, { nome: "Castanho" }]
};

describe("limites (0025) — movidos para limites.ts sem mudar o nome público", () => {
  it("seguem exportados pelo barril e o ServicoInput segue usando", () => {
    expect(MAX_DURACAO_MIN).toBe(720);
    expect(MAX_VALOR_CENTAVOS).toBe(100_000_000);
    const r = ServicoInput.safeParse({ nome: "Corte", valorCentavos: 1, duracaoMin: 721 });
    expect(r.success).toBe(false);
  });
});

describe("TipoInput (0025)", () => {
  it("aceita um tipo válido e aplica acréscimo 0 por padrão", () => {
    const t = TipoInput.parse(tipoValido);
    expect(t.opcoes[1]).toEqual({
      nome: "Castanho",
      acrescimoCentavos: 0,
      acrescimoMin: 0,
      observacao: "desligada"
    });
  });

  it("recusa nome de tipo ou de opção com quebra de linha (vai para e-mail em texto puro)", () => {
    expect(TipoInput.safeParse({ ...tipoValido, nome: "Cor\nClique aqui" }).success).toBe(false);
    expect(
      TipoInput.safeParse({ ...tipoValido, opcoes: [{ nome: "Loiro\u2028x" }] }).success
    ).toBe(false);
  });

  it("recusa nome acima de 60 caracteres", () => {
    expect(TipoInput.safeParse({ ...tipoValido, nome: "a".repeat(61) }).success).toBe(false);
  });

  it("recusa opção repetida sem diferenciar maiúsculas", () => {
    const r = TipoInput.safeParse({
      ...tipoValido,
      opcoes: [{ nome: "Loiro" }, { nome: " LOIRO " }]
    });
    expect(r.success).toBe(false);
  });

  it("recusa id de opção repetido", () => {
    const r = TipoInput.safeParse({
      ...tipoValido,
      opcoes: [
        { id: U(1), nome: "A" },
        { id: U(1), nome: "B" }
      ]
    });
    expect(r.success).toBe(false);
  });

  it(`recusa 0 e ${MAX_OPCOES_POR_TIPO + 1} opções`, () => {
    expect(TipoInput.safeParse({ ...tipoValido, opcoes: [] }).success).toBe(false);
    const muitas = Array.from({ length: MAX_OPCOES_POR_TIPO + 1 }, (_, i) => ({ nome: `O${i}` }));
    expect(TipoInput.safeParse({ ...tipoValido, opcoes: muitas }).success).toBe(false);
  });

  it("recusa acréscimo negativo, fracionado ou acima do teto", () => {
    for (const o of [
      { nome: "X", acrescimoCentavos: -1 },
      { nome: "X", acrescimoCentavos: 1.5 },
      { nome: "X", acrescimoCentavos: MAX_VALOR_CENTAVOS + 1 },
      { nome: "X", acrescimoMin: -1 },
      { nome: "X", acrescimoMin: 481 }
    ]) {
      expect(TipoInput.safeParse({ ...tipoValido, opcoes: [o] }).success).toBe(false);
    }
  });
});

describe("DefinirTiposDoServicoInput (0025)", () => {
  it(`aceita até ${MAX_TIPOS_POR_SERVICO} tipos e recusa mais`, () => {
    const cinco = Array.from({ length: MAX_TIPOS_POR_SERVICO }, (_, i) => ({
      tipoId: U(i),
      obrigatorio: i === 0
    }));
    expect(DefinirTiposDoServicoInput.safeParse({ tipos: cinco }).success).toBe(true);
    const seis = [...cinco, { tipoId: U(99), obrigatorio: false }];
    expect(DefinirTiposDoServicoInput.safeParse({ tipos: seis }).success).toBe(false);
  });

  it("recusa tipoId repetido", () => {
    const r = DefinirTiposDoServicoInput.safeParse({
      tipos: [
        { tipoId: U(1), obrigatorio: true },
        { tipoId: U(1), obrigatorio: false }
      ]
    });
    expect(r.success).toBe(false);
  });
});

describe("opcoes no hold e na query de horários (0025)", () => {
  const item = { profissionalId: U(1), servicoId: U(2), inicio: "2026-10-01T09:00:00-03:00" };

  it("um hold sem opcoes segue válido e vira []", () => {
    const r = CriarHoldInput.parse({ itens: [item] });
    expect(r.itens[0]!.opcoes).toEqual([]);
  });

  it(`recusa mais de ${MAX_OPCOES_POR_ITEM} opções ou id que não é uuid`, () => {
    const muitas = Array.from({ length: MAX_OPCOES_POR_ITEM + 1 }, (_, i) => U(i));
    expect(CriarHoldInput.safeParse({ itens: [{ ...item, opcoes: muitas }] }).success).toBe(false);
    expect(CriarHoldInput.safeParse({ itens: [{ ...item, opcoes: ["x"] }] }).success).toBe(false);
  });

  const q = { profissionalId: U(1), servicoId: U(2), de: "2026-10-01", ate: "2026-10-02" };

  it("opcoes='a,b' vira array; ausente ou vazio vira []", () => {
    expect(ConsultarSlotsQuery.parse({ ...q, opcoes: `${U(3)},${U(4)}` }).opcoes).toEqual([
      U(3),
      U(4)
    ]);
    expect(ConsultarSlotsQuery.parse(q).opcoes).toEqual([]);
    expect(ConsultarSlotsQuery.parse({ ...q, opcoes: "" }).opcoes).toEqual([]);
  });

  it("recusa string acima de 800 caracteres (antes do split), id inválido e array", () => {
    expect(ConsultarSlotsQuery.safeParse({ ...q, opcoes: "a".repeat(801) }).success).toBe(false);
    expect(ConsultarSlotsQuery.safeParse({ ...q, opcoes: `${U(3)},,` }).success).toBe(false);
    expect(ConsultarSlotsQuery.safeParse({ ...q, opcoes: [U(3)] }).success).toBe(false);
  });

  it("não carrega chave desconhecida (duracaoMin) para quem consome", () => {
    const r = ConsultarSlotsQuery.parse({ ...q, duracaoMin: "1" });
    expect(r).not.toHaveProperty("duracaoMin");
  });
});

describe("lerEscolhas (0025) — leitura tolerante e dura", () => {
  const boa = [{ tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 0, acrescimoMin: 0 }] }];

  it("devolve a escolha válida", () => {
    expect(lerEscolhas(boa)).toEqual(boa);
  });

  it("devolve [] para lixo, null e nome com quebra de linha", () => {
    expect(lerEscolhas("lixo")).toEqual([]);
    expect(lerEscolhas(null)).toEqual([]);
    expect(lerEscolhas([{ tipo: "Cor\nx", opcoes: boa[0]!.opcoes }])).toEqual([]);
  });
});

describe("descreverServicoComEscolhas (0025)", () => {
  it("sem escolhas, só o nome", () => {
    expect(descreverServicoComEscolhas("Corte", [])).toBe("Corte");
    expect(descreverServicoComEscolhas("Corte", undefined)).toBe("Corte");
  });

  it("com escolhas, entre parênteses", () => {
    const o = (nome: string) => ({ nome, acrescimoCentavos: 0, acrescimoMin: 0 });
    expect(
      descreverServicoComEscolhas("Pintar", [
        { tipo: "Cor", opcoes: [o("Loiro")] },
        { tipo: "Adicionais", opcoes: [o("A"), o("B")] }
      ])
    ).toBe("Pintar (Cor: Loiro; Adicionais: A, B)");
  });
});

describe("observação por opção (0025, C12–C16)", () => {
  it("a opção nasce com a observação desligada", () => {
    expect(TipoInput.parse(tipoValido).opcoes[0]!.observacao).toBe("desligada");
    const r = TipoInput.safeParse({ ...tipoValido, opcoes: [{ nome: "X", observacao: "ligada" }] });
    expect(r.success).toBe(false);
  });

  it("TextoObservacao: apara; aceita texto sem letra; recusa vazio, longo, quebra de linha e invisível", () => {
    expect(TextoObservacao.parse("  azul e rosa ")).toBe("azul e rosa");
    expect(TextoObservacao.safeParse("#FF00AA").success).toBe(true);
    expect(TextoObservacao.safeParse("   ").success).toBe(false);
    expect(TextoObservacao.safeParse("a".repeat(MAX_OBSERVACAO + 1)).success).toBe(false);
    expect(TextoObservacao.safeParse("azul\nClique").success).toBe(false);
    expect(TextoObservacao.safeParse("azul\u202Ex").success).toBe(false);
    expect(TextoObservacao.safeParse("azul\u200Bx").success).toBe(false);
  });

  it("hold: observacoes vira [] sem o campo; aceita {opcaoId, texto}; recusa texto inválido", () => {
    const item = { profissionalId: U(1), servicoId: U(2), inicio: "2026-10-01T09:00:00-03:00" };
    expect(CriarHoldInput.parse({ itens: [item] }).itens[0]!.observacoes).toEqual([]);
    const ok = CriarHoldInput.parse({
      itens: [{ ...item, opcoes: [U(3)], observacoes: [{ opcaoId: U(3), texto: " azul " }] }]
    });
    expect(ok.itens[0]!.observacoes).toEqual([{ opcaoId: U(3), texto: "azul" }]);
    expect(
      CriarHoldInput.safeParse({
        itens: [{ ...item, observacoes: [{ opcaoId: U(3), texto: "a\nb" }] }]
      }).success
    ).toBe(false);
  });

  it("lerEscolhas: observação inválida some sozinha, sem apagar a escolha (A-4)", () => {
    const opcao = { nome: "Colorido", acrescimoCentavos: 0, acrescimoMin: 0 };
    expect(lerEscolhas([{ tipo: "Cor", opcoes: [{ ...opcao, observacao: "azul" }] }])).toEqual([
      { tipo: "Cor", opcoes: [{ ...opcao, observacao: "azul" }] }
    ]);
    expect(
      lerEscolhas([{ tipo: "Cor", opcoes: [{ ...opcao, observacao: "azul\nClique" }] }])
    ).toEqual([{ tipo: "Cor", opcoes: [{ ...opcao, observacao: undefined }] }]);
  });

  it("descrever: SEM observação por padrão (e-mail e wa.me); com a opção, entre aspas", () => {
    const escolhas = [
      {
        tipo: "Cor",
        opcoes: [{ nome: "Colorido", acrescimoCentavos: 0, acrescimoMin: 0, observacao: "azul" }]
      }
    ];
    expect(descreverServicoComEscolhas("Pintar", escolhas)).toBe("Pintar (Cor: Colorido)");
    expect(descreverServicoComEscolhas("Pintar", escolhas, { comObservacao: true })).toBe(
      "Pintar (Cor: Colorido — \u201Cazul\u201D)"
    );
  });
});
