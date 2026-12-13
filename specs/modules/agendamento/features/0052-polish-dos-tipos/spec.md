# [0052] Pacote de polish dos tipos (#122, #123, #125)

- Status: concluída (aprovada, testada no browser e mergeada em `staging` em 2026-11-13)
- Tipo: correção (#122) + melhoria (#123, #125)
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui

## Problema / motivação

Três pontas soltas dos tipos que complementam o serviço (0025). O #124 (opção inativa e opção com desconto) fica fora:
ninguém pediu.

- **#122: o hold resolve a escolha antes de saber se o serviço está ativo.** O motor de horários só resolve a escolha
  depois do curto-circuito do serviço inativo (`CalcularSlotsService.ts:142-153`, guard A-S5 da 0025). O hold, não: lê
  o serviço sem `ativo` e chama `resolverEscolhas` antes da revalidação (`CriarHoldService.ts:145-159`). Quem conhece o
  uuid de um serviço inativo manda opções e distingue "vinculada" (passa a escolha e cai no `409 SLOT_INDISPONIVEL`) de
  "não vinculada" (`400 OPCAO_INVALIDA`). Também sem `opcoes`: um serviço inativo com tipo obrigatório responde
  `400 OPCAO_OBRIGATORIA` em vez de `409`. Risco mínimo, mas é o oráculo que o motor já fechou.
- **#123: "Minhas reservas" não mostra a escolha.** A lista traz só os nomes dos serviços (`ReservaResumida.servicos`).
  Quem marcou "Pintar o cabelo" com "Cor: Loiro" vê só "Pintar o cabelo" e precisa abrir a reserva para lembrar.
- **#125: o hold recusado por opção não aponta o item.** Com `OPCAO_*`/`OBSERVACAO_*` no Finalizar, a tela diz "As
  opções deste serviço mudaram. Escolha de novo." e recarrega os serviços (`AgendarPage.tsx:339-346`), mas o carrinho
  não diz **qual** item refazer. Com três itens, a pessoa adivinha. Raro: o lojista mudou os tipos no meio do
  agendamento (R2 da 0025).

## Resultado esperado (critérios de aceite)

1. **(#122)** Um hold com um item de **serviço inativo** responde sempre `409 SLOT_INDISPONIVEL`, com ou sem `opcoes`,
   com opção vinculada, não vinculada ou inexistente. Nenhuma diferença de status, código ou mensagem entre esses casos.
2. **(#122)** Serviço ativo: tudo como hoje (mesma ordem de validação, mesmos códigos). Serviço inexistente ou de outro
   estabelecimento: `404 SERVICO_NOT_FOUND`, como hoje.
3. **(#123)** Na lista de "Minhas reservas", cada serviço aparece com a escolha congelada no formato da tela da reserva,
   **sem a observação**: "Pintar o cabelo (Cor: Loiro) + Barba". Item sem escolha: só o nome, como hoje.
4. **(#123)** A observação (texto livre do cliente) continua só na tela da reserva, aberta pelo token. A lista não
   ganha nenhum outro dado.
5. **(#123)** Na lista, a linha dos serviços quebra em até **duas linhas** antes das reticências (hoje é uma).
6. **(#123)** Serviço apagado (nome ausente) continua saindo como `""` e a tela continua o ignorando, mesmo com escolha.
7. **(#125)** Quando o Finalizar é recusado por um código de opção (`OPCAO_INVALIDA`, `OPCAO_UNICA`,
   `OPCAO_OBRIGATORIA`, `OBSERVACAO_INVALIDA`, `OBSERVACAO_OBRIGATORIA`), a resposta diz o **índice do item** do
   carrinho e o carrinho marca aquele item: borda e aviso "As opções deste serviço mudaram." e um botão **Refazer**,
   que tira o item e leva à escolha do serviço com a lista recarregada.
8. **(#125)** Sem o índice na resposta (api anterior), ou com um índice que não cabe no carrinho, a tela faz o que faz
   hoje: só a mensagem geral.
9. **(#125)** A marca do item **apontado pela api** some quando o carrinho muda (item removido, item adicionado) ou
   quando um Finalizar começa; as marcas da comparação (AC12) seguem enquanto houver diferença, até um Finalizar passar.
10. Nenhuma mudança para quem não usa tipos.
11. **(#125, pedido do Augusto no teste da 1ª versão)** O item marcado diz **o que mudou**, em linguagem leiga, comparando
    a escolha feita com a lista de serviços recarregada: "Loiro (Cor) não está mais disponível.", "Agora é preciso
    escolher Comprimento.", "Em Cor, agora só dá para escolher uma opção.", "Agora é preciso escrever a observação de
    Loiro.", "Loiro não aceita mais observação.", "Este serviço não está mais disponível.". Sem diferença achada (lista
    ainda não recarregada, ou a mudança é outra), fica o aviso geral do AC7.
12. **(#125)** A comparação roda em **todos** os itens do carrinho depois de uma recusa por opção — não só no que a api
    apontou —, então dois itens inválidos aparecem marcados de uma vez. Ela vale até um Finalizar passar.
13. **(#125)** No passo de horário, quando a busca de horários é recusada por opção (`OpcoesMudaram`), a tela mostra a
    mesma lista do que mudou na escolha do rascunho.

## Escopo

- Dentro: leitura de `ativo` e curto-circuito no `CriarHoldService`; a escolha no texto de `servicos` do
  `ListarMinhasReservasService`; o índice do item nos erros de opção do hold (`AppError` com `detalhes`, o
  `errorHandler` serializando); contrato do detalhe; marca no carrinho do `agendar`; `line-clamp-2` na lista.
- Fora: o #124; `OPCOES_EXCEDEM_LIMITE` (não é "as opções mudaram"; segue como hoje); qualquer outro erro do
  hold ganhar índice; o painel.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma query nova. O hold continua lendo o serviço por `{ id, tenantId }`, só com `ativo`
  a mais no `select`. "Minhas reservas" usa a coluna `escolhas` dos itens que já lê por `tenantId` + e-mail da sessão.
- **Entitlement:** inalterado. Hold e "Minhas reservas" já estão atrás do `comEntitlement`/`ensureEntitlement`.
- **Superfície pública:** o #122 **fecha** um oráculo. O índice do #125 é a posição no carrinho que o próprio cliente
  mandou: nada do servidor. A lista do #123 é rota com sessão de consumidor e ganha só os nomes das opções que ele
  mesmo escolheu, lidos pela leitura tolerante (`lerEscolhas`, que repassa os nomes pelo `nomeExibivel`), sem o texto
  livre. Rate-limit e validação intocados.

## Impacto por app

- api: `CriarHoldService` (ativo + índice), `ListarMinhasReservasService` (escolha no nome), `AppError`/`errorHandler`
  (campo `detalhes` opcional) + testes.
- agendar: `AgendarPage` (marca no carrinho, Refazer), `lib/escolhas.ts` (ler o índice), `MinhasReservasPage`
  (`line-clamp-2`) + testes.
- contracts: `DetalhesErroItem` (schema do índice); doc de `ReservaResumida.servicos`.

## Contratos de API envolvidos

- `POST` do hold (público): mesmo corpo. Erro de opção ganha `detalhes: { item: number }` no corpo de erro, aditivo.
  Serviço inativo passa a ser sempre `409 SLOT_INDISPONIVEL`.
- `GET /consumidor/reservas`: mesma forma; o texto de cada `servicos[i]` passa a carregar a escolha.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **A api aponta só o primeiro item inválido** (`resolverEscolhas` para no primeiro erro); a comparação no cliente
  (AC12) marca os outros. O cliente é UX: o servidor segue a barreira, e uma diferença que o cliente não enxergue cai
  no aviso geral.
- **Cliente antigo do agendar com api nova:** ignora `detalhes` e segue com a mensagem geral. Api antiga com agendar
  novo: sem `detalhes`, mensagem geral (AC8). Deploy em qualquer ordem.
- **Texto da lista mais longo:** com várias escolhas, duas linhas e reticências. A escolha completa segue na reserva.
