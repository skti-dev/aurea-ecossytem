import { describe, it, expect } from "vitest";
import { MAX_DURACAO_MIN, MAX_VALOR_CENTAVOS } from "@aurea/contracts";
import { resolverEscolhas, type ServicoComTipos } from "./resolverEscolhas";
import type { VinculoLido } from "./selectTiposDoServico";

const T = "t1";

function opcao(
  id: string,
  acrescimoCentavos = 0,
  acrescimoMin = 0,
  tenantId = T,
  observacao: "desligada" | "opcional" | "obrigatoria" = "desligada"
) {
  return { id, tenantId, nome: `Op ${id}`, acrescimoCentavos, acrescimoMin, observacao };
}

/** Como o hold chama: confere as observações (nenhuma, aqui). */
const HOLD = { conferir: true, observacoes: [] } as const;

function vinculo(
  id: string,
  opcoes: VinculoLido["tipo"]["opcoes"],
  { obrigatorio = false, multipla = false, tenantId = T } = {}
): VinculoLido {
  return { obrigatorio, tipo: { id, tenantId, nome: `Tipo ${id}`, multipla, opcoes } };
}

function servico(tipos: VinculoLido[], duracaoMin = 30, valorCentavos = 5000): ServicoComTipos {
  return { duracaoMin, valorCentavos, tipos };
}

describe("resolverEscolhas (0025) — o servidor decide a escolha", () => {
  it("sem tipo e sem ids: devolve a base e nenhuma escolha", () => {
    expect(resolverEscolhas(T, servico([]), [], HOLD)).toEqual({
      escolhas: [],
      duracaoMin: 30,
      valorCentavos: 5000
    });
  });

  // Achado S1 do invariantes-guard: o obrigatório vale SEM o campo — é o que impede um hold sem
  // `opcoes` de reservar pelo preço e pela duração base.
  it("tipo obrigatório com ids vazios → 400 OPCAO_OBRIGATORIA", () => {
    const s = servico([vinculo("cor", [opcao("o1")], { obrigatorio: true })]);
    expect(() => resolverEscolhas(T, s, [], HOLD)).toThrow(
      expect.objectContaining({ statusCode: 400, code: "OPCAO_OBRIGATORIA" })
    );
  });

  it("tipo opcional sem escolha passa e não entra nas escolhas", () => {
    const s = servico([vinculo("cor", [opcao("o1", 100, 10)])]);
    expect(resolverEscolhas(T, s, [], HOLD)).toEqual({ escolhas: [], duracaoMin: 30, valorCentavos: 5000 });
  });

  it("id repetido → 400 OPCAO_INVALIDA", () => {
    const s = servico([vinculo("ad", [opcao("o1")], { multipla: true })]);
    expect(() => resolverEscolhas(T, s, ["o1", "o1"], HOLD)).toThrow(
      expect.objectContaining({ statusCode: 400, code: "OPCAO_INVALIDA" })
    );
  });

  it("opção de um tipo NÃO vinculado ao serviço → 400 OPCAO_INVALIDA", () => {
    const s = servico([vinculo("cor", [opcao("o1")])]);
    expect(() => resolverEscolhas(T, s, ["de-outro-servico"], HOLD)).toThrow(
      expect.objectContaining({ code: "OPCAO_INVALIDA" })
    );
  });

  it("opção de outro tenant (linha cruzada) → a MESMA resposta de id inexistente", () => {
    const s = servico([vinculo("cor", [opcao("o1"), opcao("alheia", 0, 0, "t2")])]);
    let erroAlheia: unknown;
    let erroInexistente: unknown;
    try {
      resolverEscolhas(T, s, ["alheia"], HOLD);
    } catch (e) {
      erroAlheia = e;
    }
    try {
      resolverEscolhas(T, s, ["nao-existe"], HOLD);
    } catch (e) {
      erroInexistente = e;
    }
    expect(erroAlheia).toMatchObject({ statusCode: 400, code: "OPCAO_INVALIDA" });
    expect((erroAlheia as Error).message).toBe((erroInexistente as Error).message);
  });

  it("tipo de outro tenant (vínculo cruzado) é ignorado: a opção dele não vale e o obrigatório dele não conta", () => {
    const s = servico([
      vinculo("alheio", [opcao("o-alheia", 0, 0, "t2")], { obrigatorio: true, tenantId: "t2" })
    ]);
    expect(() => resolverEscolhas(T, s, ["o-alheia"], HOLD)).toThrow(
      expect.objectContaining({ code: "OPCAO_INVALIDA" })
    );
    expect(resolverEscolhas(T, s, [], HOLD).escolhas).toEqual([]);
  });

  it("duas opções num tipo de UMA opção → 400 OPCAO_UNICA", () => {
    const s = servico([vinculo("cor", [opcao("o1"), opcao("o2")])]);
    expect(() => resolverEscolhas(T, s, ["o1", "o2"], HOLD)).toThrow(
      expect.objectContaining({ statusCode: 400, code: "OPCAO_UNICA" })
    );
  });

  it("várias opções num tipo de VÁRIAS passam e os acréscimos somam", () => {
    const s = servico([
      vinculo("ad", [opcao("a1", 1000, 10), opcao("a2", 2000, 20), opcao("a3", 9, 9)], {
        multipla: true
      })
    ]);
    const r = resolverEscolhas(T, s, ["a2", "a1"], HOLD);
    expect(r.duracaoMin).toBe(30 + 10 + 20);
    expect(r.valorCentavos).toBe(5000 + 1000 + 2000);
  });

  it("a ordem da escolha é a do vínculo e, dentro dele, a da opção — não a do pedido", () => {
    const s = servico([
      vinculo("cor", [opcao("c1"), opcao("c2")]),
      vinculo("ad", [opcao("a1"), opcao("a2")], { multipla: true })
    ]);
    const r = resolverEscolhas(T, s, ["a2", "c2", "a1"], HOLD);
    expect(r.escolhas.map((e) => [e.tipo, e.opcoes.map((o) => o.nome)])).toEqual([
      ["Tipo cor", ["Op c2"]],
      ["Tipo ad", ["Op a1", "Op a2"]]
    ]);
  });

  it("a escolha congelada leva nome e acréscimos, sem ids nem tenantId", () => {
    const s = servico([vinculo("cor", [opcao("o1", 4000, 30)], { obrigatorio: true })]);
    const r = resolverEscolhas(T, s, ["o1"], HOLD);
    expect(r).toEqual({
      escolhas: [
        { tipo: "Tipo cor", opcoes: [{ nome: "Op o1", acrescimoCentavos: 4000, acrescimoMin: 30 }] }
      ],
      duracaoMin: 60,
      valorCentavos: 9000
    });
    expect(JSON.stringify(r)).not.toMatch(/tenantId|"id"/);
  });

  it(`duração acima de ${MAX_DURACAO_MIN} min → 422 OPCOES_EXCEDEM_LIMITE`, () => {
    const s = servico([vinculo("x", [opcao("o1", 0, 480), opcao("o2", 0, 480)], { multipla: true })], 30);
    expect(() => resolverEscolhas(T, s, ["o1", "o2"], HOLD)).toThrow(
      expect.objectContaining({ statusCode: 422, code: "OPCOES_EXCEDEM_LIMITE" })
    );
    // No limite exato, passa.
    const noLimite = servico([vinculo("x", [opcao("o1", 0, MAX_DURACAO_MIN - 30)])], 30);
    expect(resolverEscolhas(T, noLimite, ["o1"], HOLD).duracaoMin).toBe(MAX_DURACAO_MIN);
  });

  it("valor acima de R$ 1.000.000,00 → 422 OPCOES_EXCEDEM_LIMITE", () => {
    const s = servico([vinculo("x", [opcao("o1", MAX_VALOR_CENTAVOS, 0)])], 30, 1);
    expect(() => resolverEscolhas(T, s, ["o1"], HOLD)).toThrow(
      expect.objectContaining({ statusCode: 422, code: "OPCOES_EXCEDEM_LIMITE" })
    );
  });
});

