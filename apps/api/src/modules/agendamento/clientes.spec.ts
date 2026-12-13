import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import { ITENS_POR_PAGINA_CLIENTES } from "@aurea/contracts";
import { ListarClientesService } from "./services/clientes/ListarClientesService";
import { ConsultarClienteService } from "./services/clientes/ConsultarClienteService";
import {
  ACENTUADAS,
  SEM_ACENTO,
  mapearCliente,
  padroesDaBusca,
  type LinhaCliente
} from "./services/clientes/consultaClientes";
import type { ObterConfigService } from "./services/config/ObterConfigService";

/**
 * Área de clientes (agendamento/0042) — serviços com o Prisma mockado. O SQL real foi conferido à mão no Postgres de
 * dev (T-A8: fronteira de `agora`, sessão em UTC e em America/Sao_Paulo, outro tenant ⇒ zero linhas). Aqui se trava
 * o que o código PEDE ao banco: o `tenantId` da entrada em reserva e item, o fragmento da chave, os `where` do
 * detalhe — e o que faz com a resposta.
 */

const T1 = "11111111-1111-1111-1111-111111111111";
const AGORA = new Date("2026-11-10T15:00:00Z");
const TZ = "America/Sao_Paulo";

const prismaMock = {
  $queryRaw: vi.fn(),
  reserva: { findMany: vi.fn(), findFirst: vi.fn() },
  servico: { findFirst: vi.fn() },
  profissional: { findFirst: vi.fn() },
  pagamentoReserva: { findFirst: vi.fn() },
  // 0047: a contagem de notas (lista/detalhe) e a busca pelo texto delas.
  // 0048: sem vínculo (nenhum cliente juntado) — funções simples, imunes ao reset dos mocks.
  vinculoCliente: { findFirst: async () => null, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
  anotacaoCliente: { groupBy: vi.fn(), findMany: vi.fn() }
};
const relogio = { agora: () => AGORA };
const obterConfig = { execute: vi.fn(async () => ({ timezone: TZ })) } as unknown as ObterConfigService;
const prisma = prismaMock as unknown as PrismaClient;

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
    total: 37n,
    ...parcial
  };
}

/** O `Prisma.Sql` da N-ésima chamada ao `$queryRaw`. */
function sqlDaChamada(n = 0): Prisma.Sql {
  return prismaMock.$queryRaw.mock.calls[n]![0] as Prisma.Sql;
}

function reserva(id: string, inicioISO: string, status: "confirmada" | "cancelada" = "confirmada") {
  const inicio = new Date(inicioISO);
  return {
    id,
    tenantId: T1,
    status,
    consumidorNome: "Ana Souza",
    consumidorTelefone: "+5521999990000",
    consumidorEmail: "ana@exemplo.com",
    token: "token-secreto",
    expiraEm: null,
    faltaEm: null as Date | null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    itens: [
      {
        id: `${id.slice(0, 8)}-0000-4000-8000-000000000000`,
        tenantId: T1,
        reservaId: id,
        servicoId: "22222222-2222-4222-8222-222222222222",
        profissionalId: "33333333-3333-4333-8333-333333333333",
        inicio,
        fim: new Date(inicio.getTime() + 30 * 60_000),
        duracaoMin: 30,
        valorCentavos: 5000,
        ordem: 0,
        escolhas: [],
        createdAt: new Date("2026-01-01T00:00:00Z")
      }
    ]
  };
}

