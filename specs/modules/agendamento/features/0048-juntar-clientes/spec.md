# [0048] Área de clientes — juntar e separar clientes (6ª fatia do #155)

- Status: concluída (kickoff de 2026-11-12: spec-critique e invariantes-guard GO com ajustes, ajustes aplicados no
  `plan.md`; testada no browser pelo Augusto e mergeada em `staging` em 2026-11-12)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#155** do `specs/system/roadmap.md` (seção AJ), a **6ª e última fatia** (decisão do Augusto no kickoff
  de 2026-11-11, mantida na 0047 P1; escolhida como próxima frente em 2026-11-12). Fatias anteriores: `0042` (lista +
  detalhe), `0043` (falta e busca), `0045` (anotações), `0046` (eliminação a pedido), `0047` (ações, agenda → cliente,
  exportar, notas na lista). Número: `specs/modules/agendamento/features` termina na `0047`; nenhuma branch aberta usa
  `0048`. **Regra do congelamento:** achado abaixo de severidade média vai para "Riscos aceitos".

## Problema / motivação

Um cliente da área é **uma chave**: o e-mail da reserva ou, nas reservas antigas sem e-mail, o telefone (P1 da 0042).
A mesma pessoa aparece **duas vezes** quando reservou com dois e-mails, ou uma vez com e-mail e outra (antiga) só com
telefone. A 0042 aceitou isso, e a 0046 (R5) registrou a consequência: o histórico, as faltas e as anotações dela ficam
partidos, e eliminar os dados de um não toca o outro. Falta à equipe um jeito de dizer "esses dois são a mesma pessoa"
— e de desfazer, se errar.

## Decisões de produto (kickoff de 2026-11-12)

- **P1. Juntar não reescreve as reservas.** Juntar é um **vínculo** do estabelecimento: "a chave B aparece como o
  cliente A". As reservas, os pagamentos e as anotações continuam gravados com a chave com que nasceram; a área de
  clientes é que passa a mostrar os dois como um. Assim "Minhas reservas" do consumidor (`agendar`, ligado ao e-mail
  dele), os avisos por e-mail e o pagamento não mudam em nada, e **dá para separar** voltando exatamente ao que era.
- **P2. Fica o cliente aberto.** No detalhe do cliente A, "Juntar com outro cliente" procura e escolhe o B; A é o
  **principal** (a chave pela qual o cliente é aberto, anotado e eliminado) e B passa a ser um **contato juntado**. Se B
  já tinha contatos juntados, todos passam para A (o grupo nunca tem dois níveis).
- **P3. Separar devolve o contato.** No detalhe, a seção "Também aparece como" lista os contatos juntados; "Separar"
  devolve um deles a cliente próprio, com as reservas e as anotações que nasceram com ele. Anotações escritas **depois**
  de juntar ficam com o principal.
- **P4. Só o dono junta e separa.** Juntar muda de quem é o histórico, as anotações e o alcance da eliminação (0046).
  A equipe vê o cliente juntado e os contatos dele (como já vê na agenda), mas não vê os botões; a api responde `403`.
- **P5. Teto de 5 contatos por cliente** (o principal + 4). Juntar além disso é recusado com uma mensagem.
- **P6. Eliminar um cliente juntado elimina todos os contatos dele** (todas as reservas, pagamentos, anotações e
  cadastros de cada chave) e apaga os vínculos. O modal de eliminação lista os contatos que serão incluídos.

## Decisões técnicas do kickoff (dentro do mandato)

- **D1. Tabela nova `agendamento_vinculos_cliente`** (`VinculoCliente`): `tenantId`, a chave juntada (`chaveTipo`,
  `chaveValor`), a principal (`principalTipo`, `principalValor`), `autorId`, `criadoEm`. Única por (`tenantId`,
  `chaveTipo`, `chaveValor`) — uma chave está em no máximo um grupo; `CHECK` impede vínculo de uma chave com ela mesma.
  Guarda e-mail e telefone (dado pessoal): a eliminação (P6) apaga as linhas.
- **D2. O SQL da área agrupa pelo grupo.** O CTE da 0042 ganha um `LEFT JOIN` no vínculo **com o `tenantId` no próprio
  `ON`** e calcula, por reserva, a chave do grupo (a principal, se a chave dela estiver juntada; senão a própria). O
  `GROUP BY` passa a ser por essa chave. Lista, busca, contadores, detalhe, cliente da reserva e exportação passam a ver
  o grupo sem segunda implementação. O e-mail mostrado é o da reserva mais recente que tem e-mail.
- **D3. Toda entrada por chave resolve a principal no servidor** (`resolverPrincipal`): consultar, anotar, listar notas,
  eliminar, cliente da reserva. Uma chave juntada vinda de uma tela antiga abre o grupo inteiro.
