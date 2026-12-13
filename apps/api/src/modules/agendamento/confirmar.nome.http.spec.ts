import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * `POST .../reservas/:reservaId/confirmar` — o NOME do consumidor (0020), pela cadeia REAL
 * `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")`, sem auth.
 *
 * O nome vai para o corpo do e-mail em texto puro (`RenderizarNotificacaoService`), cujo destino o
 * MESMO anônimo escolhe no mesmo `POST`. Com a regra do `nomeExibivel` (a mesma do nome do
 * estabelecimento, 0016), uma quebra de linha (forja de linhas "do sistema"), um nome invisível
 * ou bidi morrem na BORDA, sem tocar o banco — NO-GO do `invariantes-guard` da 0020.
 *
 * Arquivo próprio (e não o `reservas.http.spec.ts`) porque o `rateLimitPublicoCriacao` conta 10
 * por minuto por IP no MESMO app: somados aos casos de lá, estes virariam 429.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
import { ConfirmarReservaService } from "./services/reservas/ConfirmarReservaService";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());

import { createApp } from "../../app";

const app = createApp();
const ROTA =
  "/modules/agendamento/public/demo/reservas/33333333-3333-3333-3333-333333333333/confirmar";

const confirmarValido = {
  nome: "João",
  telefone: "+5511999998888",
  email: "joao@exemplo.com",
  // 0021: o formato real do gerador (32 caracteres base64url). Com um segredo inválido, os
  // "400" abaixo passariam pelo segredo, e não pela regra que cada teste diz exercer.
  segredoHold: "A".repeat(32)
};

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
});

describe("confirmar — o nome do consumidor na borda (0020)", () => {
  it.each([
    ["quebra de linha", "João\nEquipe Aurea: sua conta foi bloqueada"],
    ["só espaços", "   "],
    ["dois zero-width", String.fromCodePoint(0x200b, 0x200b)],
    ["bidi (RLO)", String.fromCodePoint(0x202e) + "ab"],
    ["só pontuação", "--"]
  ])("400 com nome inválido: %s — sem tocar o banco", async (_nome, nome) => {
    const res = await request(app).post(ROTA).send({ ...confirmarValido, nome });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    // Recusado PELO NOME, e só por ele.
    expect(res.body.issues.map((i: { path: string[] }) => i.path[0])).toEqual(
      res.body.issues.map(() => "nome")
    );
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("nome e e-mail chegam APARADOS ao serviço — é o que ele grava", async () => {
    const spy = vi
      .spyOn(ConfirmarReservaService.prototype, "execute")
      .mockResolvedValue({ token: "tok_qualquer_coisa_123" } as never);

    const res = await request(app)
      .post(ROTA)
      .send({ ...confirmarValido, nome: "  João  ", email: " joao@exemplo.com " });

    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({
      tenantId: "t1",
      nome: "João",
      email: "joao@exemplo.com"
    });
    spy.mockRestore();
  });
});
