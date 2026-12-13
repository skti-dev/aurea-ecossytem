-- AlterTable
ALTER TABLE "agendamento_disponibilidade" ALTER COLUMN "profissionalId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "agendamento_profissionais" ADD COLUMN     "segueExpedienteGeral" BOOLEAN NOT NULL DEFAULT true;

-- Data migration (0007): profissionais que JÁ têm faixas próprias passam a "específicos"
-- (segueExpedienteGeral = false); os demais nascem seguindo o geral (default true).
UPDATE "agendamento_profissionais" p
SET "segueExpedienteGeral" = false
WHERE EXISTS (
  SELECT 1 FROM "agendamento_disponibilidade" d
  WHERE d."profissionalId" = p."id"
);
