-- AlterTable
ALTER TABLE "users" ADD COLUMN     "senhaAlteradaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- BACKFILL (0007) — ⚠️ NÃO REMOVER. O `DEFAULT CURRENT_TIMESTAMP` acima preenche as linhas
-- existentes com o instante da migration, e `senhaAlteradaEm` é comparado com o `iat` do JWT
-- no `ensureAuthenticated`. Sem esta linha, TODA sessão viva no momento do deploy passa a ter
-- `iat` anterior a `senhaAlteradaEm` e é revogada: o deploy desloga a base inteira.
--
-- `createdAt` é o valor semanticamente verdadeiro (a senha foi definida quando a conta
-- nasceu) e nenhum `iat` vivo pode ser anterior a ele. Mesmo princípio que manteve
-- `LoginInput.senha` em `min(1)` na 0006: ninguém é trancado para fora por um deploy.
UPDATE "users" SET "senhaAlteradaEm" = "createdAt";

-- CreateTable
CREATE TABLE "tokens_redefinicao_senha" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "envios" INTEGER NOT NULL DEFAULT 1,
    "ultimoEnvioEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tokens_redefinicao_senha_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tokens_redefinicao_senha_userId_key" ON "tokens_redefinicao_senha"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "tokens_redefinicao_senha_tokenHash_key" ON "tokens_redefinicao_senha"("tokenHash");

-- CreateIndex
CREATE INDEX "tokens_redefinicao_senha_tenantId_idx" ON "tokens_redefinicao_senha"("tenantId");

-- CreateIndex
CREATE INDEX "tokens_redefinicao_senha_expiraEm_idx" ON "tokens_redefinicao_senha"("expiraEm");

-- AddForeignKey
ALTER TABLE "tokens_redefinicao_senha" ADD CONSTRAINT "tokens_redefinicao_senha_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
