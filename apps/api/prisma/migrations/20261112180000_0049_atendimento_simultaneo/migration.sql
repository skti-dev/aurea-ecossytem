-- agendamento/0049 — atendimento simultâneo (#94): opção por estabelecimento, desligada por padrão.
-- Aditiva: as linhas existentes ficam `false` (= regra da 0022), sem backfill.

-- AlterTable
ALTER TABLE "agendamento_config" ADD COLUMN "permiteAtendimentoSimultaneo" BOOLEAN NOT NULL DEFAULT false;
