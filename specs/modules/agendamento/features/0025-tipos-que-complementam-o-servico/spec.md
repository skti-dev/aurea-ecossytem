# [0025] Tipos que complementam o serviço

- Status: concluída
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui

> Pedido do Augusto (2026-09-24), item **#87** do roadmap (seção V). As decisões de preço, duração
> e reaproveitamento foram tomadas no mesmo dia e estão registradas lá.

## Problema / motivação

Um serviço hoje é uma coisa só: nome, valor e duração fixos (`Servico`, `schema.prisma:157-175`).
Muitos serviços têm uma escolha que o cliente precisa fazer na hora: "Pintar o cabelo" tem uma
**cor**, "Manicure" tem o **tipo de esmalte**, "Massagem" tem os **adicionais**. Hoje o lojista tem
três saídas, todas ruins:

1. cadastrar um serviço por combinação ("Pintar o cabelo — Loiro", "Pintar o cabelo — Ruivo"), o
   que polui a lista do `agendar` e multiplica o cadastro;
2. perguntar pelo WhatsApp depois de a reserva estar feita;
3. descobrir na hora do atendimento, sem ter reservado o tempo certo.

A escolha também muda **preço e duração**. Loiro custa mais e leva mais tempo que castanho. Sem
isso, a agenda reserva o tempo errado e o valor mostrado ao cliente não é o que ele vai pagar.

## Vocabulário

| Termo | Exemplo | O que é |
|---|---|---|
| **Tipo** | "Cor" | Uma pergunta que o estabelecimento cadastra **uma vez** e vincula a vários serviços. |
| **Opção** | "Loiro", "Castanho" | Uma resposta possível de um tipo. Pode somar um **acréscimo** de preço e de duração. |
| **Escolha** | "Cor: Loiro" | O que o cliente escolheu para um item da reserva, **congelado** na reserva. |

> O roadmap chamava a opção de "valor". Na tela ela vira **opção**, porque "valor" já quer dizer
> preço no painel (`ServicosPage`, campo "Valor (R$)").

## Resultado esperado (critérios de aceite)

### Painel: cadastro

1. **C1 — cadastrar tipos.** Na tela de Serviços, uma seção **Tipos** lista os tipos do
   estabelecimento e permite criar, editar e excluir. Cada tipo tem:
   - um **nome** de 1 a 60 caracteres;
   - a **forma de escolha**: "uma opção" ou "várias opções";
   - de **1 a 20 opções**, cada uma com nome de 1 a 60 caracteres, acréscimo de preço (R$ 0 a
     R$ 1.000.000,00) e acréscimo de duração (0 a 480 min).
   
   Nomes de opção não se repetem dentro do tipo (sem diferenciar maiúsculas). O estabelecimento
   tem no máximo **50 tipos**. Os nomes seguem a regra de nome exibível: sem quebra de linha e sem
   caractere invisível.
2. **C2 — vincular tipos a um serviço.** No card de cada serviço, um bloco **Tipos deste serviço**
   funciona como o bloco de serviços do profissional: uma caixa de marcar por tipo, mais um
   "obrigatório" por tipo marcado, e o botão "Salvar tipos". O limite é de **5 tipos por serviço**.
   A **forma de escolha** (uma ou várias) é do **tipo**, porque é a natureza da pergunta. O
   **obrigatório** é do **vínculo**, porque a mesma "Cor" pode ser obrigatória em "Pintar" e
   opcional em "Corte".
3. **C3 — editar sem reescrever o passado.** Renomear um tipo, mudar o acréscimo, remover uma
   opção, desvincular ou excluir um tipo não altera nenhuma reserva já feita (ver C9). Excluir um
   tipo pede confirmação (`useConfirm` com `perigo`) e remove também os vínculos dele.

### Agendar: escolha

4. **C4 — passo de opções.** Ao escolher um serviço que tem tipos vinculados, o `agendar` mostra
   o passo **opções** antes do profissional. Para cada tipo aparecem:
   - o nome do tipo;
   - "Escolha uma" ou "Escolha quantas quiser";
   - "(opcional)" quando o tipo não for obrigatório;
   - cada opção como um botão de alternar, com o acréscimo quando houver ("+ R$ 40,00 · + 30 min").
   
   Numa escolha de "uma opção", tocar outra troca a escolha. **Continuar** só habilita quando
   todos os obrigatórios estão escolhidos. Um serviço sem tipos não ganha passo novo.
   **O obrigatório vale no servidor mesmo quando o cliente não manda o campo** (C7).
