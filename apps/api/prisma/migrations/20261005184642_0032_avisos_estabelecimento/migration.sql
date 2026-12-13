-- AlterTable
ALTER TABLE "agendamento_config" ADD COLUMN     "avisoCancelamentoCliente" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "avisoNovaReserva" BOOLEAN NOT NULL DEFAULT true;
