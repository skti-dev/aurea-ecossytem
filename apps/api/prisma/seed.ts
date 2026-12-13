import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { DIAS_TRIAL } from "@aurea/contracts";

const prisma = new PrismaClient();

/**
 * Semente mínima: catálogo de módulos + 1 tenant demo com assinatura trial.
 *
 * ⚠️ **Com `NODE_ENV=production`, só o catálogo** (core/0037, CR5). O demo é uma conta `owner@demo.local` com senha
 * PÚBLICA (`demo1234`, está no repo): rodado contra o banco de produção, abriria uma conta para quem leu o código. E o
 * seed é a única fonte do catálogo de planos, então ele precisa poder rodar lá.
 */
async function main() {
  await prisma.moduleCatalog.upsert({
    where: { key: "agendamento" },
    update: {},
    create: {
      key: "agendamento",
      nome: "Agendamento",
      descricao: "Agendamento online para estabelecimentos."
    }
  });

  /**
   * Planos do agendamento (0005). O `stripePriceId` fica NULO de propósito: quem preenche é
   * quem configura o ambiente, colando o `price_...` (ou o `prod_...`) criado no dashboard do
   * Stripe. O seed não inventa preço nem cria nada na conta de ninguém.
   *
   * ⚠️ As envs STRIPE_PRICE_* são rede só para VENDER. Descobrir qual plano foi comprado, a
   * partir do preço que chega no webhook, consulta só este catálogo — então deixar as linhas
   * sem ponteiro faz o `planoKey` nunca mudar, mesmo com o pagamento entrando.
   *
   * `update` traz nome/descrição/ordem/destaque para não deixar um ambiente antigo com o texto
   * velho — mas NÃO toca em `stripePriceId`, que é configuração local e seria apagada.
   */
  const planos = [
    {
      key: "basico",
      nome: "Básico",
      descricao: "O essencial para receber agendamentos online.",
      ordem: 1,
      destaque: false
    },
    {
      key: "standard",
      nome: "Standard",
      descricao: "Para quem já tem agenda cheia e uma equipe.",
      ordem: 2,
      destaque: true
    },
    {
      key: "premium",
      nome: "Premium",
      descricao: "Tudo do Standard, sem limites.",
      ordem: 3,
      destaque: false
    }
  ];

  for (const plano of planos) {
    const { key, ...campos } = plano;
    await prisma.planoCatalog.upsert({
      where: { moduleKey_key: { moduleKey: "agendamento", key } },
      update: campos,
      create: { moduleKey: "agendamento", key, ...campos }
    });
  }

  if (process.env.NODE_ENV === "production") {
    console.log("Seed concluído (produção): catálogo + 3 planos (sem price_ — cole o seu). Tenant demo NÃO criado.");
    return;
  }

  const tenant = await prisma.tenant.upsert({
    where: { slug: "demo" },
    update: {},
    create: { nome: "Estabelecimento Demo", slug: "demo" }
  });

  await prisma.user.upsert({
    where: { email: "owner@demo.local" },
    update: {},
    create: {
      tenantId: tenant.id,
      nome: "Dono Demo",
      email: "owner@demo.local",
      senhaHash: await bcrypt.hash("demo1234", 10),
      role: "owner"
    }
  });

  await prisma.subscription.upsert({
    where: {
      tenantId_moduleKey: { tenantId: tenant.id, moduleKey: "agendamento" }
    },
    update: {},
    create: {
      tenantId: tenant.id,
      moduleKey: "agendamento",
      status: "trial",
      // ⚠️ COM PRAZO, igual ao onboarding (`CriarEstabelecimentoService`). Sem esta data a
      // linha cai no fail-open de `derivarEstadoAssinatura` e o teste vira infinito — um
      // ambiente novo nasceria com o portão da 0004 permanentemente aberto, que é exatamente
      // o bug que a 0004 existiu para matar. A demo atual só tem prazo porque a migration de
      // backfill passou por ela; um banco criado do zero não teria essa sorte.
      trialEndsAt: new Date(Date.now() + DIAS_TRIAL * 24 * 60 * 60 * 1000)
    }
  });

  console.log(
    "Seed concluído: catálogo + 3 planos (sem price_ — cole o seu) + tenant demo + trial."
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
