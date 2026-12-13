-- CreateTable
CREATE TABLE "historico_nome_estabelecimento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nomeAnterior" TEXT NOT NULL,
    "nomeNovo" TEXT NOT NULL,
    "alteradoPor" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "historico_nome_estabelecimento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "historico_nome_estabelecimento_tenantId_criadoEm_idx" ON "historico_nome_estabelecimento"("tenantId", "criadoEm");
