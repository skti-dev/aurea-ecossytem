import "reflect-metadata";
import { beforeEach, describe, it, expect, vi } from "vitest";
import type { ConsultarSlotsResponse } from "@aurea/contracts";
import { CriarHoldService } from "./services/reservas/CriarHoldService";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { instalarOcupacaoFake } from "./services/reservas/transacaoOcupacaoFake";
import { OcupacaoEmDisputa } from "./services/reservas/ocupacao";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const TZ = "America/Sao_Paulo";
const DIA = "2026-07-10";
// Serviços de 30 min → itens em passos de 30 min NÃO se sobrepõem (fronteira semiaberta).
const DUR_MIN = 30;

/** Gera `n` slots livres de 30 min a partir de 09:00 local (-03:00). */
function fabricarSlots(n: number): ConsultarSlotsResponse["dias"][number]["slots"] {
  return Array.from({ length: n }, (_, i) => {
    const totalMin = i * 30;
    const hh = String(9 + Math.floor(totalMin / 60)).padStart(2, "0");
    const mm = String(totalMin % 60).padStart(2, "0");
    const fimMin = totalMin + DUR_MIN;
    const fhh = String(9 + Math.floor(fimMin / 60)).padStart(2, "0");
    const fmm = String(fimMin % 60).padStart(2, "0");
    return {
      inicio: `2026-07-10T${hh}:${mm}:00.000-03:00`,
      fim: `2026-07-10T${fhh}:${fmm}:00.000-03:00`
    };
  });
}

const TODOS_SLOTS = fabricarSlots(24);
const SLOTS: ConsultarSlotsResponse = { timezone: TZ, dias: [{ dia: DIA, slots: TODOS_SLOTS }] };
const INICIO = TODOS_SLOTS[0]!.inicio; // 09:00 -03:00

const obterConfig = {
  execute: vi.fn().mockResolvedValue({ timezone: TZ, permiteServicosRepetidos: false })
} as Any;
const calcular = { execute: vi.fn().mockResolvedValue(SLOTS) } as Any;
const relogio = { agora: () => new Date("2026-07-01T00:00:00Z") } as Any;
// 0029: pagamento online desligado (fluxo de hoje) — o `HoldCriado` só ganha `pagamento: null`.
const ofertaDesligada = {
  execute: vi.fn().mockResolvedValue({ oferta: null, modoConfigurado: "desligado", stripeContaId: null })
} as Any;

function prismaFake() {
  let seq = 0;
  // 0034: a gravação é numa transação, sob a trava da ocupação (concedida e livre por padrão).
  return instalarOcupacaoFake({
    servico: {
      findFirst: vi.fn().mockResolvedValue({ ativo: true, duracaoMin: DUR_MIN, valorCentavos: 5000, tipos: [] })
    },
    reserva: { create: vi.fn().mockImplementation(() => ({ id: `r${++seq}` })) }
  }) as Any;
}

const semPromocoes = { execute: vi.fn().mockResolvedValue([]) } as Any;

function svc(store: HoldStoreMemoria, prisma = prismaFake(), config = obterConfig) {
  // 0044: sem promoção vigente (o desconto tem o seu próprio teste).
  return new CriarHoldService(prisma, config, calcular, relogio, store, ofertaDesligada, semPromocoes);
}

/** 1 item apontando para o slot de índice `i`, com serviço distinto por padrão. */
function item(i: number, servicoId = `s${i}`, profissionalId = "p1") {
  return { profissionalId, servicoId, inicio: TODOS_SLOTS[i]!.inicio };
}

