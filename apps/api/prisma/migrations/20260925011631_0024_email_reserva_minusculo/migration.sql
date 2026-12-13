-- 0024 (#112a): o e-mail da reserva passa a ser gravado aparado e em minúsculas (o contrato
-- `ConfirmarReservaInput.email` agora faz `.trim().toLowerCase()`), como o `EmailConsumidor` da
-- sessão. Este backfill traz as reservas antigas para a mesma forma, para "Minhas reservas" achá-las
-- por igualdade no índice abaixo (P3: as anônimas com o mesmo e-mail entram).
--
-- Idempotente: rodar de novo só toca linhas gravadas pelo código antigo na janela do deploy (R4).
-- Irreversível de propósito: a caixa original se perde e não é usada para nada (R3).
UPDATE "agendamento_reservas"
   SET "consumidorEmail" = lower(btrim("consumidorEmail"))
 WHERE "consumidorEmail" IS NOT NULL
   AND "consumidorEmail" <> lower(btrim("consumidorEmail"));

-- CreateIndex
CREATE INDEX "agendamento_reservas_tenantId_consumidorEmail_idx" ON "agendamento_reservas"("tenantId", "consumidorEmail");
