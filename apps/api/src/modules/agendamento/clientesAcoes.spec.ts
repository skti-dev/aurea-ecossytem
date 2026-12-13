import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import { COLUNAS_CSV_CLIENTES, MAX_CLIENTES_BUSCA_ANOTACOES, MAX_CLIENTES_EXPORTACAO } from "@aurea/contracts";
import { ListarClientesService } from "./services/clientes/ListarClientesService";
import { ConsultarClienteService } from "./services/clientes/ConsultarClienteService";
import { ClienteDaReservaService } from "./services/clientes/ClienteDaReservaService";
import { ExportarClientesService } from "./services/clientes/ExportarClientesService";
import { consultaClientes, type LinhaCliente } from "./services/clientes/consultaClientes";
import {
  celulaTexto,
  dataCurta,
  montarCsvClientes,
  nomeArquivoExportacao
} from "./services/clientes/csvClientes";
import { chavesComAnotacao, chaveDoMapa, contarAnotacoes } from "./services/anotacoes/anotacoesDosClientes";
import type { ObterConfigService } from "./services/config/ObterConfigService";

/**
 * Área de clientes — 5ª fatia (agendamento/0047): notas na lista e na busca, o cliente da reserva e a exportação.
 * Prisma mockado: trava o que o código PEDE ao banco (o `tenantId` em todo `where`, as chaves da busca como parâmetro,
 * o `HAVING` estendido sem tocar o CTE) e o que faz com a resposta (contagem, CSV, 404 único).
 */

const T1 = "11111111-1111-1111-1111-111111111111";
const R1 = "44444444-4444-4444-8444-444444444444";
const AGORA = new Date("2026-11-11T15:00:00Z");
const TZ = "America/Sao_Paulo";

const prismaMock = {
  $queryRaw: vi.fn(),
  reserva: { findMany: vi.fn(), findFirst: vi.fn() },
  servico: { findFirst: vi.fn() },
  profissional: { findFirst: vi.fn() },
  pagamentoReserva: { findFirst: vi.fn() },
  // 0048: sem vínculo (nenhum cliente juntado) — funções simples, imunes ao reset dos mocks.
  vinculoCliente: { findFirst: async () => null, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
  anotacaoCliente: { groupBy: vi.fn(), findMany: vi.fn() }
};
const prisma = prismaMock as unknown as PrismaClient;
const relogio = { agora: () => AGORA };
const obterConfig = { execute: vi.fn(async () => ({ timezone: TZ })) } as unknown as ObterConfigService;

function linha(parcial: Partial<LinhaCliente> = {}): LinhaCliente {
  return {
    email: "ana@exemplo.com",
    grupoTipo: "email",
    grupoValor: "ana@exemplo.com",
    nome: "Ana Souza",
    telefone: "+5521999990000",
    realizadas: 3n,
    proximas: 1n,
    canceladas: 2n,
    faltas: 1n,
    ultimaVisita: new Date("2026-10-15T17:20:00Z"),
    proximaReserva: new Date("2026-11-12T13:00:00Z"),
    total: 2n,
    ...parcial
  };
}

function sqlDaChamada(n = 0): Prisma.Sql {
  return prismaMock.$queryRaw.mock.calls[n]![0] as Prisma.Sql;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.anotacaoCliente.groupBy.mockResolvedValue([]);
  prismaMock.anotacaoCliente.findMany.mockResolvedValue([]);
});

