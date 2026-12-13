-- CreateEnum
CREATE TYPE "DiaSemana" AS ENUM ('domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado');

-- CreateTable
CREATE TABLE "agendamento_servicos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "valorCentavos" INTEGER NOT NULL,
    "duracaoMin" INTEGER NOT NULL,
    "bufferMin" INTEGER,
    "midiaKey" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_servicos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_profissionais" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_profissionais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_profissional_servico" (
    "tenantId" TEXT NOT NULL,
    "profissionalId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,

    CONSTRAINT "agendamento_profissional_servico_pkey" PRIMARY KEY ("profissionalId","servicoId")
);

-- CreateTable
CREATE TABLE "agendamento_disponibilidade" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "profissionalId" TEXT NOT NULL,
    "diaSemana" "DiaSemana" NOT NULL,
    "horaInicio" TEXT NOT NULL,
    "horaFim" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_disponibilidade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_bloqueios" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "profissionalId" TEXT,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3) NOT NULL,
    "observacao" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_bloqueios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_config" (
    "tenantId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "antecedenciaMinHoras" INTEGER NOT NULL DEFAULT 0,
    "antecedenciaMaxDias" INTEGER NOT NULL DEFAULT 60,
    "bufferPadraoMin" INTEGER NOT NULL DEFAULT 0,
    "atendeFeriadosNacionais" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_config_pkey" PRIMARY KEY ("tenantId")
);

-- CreateIndex
CREATE INDEX "agendamento_servicos_tenantId_idx" ON "agendamento_servicos"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_profissionais_tenantId_idx" ON "agendamento_profissionais"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_profissional_servico_tenantId_idx" ON "agendamento_profissional_servico"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_profissional_servico_servicoId_idx" ON "agendamento_profissional_servico"("servicoId");

-- CreateIndex
CREATE INDEX "agendamento_disponibilidade_tenantId_idx" ON "agendamento_disponibilidade"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_disponibilidade_profissionalId_idx" ON "agendamento_disponibilidade"("profissionalId");

-- CreateIndex
CREATE INDEX "agendamento_bloqueios_tenantId_idx" ON "agendamento_bloqueios"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_bloqueios_profissionalId_idx" ON "agendamento_bloqueios"("profissionalId");

-- AddForeignKey
ALTER TABLE "agendamento_profissional_servico" ADD CONSTRAINT "agendamento_profissional_servico_profissionalId_fkey" FOREIGN KEY ("profissionalId") REFERENCES "agendamento_profissionais"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_profissional_servico" ADD CONSTRAINT "agendamento_profissional_servico_servicoId_fkey" FOREIGN KEY ("servicoId") REFERENCES "agendamento_servicos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_disponibilidade" ADD CONSTRAINT "agendamento_disponibilidade_profissionalId_fkey" FOREIGN KEY ("profissionalId") REFERENCES "agendamento_profissionais"("id") ON DELETE CASCADE ON UPDATE CASCADE;