describe("CriarHoldService — carrinho (0009)", () => {
  describe("corrida e trava atômica", () => {
    it("dois holds simultâneos no mesmo slot → só um cria; o outro 409 SLOT_EM_HOLD", async () => {
      const store = new HoldStoreMemoria();
      const service = svc(store);
      const base = { tenantId: "t1", itens: [{ profissionalId: "p1", servicoId: "s1", inicio: INICIO }] };

      const resultados = await Promise.allSettled([service.execute(base), service.execute(base)]);

      const ok = resultados.filter((r) => r.status === "fulfilled");
      const erro = resultados.filter((r) => r.status === "rejected");
      expect(ok).toHaveLength(1);
      expect(erro).toHaveLength(1);
      expect((erro[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "SLOT_EM_HOLD"
      });
    });

    it("instantes ISO diferentes (Z vs -03:00) colidem na MESMA trava (C2)", async () => {
      const store = new HoldStoreMemoria();
      const service = svc(store);
      await service.execute({ tenantId: "t1", itens: [{ profissionalId: "p1", servicoId: "s1", inicio: INICIO }] });
      await expect(
        service.execute({ tenantId: "t1", itens: [{ profissionalId: "p1", servicoId: "s1", inicio: "2026-07-10T12:00:00.000Z" }] })
      ).rejects.toMatchObject({ code: "SLOT_EM_HOLD" });
    });

    it("N locks tudo-ou-nada: se um item já está tomado, o carrinho falha e LIBERA os já travados", async () => {
      const store = new HoldStoreMemoria();
      // Alguém já segura o slot 1 (09:30).
      await svc(store).execute({ tenantId: "t1", itens: [item(1, "sx")] });

      // Carrinho [slot 0, slot 1]: slot 1 falha → 409 e o slot 0 deve ser liberado (rollback).
      await expect(
        svc(store).execute({ tenantId: "t1", itens: [item(0, "sa"), item(1, "sb")] })
      ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_EM_HOLD" });

      // Prova do rollback: o slot 0 voltou a ficar livre.
      await expect(
        svc(store).execute({ tenantId: "t1", itens: [item(0, "sc")] })
      ).resolves.toMatchObject({ reservaId: expect.any(String) });
    });
  });

  describe("composição do carrinho", () => {
    it("carrinho vazio → 400 CARRINHO_VAZIO", async () => {
      await expect(
        svc(new HoldStoreMemoria()).execute({ tenantId: "t1", itens: [] })
      ).rejects.toMatchObject({ statusCode: 400, code: "CARRINHO_VAZIO" });
    });

    it("acima de 5 itens → 400 CARRINHO_CHEIO", async () => {
      const itens = Array.from({ length: 6 }, (_, i) => item(i));
      await expect(
        svc(new HoldStoreMemoria()).execute({ tenantId: "t1", itens })
      ).rejects.toMatchObject({ statusCode: 400, code: "CARRINHO_CHEIO" });
    });

    it("serviço repetido → 400 SERVICO_REPETIDO (default permiteServicosRepetidos=false)", async () => {
      const itens = [item(0, "s1"), item(2, "s1")]; // mesmo servicoId, instantes distintos
      await expect(
        svc(new HoldStoreMemoria()).execute({ tenantId: "t1", itens })
      ).rejects.toMatchObject({ statusCode: 400, code: "SERVICO_REPETIDO" });
    });

    it("serviço repetido PERMITIDO quando o tenant habilita a flag", async () => {
      const config = {
        execute: vi.fn().mockResolvedValue({ timezone: TZ, permiteServicosRepetidos: true })
      } as Any;
      const itens = [item(0, "s1"), item(2, "s1")];
      await expect(
        svc(new HoldStoreMemoria(), prismaFake(), config).execute({ tenantId: "t1", itens })
      ).resolves.toMatchObject({ reservaId: expect.any(String) });
    });

    it("conflito intra-carrinho (mesmo profissional em instantes sobrepostos) → 409 CARRINHO_CONFLITANTE", async () => {
      // Serviços de 60 min no snapshot fazem 09:00 e 09:30 se sobreporem no mesmo profissional.
      const prisma = prismaFake();
      prisma.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 60, valorCentavos: 5000, tipos: [] });
      const itens = [item(0, "sa"), item(1, "sb")]; // 09:00 e 09:30, ambos p1
      await expect(
        svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens })
      ).rejects.toMatchObject({ statusCode: 409, code: "CARRINHO_CONFLITANTE" });
    });

    // 0022: o carrinho é de UMA pessoa — sobreposição recusa com QUALQUER profissional.
    it("conflito intra-carrinho com profissionais DIFERENTES → 409, antes de qualquer trava", async () => {
      const prisma = prismaFake();
      prisma.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 60, valorCentavos: 5000, tipos: [] });
      const store = new HoldStoreMemoria();
      const itens = [item(0, "sa", "p1"), item(1, "sb", "p2")]; // 09:00–10:00 (p1) e 09:30 (p2)
      const chamadasAntes = calcular.execute.mock.calls.length; // mock compartilhado pelo arquivo
      await expect(svc(store, prisma).execute({ tenantId: "t1", itens })).rejects.toMatchObject({
        statusCode: 409,
        code: "CARRINHO_CONFLITANTE",
        message: "Dois serviços do seu agendamento ficariam no mesmo horário."
      });
      expect(calcular.execute.mock.calls.length).toBe(chamadasAntes); // nem chegou ao motor
      expect(prisma.reserva.create).not.toHaveBeenCalled();
    });

    it("encostados (fim === início) com profissionais diferentes não conflitam", async () => {
      const prisma = prismaFake(); // 30 min: 09:00–09:30 (p1) e 09:30–10:00 (p2)
      const itens = [item(0, "sa", "p1"), item(1, "sb", "p2")];
      await expect(
        svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens })
      ).resolves.toMatchObject({ reservaId: expect.any(String) });
    });

    it("cria 1 reserva com N itens (snapshot de duração/valor) numa transação", async () => {
      const prisma = prismaFake();
      const out = await svc(new HoldStoreMemoria(), prisma).execute({
        tenantId: "t1",
        itens: [item(0, "s1"), item(2, "s2")]
      });
      expect(out).toMatchObject({ reservaId: expect.any(String), segredoHold: expect.any(String) });
      const data = prisma.reserva.create.mock.calls[0]![0].data;
      expect(data.tenantId).toBe("t1");
      expect(data.status).toBe("hold");
      expect(data.itens.create).toHaveLength(2);
      // Snapshot + tenantId em cada item + ordem preservada.
      expect(data.itens.create[0]).toMatchObject({
        tenantId: "t1",
        servicoId: "s1",
        duracaoMin: DUR_MIN,
        valorCentavos: 5000,
        ordem: 0
      });
      expect(data.itens.create[1]).toMatchObject({ servicoId: "s2", ordem: 1 });
    });
  });

  describe("anti-abuso por IP (teto de SLOTS, conta por item)", () => {
    it("acima de 15 slots ativos por IP → 429 MUITOS_HOLDS", async () => {
      const store = new HoldStoreMemoria();
      const service = svc(store);
      // 3 carrinhos de 5 itens = 15 slots (ok); o 16º slot estoura.
      for (let c = 0; c < 3; c++) {
        const itens = [0, 1, 2, 3, 4].map((k) => item(c * 5 + k, `s${k}`));
        await service.execute({ tenantId: "t1", itens, ipHash: "ip" });
      }
      await expect(
        service.execute({ tenantId: "t1", itens: [item(15, "s0")], ipHash: "ip" })
      ).rejects.toMatchObject({ statusCode: 429, code: "MUITOS_HOLDS" });
    });
  });

  // 0025 — tipos que complementam o serviço: a escolha é validada e calculada AQUI, sempre.
  describe("tipos e escolha congelada (0025)", () => {
    const OPCAO_LOIRO = "00000000-0000-4000-8000-000000000001";
    const OPCAO_RUIVO = "00000000-0000-4000-8000-000000000002";
    function comTipo({
      obrigatorio = true,
      observacao = "desligada",
      ativo = true,
      multipla = false
    }: {
      obrigatorio?: boolean;
      observacao?: "desligada" | "opcional" | "obrigatoria";
      ativo?: boolean;
      multipla?: boolean;
    } = {}) {
      const prisma = prismaFake();
      prisma.servico.findFirst.mockResolvedValue({
        ativo,
        duracaoMin: DUR_MIN,
        valorCentavos: 5000,
        tipos: [
          {
            obrigatorio,
            tipo: {
              id: "cor",
              tenantId: "t1",
              nome: "Cor",
              multipla,
              opcoes: [
                {
                  id: OPCAO_LOIRO,
                  tenantId: "t1",
                  nome: "Loiro",
                  acrescimoCentavos: 4000,
                  acrescimoMin: 30,
                  observacao
                },
                {
                  id: OPCAO_RUIVO,
                  tenantId: "t1",
                  nome: "Ruivo",
                  acrescimoCentavos: 4000,
                  acrescimoMin: 30,
                  observacao: "desligada"
                }
              ]
            }
          }
        ]
      });
      return prisma;
    }

    it("lê o serviço com os tipos no MESMO findFirst, filtrando tenantId nas relações", async () => {
      const prisma = comTipo();
      await svc(new HoldStoreMemoria(), prisma).execute({
        tenantId: "t1",
        itens: [{ ...item(0), opcoes: [OPCAO_LOIRO] }]
      });
      const args = prisma.servico.findFirst.mock.calls[0]![0];
      expect(args.where).toEqual({ id: "s0", tenantId: "t1" });
      expect(args.select.tipos.where).toEqual({ tenantId: "t1", tipo: { tenantId: "t1" } });
    });

    it("grava escolhas, duração e valor com acréscimos, e o fim estendido; o motor recebe as opções", async () => {
      const prisma = comTipo();
      calcular.execute.mockClear();
      await svc(new HoldStoreMemoria(), prisma).execute({
        tenantId: "t1",
        itens: [{ ...item(0), opcoes: [OPCAO_LOIRO] }]
      });
      const criado = prisma.reserva.create.mock.calls[0]![0].data.itens.create[0];
      expect(criado).toMatchObject({
        duracaoMin: DUR_MIN + 30,
        valorCentavos: 9000,
        escolhas: [
          { tipo: "Cor", opcoes: [{ nome: "Loiro", acrescimoCentavos: 4000, acrescimoMin: 30 }] }
        ]
      });
      expect(criado.fim.getTime() - criado.inicio.getTime()).toBe((DUR_MIN + 30) * 60_000);
      expect(calcular.execute.mock.calls[0]![0]).toMatchObject({ opcoes: [OPCAO_LOIRO] });
    });

    // Achado S1 do invariantes-guard: sem o campo, o obrigatório vale igual.
    it("hold SEM opcoes num serviço com tipo obrigatório → 400 OPCAO_OBRIGATORIA, sem travar nada", async () => {
      const prisma = comTipo();
      const store = new HoldStoreMemoria();
      const segurar = vi.spyOn(store, "tentarSegurar");
      await expect(
        svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)] })
      ).rejects.toMatchObject({ statusCode: 400, code: "OPCAO_OBRIGATORIA" });
      expect(segurar).not.toHaveBeenCalled();
      expect(prisma.reserva.create).not.toHaveBeenCalled();
    });

    it("opção que não vale para o serviço → 400 OPCAO_INVALIDA antes de qualquer trava", async () => {
      const prisma = comTipo({ obrigatorio: false });
      const store = new HoldStoreMemoria();
      const segurar = vi.spyOn(store, "tentarSegurar");
      await expect(
        svc(store, prisma).execute({
          tenantId: "t1",
          itens: [{ ...item(0), opcoes: ["00000000-0000-4000-8000-000000000099"] }]
        })
      ).rejects.toMatchObject({ statusCode: 400, code: "OPCAO_INVALIDA" });
      expect(segurar).not.toHaveBeenCalled();
    });

    it("o conflito do carrinho (0022) usa a duração estendida", async () => {
      // 09:00 + 30 (base) + 30 (Loiro) = 10:00 → um item às 09:30 passa a sobrepor.
      const prisma = comTipo({ obrigatorio: false });
      await expect(
        svc(new HoldStoreMemoria(), prisma).execute({
          tenantId: "t1",
          itens: [{ ...item(0, "sa"), opcoes: [OPCAO_LOIRO] }, item(1, "sb")]
        })
      ).rejects.toMatchObject({ statusCode: 409, code: "CARRINHO_CONFLITANTE" });
    });

    it("sem tipo e sem opcoes o item sai com escolhas vazias (compatível com o cliente antigo)", async () => {
      const prisma = prismaFake();
      await svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens: [item(0)] });
      const criado = prisma.reserva.create.mock.calls[0]![0].data.itens.create[0];
      expect(criado).toMatchObject({ duracaoMin: DUR_MIN, valorCentavos: 5000, escolhas: [] });
    });

    it("observação (C14): o texto vai para a cópia congelada da opção", async () => {
      const prisma = comTipo({ observacao: "obrigatoria" });
      await svc(new HoldStoreMemoria(), prisma).execute({
        tenantId: "t1",
        itens: [
          { ...item(0), opcoes: [OPCAO_LOIRO], observacoes: [{ opcaoId: OPCAO_LOIRO, texto: "azul" }] }
        ]
      });
      const criado = prisma.reserva.create.mock.calls[0]![0].data.itens.create[0];
      expect(criado.escolhas[0].opcoes[0]).toMatchObject({ nome: "Loiro", observacao: "azul" });
    });

    it("observação obrigatória sem texto (campo ausente) → 400 OBSERVACAO_OBRIGATORIA, sem travar", async () => {
      const prisma = comTipo({ observacao: "obrigatoria" });
      const store = new HoldStoreMemoria();
      const segurar = vi.spyOn(store, "tentarSegurar");
      await expect(
        svc(store, prisma).execute({ tenantId: "t1", itens: [{ ...item(0), opcoes: [OPCAO_LOIRO] }] })
      ).rejects.toMatchObject({ statusCode: 400, code: "OBSERVACAO_OBRIGATORIA" });
      expect(segurar).not.toHaveBeenCalled();
    });

    it("observação para opção de modo desligado → 400 OBSERVACAO_INVALIDA", async () => {
      const prisma = comTipo();
      await expect(
        svc(new HoldStoreMemoria(), prisma).execute({
          tenantId: "t1",
          itens: [
            { ...item(0), opcoes: [OPCAO_LOIRO], observacoes: [{ opcaoId: OPCAO_LOIRO, texto: "x" }] }
          ]
        })
      ).rejects.toMatchObject({ statusCode: 400, code: "OBSERVACAO_INVALIDA" });
    });

    // 0052 (#125): o erro de opção diz QUAL item do pedido.
    it("erro de opção no 2º item → detalhes.item = 1, com a mesma mensagem, status e código", async () => {
      // 1º item sem tipo (passa); 2º com o tipo obrigatório do `comTipo` e sem opção.
      const prisma = comTipo();
      prisma.servico.findFirst.mockResolvedValueOnce({ ativo: true, duracaoMin: DUR_MIN, valorCentavos: 5000, tipos: [] });
      const erro = await svc(new HoldStoreMemoria(), prisma)
        .execute({ tenantId: "t1", itens: [item(0, "sa"), item(2, "sb")] })
        .catch((e: unknown) => e);
      expect(erro).toMatchObject({ statusCode: 400, code: "OPCAO_OBRIGATORIA", message: "Escolha Cor.", detalhes: { item: 1 } });
    });

    it.each([
      ["OPCAO_INVALIDA", { opcoes: ["00000000-0000-4000-8000-000000000099"] }, { obrigatorio: false }],
      ["OPCAO_UNICA", { opcoes: [OPCAO_LOIRO, OPCAO_RUIVO] }, {}],
      ["OBSERVACAO_OBRIGATORIA", { opcoes: [OPCAO_LOIRO] }, { observacao: "obrigatoria" as const }],
      ["OBSERVACAO_INVALIDA", { opcoes: [OPCAO_LOIRO], observacoes: [{ opcaoId: OPCAO_LOIRO, texto: "x" }] }, {}]
    ])("%s no 1º item → detalhes.item = 0", async (code, extra, tipo) => {
      const prisma = comTipo(tipo);
      await expect(
        svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens: [{ ...item(0), ...extra }] })
      ).rejects.toMatchObject({ code, detalhes: { item: 0 } });
    });

    it("erros que não são de opção não ganham detalhes", async () => {
      const repetido = await svc(new HoldStoreMemoria())
        .execute({ tenantId: "t1", itens: [item(0, "s"), item(1, "s")] })
        .catch((e: unknown) => e);
      expect(repetido).toMatchObject({ code: "SERVICO_REPETIDO" });
      expect((repetido as Any).detalhes).toBeUndefined();

      const conflito = await svc(new HoldStoreMemoria(), comTipo({ obrigatorio: false }))
        .execute({ tenantId: "t1", itens: [{ ...item(0, "sa"), opcoes: [OPCAO_LOIRO] }, item(1, "sb")] })
        .catch((e: unknown) => e);
      expect(conflito).toMatchObject({ code: "CARRINHO_CONFLITANTE" });
      expect((conflito as Any).detalhes).toBeUndefined();
    });

    // 0052 (#122): serviço inativo responde igual com QUALQUER escolha — sem oráculo de opção nem nome de tipo.
    describe("serviço inativo (0052, #122)", () => {
      it.each([
        ["opção vinculada", { opcoes: [OPCAO_LOIRO] }, {}],
        ["opção não vinculada", { opcoes: ["00000000-0000-4000-8000-000000000099"] }, {}],
        ["sem opcoes, com tipo obrigatório", {}, {}],
        ["escolha única com duas opções", { opcoes: [OPCAO_LOIRO, OPCAO_RUIVO] }, {}],
        ["observação obrigatória sem texto", { opcoes: [OPCAO_LOIRO] }, { observacao: "obrigatoria" as const }],
        ["observação em opção desligada", { opcoes: [OPCAO_LOIRO], observacoes: [{ opcaoId: OPCAO_LOIRO, texto: "x" }] }, {}]
      ])("%s → 409 SLOT_INDISPONIVEL \"Horário indisponível.\", sem detalhes, sem travar", async (_nome, extra, tipo) => {
        const prisma = comTipo({ ...tipo, ativo: false });
        const store = new HoldStoreMemoria();
        const segurar = vi.spyOn(store, "tentarSegurar");
        calcular.execute.mockClear();
        const erro = await svc(store, prisma)
          .execute({ tenantId: "t1", itens: [{ ...item(0), ...extra }] })
          .catch((e: unknown) => e);
        expect(erro).toMatchObject({ statusCode: 409, code: "SLOT_INDISPONIVEL", message: "Horário indisponível." });
        expect((erro as Any).detalhes).toBeUndefined();
        expect(segurar).not.toHaveBeenCalled();
        expect(calcular.execute).not.toHaveBeenCalled();
        expect(prisma.reserva.create).not.toHaveBeenCalled();
      });

      it("sem tipo nenhum, o mesmo 409", async () => {
        const prisma = prismaFake();
        prisma.servico.findFirst.mockResolvedValue({ ativo: false, duracaoMin: DUR_MIN, valorCentavos: 5000, tipos: [] });
        await expect(
          svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens: [item(0)] })
        ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_INDISPONIVEL", message: "Horário indisponível." });
      });

      it("lê o `ativo` no mesmo findFirst por { id, tenantId }", async () => {
        const prisma = comTipo({ ativo: false });
        await svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens: [item(0)] }).catch(() => undefined);
        const args = prisma.servico.findFirst.mock.calls[0]![0];
        expect(args.where).toEqual({ id: "s0", tenantId: "t1" });
        expect(args.select.ativo).toBe(true);
      });
    });
  });
});

