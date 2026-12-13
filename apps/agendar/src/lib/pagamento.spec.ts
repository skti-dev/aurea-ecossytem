import { describe, expect, it } from "vitest";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import type { OfertaPagamento, PagamentoResumo, PreviaCancelamento } from "@aurea/contracts";
import { reais } from "./format";
import {
  clientePodeCancelar,
  contaComoTentativa,
  ehEstadoFinal,
  intervaloPolling,
  LIMITE_POLLING_CARTAO_MS,
  LIMITE_POLLING_PIX_MS,
  linhaValores,
  MENSAGEM_CONFIRMACAO_POR_EMAIL,
  noLocalCaiNoConfirmar,
  nomeMeio,
  opcoesDisponiveis,
  pollingEsgotado,
  POLLING_INICIAL_MS,
  POLLING_TETO_MS,
  preSelecao,
  rotaPagarNoLocal,
  rotuloCurtoPagamento,
  rotuloMeio,
  saidasDoErroAoPagar,
  textoBotaoPagar,
  textoErroSituacao,
  previaVencida,
  textoPagamentoResumo,
  textoPreviaCancelamento,
  textoRegraDevolucao,
  textoSituacao
} from "./pagamento";

/** Um erro de resposta do axios com status e `code` da api. */
function erroHttp(status: number, code?: string): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response = {
    status,
    statusText: "",
    headers: {},
    config,
    data: code ? { code, message: "mensagem da api" } : {}
  } as AxiosResponse;
  return new AxiosError("falhou", "ERR_BAD_RESPONSE", config, undefined, response);
}

const erroRede = new AxiosError("Network Error", "ERR_NETWORK");
const erroZod = { name: "ZodError", issues: [] };

const CARTAO = { meio: "cartao" as const, taxaCentavos: 561, totalCentavos: 10561 };
const PIX = { meio: "pix" as const, taxaCentavos: 222, totalCentavos: 10222 };
const oferta = (modo: OfertaPagamento["modo"], opcoes = [CARTAO, PIX]): OfertaPagamento => ({
  modo,
  valorServicosCentavos: 10000,
  opcoes
});

describe("rótulos e valores (vindos do servidor)", () => {
  it("rótulo e nome por meio", () => {
    expect(rotuloMeio("cartao")).toBe("Cartão");
    expect(rotuloMeio("pix")).toBe("Pix");
    expect(nomeMeio("cartao")).toBe("cartão");
    expect(nomeMeio("pix")).toBe("Pix");
  });

  it("preço + taxa = total, com os números da oferta (o front não calcula)", () => {
    expect(linhaValores(10000, CARTAO)).toBe(
      `${reais(10000)} + ${reais(561)} de taxa de pagamento online = ${reais(10561)}`
    );
    expect(textoBotaoPagar(PIX)).toBe(`Pagar ${reais(10222)}`);
  });
});

describe("pré-seleção", () => {
  it("nenhuma sem oferta e nenhuma no opcional (mesmo com um meio só)", () => {
    expect(preSelecao(null)).toBeNull();
    expect(preSelecao(oferta("opcional"))).toBeNull();
    expect(preSelecao(oferta("opcional", [CARTAO]))).toBeNull();
  });

  it("no obrigatório: o único quando só há um; nenhum com dois", () => {
    expect(preSelecao(oferta("obrigatorio", [CARTAO]))).toBe("cartao");
    expect(preSelecao(oferta("obrigatorio"))).toBeNull();
  });

  it("um meio tirado pelo servidor sai da lista e pode deixar um único pré-selecionado", () => {
    expect(opcoesDisponiveis(oferta("obrigatorio"), ["pix"])).toEqual([CARTAO]);
    expect(preSelecao(oferta("obrigatorio"), ["pix"])).toBe("cartao");
  });
});

