import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito (como `minhasReservas.spec.ts`): um nome que colidisse sumiria daqui.
import {
  AnotacaoCliente,
  BuscarClientesInput,
  CriarAnotacaoInput,
  EditarAnotacaoInput,
  ListarAnotacoesInput,
  MAX_TEXTO_ANOTACAO,
  ResumoAnotacoesReserva,
  ChaveCliente,
  ClienteDetalhe,
  JuntarClientesInput,
  MAX_CONTATOS_POR_CLIENTE,
  SepararContatoInput,
  ClienteResumo,
  ConsultarClienteInput,
  ITENS_POR_PAGINA_CLIENTES,
  ListarClientesQuery,
  MarcarFaltaInput,
  MAX_BUSCA_CLIENTES,
  MAX_PAGINA_CLIENTES,
  MAX_RESERVAS_LIDAS_CLIENTE,
  PaginaClientes,
  COLUNAS_CSV_CLIENTES,
  ExportarClientesInput,
  MAX_CLIENTES_EXPORTACAO
} from "../../index.js";

const RESUMO = {
  chave: { tipo: "email", email: "ana@exemplo.com" },
  nome: "Ana Souza",
  email: "ana@exemplo.com",
  telefone: "+5521999990000",
  realizadas: 3,
  proximas: 1,
  canceladas: 0,
  faltas: 1,
  ultimaVisita: "2026-10-15T14:20:00-03:00",
  proximaReserva: null,
  anotacoes: 2
} as const;

describe("Área de clientes (agendamento/0042) — contratos", () => {
  describe("ChaveCliente", () => {
    it("apara e põe o e-mail em minúsculas (o formato gravado desde a 0024)", () => {
      expect(ChaveCliente.parse({ tipo: "email", email: "  Ana@Exemplo.COM " })).toEqual({
        tipo: "email",
        email: "ana@exemplo.com"
      });
    });

    it("leitura tolerante (A2): aceita texto fora de E.164 e e-mail fora do formato atual", () => {
      expect(ChaveCliente.safeParse({ tipo: "telefone", telefone: "21 9999-0000" }).success).toBe(true);
      expect(ChaveCliente.safeParse({ tipo: "email", email: "sem-arroba" }).success).toBe(true);
    });

    it("recusa chave vazia, longa demais, tipo desconhecido e campo a mais", () => {
      expect(ChaveCliente.safeParse({ tipo: "email", email: "   " }).success).toBe(false);
      expect(ChaveCliente.safeParse({ tipo: "email", email: "a".repeat(321) }).success).toBe(false);
      expect(ChaveCliente.safeParse({ tipo: "telefone", telefone: "1".repeat(41) }).success).toBe(false);
      expect(ChaveCliente.safeParse({ tipo: "id", id: "x" }).success).toBe(false);
      expect(ChaveCliente.safeParse({ tipo: "email", email: "a@b.com", tenantId: "t2" }).success).toBe(false);
    });
  });

  describe("ListarClientesQuery", () => {
    it("página padrão é 1 e vem da query como texto", () => {
      expect(ListarClientesQuery.parse({})).toEqual({ pagina: 1 });
      expect(ListarClientesQuery.parse({ pagina: "3" })).toEqual({ pagina: 3 });
    });

    it("recusa página 0, acima do teto e campo a mais (nenhum `tenantId` pela query)", () => {
      expect(ListarClientesQuery.safeParse({ pagina: "0" }).success).toBe(false);
      expect(ListarClientesQuery.safeParse({ pagina: String(MAX_PAGINA_CLIENTES + 1) }).success).toBe(false);
      expect(ListarClientesQuery.safeParse({ tenantId: "t2" }).success).toBe(false);
    });
  });

  describe("ConsultarClienteInput", () => {
    it("página padrão 1; teto = reservas lidas / itens por página", () => {
      const maximo = MAX_RESERVAS_LIDAS_CLIENTE / ITENS_POR_PAGINA_CLIENTES;
      expect(ConsultarClienteInput.parse({ chave: RESUMO.chave }).pagina).toBe(1);
      expect(ConsultarClienteInput.safeParse({ chave: RESUMO.chave, pagina: maximo }).success).toBe(true);
      expect(ConsultarClienteInput.safeParse({ chave: RESUMO.chave, pagina: maximo + 1 }).success).toBe(false);
    });

    it("estrito: um `tenantId` no corpo é recusado", () => {
      expect(ConsultarClienteInput.safeParse({ chave: RESUMO.chave, tenantId: "t2" }).success).toBe(false);
    });
  });

  describe("saída", () => {
    it("ClienteResumo aceita o cliente de telefone (sem e-mail) e recusa campo a mais", () => {
      expect(
        ClienteResumo.safeParse({
          ...RESUMO,
          chave: { tipo: "telefone", telefone: "+5521999990000" },
          email: null
        }).success
      ).toBe(true);
      expect(ClienteResumo.safeParse({ ...RESUMO, tenantId: "t1" }).success).toBe(false);
    });

    it("PaginaClientes e ClienteDetalhe são estritos", () => {
      expect(PaginaClientes.safeParse({ itens: [RESUMO], total: 1, temMais: false }).success).toBe(true);
      expect(PaginaClientes.safeParse({ itens: [], total: 0, temMais: false, tenantId: "t1" }).success).toBe(false);
      const base = { cliente: RESUMO, reservas: [], temMais: false, contatosJuntados: [] };
      expect(ClienteDetalhe.safeParse(base).success).toBe(true);
      expect(ClienteDetalhe.safeParse({ ...base, token: "x" }).success).toBe(false);
      // 0048: o campo é obrigatório.
      expect(ClienteDetalhe.safeParse({ cliente: RESUMO, reservas: [], temMais: false }).success).toBe(false);
    });
  });
});

