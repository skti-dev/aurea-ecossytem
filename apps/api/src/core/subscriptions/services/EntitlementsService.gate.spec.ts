import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GUARDA: `EntitlementsService.assertAtiva` NÃO faz chamada de rede (0013).
 *
 * ## O que este arquivo protege
 *
 * `assertAtiva` é o portão da invariante 2, e ele está no caminho quente de **todo** recurso de
 * módulo: cada listagem de agenda, cada slot, cada reserva do painel passa por aqui. A 0013
 * acrescentou uma chamada ao Stripe à tela de assinatura, e a tentação natural na próxima
 * feature é "já que estamos ressincronizando na leitura, por que não no gate?".
 *
 * A resposta é que isso trocaria uma dessincronia RARA por latência CONSTANTE — e, num timeout
 * do gateway, por indisponibilidade do produto inteiro. O Stripe fora do ar deixaria de ser um
 * problema de cobrança e passaria a ser um problema de agenda.
 *
 * ## Por que a forma é COMPORTAMENTAL, e não a das outras guardas da casa
 *
 * Os três gates existentes têm duas formas, e nenhuma serve aqui:
 *
 * - **stack do router** (`webhookRoutes.gate.spec.ts`, `publicRoutes.gate.spec.ts`) — não há
 *   router envolvido; isto é um serviço;
 * - **varredura de fonte + regex** (`admin/routes.gate.spec.ts`) — pegaria um `obterStripe()`
 *   escrito *neste arquivo* e perderia qualquer coisa **injetada**. Um
 *   `this.reconciliador.execute(...)` passaria verde, e é exatamente assim que a erosão
 *   aconteceria: ninguém vai escrever `fetch` dentro do `EntitlementsService`.
 *
 * Então a guarda arma armadilhas nas saídas de rede e chama o método de verdade: qualquer
 * caminho do grafo **transitivo** que tente sair para a rede estoura. É o mesmo espírito de
 * "o stack guarda, a lista documenta" — só que aplicado a um grafo de objetos em vez de a uma
 * pilha de middlewares.
 */

const { prismaMock, sondaDeRede } = vi.hoisted(() => ({
  prismaMock: { subscription: { findUnique: vi.fn() } },
  sondaDeRede: vi.fn(() => {
    throw new Error("assertAtiva foi à REDE — ver o docstring deste arquivo");
  })
}));

vi.mock("../../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

/**
 * Armadilha 1: o cliente do Stripe. Qualquer serviço do grafo que chame `obterStripe()` — para
 * `retrieve`, `list`, o que for — estoura antes de chegar na rede.
 */
vi.mock("../../../shared/infra/stripe/StripeClient", async (original) => {
  const real = await original<typeof import("../../../shared/infra/stripe/StripeClient")>();
  return { ...real, obterStripe: sondaDeRede };
});

import { container } from "../../../container";
import { EntitlementsService } from "./EntitlementsService";

container.registerInstance("PrismaClient", prismaMock);

const DIA = 86_400_000;
const daqui = (n: number) => new Date(Date.now() + n * DIA);

/** Uma linha por estado derivado — o portão tem de decidir todos sem sair da máquina. */
const LINHAS = {
  em_teste: { status: "trial", trialEndsAt: daqui(10), fimDoPeriodo: null },
  em_graca: { status: "trial", trialEndsAt: daqui(-1), fimDoPeriodo: null },
  vencida: { status: "trial", trialEndsAt: daqui(-30), fimDoPeriodo: null },
  ativa: { status: "ativa", trialEndsAt: null, fimDoPeriodo: daqui(20) },
  encerrada: { status: "cancelada", trialEndsAt: null, fimDoPeriodo: daqui(-1) }
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  sondaDeRede.mockImplementation(() => {
    throw new Error("assertAtiva foi à REDE — ver o docstring deste arquivo");
  });
});

describe("[0013] `assertAtiva` decide sem sair da máquina", () => {
  it.each(Object.keys(LINHAS) as Array<keyof typeof LINHAS>)(
    "estado %s: decide sem tocar no Stripe",
    async (estado) => {
      prismaMock.subscription.findUnique.mockResolvedValue({
        ...LINHAS[estado],
        cancelaNoFimDoPeriodo: false,
        pagamentoPendente: false,
        planoKey: "basico"
      });

      // Armadilha 2: `fetch` global. Cobre um cliente HTTP que não passe por `obterStripe`.
      const fetchOriginal = globalThis.fetch;
      globalThis.fetch = sondaDeRede as unknown as typeof fetch;

      try {
        const servico = container.resolve(EntitlementsService);
        const decidir = servico.assertAtiva("t1", "agendamento");

        // Liberado ou 402 — as duas são respostas legítimas. O que NÃO pode acontecer é o erro
        // da sonda, e é isso que a asserção separa.
        await decidir.catch((e: Error) => {
          if (e.message.includes("foi à REDE")) {
            throw e;
          }
        });
      } finally {
        globalThis.fetch = fetchOriginal;
      }

      expect(sondaDeRede).not.toHaveBeenCalled();
    }
  );

  /**
   * A sonda precisa mesmo disparar — senão o teste acima é verdadeiro por não ter armadilha
   * nenhuma armada, que é a forma clássica de um gate passar a não guardar nada.
   */
  it("a sonda de rede realmente dispara (o gate não é decorativo)", () => {
    expect(() => sondaDeRede()).toThrow("foi à REDE");
  });

  /**
   * ⚠️ O contraste que dá sentido ao gate: a tela de assinatura PODE sair para a rede, e sai.
   * A linha que separa as duas não é "serviço de assinatura" — é "está no caminho quente?".
   */
  it("o portão usa só o banco: uma consulta, nenhuma ida ao gateway", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      ...LINHAS.ativa,
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      planoKey: "basico"
    });

    await container.resolve(EntitlementsService).assertAtiva("t1", "agendamento");

    expect(prismaMock.subscription.findUnique).toHaveBeenCalledTimes(1);
    expect(sondaDeRede).not.toHaveBeenCalled();
  });
});
