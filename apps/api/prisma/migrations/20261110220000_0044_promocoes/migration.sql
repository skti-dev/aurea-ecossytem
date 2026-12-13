-- CreateEnum
CREATE TYPE "TipoDesconto" AS ENUM ('percentual', 'valor');

-- AlterTable
ALTER TABLE "agendamento_reserva_servicos" ADD COLUMN     "promocaoNome" TEXT,
ADD COLUMN     "valorCheioCentavos" INTEGER;

-- CreateTable
CREATE TABLE "agendamento_promocoes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipoDesconto" "TipoDesconto" NOT NULL,
    "desconto" INTEGER NOT NULL,
    "todosServicos" BOOLEAN NOT NULL,
    "dataInicio" TEXT NOT NULL,
    "dataFim" TEXT NOT NULL,
    "diasSemana" "DiaSemana"[],
    "horaInicio" TEXT,
    "horaFim" TEXT,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_promocoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamento_promocao_servicos" (
    "tenantId" TEXT NOT NULL,
    "promocaoId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,

    CONSTRAINT "agendamento_promocao_servicos_pkey" PRIMARY KEY ("promocaoId","servicoId")
);

-- CreateIndex
CREATE INDEX "agendamento_promocoes_tenantId_idx" ON "agendamento_promocoes"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_promocoes_tenantId_ativa_dataFim_idx" ON "agendamento_promocoes"("tenantId", "ativa", "dataFim");

-- CreateIndex
CREATE INDEX "agendamento_promocao_servicos_tenantId_idx" ON "agendamento_promocao_servicos"("tenantId");

-- CreateIndex
CREATE INDEX "agendamento_promocao_servicos_tenantId_servicoId_idx" ON "agendamento_promocao_servicos"("tenantId", "servicoId");

-- AddForeignKey
ALTER TABLE "agendamento_promocao_servicos" ADD CONSTRAINT "agendamento_promocao_servicos_promocaoId_fkey" FOREIGN KEY ("promocaoId") REFERENCES "agendamento_promocoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_promocao_servicos" ADD CONSTRAINT "agendamento_promocao_servicos_servicoId_fkey" FOREIGN KEY ("servicoId") REFERENCES "agendamento_servicos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

