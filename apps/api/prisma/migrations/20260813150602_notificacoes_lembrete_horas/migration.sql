-- Notificações (0006): antecedência do lembrete por tenant, em horas (0 = desliga).
-- Coluna aditiva com default; reservas/config existentes herdam 24h.

ALTER TABLE "agendamento_config" ADD COLUMN "lembreteHorasAntes" INTEGER NOT NULL DEFAULT 24;
