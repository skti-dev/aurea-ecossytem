import { describe, expect, it } from "vitest";
import {
  ModoPagamentoOnline,
  MotivoFalhaReembolso,
  SituacaoPagamentoResumo,
  type ItemPendenciaPagamento,
  type PagamentoResumo
} from "@aurea/contracts";
import {
  AVISO_CANCELAR_PROVISORIA,
  AVISO_PAGAMENTO_SUSPENSO,
  DESCRICAO_MODO,
  FRASE_DIFERENCA_TARIFA,
  ROTULO_MODO,
  apresentarCardPagamento,
  apresentarPendencia,
  lerModo,
  linhaPagamentoReserva,
  mensagemCancelamentoPago,
  mensagemConfirmarDevolucao,
  reservaPaga,
  simularPagamentoOnline,
  textoAvisoReembolsos,
  textoMotivoFalha,
  toastCancelamento,
  rotuloSituacaoPagamento,
  seloContestacao,
  textoContestacao,
  falhaAceitaDeclaracao,
  rotuloPrazoReembolso,
  OPCOES_PRAZO_REEMBOLSO,
  explicacaoPrazoReembolso,
  FILTROS_PAGAMENTOS,
  ROTULO_FILTRO_PAGAMENTOS,
  textoEventoHistorico,
  toastReembolsoManual
} from "./pagamentoOnline";

/** `toLocaleString` do BRL usa espaço não separável entre "R$" e o número: normaliza para comparar. */
const n = (s: string) => s.replace(/\s/g, " ");

const pago: PagamentoResumo = {
  situacao: "pago",
  meio: "cartao",
  valorServicosCentavos: 10000,
  taxaCentavos: 561,
  totalCentavos: 10561,
  valorDevolvidoCentavos: null,
  contestacao: null
};

describe("card do modo — modo × podeCobrar × papel", () => {
  it.each(ModoPagamentoOnline.options)("%s: 'Desligado' fica SEMPRE habilitado (critério 3)", (modo) => {
    for (const podeCobrar of [true, false, undefined]) {
      for (const dono of [true, false]) {
        expect(apresentarCardPagamento({ modo, podeCobrar, dono }).habilitado.desligado).toBe(true);
      }
    }
  });

  it("sem poder cobrar, 'Opcional' e 'Obrigatório' ficam desabilitados, com o motivo para o dono", () => {
    const a = apresentarCardPagamento({ modo: "desligado", podeCobrar: false, dono: true });
    expect(a.habilitado.opcional).toBe(false);
    expect(a.habilitado.obrigatorio).toBe(false);
    expect(a.motivoDesabilitado).toContain("conta de recebimento");
  });

  it("conta ainda carregando ⇒ não habilita ligar, mas também não acusa suspensão", () => {
    const a = apresentarCardPagamento({ modo: "obrigatorio", podeCobrar: undefined, dono: true });
    expect(a.habilitado.opcional).toBe(false);
    expect(a.avisoSuspenso).toBeNull();
  });

  it("com poder cobrar, tudo habilitado e sem motivo", () => {
    const a = apresentarCardPagamento({ modo: "opcional", podeCobrar: true, dono: true });
    expect(a.habilitado).toEqual({ desligado: true, opcional: true, obrigatorio: true });
    expect(a.motivoDesabilitado).toBeNull();
    expect(a.avisoSuspenso).toBeNull();
  });

  it("E4: modo ligado e conta sem poder cobrar ⇒ aviso de suspensão (para todos os papéis)", () => {
    for (const modo of ["opcional", "obrigatorio"] as const) {
      for (const dono of [true, false]) {
        expect(apresentarCardPagamento({ modo, podeCobrar: false, dono }).avisoSuspenso).toBe(
          AVISO_PAGAMENTO_SUSPENSO
        );
      }
    }
    expect(apresentarCardPagamento({ modo: "desligado", podeCobrar: false, dono: true }).avisoSuspenso).toBeNull();
    expect(AVISO_PAGAMENTO_SUSPENSO).toMatch(/suspenso; seus clientes pagam no local até a conta voltar/);
  });

  it("E6: só o dono edita; os outros leem 'peça ao responsável pela conta'", () => {
    expect(apresentarCardPagamento({ modo: "opcional", podeCobrar: true, dono: true }).podeEditar).toBe(true);
    const outro = apresentarCardPagamento({ modo: "opcional", podeCobrar: false, dono: false });
    expect(outro.podeEditar).toBe(false);
    expect(outro.notaPapel).toContain("peça ao responsável pela conta");
    expect(outro.motivoDesabilitado).toBeNull();
  });

  it("todo modo tem rótulo e descrição; lerModo só aceita os três", () => {
    for (const modo of ModoPagamentoOnline.options) {
      expect(ROTULO_MODO[modo].length).toBeGreaterThan(0);
      expect(DESCRICAO_MODO[modo].length).toBeGreaterThan(0);
      expect(lerModo(modo)).toBe(modo);
    }
    expect(lerModo("gratis")).toBeNull();
  });
});