/** uuid v4 válido e ordenável pelo número. */
function idDe(n: number): string {
  return `${String(n).padStart(8, "0")}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.servico.findFirst.mockResolvedValue({ nome: "Corte" });
  prismaMock.profissional.findFirst.mockResolvedValue({ nome: "Zé" });
  prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null);
  prismaMock.anotacaoCliente.groupBy.mockResolvedValue([]);
  prismaMock.anotacaoCliente.findMany.mockResolvedValue([]);
});

describe("consultaClientes — o SQL leva o tenant certo (INVARIANTE 1)", () => {
  it("lista: `tenantId` da entrada no JOIN do item e no WHERE da reserva, sem filtro de chave", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 1 });

    const sql = sqlDaChamada();
    expect(sql.text).toMatch(/i\."tenantId" = \$\d+/);
    expect(sql.text).toMatch(/r\."tenantId" = \$\d+/);
    // 0048: o vínculo também, no ON do LEFT JOIN.
    expect(sql.text).toMatch(/v\."tenantId" = \$\d+/);
    // 0048: 3 ocorrências — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE); nenhum outro tenant.
    expect(sql.values.filter((v) => v === T1)).toHaveLength(3);
    expect(sql.text).not.toContain(`r."consumidorEmail" =`);
    expect(sql.text).not.toContain(`WHERE "grupoTipo" =`);
    expect(sql.text).not.toMatch(/agendamento_consumidores|agendamento_sessoes_consumidor/);
    // `agora` sempre convertido para UTC (A1), nunca comparado cru.
    expect(sql.text).toContain("::timestamptz AT TIME ZONE 'UTC'");
    // Página 1: lê um a mais, a partir do zero.
    expect(sql.values.slice(-2)).toEqual([ITENS_POR_PAGINA_CLIENTES + 1, 0]);
  });

  it("detalhe por e-mail: um AND a mais, com o e-mail por parâmetro", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await expect(
      new ConsultarClienteService(prisma, relogio, obterConfig).execute({
        tenantId: T1,
        chave: { tipo: "email", email: "ana@exemplo.com" },
        pagina: 1
      })
    ).rejects.toMatchObject({ statusCode: 404, code: "CLIENTE_NAO_ENCONTRADO" });

    const sql = sqlDaChamada();
    // 0048: o pré-filtro das chaves do grupo no CTE (sem vínculo, só a própria chave) e o grupo fora dele.
    expect(sql.text).toMatch(/AND \(r\."consumidorEmail" = \$\d+\)/);
    expect(sql.text).toMatch(/WHERE "grupoTipo" = \$\d+ AND "grupoValor" = \$\d+\s+GROUP BY "grupoTipo", "grupoValor"/);
    expect(sql.values).toContain("ana@exemplo.com");
    // 0048: 3 ocorrências do tenant — o item (JOIN), o vínculo (LEFT JOIN) e a reserva (WHERE).
    expect(sql.values.filter((v) => v === T1)).toHaveLength(3);
  });

  it("detalhe por telefone: só as reservas SEM e-mail daquele telefone (P1)", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await expect(
      new ConsultarClienteService(prisma, relogio, obterConfig).execute({
        tenantId: T1,
        chave: { tipo: "telefone", telefone: "+5521999990000" },
        pagina: 1
      })
    ).rejects.toMatchObject({ statusCode: 404 });

    const sql = sqlDaChamada();
    expect(sql.text).toMatch(/AND \(\(r\."consumidorEmail" IS NULL AND r\."consumidorTelefone" = \$\d+\)\)/);
    expect(sql.values).toContain("+5521999990000");
    // 0048: o grupo é o do telefone (o tipo vai como parâmetro).
    expect(sql.values).toContain("telefone");
  });
});

describe("ListarClientesService", () => {
  it("mapeia as linhas, conta pelo SQL e sinaliza `temMais` com a linha a mais", async () => {
    const linhas = Array.from({ length: ITENS_POR_PAGINA_CLIENTES + 1 }, (_, i) =>
      linha({ email: `c${i}@exemplo.com`, grupoValor: `c${i}@exemplo.com` })
    );
    prismaMock.$queryRaw.mockResolvedValue(linhas);

    const out = await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 2 });

    expect(out.itens).toHaveLength(ITENS_POR_PAGINA_CLIENTES);
    expect(out.temMais).toBe(true);
    expect(out.total).toBe(37);
    expect(out.itens[0]).toEqual({
      chave: { tipo: "email", email: "c0@exemplo.com" },
      nome: "Ana Souza",
      email: "c0@exemplo.com",
      telefone: "+5521999990000",
      realizadas: 3,
      proximas: 1,
      canceladas: 2,
      faltas: 1,
      ultimaVisita: "2026-10-15T14:20:00.000-03:00",
      proximaReserva: "2026-11-12T10:00:00.000-03:00",
      anotacoes: 0
    });
    // Página 2: desloca 20.
    expect(sqlDaChamada().values.slice(-2)).toEqual([ITENS_POR_PAGINA_CLIENTES + 1, ITENS_POR_PAGINA_CLIENTES]);
  });

  it("sem reserva nenhuma: lista vazia e total zero, sem segunda leitura", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    const out = await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 1 });
    expect(out).toEqual({ itens: [], total: 0, temMais: false });
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("página além do fim: relê a primeira linha só para o total (A5)", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([linha({ total: 37n })]);
    const out = await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 9 });
    expect(out).toEqual({ itens: [], total: 37, temMais: false });
    expect(sqlDaChamada(1).values.slice(-2)).toEqual([1, 0]);
    // 0048: 3 — item, vínculo e reserva.
    expect(sqlDaChamada(1).values.filter((v) => v === T1)).toHaveLength(3);
  });

  it("uma linha 'suja' (telefone fora de E.164, e-mail fora do formato) não derruba a lista (A2)", async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      linha({ email: null, grupoTipo: "telefone", grupoValor: "21 9999-0000", telefone: "21 9999-0000" }),
      linha({ email: "sem-arroba", grupoValor: "sem-arroba" })
    ]);
    const out = await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 1 });
    expect(out.itens.map((c) => c.chave)).toEqual([
      { tipo: "telefone", telefone: "21 9999-0000" },
      { tipo: "email", email: "sem-arroba" }
    ]);
  });
});

describe("mapearCliente", () => {
  it("cliente de telefone: e-mail nulo, chave pelo telefone; datas ausentes ficam nulas", () => {
    const c = mapearCliente(
      linha({
        email: null,
        grupoTipo: "telefone", grupoValor: "+5511988887777",
        telefone: "+5511988887777",
        ultimaVisita: null,
        proximaReserva: null,
        realizadas: 0n,
        proximas: 0n,
        canceladas: 4n
      }),
      TZ,
      0
    );
    expect(c).toMatchObject({
      chave: { tipo: "telefone", telefone: "+5511988887777" },
      email: null,
      ultimaVisita: null,
      proximaReserva: null,
      canceladas: 4
    });
  });
});

describe("ConsultarClienteService", () => {
  it("pede as reservas pelo tenant e pela chave, com os itens também presos ao tenant (G1)", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    prismaMock.reserva.findMany.mockResolvedValue([]);

    await new ConsultarClienteService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      chave: { tipo: "email", email: "ana@exemplo.com" },
      pagina: 1
    });

    const arg = prismaMock.reserva.findMany.mock.calls[0]![0];
    expect(arg.where).toEqual({
      tenantId: T1,
      status: { in: ["confirmada", "cancelada"] },
      consumidorNome: { not: null },
      consumidorTelefone: { not: null },
      itens: { some: { tenantId: T1 } },
      // 0048: as reservas do GRUPO (sem vínculo, só a chave), dentro de um `AND`.
      AND: [{ OR: [{ consumidorEmail: "ana@exemplo.com" }] }]
    });
    expect(arg.include).toEqual({ itens: { where: { tenantId: T1 } } });
  });

  it("chave de telefone: só reservas sem e-mail daquele telefone", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha({ email: null, grupoTipo: "telefone", grupoValor: "+5521999990000" })]);
    prismaMock.reserva.findMany.mockResolvedValue([]);

    await new ConsultarClienteService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      chave: { tipo: "telefone", telefone: "+5521999990000" },
      pagina: 1
    });

    expect(prismaMock.reserva.findMany.mock.calls[0]![0].where).toMatchObject({
      tenantId: T1,
      AND: [{ OR: [{ consumidorEmail: null, consumidorTelefone: "+5521999990000" }] }]
    });
  });

  it("404 sem linha no tenant (inclusive e-mail com reservas em outro estabelecimento) — nada mais é lido", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await expect(
      new ConsultarClienteService(prisma, relogio, obterConfig).execute({
        tenantId: T1,
        chave: { tipo: "email", email: "de-outro@exemplo.com" },
        pagina: 1
      })
    ).rejects.toMatchObject({ statusCode: 404, code: "CLIENTE_NAO_ENCONTRADO" });
    expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
  });

  it("ordena da mais tarde para a mais cedo pelo primeiro início, pagina de 20 e marca realizada/próxima", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    // 22 reservas, criadas em ordem diferente da do atendimento.
    const reservas = Array.from({ length: 22 }, (_, i) =>
      reserva(idDe(i), new Date(AGORA.getTime() + (i % 2 === 0 ? 1 : -1) * (i + 1) * 86_400_000).toISOString())
    );
    prismaMock.reserva.findMany.mockResolvedValue(reservas);
    const svc = new ConsultarClienteService(prisma, relogio, obterConfig);

    const p1 = await svc.execute({ tenantId: T1, chave: { tipo: "email", email: "ana@exemplo.com" }, pagina: 1 });
    expect(p1.reservas).toHaveLength(20);
    expect(p1.temMais).toBe(true);
    const inicios = p1.reservas.map((r) => Date.parse(r.itens[0]!.inicio));
    expect([...inicios].sort((a, b) => b - a)).toEqual(inicios);
    // A primeira é a mais distante no futuro (ainda não começou); a última da página, no passado (já começou).
    expect(p1.reservas[0]!.jaComecou).toBe(false);
    expect(p1.reservas[19]!.jaComecou).toBe(true);
    // Saída sem token nem tenant.
    expect(JSON.stringify(p1)).not.toMatch(/token-secreto|tenantId/);

    const p2 = await svc.execute({ tenantId: T1, chave: { tipo: "email", email: "ana@exemplo.com" }, pagina: 2 });
    expect(p2.reservas).toHaveLength(2);
    expect(p2.temMais).toBe(false);
  });

  it("reserva sem item do tenant (itens filtrados vazios) fica fora em vez de quebrar o contrato", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    const semItem = { ...reserva(idDe(1), "2026-11-01T12:00:00Z"), itens: [] };
    prismaMock.reserva.findMany.mockResolvedValue([semItem, reserva(idDe(2), "2026-11-02T12:00:00Z")]);

    const out = await new ConsultarClienteService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      chave: { tipo: "email", email: "ana@exemplo.com" },
      pagina: 1
    });
    expect(out.reservas.map((r) => r.id)).toEqual([idDe(2)]);
  });

  it("nomes de serviço e profissional lidos pelo tenant (montarReservaPainel)", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    prismaMock.reserva.findMany.mockResolvedValue([reserva(idDe(1), "2026-11-01T12:00:00Z")]);
    await new ConsultarClienteService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      chave: { tipo: "email", email: "ana@exemplo.com" },
      pagina: 1
    });
    expect(prismaMock.servico.findFirst.mock.calls[0]![0].where).toMatchObject({ tenantId: T1 });
    expect(prismaMock.profissional.findFirst.mock.calls[0]![0].where).toMatchObject({ tenantId: T1 });
  });
});

describe("Falta e busca (agendamento/0043) — SQL e mapeamento", () => {
  it("a régua da falta no CTE (marca no início atual ou depois) e os contadores sem as faltas", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 1 });

    const sql = sqlDaChamada();
    expect(sql.text).toContain(`(r."faltaEm" IS NOT NULL AND r."faltaEm" >= MIN(i.inicio)) AS "comFalta"`);
    expect(sql.text).toMatch(/AND NOT "comFalta"\) AS realizadas/);
    expect(sql.text).toMatch(/AND "comFalta"\) AS faltas/);
    expect(sql.text).toMatch(/AND NOT "comFalta"\) AS "ultimaVisita"/);
    // Sem busca, nenhum HAVING: a lista da 0042 fica igual.
    expect(sql.text).not.toContain("HAVING");
  });

  it("busca: HAVING sobre os grupos, termo e tenant só como PARÂMETROS (nunca no texto do SQL)", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await new ListarClientesService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      pagina: 1,
      busca: "João'; DROP TABLE x; --"
    });

    const sql = sqlDaChamada();
    // O CTE continua preso ao tenant nas três tabelas (0048: item, vínculo e reserva); a busca vem DEPOIS do
    // agrupamento.
    expect(sql.values.filter((v) => v === T1)).toHaveLength(3);
    const posGroup = sql.text.indexOf('GROUP BY "grupoTipo", "grupoValor"');
    expect(posGroup).toBeGreaterThan(0);
    const posHaving = sql.text.indexOf("HAVING bool_or(");
    expect(posHaving).toBeGreaterThan(posGroup);
    expect(sql.text).not.toContain("DROP TABLE");
    expect(sql.text).not.toContain("joao");
    expect(sql.values).toContain("%joao'; drop table x; --%");
    expect(sql.values).toContain(ACENTUADAS);
    expect(sql.values).toContain(SEM_ACENTO);
    // Termo com letras não procura telefone.
    expect(sql.text).not.toContain("regexp_replace");
  });

  it("busca de telefone: o predicado dos dígitos entra; a releitura do total além do fim também filtra", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await new ListarClientesService(prisma, relogio, obterConfig).execute({ tenantId: T1, pagina: 3, busca: "(21) 99999" });

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    for (const n of [0, 1]) {
      const sql = sqlDaChamada(n);
      expect(sql.text).toContain("regexp_replace(telefone, '[^0-9]', '', 'g') LIKE");
      expect(sql.values).toContain("%2199999%");
    }
  });

  it("padroesDaBusca: sem acento e minúsculo no nome, curingas escapados, telefone só em termo de telefone", () => {
    expect(padroesDaBusca("JOÃO")).toEqual({ nome: "%joao%", email: "%joão%", digitos: null });
    expect(padroesDaBusca("50%_a!b")).toMatchObject({ nome: "%50!%!_a!!b%", email: "%50!%!_a!!b%" });
    expect(padroesDaBusca("+55 (21) 9999-0000").digitos).toBe("%552199990000%");
    expect(padroesDaBusca("21").digitos).toBeNull();
    expect(padroesDaBusca("ana 2024").digitos).toBeNull();
    expect(padroesDaBusca("Zé").nome).toBe("%ze%");
  });

  it("as letras acentuadas e as sem acento andam posição a posição (o `translate` troca por posição)", () => {
    expect([...ACENTUADAS]).toHaveLength([...SEM_ACENTO].length);
    expect(SEM_ACENTO).toMatch(/^[a-z]+$/);
  });

  it("mapearCliente leva as faltas", () => {
    expect(mapearCliente(linha({ faltas: 2n }), TZ, 0).faltas).toBe(2);
  });

  it("detalhe: reserva com falta sai com `falta: true`; marca anterior ao início atual (reagendada) não conta", async () => {
    prismaMock.$queryRaw.mockResolvedValue([linha()]);
    const comFalta = { ...reserva(idDe(1), "2026-11-09T13:00:00Z"), faltaEm: new Date("2026-11-09T13:20:00Z") };
    const velha = { ...reserva(idDe(2), "2026-11-10T12:00:00Z"), faltaEm: new Date("2026-11-08T13:20:00Z") };
    const cancelada = {
      ...reserva(idDe(3), "2026-11-08T13:00:00Z", "cancelada"),
      faltaEm: new Date("2026-11-08T13:20:00Z")
    };
    prismaMock.reserva.findMany.mockResolvedValue([comFalta, velha, cancelada]);

    const out = await new ConsultarClienteService(prisma, relogio, obterConfig).execute({
      tenantId: T1,
      chave: { tipo: "email", email: "ana@exemplo.com" },
      pagina: 1
    });
    const porId = Object.fromEntries(out.reservas.map((r) => [r.id, r.falta]));
    expect(porId[idDe(1)]).toBe(true);
    expect(porId[idDe(2)]).toBe(false);
    expect(porId[idDe(3)]).toBe(false);
    expect(JSON.stringify(out)).not.toContain("faltaEm");
  });
});
