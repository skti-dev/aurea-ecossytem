import { describe, it, expect } from "vitest";
import type { TipoPublico } from "@aurea/contracts";
import {
  observacoesDoItem,
  problemaDeObservacao,
  alternarOpcao,
  ehErroDeOpcao,
  itemDoErroDeOpcao,
  mudancasNaEscolha,
  escolhasDoItem,
  faltaObrigatorio,
  tiposDoServico,
  totaisDoItem
} from "./escolhas";

const opcao = (
  id: string,
  acrescimoCentavos = 0,
  acrescimoMin = 0,
  observacao: "desligada" | "opcional" | "obrigatoria" = "desligada"
) => ({
  id,
  nome: `Op ${id}`,
  acrescimoCentavos,
  acrescimoMin,
  observacao
});

const COR: TipoPublico = {
  id: "cor",
  nome: "Cor",
  multipla: false,
  obrigatorio: true,
  opcoes: [opcao("loiro", 4000, 30), opcao("ruivo", 2000, 15)]
};
const ADICIONAIS: TipoPublico = {
  id: "ad",
  nome: "Adicionais",
  multipla: true,
  obrigatorio: false,
  opcoes: [opcao("a1", 1000, 10), opcao("a2", 500, 5)]
};

describe("alternarOpcao (0025)", () => {
  it("num tipo de UMA opção, tocar outra troca a escolha", () => {
    expect(alternarOpcao(COR, ["loiro"], "ruivo")).toEqual(["ruivo"]);
  });

  it("num tipo de UMA opção, tocar na mesma desmarca", () => {
    expect(alternarOpcao(COR, ["loiro"], "loiro")).toEqual([]);
  });

  it("trocar num tipo não mexe na escolha de outro tipo", () => {
    expect(alternarOpcao(COR, ["a1", "loiro"], "ruivo")).toEqual(["a1", "ruivo"]);
  });

  it("num tipo de VÁRIAS, acumula e desmarca uma só", () => {
    const duas = alternarOpcao(ADICIONAIS, alternarOpcao(ADICIONAIS, [], "a1"), "a2");
    expect(duas).toEqual(["a1", "a2"]);
    expect(alternarOpcao(ADICIONAIS, duas, "a1")).toEqual(["a2"]);
  });

  it("não muta o array recebido", () => {
    const antes = ["loiro"];
    alternarOpcao(COR, antes, "ruivo");
    expect(antes).toEqual(["loiro"]);
  });
});

describe("faltaObrigatorio (0025)", () => {
  it("aponta o tipo obrigatório sem escolha; o opcional não trava", () => {
    expect(faltaObrigatorio([COR, ADICIONAIS], [])).toBe(COR);
    expect(faltaObrigatorio([COR, ADICIONAIS], ["loiro"])).toBeNull();
  });
});

describe("escolhasDoItem (0025)", () => {
  it("segue a ordem do servidor (tipo, depois opção), não a dos toques", () => {
    expect(escolhasDoItem([COR, ADICIONAIS], ["a2", "ruivo", "a1"])).toEqual([
      { tipo: "Cor", opcoes: [{ nome: "Op ruivo", acrescimoCentavos: 2000, acrescimoMin: 15 }] },
      {
        tipo: "Adicionais",
        opcoes: [
          { nome: "Op a1", acrescimoCentavos: 1000, acrescimoMin: 10 },
          { nome: "Op a2", acrescimoCentavos: 500, acrescimoMin: 5 }
        ]
      }
    ]);
  });

  it("tipo sem escolha não aparece", () => {
    expect(escolhasDoItem([COR, ADICIONAIS], ["loiro"])).toHaveLength(1);
  });
});

describe("totaisDoItem (0025)", () => {
  const servico = { valorCentavos: 5000, duracaoMin: 30, tipos: [COR, ADICIONAIS] };

  it("soma os acréscimos das escolhidas", () => {
    expect(totaisDoItem(servico, ["loiro", "a1", "a2"])).toEqual({
      valorCentavos: 5000 + 4000 + 1000 + 500,
      duracaoMin: 30 + 30 + 10 + 5
    });
  });

  it("sem escolha (ou api sem tipos), a base", () => {
    expect(totaisDoItem(servico, [])).toEqual({ valorCentavos: 5000, duracaoMin: 30 });
    expect(
      totaisDoItem({ valorCentavos: 5000, duracaoMin: 30 } as typeof servico, ["loiro"])
    ).toEqual({ valorCentavos: 5000, duracaoMin: 30 });
  });
});

