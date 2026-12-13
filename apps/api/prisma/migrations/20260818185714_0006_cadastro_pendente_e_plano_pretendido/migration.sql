-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "planoPretendido" TEXT;

-- CreateTable
CREATE TABLE "cadastros_pendentes" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "nomeEstabelecimento" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "senhaHash" TEXT NOT NULL,
    "planoPretendido" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "envios" INTEGER NOT NULL DEFAULT 1,
    "ultimoEnvioEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cadastros_pendentes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cadastros_pendentes_email_key" ON "cadastros_pendentes"("email");

-- CreateIndex
CREATE UNIQUE INDEX "cadastros_pendentes_tokenHash_key" ON "cadastros_pendentes"("tokenHash");

-- CreateIndex
CREATE INDEX "cadastros_pendentes_expiraEm_idx" ON "cadastros_pendentes"("expiraEm");
