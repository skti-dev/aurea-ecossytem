import { describe, expect, it } from "vitest";
import {
  CODIGO_VAZIO,
  FRASE_COBRANCA,
  agruparPorDia,
  aplicarDigitos,
  apagarParaTras,
  cobrancaForaDoStatus,
  codigoCompleto,
  codigoParaEnvio,
  deveFocarBusca,
  fatiasDistribuicao,
  fraseDaRepeticao,
  horaLocal,
  iniciais,
  prazoDoDesafio,
  zerosDoMesmoFormato,
  type TeclaParaBusca
} from "./visual.js";

describe("[core/0049] iniciais", () => {
  it("pula as palavras de ligação, mas conta as curtas de verdade", () => {
    expect(iniciais("Barbearia do Zé")).toBe("BZ");
    expect(iniciais("Clínica Vitta")).toBe("CV");
    expect(iniciais("Espaço da Ana")).toBe("EA");
    expect(iniciais("Pet Feliz Banho e Tosa")).toBe("PF");
  });

  it("uma palavra só dá as duas primeiras letras; nada dá ?", () => {
    expect(iniciais("Studio")).toBe("ST");
    expect(iniciais("")).toBe("?");
    expect(iniciais("   ")).toBe("?");
    expect(iniciais("do da")).toBe("?");
  });

  it("limpa caractere de controle antes de tirar a letra", () => {
    const nome = String.fromCharCode(0x202e) + "Oficina do Corte";
    expect(iniciais(nome)).toBe("OC");
  });
});

describe("[core/0049] números do Resumo", () => {
  it("zeros no mesmo formato", () => {
    expect(zerosDoMesmoFormato("1.847")).toBe("0.000");
    expect(zerosDoMesmoFormato("3")).toBe("0");
  });

  it("fatias na ordem fixa, sem zeros, somando 1", () => {
    const f = fatiasDistribuicao({ ativa: 3, em_teste: 1, em_graca: 0, vencida: 1, encerrada: 1 });
    expect(f.map((x) => x.estado)).toEqual(["ativa", "em_teste", "vencida", "encerrada"]);
    expect(f.reduce((s, x) => s + x.fracao, 0)).toBeCloseTo(1);
    expect(f[0]).toMatchObject({ quantidade: 3, fracao: 0.5 });
  });

  it("total zero não desenha fatia nenhuma", () => {
    expect(fatiasDistribuicao({ ativa: 0, em_teste: 0, em_graca: 0, vencida: 0, encerrada: 0 })).toEqual([]);
  });
});

describe("[core/0050] cobrança que não acompanha o status (o critério da varredura)", () => {
  const cob = (cobrancaPausada: boolean, cobravelNoStripe = true) => ({
    trialEndsAt: null,
    fimDoPeriodo: null,
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    cobrancaPausada,
    cobravelNoStripe,
    sincronizadoEm: null,
    reconciliadoEm: null
  });

  it("acusa suspenso com a cobrança correndo e ativo com ela pausada", () => {
    expect(cobrancaForaDoStatus({ status: "suspenso", cobranca: cob(false) })).toBe(true);
    expect(cobrancaForaDoStatus({ status: "ativo", cobranca: cob(true) })).toBe(true);
  });

  it("não acusa quando acompanha", () => {
    expect(cobrancaForaDoStatus({ status: "suspenso", cobranca: cob(true) })).toBe(false);
    expect(cobrancaForaDoStatus({ status: "ativo", cobranca: cob(false) })).toBe(false);
  });

  it("sem cobrança no Stripe, nada: o teste local e a linha do dev sem id (#231)", () => {
    expect(cobrancaForaDoStatus({ status: "suspenso", cobranca: cob(false, false) })).toBe(false);
    expect(cobrancaForaDoStatus({ status: "ativo", cobranca: cob(true, false) })).toBe(false);
  });

  it("não depende mais do estado da assinatura: o pagante em carência acusa", () => {
    const detalhe = {
      status: "suspenso" as const,
      assinatura: { estado: "em_graca" as const, plano: "basico" as const, liberado: true },
      cobranca: cob(false)
    };
    expect(cobrancaForaDoStatus(detalhe)).toBe(true);
  });

  it("sem cobrança, nada", () => {
    expect(cobrancaForaDoStatus({ status: "suspenso", cobranca: null })).toBe(false);
  });
});

