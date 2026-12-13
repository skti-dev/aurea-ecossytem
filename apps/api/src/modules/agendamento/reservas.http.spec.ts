import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * Teste HTTP da SUPERFÍCIE PÚBLICA de reservas (0003), exercendo a cadeia REAL
 * `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")` — SEM auth. Trava as
 * invariantes na rota: tenant vem do slug; sem assinatura → 402; endurecimento (zod/honeypot/
 * params); isolamento (token de outro tenant → 404); e prova a ORDEM de mount (não 401 — C1).
 * Prisma mockado (mesmo módulo do container/withTenant) e HoldStore trocado pelo fake (C4).
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    servico: { findMany: vi.fn(), findFirst: vi.fn() },
    profissional: { findMany: vi.fn(), findFirst: vi.fn() },
    reserva: { findFirst: vi.fn() },
    // 0049: a config do hold (a opção do atendimento simultâneo).
    agendamentoConfig: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
// HoldStore real (Redis) trocado pelo fake ANTES de montar o app (C4): sem socket real.
container.registerInstance("HoldStore", new HoldStoreMemoria());
// Fila de notificações (0006) trocada pelo fake: o confirmar/cancelar não toca BullMQ/Redis.
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";
import { reiniciarLimitadoresPublicosParaTestes } from "./http/rateLimitPublico";

const app = createApp();
const BASE = "/modules/agendamento/public/demo";