describe("simulação (critério 4)", () => {
  it("serviço de R$ 100 ⇒ cartão R$ 105,61 · Pix R$ 102,22 · você recebe R$ 100", () => {
    const s = simularPagamentoOnline();
    expect(s.cartaoCentavos).toBe(10561);
    expect(s.pixCentavos).toBe(10222);
    expect(n(s.texto)).toBe(
      "Num serviço de R$ 100,00, o cliente paga R$ 105,61 no cartão ou R$ 102,22 no Pix."
    );
    expect(n(s.voceRecebe)).toBe("Você recebe R$ 100,00.");
  });

  it("frase de E1: a diferença de tarifa (cartão internacional) sai do recebimento", () => {
    expect(FRASE_DIFERENCA_TARIFA).toContain("cartão internacional");
    expect(FRASE_DIFERENCA_TARIFA).toContain("saem do seu recebimento");
  });
});

describe("reserva paga", () => {
  it("linha do detalhe: 'Pago online · R$ 105,61 · cartão'", () => {
    expect(n(linhaPagamentoReserva(pago).texto)).toBe("Pago online · R$ 105,61 · cartão");
    expect(n(linhaPagamentoReserva({ ...pago, meio: "pix" }).texto)).toMatch(/· Pix$/);
  });

  it.each(SituacaoPagamentoResumo.options)("%s tem linha própria", (situacao) => {
    expect(linhaPagamentoReserva({ ...pago, situacao }).texto.length).toBeGreaterThan(0);
  });

  it("selo 'Pago' só enquanto está pago", () => {
    expect(reservaPaga(pago)).toBe(true);
    expect(reservaPaga({ ...pago, situacao: "reembolsado" })).toBe(false);
    expect(reservaPaga(null)).toBe(false);
  });

  it("aviso antes de cancelar só com a reserva paga, com o valor total", () => {
    expect(n(mensagemCancelamentoPago(pago)!)).toMatch(
      /^O cliente pagou R\$ 105,61 online\. Cancelar devolve o valor integral pelo Stripe\./
    );
    expect(mensagemCancelamentoPago(null)).toBeNull();
    expect(mensagemCancelamentoPago({ ...pago, situacao: "reembolsado" })).toBeNull();
  });

  it("aviso da provisória: o valor volta e a tarifa sai do recebimento", () => {
    expect(AVISO_CANCELAR_PROVISORIA).toContain("provisória");
    expect(AVISO_CANCELAR_PROVISORIA).toContain("o valor volta");
    expect(AVISO_CANCELAR_PROVISORIA).toContain("tarifa do Stripe sai do seu recebimento");
  });
});