describe("anotacoesDosClientes (0047, D6) — notas vistas da lista", () => {
  it("contarAnotacoes: `groupBy` com o tenant e só as chaves pedidas; devolve o mapa pela chave", async () => {
    prismaMock.anotacaoCliente.groupBy.mockResolvedValue([
      { chaveTipo: "email", chaveValor: "ana@exemplo.com", _count: { _all: 3 } }
    ]);
    const mapa = await contarAnotacoes(prisma, T1, [
      { tipo: "email", email: "ana@exemplo.com" },
      { tipo: "telefone", telefone: "+5521988887777" }
    ]);
    expect(prismaMock.anotacaoCliente.groupBy).toHaveBeenCalledWith({
      by: ["chaveTipo", "chaveValor"],
      where: {
        tenantId: T1,
        OR: [
          { chaveTipo: "email", chaveValor: "ana@exemplo.com" },
          { chaveTipo: "telefone", chaveValor: "+5521988887777" }
        ]
      },
      _count: { _all: true }
    });
    expect(mapa.get(chaveDoMapa({ tipo: "email", email: "ana@exemplo.com" }))).toBe(3);
    expect(mapa.get(chaveDoMapa({ tipo: "telefone", telefone: "+5521988887777" }))).toBeUndefined();
  });

  it("contarAnotacoes sem chaves não consulta; `tenantId` vazio lança ANTES de consultar", async () => {
    expect((await contarAnotacoes(prisma, T1, [])).size).toBe(0);
    await expect(contarAnotacoes(prisma, "", [{ tipo: "email", email: "a@b.c" }])).rejects.toThrow(/tenantId/);
    await expect(chavesComAnotacao(prisma, "", "química")).rejects.toThrow(/tenantId/);
    expect(prismaMock.anotacaoCliente.groupBy).not.toHaveBeenCalled();
    expect(prismaMock.anotacaoCliente.findMany).not.toHaveBeenCalled();
  });

  it("chavesComAnotacao: texto sem diferenciar caixa, no tenant, distinto por chave, com teto; separa e-mail e telefone", async () => {
    prismaMock.anotacaoCliente.findMany.mockResolvedValue([
      { chaveTipo: "email", chaveValor: "ana@exemplo.com" },
      { chaveTipo: "telefone", chaveValor: "+5521988887777" }
    ]);
    const out = await chavesComAnotacao(prisma, T1, "Química");
    const args = prismaMock.anotacaoCliente.findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ tenantId: T1, texto: { contains: "Química", mode: "insensitive" } });
    expect(args.distinct).toEqual(["chaveTipo", "chaveValor"]);
    expect(args.take).toBe(MAX_CLIENTES_BUSCA_ANOTACOES);
    // Só a chave sai daqui: nunca o texto da nota.
    expect(args.select).toEqual({ chaveTipo: true, chaveValor: true });
    expect(out).toEqual({ emails: ["ana@exemplo.com"], telefones: ["+5521988887777"] });
  });
});

describe("busca pelo texto das notas (0047, D7) — o HAVING estendido", () => {
  it("sem chaves achadas pela nota, o SQL é o da 0043 (nenhum `= ANY`)", () => {
    const sql = consultaClientes({ tenantId: T1, agora: AGORA, busca: "ana", limite: 20, deslocamento: 0 });
    expect(sql.sql).not.toMatch(/= ANY\(/);
    const vazio = consultaClientes({
      tenantId: T1,
      agora: AGORA,
      busca: "ana",
      chavesDaBusca: { emails: [], telefones: [] },
      limite: 20,
      deslocamento: 0
    });
    expect(vazio.sql).not.toMatch(/= ANY\(/);
  });

  it("as chaves entram DEPOIS do `bool_or` e do `GROUP BY`, como parâmetros `text[]` — o CTE não muda", () => {
    const sql = consultaClientes({
      tenantId: T1,
      agora: AGORA,
      busca: "química",
      chavesDaBusca: { emails: ["ana@exemplo.com"], telefones: ["+5521988887777"] },
      limite: 20,
      deslocamento: 0
    });
    const texto = sql.sql;
    // 0048: o agrupamento é pelo GRUPO; a nota pode ser de qualquer chave dele, então a conferência é por reserva
    // (`bool_or`) — o telefone só na reserva sem e-mail (a regra da chave).
    const posGroup = texto.indexOf('GROUP BY "grupoTipo", "grupoValor"');
    const posHaving = texto.indexOf("HAVING bool_or(");
    const posEmail = texto.indexOf("OR bool_or(email = ANY(");
    const posTel = texto.indexOf("OR bool_or(email IS NULL AND telefone = ANY(");
    const posOrder = texto.indexOf("ORDER BY MIN(");
    expect(posGroup).toBeGreaterThan(0);
    expect(posHaving).toBeGreaterThan(posGroup);
    expect(posEmail).toBeGreaterThan(posHaving);
    expect(posTel).toBeGreaterThan(posEmail);
    expect(posOrder).toBeGreaterThan(posTel);
    expect(texto.slice(0, texto.indexOf("GROUP BY r.id"))).not.toMatch(/ANY\(/);
    expect(texto).toMatch(/::text\[\]/);
    // As listas vão como UM parâmetro cada; nunca no texto do SQL.
    expect(sql.values).toContainEqual(["ana@exemplo.com"]);
    expect(sql.values).toContainEqual(["+5521988887777"]);
    expect(texto).not.toContain("ana@exemplo.com");
  });

  it("ListarClientesService: a busca pede as chaves pela nota no tenant e as passa ao SQL — também na releitura do total", async () => {
    prismaMock.anotacaoCliente.findMany.mockResolvedValue([{ chaveTipo: "email", chaveValor: "bia@exemplo.com" }]);
    // Página além do fim: a 1ª leitura volta vazia e o total é relido (A7 da crítica).
    prismaMock.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([linha()]);
    const out = await new ListarClientesService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      pagina: 3,
      busca: "química"
    });
    expect(prismaMock.anotacaoCliente.findMany.mock.calls[0]![0].where.tenantId).toBe(T1);
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    for (const n of [0, 1]) {
      expect(sqlDaChamada(n).sql).toContain("OR bool_or(email = ANY(");
      expect(sqlDaChamada(n).values).toContainEqual(["bia@exemplo.com"]);
      expect(sqlDaChamada(n).values).toContain(T1);
    }
    expect(out.total).toBe(2);
  });

  it("a lista sem busca não procura nas notas", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 1 });
    expect(prismaMock.anotacaoCliente.findMany).not.toHaveBeenCalled();
    expect(sqlDaChamada().sql).not.toMatch(/ANY\(/);
  });
});

