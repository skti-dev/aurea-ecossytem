import { beforeEach, describe, it, expect } from "vitest";
import {
  EstadoContaRecebimento,
  type ContaRecebimentoPainel,
  type DetalhesContaRecebimento
} from "@aurea/contracts";
import {
  JANELA_RETORNO_MS,
  ROTULO_VINCULAR,
  _reiniciarParaTeste,
  apresentarConta,
  lerRetornoVinculo,
  reservarEnvioDoCodigo,
  rotuloOrigem,
  avisoPagamentoOnlineSuspenso,
  deveReconsultar,
  lerRetornoCadastro,
  textoAtualizadoEm,
  textoCardPagamentoOnline
} from "./recebimentos";

const detalhes: DetalhesContaRecebimento = {
  repassesHabilitados: true,
  pixAtivo: true,
  pendenciasAbertas: 0,
  prazoPendencias: null,
  sincronizadoEm: "2026-09-25T12:00:00.000Z"
};

function conta(
  estado: EstadoContaRecebimento,
  over: Partial<DetalhesContaRecebimento> = {},
  raiz: Partial<ContaRecebimentoPainel> = {}
): ContaRecebimentoPainel {
  return {
    estado,
    podeCobrar: estado === "ativa",
    detalhes: { ...detalhes, ...over },
    origem: estado === "nao_conectada" ? null : "criada",
    podeVincular: false,
    ...raiz
  };
}

/** Sem detalhes (admin/operador). */
const semDetalhes = (estado: EstadoContaRecebimento, raiz: Partial<ContaRecebimentoPainel> = {}): ContaRecebimentoPainel => ({
  estado,
  podeCobrar: estado === "ativa",
  detalhes: null,
  origem: null,
  podeVincular: false,
  ...raiz
});

describe("apresentarConta — o dono", () => {
  it.each([
    ["nao_conectada", "conectar"],
    ["cadastro_pendente", "continuar"],
    ["em_analise", "nenhuma"],
    ["ativa", "nenhuma"],
    ["com_pendencias", "continuar"],
    ["recusada", "nenhuma"],
    ["desconectada", "conectar"]
  ] as const)("%s ⇒ ação %s", (estado, acao) => {
    expect(apresentarConta(conta(estado), true).acao).toBe(acao);
  });

  it("todo estado tem título e texto (nenhum cai em undefined)", () => {
    for (const estado of EstadoContaRecebimento.options) {
      const a = apresentarConta(conta(estado), true);
      expect(a.titulo.length).toBeGreaterThan(0);
      expect(a.texto.length).toBeGreaterThan(0);
    }
  });

  it("ativa com pendência ⇒ 'Resolver pendências' e aviso com o prazo", () => {
    const a = apresentarConta(conta("ativa", { pendenciasAbertas: 2, prazoPendencias: "2026-10-10T12:00:00.000Z" }), true);
    expect(a.acao).toBe("continuar");
    expect(a.rotuloAcao).toBe("Resolver pendências");
    expect(a.avisos[0]).toMatch(/até \d{2}\/10\/2026/);
  });

  it("ativa com repasses pausados e sem Pix ⇒ dois avisos, o do Pix apontando para o Stripe", () => {
    const a = apresentarConta(conta("ativa", { repassesHabilitados: false, pixAtivo: false }), true);
    expect(a.avisos).toHaveLength(2);
    expect(a.avisos[1]).toContain("Formas de pagamento");
  });

  it("link do Stripe só quando a conta existe e é alcançável", () => {
    expect(apresentarConta(conta("nao_conectada"), true).mostrarLinkStripe).toBe(false);
    expect(apresentarConta(conta("desconectada"), true).mostrarLinkStripe).toBe(false);
    expect(apresentarConta(conta("ativa"), true).mostrarLinkStripe).toBe(true);
    expect(apresentarConta(conta("recusada"), true).mostrarLinkStripe).toBe(true);
  });

  it("sem jargão: nenhum texto fala em acct, KYC, capability ou 'Salvo!'", () => {
    for (const estado of EstadoContaRecebimento.options) {
      const a = apresentarConta(conta(estado, { pixAtivo: false, repassesHabilitados: false, pendenciasAbertas: 1 }), true);
      const tudo = [a.titulo, a.texto, ...a.avisos].join(" ");
      expect(tudo).not.toMatch(/acct|KYC|capabilit|Salvo!/i);
    }
  });
});

