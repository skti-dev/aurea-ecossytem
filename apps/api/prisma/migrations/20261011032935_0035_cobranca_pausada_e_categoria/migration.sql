-- AlterTable
ALTER TABLE "auditoria_admin" ADD COLUMN     "categoria" TEXT;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "cobrancaPausada" BOOLEAN NOT NULL DEFAULT false;
