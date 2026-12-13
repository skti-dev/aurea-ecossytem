-- core/0034 (#50): as trilhas append-only passam a ser garantidas pelo BANCO, contra todo caminho de
-- escrita do app (Prisma, SQL cru, scripts, psql de operação) — não só pelo código e pelos gates de texto.
--
-- Tabelas: `auditoria_admin` (0008) e `historico_nome_estabelecimento` (0016). Nenhuma FK aponta para
-- elas, então nenhum ON DELETE CASCADE de outra tabela esbarra aqui.
--
-- ⚠️ NÃO resiste à credencial de dono do banco: `DROP TRIGGER` ou `ALTER TABLE ... DISABLE TRIGGER`
-- desligam. Fechar isso é o segundo papel de Postgres (o app sem UPDATE/DELETE/TRUNCATE), que volta
-- com a definição do deploy (R-50 da spec, checklist do #118). Correção ou anonimização futura destas
-- linhas (R-6) é uma migration que desliga e religa à vista — e muda o gate
-- `core/trilhasAppendOnly.gate.spec.ts`, que proíbe isso nas migrations seguintes.

CREATE FUNCTION aurea_recusa_alteracao_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A tabela % é append-only: % recusado (core/0034).', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER auditoria_admin_sem_alteracao
  BEFORE UPDATE OR DELETE ON "auditoria_admin"
  FOR EACH ROW EXECUTE FUNCTION aurea_recusa_alteracao_append_only();

CREATE TRIGGER auditoria_admin_sem_truncate
  BEFORE TRUNCATE ON "auditoria_admin"
  FOR EACH STATEMENT EXECUTE FUNCTION aurea_recusa_alteracao_append_only();

CREATE TRIGGER historico_nome_estabelecimento_sem_alteracao
  BEFORE UPDATE OR DELETE ON "historico_nome_estabelecimento"
  FOR EACH ROW EXECUTE FUNCTION aurea_recusa_alteracao_append_only();

CREATE TRIGGER historico_nome_estabelecimento_sem_truncate
  BEFORE TRUNCATE ON "historico_nome_estabelecimento"
  FOR EACH STATEMENT EXECUTE FUNCTION aurea_recusa_alteracao_append_only();
