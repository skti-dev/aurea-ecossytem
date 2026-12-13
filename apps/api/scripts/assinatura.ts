import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import {
  DIAS_GRACA,
  DIAS_TRIAL,
  PlanoKey,
  derivarEstadoAssinatura
} from "@aurea/contracts";

/**
 * Ferramenta de DESENVOLVIMENTO para pôr a assinatura de um tenant num estado específico e
 * testar o paywall, a faixa de aviso, a carve-out e o checkout sem esperar 14 dias.
 *
 * ⚠️ Não é área administrativa — isso é o item #15 do roadmap. Este script existe porque, até
 * ela chegar, a alternativa era `UPDATE` escrito à mão em cada teste, que é fácil de errar e
 * não deixa rastro do que foi mexido.
 *
 * PRINCÍPIO: o script escreve as **entradas** (`status`, `trialEndsAt`, `fimDoPeriodo`), nunca
 * o estado derivado. Quem traduz entrada em estado continua sendo `derivarEstadoAssinatura`,
 * em `@aurea/contracts` — se este script tivesse a própria noção de "vencida", ele poderia
 * fabricar um estado que o sistema real nunca produz, e o teste passaria a validar a ficção.
 * Por isso ele imprime, ao final, o estado que a função pura devolve para o que foi gravado.
 *
 * Uso:
 *   pnpm --filter @aurea/api assinatura                      # lista todos os tenants
 *   pnpm --filter @aurea/api assinatura demo em_teste
 *   pnpm --filter @aurea/api assinatura demo em_graca
 *   pnpm --filter @aurea/api assinatura demo vencida
 *   pnpm --filter @aurea/api assinatura demo encerrada
 *   pnpm --filter @aurea/api assinatura demo ativa premium
 *   pnpm --filter @aurea/api assinatura demo cancelando
 *   pnpm --filter @aurea/api assinatura demo pagamento_falhou
 *   pnpm --filter @aurea/api assinatura demo pagamento_ok
 */

const prisma = new PrismaClient();
const DIA_MS = 24 * 60 * 60 * 1000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA_MS);

const MODULO = "agendamento";

/**
 * Cada alvo grava as ENTRADAS que fazem a regra pura chegar naquele estado.
 *
 * `ativa` também zera `pagamentoPendente` e empurra `fimDoPeriodo` para a frente, senão o teto
 * do período pago (ajuste A1) cortaria o acesso logo depois de "ativar".
 */