5. **C5 — horários com a duração certa.** Os horários oferecidos usam a duração **com os
   acréscimos** escolhidos: um serviço de 30 min com "Loiro (+30 min)" só oferece horários onde
   cabem 60 min. O carrinho sem sobreposição (0022) usa o `fim` que o servidor manda, e por isso
   já considera a duração estendida.
6. **C6 — carrinho e totais.** No carrinho, na tela de dados e na tela da reserva, cada item
   mostra as escolhas ("Cor: Loiro") e o valor e a duração **do item com os acréscimos**. Os totais
   somam os acréscimos.

### Api: o servidor decide

7. **C7 — o servidor valida a escolha.** No `hold` (e na consulta de horários), cada item manda só
   os **ids das opções**. O servidor recusa com `400`:
   - opção que não pertence a um tipo vinculado àquele serviço, naquele estabelecimento
     (`OPCAO_INVALIDA`, a mesma resposta para id inexistente ou de outro tenant);
   - opção repetida no item (`OPCAO_INVALIDA`);
   - mais de uma opção num tipo de "uma opção" (`OPCAO_UNICA`);
   - tipo obrigatório sem opção (`OPCAO_OBRIGATORIA`).
   
   Essas regras rodam **sempre**, inclusive quando o item não traz `opcoes`: um `hold` sem o campo,
   num serviço com tipo obrigatório, recebe `OPCAO_OBRIGATORIA`.
   E recusa com `422 OPCOES_EXCEDEM_LIMITE` quando a duração do item com acréscimos passa de
   720 min ou o valor passa de R$ 1.000.000,00. O cliente **nunca** manda preço nem duração.
8. **C8 — o servidor calcula.** O valor do item é o do serviço mais os acréscimos, e a duração
   também. O `fim` do item, a ocupação da agenda, o e-mail e o painel usam esses valores.

### Reserva: congelada

9. **C9 — a reserva guarda uma cópia.** No `hold`, cada item grava as escolhas com nome do tipo,
   nome das opções e acréscimos. O valor e a duração do item já incluem os acréscimos, como
   snapshot. Depois disso, renomear ou excluir no catálogo não muda o que aparece na reserva.
10. **C10 — imutável depois de confirmada.** Não existe rota para mudar as escolhas de uma
    reserva, nem pelo cliente (self-service por token) nem pelo painel. **Reagendar preserva** as
    escolhas e a duração do item: os horários oferecidos e o novo `fim` usam a duração
    **congelada** do item, não a do serviço de hoje.
11. **C11 — onde a escolha aparece.**
    - **Painel:** detalhe da reserva (linha do item), resumo do reagendamento, lista de conflitos
      de expediente e rótulo do bloco na agenda.
    - **Agendar:** carrinho, dados, tela da reserva (token) e texto de compartilhar.
    - **E-mail:** confirmação, lembrete, remarcação e cancelamento, na linha do item, em texto e
      HTML.
    - **Mensagem `wa.me` do painel:** junto do nome do serviço.
    
    O formato é o mesmo em todos os lugares, "Pintar o cabelo (Cor: Loiro)", montado por um único
    helper do contrato.

### Observação por opção (pedido do Augusto em 2026-09-25, depois da primeira entrega)

12. **C12 — o estabelecimento libera um campo de observação por opção.** Cada opção tem o modo de
    observação **desligada** (padrão), **opcional** ou **obrigatória**. Exemplo: "Cor" tem a opção
    "Colorido" com observação obrigatória. Quem escolhe "Colorido" escreve as cores; "Loiro" não
    abre campo.
13. **C13 — o cliente escreve ao escolher a opção.** No passo de opções do `agendar`, a opção
    marcada com observação ligada mostra um campo de texto logo abaixo dela, com até **200
    caracteres**. Na obrigatória, Continuar só habilita com o texto preenchido.
