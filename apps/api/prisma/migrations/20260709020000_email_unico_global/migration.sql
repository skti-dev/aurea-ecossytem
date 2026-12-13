-- E-mail do usuário passa a ser único GLOBALMENTE (login sem slug do tenant).
-- Remove a unicidade composta por (tenantId, email) e cria unicidade só por email.

-- DropIndex
DROP INDEX "users_tenantId_email_key";

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
