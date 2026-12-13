-- AlterTable
ALTER TABLE "agendamento_reserva_servicos" ADD COLUMN     "escolhas" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "agendamento_tipos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "multipla" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_tipos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_tipo_opcoes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tipoId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "acrescimoCentavos" INTEGER NOT NULL DEFAULT 0,
    "acrescimoMin" INTEGER NOT NULL DEFAULT 0,
    "ordem" INTEGER NOT NULL,

    CONSTRAINT "agendamento_tipo_opcoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_servico_tipos" (
    "tenantId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,
    "tipoId" TEXT NOT NULL,
    "obrigatorio" BOOLEAN NOT NULL DEFAULT false,
    "ordem" INTEGER NOT NULL,

    CONSTRAINT "agendamento_servico_tipos_pkey" PRIMARY KEY ("servicoId","tipoId")
);

-- CreateIndex
CREATE INDEX "agendamento_tipos_tenantId_idx" ON "agendamento_tipos"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_tipo_opcoes_tenantId_idx" ON "agendamento_tipo_opcoes"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_tipo_opcoes_tipoId_idx" ON "agendamento_tipo_opcoes"("tipoId");

-- CreateIndex
CREATE INDEX "agendamento_servico_tipos_tenantId_idx" ON "agendamento_servico_tipos"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_servico_tipos_tipoId_idx" ON "agendamento_servico_tipos"("tipoId");

-- AddForeignKey
ALTER TABLE "agendamento_tipo_opcoes" ADD CONSTRAINT "agendamento_tipo_opcoes_tipoId_fkey" FOREIGN KEY ("tipoId") REFERENCES "agendamento_tipos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_servico_tipos" ADD CONSTRAINT "agendamento_servico_tipos_servicoId_fkey" FOREIGN KEY ("servicoId") REFERENCES "agendamento_servicos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_servico_tipos" ADD CONSTRAINT "agendamento_servico_tipos_tipoId_fkey" FOREIGN KEY ("tipoId") REFERENCES "agendamento_tipos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
