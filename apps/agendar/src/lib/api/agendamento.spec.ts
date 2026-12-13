import { afterEach, describe, expect, it } from "vitest";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { api } from "../api";
import { erroPermanente } from "../retry";
import { ehErroDeValidacao, mensagemDeErro } from "../format";
import {
  abrirMinhaReserva,
  listarMinhasReservas,
  cancelarReservaPorToken,
  confirmarReserva,
  consultarReservaPorToken,
  consultarSituacaoPagamento,
  consultarSlots,
  criarHold,
  excluirConta,
  iniciarPagamento,
  pagarNoLocal
} from "./agendamento";

/**
 * A camada de API do `agendar` (0020), com o `api` REAL e só o adapter falso — sem rede.
 *
 * Trava duas coisas que o gate estrutural só enxerga como texto:
 * - o corpo inválido NÃO SAI do navegador (o `XInput.parse` roda antes do adapter);
 * - o `token`/`reservaId` vira UM segmento de path, com os vetores REAIS do A2 do guard (a barra
 *   invertida, que o navegador normaliza para `/`, e o escape duplo).
 */

const pedidos: InternalAxiosRequestConfig[] = [];
const adapterOriginal = api.defaults.adapter;

function capturar() {
  const adapter: AxiosAdapter = async (config) => {
    pedidos.push(config);
    return { data: { token: "t", reservaId: "r", expiraEm: "", segredoHold: "s" }, status: 200, statusText: "", headers: {}, config };
  };
  api.defaults.adapter = adapter;
}

afterEach(() => {
  pedidos.length = 0;
  api.defaults.adapter = adapterOriginal;
});

const RESERVA = "33333333-3333-3333-3333-333333333333";
const confirmarValido = {
  nome: "João",
  telefone: "+5511999998888",
  email: "joao@exemplo.com",
  segredoHold: "A".repeat(32) // 0021: o formato real do gerador
};

/** A parte do path DEPOIS de `/reservas/` — é onde o segmento escapado tem de ficar inteiro. */
const cauda = (url: string | undefined) => (url ?? "").split("/reservas/")[1] ?? "";

describe("o corpo é o contrato: inválido não sai do navegador (C1)", () => {
  it("confirmar com nome de uma linha forjada → rejeita SEM chamar o adapter", async () => {
    capturar();
    const envio = confirmarReserva("demo", RESERVA, { ...confirmarValido, nome: "a\nb" });

    const erro = await envio.catch((e: unknown) => e);
    expect(ehErroDeValidacao(erro)).toBe(true);
    expect(pedidos).toHaveLength(0);
    // …e a tela não diz "Algo deu errado", nem re-tenta.
    expect(mensagemDeErro(erro)).toBe("Confira os dados informados.");
    expect(erroPermanente(erro)).toBe(true);
  });

  it("hold com carrinho vazio → rejeita SEM chamar o adapter", async () => {
    capturar();
    await expect(criarHold("demo", { itens: [] })).rejects.toBeTruthy();
    expect(pedidos).toHaveLength(0);
  });

  it("confirmar válido envia a SAÍDA do parse (aparada), não o objeto cru", async () => {
    capturar();
    await confirmarReserva("demo", RESERVA, {
      ...confirmarValido,
      nome: "  João  ",
      email: " joao@exemplo.com "
    });
    expect(pedidos).toHaveLength(1);
    expect(JSON.parse(pedidos[0]!.data as string)).toMatchObject({
      nome: "João",
      email: "joao@exemplo.com"
    });
  });
});