/**
 * 0034 — a gravação do hold é sob a trava da ocupação. Todo desfecho que não grava SOLTA as chaves NX: um 409 não pode
 * deixar o instante preso por 5 min.
 */
describe("CriarHoldService — trava da ocupação (0034)", () => {
  const CHAVE_0 = () => `hold:t1:p1:${new Date(INICIO).getTime()}`;

  it("grava numa transação, relendo a ocupação de cada item por intervalo, com o tenant", async () => {
    const prisma = prismaFake();
    prisma.$queryRaw = vi.fn().mockResolvedValue([{ ok: true }]);
    prisma.reservaServico.findFirst = vi.fn().mockResolvedValue(null);
    await svc(new HoldStoreMemoria(), prisma).execute({ tenantId: "t1", itens: [item(0), item(2, "s2", "p2")] });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    const wheres = prisma.reservaServico.findFirst.mock.calls.map((c: Any[]) => c[0].where);
    expect(wheres.map((w: Any) => [w.tenantId, w.profissionalId])).toEqual([
      ["t1", "p1"],
      ["t1", "p2"]
    ]);
    expect(prisma.reservaServico.findFirst.mock.invocationCallOrder[1]).toBeLessThan(
      prisma.reserva.create.mock.invocationCallOrder[0]
    );
  });

  it("sobreposição na releitura ⇒ 409 SLOT_INDISPONIVEL, nada criado, chaves NX soltas", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.reservaServico.findFirst = vi.fn().mockResolvedValue({ id: "de-outro" });
    await expect(svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)] })).rejects.toMatchObject({
      statusCode: 409,
      code: "SLOT_INDISPONIVEL"
    });
    expect(prisma.reserva.create).not.toHaveBeenCalled();
    expect(await store.dono(CHAVE_0())).toBeNull();
  });

  it("disputa nas 3 tentativas ⇒ 409 SLOT_EM_HOLD, nada criado, chaves NX soltas", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.$queryRaw = vi.fn().mockResolvedValue([{ ok: false }]);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)] })).rejects.toMatchObject({
      statusCode: 409,
      code: "SLOT_EM_HOLD"
    });
    expect(prisma.reserva.create).not.toHaveBeenCalled();
    expect(await store.dono(CHAVE_0())).toBeNull();
    aviso.mockRestore();
  });

  it("erro de banco ⇒ propaga, chaves NX soltas", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.reserva.create.mockRejectedValue(new Error("banco fora"));
    await expect(svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)] })).rejects.toThrow("banco fora");
    expect(await store.dono(CHAVE_0())).toBeNull();
  });

  it("a disputa NÃO vaza como erro interno (vira AppError 409)", async () => {
    const prisma = prismaFake();
    prisma.$transaction = vi.fn().mockRejectedValue(new OcupacaoEmDisputa());
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const erro = await svc(new HoldStoreMemoria(), prisma)
      .execute({ tenantId: "t1", itens: [item(0)] })
      .catch((e: unknown) => e);
    expect(erro).not.toBeInstanceOf(OcupacaoEmDisputa);
    expect(erro).toMatchObject({ statusCode: 409, code: "SLOT_EM_HOLD" });
    aviso.mockRestore();
  });
});