describe("contagem de notas na lista e no detalhe (0047, P5/D8)", () => {
  it("lista: conta as notas das chaves da página, no tenant, e preenche `anotacoes` (sem nota ⇒ 0)", async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      linha(),
      linha({ email: null, grupoTipo: "telefone", grupoValor: "+5521988887777", telefone: "+5521988887777" })
    ]);
    prismaMock.anotacaoCliente.groupBy.mockResolvedValue([
      { chaveTipo: "telefone", chaveValor: "+5521988887777", _count: { _all: 4 } }
    ]);
    const out = await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 1 });
    const args = prismaMock.anotacaoCliente.groupBy.mock.calls[0]![0];
    expect(args.where.tenantId).toBe(T1);
    expect(args.where.OR).toHaveLength(2);
    expect(out.itens.map((c) => c.anotacoes)).toEqual([0, 4]);
  });

  it("detalhe: conta as notas da chave pedida, no tenant", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    prismaMock.reserva.findMany.mockResolvedValue([]);
    prismaMock.anotacaoCliente.groupBy.mockResolvedValue([
      { chaveTipo: "email", chaveValor: "ana@exemplo.com", _count: { _all: 2 } }
    ]);
    const out = await new ConsultarClienteService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      chave: { tipo: "email", email: "ana@exemplo.com" },
      pagina: 1
    });
    expect(prismaMock.anotacaoCliente.groupBy.mock.calls[0]![0].where).toEqual({
      tenantId: T1,
      OR: [{ chaveTipo: "email", chaveValor: "ana@exemplo.com" }]
    });
    expect(out.cliente.anotacoes).toBe(2);
  });
});

describe("ClienteDaReservaService (0047, P3/D2/G4) — o cliente da reserva", () => {
  const servico = () => new ClienteDaReservaService(prisma, relogio, obterConfig);

  it("lê a reserva por id + tenant, só confirmada/cancelada; a chave sai DELA para o SQL do tenant", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: "ana@exemplo.com", consumidorTelefone: "+55" });
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    prismaMock.anotacaoCliente.groupBy.mockResolvedValue([
      { chaveTipo: "email", chaveValor: "ana@exemplo.com", _count: { _all: 1 } }
    ]);
    const out = await servico().execute({ tenantId: T1, reservaId: R1 });
    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: R1, tenantId: T1, status: { in: ["confirmada", "cancelada"] } },
      select: { consumidorEmail: true, consumidorTelefone: true }
    });
    const sql = sqlDaChamada();
    expect(sql.values).toContain(T1);
    expect(sql.values).toContain("ana@exemplo.com");
    // 0048: o pré-filtro das chaves do grupo (sem vínculo, só a chave da reserva) e o grupo da principal.
    expect(sql.sql).toContain('AND (r."consumidorEmail" =');
    expect(sql.sql).toContain('WHERE "grupoTipo" =');
    // 3 ocorrências do tenant: o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE).
    expect(sql.values.filter((v) => v === T1)).toHaveLength(3);
    expect(out).toMatchObject({ chave: { tipo: "email", email: "ana@exemplo.com" }, anotacoes: 1 });
  });

  it("reserva antiga sem e-mail: o cliente é o do telefone", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: null, consumidorTelefone: "+5521988887777" });
    prismaMock.$queryRaw.mockResolvedValue([
      linha({ email: null, grupoTipo: "telefone", grupoValor: "+5521988887777", telefone: "+5521988887777" })
    ]);
    const out = await servico().execute({ tenantId: T1, reservaId: R1 });
    expect(sqlDaChamada().sql).toContain('AND ((r."consumidorEmail" IS NULL AND r."consumidorTelefone" =');
    expect(out.chave).toEqual({ tipo: "telefone", telefone: "+5521988887777" });
  });

  it.each([
    ["inexistente ou de outro tenant", null],
    ["anonimizada (0046) ou hold sem dados", { consumidorEmail: null, consumidorTelefone: null }]
  ])("%s ⇒ o mesmo 404 CLIENTE_NAO_ENCONTRADO, sem rodar o SQL", async (_caso, reserva) => {
    prismaMock.reserva.findFirst.mockResolvedValue(reserva);
    await expect(servico().execute({ tenantId: T1, reservaId: R1 })).rejects.toMatchObject({
      statusCode: 404,
      code: "CLIENTE_NAO_ENCONTRADO"
    });
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("a chave não forma cliente na área (sem nome/telefone) ⇒ o mesmo 404", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue({ consumidorEmail: "x@y.z", consumidorTelefone: null });
    prismaMock.$queryRaw.mockResolvedValue([]);
    await expect(servico().execute({ tenantId: T1, reservaId: R1 })).rejects.toMatchObject({
      code: "CLIENTE_NAO_ENCONTRADO"
    });
  });
});

