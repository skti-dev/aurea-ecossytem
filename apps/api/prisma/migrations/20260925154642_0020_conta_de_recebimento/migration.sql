-- CreateTable
CREATE TABLE "conta_recebimento" (
    "tenantId" TEXT NOT NULL,
    "stripeContaId" TEXT NOT NULL,
    "cadastroEnviado" BOOLEAN NOT NULL DEFAULT false,
    "cobrancasHabilitadas" BOOLEAN NOT NULL DEFAULT false,
    "repassesHabilitados" BOOLEAN NOT NULL DEFAULT false,
    "pixAtivo" BOOLEAN NOT NULL DEFAULT false,
    "recusada" BOOLEAN NOT NULL DEFAULT false,
    "pendenciasAbertas" INTEGER NOT NULL DEFAULT 0,
    "prazoPendencias" TIMESTAMP(3),
    "desconectadaEm" TIMESTAMP(3),
    "semAcessoDesde" TIMESTAMP(3),
    "carimboStripeEm" TIMESTAMP(3),
    "sincronizadoEm" TIMESTAMP(3),
    "verificadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conta_recebimento_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "stripe_connect_eventos" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "stripeContaId" TEXT,
    "tenantId" TEXT,
    "resultado" TEXT NOT NULL,
    "recebidoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stripe_connect_eventos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "conta_recebimento_stripeContaId_key" ON "conta_recebimento"("stripeContaId");

-- CreateIndex
CREATE INDEX "stripe_connect_eventos_tenantId_idx" ON "stripe_connect_eventos"("tenantId");

-- AddForeignKey
ALTER TABLE "conta_recebimento" ADD CONSTRAINT "conta_recebimento_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