/**
 * 0036 (#171, D2): o teto por IP é devolvido quando é CERTO que nada foi segurado (os dois erros da releitura, lançados
 * antes do `create`, e o próprio 429), só do incremento CONHECIDO e na mesma janela — num ponto só, fora do laço de
 * tentativas da ocupação. Erro de banco não devolve (um COMMIT pode ter gravado). A limpeza nunca troca a resposta.
 */
describe("CriarHoldService — teto por IP devolvido (0036)", () => {
  const H64 = "holdsip:t1:rede";
  const H56 = "holdsip56:t1:bloco";
  const ip = { ipHash: "rede", ipHash56: "bloco" };
  const valor = (store: HoldStoreMemoria, chave: string) => store.incrementarPorIp(chave, 10 * 60_000, 0);
  const CHAVE = (i: number, prof = "p1") => `hold:t1:${prof}:${new Date(TODOS_SLOTS[i]!.inicio).getTime()}`;

  it.each([
    ["carrinho de 1", [0]],
    ["carrinho de 3", [0, 2, 4]]
  ])("releitura com sobreposição (%s) ⇒ 409 SLOT_INDISPONIVEL e os dois tetos de volta", async (_n, idx) => {
    const store = new HoldStoreMemoria();
    await store.incrementarPorIp(H64, 10 * 60_000, 4);
    await store.incrementarPorIp(H56, 10 * 60_000, 9);
    const prisma = prismaFake();
    prisma.reservaServico.findFirst = vi.fn().mockResolvedValue({ id: "de-outro" });
    await expect(
      svc(store, prisma).execute({ tenantId: "t1", itens: idx.map((i) => item(i)), ...ip })
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_INDISPONIVEL" });
    expect(await valor(store, H64)).toBe(4);
    expect(await valor(store, H56)).toBe(9);
  });

  it("disputa nas 3 tentativas ⇒ 409 SLOT_EM_HOLD; cada teto devolvido UMA vez (fora do laço de tentativas)", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.$queryRaw = vi.fn().mockResolvedValue([{ ok: false }]);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const devolver = vi.spyOn(store, "devolverNaJanela");
    await expect(
      svc(store, prisma).execute({ tenantId: "t1", itens: [item(0), item(2, "s2")], ...ip })
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_EM_HOLD" });
    expect(prisma.$queryRaw.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(devolver.mock.calls.map(([c, n]) => [c, n])).toEqual([
      [H64, 2],
      [H56, 2]
    ]);
    expect(await valor(store, H64)).toBe(0);
    aviso.mockRestore();
  });

  it("teto estourado (13 + carrinho de 3) ⇒ 429 e o contador volta a 13; um carrinho de 2 em seguida passa", async () => {
    const store = new HoldStoreMemoria();
    await store.incrementarPorIp(H64, 10 * 60_000, 13);
    const service = svc(store);
    await expect(
      service.execute({ tenantId: "t1", itens: [item(0), item(2, "s2"), item(4, "s4")], ...ip })
    ).rejects.toMatchObject({ statusCode: 429, code: "MUITOS_HOLDS" });
    expect(await valor(store, H64)).toBe(13);
    expect(await valor(store, H56)).toBe(0);
    expect(await store.dono(CHAVE(0))).toBeNull();
    await expect(
      service.execute({ tenantId: "t1", itens: [item(0), item(2, "s2")], ...ip })
    ).resolves.toMatchObject({ reservaId: expect.any(String) });
    expect(await valor(store, H64)).toBe(15);
  });

  it("o agregado /56 (60) estoura sozinho ⇒ 429, e o /64 também volta", async () => {
    const store = new HoldStoreMemoria();
    await store.incrementarPorIp(H56, 10 * 60_000, 60);
    await expect(svc(store).execute({ tenantId: "t1", itens: [item(0)], ...ip })).rejects.toMatchObject({
      statusCode: 429,
      code: "MUITOS_HOLDS"
    });
    expect(await valor(store, H64)).toBe(0);
    expect(await valor(store, H56)).toBe(60);
  });

  it("erro de banco ⇒ propaga, chaves NX soltas, NADA devolvido (o COMMIT pode ter gravado)", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.reserva.create.mockRejectedValue(new Error("banco fora"));
    const devolver = vi.spyOn(store, "devolverNaJanela");
    await expect(svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)], ...ip })).rejects.toThrow("banco fora");
    expect(devolver).not.toHaveBeenCalled();
    expect(await valor(store, H64)).toBe(1);
    expect(await store.dono(CHAVE(0))).toBeNull();
  });

  it("incremento do /64 lança ⇒ o erro sobe, NX soltas, nada devolvido (resultado desconhecido)", async () => {
    const store = new HoldStoreMemoria();
    const fora = new Error("redis fora");
    vi.spyOn(store, "incrementarNaJanela").mockRejectedValue(fora);
    const devolver = vi.spyOn(store, "devolverNaJanela");
    await expect(svc(store).execute({ tenantId: "t1", itens: [item(0)], ...ip })).rejects.toBe(fora);
    expect(devolver).not.toHaveBeenCalled();
    expect(await store.dono(CHAVE(0))).toBeNull();
  });

  it("incremento do agregado lança ⇒ só o /64 (conhecido) volta", async () => {
    const store = new HoldStoreMemoria();
    const original = store.incrementarNaJanela.bind(store);
    vi.spyOn(store, "incrementarNaJanela").mockImplementation(async (c: string, t: number, n: number) => {
      if (c === H56) throw new Error("redis fora");
      return original(c, t, n);
    });
    await expect(svc(store).execute({ tenantId: "t1", itens: [item(0)], ...ip })).rejects.toThrow("redis fora");
    expect(await valor(store, H64)).toBe(0);
  });

  // core/0025 (D12): antes parava na 1ª falha; agora as duas devoluções (/64 e /56) saem, e o aviso é um só.
  it("devolver lança ⇒ a resposta continua o 409, as DUAS devoluções saem e o aviso é um só", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.reservaServico.findFirst = vi.fn().mockResolvedValue({ id: "de-outro" });
    const devolver = vi.spyOn(store, "devolverNaJanela").mockRejectedValue(new Error("redis caiu"));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)], ...ip })).rejects.toMatchObject({
      statusCode: 409,
      code: "SLOT_INDISPONIVEL"
    });
    expect(devolver).toHaveBeenCalledTimes(2);
    expect(aviso.mock.calls.filter((c) => String(c[0]).includes("teto por IP não devolvido"))).toHaveLength(1);
    expect(aviso.mock.calls.flat().join(" ")).not.toContain("rede");
    aviso.mockRestore();
  });

  it("[core/0025] Redis pendura no teto com 3 travas tomadas ⇒ os 3 liberar saem, mesmo o 1º rejeitando (G1)", async () => {
    const store = new HoldStoreMemoria();
    const estouro = new Error("Command timed out");
    vi.spyOn(store, "incrementarNaJanela").mockRejectedValue(estouro);
    const original = store.liberar.bind(store);
    let primeira = true;
    const liberar = vi.spyOn(store, "liberar").mockImplementation(async (c: string, s: string) => {
      if (primeira) {
        primeira = false;
        throw estouro;
      }
      return original(c, s);
    });
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      svc(store).execute({ tenantId: "t1", itens: [item(0), item(2, "s2"), item(4, "s4")], ...ip })
    ).rejects.toBe(estouro);
    expect(liberar).toHaveBeenCalledTimes(3);
    expect(await store.dono(CHAVE(2))).toBeNull();
    expect(await store.dono(CHAVE(4))).toBeNull();
    expect(aviso.mock.calls.filter((c) => String(c[0]).includes("travas do hold não liberadas"))).toHaveLength(1);
    aviso.mockRestore();
  });

  it("liberar lança ⇒ a resposta continua o 409 (antes: o erro do Redis)", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    prisma.reservaServico.findFirst = vi.fn().mockResolvedValue({ id: "de-outro" });
    vi.spyOn(store, "liberar").mockRejectedValue(new Error("redis caiu"));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(svc(store, prisma).execute({ tenantId: "t1", itens: [item(0)], ...ip })).rejects.toMatchObject({
      code: "SLOT_INDISPONIVEL"
    });
    expect(await valor(store, H64)).toBe(0);
    aviso.mockRestore();
  });

  it("tentarSegurar lança no 2º de 3 ⇒ a 1ª e a 2ª chaves são soltas, o erro sobe, nada contado", async () => {
    const store = new HoldStoreMemoria();
    const original = store.tentarSegurar.bind(store);
    let n = 0;
    vi.spyOn(store, "tentarSegurar").mockImplementation(async (c: string, s: string, t: number) => {
      n += 1;
      const r = await original(c, s, t);
      if (n === 2) throw new Error("timeout depois do SET");
      return r;
    });
    const incrementar = vi.spyOn(store, "incrementarNaJanela");
    await expect(
      svc(store).execute({ tenantId: "t1", itens: [item(0), item(2, "s2"), item(4, "s4")], ...ip })
    ).rejects.toThrow("timeout depois do SET");
    expect(await store.dono(CHAVE(0))).toBeNull();
    expect(await store.dono(CHAVE(2))).toBeNull();
    expect(incrementar).not.toHaveBeenCalled();
  });

  it("SLOT_EM_HOLD das travas NX (antes de contar) ⇒ nenhum contador tocado; a chave alheia segue alheia", async () => {
    const store = new HoldStoreMemoria();
    await store.tentarSegurar(CHAVE(2), "outro", 60_000);
    const incrementar = vi.spyOn(store, "incrementarNaJanela");
    await expect(
      svc(store).execute({ tenantId: "t1", itens: [item(0), item(2, "s2")], ...ip })
    ).rejects.toMatchObject({ code: "SLOT_EM_HOLD" });
    expect(incrementar).not.toHaveBeenCalled();
    expect(await store.dono(CHAVE(2))).toBe("outro");
    expect(await store.dono(CHAVE(0))).toBeNull();
  });

  it("sem hash de IP ⇒ nenhum contador", async () => {
    const store = new HoldStoreMemoria();
    const incrementar = vi.spyOn(store, "incrementarNaJanela");
    await svc(store).execute({ tenantId: "t1", itens: [item(0)] });
    expect(incrementar).not.toHaveBeenCalled();
  });

  it("as chaves levam o tenant (INVARIANTE 1)", async () => {
    const store = new HoldStoreMemoria();
    const incrementar = vi.spyOn(store, "incrementarNaJanela");
    await svc(store).execute({ tenantId: "t1", itens: [item(0)], ...ip });
    expect(incrementar.mock.calls.map(([c]) => c)).toEqual([H64, H56]);
  });
});