describe("tiposDoServico / ehErroDeOpcao (0025)", () => {
  it("tolera serviço sem o campo (api antiga) e nulo", () => {
    expect(tiposDoServico({} as never)).toEqual([]);
    expect(tiposDoServico(null)).toEqual([]);
  });

  it("reconhece só os códigos de opção", () => {
    expect(ehErroDeOpcao("OPCAO_OBRIGATORIA")).toBe(true);
    expect(ehErroDeOpcao("OPCOES_EXCEDEM_LIMITE")).toBe(false);
    expect(ehErroDeOpcao("SLOT_INDISPONIVEL")).toBe(false);
    expect(ehErroDeOpcao(undefined)).toBe(false);
  });
});

describe("observação por opção (0025, C13)", () => {
  const COR_OBS: TipoPublico = {
    id: "cor",
    nome: "Cor",
    multipla: false,
    obrigatorio: true,
    opcoes: [opcao("loiro"), opcao("colorido", 0, 0, "obrigatoria"), opcao("ruivo", 0, 0, "opcional")]
  };

  it("obrigatória escolhida sem texto (ou só espaços) trava; com texto, passa", () => {
    expect(problemaDeObservacao([COR_OBS], ["colorido"], {})).toMatch(/Escreva a observação de Op colorido/);
    expect(problemaDeObservacao([COR_OBS], ["colorido"], { colorido: "   " })).not.toBeNull();
    expect(problemaDeObservacao([COR_OBS], ["colorido"], { colorido: "azul" })).toBeNull();
  });

  it("opcional vazia passa; texto com quebra de linha trava na tela (A-5), não no servidor", () => {
    expect(problemaDeObservacao([COR_OBS], ["ruivo"], {})).toBeNull();
    expect(problemaDeObservacao([COR_OBS], ["ruivo"], { ruivo: "a\nb" })).toMatch(/quebras de linha/);
  });

  it("opção NÃO escolhida não cobra nada, mesmo obrigatória", () => {
    expect(problemaDeObservacao([COR_OBS], ["loiro"], {})).toBeNull();
  });

  it("vão para o hold só as das opções escolhidas, com modo ligado e texto (aparado)", () => {
    const textos = { colorido: "  azul ", ruivo: "sobra", loiro: "desligada nunca vai" };
    expect(observacoesDoItem([COR_OBS], ["colorido", "loiro"], textos)).toEqual([
      { opcaoId: "colorido", texto: "azul" }
    ]);
  });

  it("a escolha exibida leva a observação válida", () => {
    expect(escolhasDoItem([COR_OBS], ["colorido"], { colorido: "azul" })[0]!.opcoes[0]).toMatchObject({
      nome: "Op colorido",
      observacao: "azul"
    });
  });

  it("os códigos de observação também mandam escolher de novo (A-3)", () => {
    expect(ehErroDeOpcao("OBSERVACAO_OBRIGATORIA")).toBe(true);
    expect(ehErroDeOpcao("OBSERVACAO_INVALIDA")).toBe(true);
  });
});

describe("itemDoErroDeOpcao (0052, #125)", () => {
  const erro = (data: unknown) => ({ response: { status: 400, data } });

  it("devolve a posição de um erro de opção que cabe no carrinho", () => {
    expect(itemDoErroDeOpcao(erro({ code: "OPCAO_INVALIDA", detalhes: { item: 1 } }), 2)).toBe(1);
    expect(itemDoErroDeOpcao(erro({ code: "OBSERVACAO_OBRIGATORIA", detalhes: { item: 0 } }), 1)).toBe(0);
  });

  it("fora do carrinho de agora ⇒ null", () => {
    expect(itemDoErroDeOpcao(erro({ code: "OPCAO_UNICA", detalhes: { item: 2 } }), 2)).toBeNull();
  });

  it("sem detalhes (api anterior) ⇒ null", () => {
    expect(itemDoErroDeOpcao(erro({ code: "OPCAO_OBRIGATORIA" }), 3)).toBeNull();
  });

  it("código que não é de opção ⇒ null, mesmo com detalhes", () => {
    expect(itemDoErroDeOpcao(erro({ code: "SLOT_INDISPONIVEL", detalhes: { item: 0 } }), 3)).toBeNull();
    expect(itemDoErroDeOpcao(erro({ code: "OPCOES_EXCEDEM_LIMITE", detalhes: { item: 0 } }), 3)).toBeNull();
  });

  it.each([{ item: -1 }, { item: 1.5 }, { item: "0" }, { item: 9 }, null, "x", []])("detalhes torto %j ⇒ null", (detalhes) => {
    expect(itemDoErroDeOpcao(erro({ code: "OPCAO_INVALIDA", detalhes }), 5)).toBeNull();
  });

  it("sem resposta (rede) ⇒ null", () => {
    expect(itemDoErroDeOpcao(new Error("Network Error"), 3)).toBeNull();
    expect(itemDoErroDeOpcao(undefined, 3)).toBeNull();
  });
});

