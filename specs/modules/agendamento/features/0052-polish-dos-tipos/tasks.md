# Tarefas — [0052] Pacote de polish dos tipos (#122, #123, #125)

> Branch: `feat/0052-polish-dos-tipos` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] `DetalhesErroItem` no `index.ts`, junto do `CriarHoldInput` (plano D3), exportado — superfície: índice limitado a `0..MAX_ITENS_CARRINHO-1`.
- [x] Comentário de `ReservaResumida.servicos`: nome com a escolha, sem observação (D2).
- [x] Teste: aceita 0 e 4; recusa -1, 1.5, 5, "0".

## api
- [x] `AppError` com `detalhes?` de tipo fechado (`{ item: number }`) e `errorHandler` serializando só quando definido (D3) — nenhum outro corpo muda.
- [x] Hold: `ativo` no `select` e `409 SLOT_INDISPONIVEL` antes da escolha (D1) — invariante 3: oráculo fechado.
- [x] Hold: erro de opção com `detalhes: { item: i }` nos cinco códigos (D3); mesma mensagem/status/código.
- [x] Lista: `servicos[i]` com `descreverServicoComEscolhas(nome, lerEscolhas(i.escolhas))`; nome ausente ⇒ `""` (D2).
- [x] `ativo: true` nos mocks de serviço: `hold.spec.ts`, `pagamento.http.spec.ts`, `reservas.http.spec.ts`,
  `promocoesPublico.spec.ts`, `services/reservas/bancoOcupacaoFake.ts` (crítica A1).
- [x] `hold.spec.ts`: inativo ⇒ 409 SLOT_INDISPONIVEL com opção vinculada, não vinculada, sem `opcoes` com tipo
  obrigatório, escolha única com duas opções, observação obrigatória sem texto e sem tipo — "Horário indisponível.",
  sem `detalhes`, nenhuma trava; erro de opção no 2º item ⇒ `detalhes.item === 1`;
  `SERVICO_REPETIDO`/`CARRINHO_CONFLITANTE` sem `detalhes`.
- [x] `reservas.http.spec.ts`: o corpo HTTP do erro de opção traz `detalhes: { item }`; um 404 do hold não traz `detalhes`.
- [x] `prismaReservasFake` aceita `escolhas` nos itens (crítica A3).
- [x] `minhasReservas.servicos.spec.ts`: escolha no texto; observação gravada não aparece (nem o texto nem as aspas); serviço apagado com escolha ⇒ `""`; JSON
  torto ⇒ só o nome; `ReservaResumida.safeParse` passa.

## agendar
- [x] `itemDoErroDeOpcao(erro, totalItens)` em `lib/escolhas.ts` + testes (válido, fora do carrinho, sem `detalhes`,
  código alheio, `detalhes` torto).
- [x] `AgendarPage`: `itemInvalido` pela referência do item; marca âmbar com "As opções deste serviço mudaram." e **Refazer**
  (remove + `escolherDeNovo`); limpa em remover/adicionar/finalizar/sucesso (D4) — superfície: só UI.
- [x] `MinhasReservasPage`: `line-clamp-2` na linha dos serviços.

## agendar — D5 (o que mudou, depois do teste da 1ª versão)
- [x] `mudancasNaEscolha` em `lib/escolhas.ts` + testes: serviço fora da lista; opção removida (nome do antigo);
  obrigatório novo × que já era; uma opção com duas; observação que passou a obrigatória; observação desligada;
  renomear não conta; nada mudou ⇒ `[]`.
- [x] `AgendarPage`: `revisarOpcoes`; todos os itens comparados; lista do que mudou no item; aviso do topo; passo de
  horário com as mudanças do rascunho e invalidando os serviços.


- [x] `pnpm typecheck` e lint sem novos erros em contracts, api e agendar
- [x] `pnpm --filter @aurea/contracts test`, `@aurea/api test` e `@aurea/agendar test` verdes
- [x] Fluxo manual (Augusto, 2026-11-13): lista de Minhas reservas com a escolha; carrinho com 2 itens, lojista apaga a opção do
  2º no painel, Finalizar ⇒ só o 2º marcado, Refazer funciona
- [x] Roadmap: #122, #123, #125 ✅; Trilha 2 com o pacote de tipos riscado
