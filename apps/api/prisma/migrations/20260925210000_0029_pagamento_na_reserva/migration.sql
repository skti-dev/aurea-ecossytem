-- CreateEnum
CREATE TYPE "ModoPagamentoOnline" AS ENUM ('desligado', 'opcional', 'obrigatorio');

-- CreateEnum
CREATE TYPE "MeioPagamento" AS ENUM ('cartao', 'pix');

-- CreateEnum
CREATE TYPE "StatusPagamentoReserva" AS ENUM ('em_andamento', 'pago', 'encerrado');

-- CreateEnum
CREATE TYPE "MotivoEncerramentoPagamento" AS ENUM ('expirado', 'falhou', 'no_local', 'conta_inacessivel', 'reserva_cancelada', 'limite');

-- CreateEnum
CREATE TYPE "StatusSessaoPagamento" AS ENUM ('criando', 'aberta', 'processando', 'paga', 'encerrada', 'reembolso_pendente', 'reembolsada', 'reembolso_falhou');

-- CreateEnum
CREATE TYPE "MotivoReembolso" AS ENUM ('cancelada_pelo_estabelecimento', 'horario_indisponivel', 'valor_divergente', 'sessao_encerrada', 'estabelecimento_suspenso');

-- AlterTable
ALTER TABLE "agendamento_config" ADD COLUMN     "pagamentoOnline" "ModoPagamentoOnline" NOT NULL DEFAULT 'desligado';

-- CreateTable
CREATE TABLE "agendamento_pagamentos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reservaId" TEXT NOT NULL,
    "status" "StatusPagamentoReserva" NOT NULL DEFAULT 'em_andamento',
    "motivoEncerramento" "MotivoEncerramentoPagamento",
    "valorServicosCentavos" INTEGER NOT NULL,
    "segredoHash" TEXT NOT NULL,
    "consumidorNome" TEXT NOT NULL,
    "consumidorTelefone" TEXT NOT NULL,
    "consumidorEmail" TEXT NOT NULL,
    "consumidorId" TEXT,
    "prazoMaximo" TIMESTAMP(3) NOT NULL,
    "sessoesCriadas" INTEGER NOT NULL DEFAULT 0,
    "sessaoPagaId" TEXT,
    "verificadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_pagamentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_sessoes_pagamento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pagamentoId" TEXT NOT NULL,
    "stripeContaId" TEXT NOT NULL,
    "meio" "MeioPagamento" NOT NULL,
    "status" "StatusSessaoPagamento" NOT NULL DEFAULT 'criando',
    "taxaCentavos" INTEGER NOT NULL,
    "totalCentavos" INTEGER NOT NULL,
    "tarifaPlataformaCentavos" INTEGER NOT NULL,
    "tabelaTarifas" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "checkoutSessionId" TEXT,
    "checkoutUrl" TEXT,
    "paymentIntentId" TEXT,
    "pixExpiraEm" TIMESTAMP(3),
    "pixInstrucoesUrl" TEXT,
    "pagaEm" TIMESTAMP(3),
    "motivoReembolso" "MotivoReembolso",
    "reembolsoId" TEXT,
    "reembolsoSolicitadoEm" TIMESTAMP(3),
    "reembolsadaEm" TIMESTAMP(3),
    "reembolsoExterno" BOOLEAN NOT NULL DEFAULT false,
    "reembolsoDeclaradoPor" TEXT,
    "reembolsoDeclaradoEm" TIMESTAMP(3),
    "reembolsoTentativas" INTEGER NOT NULL DEFAULT 0,
    "proximaTentativaEm" TIMESTAMP(3),
    "reembolsoFalha" TEXT,
    "tarifaPlataformaPendente" BOOLEAN NOT NULL DEFAULT false,
    "tarifaPlataformaDevolvidaEm" TIMESTAMP(3),
    "verificadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_sessoes_pagamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_pagamentos_reservaId_key" ON "agendamento_pagamentos"("reservaId");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_pagamentos_sessaoPagaId_key" ON "agendamento_pagamentos"("sessaoPagaId");

-- CreateIndex
CREATE INDEX "agendamento_pagamentos_tenantId_idx" ON "agendamento_pagamentos"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_pagamentos_tenantId_status_idx" ON "agendamento_pagamentos"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_sessoes_pagamento_checkoutSessionId_key" ON "agendamento_sessoes_pagamento"("checkoutSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_sessoes_pagamento_paymentIntentId_key" ON "agendamento_sessoes_pagamento"("paymentIntentId");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_sessoes_pagamento_reembolsoId_key" ON "agendamento_sessoes_pagamento"("reembolsoId");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_pagamento_tenantId_idx" ON "agendamento_sessoes_pagamento"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_pagamento_tenantId_status_idx" ON "agendamento_sessoes_pagamento"("tenantId", "status");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_pagamento_pagamentoId_idx" ON "agendamento_sessoes_pagamento"("pagamentoId");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_pagamento_status_expiraEm_idx" ON "agendamento_sessoes_pagamento"("status", "expiraEm");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_pagamento_status_proximaTentativaEm_idx" ON "agendamento_sessoes_pagamento"("status", "proximaTentativaEm");

-- AddForeignKey
ALTER TABLE "agendamento_pagamentos" ADD CONSTRAINT "agendamento_pagamentos_reservaId_fkey" FOREIGN KEY ("reservaId") REFERENCES "agendamento_reservas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_sessoes_pagamento" ADD CONSTRAINT "agendamento_sessoes_pagamento_pagamentoId_fkey" FOREIGN KEY ("pagamentoId") REFERENCES "agendamento_pagamentos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

