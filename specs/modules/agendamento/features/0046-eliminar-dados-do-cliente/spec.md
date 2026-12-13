# [0046] Área de clientes — eliminar os dados de um cliente a pedido dele (4ª fatia do #155)

- Status: concluída (aprovada no kickoff de 2026-11-11: spec-critique e invariantes-guard GO com ajustes, ajustes
  aplicados no `plan.md` D11; testada no browser pelo Augusto e mergeada em `staging` em 2026-11-11)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#155** do `specs/system/roadmap.md` (seção AJ) e o **R1 da `agendamento/0041`** ("os dados das
  reservas ficam; o pedido de eliminação é com o estabelecimento, e a área de clientes é o lugar natural"). Fatias
  anteriores do #155: `0042` (lista + detalhe), `0043` (falta e busca), `0045` (anotações). Número:
  `specs/modules/agendamento/features` termina na `0045`; nenhuma branch aberta usa `0046`. **Regra do congelamento:**
  achado abaixo de severidade média vai para "Riscos aceitos".

## Problema / motivação

A LGPD (art. 18, VI) dá ao titular o direito de pedir a eliminação dos dados tratados com o consentimento dele. A
`0041` deixou o consumidor apagar a **conta** dele num estabelecimento (cadastro, sessões, código), mas, de propósito,
manteve as **reservas** (P1 dela): nome, telefone e e-mail gravados em cada reserva e em cada pagamento online, e
desde a `0045` as **anotações** da equipe sobre ele. O estabelecimento é o controlador desse registro; quando o
cliente pede "apaguem meus dados", hoje o lojista não tem como atender pelo painel. Esta fatia dá a ele essa
ferramenta, no detalhe do cliente.

## Decisões de produto (do Augusto, no kickoff de 2026-11-11)

- **P1. Anonimizar as reservas, não apagar.** As reservas do cliente continuam existindo (agenda, faturamento,
  pagamentos e contestações dependem delas — o pagamento tem FK `Restrict` e rastro no Stripe), mas perdem tudo que
  identifica a pessoa: nome, telefone, e-mail e o texto das observações que ela escreveu nas opções do serviço. O
  mesmo nos pagamentos online. O cliente **some da área de clientes**. Apagados de vez: as **anotações** da equipe
  sobre ele (0045) e, quando a chave é um e-mail, o **cadastro do consumidor** naquele estabelecimento, com as sessões
  e o código de acesso (o que a 0041 apaga).
- **P2. Pendência bloqueia.** Se o cliente tem reserva **futura ou em andamento**, pagamento **em andamento**,
  devolução **pendente** ou contestação **em aberto**, a eliminação é recusada e a tela diz o que resolver antes
  (cancelar as reservas futuras na agenda; esperar o pagamento, a devolução ou a contestação terminar). Nada some no
  meio de um processo.
- **P3. Só o dono.** A equipe não vê o botão, e a api responde `403` para quem não é `owner`.
- **P4. Confirmação forte e registro sem identidade.** O modal pede que o dono **digite ELIMINAR**. Fica um registro
  **append-only** de que uma eliminação aconteceu: quem fez, quando e quantas reservas, pagamentos e anotações foram
  tratados — **sem** nome, e-mail, telefone nem hash da chave do cliente.

## Decisões técnicas do kickoff (dentro do mandato)

- **D1. A unidade é a chave do cliente da 0042** (`ChaveCliente`: e-mail; telefone nas reservas antigas sem e-mail),
  vinda no corpo de um `POST` (nunca na URL), como o `/clientes/consultar`. Só elimina cliente que **existe** no
  estabelecimento pelo mesmo predicado do detalhe (senão `404 CLIENTE_NAO_ENCONTRADO`).
- **D2. Anonimizar = apagar os campos, com uma marca.** Na `Reserva`: `consumidorNome`, `consumidorTelefone` e
  `consumidorEmail` viram `NULL` e `anonimizadaEm` (coluna nova) recebe o instante. Nos itens (`ReservaServico.escolhas`),
  o texto livre `observacao` de cada opção sai (o nome da opção e os preços ficam: são do catálogo, não da pessoa). No
  `PagamentoReserva`: nome, telefone e e-mail viram texto vazio e `consumidorId` vira `NULL` (colunas obrigatórias;
  decisão de forma no plano). Reserva com `nome` nulo já fica fora da agregação da 0042, então o cliente some da lista,
  da busca e do detalhe sem mexer na consulta.
- **D3. Uma transação.** Conferir pendências, anonimizar, apagar anotações e cadastro e gravar o registro acontecem
  numa transação só; se qualquer passo falha, nada muda.
