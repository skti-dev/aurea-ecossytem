-- CreateEnum
CREATE TYPE "ModoObservacao" AS ENUM ('desligada', 'opcional', 'obrigatoria');

-- AlterTable
ALTER TABLE "agendamento_tipo_opcoes" ADD COLUMN     "observacao" "ModoObservacao" NOT NULL DEFAULT 'desligada';