describe("textos por situação", () => {
  it("aguardando o Pix com e sem total; esgotado vira o texto do e-mail", () => {
    expect(textoSituacao({ situacao: "aguardando_pix", meio: "pix", totalCentavos: 10222 }).texto).toContain(
      reais(10222)
    );
    const semTotal = textoSituacao({ situacao: "aguardando_pix", meio: null, totalCentavos: null });
    expect(semTotal.texto).toMatch(/^Pague o Pix no app do seu banco\./);
    expect(
      textoSituacao({ situacao: "aguardando_pix", meio: "pix", totalCentavos: 1 }, { esgotado: true }).texto
    ).toBe(MENSAGEM_CONFIRMACAO_POR_EMAIL);
  });

  it("aguardando pagamento: sem retorno são as opções; com retorno concluído, 'confirmando'", () => {
    const s = { situacao: "aguardando_pagamento" as const, meio: null, totalCentavos: null };
    expect(textoSituacao(s).titulo).toBe("Pagamento não concluído");
    expect(textoSituacao(s, { retornoConcluido: true }).titulo).toBe("Confirmando seu pagamento…");
    expect(textoSituacao(s, { retornoConcluido: true, esgotado: true }).texto).toBe(
      MENSAGEM_CONFIRMACAO_POR_EMAIL
    );
  });

  it("devolvido diz que o valor voltou, com ou sem meio/total", () => {
    expect(textoSituacao({ situacao: "devolvido", meio: "pix", totalCentavos: 10222 })).toEqual({
      titulo: "O valor foi devolvido",
      texto: `Não foi possível confirmar a reserva, e o valor de ${reais(10222)} foi devolvido integralmente pelo Pix. Você pode fazer uma nova reserva.`
    });
    expect(textoSituacao({ situacao: "devolvido", meio: null, totalCentavos: null }).texto).toBe(
      "Não foi possível confirmar a reserva, e o valor foi devolvido integralmente. Você pode fazer uma nova reserva."
    );
  });

  it.each(["confirmada", "nao_concluido", "cancelada"] as const)("%s tem texto", (situacao) => {
    const t = textoSituacao({ situacao, meio: null, totalCentavos: null });
    expect(t.titulo.length).toBeGreaterThan(0);
    expect(t.texto).not.toContain("null");
  });

  it("402 e 404 na consulta ⇒ 'a confirmação chega no seu e-mail'", () => {
    expect(textoErroSituacao(erroHttp(402, "ENTITLEMENT_REQUIRED"))).toBe(MENSAGEM_CONFIRMACAO_POR_EMAIL);
    expect(textoErroSituacao(erroHttp(404, "RESERVA_NOT_FOUND"))).toBe(MENSAGEM_CONFIRMACAO_POR_EMAIL);
    expect(textoErroSituacao(erroHttp(429, "RATE_LIMITED"))).toMatch(/Muitas tentativas/);
  });

  it("estados finais", () => {
    for (const s of ["confirmada", "nao_concluido", "devolvido", "cancelada"] as const) {
      expect(ehEstadoFinal(s)).toBe(true);
    }
    expect(ehEstadoFinal("aguardando_pix")).toBe(false);
    expect(ehEstadoFinal("aguardando_pagamento")).toBe(false);
    expect(ehEstadoFinal(undefined)).toBe(false);
  });
});

