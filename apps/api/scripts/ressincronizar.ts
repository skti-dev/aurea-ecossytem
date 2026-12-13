import "dotenv/config";
import "reflect-metadata";
import { container } from "../src/container";
import { prisma } from "../src/shared/infra/prisma/client";
import { cobrancaConfigurada, obterStripe } from "../src/shared/infra/stripe/StripeClient";
import { RessincronizarAssinaturaService } from "../src/core/billing/services/RessincronizarAssinaturaService";
import { TenantAtivoService } from "../src/core/tenants/services/TenantAtivoService";

/**
 * Ferramenta de OPERAÇÃO: puxa do Stripe o estado atual da assinatura e o grava (0013).
 *
 * ## Por que não é um subcomando de `scripts/assinatura.ts`
 *
 * Aquele script se autodeclara *"ferramenta de DESENVOLVIMENTO"* e tem `exigirBancoLocal()`,
 * que **bloqueia banco não-local**. A guarda está certa lá: ele **fabrica** estado (grava
 * `status`/`trialEndsAt`/`fimDoPeriodo` arbitrários), então apontá-lo para produção por causa
 * de um `.env` trocado estragaria cobrança de gente de verdade.
 *
 * Aqui é o oposto: este script **não inventa nada** — ele copia o que o Stripe disser, e é
 * idempotente por construção. Rodar contra produção é o objetivo declarado, porque o incidente
 * que ele conserta (webhook perdido) acontece lá. Enfiá-lo no outro, atrás de um `--forcar`,
 * seria reintroduzir com outro nome o `psql` da operação que a 0008 aboliu — e um `--forcar`
 * que a operação digita toda semana deixa de ser aviso e vira ruído.
 *
 * ⚠️ Agir sobre assinatura pela **área administrativa** é a forma certa disso, e está
 * registrada como dívida no roadmap. Este script é a ponte até lá, não o destino.
 *
 * ## Invariantes
 *
 * 1. cada ressincronização é escopada a `(tenantId, moduleKey)` e recusa (nunca "corrige")
 *    quando o objeto do Stripe não pertence ao customer daquele tenant;
 * 2. ⚠️ **fora do HTTP não existe `withTenant`**, então o freio de PLATAFORMA (tenant
 *    suspenso) não é aplicado de graça. `TenantAtivoService` é esse freio alcançável daqui —
 *    a mesma decisão que o worker de notificação já tomou. Sem ele, tenant suspenso por fraude
 *    seguiria consumindo chamada ao Stripe e tendo a assinatura reescrita, a cada rodada.
 *
 * Uso:
 *   pnpm --filter @aurea/api ressincronizar diagnostico
 *   pnpm --filter @aurea/api ressincronizar <slug>
 *   pnpm --filter @aurea/api ressincronizar --todos
 */

const MODULO = "agendamento";

/** Data legível, ou um travessão. O operador lê isto às pressas, num incidente. */
const quando = (d: Date | null | undefined) =>
  d ? d.toISOString().replace("T", " ").slice(0, 16) : "—";

const dias = (d: Date | null | undefined) =>
  d ? Math.floor((Date.now() - d.getTime()) / 86_400_000) : null;

/**
 * Retrato do que sabemos contra o que o Stripe sabe — sem tocar em nada.
 *
 * As duas perguntas que ele responde e que o banco sozinho não responde:
 * "há quanto tempo não ouvimos o Stripe?" e "existe endpoint cadastrado?". A segunda foi a
 * causa raiz do incidente de 2026-09-24, e nenhum código nosso a detectava.
 */