function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Superfície pública de reservas (0003) — invariantes na rota", () => {
  it("rota pública RESPONDE (não 401) — prova a ordem de mount (C1)", async () => {
    tenantLiberado();
    prismaMock.servico.findMany.mockResolvedValue([]);

    const res = await request(app).get(`${BASE}/servicos`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it("402 sem assinatura do módulo (INVARIANTE 2), inclusive na leitura pública", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await request(app).get(`${BASE}/servicos`);
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("404 para slug inexistente/suspenso (TENANT_NOT_FOUND)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(null);

    const res = await request(app).get(`${BASE}/servicos`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("TENANT_NOT_FOUND");
  });

  it("400 honeypot preenchido no hold (anti-abuso)", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(`${BASE}/reservas/hold`)
      .send({
        itens: [
          {
            profissionalId: "11111111-1111-1111-1111-111111111111",
            servicoId: "22222222-2222-2222-2222-222222222222",
            inicio: "2026-07-10T09:00:00.000-03:00"
          }
        ],
        website: "http://spam"
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("400 carrinho vazio no hold (validação forte da lista)", async () => {
    tenantLiberado();

    const res = await request(app).post(`${BASE}/reservas/hold`).send({ itens: [] });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("400 carrinho acima de 5 itens no hold (teto anti-abuso no contrato)", async () => {
    tenantLiberado();

    const item = (i: number) => ({
      profissionalId: "11111111-1111-1111-1111-111111111111",
      servicoId: `2222222${i}-2222-2222-2222-222222222222`,
      inicio: "2026-07-10T09:00:00.000-03:00"
    });
    const res = await request(app)
      .post(`${BASE}/reservas/hold`)
      .send({ itens: [0, 1, 2, 3, 4, 5].map(item) });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  // Payload de confirmação COMPLETO e válido. Desde a 0016 o `email` é obrigatório: os testes
  // abaixo partem daqui e estragam UM campo por vez, senão o 400 poderia vir do campo faltando
  // em vez da regra que o teste diz exercer.
  const confirmarValido = {
    nome: "João",
    telefone: "+5511999998888",
    email: "joao@exemplo.com",
    // 0021: o formato real do gerador (32 caracteres base64url). Com um segredo inválido, os
    // "400" abaixo passariam pelo segredo, e não pela regra que cada teste diz exercer.
    segredoHold: "A".repeat(32)
  };

  it("400 reservaId não-uuid ao confirmar (validação de param de path — IG3)", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(`${BASE}/reservas/nao-e-uuid/confirmar`)
      .send(confirmarValido);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("400 telefone fora do formato E.164 ao confirmar (validação forte — IG3)", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(`${BASE}/reservas/33333333-3333-3333-3333-333333333333/confirmar`)
      .send({ ...confirmarValido, telefone: "11 99999-8888" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.issues.map((i: { path: string[] }) => i.path[0])).toEqual(["telefone"]);
  });

  /**
   * 0016 — e-mail obrigatório. O 400 sai do `ConfirmarReservaInput.parse` na BORDA
   * (`publicRoutes.ts`), ANTES de qualquer acesso ao banco: prova que a validação forte da
   * superfície pública (invariante 3) barra sem gastar consulta. O `reserva.findFirst` não pode
   * nem ter sido chamado.
   */
  it("400 ao confirmar SEM e-mail — validação na borda, sem tocar o banco (0016 — IG3)", async () => {
    tenantLiberado();
    const { email: _omitido, ...semEmail } = confirmarValido;

    const res = await request(app)
      .post(`${BASE}/reservas/33333333-3333-3333-3333-333333333333/confirmar`)
      .send(semEmail);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("400 ao confirmar com e-mail malformado (0016 — IG3)", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(`${BASE}/reservas/33333333-3333-3333-3333-333333333333/confirmar`)
      .send({ ...confirmarValido, email: "joao@" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.issues.map((i: { path: string[] }) => i.path[0])).toEqual(["email"]);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("404 ao consultar token que não é do tenant do slug (isolamento)", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null); // token de outro tenant não casa {tenantId, token}

    const res = await request(app).get(`${BASE}/reservas/token/tok_de_outro_tenant_0123456789ab`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    // A consulta usou {tenantId, token} — nunca só token — e carrega os itens do carrinho.
    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith({
      where: { tenantId: "t1", token: "tok_de_outro_tenant_0123456789ab" },
      include: { itens: true }
    });
  });
});

// 0049 (#94) — o hold pela rota real: a opção do estabelecimento decide a sobreposição com profissionais diferentes.
// Sem a opção, o carrinho para no `409` da regra (0022); com ela, a regra deixa passar e o item segue para a
// revalidação do motor — que aqui não acha o profissional (`404`), provando que a recusa NÃO veio da regra.
describe("Hold com atendimento simultâneo (0049) — rota pública", () => {
  const ANA = "11111111-1111-4111-8111-111111111111";
  const BIA = "33333333-3333-4333-8333-333333333333";
  const carrinho = {
    itens: [
      { profissionalId: ANA, servicoId: "22222222-2222-4222-8222-222222222221", inicio: "2026-07-10T09:00:00.000-03:00" },
      { profissionalId: BIA, servicoId: "22222222-2222-4222-8222-222222222222", inicio: "2026-07-10T09:00:00.000-03:00" }
    ]
  };

  // Os limitadores públicos são singletons em memória: zerados aqui para os holds deste bloco não somarem aos do
  // arquivo (10/min por IP na criação).
  beforeEach(async () => {
    await reiniciarLimitadoresPublicosParaTestes();
  });

  function preparar(permite: boolean | null) {
    tenantLiberado();
    prismaMock.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 30, valorCentavos: 5000, tipos: [] });
    prismaMock.profissional.findFirst.mockResolvedValue(null);
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue(
      permite === null ? null : { timezone: "America/Sao_Paulo", permiteServicosRepetidos: false, permiteAtendimentoSimultaneo: permite }
    );
  }

  it.each([
    ["sem linha de config", null],
    ["com a opção desligada", false]
  ])("%s: dois profissionais no mesmo horário ⇒ 409 CARRINHO_CONFLITANTE", async (_r, permite) => {
    preparar(permite);
    const res = await request(app).post(`${BASE}/reservas/hold`).send(carrinho);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CARRINHO_CONFLITANTE");
    expect(prismaMock.profissional.findFirst).not.toHaveBeenCalled();
  });

  it("com a opção ligada: a regra deixa passar e o item chega ao motor (que confere o profissional no tenant)", async () => {
    preparar(true);
    const res = await request(app).post(`${BASE}/reservas/hold`).send(carrinho);
    expect(res.body.code).not.toBe("CARRINHO_CONFLITANTE");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("PROFISSIONAL_NOT_FOUND");
    expect(prismaMock.profissional.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ANA, tenantId: "t1" } })
    );
  });

  it("com a opção ligada, o MESMO profissional duas vezes no mesmo horário ⇒ 409 CARRINHO_CONFLITANTE", async () => {
    preparar(true);
    const mesmo = { itens: carrinho.itens.map((i) => ({ ...i, profissionalId: ANA })) };
    const res = await request(app).post(`${BASE}/reservas/hold`).send(mesmo);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CARRINHO_CONFLITANTE");
  });
});

// 0052 (#125) — o corpo HTTP do erro de opção traz a posição do item; os outros erros do hold não trazem `detalhes`.
describe("Hold recusado por opção (0052) — corpo da resposta", () => {
  const ANA = "11111111-1111-4111-8111-111111111111";
  const COR = {
    obrigatorio: true,
    tipo: { id: "cor", tenantId: "t1", nome: "Cor", multipla: false, opcoes: [] }
  };
  const carrinho = {
    itens: [
      { profissionalId: ANA, servicoId: "22222222-2222-4222-8222-222222222221", inicio: "2026-07-10T09:00:00.000-03:00" },
      { profissionalId: ANA, servicoId: "22222222-2222-4222-8222-222222222222", inicio: "2026-07-10T10:00:00.000-03:00" }
    ]
  };

  beforeEach(async () => {
    await reiniciarLimitadoresPublicosParaTestes();
    tenantLiberado();
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null);
  });

  it("tipo obrigatório sem escolha no 2º item ⇒ 400 OPCAO_OBRIGATORIA com detalhes { item: 1 }", async () => {
    prismaMock.servico.findFirst
      .mockResolvedValueOnce({ ativo: true, duracaoMin: 30, valorCentavos: 5000, tipos: [] })
      .mockResolvedValueOnce({ ativo: true, duracaoMin: 30, valorCentavos: 5000, tipos: [COR] });
    const res = await request(app).post(`${BASE}/reservas/hold`).send(carrinho);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ status: "error", message: "Escolha Cor.", code: "OPCAO_OBRIGATORIA", detalhes: { item: 1 } });
  });

  it("serviço inexistente ⇒ 404 sem detalhes", async () => {
    prismaMock.servico.findFirst.mockResolvedValue(null);
    const res = await request(app).post(`${BASE}/reservas/hold`).send(carrinho);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ status: "error", message: "Serviço não encontrado.", code: "SERVICO_NOT_FOUND" });
  });

  it("serviço inativo com tipo obrigatório ⇒ 409 SLOT_INDISPONIVEL, sem detalhes nem nome do tipo", async () => {
    prismaMock.servico.findFirst.mockResolvedValue({ ativo: false, duracaoMin: 30, valorCentavos: 5000, tipos: [COR] });
    const res = await request(app).post(`${BASE}/reservas/hold`).send(carrinho);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ status: "error", message: "Horário indisponível.", code: "SLOT_INDISPONIVEL" });
  });
});