describe("apresentarConta — admin/operador", () => {
  it.each(EstadoContaRecebimento.options)("%s ⇒ nunca ação, nunca link do Stripe, nunca avisos", (estado) => {
    const a = apresentarConta(semDetalhes(estado), false);
    expect(a.acao).toBe("nenhuma");
    expect(a.rotuloAcao).toBeNull();
    expect(a.mostrarLinkStripe).toBe(false);
    expect(a.avisos).toEqual([]);
  });

  it("onde há algo a fazer, diz quem pode fazer", () => {
    expect(apresentarConta(semDetalhes("nao_conectada"), false).notaPapel).toContain("responsável");
    expect(apresentarConta(semDetalhes("ativa"), false).notaPapel).toBeNull();
  });
});

describe("retorno do cadastro", () => {
  it("lê só os dois valores conhecidos", () => {
    expect(lerRetornoCadastro("retorno")).toBe("retorno");
    expect(lerRetornoCadastro("expirado")).toBe("expirado");
    expect(lerRetornoCadastro("sucesso")).toBeNull();
    expect(lerRetornoCadastro(null)).toBeNull();
  });

  it("reconsulta só em análise/cadastro pendente e só dentro da janela", () => {
    expect(deveReconsultar("em_analise", 0, 1000)).toBe(true);
    expect(deveReconsultar("cadastro_pendente", 0, 1000)).toBe(true);
    expect(deveReconsultar("ativa", 0, 1000)).toBe(false);
    expect(deveReconsultar("em_analise", 0, JANELA_RETORNO_MS)).toBe(false);
    expect(deveReconsultar("em_analise", null, 1000)).toBe(false);
  });

  it("'atualizado em' só quando houve leitura", () => {
    expect(textoAtualizadoEm(null)).toBeNull();
    expect(textoAtualizadoEm("2026-09-25T12:00:00.000Z")).toMatch(/^Atualizado em \d{2}\/09\/2026 às \d{2}:\d{2}$/);
  });
});

describe("textoCardPagamentoOnline — acompanha o estado da conta", () => {
  it("conta ativa ⇒ não pede para conectar, e diz que já dá para cobrar", () => {
    const t = textoCardPagamentoOnline("ativa");
    expect(t).toContain("está pronta");
    expect(t).not.toContain("conecte");
  });

  it.each(["nao_conectada", "desconectada", undefined] as const)("%s ⇒ pede para conectar", (estado) => {
    expect(textoCardPagamentoOnline(estado)).toContain("conecte a conta");
  });

  it.each(["cadastro_pendente", "em_analise", "com_pendencias", "recusada"] as const)(
    "%s ⇒ diz que a conta ainda não está pronta",
    (estado) => {
      expect(textoCardPagamentoOnline(estado)).toContain("ainda não está pronta");
    }
  );

  it("nenhum estado fala mais em 'em breve' (0029)", () => {
    for (const estado of [...EstadoContaRecebimento.options, undefined]) {
      expect(textoCardPagamentoOnline(estado)).not.toMatch(/em breve/i);
    }
  });
});

describe("avisoPagamentoOnlineSuspenso — E4 condicional, sem ler a config do módulo", () => {
  it("conta que pode cobrar ⇒ sem aviso", () => {
    expect(avisoPagamentoOnlineSuspenso(conta("ativa"))).toBeNull();
  });

  it("conta nunca conectada ⇒ sem aviso (o pagamento online nem pôde ser ligado)", () => {
    expect(avisoPagamentoOnlineSuspenso(conta("nao_conectada"))).toBeNull();
  });

  it.each(["cadastro_pendente", "em_analise", "com_pendencias", "recusada", "desconectada"] as const)(
    "%s ⇒ aviso condicional ('se estiver ligado')",
    (estado) => {
      const t = avisoPagamentoOnlineSuspenso(conta(estado));
      expect(t).toContain("se ele estiver ligado, seus clientes pagam no local até a conta voltar");
    }
  );
});