describe("token e reservaId viram UM segmento de path (C4)", () => {
  // Vetores reais: `\` o navegador normaliza para `/`; `%2e%2e%2f` é o escape de `../`.
  it.each(["..\\..\\servicos", "%2e%2e%2fservicos", "a/b", "..%5C..%5Cservicos"])(
    "token %s não sai do segmento (consulta e cancelamento)",
    async (token) => {
      capturar();
      await consultarReservaPorToken("demo", token);
      await cancelarReservaPorToken("demo", token);

      const [consulta, cancelamento] = pedidos.map((p) => cauda(p.url));
      // Depois de `token/` vem exatamente o valor escapado — nenhum `/` ou `\` cru dele.
      expect(consulta).toBe(`token/${encodeURIComponent(token)}`);
      expect(cancelamento).toBe(`token/${encodeURIComponent(token)}/cancelar`);
      for (const c of [consulta ?? "", cancelamento ?? ""]) {
        expect(c.split("/")[1]).not.toMatch(/[\\/]/);
      }
    }
  );

  it("reservaId também é escapado no confirmar", async () => {
    capturar();
    await confirmarReserva("demo", RESERVA, confirmarValido);
    expect(cauda(pedidos[0]!.url)).toBe(`${RESERVA}/confirmar`);
  });
});

describe("ehErroDeValidacao — pela forma, não por instanceof", () => {
  it("reconhece qualquer objeto com a forma do ZodError; recusa o resto", () => {
    expect(ehErroDeValidacao({ name: "ZodError", issues: [] })).toBe(true);
    expect(ehErroDeValidacao(new Error("rede"))).toBe(false);
    expect(ehErroDeValidacao(null)).toBe(false);
    expect(ehErroDeValidacao({ name: "ZodError" })).toBe(false);
  });

  it("um 4xx de verdade continua com o tratamento de sempre", () => {
    expect(erroPermanente({ response: { status: 409 } })).toBe(true);
    expect(erroPermanente(new Error("rede"))).toBe(false);
  });
});

describe("Excluir a conta (0041): rota e corpo pelo contrato", () => {
  it("POST /consumidor/excluir com `{ confirmacao: true }` e o header do slug", async () => {
    capturar();
    await excluirConta("demo", { confirmacao: true });
    expect(pedidos[0]!.method).toBe("post");
    expect(pedidos[0]!.url).toBe("/modules/agendamento/public/demo/consumidor/excluir");
    expect(JSON.parse(String(pedidos[0]!.data))).toEqual({ confirmacao: true });
    expect(pedidos[0]!.headers["x-tenant-slug"]).toBe("demo");
  });

  it("corpo com identidade não sai do navegador (estrito)", async () => {
    capturar();
    await expect(
      excluirConta("demo", { confirmacao: true, email: "x@y.com" } as unknown as { confirmacao: true })
    ).rejects.toBeTruthy();
    expect(pedidos).toHaveLength(0);
  });
});

describe("Minhas reservas (0024): a query e o id saem pelo contrato", () => {
  it("listar manda a query parseada (padrões aplicados)", async () => {
    capturar();
    await listarMinhasReservas("demo", { secao: "anteriores", pagina: 2 });
    expect(pedidos[0]!.url).toBe("/modules/agendamento/public/demo/consumidor/reservas");
    expect(pedidos[0]!.params).toEqual({ secao: "anteriores", pagina: 2, porPagina: 20 });
    expect(pedidos[0]!.headers["x-tenant-slug"]).toBe("demo");
  });

  it("listar com página acima do teto não sai do navegador", async () => {
    capturar();
    await expect(listarMinhasReservas("demo", { secao: "proximas", pagina: 11 })).rejects.toSatisfy(
      ehErroDeValidacao
    );
    expect(pedidos).toHaveLength(0);
  });

  it("abrir com id que não é uuid não sai do navegador", async () => {
    capturar();
    await expect(abrirMinhaReserva("demo", "..%5C..%5Ctoken")).rejects.toSatisfy(ehErroDeValidacao);
    expect(pedidos).toHaveLength(0);
  });

  it("abrir com uuid vira UM segmento e a resposta é validada como token opaco", async () => {
    const adapter: AxiosAdapter = async (config) => {
      pedidos.push(config);
      return { data: { token: "A".repeat(32) }, status: 200, statusText: "", headers: {}, config };
    };
    api.defaults.adapter = adapter;
    const out = await abrirMinhaReserva("demo", RESERVA);
    expect(out).toEqual({ token: "A".repeat(32) });
    expect(pedidos[0]!.url).toBe(`/modules/agendamento/public/demo/consumidor/reservas/${RESERVA}`);
  });

  it("abrir recusa uma resposta que não é um token opaco", async () => {
    const adapter: AxiosAdapter = async (config) => ({
      data: { token: "../../x" },
      status: 200,
      statusText: "",
      headers: {},
      config
    });
    api.defaults.adapter = adapter;
    await expect(abrirMinhaReserva("demo", RESERVA)).rejects.toSatisfy(ehErroDeValidacao);
  });
});

