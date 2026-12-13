# [0044] Promoções por serviço, data e hora (#212) — o primeiro recurso Premium

- Status: concluída (aprovada em 2026-11-10; testada e fechada pelo Augusto em 2026-11-11; mergeada em `staging` em
  2026-11-11, junto da `core/0039`)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [x] ui
- Origem: item **#212** do `specs/system/roadmap.md` (seção G, ampliado em 2026-11-10 com a faixa de horário).
  Depende da `core/0039-recurso-por-plano` (portão `portaoRecurso`, `recursoLiberado`, `RecursoTravado`), ainda não
  mergeada: a branch desta spec sai da `feat/0039-recurso-por-plano`. Número: `specs/modules/agendamento/features`
  termina na `0043`; nenhuma branch aberta usa `0044`. **Regra do congelamento:** achado abaixo de severidade média vai
  para "Riscos aceitos".

## Problema / motivação

O estabelecimento não tem como dar desconto. Hoje o preço de um item é o do serviço mais os acréscimos das opções
(`resolverEscolhas`), e só. O uso que o Augusto quer é **encher horário ocioso**: "corte com 20% na terça e na quarta,
das 14h às 16h, em novembro". É o primeiro recurso do plano **Premium** (`RECURSOS_DE_PLANO.promocoes`, registrado na
core/0039).

## Decisões (do Augusto, 2026-11-10)

- **D1 — Desconto em % ou valor fixo**, escolhido por promoção. Porcentagem de 1% a 90%; valor fixo de R$ 1,00 a
  R$ 1.000.000,00. O preço promocional nunca fica abaixo de **R$ 1,00** (ou do preço cheio, se ele for menor) — piso
  que mantém o pagamento online possível (o Stripe recusa cobrança abaixo de R$ 0,50).
- **D2 — Vale pelo início do atendimento, com dias da semana.** A promoção tem um **período de datas** (dia civil no
  fuso do estabelecimento, `agendamento/0028`), os **dias da semana** em que vale dentro dele (ao menos um) e,
  opcionalmente, uma **faixa de horário** (`HH:mm`–`HH:mm`, sem cruzar a meia-noite). Um item entra na promoção quando o
  **início** dele cai no período, num dos dias da semana e, se houver faixa, em `[início, fim)` da faixa. Isso cobre o
  "toda terça à tarde" sem recorrência à parte.
- **D3 — Sobreposição: vale a de maior desconto.** Promoções podem se sobrepor à vontade; o item recebe a que dá o
  **menor preço final** (empate: a mais antiga). Nunca somam.
- **D4 — O preço é o da reserva.** O desconto entra no valor congelado do item no hold (como hoje o preço do serviço).
  Reagendar no painel **mantém** o preço (o `ReagendarItemService` já não recalcula). Mudar ou apagar a promoção não
  mexe em reserva feita.
- **D5 (da core/0039) — Descer de plano guarda e pausa.** Sem o Premium, as promoções ficam guardadas e **param de
  valer** no agendar; o painel as mostra travadas, com o convite para mudar de plano.

## Resultado esperado (critérios de aceite)

### Painel (dono)

1. **Tela "Promoções"** (`/agendamento/promocoes`), uma aba do módulo (no celular, no "Mais"). Com o Premium valendo:
   lista das promoções (nome, desconto, serviços, período, dias, faixa, e a situação: **agendada**, **valendo**,
   **encerrada** ou **pausada**) e o formulário de criar/editar.
2. **Formulário:** nome (1–60), desconto (% ou R$), serviços (**todos** ou uma seleção dos ativos), período (data de
   início e de fim, até 366 dias, fim ≥ início), dias da semana (ao menos um; atalhos "todos" e "dias úteis"), faixa de
   horário opcional (início < fim, mesmo dia). Validação no cliente e no servidor pela mesma regra do contrato. Editar
   segue o padrão de diff + confirmação das telas de configuração.
3. **Pausar/retomar** (liga e desliga sem apagar) e **excluir** (com confirmação). No máximo **50 promoções** por
   estabelecimento.
4. **Sem o Premium** (teste, Básico, Standard, ou depois de descer de plano): a tela mostra o `RecursoTravado` no topo
   e a lista do que existe, **só leitura** (sem criar, editar, pausar nem excluir). A api barra a escrita com `402
   PLANO_INSUFICIENTE`.
5. **No detalhe da reserva** (agenda e área de clientes), o item com promoção mostra o preço pago, o cheio riscado e o
   nome da promoção.

### Agendar (cliente)