describe("[core/0050] o toast da repetição (C4)", () => {
  it("pausada e retomada são sucesso, com as frases da alavanca", () => {
    expect(fraseDaRepeticao("pausada")).toEqual({ tom: "sucesso", texto: FRASE_COBRANCA.pausada });
    expect(fraseDaRepeticao("retomada")).toEqual({ tom: "sucesso", texto: FRASE_COBRANCA.retomada });
  });

  it("inalterada diz que o registro daqui foi acertado", () => {
    expect(fraseDaRepeticao("inalterada")).toEqual({
      tom: "info",
      texto: "O Stripe já estava certo; o registro daqui foi atualizado."
    });
  });

  it("sem cobrança manda falar com o suporte se o aviso continuar (R5)", () => {
    const { tom, texto } = fraseDaRepeticao("sem_cobranca");
    expect(tom).toBe("info");
    expect(texto).toContain("suporte técnico");
  });

  it("pendente é a frase da alavanca, sem prefixo", () => {
    expect(fraseDaRepeticao("pendente")).toEqual({ tom: "info", texto: FRASE_COBRANCA.pendente });
  });
});

describe("[core/0049] atalho / (C13)", () => {
  const tecla = (extra: Partial<TeclaParaBusca> = {}): TeclaParaBusca => ({
    key: "/",
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    defaultPrevented: false,
    alvo: { tagName: "DIV" },
    ...extra
  });

  it("foca a busca vindo da página", () => {
    expect(deveFocarBusca(tecla())).toBe(true);
    expect(deveFocarBusca(tecla({ alvo: null }))).toBe(true);
  });

  it("não rouba a tecla de quem digita, nem com modificador, nem se já foi usada", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT", "input"]) {
      expect(deveFocarBusca(tecla({ alvo: { tagName } }))).toBe(false);
    }
    expect(deveFocarBusca(tecla({ alvo: { tagName: "DIV", isContentEditable: true } }))).toBe(false);
    expect(deveFocarBusca(tecla({ ctrlKey: true }))).toBe(false);
    expect(deveFocarBusca(tecla({ altKey: true }))).toBe(false);
    expect(deveFocarBusca(tecla({ metaKey: true }))).toBe(false);
    expect(deveFocarBusca(tecla({ defaultPrevented: true }))).toBe(false);
    expect(deveFocarBusca(tecla({ key: "a" }))).toBe(false);
  });
});

describe("[core/0049] trilha por dia (C16)", () => {
  const agora = new Date(2026, 10, 17, 9, 50);
  const item = (d: Date, id: string) => ({ id, criadoEm: d });

  it("Hoje, Ontem, dia da semana e outro ano, na ordem de chegada", () => {
    const grupos = agruparPorDia(
      [
        item(new Date(2026, 10, 17, 9, 42), "a"),
        item(new Date(2026, 10, 17, 8, 58), "b"),
        item(new Date(2026, 10, 16, 18, 20), "c"),
        item(new Date(2026, 10, 14, 19, 10), "d"),
        item(new Date(2025, 11, 30, 10, 0), "e")
      ],
      agora
    );
    expect(grupos.map((g) => g.itens.map((i) => i.id))).toEqual([["a", "b"], ["c"], ["d"], ["e"]]);
    expect(grupos[0]!.rotulo).toBe("Hoje · 17/11");
    expect(grupos[1]!.rotulo).toBe("Ontem · 16/11");
    expect(grupos[2]!.rotulo).toMatch(/^s[aá]b\.?, 14\/11$/);
    expect(grupos[3]!.rotulo).toBe("30/12/2025");
  });

  it("a meia-noite separa os dias", () => {
    const grupos = agruparPorDia(
      [item(new Date(2026, 10, 17, 0, 0), "a"), item(new Date(2026, 10, 16, 23, 59), "b")],
      agora
    );
    expect(grupos).toHaveLength(2);
  });

  it("Ontem vale na virada do mês", () => {
    const grupos = agruparPorDia([item(new Date(2026, 10, 30, 12, 0), "a")], new Date(2026, 11, 1, 8, 0));
    expect(grupos[0]!.rotulo).toBe("Ontem · 30/11");
  });

  it("hora local em HH:mm", () => {
    expect(horaLocal(new Date(2026, 10, 17, 9, 5))).toBe("09:05");
  });
});