// 0025 — as opções escolhidas: só ids, e a query de horários sem mudar quando não há escolha.
describe("opções do serviço (0025)", () => {
  const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const q = { profissionalId: U(1), servicoId: U(2), de: "2026-10-01", ate: "2026-10-21" };

  it("horários sem opções: a query é a de sempre, sem `opcoes`", async () => {
    capturar();
    await consultarSlots("demo", { ...q, opcoes: [] });
    expect(pedidos[0]!.params).toEqual(q);
  });

  it("horários com opções: `opcoes` vai unido por vírgula, como o contrato lê", async () => {
    capturar();
    await consultarSlots("demo", { ...q, opcoes: [U(3), U(4)] });
    expect(pedidos[0]!.params).toEqual({ ...q, opcoes: `${U(3)},${U(4)}` });
  });

  it("hold leva `opcoes` por item; sem o campo, o parse põe []", async () => {
    capturar();
    const item = { profissionalId: U(1), servicoId: U(2), inicio: "2026-10-01T09:00:00-03:00" };
    await criarHold("demo", { itens: [{ ...item, opcoes: [U(3)] }, item] });
    const corpo = JSON.parse(pedidos[0]!.data as string);
    expect(corpo.itens.map((i: { opcoes: string[] }) => i.opcoes)).toEqual([[U(3)], []]);
  });

  it("hold com opção que não é uuid não sai do navegador", async () => {
    capturar();
    const item = { profissionalId: U(1), servicoId: U(2), inicio: "2026-10-01T09:00:00-03:00" };
    await expect(criarHold("demo", { itens: [{ ...item, opcoes: ["x"] }] })).rejects.toBeTruthy();
    expect(pedidos).toHaveLength(0);
  });
});