14. **C14 — o servidor confere o texto.** O `hold` recebe, por item, as observações como
    `{ opcaoId, texto }`, só para opções escolhidas naquele item. O servidor recusa com `400`:
    - observação para opção não escolhida, repetida ou com modo **desligada**
      (`OBSERVACAO_INVALIDA`);
    - opção de observação obrigatória sem texto (`OBSERVACAO_OBRIGATORIA`).

    O texto segue a regra dura de texto exibível: aparado, de 1 a 200 caracteres, sem quebra de
    linha, sem controle bidirecional e sem caractere invisível.
15. **C15 — onde a observação aparece, e onde NÃO aparece.** Ela é congelada junto da escolha e
    aparece como "Pintar o cabelo (Cor: Colorido — azul e rosa)" nos seguintes lugares:
    - no painel: detalhe da reserva, reagendamento, conflitos e agenda. **Não** vai na mensagem
      `wa.me` (G-2 da validação): lá vai só "Cor: Colorido";
    - no agendar: carrinho, dados, tela da reserva e texto de compartilhar.

    **Não vai no e-mail.** O autor do texto é o mesmo anônimo que escolhe o e-mail de destino, no
    mesmo fluxo, e a 0021 (#85) tirou do e-mail todo texto escrito por ele. O motivo é o phishing
    com o nosso remetente. O e-mail mostra só "Pintar o cabelo (Cor: Colorido)".
16. **C16 — a observação não muda preço nem duração** e não entra na consulta de horários.

## Escopo

- **Dentro:** C1–C16 em contracts, api (três modelos novos, uma coluna nova e o modo de
  observação da opção), painel e agendar.
- **Fora:**
  - **Editar a escolha de uma reserva confirmada.** Pedido explícito: é imutável.
  - **Opção com desconto** (acréscimo negativo). Não foi pedido.
  - **Opção inativa** (esconder sem excluir). Excluir é seguro por causa do snapshot. Se fizer
    falta, é um campo só.
  - **Escolhas em "Minhas reservas".** A lista mostra só os nomes dos serviços (`ReservaResumida`,
    `consumidor.ts:139-153`, `.strict()`). Abrir a reserva mostra a escolha (tela do token).
  - **Mínimo e máximo de opções num tipo de "várias".** O tipo é 0..N, ou 1..N quando obrigatório.
  - **Reordenar tipos e opções arrastando.** A ordem é a do cadastro.
  - **Mostrar a duração com acréscimos na prévia de slots do painel.** Só o `agendar` e o
    reagendamento consultam horários com escolha.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:**
  - `Tipo`, `OpcaoTipo` e `ServicoTipo` nascem com `tenantId` e índice por ele.
  - Toda leitura e escrita filtra por `tenantId`.
  - Vincular exige que o serviço **e cada tipo** sejam do tenant do usuário. Serviço de outro tenant
    dá `404`. A contagem dos tipos achados tem de bater com o pedido; se não bater, a resposta é
    `400 TIPO_INVALIDO`, no molde de `SERVICO_INVALIDO` do vínculo do profissional.
  - Editar opções só toca opções `{ tipoId, tenantId }`. Um id de opção de outro tipo ou de outro
    tenant dá `404`.
  - A validação da escolha no `hold` lê os vínculos por `{ servicoId, tenantId }` e confere o
    `tenantId` do tipo e da opção de novo, no código.
  - A escolha congelada mora numa coluna do próprio item (`ReservaServico`), que já tem `tenantId`.
- **Entitlement:**
  - As rotas privadas novas (`/tipos`, `/servicos/:id/tipos`) ficam no router privado do módulo,
    que aplica `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` no router
    inteiro (`routes.ts:82-86`).
  - Na superfície pública não há rota nova. As que mudam (serviços, slots, hold) seguem com
    `comEntitlement`.
- **Superfície:** privada (cadastro) e pública (escolha).
  - **Pública:** não cria rota. Ganha um campo de entrada em duas rotas:
    - `opcoes` no item do `hold`: até 20 ids `uuid`, com teto de 5 itens já existente;
    - `opcoes` na consulta de slots: os mesmos 20 ids.
  - **Validação forte:** zod no contrato, mais pertença, forma e obrigatoriedade no servidor (C7).
  - **Preço e duração:** calculados só no servidor (C8).
  - **Exposição mínima:** o serviço público ganha `tipos` com id, nome, obrigatório, forma e
    opções (id, nome, acréscimos). Nada interno, nada de outro tenant.
  - **Rate-limit e honeypot:** os de hoje.
  - **Nomes no e-mail:** tipo e opção são texto do lojista num e-mail que pode ir a terceiros, a
    mesma classe do #96. Por isso os dois usam a regra dura de `nomeExibivel`, que o nome do
    serviço não usa.

## Impacto por app

- **contracts:**
  - schemas de tipo e opção, com entrada e saída;
  - vínculo;
  - `TipoPublico` em `ServicoPublico`;
  - `opcoes` em `ItemHoldInput` e `ConsultarSlotsQuery`;
  - `escolhas` nos itens de `ReservaPublica` e `ReservaPainel`;
  - `tipos` em `Servico`;
  - limites;
  - o helper `descreverServicoComEscolhas`.
- **api:**
  - migration (três tabelas e `ReservaServico.escolhas`);
  - CRUD de tipos e vínculo;
  - validação e cálculo da escolha;
  - motor com a duração estendida e com a duração congelada;
  - hold com snapshot;
  - reagendamento com a duração congelada;
  - montadores, e-mail e testes.
- **painel:**
  - seção Tipos e bloco de vínculo na `ServicosPage`;
  - detalhe da reserva;
  - mensagem `wa.me`;
  - hooks e api.
- **agendar:**
  - passo opções;
  - slots com opções;
  - carrinho com escolhas e totais;
  - tela da reserva;
  - mensagens de erro.
- **ui:** nada.

## Contratos de API envolvidos

- **Privadas novas:**
  - `GET/POST /modules/agendamento/tipos`;
  - `PUT/DELETE /modules/agendamento/tipos/:id`;
  - `PUT /modules/agendamento/servicos/:id/tipos`.
- **Privadas alteradas:**
  - `GET /servicos` (e as respostas de criar/editar/alternar) ganha `tipos`;
  - reservas do painel ganham `escolhas` por item;
  - os horários de reagendamento passam a usar a duração congelada.
- **Públicas alteradas:**
  - `GET …/servicos` ganha `tipos`;
  - `GET …/slots` aceita `opcoes`;
  - `POST …/reservas/hold` aceita `opcoes` por item;
  - as reservas por token e a confirmação ganham `escolhas` por item.

## Notificações (WhatsApp / e-mail)

- **E-mail:** a linha de cada item passa a incluir as escolhas, em texto e HTML, nos quatro
  eventos.
- **`wa.me`:** a mensagem sugerida do painel passa a incluir as escolhas.

## Riscos / questões em aberto

- **R1 — a grade de horários muda com a escolha.** O passo entre inícios é
  `duração + intervalo` (`gerarSlots.ts:57-58`). Com "+30 min", o serviço de 30 min passa a ter
  horários de hora em hora. É consequência de o tempo reservado ser o real, e o `hold` usa a mesma
  conta, então oferta e revalidação batem.
- **R2 — escolha feita antes de uma mudança no catálogo.** Se o lojista muda um vínculo entre o
  consumidor abrir a tela e finalizar, o `hold` recusa (`OPCAO_INVALIDA` ou `OPCAO_OBRIGATORIA`) e
  o `agendar` pede para refazer a escolha. É raro e falha fechado.
- **R3 — texto do lojista no e-mail (#96).** Mais dois campos do lojista entram no e-mail. A regra
  de `nomeExibivel` fecha quebra de linha e caractere invisível, mas não um texto enganoso numa
  linha só. A classe é a do #96, que continua aberto.
- **R4 — correção de passagem no reagendamento.** Hoje o motor oferece horários com a duração
  **ao vivo** do serviço e grava o `fim` com a duração **congelada**
  (`ReagendarItemService.ts:72` × `CalcularSlotsService.ts:190`). Se o lojista aumentou a duração
  do serviço depois da reserva, o reagendamento oferecia menos horários do que cabem. A 0025 passa
  a usar a duração congelada nos dois lugares, porque sem isso uma reserva com acréscimo reagendaria
  com a duração errada.
