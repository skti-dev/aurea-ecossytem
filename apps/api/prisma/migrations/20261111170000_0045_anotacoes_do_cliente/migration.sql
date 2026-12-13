-- CreateEnum
CREATE TYPE "TipoChaveCliente" AS ENUM ('email', 'telefone');

-- CreateTable
CREATE TABLE "agendamento_anotacoes_cliente" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chaveTipo" "TipoChaveCliente" NOT NULL,
    "chaveValor" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "autorId" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editadaEm" TIMESTAMP(3),

    CONSTRAINT "agendamento_anotacoes_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agendamento_anotacoes_cliente_tenantId_idx" ON "agendamento_anotacoes_cliente"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_anotacoes_cliente_tenantId_chaveTipo_chaveValor_idx" ON "agendamento_anotacoes_cliente"("tenantId", "chaveTipo", "chaveValor", "criadaEm");
