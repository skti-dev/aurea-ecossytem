-- agendamento/0030: motivo novo de reembolso, numa migration PRÓPRIA (o ADD VALUE não pode ser usado na mesma
-- transação em que é criado; isolado aqui, nada nesta migration o usa).
ALTER TYPE "MotivoReembolso" ADD VALUE 'cancelada_pelo_cliente';