describe("Área de clientes — falta e busca (agendamento/0043) — contratos", () => {
  describe("BuscarClientesInput", () => {
    it("apara o termo; página padrão 1", () => {
      expect(BuscarClientesInput.parse({ busca: "  Ana  " })).toEqual({ busca: "Ana", pagina: 1 });
    });

    it("recusa termo curto (depois de aparar), longo demais e campo a mais (nenhum `tenantId` no corpo)", () => {
      expect(BuscarClientesInput.safeParse({ busca: " a " }).success).toBe(false);
      expect(BuscarClientesInput.safeParse({ busca: "a".repeat(MAX_BUSCA_CLIENTES) }).success).toBe(true);
      expect(BuscarClientesInput.safeParse({ busca: "a".repeat(MAX_BUSCA_CLIENTES + 1) }).success).toBe(false);
      expect(BuscarClientesInput.safeParse({ busca: "ana", tenantId: "t2" }).success).toBe(false);
      expect(BuscarClientesInput.safeParse({ busca: "ana", pagina: 0 }).success).toBe(false);
    });
  });

  describe("MarcarFaltaInput", () => {
    it("só um booleano, estrito", () => {
      expect(MarcarFaltaInput.parse({ falta: true })).toEqual({ falta: true });
      expect(MarcarFaltaInput.safeParse({ falta: "true" }).success).toBe(false);
      expect(MarcarFaltaInput.safeParse({}).success).toBe(false);
      expect(MarcarFaltaInput.safeParse({ falta: false, tenantId: "t2" }).success).toBe(false);
    });
  });

  it("ClienteResumo exige `faltas`", () => {
    const { faltas: _faltas, ...semFaltas } = RESUMO;
    expect(ClienteResumo.safeParse(semFaltas).success).toBe(false);
  });
});

describe("Anotações do cliente (agendamento/0045) — contratos", () => {
  const CHAVE = { tipo: "email", email: "ana@x.com" } as const;
  const NOTA = {
    id: "11111111-1111-4111-8111-111111111111",
    texto: "Prefere a Ju.",
    autorNome: "Ju",
    criadaEm: "2026-11-11T10:00:00.000-03:00",
    editadaEm: null
  };

  it("CriarAnotacaoInput apara o texto e aceita até o teto", () => {
    expect(CriarAnotacaoInput.parse({ chave: CHAVE, texto: "  Prefere a Ju.  " })).toEqual({
      chave: CHAVE,
      texto: "Prefere a Ju."
    });
    expect(CriarAnotacaoInput.safeParse({ chave: CHAVE, texto: "a".repeat(MAX_TEXTO_ANOTACAO) }).success).toBe(true);
  });

  it("recusa texto vazio, só espaços, longo demais e campo a mais (tenantId, autorId)", () => {
    expect(CriarAnotacaoInput.safeParse({ chave: CHAVE, texto: "" }).success).toBe(false);
    expect(CriarAnotacaoInput.safeParse({ chave: CHAVE, texto: "   " }).success).toBe(false);
    expect(CriarAnotacaoInput.safeParse({ chave: CHAVE, texto: "a".repeat(MAX_TEXTO_ANOTACAO + 1) }).success).toBe(false);
    expect(CriarAnotacaoInput.safeParse({ chave: CHAVE, texto: "x", tenantId: "t2" }).success).toBe(false);
    expect(CriarAnotacaoInput.safeParse({ chave: CHAVE, texto: "x", autorId: "u2" }).success).toBe(false);
    expect(EditarAnotacaoInput.safeParse({ texto: "   " }).success).toBe(false);
    expect(EditarAnotacaoInput.safeParse({ texto: "x", chave: CHAVE }).success).toBe(false);
    expect(ListarAnotacoesInput.safeParse({ chave: CHAVE, tenantId: "t2" }).success).toBe(false);
  });

  it("AnotacaoCliente é estrita (nada de tenantId/autorId) e aceita editadaEm nulo ou com offset", () => {
    expect(AnotacaoCliente.parse(NOTA)).toEqual(NOTA);
    expect(AnotacaoCliente.safeParse({ ...NOTA, editadaEm: "2026-11-11T11:00:00.000-03:00" }).success).toBe(true);
    expect(AnotacaoCliente.safeParse({ ...NOTA, tenantId: "t1" }).success).toBe(false);
    expect(AnotacaoCliente.safeParse({ ...NOTA, autorId: "u1" }).success).toBe(false);
  });

  it("ResumoAnotacoesReserva: zero sem nota, ou o total e a última", () => {
    expect(ResumoAnotacoesReserva.parse({ total: 0, ultima: null })).toEqual({ total: 0, ultima: null });
    expect(ResumoAnotacoesReserva.parse({ total: 3, ultima: NOTA }).total).toBe(3);
    expect(ResumoAnotacoesReserva.safeParse({ total: -1, ultima: null }).success).toBe(false);
  });
});