- **D4. As anotações são lidas pelo grupo** (todas as chaves) e criadas com a principal. Contagem na lista soma o grupo.
- **D5. Concorrência:** juntar, separar, eliminar e criar nota rodam sob a trava por cliente da 0046
  (`comTravaDoCliente`) **da principal** (juntar trava as duas principais) e conferem, dentro da trava, que a
  principal ainda é principal; se mudou, `409 CLIENTE_EM_ALTERACAO`.
- **D6. Só `services/juncao/` toca `VinculoCliente`** pelo Prisma, e a única referência SQL à tabela é o `LEFT JOIN` do
  `consultaClientes.ts`. Um gate novo (`juncao.gate.spec.ts`) trava quem toca e quem importa.

## Resultado esperado (critérios de aceite)

**Juntar (P2, P4, P5)**
- **C1.** No detalhe do cliente, só o **dono** vê **"Juntar com outro cliente"** (à direita, no rodapé, antes do
  "Eliminar dados do cliente"). Abre um modal com um campo de busca (a mesma busca da lista: nome, e-mail, telefone,
  notas); os resultados não incluem o próprio cliente.
- **C2.** Escolher um resultado mostra a confirmação: "Juntar <nome B> (<contato B>) a <nome A>? As reservas, faltas e
  anotações de <nome B> passam a aparecer aqui. Dá para separar depois." com **Cancelar** e **Juntar**.
- **C3.** Juntar responde `204`; o painel mostra o toast "Clientes juntados.", o detalhe passa a mostrar o grupo
  (contadores somados, reservas dos dois, anotações dos dois, "Também aparece como") e a lista deixa de mostrar o B.
- **C4.** Recusas, sem mudar nada: o mesmo cliente ou dois já juntados ⇒ `409 CLIENTES_JA_JUNTOS`; o grupo passaria de
  5 contatos ⇒ `409 LIMITE_CONTATOS_CLIENTE` ("Um cliente pode juntar no máximo 5 contatos."); chave que não é cliente
  neste estabelecimento ⇒ `404 CLIENTE_NAO_ENCONTRADO`; corpo fora do contrato ⇒ `400`; quem não é dono ⇒ `403`.
- **C5.** Juntar um B que já tinha contatos juntados leva todos eles para A (P2).

**Separar (P3)**
- **C6.** No detalhe, a seção **"Também aparece como"** lista cada contato juntado (e-mail ou telefone formatado) para
  toda a equipe; o dono vê **"Separar"** em cada um, com a confirmação "Separar <contato>? As reservas e anotações feitas
  com esse contato voltam a aparecer como outro cliente."
- **C7.** Separar responde `204`, toast "Contato separado."; o contato volta à lista como cliente próprio, com as
  reservas e as notas que nasceram com ele. Contato que não está juntado a esse cliente ⇒ `404 VINCULO_NAO_ENCONTRADO`.

**O grupo em toda a área (D2–D4)**
- **C8.** Lista, busca (inclusive por e-mail, telefone ou nota de qualquer contato do grupo), contadores, "Ver cliente"
  da agenda, quadro de anotações da reserva na agenda e exportação tratam o grupo como **um** cliente, com a chave da
  principal. A exportação traz uma linha por grupo.
- **C9.** Abrir o detalhe (ou anotar) por uma chave juntada abre o grupo da principal.
- **C10.** Uma reserva nova feita com qualquer **e-mail** do grupo entra no grupo sozinha (reserva nova sempre tem
  e-mail desde a 0016; o contato de telefone só reúne as reservas antigas).

**Eliminação (P6)**
- **C11.** Eliminar um cliente juntado confere as pendências (0046 P2) em **todas** as reservas e pagamentos do grupo;
  sem pendência, anonimiza todos, apaga as notas de todas as chaves, os cadastros de cada e-mail do grupo e os vínculos.
  O modal mostra "Inclui também: <contatos>". O registro da eliminação conta tudo (sem dado da pessoa, como hoje).

**Isolamento**
- **C12.** Nenhum vínculo cruza estabelecimentos: o mesmo e-mail juntado num estabelecimento não muda nada em outro, e
  uma chave de outro estabelecimento dá `404`.
- **C13.** Rotas novas: `401` sem sessão, `402` sem assinatura, `403` sem o header próprio (CSRF, core/0034).

## Escopo