async function diagnostico() {
  const linhas = await prisma.subscription.findMany({
    include: { tenant: { select: { slug: true, nome: true, status: true } } },
    orderBy: { updatedAt: "desc" }
  });

  console.log("\nAssinaturas (o que NÓS achamos):\n");
  for (const l of linhas) {
    console.log(
      `  ${l.tenant.slug.padEnd(24)} ${l.status.padEnd(10)} ` +
        `fimDoPeriodo ${quando(l.fimDoPeriodo)}  ` +
        `sincronizado ${quando(l.sincronizadoEm)}` +
        `${l.tenant.status !== "ativo" ? `  [tenant ${l.tenant.status}]` : ""}`
    );
  }

  const ultimo = await prisma.stripeWebhookEvent.findFirst({
    orderBy: { recebidoEm: "desc" },
    select: { recebidoEm: true }
  });
  const silencio = dias(ultimo?.recebidoEm);

  console.log(
    `\nÚltimo webhook recebido: ${quando(ultimo?.recebidoEm)}` +
      (silencio === null ? "  (ledger vazio)" : `  (há ${silencio} dia(s))`)
  );

  if (!cobrancaConfigurada()) {
    console.log("Endpoints no Stripe: não conferido — cobrança não configurada.\n");
    return;
  }

  /**
   * ⚠️ "Não consegui conferir" e "não há endpoint" precisam ser DISTINGUÍVEIS.
   *
   * Uma chave restrita (sem `webhook_endpoint:read`) devolve erro ou lista vazia — e "vazio" é
   * exatamente o sintoma da causa raiz. Confundir os dois tornaria este diagnóstico pior que
   * inútil: ele diria "está tudo bem" com a mesma cara com que diria "está tudo errado".
   */
  try {
    const eps = await obterStripe().webhookEndpoints.list({ limit: 10 });
    if (eps.data.length === 0) {
      console.log(
        "\n🔴 NENHUM endpoint de webhook cadastrado na conta do Stripe.\n" +
          "   Sem endpoint o Stripe não entrega e não retenta — os eventos se perdem.\n" +
          "   Ver o runbook em apps/api/.env.example.\n"
      );
      return;
    }
    console.log("\nEndpoints no Stripe:");
    for (const ep of eps.data) {
      console.log(`  ${ep.status.padEnd(9)} ${ep.url}`);
    }
    console.log("");
  } catch (erro) {
    console.log(
      `\n⚠️  Não foi possível conferir os endpoints (${(erro as Error).message}).\n` +
        "   Isso NÃO é o mesmo que 'não há endpoint' — a chave pode não ter permissão de\n" +
        "   webhook_endpoint:read. Confira no dashboard.\n"
    );
  }
}

async function ressincronizar(slug: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (!tenant) {
    console.error(`\n❌ Tenant "${slug}" não existe.\n`);
    process.exitCode = 1;
    return;
  }

  // Freio de plataforma (ver o docstring do arquivo). Um tenant suspenso não tem a assinatura
  // mexida por nós — nem para corrigir.
  if (!(await container.resolve(TenantAtivoService).execute(tenant.id))) {
    console.log(`  ${slug.padEnd(24)} pulado — tenant não está ativo`);
    return;
  }

  const desfecho = await container
    .resolve(RessincronizarAssinaturaService)
    .execute({ tenantId: tenant.id, moduleKey: MODULO });

  const detalhe =
    desfecho.resultado === "aplicado"
      ? `status ${desfecho.status}, fimDoPeriodo ${quando(desfecho.fimDoPeriodo)}`
      : "";

  console.log(`  ${slug.padEnd(24)} ${desfecho.resultado.padEnd(20)} ${detalhe}`);
}

async function todos() {
  const linhas = await prisma.subscription.findMany({
    where: { moduleKey: MODULO },
    include: { tenant: { select: { slug: true } } }
  });

  console.log(`\nRessincronizando ${linhas.length} assinatura(s):\n`);
  for (const l of linhas) {
    await ressincronizar(l.tenant.slug);
  }
  console.log("");
}

async function main() {
  const [comando] = process.argv.slice(2);

  if (!comando) {
    console.log("\nUso:");
    console.log("  pnpm --filter @aurea/api ressincronizar diagnostico");
    console.log("  pnpm --filter @aurea/api ressincronizar <slug>");
    console.log("  pnpm --filter @aurea/api ressincronizar --todos\n");
    return;
  }

  if (comando === "diagnostico") {
    await diagnostico();
    return;
  }

  if (comando === "--todos") {
    await todos();
    return;
  }

  console.log("");
  await ressincronizar(comando);
  console.log("");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
