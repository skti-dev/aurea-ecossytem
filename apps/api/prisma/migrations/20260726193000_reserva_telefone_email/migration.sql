-- Reserva (0003): separa o "contato" único (e-mail OU telefone) em dois campos —
-- telefone (E.164, canal primário de confirmação/lembrete) e e-mail (opcional).
-- Preserva os dados existentes: contato com "@" vira e-mail; o restante vira telefone.

ALTER TABLE "agendamento_reservas" ADD COLUMN "consumidorTelefone" TEXT;
ALTER TABLE "agendamento_reservas" ADD COLUMN "consumidorEmail" TEXT;

UPDATE "agendamento_reservas"
SET "consumidorEmail" = "consumidorContato"
WHERE "consumidorContato" LIKE '%@%';

UPDATE "agendamento_reservas"
SET "consumidorTelefone" = "consumidorContato"
WHERE "consumidorContato" IS NOT NULL AND "consumidorContato" NOT LIKE '%@%';

ALTER TABLE "agendamento_reservas" DROP COLUMN "consumidorContato";