describe("política do polling", () => {
  const base = {
    situacao: "aguardando_pix" as const,
    meio: "pix" as const,
    retornoConcluido: false,
    erro: null,
    decorridoMs: 0
  };

  it("começa em 5 s e recua até 15 s", () => {
    expect(intervaloPolling(base)).toBe(POLLING_INICIAL_MS);
    const depois = intervaloPolling({ ...base, decorridoMs: 30_000 });
    expect(depois).toBeGreaterThan(POLLING_INICIAL_MS);
    expect(depois).toBeLessThan(POLLING_TETO_MS);
    expect(intervaloPolling({ ...base, decorridoMs: 5 * 60_000 })).toBe(POLLING_TETO_MS);
  });

  it("para em todo estado final", () => {
    for (const situacao of ["confirmada", "nao_concluido", "devolvido", "cancelada"] as const) {
      expect(intervaloPolling({ ...base, situacao })).toBe(false);
    }
  });

  it("para em 4xx (402, 404, 429) e segue em erro de rede e 5xx", () => {
    expect(intervaloPolling({ ...base, erro: erroHttp(402, "ENTITLEMENT_REQUIRED") })).toBe(false);
    expect(intervaloPolling({ ...base, erro: erroHttp(404, "RESERVA_NOT_FOUND") })).toBe(false);
    expect(intervaloPolling({ ...base, erro: erroHttp(429, "RATE_LIMITED") })).toBe(false);
    expect(intervaloPolling({ ...base, erro: erroRede })).toBe(POLLING_INICIAL_MS);
    expect(intervaloPolling({ ...base, erro: erroHttp(503) })).toBe(POLLING_INICIAL_MS);
  });

  it("aguardando pagamento só pergunta depois do 'concluído' (o voltar do navegador cai nas opções)", () => {
    const aguardando = { ...base, situacao: "aguardando_pagamento" as const, meio: "cartao" as const };
    expect(intervaloPolling(aguardando)).toBe(false);
    expect(intervaloPolling({ ...aguardando, retornoConcluido: true })).toBe(POLLING_INICIAL_MS);
  });

  it("limites: 3 min no cartão, 10 min no Pix", () => {
    const cartao = { ...base, situacao: "aguardando_pagamento" as const, meio: "cartao" as const, retornoConcluido: true };
    expect(intervaloPolling({ ...cartao, decorridoMs: LIMITE_POLLING_CARTAO_MS - 1 })).not.toBe(false);
    expect(intervaloPolling({ ...cartao, decorridoMs: LIMITE_POLLING_CARTAO_MS })).toBe(false);
    expect(pollingEsgotado({ ...cartao, decorridoMs: LIMITE_POLLING_CARTAO_MS })).toBe(true);

    expect(intervaloPolling({ ...base, decorridoMs: LIMITE_POLLING_CARTAO_MS })).not.toBe(false);
    expect(intervaloPolling({ ...base, decorridoMs: LIMITE_POLLING_PIX_MS })).toBe(false);
    expect(pollingEsgotado({ ...base, decorridoMs: LIMITE_POLLING_PIX_MS })).toBe(true);
  });

  it("nunca 'esgota' um estado que não pede pergunta", () => {
    expect(pollingEsgotado({ ...base, situacao: "confirmada", decorridoMs: LIMITE_POLLING_PIX_MS })).toBe(false);
  });
});

