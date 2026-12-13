-- agendamento/0030: prazo de devolução, reembolso parcial, carimbos do histórico e contestação.

-- CreateEnum
CREATE TYPE "SituacaoContestacao" AS ENUM ('consulta', 'aberta', 'ganha', 'perdida', 'encerrada');

-- AlterTable
ALTER TABLE "agendamento_config" ADD COLUMN     "prazoReembolsoHoras" INTEGER NOT NULL DEFAULT 24;

-- AlterTable
ALTER TABLE "agendamento_sessoes_pagamento" ADD COLUMN     "devolucaoAvisadaEm" TIMESTAMP(3),
ADD COLUMN     "encerradaEm" TIMESTAMP(3),
ADD COLUMN     "prazoReembolsoHoras" INTEGER,
ADD COLUMN     "reembolsoDevolveTarifa" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reembolsoFalhouEm" TIMESTAMP(3),
ADD COLUMN     "reembolsoValorCentavos" INTEGER;

-- CreateTable
CREATE TABLE "agendamento_contestacoes_pagamento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessaoId" TEXT NOT NULL,
    "stripeContaId" TEXT NOT NULL,
    "stripeDisputeId" TEXT NOT NULL,
    "situacao" "SituacaoContestacao" NOT NULL,
    "statusStripe" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "valorCentavos" INTEGER NOT NULL,
    "prazoRespostaEm" TIMESTAMP(3),
    "abertaEm" TIMESTAMP(3) NOT NULL,
    "encerradaEm" TIMESTAMP(3),
    "verificadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_contestacoes_pagamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_contestacoes_pagamento_stripeDisputeId_key" ON "agendamento_contestacoes_pagamento"("stripeDisputeId");

-- CreateIndex
CREATE INDEX "agendamento_contestacoes_pagamento_tenantId_idx" ON "agendamento_contestacoes_pagamento"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_contestacoes_pagamento_tenantId_situacao_idx" ON "agendamento_contestacoes_pagamento"("tenantId", "situacao");

-- CreateIndex
CREATE INDEX "agendamento_contestacoes_pagamento_sessaoId_idx" ON "agendamento_contestacoes_pagamento"("sessaoId");

-- CreateIndex
CREATE INDEX "agendamento_contestacoes_pagamento_situacao_prazoRespostaEm_idx" ON "agendamento_contestacoes_pagamento"("situacao", "prazoRespostaEm");

-- AddForeignKey
ALTER TABLE "agendamento_contestacoes_pagamento" ADD CONSTRAINT "agendamento_contestacoes_pagamento_sessaoId_fkey" FOREIGN KEY ("sessaoId") REFERENCES "agendamento_sessoes_pagamento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Passo de dados (#136): nenhum e-mail "pagamento devolvido" retroativo para as devoluções anteriores à 0030.
UPDATE "agendamento_sessoes_pagamento" SET "devolucaoAvisadaEm" = now() WHERE "status" = 'reembolsada';