describe("mudancasNaEscolha (0052, #125, D5)", () => {
  const LOIRO = opcao("loiro", 4000, 30);
  const RUIVO = opcao("ruivo", 2000, 15);
  const tipo = (over: Partial<TipoPublico> = {}): TipoPublico => ({
    id: "cor",
    nome: "Cor",
    multipla: false,
    obrigatorio: true,
    opcoes: [LOIRO, RUIVO],
    ...over
  });
  const COMPRIMENTO: TipoPublico = { id: "comp", nome: "Comprimento", multipla: false, obrigatorio: true, opcoes: [opcao("curto")] };
  const serv = (...tipos: TipoPublico[]) => ({ tipos });

  it("nada mudou ⇒ []", () => {
    expect(mudancasNaEscolha(serv(tipo()), serv(tipo()), ["loiro"], [])).toEqual([]);
  });

  it("renomear a opção não conta (o hold não recusa)", () => {
    const atual = serv(tipo({ opcoes: [{ ...LOIRO, nome: "Loiro claro" }, RUIVO] }));
    expect(mudancasNaEscolha(serv(tipo()), atual, ["loiro"], [])).toEqual([]);
  });

  it("serviço fora da lista ⇒ só isso", () => {
    expect(mudancasNaEscolha(serv(tipo()), undefined, ["loiro"], [])).toEqual(["Este serviço não está mais disponível."]);
  });

  it("opção removida ⇒ com os nomes de quando foi escolhida, sem repetir o obrigatório que já era", () => {
    const atual = serv(tipo({ opcoes: [RUIVO] }));
    expect(mudancasNaEscolha(serv(tipo()), atual, ["loiro"], [])).toEqual(["Op loiro (Cor) não está mais disponível."]);
  });

  it("tipo inteiro desvinculado ⇒ a opção some", () => {
    expect(mudancasNaEscolha(serv(tipo()), serv(), ["loiro"], [])).toEqual(["Op loiro (Cor) não está mais disponível."]);
  });

  it("obrigatório novo (tipo novo, ou que era opcional) ⇒ agora é preciso escolher", () => {
    expect(mudancasNaEscolha(serv(tipo()), serv(tipo(), COMPRIMENTO), ["loiro"], [])).toEqual([
      "Agora é preciso escolher Comprimento."
    ]);
    expect(
      mudancasNaEscolha(serv(tipo({ obrigatorio: false })), serv(tipo()), [], [])
    ).toEqual(["Agora é preciso escolher Cor."]);
  });

  it("tipo que passou a uma opção, com duas escolhidas", () => {
    expect(
      mudancasNaEscolha(serv(tipo({ multipla: true })), serv(tipo()), ["loiro", "ruivo"], [])
    ).toEqual(["Em Cor, agora só dá para escolher uma opção."]);
  });

  it("observação que passou a obrigatória, e observação numa opção que a desligou", () => {
    const obrig = serv(tipo({ opcoes: [{ ...LOIRO, observacao: "obrigatoria" }, RUIVO] }));
    expect(mudancasNaEscolha(serv(tipo()), obrig, ["loiro"], [])).toEqual([
      "Agora é preciso escrever a observação de Op loiro."
    ]);
    const antes = serv(tipo({ opcoes: [{ ...LOIRO, observacao: "opcional" }, RUIVO] }));
    expect(mudancasNaEscolha(antes, serv(tipo()), ["loiro"], [{ opcaoId: "loiro", texto: "azul" }])).toEqual([
      "Op loiro não aceita mais observação."
    ]);
  });

  it("várias mudanças juntas, na ordem: removidas, depois por tipo", () => {
    const atual = serv(tipo({ opcoes: [RUIVO] }), COMPRIMENTO);
    expect(mudancasNaEscolha(serv(tipo()), atual, ["loiro"], [])).toEqual([
      "Op loiro (Cor) não está mais disponível.",
      "Agora é preciso escolher Comprimento."
    ]);
  });

  it("tolera serviço sem `tipos` (api anterior à 0025)", () => {
    expect(mudancasNaEscolha({} as never, {} as never, [], [])).toEqual([]);
  });
});