describe("saídas de um erro ao pagar (erro × modo)", () => {
  it("409 PAGAMENTO_INDISPONIVEL (oferta nula) ⇒ pagar no local, TAMBÉM no obrigatório", () => {
    for (const modo of ["opcional", "obrigatorio"] as const) {
      const s = saidasDoErroAoPagar(erroHttp(409, "PAGAMENTO_INDISPONIVEL"), modo);
      expect(s.pagarNoLocal).toBe(true);
      expect(s.tentarDeNovo).toBe(false);
      expect(s.mensagem).toMatch(/pagar no local/);
    }
  });

  it.each([
    ["503 PAGAMENTO_INDISPONIVEL", erroHttp(503, "PAGAMENTO_INDISPONIVEL")],
    ["429 MUITOS_PAGAMENTOS", erroHttp(429, "MUITOS_PAGAMENTOS")],
    ["429 RATE_LIMITED", erroHttp(429, "RATE_LIMITED")],
    ["rede", erroRede]
  ])("%s no OBRIGATÓRIO ⇒ só tentar de novo; no opcional ⇒ tentar ou local", (_, erro) => {
    const obrigatorio = saidasDoErroAoPagar(erro, "obrigatorio");
    expect(obrigatorio.tentarDeNovo).toBe(true);
    expect(obrigatorio.pagarNoLocal).toBe(false);
    const opcional = saidasDoErroAoPagar(erro, "opcional");
    expect(opcional.tentarDeNovo).toBe(true);
    expect(opcional.pagarNoLocal).toBe(true);
  });

  it("503 diz para tentar de novo em instantes", () => {
    expect(saidasDoErroAoPagar(erroHttp(503, "PAGAMENTO_INDISPONIVEL"), "obrigatorio").mensagem).toMatch(
      /Tente de novo em instantes\.$/
    );
  });

  it("MEIO_INDISPONIVEL ⇒ o meio sai da lista", () => {
    const s = saidasDoErroAoPagar(erroHttp(409, "MEIO_INDISPONIVEL"), "obrigatorio");
    expect(s.meioIndisponivel).toBe(true);
    expect(s.pagarNoLocal).toBe(false);
  });

  it("422 DADOS_RECUSADOS e validação ⇒ volta aos dados", () => {
    expect(saidasDoErroAoPagar(erroHttp(422, "DADOS_RECUSADOS_PELO_PAGAMENTO"), "opcional").voltarAosDados).toBe(true);
    expect(saidasDoErroAoPagar(erroHttp(400, "VALIDATION_ERROR"), "opcional").voltarAosDados).toBe(true);
    expect(saidasDoErroAoPagar(erroZod, "opcional").voltarAosDados).toBe(true);
  });

  it.each(["HOLD_EXPIRADO", "LIMITE_DE_TENTATIVAS", "PAGAMENTO_ENCERRADO"])("%s ⇒ recomeçar", (code) => {
    const s = saidasDoErroAoPagar(erroHttp(409, code), "opcional");
    expect(s.recomecar).toBe(true);
    expect(s.pagarNoLocal).toBe(false);
    expect(s.tentarDeNovo).toBe(false);
  });

  it.each(["PAGAMENTO_EM_PROCESSAMENTO", "PAGAMENTO_JA_CONFIRMADO"])("%s ⇒ acompanhar", (code) => {
    expect(saidasDoErroAoPagar(erroHttp(409, code), "obrigatorio").acompanhar).toBe(true);
  });

  it("PAGAMENTO_OBRIGATORIO (o servidor recusou o local) ⇒ só pagar", () => {
    const s = saidasDoErroAoPagar(erroHttp(409, "PAGAMENTO_OBRIGATORIO"), "obrigatorio");
    expect(s.tentarDeNovo).toBe(true);
    expect(s.pagarNoLocal).toBe(false);
  });

  it("um veredito desconhecido nunca oferece o local no obrigatório", () => {
    expect(saidasDoErroAoPagar(erroHttp(409, "ALGO_NOVO"), "obrigatorio").pagarNoLocal).toBe(false);
    expect(saidasDoErroAoPagar(erroHttp(402, "ENTITLEMENT_REQUIRED"), "obrigatorio").pagarNoLocal).toBe(false);
  });
});

describe("qual rota usar para pagar no local", () => {
  it("no-local depois de qualquer tentativa; /confirmar antes", () => {
    expect(rotaPagarNoLocal(true)).toBe("no-local");
    expect(rotaPagarNoLocal(false)).toBe("confirmar");
  });

  it("conta como tentativa tudo que passou da validação", () => {
    expect(contaComoTentativa(erroZod)).toBe(false);
    expect(contaComoTentativa(erroHttp(400, "VALIDATION_ERROR"))).toBe(false);
    expect(contaComoTentativa(erroHttp(409, "PAGAMENTO_INDISPONIVEL"))).toBe(true);
    expect(contaComoTentativa(erroHttp(503, "PAGAMENTO_INDISPONIVEL"))).toBe(true);
    // Rede: a sessão pode ter nascido no servidor. O no-local com PAGAMENTO_INEXISTENTE cai no /confirmar.
    expect(contaComoTentativa(erroRede)).toBe(true);
  });

  it("no-local com PAGAMENTO_INEXISTENTE ⇒ /confirmar com os dados em memória", () => {
    expect(noLocalCaiNoConfirmar(erroHttp(409, "PAGAMENTO_INEXISTENTE"))).toBe(true);
    expect(noLocalCaiNoConfirmar(erroHttp(409, "PAGAMENTO_OBRIGATORIO"))).toBe(false);
  });
});