describe("toast depois de cancelar (pelo `pagamento` devolvido)", () => {
  it("reembolsado ⇒ sucesso 'Reserva cancelada e valor devolvido.'", () => {
    expect(toastCancelamento({ ...pago, situacao: "reembolsado" })).toEqual({
      tipo: "sucesso",
      texto: "Reserva cancelada e valor devolvido."
    });
  });

  it("em andamento ⇒ info", () => {
    const t = toastCancelamento({ ...pago, situacao: "reembolso_em_andamento" });
    expect(t.tipo).toBe("info");
    // 0030: diz o valor que volta (sem o campo, o total — api anterior).
    expect(n(t.texto)).toContain("a devolução de R$ 105,61 está em andamento");
  });

  it("0030: cancelado com contestação ⇒ info, sem devolução", () => {
    const t = toastCancelamento({ ...pago, situacao: "contestado" });
    expect(t.tipo).toBe("info");
    expect(t.texto).toContain("sem devolução");
  });

  it("falhou ⇒ erro, mandando ao painel do Stripe", () => {
    const t = toastCancelamento({ ...pago, situacao: "reembolso_falhou" });
    expect(t.tipo).toBe("erro");
    expect(t.texto).toContain("faça o reembolso pelo seu painel do Stripe");
  });

  it("sem pagamento ⇒ o toast de hoje", () => {
    expect(toastCancelamento(null)).toEqual({ tipo: "sucesso", texto: "Reserva cancelada." });
    expect(toastCancelamento(undefined).texto).toBe("Reserva cancelada.");
  });
});

describe("0030 — situações novas, contestação, prazo, lista e histórico", () => {
  it("linha do detalhe com a devolução parcial", () => {
    expect(
      n(linhaPagamentoReserva({ ...pago, situacao: "reembolsado_parcial", valorDevolvidoCentavos: 10000 }).texto)
    ).toBe("Devolvido ao cliente (a taxa não volta) · R$ 105,61 · cartão · devolvido R$ 100,00");
    expect(linhaPagamentoReserva({ ...pago, situacao: "contestado" }).tom).toBe("aviso");
    expect(rotuloSituacaoPagamento("sem_devolucao")).toContain("fora do prazo");
  });

  it("selo 'Contestado' só com a contestação aberta ou em consulta", () => {
    expect(seloContestacao(null)).toBeNull();
    expect(seloContestacao({ situacao: "aberta", prazoRespostaEm: null })).toBe("Contestado");
    expect(seloContestacao({ situacao: "consulta", prazoRespostaEm: null })).toBe("Consulta do banco");
    expect(seloContestacao({ situacao: "ganha", prazoRespostaEm: null })).toBeNull();
  });

  it("o que fazer: o dono vê o prazo do Stripe; os outros, 'avise o responsável'", () => {
    const c = { situacao: "aberta" as const, prazoRespostaEm: "2026-10-20T23:59:00.000-03:00" };
    expect(textoContestacao(c, true)).toContain("até 20/10");
    expect(textoContestacao(c, false)).toContain("Avise o responsável pela conta");
    expect(textoContestacao({ situacao: "perdida", prazoRespostaEm: null }, true)).toContain("a favor do cliente");
  });

  it("aviso antes de cancelar com contestação: NÃO devolve", () => {
    const m = mensagemCancelamentoPago({ ...pago, contestacao: { situacao: "aberta", prazoRespostaEm: null } });
    expect(m).toContain("NÃO devolve o valor");
    // Consulta (pré-disputa) não bloqueia o integral: aviso de sempre.
    expect(mensagemCancelamentoPago({ ...pago, contestacao: { situacao: "consulta", prazoRespostaEm: null } })).toContain(
      "devolve o valor integral"
    );
  });

  it("falha por contestação não aceita 'já devolvi' (rodada 2 do guard)", () => {
    expect(falhaAceitaDeclaracao("saldo")).toBe(true);
    expect(falhaAceitaDeclaracao(null)).toBe(true);
    expect(falhaAceitaDeclaracao("contestada")).toBe(false);
    expect(textoMotivoFalha("contestada")).toContain("Aguarde o resultado");
  });

  it("prazo de devolução: rótulos e a explicação pela mesma conta do servidor", () => {
    expect(rotuloPrazoReembolso(0)).toBe("Até o horário do atendimento");
    expect(rotuloPrazoReembolso(24)).toBe("Até 24 horas antes");
    expect(rotuloPrazoReembolso(48)).toBe("Até 2 dias antes");
    expect(rotuloPrazoReembolso(168)).toBe("Até 7 dias antes");
    expect([...OPCOES_PRAZO_REEMBOLSO]).toContain(24);
    const e = n(explicacaoPrazoReembolso(24));
    expect(e).toContain("até 24 horas antes");
    expect(e).toContain("R$ 5,61 no cartão");
    expect(e).toContain("Se VOCÊ cancelar, o cliente recebe tudo de volta.");
  });

  it("filtros da lista e eventos do histórico em linguagem leiga", () => {
    expect(FILTROS_PAGAMENTOS.map((f) => ROTULO_FILTRO_PAGAMENTOS[f])).toEqual([
      "Todos",
      "Pagos",
      "Devolvidos",
      "Devolvidos em parte",
      "Devolução em andamento ou com falha",
      "Contestados"
    ]);
    const evento = {
      quando: "2026-10-05T12:00:00.000-03:00",
      tipo: "devolucao_pedida" as const,
      meio: "cartao" as const,
      valorCentavos: 10000,
      motivoReembolso: "cancelada_pelo_cliente" as const,
      motivoFalha: null,
      motivoContestacao: null,
      situacaoContestacao: null
    };
    expect(n(textoEventoHistorico(evento))).toBe("Devolução pedida · R$ 100,00 (o cliente cancelou dentro do prazo)");
    expect(
      textoEventoHistorico({ ...evento, tipo: "contestacao_encerrada", situacaoContestacao: "ganha", valorCentavos: null })
    ).toBe("Contestação ganha");
  });
});

