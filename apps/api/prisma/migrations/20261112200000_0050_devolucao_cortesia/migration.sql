-- agendamento/0050: motivo novo de reembolso (devolução de cortesia), numa migration PRÓPRIA (o ADD VALUE não pode ser
-- usado na mesma transação em que é criado; isolado aqui, nada nesta migration o usa).
ALTER TYPE "MotivoReembolso" ADD VALUE 'cortesia';