- **Dentro:** contrato (entradas de juntar e separar, `contatosJuntados` no detalhe, teto, erros); migration da tabela;
  `services/juncao/` (leitura do grupo, juntar, separar, apagar vínculos); SQL agrupando pelo grupo; serviços da área,
  das anotações e da eliminação resolvendo a principal e lendo o grupo; rotas `POST /clientes/juntar` e
  `POST /clientes/separar` (só dono); gates (`juncao.gate` novo; `clientes.gate`, `anotacoes.gate`, `eliminacao.gate`
  ajustados); testes de invariante, anti-abuso e HTTP; painel (botão, modal de busca e confirmação, "Também aparece
  como", "Separar", contatos no modal de eliminação); docs e roadmap.
- **Fora:**
  - Sugerir duplicados automaticamente (mesmo telefone, nome parecido) — a equipe acha pela busca.
  - Trocar qual contato é o principal (separar e juntar de novo resolve).
  - Mesclar fisicamente (reescrever e-mail ou telefone nas reservas) — P1.
  - Histórico de quem juntou/separou com tela (a linha do vínculo guarda autor e data enquanto existe; R2).
  - Juntar no `agendar` ou unir contas de consumidor.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** rotas no roteador privado (`ensureAuthenticated → withTenant → ensureEntitlement`); o tenant
  vem só de `req.tenant!.id`. Todo acesso ao vínculo filtra `tenantId` (Prisma no `where`; no SQL, no `ON` do
  `LEFT JOIN`, junto com reserva e item). As chaves do corpo só **restringem** dentro do tenant: juntar exige que as
  duas sejam clientes do tenant (predicado do detalhe da 0042). Escritas por `updateMany`/`deleteMany`/`create` com
  `tenantId`; nenhuma por id solto. `tenantId` vazio lança antes de consultar.
- **Entitlement:** as rotas herdam o `router.use` do módulo; `ensurePapel("owner")` em juntar e separar. Não é recurso
  Premium. Teste HTTP `401`/`402`/`403`.
- **Superfície:** **só privada** (nada no `agendar`, no admin, em notificação ou worker). Corpo zod estrito, chaves no
  corpo (nunca na URL), `POST` (CSRF), resposta `204` sem corpo, nenhum log com a chave.

## Impacto por app

- **contracts:** `JuntarClientesInput { chave, outra }`, `SepararContatoInput { chave, contato }` (estritos),
  `MAX_CONTATOS_POR_CLIENTE = 5`, `ClienteDetalhe.contatosJuntados: ChaveCliente[]`.
- **api:** migration + `VinculoCliente`; `services/juncao/` (`grupoDoCliente.ts`, `JuntarClientesService`,
  `SepararContatoService`, `apagarVinculosDoGrupo.ts`); `consultaClientes.ts` (CTE com o vínculo, `GROUP BY` do grupo,
  busca por nota no `bool_or`); `ListarClientesService`, `ConsultarClienteService`, `ClienteDaReservaService`,
  `anotacoesDosClientes`, `CriarAnotacaoClienteService`, `ListarAnotacoesClienteService`,
  `ListarAnotacoesDaReservaService`, `ResumoAnotacoesReservaService`, `apagarAnotacoesDoCliente`,
  `EliminarClienteService` lendo o grupo; duas rotas; gates e testes.
- **painel:** `lib/api/agendamento.ts` (`juntarClientes`, `separarContato`); hooks; `JuntarClienteModal`; seção "Também
  aparece como" e "Separar" no `ClienteDetalheSheet`; contatos no `EliminarClienteModal`.
- **agendar:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento` (privado):

| Rota | Quem | Entrada | Resposta |
|---|---|---|---|
| `POST /clientes/juntar` (nova) | dono | `{ chave, outra }` | `204` · `400` · `403` · `404 CLIENTE_NAO_ENCONTRADO` · `409 CLIENTES_JA_JUNTOS \| LIMITE_CONTATOS_CLIENTE \| CLIENTE_EM_ALTERACAO` · `401` · `402` |
| `POST /clientes/separar` (nova) | dono | `{ chave, contato }` | `204` · `400` · `403` · `404 VINCULO_NAO_ENCONTRADO` · `409 CLIENTE_EM_ALTERACAO` · `401` · `402` |
| `POST /clientes/consultar` | equipe | sem mudança | `ClienteDetalhe` ganha `contatosJuntados` |
| lista, busca, cliente da reserva, exportar, anotações, eliminar | — | sem mudança | passam a tratar o grupo (C8–C11) |

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1. Juntar errado.** O dono junta duas pessoas diferentes: a equipe vê o histórico das duas como um. Mitigação:
  confirmação com nome e contato, só o dono, separar desfaz. Se o dono **eliminar** um grupo juntado por engano, as duas
  pessoas perdem os dados — o modal lista os contatos incluídos (C11). Aceito.
- **R2. Sem trilha de juntar/separar.** O vínculo guarda autor e data enquanto existe; separar apaga a linha. Aceito
  (é reversível e não destrói dado).
- **R3. Custo do SQL.** O `LEFT JOIN` pelo índice único (`tenantId`, `chaveTipo`, `chaveValor`) acrescenta pouco à
  agregação da 0042 (R1 dela). Aceito.
- **R4. Teto de notas por grupo (50).** Juntar dois clientes com muitas notas pode passar de 50: o grupo mostra todas
  (até 5 × 50), mas só aceita nota nova depois de ficar abaixo de 50. Aceito.
- **R5. Quadro de notas de um hold** com o e-mail de um contato mostra as notas do grupo (G7 do guard; dentro do
  tenant). Aceito.