describe("resolverEscolhas (0025, C14) — observação por opção", () => {
  const COLORIDO = opcao("colorido", 0, 0, T, "obrigatoria");
  const RUIVO = opcao("ruivo", 0, 0, T, "opcional");
  const LOIRO = opcao("loiro");
  const s = servico([vinculo("cor", [LOIRO, RUIVO, COLORIDO], { obrigatorio: true })]);
  const com = (observacoes: { opcaoId: string; texto: string }[]) =>
    ({ conferir: true, observacoes }) as const;

  it("congela o texto na opção escolhida", () => {
    const r = resolverEscolhas(T, s, ["colorido"], com([{ opcaoId: "colorido", texto: "azul" }]));
    expect(r.escolhas[0]!.opcoes[0]).toEqual({
      nome: "Op colorido",
      acrescimoCentavos: 0,
      acrescimoMin: 0,
      observacao: "azul"
    });
  });

  it("opção de observação OBRIGATÓRIA sem texto → 400 OBSERVACAO_OBRIGATORIA", () => {
    expect(() => resolverEscolhas(T, s, ["colorido"], com([]))).toThrow(
      expect.objectContaining({ statusCode: 400, code: "OBSERVACAO_OBRIGATORIA" })
    );
  });

  it("opcional sem texto passa, e sem a chave na cópia", () => {
    const r = resolverEscolhas(T, s, ["ruivo"], com([]));
    expect(r.escolhas[0]!.opcoes[0]).not.toHaveProperty("observacao");
  });

  it.each([
    ["para opção NÃO escolhida", ["loiro"], [{ opcaoId: "ruivo", texto: "x" }]],
    ["para opção de modo desligado", ["loiro"], [{ opcaoId: "loiro", texto: "x" }]],
    [
      "repetida",
      ["ruivo"],
      [
        { opcaoId: "ruivo", texto: "x" },
        { opcaoId: "ruivo", texto: "y" }
      ]
    ],
    ["para opção de outro serviço", ["loiro"], [{ opcaoId: "de-outro", texto: "x" }]]
  ])("observação %s → 400 OBSERVACAO_INVALIDA", (_r, ids, observacoes) => {
    expect(() => resolverEscolhas(T, s, ids, com(observacoes))).toThrow(
      expect.objectContaining({ statusCode: 400, code: "OBSERVACAO_INVALIDA" })
    );
  });

  it("as regras de opção vêm antes: escolha inválida é OPCAO_*, mesmo com observação ruim", () => {
    expect(() =>
      resolverEscolhas(T, s, ["x"], com([{ opcaoId: "x", texto: "y" }]))
    ).toThrow(expect.objectContaining({ code: "OPCAO_INVALIDA" }));
  });

  it("o motor (conferir: false) não cobra a observação obrigatória — a duração não depende dela", () => {
    expect(resolverEscolhas(T, s, ["colorido"], { conferir: false }).duracaoMin).toBe(30);
  });
});