describe("resumo do pagamento na reserva", () => {
  const pago: PagamentoResumo = {
    situacao: "pago",
    meio: "cartao",
    valorServicosCentavos: 10000,
    taxaCentavos: 561,
    totalCentavos: 10561,
    valorDevolvidoCentavos: null,
    contestacao: null
  };

  it("pago online mostra meio e total com a taxa", () => {
    expect(textoPagamentoResumo(pago)).toBe(
      `Pago online · cartão · ${reais(10561)} (inclui a taxa de pagamento online)`
    );
    expect(rotuloCurtoPagamento(pago)).toBe("Pago online");
  });

  it("devolução em andamento mostra o valor que VAI voltar (0030), não o total pago", () => {
    const andamento = { ...pago, situacao: "reembolso_em_andamento" as const, valorDevolvidoCentavos: 10000 };
    expect(textoPagamentoResumo(andamento)).toBe(`Devolução em andamento · ${reais(10000)} no cartão`);
    // "falhou" é andamento para o cliente.
    expect(textoPagamentoResumo({ ...andamento, situacao: "reembolso_falhou" })).toMatch(/^Devolução em andamento/);
    // API anterior à 0030 (sem o campo): o total, que era o único caso.
    expect(
      textoPagamentoResumo({ ...pago, situacao: "reembolso_em_andamento", valorDevolvidoCentavos: undefined as never })
    ).toContain(reais(10561));
    expect(rotuloCurtoPagamento(andamento)).toBe("Devolução em andamento");
  });

  it("devolvido integral, parcial (a taxa não volta), sem devolução e contestado", () => {
    expect(textoPagamentoResumo({ ...pago, situacao: "reembolsado", meio: "pix" })).toBe(
      `Devolvido · Pix · ${reais(10561)} devolvidos integralmente`
    );
    expect(
      textoPagamentoResumo({ ...pago, situacao: "reembolsado_parcial", valorDevolvidoCentavos: 10000 })
    ).toBe(`Devolvido · ${reais(10000)} no cartão (a taxa de pagamento online não volta)`);
    // 0050 (AJ-8): a cortesia menor que o preço diz o que ficou, não "a taxa não volta".
    expect(
      textoPagamentoResumo({
        ...pago,
        situacao: "reembolsado_parcial",
        valorServicosCentavos: 10000,
        totalCentavos: 10561,
        valorDevolvidoCentavos: 5000
      })
    ).toBe(`Devolvido · ${reais(5000)} no cartão (${reais(5561)} não foi devolvido)`);
    expect(textoPagamentoResumo({ ...pago, situacao: "sem_devolucao" })).toContain("fora do prazo");
    expect(textoPagamentoResumo({ ...pago, situacao: "contestado" })).toContain("contestação");
    expect(rotuloCurtoPagamento({ ...pago, situacao: "reembolsado_parcial" })).toBe("Devolvido");
    expect(rotuloCurtoPagamento({ ...pago, situacao: "sem_devolucao" })).toBe("Pago, sem devolução");
    expect(rotuloCurtoPagamento({ ...pago, situacao: "contestado" })).toBe("Em contestação");
  });
});