6. **Nos horários:** cada horário que cai numa promoção mostra o preço promocional e o cheio riscado; os outros, nada a
   mais. O preço considera as opções escolhidas (o desconto vale sobre serviço + opções).
7. **Na lista de serviços:** selo "Promoção" no serviço que tem alguma promoção valendo de hoje até o fim da janela de
   agendamento do estabelecimento.
8. **No carrinho e no resumo:** cada item com o preço do horário dele (dois horários do mesmo serviço podem ter preços
   diferentes). O **total exibido antes de confirmar** é o devolvido pelo servidor no hold (`HoldCriado` passa a trazer
   os itens e o total — hoje não traz) — se a promoção mudou entre
   ver o horário e reservar, vale o do servidor, e a tela mostra esse.
9. **Pagamento online** cobra o preço com desconto sem mudança na cobrança: a oferta, a taxa, o 1% da plataforma e o
   reembolso já saem do `valorCentavos` gravado no item (0029/0030).

### Regras do servidor

10. **O preço nunca vem do cliente.** O hold recalcula o desconto no servidor, pela mesma função pura que anota os
    horários, com o instante do item no fuso do estabelecimento.
11. **Sem o Premium, nada muda no agendar:** sem selo, sem preço promocional, hold com o preço cheio — em silêncio.
    Nenhuma rota pública responde `402 PLANO_INSUFICIENTE` nem revela que existe promoção guardada.
12. **O item guarda o que aconteceu:** `valorCentavos` (pago) mais `valorCheioCentavos` e `promocaoNome` (snapshot,
    nulos sem promoção). Mudar ou apagar a promoção não reescreve a reserva.

## Escopo

- **Dentro:** modelo `Promocao` + `PromocaoServico` (com `tenantId`), migration aditiva (as tabelas e as duas colunas
  do item), CRUD privado com o portão de recurso, a regra pura no contrato, a anotação dos horários públicos, o selo em
  `/servicos`, o desconto no hold, a tela do painel, o preço por horário no agendar (e o campo opcional de detalhe na
  grade de horários do `@aurea/ui`), o detalhe da reserva no painel, documentação e testes.
- **Fora:**
  - cupom/código digitado pelo cliente; promoção por cliente (primeira visita, aniversário); promoção por
    profissional (a promoção é por serviço — se pedirem, spec própria);
  - limite de usos ("as 10 primeiras reservas");
  - aviso por e-mail/WhatsApp de promoção aos clientes;
  - mostrar o desconto nos e-mails da reserva (hoje eles não mostram preço por item);
  - recalcular o preço ao reagendar (D4);
  - horários do **painel** (reserva manual pela equipe não existe; o `/slots` privado segue sem preço).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** `Promocao` e `PromocaoServico` com `tenantId` e índice; todo `findMany`/`update`/`delete`
  por `{ id, tenantId }`; os `servicoIds` recebidos são conferidos como do tenant antes de gravar (padrão do
  `CriarBloqueioService`), e a relação é lida com `tenantId` também no vínculo (padrão `tiposDoServicoSelect`). Nas
  rotas públicas, as promoções lidas são as do tenant do slug, nunca de outro.
- **Entitlement:** rotas privadas no router do módulo (`ensureAuthenticated → withTenant → portaoEntitlement`); listar
  só com esse portão (ver o que tem, D5); criar, editar, pausar/retomar e excluir com `ensureRecurso("promocoes")`, por
  rota (gate `recursos.gate.spec.ts`). Uso efetivo (anotar horários, selo, desconto no hold) só com
  `recursoLiberado` verdadeiro — sem o Premium, ignora as promoções em silêncio.
- **Superfície:** pública só por **leitura a mais** nas rotas que já existem (`/slots`, `/servicos`, hold), com os
  limitadores, a validação e o portão do módulo de sempre. Exposição mínima: só valores (promocional e cheio) por
  horário e um booleano por serviço — nunca o nome, o id, o desconto nem as regras da promoção. Nenhuma rota pública
  nova. Custo: uma consulta de promoções por chamada (índice por tenant e período), reaproveitando a situação da
  assinatura já lida pelo portão quando possível.

## Impacto por app

- **contracts:** schemas `PromocaoInput`/`Promocao`, `DescontoPromocao`, limites, a regra pura (`promocaoValeNoInicio`,
  `melhorPromocao`, `aplicarDesconto`, `situacaoDaPromocao`), `Slot` com `promocao?` opcional, `ServicoPublico` com
  `emPromocao`, item de reserva (painel e público) com `valorCheioCentavos`/`promocaoNome`.
