-- core/0047: forma da interface do estabelecimento (cantos de cartões, campos e botões).
ALTER TABLE "agendamento_personalizacao" ADD COLUMN "forma" TEXT NOT NULL DEFAULT 'suave';
