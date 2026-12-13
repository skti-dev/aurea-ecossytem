-- AlterTable
ALTER TABLE "agendamento_personalizacao" ADD COLUMN     "profissionalGenero" TEXT NOT NULL DEFAULT 'm',
ADD COLUMN     "servicoGenero" TEXT NOT NULL DEFAULT 'm';