- **D4. Na agenda**, uma reserva anonimizada aparece como **"Cliente removido"** (sem nome, telefone, e-mail, nem
  quadro de anotações) — o horário, o serviço, o profissional e o valor continuam.

## Resultado esperado (critérios de aceite)

**Onde e quem**
- **C1.** No **detalhe do cliente** (área de clientes), o **dono** vê no fim da página o botão **"Eliminar dados do
  cliente"** (destrutivo, à direita). Quem não é dono não vê o botão; se chamar a api mesmo assim, recebe
  `403` e nada muda.

**Confirmação**
- **C2.** O botão abre um modal: "Eliminar os dados de <nome>? As reservas continuam na agenda e no faturamento, mas
  sem nome, telefone, e-mail e observações. As anotações da equipe e o cadastro do cliente no agendamento são
  apagados. Isso não pode ser desfeito." com um campo "Digite ELIMINAR para confirmar", **Cancelar** e **Eliminar**
  (destrutivo, desabilitado até o texto ser exatamente `ELIMINAR`).
- **C3.** A api exige o corpo estrito `{ chave, confirmacao: "ELIMINAR" }`; qualquer outra coisa dá `400` sem mudar
  nada.

**Bloqueio (P2)**
- **C4.** Com pendência, a api responde `409 ELIMINACAO_COM_PENDENCIAS` com a lista fechada de motivos (`reserva_futura`,
  `pagamento_em_andamento`, `devolucao_pendente`, `contestacao_aberta`) e **nada muda**. O modal mostra os motivos em
  linguagem leiga ("Tem reservas futuras ou em andamento. Cancele as futuras na agenda ou espere terminarem." etc.).
- **C5.** "Reserva futura ou em andamento" = reserva **confirmada** com algum item cujo fim ainda não passou. Reserva
  **cancelada** ou já realizada não bloqueia.

**Eliminação (sem pendência)**
- **C6.** Todas as reservas do cliente no estabelecimento (as da chave, confirmadas ou canceladas) ficam sem nome,
  telefone e e-mail, com a marca de anonimizada; o texto das observações sai dos itens. Os pagamentos online dessas
  reservas — e os pagamentos com o e-mail do cliente presos a reservas que nunca foram confirmadas — ficam sem nome,
  telefone, e-mail e sessão do consumidor. Valores, status, ids do Stripe, contestações e reembolsos **não mudam**.
- **C7.** As anotações do cliente (0045) são apagadas.
- **C8.** Se a chave é um e-mail, o cadastro do consumidor com esse e-mail **naquele estabelecimento**, as sessões dele
  e o código de acesso vivo são apagados (o mesmo efeito da exclusão de conta da 0041). Em chave de telefone não há
  cadastro a apagar.
- **C9.** Fica uma linha no **registro de eliminações** (append-only no banco): estabelecimento, quem fez (o dono),
  quando e as contagens (reservas, pagamentos, anotações, cadastro apagado sim/não). Nenhum dado do cliente.
- **C10.** A resposta é `204`. O painel fecha o modal, mostra o toast "Dados do cliente eliminados." e volta para a
  lista de clientes, onde ele não aparece mais (nem na busca).
- **C11.** Na agenda, as reservas anonimizadas aparecem como "Cliente removido", sem dados de contato nem quadro de
  anotações; continuam contando para o faturamento e a ocupação como antes.

**Isolamento e efeitos colaterais**
- **C12.** Nada de **outro** estabelecimento muda, mesmo com o mesmo e-mail ou telefone (cada estabelecimento é
  controlador do seu registro).
- **C13.** Nenhum e-mail ou WhatsApp sai por causa da eliminação. Uma notificação já na fila para uma dessas reservas
  (raro: só há reservas passadas ou canceladas) encontra a reserva sem contato e é descartada.
- **C14.** Depois da eliminação, o cliente pode reservar de novo: a reserva nova é um registro novo, e ele volta a
  aparecer na área de clientes só com ela.
- **C15.** Eliminar de novo um cliente que já foi eliminado dá `404` (ele não existe mais na área).

## Escopo

- **Dentro:** contrato (entrada, motivos de bloqueio, flag "cliente removido" na reserva do painel); coluna
  `anonimizadaEm` na `Reserva`; tabela append-only do registro; serviço e rota de eliminação (só dono); método novo no
  escritor de pagamento; exclusão das anotações; gates (ocupação, escritor de pagamento, anotações, trilhas append-only,
  clientes); testes de invariante, de anti-abuso e HTTP; botão e modal no detalhe do cliente; "Cliente removido" na
  agenda; docs e roadmap.
