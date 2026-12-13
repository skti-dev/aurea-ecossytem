-- agendamento/0046: eliminação dos dados de um cliente a pedido dele (R1 da 0041, LGPD).
--
-- 1. `agendamento_reservas.anonimizadaEm`: a marca da reserva anonimizada (nome, telefone e e-mail NULL para sempre).
-- 2. `agendamento_eliminacoes_cliente`: o registro de que uma eliminação aconteceu — quem, quando e as contagens, SEM
--    dado do cliente. APPEND-ONLY no banco, como as trilhas da core/0034, com função PRÓPRIA (o gate
--    `core/trilhasAppendOnly.gate.spec.ts` proíbe mencionar a função da 0034 em migrations posteriores).
--
-- ⚠️ Como na 0034, NÃO resiste à credencial de dono do banco (`DROP TRIGGER`/`DISABLE TRIGGER`): o segundo papel de
-- Postgres volta com o deploy (R-50 da core/0034, checklist do #118).
-- Rollback: o código anterior ignora a coluna e a tabela.

-- AlterTable
ALTER TABLE "agendamento_reservas" ADD COLUMN "anonimizadaEm" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "agendamento_eliminacoes_cliente" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "autorId" TEXT NOT NULL,
    "reservas" INTEGER NOT NULL,
    "pagamentos" INTEGER NOT NULL,
    "anotacoes" INTEGER NOT NULL,
    "cadastroApagado" BOOLEAN NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_eliminacoes_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agendamento_eliminacoes_cliente_tenantId_idx" ON "agendamento_eliminacoes_cliente"("tenantId");

-- Append-only (P4 da 0046)
CREATE FUNCTION agendamento_recusa_alteracao_eliminacao() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A tabela % é append-only: % recusado (agendamento/0046).', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER agendamento_eliminacoes_cliente_sem_alteracao
  BEFORE UPDATE OR DELETE ON "agendamento_eliminacoes_cliente"
  FOR EACH ROW EXECUTE FUNCTION agendamento_recusa_alteracao_eliminacao();

CREATE TRIGGER agendamento_eliminacoes_cliente_sem_truncate
  BEFORE TRUNCATE ON "agendamento_eliminacoes_cliente"
  FOR EACH STATEMENT EXECUTE FUNCTION agendamento_recusa_alteracao_eliminacao();
