-- CreateTable
CREATE TABLE "agendamento_personalizacao" (
    "tenantId" TEXT NOT NULL,
    "corPrimaria" TEXT NOT NULL DEFAULT '#6366F1',
    "iconePreset" TEXT NOT NULL DEFAULT 'aurea',
    "rotulos" JSONB NOT NULL DEFAULT '{}',
    "logoKey" TEXT,
    "iconeFundoKey" TEXT,
    "midiaPrefixo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamento_personalizacao_pkey" PRIMARY KEY ("tenantId")
);
