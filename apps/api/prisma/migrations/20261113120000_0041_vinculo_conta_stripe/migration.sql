-- core/0041 — vincular a conta Stripe que o lojista já tem (#132), pelo OAuth do Connect.
-- Aditiva: as contas de hoje são todas `criada`; o carimbo de "já cobrou" é preenchido pelo backfill abaixo.

-- CreateEnum
CREATE TYPE "OrigemContaRecebimento" AS ENUM ('criada', 'vinculada');

-- AlterTable
ALTER TABLE "conta_recebimento" ADD COLUMN "origem" "OrigemContaRecebimento" NOT NULL DEFAULT 'criada',
ADD COLUMN "cobrancasHabilitadasDesde" TIMESTAMP(3),
ADD COLUMN "vinculadaEm" TIMESTAMP(3);

-- Backfill (C12): "esta conta já cobrou" = cobranças habilitadas agora OU alguma sessão de pagamento do Aurea com ela.
UPDATE "conta_recebimento" c
SET "cobrancasHabilitadasDesde" = COALESCE(c."sincronizadoEm", CURRENT_TIMESTAMP)
WHERE c."cobrancasHabilitadas" = true
   OR EXISTS (
     SELECT 1 FROM "agendamento_sessoes_pagamento" s
     WHERE s."tenantId" = c."tenantId" AND s."stripeContaId" = c."stripeContaId"
   );

-- CreateTable
CREATE TABLE "estados_oauth_recebimento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estados_oauth_recebimento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "estados_oauth_recebimento_tenantId_key" ON "estados_oauth_recebimento"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "estados_oauth_recebimento_stateHash_key" ON "estados_oauth_recebimento"("stateHash");

-- CreateIndex
CREATE INDEX "estados_oauth_recebimento_expiraEm_idx" ON "estados_oauth_recebimento"("expiraEm");