describe("CSV da exportação (0047, D3/D4) — puro", () => {
  const BOM = String.fromCharCode(0xfeff);

  it("anti-fórmula: texto que começa com = + - @ tab ou retorno ganha `'`; aspas dobradas; nulo vazio", () => {
    expect(celulaTexto("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(celulaTexto("+5521999990000")).toBe(`"'+5521999990000"`);
    expect(celulaTexto("-1")).toBe(`"'-1"`);
    expect(celulaTexto("@SOMA(A1)")).toBe(`"'@SOMA(A1)"`);
    expect(celulaTexto("\tx")).toBe(`"'\tx"`);
    expect(celulaTexto("\rx")).toBe(`"'\rx"`);
    expect(celulaTexto("Ana; \"Bia\"")).toBe(`"Ana; ""Bia"""`);
    expect(celulaTexto(null)).toBe(`""`);
  });

  it("datas DD/MM/AAAA no fuso do estabelecimento (02:30 UTC ainda é o dia anterior em São Paulo)", () => {
    expect(dataCurta(new Date("2026-11-12T02:30:00Z"), TZ)).toBe("11/11/2026");
    expect(dataCurta(null, TZ)).toBeNull();
  });

  it("arquivo: BOM, cabeçalho do contrato, `;`, CRLF, uma linha por cliente; nada além das colunas", () => {
    const csv = montarCsvClientes(
      [linha({ nome: "=cmd", proximaReserva: null }), linha({ email: null, nome: "Bia" })],
      TZ
    );
    expect(csv.startsWith(BOM)).toBe(true);
    const linhas = csv.slice(1).split("\r\n");
    expect(linhas.at(-1)).toBe("");
    expect(linhas[0]).toBe(COLUNAS_CSV_CLIENTES.map((c) => `"${c}"`).join(";"));
    expect(linhas[1]).toBe(
      `"'=cmd";"ana@exemplo.com";"'+5521999990000";"3";"1";"2";"1";"15/10/2026";""`
    );
    expect(linhas[2]!.startsWith(`"Bia";"";`)).toBe(true);
    expect(linhas).toHaveLength(4);
  });

  it("sem clientes: só o cabeçalho", () => {
    expect(montarCsvClientes([], TZ)).toBe(BOM + COLUNAS_CSV_CLIENTES.map((c) => `"${c}"`).join(";") + "\r\n");
  });

  it("nome do arquivo com a data de hoje no fuso do estabelecimento", () => {
    expect(nomeArquivoExportacao(new Date("2026-11-12T02:30:00Z"), TZ)).toBe("clientes-2026-11-11.csv");
  });
});

describe("ExportarClientesService (0047, P4/D5)", () => {
  it("o SQL da lista no tenant do usuário, sem chave nem busca, até o teto; log sem dado de pessoa", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const out = await new ExportarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, autorId: "u1" });
    const sql = sqlDaChamada();
    expect(sql.values).toContain(T1);
    expect(sql.values.slice(-2)).toEqual([MAX_CLIENTES_EXPORTACAO, 0]);
    expect(sql.sql).not.toMatch(/HAVING|consumidorEmail" =/);
    expect(prismaMock.anotacaoCliente.groupBy).not.toHaveBeenCalled();
    expect(prismaMock.anotacaoCliente.findMany).not.toHaveBeenCalled();
    expect(out.quantidade).toBe(1);
    expect(out.nomeArquivo).toBe("clientes-2026-11-11.csv");
    expect(out.csv).toContain("ana@exemplo.com");
    const log = info.mock.calls.map((c) => String(c[0])).join("\n");
    expect(log).toBe(`[exportacao-clientes] tenant=${T1} autor=u1 quantidade=1`);
    expect(log).not.toMatch(/ana|exemplo|5521/i);
    info.mockRestore();
  });
});
