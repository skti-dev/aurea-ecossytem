-- Notificações (0014): lembretes passam de HORAS para MINUTOS (piso de 10 min).
-- `lembretesHorasAntes Int[]` (horas) vira `lembretesMinutosAntes Int[]` (minutos), convertendo
-- cada valor por × 60. Lista vazia (desligado) permanece vazia. Mesmo padrão da migration
-- anterior: default temporário só para backfillar, converte, DROPA o default (o default [1440]
-- vive no contrato) e remove a coluna antiga.

-- 1) coluna nova (default temporário = 24h em minutos, só para não violar NOT NULL nas linhas)
ALTER TABLE "agendamento_config"
  ADD COLUMN "lembretesMinutosAntes" INTEGER[] NOT NULL DEFAULT ARRAY[1440]::integer[];

-- 2) converte horas -> minutos, elemento a elemento (array vazio continua vazio)
UPDATE "agendamento_config"
  SET "lembretesMinutosAntes" = ARRAY(SELECT unnest("lembretesHorasAntes") * 60);

-- 3) remove o DB default (o default de linha nova passa a vir do contrato)
ALTER TABLE "agendamento_config" ALTER COLUMN "lembretesMinutosAntes" DROP DEFAULT;

-- 4) remove a coluna antiga
ALTER TABLE "agendamento_config" DROP COLUMN "lembretesHorasAntes";