- **api:** modelo + migration, serviços do CRUD, rotas privadas, a leitura das promoções vigentes, a anotação dos slots
  públicos, o selo, o desconto no `CriarHoldService`, os montadores de reserva, gates e testes.
- **painel:** página Promoções, hook e chamadas, aba, detalhe da reserva.
- **agendar:** preço por horário, selo no serviço, carrinho e resumo pelo valor do servidor.
- **ui:** `HorarioSelecionavel.detalhe?` (opcional, sem mudar quem não usa).

## Contratos de API envolvidos

- Privadas (`/modules/agendamento`): `GET /promocoes`; `POST /promocoes`; `PUT /promocoes/:id`;
  `POST /promocoes/:id/pausar`; `POST /promocoes/:id/retomar`; `DELETE /promocoes/:id`.
- Públicas (existentes, com campo a mais): `GET /public/:slug/slots` (`slots[].promocao?: { valorCentavos,
  valorCheioCentavos }`), `GET /public/:slug/servicos` (`emPromocao`), `POST …/hold` (itens com o valor final e o cheio).

## Notificações (WhatsApp / e-mail)

Nenhuma nova. Os e-mails da reserva não mostram preço por item (fora do escopo).

## Riscos / questões em aberto

- **R-1 — Promoção mudou entre ver o horário e reservar.** O hold recalcula; o cliente pode ver no resumo um total
  diferente do que viu no horário (para mais, se a promoção acabou ou foi pausada). Mitigação: o resumo mostra o total
  do servidor (critério 8). Aceito: é o mesmo que acontece hoje se o lojista muda o preço do serviço.
- **R-2 — Reagendar mantém o desconto fora da janela (D4).** Decisão do Augusto; o lojista é quem reagenda.
- **R-3 — Custo das rotas públicas.** Uma consulta a mais por `/slots`, `/servicos` e hold. Limitado pelo teto de 50
  promoções por tenant e pelos limitadores de sempre.
- **R-5 — Riscos aceitos da validação** (abaixo de severidade média): oráculo de tempo do plano (o Premium consulta
  as promoções, o Básico não — ~1 ms); descer de plano entre o hold e o pagamento mantém o preço do hold (D4); a regra
  de uma promoção pode ser reconstruída amostrando a grade (é o que ela mostra ao cliente); preço no piso deixa pouco
  líquido ao lojista (escolha dele); dois cadastros simultâneos podem passar o teto de 50 por um; uma consulta a mais da
  assinatura por chamada pública.
- **R-4 — O carrinho com o mesmo serviço em horários diferentes** tem preços diferentes por item; o agendar hoje
  calcula o preço do item no cliente (`escolhas.ts`). Passa a usar o preço anotado no horário escolhido, e o total
  final vem do hold.

## Ajustes do teste do Augusto (2026-11-11)

- **"A partir de" na lista de serviços.** O preço sem desconto na lista e com desconto só no horário confundia. O
  `/servicos` público passa a trazer `precoPromocionalCentavos`: o menor preço com desconto do serviço na janela de
  agendamento, sobre o valor base (o mesmo `aplicarDesconto` dos horários). O agendar mostra "a partir de R$ X" com o
  cheio riscado. Exposição: um valor que a grade já mostra; nada da promoção.
- **Descer de plano: a promoção não vale, e a tela agora diz isso.** Conferido no banco: depois do downgrade, o
  `recursoLiberado` dá falso e o agendar não aplica o desconto (nem no horário, nem no hold). O que enganava era a
  lista do painel, que calculava a situação só pelas datas e mostrava "Valendo". A api passa a devolver a situação
  `fora_do_plano` ("Parada: fora do plano") quando o plano não cobre o recurso. A decisão D5 (guardar e pausar) segue:
  voltar ao Premium reativa sem recadastrar.
- **Voltar do Stripe para a tela de origem.** O `POST /assinatura/portal` aceita `retorno` numa lista fechada
  (`assinatura`, `promocoes`); a api monta a URL. Na volta (`?portal=voltou`), o painel relê a assinatura e as
  promoções algumas vezes nos primeiros segundos — o webhook pode chegar depois do redirect, e o cache era de 5 min.
- **Causa do "não liberou" no primeiro teste:** o Stripe de teste não tinha o endpoint de Billing cadastrado
  (`/webhooks/stripe`). Cadastrado pelo Augusto em 2026-11-11; o diagnóstico já mostra webhooks chegando.
