-- CreateTable
CREATE TABLE "platform_admins" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "senhaHash" TEXT NOT NULL,
    "senhaAlteradaEm" TIMESTAMP(3) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "totpSecretCifrado" TEXT,
    "totpAtivadoEm" TIMESTAMP(3),
    "falhasTotp" INTEGER NOT NULL DEFAULT 0,
    "bloqueadoAte" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "codigos_recuperacao_admin" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "codigos_recuperacao_admin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auditoria_admin" (
    "id" TEXT NOT NULL,
    "adminId" TEXT,
    "adminEmail" TEXT NOT NULL,
    "acao" TEXT NOT NULL,
    "tenantId" TEXT,
    "motivo" TEXT,
    "resultado" TEXT NOT NULL,
    "ip" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_admin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_admins_email_key" ON "platform_admins"("email");

-- CreateIndex
CREATE UNIQUE INDEX "codigos_recuperacao_admin_codigoHash_key" ON "codigos_recuperacao_admin"("codigoHash");

-- CreateIndex
CREATE INDEX "codigos_recuperacao_admin_adminId_idx" ON "codigos_recuperacao_admin"("adminId");

-- CreateIndex
CREATE INDEX "auditoria_admin_criadoEm_idx" ON "auditoria_admin"("criadoEm");

-- CreateIndex
CREATE INDEX "auditoria_admin_tenantId_idx" ON "auditoria_admin"("tenantId");

-- CreateIndex
CREATE INDEX "auditoria_admin_adminId_idx" ON "auditoria_admin"("adminId");

-- AddForeignKey
ALTER TABLE "codigos_recuperacao_admin" ADD CONSTRAINT "codigos_recuperacao_admin_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "platform_admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;