describe("Área de clientes — ações e exportação (agendamento/0047) — contratos", () => {
  it("ClienteResumo exige `anotacoes` inteiro e não negativo", () => {
    const { anotacoes: _a, ...semAnotacoes } = RESUMO;
    expect(ClienteResumo.safeParse(semAnotacoes).success).toBe(false);
    expect(ClienteResumo.safeParse({ ...RESUMO, anotacoes: -1 }).success).toBe(false);
    expect(ClienteResumo.safeParse({ ...RESUMO, anotacoes: 1.5 }).success).toBe(false);
    expect(ClienteResumo.safeParse({ ...RESUMO, anotacoes: 0 }).success).toBe(true);
  });

  it("ExportarClientesInput: só o corpo vazio (nenhum `tenantId`, nenhuma busca)", () => {
    expect(ExportarClientesInput.safeParse({}).success).toBe(true);
    expect(ExportarClientesInput.safeParse({ tenantId: "t2" }).success).toBe(false);
    expect(ExportarClientesInput.safeParse({ busca: "ana" }).success).toBe(false);
  });

  it("o teto da exportação é o mesmo que a lista navega; as colunas não trazem anotação nem id", () => {
    expect(MAX_CLIENTES_EXPORTACAO).toBe(MAX_PAGINA_CLIENTES * ITENS_POR_PAGINA_CLIENTES);
    expect(COLUNAS_CSV_CLIENTES).toHaveLength(9);
    for (const c of COLUNAS_CSV_CLIENTES) expect(c).not.toMatch(/anota|\bid\b/i);
  });
});

describe("Juntar e separar clientes (agendamento/0048) — contratos", () => {
  const a = { tipo: "email", email: "Ana@Exemplo.com " } as const;
  const b = { tipo: "telefone", telefone: "+5511999990000" } as const;

  it("JuntarClientesInput: normaliza as chaves; estrito", () => {
    expect(JuntarClientesInput.parse({ chave: a, outra: b })).toEqual({
      chave: { tipo: "email", email: "ana@exemplo.com" },
      outra: b
    });
    expect(JuntarClientesInput.safeParse({ chave: a, outra: b, tenantId: "t2" }).success).toBe(false);
    expect(JuntarClientesInput.safeParse({ chave: a }).success).toBe(false);
    expect(JuntarClientesInput.safeParse({ chave: a, outra: { tipo: "email", email: "" } }).success).toBe(false);
  });

  it("SepararContatoInput: estrito", () => {
    expect(SepararContatoInput.safeParse({ chave: a, contato: b }).success).toBe(true);
    expect(SepararContatoInput.safeParse({ chave: a, contato: b, autorId: "u" }).success).toBe(false);
  });

  it("contatosJuntados tem teto de MAX_CONTATOS_POR_CLIENTE - 1", () => {
    expect(MAX_CONTATOS_POR_CLIENTE).toBe(5);
    const contatos = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ tipo: "email", email: `c${i}@x.com` }) as const);
    const base = { cliente: RESUMO, reservas: [], temMais: false };
    expect(ClienteDetalhe.safeParse({ ...base, contatosJuntados: contatos(4) }).success).toBe(true);
    expect(ClienteDetalhe.safeParse({ ...base, contatosJuntados: contatos(5) }).success).toBe(false);
  });
});