const ALVOS = {
  em_teste: () => ({
    status: "trial" as const,
    trialEndsAt: daqui(DIAS_TRIAL),
    fimDoPeriodo: null,
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /** Teste vencido ontem: dentro da tolerância, acesso mantido, faixa de aviso ligada. */
  em_graca: () => ({
    status: "trial" as const,
    trialEndsAt: daqui(-1),
    fimDoPeriodo: null,
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /** Teste e tolerância esgotados: paywall, e a carve-out ainda dentro dos 90 dias. */
  vencida: () => ({
    status: "trial" as const,
    trialEndsAt: daqui(-(DIAS_GRACA + 1)),
    fimDoPeriodo: null,
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /**
   * Graça do PERÍODO PAGO (0013) — o estado do `demo` em 2026-09-24, e o que a 0005 nunca
   * conseguiu montar aqui.
   *
   * ⚠️ `em_graca` e `vencida` acima são **os dois de teste** (`status: "trial"`), então até a
   * 0013 não havia como pôr a tela na graça de quem PAGOU — que é exatamente onde ela dizia
   * "seu teste terminou" a um assinante. Sem estes dois alvos, os textos novos não são
   * verificáveis por ninguém.
   *
   * `trialEndsAt: null` de propósito: este lojista nunca testou.
   */
  em_graca_pago: () => ({
    status: "ativa" as const,
    trialEndsAt: null,
    fimDoPeriodo: daqui(-1),
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /** Período pago vencido + tolerância esgotada: paywall de quem pagava. */
  vencida_pago: () => ({
    status: "ativa" as const,
    trialEndsAt: null,
    fimDoPeriodo: daqui(-(DIAS_GRACA + 1)),
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /** Assinatura encerrada COM âncora — é o caso em que a carve-out de 90 dias vale. */
  encerrada: () => ({
    status: "cancelada" as const,
    trialEndsAt: null,
    fimDoPeriodo: daqui(-1),
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /** Paga e em dia. Simula o que o webhook escreveria — útil sem passar pelo Stripe. */
  ativa: () => ({
    status: "ativa" as const,
    trialEndsAt: null,
    fimDoPeriodo: daqui(30),
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: false
  }),
  /**
   * Cancelou no portal e está terminando o período pago: acesso MANTIDO até a data, com a
   * tela avisando até quando. Alcançar este estado pelo Stripe exige cancelar de verdade e
   * esperar o webhook — e, por causa da idempotência por `event.id`, reprocessar o mesmo
   * evento não repete o efeito.
   */
  cancelando: () => ({
    status: "ativa" as const,
    trialEndsAt: null,
    fimDoPeriodo: daqui(20),
    pagamentoPendente: false,
    cancelaNoFimDoPeriodo: true
  }),
  /** Cobrança falhou: acesso mantido, aviso ligado. Testa a separação aviso × acesso. */
  pagamento_falhou: () => ({ pagamentoPendente: true }),
  pagamento_ok: () => ({ pagamentoPendente: false })
} satisfies Record<string, () => Record<string, unknown>>;

type Alvo = keyof typeof ALVOS;

/**
 * Alvos que exigem um `Tenant.stripeCustomerId` — e por que isso não é detalhe (0013).
 *
 * **Razão de tela:** `podeGerenciarCobranca` é `Boolean(tenant.stripeCustomerId)`
 * (`ObterAssinaturaService`). Sem ele, o alvo `encerrada` produzia um paywall **sem saída
 * nenhuma** além do WhatsApp: nem botão de portal, nem — depois da 0013, que esconde a vitrine
 * quando há assinatura viva — caminho de compra. Quem testava a tela via um beco que o
 * lojista real nunca veria.
 *
 * **Razão de invariante:** o par `(status "ativa", stripeCustomerId null)` é justamente o que a
 * reconciliação da fatia B trata como suspeito, e o ramo de busca por customer **para** antes de
 * chamar o Stripe quando ele falta (senão `subscriptions.list` viria sem filtro, varrendo a
 * conta inteira). Um alvo que fabricasse esse par seria uma fábrica do estado que a invariante 1
 * existe para não ter — daí os alvos pagos nascerem com customer.
 *
 * O valor é derivado do slug e claramente falso: nenhum `cus_` do Stripe começa com `ficticio`,
 * então ninguém confunde um tenant de teste com um que passou pelo checkout de verdade.
 */
const ALVOS_COM_COBRANCA: Alvo[] = [
  "em_graca_pago",
  "vencida_pago",
  "encerrada",
  "ativa",
  "cancelando"
];

const customerFicticio = (slug: string) => `cus_ficticio_${slug}`;

/**
 * Guarda de segurança: este script ESCREVE. Rodá-lo apontando para um banco que não é o local
 * seria estragar dados de gente de verdade por causa de um `.env` trocado — e o custo de errar
 * aqui é alto justamente porque o que ele mexe é cobrança.
 */
function exigirBancoLocal() {
  const url = process.env.DATABASE_URL ?? "";
  const local = /@(localhost|127\.0\.0\.1|host\.docker\.internal)[:/]/.test(url);

  if (!local && !process.argv.includes("--forcar")) {
    console.error(
      "\n❌ DATABASE_URL não parece ser local. Este script ESCREVE na assinatura.\n" +
        "   Se é mesmo o que você quer, repita com --forcar.\n"
    );
    process.exit(1);
  }
}

async function listar() {
  const linhas = await prisma.subscription.findMany({
    include: { tenant: { select: { slug: true, nome: true, stripeCustomerId: true } } }
  });

  console.log("\nAssinaturas:\n");
  for (const linha of linhas) {
    const situacao = derivarEstadoAssinatura({
      status: linha.status,
      trialEndsAt: linha.trialEndsAt,
      fimDoPeriodo: linha.fimDoPeriodo,
      agora: new Date()
    });

    console.log(`  ${linha.tenant.slug}  (${linha.tenant.nome})`);
    console.log(`    estado    ${situacao.estado}  ${situacao.liberado ? "✅ liberado" : "⛔ cortado"}`);
    console.log(`    status    ${linha.status}   plano: ${linha.planoKey}`);
    console.log(`    teste até ${linha.trialEndsAt?.toISOString() ?? "—"}`);
    console.log(`    período   ${linha.fimDoPeriodo?.toISOString() ?? "—"}`);
    console.log(`    cobrança  ${linha.pagamentoPendente ? "⚠️ pendente" : "ok"}   customer: ${linha.tenant.stripeCustomerId ?? "—"}`);
    console.log("");
  }
}

async function aplicar(slug: string, alvo: Alvo, plano?: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (!tenant) {
    console.error(`\n❌ Tenant "${slug}" não existe.\n`);
    process.exit(1);
  }

  const dados: Record<string, unknown> = { ...ALVOS[alvo]() };

  /**
   * ⚠️ Só preenche quando falta — NUNCA sobrescreve um `cus_` de verdade. Um tenant que já
   * passou pelo checkout tem o customer real, e trocá-lo por um fictício desligaria o
   * `resolverAlvo` do webhook: os eventos daquele customer deixariam de achar o tenant, em
   * silêncio. O script é de desenvolvimento, mas o `demo` é usado com o Stripe de teste.
   */
  if (ALVOS_COM_COBRANCA.includes(alvo) && !tenant.stripeCustomerId) {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: { stripeCustomerId: customerFicticio(tenant.slug) }
    });
  }

  if (plano) {
    const parsed = PlanoKey.safeParse(plano);
    if (!parsed.success) {
      console.error(`\n❌ Plano "${plano}" inválido. Use: ${PlanoKey.options.join(" | ")}\n`);
      process.exit(1);
    }
    dados.planoKey = parsed.data;
  }

  const atualizada = await prisma.subscription.update({
    where: { tenantId_moduleKey: { tenantId: tenant.id, moduleKey: MODULO } },
    data: dados
  });

  // Imprime o estado pela MESMA função que a api e o painel usam — nunca o que o script
  // "acha" que gravou.
  const situacao = derivarEstadoAssinatura({
    status: atualizada.status,
    trialEndsAt: atualizada.trialEndsAt,
    fimDoPeriodo: atualizada.fimDoPeriodo,
    agora: new Date()
  });

  console.log(
    `\n✅ ${slug} → estado "${situacao.estado}" ` +
      `(${situacao.liberado ? "liberado" : "cortado"}), plano ${atualizada.planoKey}` +
      // 0013: a origem do prazo é o que a tela usa para escolher a HISTÓRIA. Imprimir aqui
      // evita o teste manual em que se monta um alvo e se confere a tela errada.
      `${situacao.origemDoPrazo ? `, prazo de ${situacao.origemDoPrazo}` : ""}` +
      `${atualizada.pagamentoPendente ? ", cobrança pendente" : ""}\n`
  );
}

async function main() {
  const [slug, alvo, plano] = process.argv.slice(2).filter((a) => a !== "--forcar");

  if (!slug) {
    await listar();
    console.log(`Para mudar:  pnpm --filter @aurea/api assinatura <slug> <alvo> [plano]`);
    console.log(`Alvos:       ${Object.keys(ALVOS).join(" | ")}`);
    console.log(`Planos:      ${PlanoKey.options.join(" | ")}\n`);
    return;
  }

  if (!alvo || !(alvo in ALVOS)) {
    console.error(`\n❌ Alvo inválido. Use: ${Object.keys(ALVOS).join(" | ")}\n`);
    process.exit(1);
  }

  exigirBancoLocal();
  await aplicar(slug, alvo as Alvo, plano);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
