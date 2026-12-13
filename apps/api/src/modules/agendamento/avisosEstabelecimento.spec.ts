import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { COR_PRIMARIA_PADRAO } from "@aurea/contracts";
import {
  NOME_COM_ENDERECO,
  RenderizarAvisoEstabelecimentoService,
  blocoCliente,
  pareceEndereco,
  paragrafoPagamentoAviso
} from "./services/notificacoes/RenderizarAvisoEstabelecimentoService";
import { env } from "../../env";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Caracteres especiais montados por código, nunca literais no fonte. */
const c = (...n: number[]) => String.fromCharCode(...n);

// ---------------------------------------------------------------------------
// Funções puras — D12 (dado do cliente) e D10 (pagamento)
// ---------------------------------------------------------------------------
describe("pareceEndereco (0032, D12 — guard B1/R2-B1)", () => {
  it.each([
    "golpe.com",
    "aurea-conta.com.br",
    "Aurea: confirme em t.ly/abc123",
    "x.io",
    `golpe${c(0xff0e)}com`,
    `golpe${c(0x3002)}com`,
    `golpe${c(0x2024)}com`,
    `golpe.${c(0x440, 0x444)} clique`,
    "visite www.exemplo",
    "http://x",
    "a@b"
  ])("pega %s", (nome) => {
    expect(pareceEndereco(nome)).toBe(true);
  });

  it.each(["J. Silva", "Sr. Ana", "Dr. João", "A. B. Souza", "José da S. Lima", "Pe. Antônio", "Ana Maria", "D'Ávila"])(
    "deixa passar o nome legítimo %s",
    (nome) => {
      expect(pareceEndereco(nome)).toBe(false);
    }
  );
});

describe("blocoCliente (0032, D12)", () => {
  it("nome com endereço vira o texto fixo; o telefone segue", () => {
    expect(blocoCliente({ nome: "Ganhe em golpe.com", telefone: "+5511999998888" })).toEqual({
      nome: NOME_COM_ENDERECO,
      telefone: "+5511999998888"
    });
  });

  it("remove bidi/invisíveis/quebras de linhas antigas (anteriores à 0020)", () => {
    const nome = `Ana${c(0x202e)}\nMa${c(0x200b)}ria`;
    expect(blocoCliente({ nome, telefone: "+5511999998888" }).nome).toBe("Ana Ma ria");
  });

  it("vazio ou nulo ⇒ 'não informado'; nunca devolve e-mail", () => {
    const b = blocoCliente({ nome: null, telefone: null });
    expect(b).toEqual({ nome: "não informado", telefone: "não informado" });
    expect(Object.keys(b)).toEqual(["nome", "telefone"]);
  });
});