// 0029 — pagamento online: corpo pelo contrato (estrito, sem valor), id conferido e RESPOSTA parseada.
describe("pagamento online (0029)", () => {
  const SEGREDO = "B".repeat(32);
  const dados = { nome: "  Ana  ", telefone: "+5511999998888", email: " Ana@Exemplo.com " };

  function responder(data: unknown, status = 200) {
    const adapter: AxiosAdapter = async (config) => {
      pedidos.push(config);
      return { data, status, statusText: "", headers: {}, config };
    };
    api.defaults.adapter = adapter;
  }

  it("iniciar envia o corpo PARSEADO (dados aparados) na rota certa, com o header", async () => {
    responder({ url: "https://checkout.stripe.com/c/pay/cs_test_1" }, 201);
    const out = await iniciarPagamento("demo", RESERVA, { segredoHold: SEGREDO, meio: "pix", dados });
    expect(out).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(pedidos[0]!.url).toBe(`/modules/agendamento/public/demo/reservas/${RESERVA}/pagamento`);
    expect(pedidos[0]!.headers["x-tenant-slug"]).toBe("demo");
    expect(JSON.parse(pedidos[0]!.data as string)).toEqual({
      segredoHold: SEGREDO,
      meio: "pix",
      dados: { nome: "Ana", telefone: "+5511999998888", email: "ana@exemplo.com" }
    });
  });

  it("iniciar sem `dados` (tentativas seguintes) também é válido", async () => {
    responder({ url: "https://checkout.stripe.com/c/pay/cs_test_1" }, 201);
    await iniciarPagamento("demo", RESERVA, { segredoHold: SEGREDO, meio: "cartao" });
    expect(JSON.parse(pedidos[0]!.data as string)).toEqual({ segredoHold: SEGREDO, meio: "cartao" });
  });

  it("iniciar com um VALOR no corpo não sai do navegador (entrada estrita)", async () => {
    capturar();
    const comValor = { segredoHold: SEGREDO, meio: "cartao", totalCentavos: 1 } as never;
    await expect(iniciarPagamento("demo", RESERVA, comValor)).rejects.toSatisfy(ehErroDeValidacao);
    expect(pedidos).toHaveLength(0);
  });

  it("iniciar com meio desconhecido ou segredo fora do formato não sai do navegador", async () => {
    capturar();
    await expect(
      iniciarPagamento("demo", RESERVA, { segredoHold: SEGREDO, meio: "boleto" as never })
    ).rejects.toSatisfy(ehErroDeValidacao);
    await expect(
      iniciarPagamento("demo", RESERVA, { segredoHold: "curto", meio: "pix" })
    ).rejects.toSatisfy(ehErroDeValidacao);
    expect(pedidos).toHaveLength(0);
  });

  it.each(["..%5C..%5Cservicos", "a/b", "nao-e-uuid"])(
    "id %s que não é uuid não sai do navegador (nas três)",
    async (id) => {
      capturar();
      await expect(iniciarPagamento("demo", id, { segredoHold: SEGREDO, meio: "pix" })).rejects.toSatisfy(
        ehErroDeValidacao
      );
      await expect(consultarSituacaoPagamento("demo", id, { segredoHold: SEGREDO })).rejects.toSatisfy(
        ehErroDeValidacao
      );
      await expect(pagarNoLocal("demo", id, { segredoHold: SEGREDO })).rejects.toSatisfy(ehErroDeValidacao);
      expect(pedidos).toHaveLength(0);
    }
  );

  it.each([
    "https://evil.example.com/pay",
    "http://checkout.stripe.com/c/pay/x",
    "https://checkout.stripe.com.evil.com/x",
    "javascript:alert(1)"
  ])("uma URL de pagamento que não é do Checkout (%s) é RECUSADA antes do redirecionamento", async (url) => {
    responder({ url }, 201);
    await expect(
      iniciarPagamento("demo", RESERVA, { segredoHold: SEGREDO, meio: "pix" })
    ).rejects.toSatisfy(ehErroDeValidacao);
  });

  it("a situação aceita campo a mais (api mais nova) e descarta o que não conhece", async () => {
    responder({
      situacao: "aguardando_pix",
      modo: null,
      meio: "pix",
      totalCentavos: 10222,
      pixInstrucoesUrl: "https://payments.stripe.com/pix/instructions/x",
      campoNovo: 1
    });
    const out = await consultarSituacaoPagamento("demo", RESERVA, { segredoHold: SEGREDO });
    expect(out).toEqual({
      situacao: "aguardando_pix",
      modo: null,
      meio: "pix",
      totalCentavos: 10222,
      pixInstrucoesUrl: "https://payments.stripe.com/pix/instructions/x"
    });
    expect(pedidos[0]!.url).toBe(`/modules/agendamento/public/demo/reservas/${RESERVA}/pagamento/situacao`);
    expect(JSON.parse(pedidos[0]!.data as string)).toEqual({ segredoHold: SEGREDO });
  });

  it("a situação recusa um link de instruções do Pix fora do Stripe", async () => {
    responder({
      situacao: "aguardando_pix",
      modo: null,
      meio: "pix",
      totalCentavos: 10222,
      pixInstrucoesUrl: "https://evil.example.com/pix"
    });
    await expect(
      consultarSituacaoPagamento("demo", RESERVA, { segredoHold: SEGREDO })
    ).rejects.toSatisfy(ehErroDeValidacao);
  });

  it("pagar no local manda só o segredo, na rota do no-local", async () => {
    capturar();
    await pagarNoLocal("demo", RESERVA, { segredoHold: SEGREDO });
    expect(pedidos[0]!.url).toBe(`/modules/agendamento/public/demo/reservas/${RESERVA}/pagamento/no-local`);
    expect(JSON.parse(pedidos[0]!.data as string)).toEqual({ segredoHold: SEGREDO });
  });
});
