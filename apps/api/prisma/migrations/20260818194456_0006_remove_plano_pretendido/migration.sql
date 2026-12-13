/*
  Reversão do item 4 da spec 0006 — a escolha de plano saiu do cadastro.
  Ver `specs/core/features/0006-cadastro-endurecido/spec.md` §Mudança de escopo.

  ⚠️ ESTA MIGRATION PERDE DADO, E A PERDA É DECLARADA E ACEITA.

  As duas colunas nasceram na migration imediatamente anterior
  (20260818185714_0006_cadastro_pendente_e_plano_pretendido), que nunca foi mergeada em
  staging nem em produção. Logo, os únicos valores existentes estão em bancos de dev, com
  dados de teste. Em produção esta migration roda sobre colunas que jamais receberam
  escrita de usuário real.

  Por que DROP em vez de deixar as colunas mortas no banco:

  - `cadastros_pendentes.planoPretendido` é NOT NULL. Mantê-la exigiria continuar gravando
    um valor que nada mais lê — uma coluna obrigatória sem dono, que a próxima pessoa
    teria de decifrar antes de mexer no cadastro.
  - `subscriptions.planoPretendido` é anulável e poderia ficar sem quebrar nada. Mas é
    justamente o campo vizinho de `subscriptions.planoKey` que o ajuste A4 do
    `invariantes-guard.md` existia para ninguém confundir: ele era escrito por uma rota
    ANÔNIMA, e uma trava por plano que lesse o vizinho errado concederia plano pago a quem
    digitasse o nome dele num formulário público. A defesa (comentário no schema + teste)
    sai junto com o item; deixar a coluna preservaria a armadilha depois de remover a
    guarda.

  A migration anterior NÃO é editada — o histórico é append-only.
*/

-- AlterTable
ALTER TABLE "cadastros_pendentes" DROP COLUMN "planoPretendido";

-- AlterTable
ALTER TABLE "subscriptions" DROP COLUMN "planoPretendido";