- **Fora:**
  - Os dados do cliente que **saíram** do Aurea: no Stripe da conta do estabelecimento (e-mail do Checkout), nos
    e-mails já entregues, nos logs. A tela avisa que os dados no Stripe do estabelecimento ficam lá (R1).
  - Uma tela para ler o registro de eliminações (fica no banco; R3).
  - Eliminar com a assinatura vencida ou o estabelecimento suspenso (R2).
  - Pedido feito pelo próprio consumidor no `agendar` (continua a 0041, que apaga a conta; o resto é com o
    estabelecimento).
  - Contadores no Redis chaveados pelo e-mail (R4 da 0041, ≤ 24 h).
  - Juntar clientes (o mesmo telefone num cliente de e-mail e num de telefone continuam dois clientes; eliminar um
    não toca o outro — R5).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant vem do usuário autenticado (`withTenant`); a chave do corpo só restringe
  **dentro** dele (outro tenant ⇒ `404`, como a 0042). Toda leitura e escrita filtra `tenantId` — na reserva, no item
  (também nas relações), no pagamento, nas sessões e contestações conferidas para o bloqueio, nas anotações, no cadastro,
  nas sessões e no código do consumidor, e no registro. As escritas são `updateMany`/`deleteMany` com `tenantId` no
  `where`; nenhuma por id solto. O registro não guarda dado do cliente.
- **Entitlement:** rota privada do módulo, atrás de `ensureAuthenticated` → `withTenant` → `ensureEntitlement("agendamento")`
  (o `router.use`), mais `ensurePapel("owner")` na rota. Não é recurso de plano. Com a assinatura vencida, o portão
  responde `402` (R2).
- **Superfície:** **só privada** (painel). Nada no `agendar`, no admin ou em notificação. Validação estrita (zod), a
  chave fora da URL e dos logs, resposta `204` sem corpo, `no-store` não se aplica (não devolve dado). Escrita
  destrutiva protegida por papel, confirmação digitada e o filtro CSRF da core/0034 (já global).

## Impacto por app

- **contracts:** `EliminarClienteInput` (`{ chave: ChaveCliente, confirmacao: z.literal("ELIMINAR") }`, estrito),
  `MotivoBloqueioEliminacao` (enum fechado), forma do corpo do `409`, flag `clienteRemovido` na reserva do painel.
- **api:** migration (coluna `anonimizadaEm`, tabela do registro com trigger append-only); `EliminarClienteService`;
  rota `POST /clientes/eliminar` com `ensurePapel("owner")`; método de anonimização no `EscritorPagamentoReserva`;
  exclusão das anotações pela pasta `services/anotacoes/`; `montarReservaPainel` com `clienteRemovido`; gates; testes.
- **painel:** botão e modal no detalhe do cliente (só dono), motivos do bloqueio, toast e volta para a lista; "Cliente
  removido" no detalhe da reserva da agenda (sem quadro de anotações).
- **agendar:** nada (o link do e-mail de uma reserva passada passa a mostrar a reserva sem os dados — já trata
  `consumidor` ausente; conferir no plano).

## Contratos de API envolvidos

Sob `/modules/agendamento` (privada):

| Rota | Portão | Resposta |
|---|---|---|
| `POST /clientes/eliminar` `{ chave, confirmacao: "ELIMINAR" }` (nova) | auth → tenant → módulo → `ensurePapel("owner")` | `204` · `400` · `403` · `404 CLIENTE_NAO_ENCONTRADO` · `409 ELIMINACAO_COM_PENDENCIAS { motivos }` · `402` |
| Reserva no painel (agenda, detalhe do cliente) | inalterado | ganha `clienteRemovido: boolean` |

## Notificações (WhatsApp / e-mail)

Nenhuma (C13).

## Riscos / questões em aberto

- **R1. Dados fora do Aurea.** O e-mail do cliente vai para o Checkout do Stripe na conta do **estabelecimento**
  (0029); e-mails entregues e logs também ficam. A eliminação cuida do que o Aurea guarda. O modal avisa: "Dados de
  pagamentos online que estão na sua conta Stripe ficam lá." Aceito.
- **R2. Assinatura vencida ou suspenso:** o dono não chega à área (`402`/`404`). O pedido vai pela SeabraTech,
  manualmente. Raro. Aceito.
- **R3. O registro não tem tela.** Fica no banco para provar, se perguntarem, que uma eliminação aconteceu e quando —
  sem dizer de quem (P4). Aceito.
- **R4. Corrida com uma reserva nova.** Uma reserva confirmada enquanto a eliminação roda pode ficar com os dados (é
  um registro novo, feito depois do pedido) — o cliente reaparece na área com ela (C14). Aceito.
- **R5. Uma pessoa, dois clientes.** O mesmo telefone pode aparecer num cliente de e-mail e num cliente de telefone
  (reservas antigas sem e-mail). Cada um é eliminado à parte; a tela mostra o cliente que se está eliminando. Aceito.
