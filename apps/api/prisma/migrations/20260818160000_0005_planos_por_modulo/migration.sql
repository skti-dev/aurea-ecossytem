-- 0005 (planos por módulo) — básico/standard/premium.
--
-- O DROP de module_catalog.stripePriceId é seguro: a coluna foi criada na migration
-- 20260818140000 do mesmo dia, nunca saiu do dev e está NULL em toda linha. O ponteiro do
-- preço passou a viver em plano_catalog, porque preço agora é por PLANO, não por módulo.
--
-- subscriptions.planoKey nasce com DEFAULT 'basico': é o plano que o TESTE libera, então as
-- linhas existentes (todas em trial) recebem exatamente o valor certo. Zero backfill.

-- AlterTable
ALTER TABLE "module_catalog" DROP COLUMN "stripePriceId";

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "planoKey" TEXT NOT NULL DEFAULT 'basico';

-- CreateTable
CREATE TABLE "plano_catalog" (
    "moduleKey" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "stripePriceId" TEXT,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "destaque" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "plano_catalog_pkey" PRIMARY KEY ("moduleKey","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "plano_catalog_stripePriceId_key" ON "plano_catalog"("stripePriceId");

-- AddForeignKey
ALTER TABLE "plano_catalog" ADD CONSTRAINT "plano_catalog_moduleKey_fkey" FOREIGN KEY ("moduleKey") REFERENCES "module_catalog"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

