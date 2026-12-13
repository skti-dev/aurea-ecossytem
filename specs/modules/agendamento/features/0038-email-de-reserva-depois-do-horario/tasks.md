# Tarefas — [0038] E-mail de reserva depois do horário

> Branch `fix/0038-email-de-reserva-depois-do-horario` a partir de `staging` (não existe `sprint-NN`; ver MEMORY).
> Rodada 2: incorpora CR1–CR7 e G1–G5.

## api
- [x] **T0** — criar a branch a partir de `staging`; levar a pasta da spec.
- [x] **T1** — `descarteNoEnvio.ts`: `motivoDescarte(tipo, situacao, agora)` pela tabela da D2, `switch` exaustivo, com
  `TipoEventoNotificacao` (CR5) e o comentário da premissa de ordem (R4/G2). — aceite: `descarteNoEnvio.spec.ts` cobre
  cada tipo × (`confirmada`/`cancelada`/`hold`) × (antes/no instante/depois do primeiro início e do fim do último item);
  confirmação de última hora (começou, não terminou) envia; reembolso nunca descarta; reserva sem itens não descarta
  por tempo; os limites são `agora >= primeiroInicio` e `agora >= ultimoFim`. — invariante: superfície (só reduz envio).
- [x] **T2** — `RenderizarNotificacaoService` devolve `atendimento { status, primeiroInicio, ultimoFim }` da reserva já
  lida, sem consulta nova (comentário G1). — aceite: teste com dois itens fora de ordem devolve o menor `inicio` e o
  maior `fim` (fixture com `status`, CR6); o teste "ISOLAMENTO" segue com a mesma única `findFirst({ id, tenantId })`;
  a caracterização passa a comparar `{ destino, conteudo }` e o `.snap` não muda (CR1). — invariante: isolamento.
- [x] **T3** — `ProcessarNotificacaoService`: `Relogio` injetado (G5/CR4); desfechos `atendimento_passou`/
  `reserva_nao_confirmada`; `agora` único (carve-out e descarte); descarte depois do `sem_destino` e antes do
  `comMarca`; docstring com a ordem dos portões (G4). — aceite: os testes da T4. — invariante: entitlement (carve-out
  intacta), superfície.
- [x] **T4** — testes do Processar (`notificacoes.spec.ts`): fábrica `renderOk(destino)` com `atendimento` confirmado no
  futuro no mock padrão e nos avulsos de `:409` e `:489` (CR2); relógio do worker por caso (o padrão é o real, por causa da carve-out). Casos novos:
  (a) lembrete com o atendimento começado ⇒ `atendimento_passou`, devolve valor (não lança), canal e `tentarSegurar`
  não chamados (G3), `notif:destino`/`notif:tenant` intactos; a mesma execução com o atendimento no futuro envia;
  (b) reagendamento de reserva cancelada ⇒ `reserva_nao_confirmada` (#129);
  (c) confirmação com o atendimento em andamento ⇒ `enviada` (CR3);
  (d) reembolso com o atendimento terminado ⇒ `enviada`;
  (e) aviso ao dono ⇒ o render do cliente não é chamado e o desfecho é o de hoje (D3, CR7);
  (f) carve-out expirada continua vencendo antes do descarte (ordem dos portões).
- [x] **T5** — roadmap: #214 e #129 ▶ com a spec (commit na `fix/0032`, onde o roadmap com a seção BC vive — a `staging` local ainda não tem as seções AZ–BC); `invariantes.md` não muda (nenhuma garantia nova de invariante).

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (143 arquivos, 2499 testes; os 6 casos de descarte falham sem o conserto)
- [x] Fluxo manual (Augusto, 2026-10-10): reserva com lembrete curto, parar o `pnpm dev` até passar o horário, subir de novo ⇒
  nenhum e-mail sai para ela