describe("reembolsos com falha (critério 22)", () => {
  const item: ItemPendenciaPagamento = {
    sessaoId: "00000000-0000-4000-8000-000000000001",
    consumidorNome: "Ana",
    inicio: "2026-10-10T14:30:00-03:00",
    totalCentavos: 10222,
    valorDevolverCentavos: 10222,
    meio: "pix",
    motivo: "saldo"
  };

  it("singular e plural", () => {
    expect(textoAvisoReembolsos(1)).toBe("1 reembolso precisa ser feito pelo seu painel do Stripe.");
    expect(textoAvisoReembolsos(3)).toBe("3 reembolsos precisam ser feitos pelo seu painel do Stripe.");
  });

  it.each(MotivoFalhaReembolso.options)("motivo %s tem texto leigo", (motivo) => {
    const t = textoMotivoFalha(motivo);
    expect(t.length).toBeGreaterThan(0);
    expect(t).not.toMatch(/refund|balance|account_invalid|_/i);
  });

  it("motivo nulo tem texto", () => {
    expect(textoMotivoFalha(null)).toContain("não informou");
  });

  it("item: cliente, data no fuso do estabelecimento, valor com o meio e motivo", () => {
    const a = apresentarPendencia(item);
    expect(a.cliente).toBe("Ana");
    expect(a.quando).toMatch(/14:30$/);
    expect(n(a.valor)).toBe("R$ 102,22 · Pix");
    expect(a.motivo).toContain("saldo");
    expect(apresentarPendencia({ ...item, consumidorNome: null }).cliente).toBe("Cliente");
  });

  it("confirmação e toasts do 'Já devolvi'", () => {
    expect(n(mensagemConfirmarDevolucao(item))).toContain("R$ 102,22 para Ana");
    expect(toastReembolsoManual(true)).toContain("Encontramos");
    expect(toastReembolsoManual(false)).toContain("Registramos");
  });
});
