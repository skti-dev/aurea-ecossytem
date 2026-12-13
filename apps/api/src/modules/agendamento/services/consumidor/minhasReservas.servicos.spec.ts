import "reflect-metadata";
import { describe, it, expect } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { MAX_RESERVAS_LIDAS_CONSUMIDOR, ReservaResumida } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { ObterConfigService } from "../config/ObterConfigService";
import { criarPrismaReservasFake } from "./prismaReservasFake";
import { ListarMinhasReservasService } from "./ListarMinhasReservasService";
import { AbrirMinhaReservaService } from "./AbrirMinhaReservaService";

/**
 * "Minhas reservas" (agendamento/0024) — regras dos serviços de listar e abrir, com um Prisma falso
 * que FILTRA de verdade. A cadeia HTTP (sessão, portão, `no-store`, 401/402) está em
 * `minhasReservas.http.spec.ts`.
 */

const T1 = "tenant-1";
const T2 = "tenant-2";
const EMAIL = "ana@exemplo.com";
const AGORA = new Date("2026-09-24T15:00:00Z");
const DIA = 24 * 60 * 60 * 1000;
const em = (dias: number) => new Date(AGORA.getTime() + dias * DIA);

function montar() {
  const f = criarPrismaReservasFake();
  f.servicos.push(
    { id: "srv-corte", tenantId: T1, nome: "Corte" },
    { id: "srv-barba", tenantId: T1, nome: "Barba" },
    // Mesmo id em outro tenant: o nome nunca pode vir daqui.
    { id: "srv-corte", tenantId: T2, nome: "Corte do OUTRO" }
  );
  f.profissionais.push(
    { id: "pro-ze", tenantId: T1, nome: "Zé" },
    { id: "pro-lu", tenantId: T1, nome: "Lu" },
    { id: "pro-ze", tenantId: T2, nome: "Zé do OUTRO" }
  );
  const prisma = f.prisma as unknown as PrismaClient;
  const relogio = { agora: () => AGORA };
  const config = { execute: async () => ({ timezone: "America/Sao_Paulo" }) } as unknown as ObterConfigService;
  const listar = new ListarMinhasReservasService(prisma, relogio, config);
  const abrir = new AbrirMinhaReservaService(prisma, relogio);
  const lista = (secao: "proximas" | "anteriores", pagina = 1, porPagina = 20, tenantId = T1, email = EMAIL) =>
    listar.execute({ tenantId, email, secao, pagina, porPagina });
  return { ...f, listar, abrir, lista };
}

