-- Carrinho (0009): a Reserva passa a ser PORTADORA de N itens (ReservaServico).
-- Migração DESTRUTIVA (decisão do gate): reservas 0003 existentes são descartadas — sem
-- itens elas ficariam órfãs e a visão pública exige itens.min(1). Dev sem dado de produção.
DELETE FROM "agendamento_reservas";

-- DropIndex
DROP INDEX "agendamento_reservas_tenantId_profissionalId_inicio_idx";

-- AlterTable
ALTER TABLE "agendamento_config" ADD COLUMN     "permiteServicosRepetidos" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "agendamento_reservas" DROP COLUMN "fim",
DROP COLUMN "inicio",
DROP COLUMN "profissionalId",
DROP COLUMN "servicoId";

-- CreateTable
CREATE TABLE "agendamento_reserva_servicos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reservaId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,
    "profissionalId" TEXT NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3) NOT NULL,
    "duracaoMin" INTEGER NOT NULL,
    "valorCentavos" INTEGER NOT NULL,
    "ordem" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_reserva_servicos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agendamento_reserva_servicos_tenantId_idx" ON "agendamento_reserva_servicos"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_reserva_servicos_tenantId_profissionalId_inicio_idx" ON "agendamento_reserva_servicos"("tenantId", "profissionalId", "inicio");

-- CreateIndex
CREATE INDEX "agendamento_reserva_servicos_tenantId_reservaId_idx" ON "agendamento_reserva_servicos"("tenantId", "reservaId");

-- AddForeignKey
ALTER TABLE "agendamento_reserva_servicos" ADD CONSTRAINT "agendamento_reserva_servicos_reservaId_fkey" FOREIGN KEY ("reservaId") REFERENCES "agendamento_reservas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
