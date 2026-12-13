-- 0005 (Stripe Billing) — migration ADITIVA: só colunas anuláveis, booleanos com default e
-- uma tabela nova. Nenhum backfill, nenhuma linha existente tocada, nenhum NOT NULL sem
-- default sobre tabela com dados. Rollback = dropar o que está aqui.

-- AlterTable
ALTER TABLE "module_catalog" ADD COLUMN     "stripePriceId" TEXT;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "cancelaNoFimDoPeriodo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cobrancaSincronizadaEm" TIMESTAMP(3),
ADD COLUMN     "fimDoPeriodo" TIMESTAMP(3),
ADD COLUMN     "pagamentoPendente" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sincronizadoEm" TIMESTAMP(3),
ADD COLUMN     "stripeSubscriptionId" TEXT;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "stripeCustomerId" TEXT;

-- CreateTable
CREATE TABLE "stripe_webhook_events" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "tenantId" TEXT,
    "resultado" TEXT NOT NULL,
    "recebidoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stripe_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stripe_webhook_events_tenantId_idx" ON "stripe_webhook_events"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_stripeSubscriptionId_key" ON "subscriptions"("stripeSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_stripeCustomerId_key" ON "tenants"("stripeCustomerId");