describe("vínculo da conta Stripe existente (core/0041)", () => {
  it("com podeVincular: o principal vira 'Criar conta no Stripe' e aparece o secundário", () => {
    const a = apresentarConta(conta("nao_conectada", {}, { podeVincular: true }), true);
    expect(a.rotuloAcao).toBe("Criar conta no Stripe");
    expect(a.rotuloVincular).toBe(ROTULO_VINCULAR);
    expect(a.confirmarTrocaAoVincular).toBe(false);
  });

  it("sem podeVincular: os rótulos de antes e nada de secundário", () => {
    const a = apresentarConta(conta("nao_conectada"), true);
    expect(a.rotuloAcao).toBe("Conectar conta");
    expect(a.rotuloVincular).toBeNull();
  });

  it("conta CRIADA pendente com podeVincular ⇒ secundário com confirmação (ela fica parada no Stripe)", () => {
    const a = apresentarConta(conta("cadastro_pendente", {}, { podeVincular: true, origem: "criada" }), true);
    expect(a.acao).toBe("continuar");
    expect(a.rotuloVincular).toBe(ROTULO_VINCULAR);
    expect(a.confirmarTrocaAoVincular).toBe(true);
  });

  it("desconectada com podeVincular ⇒ sem confirmação (não há o que abandonar)", () => {
    const a = apresentarConta(conta("desconectada", {}, { podeVincular: true, origem: "criada" }), true);
    expect(a.confirmarTrocaAoVincular).toBe(false);
    expect(a.rotuloAcao).toBe("Criar conta no Stripe");
  });

  it.each(["cadastro_pendente", "com_pendencias"] as const)(
    "VINCULADA em %s ⇒ a ação é abrir o Stripe (sem POST), e o link secundário não duplica",
    (estado) => {
      const a = apresentarConta(conta(estado, {}, { origem: "vinculada" }), true);
      expect(a.acao).toBe("abrir_stripe");
      expect(a.rotuloAcao).toBe("Resolver no meu Stripe");
      expect(a.mostrarLinkStripe).toBe(false);
      expect(a.texto).toContain("seu painel do Stripe");
    }
  );

  it("VINCULADA ativa com pendência ⇒ também abre o Stripe", () => {
    const a = apresentarConta(conta("ativa", { pendenciasAbertas: 1 }, { origem: "vinculada" }), true);
    expect(a.acao).toBe("abrir_stripe");
  });

  it("CRIADA com pendência continua no cadastro hospedado", () => {
    expect(apresentarConta(conta("com_pendencias"), true).acao).toBe("continuar");
  });

  it("quem não é dono nunca vê o secundário, mesmo se a resposta dissesse que pode", () => {
    const a = apresentarConta(semDetalhes("nao_conectada", { podeVincular: true }), false);
    expect(a.rotuloVincular).toBeNull();
    expect(a.confirmarTrocaAoVincular).toBe(false);
  });

  it("rótulo da origem, sem jargão", () => {
    expect(rotuloOrigem(null)).toBeNull();
    expect(rotuloOrigem("criada")).toBe("Conta criada pelo Aurea no Stripe");
    expect(rotuloOrigem("vinculada")).toBe("A conta que você já tinha no Stripe");
    for (const t of [rotuloOrigem("criada"), rotuloOrigem("vinculada"), ROTULO_VINCULAR]) {
      expect(t).not.toMatch(/OAuth|acct|conectad|Connect/i);
    }
  });

  describe("lerRetornoVinculo", () => {
    const ler = (q: string) => lerRetornoVinculo(new URLSearchParams(q));

    it("code + state válidos ⇒ confirmar", () => {
      expect(ler("code=ac_ABC123&state=Zm9v_bar-1&scope=read_write")).toEqual({
        tipo: "confirmar",
        code: "ac_ABC123",
        state: "Zm9v_bar-1"
      });
    });

    it("access_denied ⇒ cancelado; outro erro ⇒ erro (a descrição do Stripe NUNCA é lida)", () => {
      expect(ler("error=access_denied&error_description=The%20user%20denied")).toEqual({ tipo: "cancelado" });
      expect(ler("error=invalid_scope&error_description=<script>")).toEqual({ tipo: "erro" });
    });

    it("sem parâmetros (F5 depois do sucesso) ou fora do alfabeto ⇒ inválido", () => {
      expect(ler("")).toEqual({ tipo: "invalido" });
      expect(ler("code=ac_x")).toEqual({ tipo: "invalido" });
      expect(ler("code=ac x&state=y")).toEqual({ tipo: "invalido" });
      expect(ler(`code=ac_x&state=${"a".repeat(129)}`)).toEqual({ tipo: "invalido" });
    });
  });

  describe("guarda de envio único do código (C6)", () => {
    beforeEach(() => _reiniciarParaTeste());

    it("o primeiro reserva; o segundo do MESMO código não", () => {
      expect(reservarEnvioDoCodigo("ac_1")).toBe(true);
      expect(reservarEnvioDoCodigo("ac_1")).toBe(false);
      expect(reservarEnvioDoCodigo("ac_2")).toBe(true);
    });
  });
});