describe("[core/0049] prazo do desafio (C20)", () => {
  it("5 minutos menos 10 s, contados da resposta", () => {
    const recebido = Date.UTC(2026, 10, 17, 12, 0, 0);
    const { expiraEm, totalMs } = prazoDoDesafio(recebido);
    expect(totalMs).toBe(290_000);
    expect(expiraEm).toBe(new Date(recebido + 290_000).toISOString());
  });
});

describe("[core/0049] código em seis caixas (C19)", () => {
  it("completo e envio", () => {
    expect(codigoCompleto("123456")).toBe(true);
    expect(codigoCompleto("12 456")).toBe(false);
    expect(codigoCompleto(CODIGO_VAZIO)).toBe(false);
    expect(codigoParaEnvio("12 456")).toBe("12456");
  });

  it("digitar grava e avança; a última fica", () => {
    let v = CODIGO_VAZIO;
    const focos: number[] = [];
    for (const [i, d] of [..."482913"].entries()) {
      const r = aplicarDigitos(v, i, d);
      v = r.valor;
      focos.push(r.foco);
    }
    expect(v).toBe("482913");
    expect(focos).toEqual([1, 2, 3, 4, 5, 5]);
  });

  it("vazio esvazia só a posição, sem deslocar", () => {
    expect(aplicarDigitos("123456", 2, "")).toEqual({ valor: "12 456", foco: 2 });
  });

  it("digitar numa caixa cheia troca o dígito (cursor antes ou depois)", () => {
    expect(aplicarDigitos("123456", 2, "39").valor).toBe("129456");
    expect(aplicarDigitos("123456", 2, "93").valor).toBe("129456");
    expect(aplicarDigitos("123456", 2, "39").foco).toBe(3);
  });

  it("colar distribui a partir da caixa, limpa o que não é número e corta o excesso", () => {
    expect(aplicarDigitos(CODIGO_VAZIO, 0, "123456", true)).toEqual({ valor: "123456", foco: 5 });
    expect(aplicarDigitos(CODIGO_VAZIO, 0, "12a3 4", true).valor).toBe("1234  ");
    expect(aplicarDigitos(CODIGO_VAZIO, 0, "12345678", true).valor).toBe("123456");
    expect(aplicarDigitos("12    ", 3, "789", true).valor).toBe("12 789");
    // Colar dois dígitos numa caixa cheia não é troca.
    expect(aplicarDigitos("123456", 2, "37", true).valor).toBe("123756");
  });

  it("o preenchimento automático chega inteiro na primeira caixa", () => {
    expect(aplicarDigitos(CODIGO_VAZIO, 0, "654321")).toEqual({ valor: "654321", foco: 5 });
  });

  it("letra sozinha não muda nada", () => {
    expect(aplicarDigitos("12    ", 2, "a")).toEqual({ valor: "12    ", foco: 2 });
  });

  it("Backspace: cheia esvazia e fica; vazia volta e apaga a anterior; na primeira vazia, nada", () => {
    expect(apagarParaTras("123456", 3)).toEqual({ valor: "123 56", foco: 3 });
    expect(apagarParaTras("123 56", 3)).toEqual({ valor: "12  56", foco: 2 });
    expect(apagarParaTras(CODIGO_VAZIO, 0)).toEqual({ valor: CODIGO_VAZIO, foco: 0 });
  });
});
