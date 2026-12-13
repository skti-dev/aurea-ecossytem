-- 0004 — Ciclo de vida da assinatura.
--
-- Ate aqui `trialEndsAt` existia na tabela mas ninguem gravava: toda assinatura em `trial`
-- ficava sem prazo, e o portao de entitlement liberava para sempre. A partir da 0004 o
-- prazo passa a ser lido, entao as linhas antigas precisam ganhar um.
--
-- O prazo conta de AGORA (o instante da migration), e NAO de `createdAt`. Contar do
-- cadastro cortaria retroativamente todo mundo que se cadastrou ha mais de 14 dias — ou
-- seja, o deploy derrubaria clientes ativos sem aviso. Contando daqui, todo tenant
-- existente recebe o periodo de teste inteiro a partir da entrada em vigor da regra.
--
-- Idempotente: so toca linhas em `trial` que ainda estao sem prazo. Rodar de novo nao
-- estende o prazo de ninguem.
UPDATE "subscriptions"
SET "trialEndsAt" = NOW() + INTERVAL '14 days'
WHERE "status" = 'trial'
  AND "trialEndsAt" IS NULL;
