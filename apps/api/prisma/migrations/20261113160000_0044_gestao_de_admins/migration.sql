-- core/0044: gestão das contas de super-admin pela interface.

-- O alvo das ações de gestão de contas na trilha. ADD COLUMN anulável: os triggers append-only da core/0034
-- recusam UPDATE/DELETE/TRUNCATE (DML), não DDL.
ALTER TABLE "auditoria_admin" ADD COLUMN "alvoAdminEmail" TEXT;

-- Anti-replay da reautenticação por TOTP: o último passo de tempo consumido (um código, uma escrita).
ALTER TABLE "platform_admins" ADD COLUMN "totpUltimoPasso" INTEGER;