describe("ListarMinhasReservasService (0024, D2)", () => {
  it("só as reservas do tenant E do e-mail — e toda leitura leva os dois (invariante 1)", async () => {
    const s = montar();
    const minha = s.reserva({ tenantId: T1, email: EMAIL, base: em(2) });
    s.reserva({ tenantId: T2, email: EMAIL, base: em(3) }); // mesmo e-mail, outro estabelecimento
    s.reserva({ tenantId: T1, email: "outra@exemplo.com", base: em(4) }); // outro e-mail, mesmo tenant

    const r = await s.lista("proximas");
    expect(r.itens.map((i) => i.id)).toEqual([minha.id]);
    for (const w of s.wheres) {
      expect(w).toMatchObject({ tenantId: T1, consumidorEmail: EMAIL });
    }
    // 0029: o pagamento de cada item é lido por `{ reservaId, tenantId }`.
    for (const w of s.wheresPagamento) expect(w).toEqual({ reservaId: minha.id, tenantId: T1 });
  });

  it("hold nunca aparece; cancelada aparece com o status", async () => {
    const s = montar();
    s.reserva({ tenantId: T1, email: EMAIL, status: "hold", base: em(1) });
    const cancelada = s.reserva({ tenantId: T1, email: EMAIL, status: "cancelada", base: em(2) });
    const r = await s.lista("proximas");
    expect(r.itens).toHaveLength(1);
    expect(r.itens[0]).toMatchObject({ id: cancelada.id, status: "cancelada" });
  });

  it("Próximas: ainda não terminou (em andamento conta), da mais cedo para a mais tarde", async () => {
    const s = montar();
    const depois = s.reserva({ tenantId: T1, email: EMAIL, base: em(5) });
    const antes = s.reserva({ tenantId: T1, email: EMAIL, base: em(1) });
    // Começou há 30 min e termina daqui a 30: é "próxima", não "anterior".
    const andamento = s.reserva({
      tenantId: T1,
      email: EMAIL,
      base: new Date(AGORA.getTime() - 30 * 60_000)
    });
    s.reserva({ tenantId: T1, email: EMAIL, base: em(-2) }); // terminada

    const r = await s.lista("proximas");
    expect(r.itens.map((i) => i.id)).toEqual([andamento.id, antes.id, depois.id]);
    expect((await s.lista("anteriores")).itens.map((i) => i.id)).not.toContain(andamento.id);
  });

  it("Anteriores: todas terminadas, da mais recente para a mais antiga, até 12 meses", async () => {
    const s = montar();
    const ontem = s.reserva({ tenantId: T1, email: EMAIL, base: em(-1) });
    const mesPassado = s.reserva({ tenantId: T1, email: EMAIL, base: em(-30) });
    const onzeMeses = s.reserva({ tenantId: T1, email: EMAIL, base: em(-330) });
    s.reserva({ tenantId: T1, email: EMAIL, base: em(-370) }); // fora do recorte

    const r = await s.lista("anteriores");
    expect(r.itens.map((i) => i.id)).toEqual([ontem.id, mesPassado.id, onzeMeses.id]);
  });

  it("carrinho: início do item mais cedo, fim do mais tarde, serviços na ordem, profissionais sem repetição, valor somado", async () => {
    const s = montar();
    const r0 = s.reserva({
      tenantId: T1,
      email: EMAIL,
      base: em(3),
      // Montado fora de ordem cronológica: o 2º item do carrinho acontece antes do 1º.
      itens: [
        { inicioMin: 60, duracaoMin: 30, servicoId: "srv-barba", profissionalId: "pro-ze", valor: 3000 },
        { inicioMin: 0, duracaoMin: 60, servicoId: "srv-corte", profissionalId: "pro-ze", valor: 5000 },
        { inicioMin: 90, duracaoMin: 30, servicoId: "srv-corte", profissionalId: "pro-lu", valor: 5000 }
      ]
    });
    const [item] = (await s.lista("proximas")).itens;
    expect(item).toEqual({
      id: r0.id,
      status: "confirmada",
      // 15:00Z = 12:00 em São Paulo, com o offset do fuso do estabelecimento.
      inicio: "2026-09-27T12:00:00.000-03:00",
      fim: "2026-09-27T14:00:00.000-03:00",
      servicos: ["Barba", "Corte", "Corte"],
      profissionais: ["Zé", "Lu"],
      valorTotalCentavos: 13000,
      // 0029: pagamento online (nenhum aqui); nunca carrega id do Stripe.
      pagamento: null
    });
  });

  it("exposição mínima: chaves exatas, nada de token, nome, telefone ou e-mail", async () => {
    const s = montar();
    const r0 = s.reserva({ tenantId: T1, email: EMAIL, base: em(1) });
    const r = await s.lista("proximas");
    expect(Object.keys(r).sort()).toEqual(["itens", "temMais"]);
    expect(Object.keys(r.itens[0]!).sort()).toEqual(
      ["fim", "id", "inicio", "pagamento", "profissionais", "servicos", "status", "valorTotalCentavos"].sort()
    );
    const json = JSON.stringify(r);
    for (const segredo of [r0.token, "Ana Souza", "+5511999998888", EMAIL, T1]) {
      expect(json).not.toContain(segredo);
    }
    expect(ReservaResumida.safeParse(r.itens[0]).success).toBe(true);
  });

  // 0052 (#123): a escolha congelada no texto do serviço, sem a observação.
  describe("a escolha em servicos (0052, #123)", () => {
    const LOIRO = { tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 4000, acrescimoMin: 30, observacao: "bem clarinho" }] };

    it("mostra a escolha e NÃO a observação (nem o texto nem as aspas)", async () => {
      const s = montar();
      s.reserva({
        tenantId: T1,
        email: EMAIL,
        base: em(1),
        itens: [
          { inicioMin: 0, duracaoMin: 60, servicoId: "srv-corte", escolhas: [LOIRO] },
          { inicioMin: 60, duracaoMin: 30, servicoId: "srv-barba" }
        ]
      });
      const [item] = (await s.lista("proximas")).itens;
      expect(item!.servicos).toEqual(["Corte (Cor: Loiro)", "Barba"]);
      const json = JSON.stringify(item);
      expect(json).not.toContain("bem clarinho");
      expect(json).not.toContain("“");
      expect(json).not.toContain("”");
      expect(ReservaResumida.safeParse(item).success).toBe(true);
    });

    it("serviço apagado com escolha ⇒ \"\" (não \" (Cor: Loiro)\")", async () => {
      const s = montar();
      s.reserva({ tenantId: T1, email: EMAIL, base: em(1), itens: [{ inicioMin: 0, duracaoMin: 60, servicoId: "srv-apagado", escolhas: [LOIRO] }] });
      const [item] = (await s.lista("proximas")).itens;
      expect(item!.servicos).toEqual([""]);
    });

    it("JSON torto (nome com quebra de linha, forma errada) ⇒ só o nome do serviço", async () => {
      const s = montar();
      s.reserva({
        tenantId: T1,
        email: EMAIL,
        base: em(1),
        itens: [
          { inicioMin: 0, duracaoMin: 30, servicoId: "srv-corte", escolhas: [{ tipo: "Cor\nBcc: x", opcoes: [{ nome: "Loiro", acrescimoCentavos: 0, acrescimoMin: 0 }] }] },
          { inicioMin: 30, duracaoMin: 30, servicoId: "srv-barba", escolhas: { qualquer: "coisa" } }
        ]
      });
      const [item] = (await s.lista("proximas")).itens;
      expect(item!.servicos).toEqual(["Corte", "Barba"]);
    });
  });

  it("nomes só do próprio tenant, em duas consultas (sem N+1)", async () => {
    const s = montar();
    for (let i = 0; i < 5; i++) s.reserva({ tenantId: T1, email: EMAIL, base: em(i + 1) });
    const r = await s.lista("proximas");
    expect(r.itens.every((i) => i.servicos[0] === "Corte" && i.profissionais[0] === "Zé")).toBe(true);
    expect(s.chamadas.filter((c) => c === "servico.findMany")).toHaveLength(1);
    expect(s.chamadas.filter((c) => c === "profissional.findMany")).toHaveLength(1);
  });

  it("paginação e temMais, com desempate estável", async () => {
    const s = montar();
    // Três no MESMO instante: só o `id` desempata.
    const mesmos = [0, 1, 2].map(() => s.reserva({ tenantId: T1, email: EMAIL, base: em(1) }));
    for (let i = 0; i < 3; i++) s.reserva({ tenantId: T1, email: EMAIL, base: em(i + 2) });

    const p1 = await s.lista("proximas", 1, 4);
    const p2 = await s.lista("proximas", 2, 4);
    expect(p1.itens).toHaveLength(4);
    expect(p1.temMais).toBe(true);
    expect(p2.itens).toHaveLength(2);
    expect(p2.temMais).toBe(false);
    const ids = [...p1.itens, ...p2.itens].map((i) => i.id);
    expect(new Set(ids).size).toBe(6);
    expect(ids.slice(0, 3)).toEqual(mesmos.map((m) => m.id).sort());
    expect((await s.lista("proximas", 3, 4)).itens).toEqual([]);
  });

  it("teto de leitura por seção; inundação de canceladas não esconde as confirmadas (S5/S7)", async () => {
    const s = montar();
    const real = s.reserva({
      tenantId: T1,
      email: EMAIL,
      base: em(10),
      criadaEm: new Date(Date.UTC(2025, 0, 1)) // a mais antiga de todas
    });
    // Um anônimo cria e cancela 250 reservas com o e-mail da vítima, todas mais novas.
    for (let i = 0; i < 250; i++) {
      s.reserva({ tenantId: T1, email: EMAIL, status: "cancelada", base: em(1 + i / 100) });
    }

    const r = await s.lista("proximas", 1, 50);
    const todas = [...r.itens];
    for (let p = 2; p <= 10; p++) todas.push(...(await s.lista("proximas", p, 50)).itens);
    expect(todas.map((i) => i.id)).toContain(real.id);
    expect(todas).toHaveLength(MAX_RESERVAS_LIDAS_CONSUMIDOR);
  });

  it("confirmadas preenchendo o teto não fazem a segunda leitura", async () => {
    const s = montar();
    for (let i = 0; i < MAX_RESERVAS_LIDAS_CONSUMIDOR; i++) {
      s.reserva({ tenantId: T1, email: EMAIL, base: em(1 + i / 100) });
    }
    s.chamadas.length = 0;
    await s.lista("proximas");
    expect(s.chamadas.filter((c) => c === "reserva.findMany")).toHaveLength(1);
  });

  it("sem reservas: lista vazia, sem consultar nomes", async () => {
    const s = montar();
    expect(await s.lista("proximas")).toEqual({ itens: [], temMais: false });
    expect(s.chamadas).not.toContain("servico.findMany");
  });
});