describe("0030 — cancelamento de reserva paga pelo cliente", () => {
  const pago: PagamentoResumo = {
    situacao: "pago",
    meio: "cartao",
    valorServicosCentavos: 10000,
    taxaCentavos: 561,
    totalCentavos: 10561,
    valorDevolvidoCentavos: null,
    contestacao: null
  };
  const comDevolucao: PreviaCancelamento = {
    tipo: "com_devolucao",
    reembolsoCentavos: 10000,
    taxaRetidaCentavos: 561,
    prazoAte: "2026-10-09T09:00:00.000-03:00"
  };

  it("pago só cancela COM a prévia do servidor; sem ela (api antiga, em andamento), não", () => {
    expect(clientePodeCancelar("confirmada", pago, comDevolucao, false)).toBe(true);
    expect(clientePodeCancelar("confirmada", pago, null, false)).toBe(false);
    expect(clientePodeCancelar("confirmada", null, null, false)).toBe(true);
    expect(clientePodeCancelar("cancelada", null, null, false)).toBe(false);
    expect(clientePodeCancelar("cancelada", pago, comDevolucao, false)).toBe(false);
    // Já devolvido pelo lojista numa reserva ativa: cancela como uma sem pagamento.
    expect(clientePodeCancelar("confirmada", { ...pago, situacao: "reembolsado" }, null, false)).toBe(true);
  });

  it("0039: já começou ⇒ não cancela, pago ou não, com ou sem prévia", () => {
    expect(clientePodeCancelar("confirmada", null, null, true)).toBe(false);
    expect(clientePodeCancelar("confirmada", pago, comDevolucao, true)).toBe(false);
    expect(clientePodeCancelar("hold", null, null, true)).toBe(false);
  });

  it("dentro do prazo: quanto volta, a taxa que fica e até quando — valores do servidor", () => {
    const t = textoPreviaCancelamento(comDevolucao, "cartao");
    expect(t.mensagem).toContain(`Você recebe ${reais(10000)} de volta no cartão.`);
    expect(t.mensagem).toContain(`A taxa de pagamento online (${reais(561)}) não é devolvida.`);
    expect(t.mensagem).toContain("até 09/10 às 09:00");
    expect(t.textoConfirmar).toBe(`Cancelar e receber ${reais(10000)}`);
  });

  it("fora do prazo: diz que nada volta; contestado: a devolução segue pelo banco", () => {
    const fora = textoPreviaCancelamento(
      { tipo: "fora_do_prazo", reembolsoCentavos: 0, taxaRetidaCentavos: 0, prazoAte: "2026-10-09T09:00:00.000-03:00" },
      "pix"
    );
    expect(fora.mensagem).toContain("terminou em 09/10 às 09:00");
    expect(fora.mensagem).toContain("o valor não será devolvido");
    expect(fora.textoConfirmar).toBe("Cancelar sem devolução");
    const cont = textoPreviaCancelamento(
      { tipo: "contestado", reembolsoCentavos: 0, taxaRetidaCentavos: 0, prazoAte: null },
      "cartao"
    );
    expect(cont.mensagem).toContain("contestação");
  });

  it("prévia vencida no relógio do aparelho ⇒ vale reler antes de abrir o diálogo", () => {
    const limite = Date.parse(comDevolucao.prazoAte!);
    expect(previaVencida(comDevolucao, limite - 1)).toBe(false);
    expect(previaVencida(comDevolucao, limite + 1)).toBe(true);
    expect(previaVencida(null, limite + 1)).toBe(false);
    expect(previaVencida({ ...comDevolucao, tipo: "fora_do_prazo" }, limite + 1)).toBe(false);
  });

  it("a regra de devolução na escolha do meio (só quando a api a manda)", () => {
    expect(textoRegraDevolucao(undefined)).toBeNull();
    expect(textoRegraDevolucao({ prazoHoras: 24, valorCentavos: 10000 })).toBe(
      `Cancelando até 24 h antes do atendimento, você recebe ${reais(10000)} de volta; ` +
        "a taxa de pagamento online não é devolvida. Depois disso, o valor não volta."
    );
    expect(textoRegraDevolucao({ prazoHoras: 0, valorCentavos: 100 })).toContain("até o horário do atendimento");
  });
});
