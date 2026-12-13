-- CreateEnum
CREATE TYPE "StatusReserva" AS ENUM ('hold', 'confirmada', 'cancelada');

-- CreateTable
CREATE TABLE "agendamento_reservas" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "profissionalId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,
    "status" "StatusReserva" NOT NULL DEFAULT 'hold',
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3) NOT NULL,
    "consumidorNome" TEXT,
    "consumidorContato" TEXT,
    "token" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_reservas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_reservas_token_key" ON "agendamento_reservas"("token");

-- CreateIndex
CREATE INDEX "agendamento_reservas_tenantId_idx" ON "agendamento_reservas"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_reservas_tenantId_profissionalId_inicio_idx" ON "agendamento_reservas"("tenantId", "profissionalId", "inicio");

-- CreateIndex
CREATE INDEX "agendamento_reservas_tenantId_status_idx" ON "agendamento_reservas"("tenantId", "status");