describe("AbrirMinhaReservaService (0024, D3)", () => {
  async function erro(p: Promise<unknown>) {
    const e = await p.then(
      () => null,
      (x: unknown) => x
    );
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ statusCode: 404, code: "RESERVA_NOT_FOUND", message: "Reserva não encontrada." });
  }

  it("devolve só o token da própria reserva (futura, passada recente, cancelada)", async () => {
    const s = montar();
    for (const r of [
      s.reserva({ tenantId: T1, email: EMAIL, base: em(3) }),
      s.reserva({ tenantId: T1, email: EMAIL, base: em(-40) }),
      s.reserva({ tenantId: T1, email: EMAIL, status: "cancelada", base: em(2) })
    ]) {
      expect(await s.abrir.execute({ tenantId: T1, email: EMAIL, reservaId: r.id })).toEqual({
        token: r.token
      });
    }
    for (const w of s.wheres) expect(w).toMatchObject({ tenantId: T1, consumidorEmail: EMAIL });
  });

  it("o MESMO 404 para outro tenant, outro e-mail, hold, fora do recorte e inexistente", async () => {
    const s = montar();
    const deOutroTenant = s.reserva({ tenantId: T2, email: EMAIL, base: em(3) });
    const deOutroEmail = s.reserva({ tenantId: T1, email: "outra@exemplo.com", base: em(3) });
    const hold = s.reserva({ tenantId: T1, email: EMAIL, status: "hold", base: em(3) });
    const antiga = s.reserva({ tenantId: T1, email: EMAIL, base: em(-400) });
    for (const id of [deOutroTenant.id, deOutroEmail.id, hold.id, antiga.id, "00000000-0000-4000-8000-000000000000"]) {
      await erro(s.abrir.execute({ tenantId: T1, email: EMAIL, reservaId: id }));
    }
  });
});
