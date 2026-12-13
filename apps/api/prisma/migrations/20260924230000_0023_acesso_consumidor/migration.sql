-- CreateTable
CREATE TABLE "agendamento_consumidores" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "nome" TEXT,
    "telefone" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_consumidores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_codigos_acesso" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "ultimoEnvioEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_codigos_acesso_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_sessoes_consumidor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "consumidorId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "renovadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_sessoes_consumidor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_consumidores_tenantId_email_key" ON "agendamento_consumidores"("tenantId", "email");

-- CreateIndex
CREATE INDEX "agendamento_codigos_acesso_expiraEm_idx" ON "agendamento_codigos_acesso"("expiraEm");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_codigos_acesso_tenantId_email_key" ON "agendamento_codigos_acesso"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_sessoes_consumidor_tokenHash_key" ON "agendamento_sessoes_consumidor"("tokenHash");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_consumidor_tenantId_idx" ON "agendamento_sessoes_consumidor"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_consumidor_consumidorId_idx" ON "agendamento_sessoes_consumidor"("consumidorId");

-- CreateIndex
CREATE INDEX "agendamento_sessoes_consumidor_expiraEm_idx" ON "agendamento_sessoes_consumidor"("expiraEm");

-- AddForeignKey
ALTER TABLE "agendamento_sessoes_consumidor" ADD CONSTRAINT "agendamento_sessoes_consumidor_consumidorId_fkey" FOREIGN KEY ("consumidorId") REFERENCES "agendamento_consumidores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