// 0049 (#94) — atendimento simultâneo: com a opção do estabelecimento, itens sobrepostos de profissionais DIFERENTES
// viram um hold; o MESMO profissional nunca (C2/C3). A regra é a única barreira contra o mesmo profissional duas vezes
// no carrinho (a revalidação não vê o carrinho), então o id é canonizado (A1 do guard).
describe("CriarHoldService — atendimento simultâneo (0049)", () => {
  const comOpcao = (permite: boolean) =>
    ({
      execute: vi.fn().mockResolvedValue({
        timezone: TZ,
        permiteServicosRepetidos: false,
        permiteAtendimentoSimultaneo: permite
      })
    }) as Any;
  const P_ANA = "6f1c2b7e-0000-4000-8000-00000000000a";
  const P_BIA = "6f1c2b7e-0000-4000-8000-00000000000b";
  // O motor é compartilhado no arquivo: limpa as chamadas para as asserções por profissional valerem só deste teste.
  beforeEach(() => calcular.execute.mockClear());

  it("com a opção, dois itens no MESMO instante com profissionais diferentes viram um hold", async () => {
    const store = new HoldStoreMemoria();
    const prisma = prismaFake();
    const out = await svc(store, prisma, comOpcao(true)).execute({
      tenantId: "t1",
      itens: [item(0, "manicure", P_ANA), item(0, "pedicure", P_BIA)]
    });

    expect(out).toMatchObject({ reservaId: expect.any(String) });
    const itens = prisma.reserva.create.mock.calls[0]![0].data.itens.create;
    expect(itens.map((i: Any) => i.profissionalId)).toEqual([P_ANA, P_BIA]);
    // Cada profissional segura a própria chave (por instante): não colidem entre si.
    expect(calcular.execute).toHaveBeenCalledWith(expect.objectContaining({ profissionalId: P_ANA }));
    expect(calcular.execute).toHaveBeenCalledWith(expect.objectContaining({ profissionalId: P_BIA }));
  });

  it("sem a opção, a mesma composição segue 409 CARRINHO_CONFLITANTE (regra da 0022)", async () => {
    const prisma = prismaFake();
    await expect(
      svc(new HoldStoreMemoria(), prisma, comOpcao(false)).execute({
        tenantId: "t1",
        itens: [item(0, "manicure", P_ANA), item(0, "pedicure", P_BIA)]
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "CARRINHO_CONFLITANTE" });
    expect(prisma.reserva.create).not.toHaveBeenCalled();
  });

  it("com a opção, o MESMO profissional sobreposto segue 409 CARRINHO_CONFLITANTE", async () => {
    const store = new HoldStoreMemoria();
    const segurar = vi.spyOn(store, "tentarSegurar");
    await expect(
      svc(store, prismaFake(), comOpcao(true)).execute({
        tenantId: "t1",
        itens: [item(0, "manicure", P_ANA), item(0, "pedicure", P_ANA)]
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "CARRINHO_CONFLITANTE" });
    expect(segurar).not.toHaveBeenCalled();
  });

  it("com a opção, o mesmo profissional com o id em OUTRA caixa nunca vira hold (A1 do guard)", async () => {
    const store = new HoldStoreMemoria();
    const segurar = vi.spyOn(store, "tentarSegurar");
    const prisma = prismaFake();
    await expect(
      svc(store, prisma, comOpcao(true)).execute({
        tenantId: "t1",
        itens: [item(0, "manicure", P_ANA), item(0, "pedicure", P_ANA.toUpperCase())]
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "CARRINHO_CONFLITANTE" });
    expect(segurar).not.toHaveBeenCalled();
    expect(prisma.reserva.create).not.toHaveBeenCalled();
  });

  it("o id do profissional circula canônico: chave, motor e gravação em minúsculas", async () => {
    const store = new HoldStoreMemoria();
    const segurar = vi.spyOn(store, "tentarSegurar");
    const prisma = prismaFake();
    await svc(store, prisma, comOpcao(true)).execute({
      tenantId: "t1",
      itens: [item(0, "manicure", P_ANA.toUpperCase())]
    });
    expect(segurar.mock.calls[0]![0]).toContain(`:${P_ANA}:`);
    expect(calcular.execute).toHaveBeenCalledWith(expect.objectContaining({ profissionalId: P_ANA }));
    expect(prisma.reserva.create.mock.calls[0]![0].data.itens.create[0].profissionalId).toBe(P_ANA);
  });

  it("com a opção, encostar com o mesmo profissional segue valendo", async () => {
    await expect(
      svc(new HoldStoreMemoria(), prismaFake(), comOpcao(true)).execute({
        tenantId: "t1",
        itens: [item(0, "manicure", P_ANA), item(1, "pedicure", P_ANA)]
      })
    ).resolves.toMatchObject({ reservaId: expect.any(String) });
  });

  it("com a opção, profissional de OUTRO tenant: 404 do motor, sem trava, sem teto e sem gravação (AJ-4)", async () => {
    const store = new HoldStoreMemoria();
    const segurar = vi.spyOn(store, "tentarSegurar");
    const teto = vi.spyOn(store, "incrementarNaJanela");
    const prisma = prismaFake();
    const P_OUTRO_TENANT = "6f1c2b7e-0000-4000-8000-0000000000ff";
    const motor = {
      execute: vi.fn(async ({ profissionalId }: { profissionalId: string }) => {
        if (profissionalId === P_OUTRO_TENANT) {
          const { AppError } = await import("../../shared/errors/AppError");
          throw new AppError("Profissional não encontrado.", 404, "PROFISSIONAL_NOT_FOUND");
        }
        return SLOTS;
      })
    } as Any;
    const service = new CriarHoldService(
      prisma,
      comOpcao(true),
      motor,
      relogio,
      store,
      ofertaDesligada,
      semPromocoes
    );

    await expect(
      service.execute({
        tenantId: "t1",
        itens: [item(0, "manicure", P_ANA), item(0, "pedicure", P_OUTRO_TENANT)],
        ipHash: "h64",
        ipHash56: "h56"
      })
    ).rejects.toMatchObject({ statusCode: 404, code: "PROFISSIONAL_NOT_FOUND" });
    expect(segurar).not.toHaveBeenCalled();
    expect(teto).not.toHaveBeenCalled();
    expect(prisma.reserva.create).not.toHaveBeenCalled();
  });
});