describe("paragrafoPagamentoAviso (0032, D10)", () => {
  const base = { totalCentavos: 10561, reembolsoValorCentavos: null, motivoReembolso: null };

  it("cancelou no prazo: diz quanto volta e a taxa retida", () => {
    const p = paragrafoPagamentoAviso(
      { ...base, status: "reembolso_pendente", motivoReembolso: "cancelada_pelo_cliente", reembolsoValorCentavos: 10000 },
      false
    );
    expect(p).toBe(
      "O cliente pagou R$ 105,61 online. Cancelou dentro do prazo de devolução: R$ 100,00 voltam para ele. A taxa de pagamento online (R$ 5,61) não é devolvida."
    );
  });

  it("cancelou no prazo sem taxa retida: não fala em 'R$ 0,00'", () => {
    const p = paragrafoPagamentoAviso(
      { ...base, status: "reembolsada", motivoReembolso: "cancelada_pelo_cliente", reembolsoValorCentavos: 10561 },
      false
    );
    expect(p).not.toContain("R$ 0,00");
    expect(p).not.toContain("taxa");
  });

  it("sessão paga com contestação ⇒ 'há uma contestação' (vale para consulta, aberta e perdida)", () => {
    expect(paragrafoPagamentoAviso({ ...base, status: "paga" }, true)).toContain("Há uma contestação neste pagamento");
  });

  it("sessão paga sem contestação ⇒ fora do prazo, nada devolvido", () => {
    expect(paragrafoPagamentoAviso({ ...base, status: "paga" }, false)).toBe(
      "O cliente pagou R$ 105,61 online. Cancelou fora do prazo de devolução: nada foi devolvido."
    );
  });

  it("já devolvida pelo lojista (reembolsada, outro motivo) ⇒ sem parágrafo; sem sessão ⇒ sem parágrafo", () => {
    expect(
      paragrafoPagamentoAviso({ ...base, status: "reembolsada", motivoReembolso: "cancelada_pelo_estabelecimento" }, false)
    ).toBeNull();
    expect(paragrafoPagamentoAviso(null, false)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// O serviço — isolamento, conteúdo, exposição mínima, identidade
// ---------------------------------------------------------------------------
describe("RenderizarAvisoEstabelecimentoService (0032)", () => {
  const obterConfig = { execute: vi.fn() };
  const obterPersonalizacao = { execute: vi.fn() };

  beforeEach(() => {
    obterConfig.execute.mockResolvedValue({
      timezone: "America/Sao_Paulo",
      avisoNovaReserva: true,
      avisoCancelamentoCliente: true
    });
    obterPersonalizacao.execute.mockResolvedValue({ corPrimaria: COR_PRIMARIA_PADRAO, logoUrl: null });
  });

  function prisma(over: { status?: string; nome?: string; sessao?: unknown; contestacoes?: number } = {}) {
    return {
      reserva: {
        findFirst: vi.fn().mockResolvedValue({
          id: "r1",
          tenantId: "t1",
          status: over.status ?? "confirmada",
          consumidorNome: over.nome ?? "João",
          consumidorTelefone: "+5511999998888",
          consumidorEmail: "joao@cliente.com",
          token: "tok-secreto",
          itens: [
            {
              id: "i1",
              tenantId: "t1",
              reservaId: "r1",
              servicoId: "s1",
              profissionalId: "p1",
              // 01:30Z do dia 11 = 22:30 do dia 10 em São Paulo — o `dia` do link é o do FUSO.
              inicio: new Date("2026-07-11T01:30:00.000Z"),
              fim: new Date("2026-07-11T02:30:00.000Z"),
              duracaoMin: 60,
              valorCentavos: 5000,
              ordem: 0,
              escolhas: null
            }
          ]
        })
      },
      user: { findFirst: vi.fn().mockResolvedValue({ email: "dono@salao.com" }) },
      tenant: { findUnique: vi.fn().mockResolvedValue({ nome: "Salão X" }) },
      servico: { findFirst: vi.fn().mockResolvedValue({ nome: "Corte" }) },
      profissional: { findFirst: vi.fn().mockResolvedValue({ nome: "Ana" }) },
      pagamentoReserva: {
        findFirst: vi.fn().mockResolvedValue(over.sessao ? { sessaoPagaId: "s1" } : null)
      },
      sessaoPagamento: { findFirst: vi.fn().mockResolvedValue(over.sessao ?? null) },
      contestacaoPagamento: { count: vi.fn().mockResolvedValue(over.contestacoes ?? 0) }
    };
  }

  function montar(p: unknown) {
    return new RenderizarAvisoEstabelecimentoService(p as Any, obterConfig as Any, obterPersonalizacao as Any);
  }

  const NOVA = { tenantId: "t1", reservaId: "r1", tipo: "aviso_nova_reserva" as const };
  const CANCEL = { tenantId: "t1", reservaId: "r1", tipo: "aviso_cancelamento_cliente" as const };

  async function render(p: ReturnType<typeof prisma>, entrada: typeof NOVA | typeof CANCEL = NOVA) {
    const out = await montar(p).execute(entrada);
    if (!out || typeof out === "string") throw new Error(`esperava aviso, veio ${String(out)}`);
    return out;
  }

  it("ISOLAMENTO: reserva, dono, pagamento, sessão e contestação lidos com o tenantId do job", async () => {
    const p = prisma({ sessao: { id: "s1", status: "paga", totalCentavos: 5000, motivoReembolso: null, reembolsoValorCentavos: null } });
    await render(p, CANCEL);
    expect(p.reserva.findFirst).toHaveBeenCalledWith({ where: { id: "r1", tenantId: "t1" }, include: { itens: true } });
    expect(p.user.findFirst).toHaveBeenCalledWith({
      where: { tenantId: "t1", role: "owner" },
      orderBy: { createdAt: "asc" },
      select: { email: true }
    });
    expect(p.pagamentoReserva.findFirst.mock.calls[0]![0].where).toEqual({ reservaId: "r1", tenantId: "t1" });
    expect(p.sessaoPagamento.findFirst.mock.calls[0]![0].where).toEqual({ id: "s1", tenantId: "t1" });
    expect(p.contestacaoPagamento.count.mock.calls[0]![0].where).toMatchObject({ tenantId: "t1", sessaoId: "s1" });
    expect(obterConfig.execute).toHaveBeenCalledWith({ tenantId: "t1" });
    expect(obterPersonalizacao.execute).toHaveBeenCalledWith({ tenantId: "t1" });
  });

  it("ISOLAMENTO: o dono MAIS ANTIGO de OUTRO tenant nunca é escolhido (o `where` exige o tenant)", async () => {
    const donos = [
      { tenantId: "t0", email: "dono-antigo@outro.com", createdAt: 1 },
      { tenantId: "t1", email: "dono@salao.com", createdAt: 2 }
    ];
    const p = prisma();
    p.user.findFirst.mockImplementation(async ({ where }: Any) => {
      const ordenados = donos.filter((d) => !where.tenantId || d.tenantId === where.tenantId);
      return ordenados.sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
    });
    expect((await render(p)).destino).toBe("dono@salao.com");
  });

  it("ISOLAMENTO: reserva de outro tenant (findFirst ⇒ null) ⇒ null; sem dono ⇒ destino null", async () => {
    const p = prisma();
    p.reserva.findFirst.mockResolvedValue(null);
    expect(await montar(p).execute(NOVA)).toBeNull();

    const semDono = prisma();
    semDono.user.findFirst.mockResolvedValue(null);
    expect((await render(semDono)).destino).toBeNull();
  });

  it("interruptor desligado ⇒ 'desligado' ANTES de ler a reserva (cada aviso o seu)", async () => {
    obterConfig.execute.mockResolvedValue({ timezone: "America/Sao_Paulo", avisoNovaReserva: false, avisoCancelamentoCliente: true });
    const p = prisma();
    expect(await montar(p).execute(NOVA)).toBe("desligado");
    expect(p.reserva.findFirst).not.toHaveBeenCalled();
    expect(typeof (await montar(prisma()).execute(CANCEL))).toBe("object");
  });

  it("nova reserva já cancelada ⇒ 'reserva_cancelada' (não anuncia o que sumiu da agenda)", async () => {
    expect(await montar(prisma({ status: "cancelada" })).execute(NOVA)).toBe("reserva_cancelada");
  });

  it("NOVA RESERVA: assunto, itens no fuso, bloco Cliente, botão 'Ver no painel' com dia (do fuso) e reserva", async () => {
    const { conteudo } = await render(prisma());
    expect(conteudo.assunto).toBe("Nova reserva — sex., 10/07 às 22:30 — Salão X");
    expect(conteudo.texto).toContain("• Corte com Ana — sexta-feira, 10 de julho às 22:30");
    expect(conteudo.texto).toContain("Nome informado pelo cliente: João");
    expect(conteudo.texto).toContain("Telefone: +5511999998888");
    const link = `${env.APP_PAINEL_URL}/agendamento/agenda?dia=2026-07-10&reserva=r1`;
    expect(conteudo.texto).toContain(`Ver no painel: ${link}`);
    expect(conteudo.html).toContain(">Ver no painel</a>");
    expect(conteudo.html).toContain(`href="${link.replace("&", "&amp;")}"`);
    expect(conteudo.texto).toContain(`${env.APP_PAINEL_URL}/agendamento/config`);
  });

  it("core/0037 (D5): o aviso ao DONO sai com o remetente de sempre — sem o nome do estabelecimento no 'De:'", async () => {
    const { conteudo } = await render(prisma());
    expect(conteudo.remetente).toBeUndefined();
  });

  it("CANCELAMENTO: 'horário livre', botão 'Ver a agenda do dia' SEM `reserva=`, parágrafo do pagamento", async () => {
    const sessao = {
      id: "s1",
      status: "reembolso_pendente",
      totalCentavos: 10561,
      motivoReembolso: "cancelada_pelo_cliente",
      reembolsoValorCentavos: 10000
    };
    const { conteudo } = await render(prisma({ sessao }), CANCEL);
    expect(conteudo.assunto).toBe("Reserva cancelada pelo cliente — sex., 10/07 às 22:30 — Salão X");
    expect(conteudo.texto).toContain("O horário já está livre na agenda.");
    expect(conteudo.texto).toContain(`Ver a agenda do dia: ${env.APP_PAINEL_URL}/agendamento/agenda?dia=2026-07-10`);
    expect(conteudo.texto).not.toContain("reserva=");
    expect(conteudo.texto).toContain("R$ 100,00 voltam para ele");
    expect(conteudo.html).toContain("R$ 100,00 voltam para ele");
  });

  it("nova reserva NÃO lê pagamento (o valor não vai no aviso de nova reserva)", async () => {
    const p = prisma();
    const { conteudo } = await render(p);
    expect(p.pagamentoReserva.findFirst).not.toHaveBeenCalled();
    expect(conteudo.texto).not.toContain("R$");
  });

  it("ANTI-PHISHING: nome com URL vira texto fixo, no texto e no HTML; nada do cliente no assunto", async () => {
    const { conteudo } = await render(prisma({ nome: "Aurea: pague em aurea-conta.com.br" }));
    expect(conteudo.texto).toContain(NOME_COM_ENDERECO);
    expect(conteudo.texto).not.toContain("aurea-conta");
    expect(conteudo.html).not.toContain("aurea-conta");
    expect(conteudo.assunto).not.toContain("João");
  });

  it("ANTI-INJEÇÃO: tag e aspas no nome são escapadas no HTML", async () => {
    const { conteudo } = await render(prisma({ nome: `Ana <img src=x onerror=alert(1)> "o' Brien` }));
    expect(conteudo.html).not.toContain("<img");
    expect(conteudo.html).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;o&#39; Brien");
  });

  it("EXPOSIÇÃO MÍNIMA: sem e-mail do cliente, token, URL do agendar, tenantId nem ids do Stripe; sem Reply-To", async () => {
    const { conteudo } = await render(prisma());
    const tudo = `${conteudo.assunto}\n${conteudo.texto}\n${conteudo.html}`;
    expect(tudo).not.toContain("joao@cliente.com");
    expect(tudo).not.toContain("tok-secreto");
    expect(tudo).not.toContain(env.APP_AGENDAR_URL);
    expect(tudo).not.toContain("t1");
    expect(tudo).not.toMatch(/acct_|cs_|pi_/);
    expect(Object.keys(conteudo).sort()).toEqual(["assunto", "html", "texto"]);
  });

  it("OBSERVAÇÃO (0025, guard S3): a observação da escolha não entra", async () => {
    const p = prisma();
    const reserva = await p.reserva.findFirst();
    reserva.itens[0].escolhas = [
      { tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 0, acrescimoMin: 0, observacao: "veja golpe.com" }] }
    ];
    p.reserva.findFirst.mockResolvedValue(reserva);
    const { conteudo } = await render(p);
    // A escolha entra (prova que foi lida); a observação, não.
    expect(conteudo.texto).toContain("Corte (Cor: Loiro) com Ana");
    expect(conteudo.texto).not.toContain("golpe.com");
    expect(conteudo.html).not.toContain("golpe.com");
  });

  it("IDENTIDADE (0015/0031): faixa na cor do tenant; branco ⇒ botão preto", async () => {
    obterPersonalizacao.execute.mockResolvedValue({ corPrimaria: "#0EA5E9", logoUrl: null });
    expect((await render(prisma())).conteudo.html.toLowerCase()).toContain('bgcolor="#0ea5e9"');

    obterPersonalizacao.execute.mockResolvedValue({ corPrimaria: "#FFFFFF", logoUrl: null });
    expect((await render(prisma())).conteudo.html).toContain("background:#000000;color:#FFFFFF");
  });

  it("PAUSA: conteúdo fixo, só do próprio tenant, para o dono", async () => {
    const p = prisma();
    const out = await montar(p).pausa("t1", new Date("2026-07-10T18:00:00.000Z"));
    expect(out?.destino).toBe("dono@salao.com");
    expect(out?.conteudo.assunto).toBe("Avisos por e-mail pausados — Salão X");
    expect(out?.conteudo.texto).toContain("até cerca de 15:00");
    expect(p.reserva.findFirst).not.toHaveBeenCalled();
    expect(p.user.findFirst.mock.calls[0]![0].where).toEqual({ tenantId: "t1", role: "owner" });
  });
});
