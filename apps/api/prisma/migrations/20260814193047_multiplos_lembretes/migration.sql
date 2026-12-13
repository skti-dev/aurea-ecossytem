-- Notificações (0014): de UM lembrete escalar para ATÉ 3 lembretes (lista).
-- `lembreteHorasAntes Int` (0 = desliga) vira `lembretesHorasAntes Int[]` (lista vazia = desliga).
-- Estratégia: adiciona com default só para backfillar linhas existentes, converte por linha,
-- DROPA o DB default (o schema Prisma não declara @default — evita drift; o default [24] vive no
-- contrato e é sempre enviado no upsert) e por fim remove a coluna antiga.

-- 1) coluna nova (default temporário só para não violar NOT NULL nas linhas existentes)
ALTER TABLE "agendamento_config"
  ADD COLUMN "lembretesHorasAntes" INTEGER[] NOT NULL DEFAULT ARRAY[24]::integer[];

-- 2) converte o escalar: 0 (desligado) -> []; N > 0 -> [N]
UPDATE "agendamento_config"
  SET "lembretesHorasAntes" =
    CASE WHEN "lembreteHorasAntes" = 0 THEN ARRAY[]::integer[]
         ELSE ARRAY["lembreteHorasAntes"] END;

-- 3) remove o DB default (o default de linha nova passa a vir do contrato)
ALTER TABLE "agendamento_config" ALTER COLUMN "lembretesHorasAntes" DROP DEFAULT;

-- 4) remove a coluna antiga
ALTER TABLE "agendamento_config" DROP COLUMN "lembreteHorasAntes";
