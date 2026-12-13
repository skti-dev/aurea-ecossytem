# [0045] Área de clientes — anotações sobre o cliente (3ª fatia do #155)

- Status: concluída (aprovada no kickoff de 2026-11-11: critique e invariantes-guard GO com ajustes, ajustes aplicados;
  testada e fechada pelo Augusto em 2026-11-11, com o "Ver todas" do quadro da agenda pedido no teste; mergeada em `staging` em 2026-11-11)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#155** do `specs/system/roadmap.md` (seção AJ). Épico fatiado: a 1ª fatia (lista + detalhe) é a
  `agendamento/0042`; a 2ª (falta e busca) é a `agendamento/0043`. Esta é a **3ª fatia: anotações sobre o cliente**.
  A eliminação dos dados de um cliente a pedido dele (R1 da 0041) segue numa fatia própria. Número:
  `specs/modules/agendamento/features` termina na `0044`; nenhuma branch aberta usa `0045`. **Regra do
  congelamento:** achado abaixo de severidade média vai para "Riscos aceitos".

## Problema / motivação

A área de clientes diz **quem** é o cliente e **como** ele se comporta (realizadas, faltas, canceladas), mas não
guarda o que a equipe sabe dele: "prefere a Ju", "cabelo com química, não usar descolorante", "chega sempre 10 min
atrasado". Hoje isso fica na cabeça de quem atendeu ou num caderno. Quem atende amanhã não sabe.

## Decisões de produto (do Augusto, no kickoff de 2026-11-11)

- **P1. Várias notas datadas por cliente**, não um campo único: cada uma com texto curto, data e autor; da mais nova
  para a mais antiga; cada uma editável e apagável.
- **P2. Toda a equipe** cria, edita e apaga qualquer nota (como a falta e a agenda; sem `ensurePapel`).
- **P3. Onde aparece:** escreve e lê no **detalhe do cliente** (área de clientes); no **detalhe da reserva**, na
  agenda, aparece a nota mais recente do cliente daquela reserva e quantas há, para quem vai atender.
- **P4. Dado sensível (LGPD): só um aviso no campo** — "Anote só o necessário para o atendimento. O cliente não vê
  estas anotações." As notas **nunca saem do painel**: nada no `agendar`, nada em notificação, nada na área
  administrativa. Elas entram na fatia de eliminação a pedido (R1 da 0041).
- **Herdadas da 0042/0043:** um cliente é um e-mail no estabelecimento (telefone só para as reservas antigas sem
  e-mail); a área deriva das reservas, nunca do `Consumidor`; a chave do cliente nunca vai para a URL.

## Decisões técnicas do kickoff (dentro do mandato)

- **D1. A nota é presa à chave do cliente, não a uma reserva nem ao `Consumidor`.** Tabela própria
  `agendamento_anotacoes_cliente` com `tenantId`, `chaveTipo` (`email`/`telefone`) e `chaveValor` — exatamente a
  `ChaveCliente` da 0042. Sem FK para `Tenant` (como os demais modelos do módulo) nem para `User`.
- **D2. Só se anota cliente que existe no estabelecimento:** criar exige ao menos uma reserva do cliente no tenant
  (o mesmo predicado do detalhe da 0042); senão `404 CLIENTE_NAO_ENCONTRADO`. Editar e apagar vão pelo **id** da nota
  (uuid na URL, sem dado pessoal), sempre com `{ id, tenantId }`.
- **D3. Autor = `req.user.id`, coluna solta** (`autorId`, precedente: `HistoricoNomeEstabelecimento.alteradoPor`). O
  nome é lido na hora por `{ id in, tenantId }`; um autor que não existir mais aparece como "Alguém da equipe".
  Editar grava `editadaEm` e mantém o autor original (a nota mostra "editada").
- **D4. Tetos:** texto de 1 a 500 caracteres (aparado); até **50 notas por cliente** (`409 LIMITE_ANOTACOES`).
- **D5. O aviso na agenda é uma consulta à parte**, `GET /reservas/:reservaId/anotacoes`: o servidor tira a chave da
  própria reserva (a mesma regra da 0042) e devolve `{ total, ultima }`. O painel só pede ao abrir o detalhe da
  reserva. `ReservaPainel` **não** muda: nada de N+1 na agenda e nenhum dos seis montadores de `ReservaPainel` passa a
  carregar dado de nota.
- **D6. Leitura das notas por `POST`** (`POST /clientes/anotacoes/listar`, chave no corpo), pela mesma razão do
  detalhe (D2 da 0042).
- **D7. Gate próprio** (`anotacoes.gate.spec.ts`, no molde do `promocoes.gate`): lista fechada de quem toca o modelo
  (só `services/anotacoes/`), e o grafo de imports a partir das rotas públicas, das notificações e das rotas do admin
  nunca alcança esses serviços. O `clientes.gate` estende a proibição do cadastro do consumidor à pasta nova.

## Resultado esperado (critérios de aceite)

**Detalhe do cliente**
- **C1.** O detalhe do cliente ganha a seção **"Anotações"** (entre os contadores e as reservas): a lista das notas,
  da mais nova para a mais antiga, cada uma com o texto (quebras de linha preservadas) e "<autor> · <dia>" (com o ano
  quando não é o atual), mais "· editada" quando foi editada. Sem notas: "Nenhuma anotação ainda."
- **C2.** Um campo de texto ("Nova anotação", até 500 caracteres, com contador) e o botão **"Adicionar"** à direita.
  Abaixo do campo, a dica: "Anote só o necessário para o atendimento. O cliente não vê estas anotações." Adicionar
  mostra o toast "Anotação adicionada." e limpa o campo; o botão fica desabilitado com o campo vazio (só espaços) ou
  enquanto grava.
- **C3.** Cada nota tem **"Editar"** (troca o texto por um campo com "Salvar" e "Cancelar"; toast "Anotação salva.") e
  **"Excluir"** (confirmação "Excluir esta anotação?", destrutiva; toast "Anotação excluída."). Qualquer papel da
  equipe vê os dois botões em qualquer nota (P2).
- **C4.** Na 50ª nota o campo some e aparece "Limite de 50 anotações para este cliente. Exclua uma para adicionar
  outra."; a api recusa a 51ª com `409 LIMITE_ANOTACOES`.

**Detalhe da reserva (agenda)**
- **C5.** No detalhe de uma reserva cujo cliente tem notas, aparece um quadro **"Anotação do cliente"** com o texto da
  mais recente (até 3 linhas) e, se houver mais, o botão **"Ver todas (+ N anotações)"**, que abre ali mesmo a lista
  inteira, com autor e data (e "Mostrar só a mais recente" para fechar) — ajuste do teste do Augusto em 2026-11-11.
  Sem notas, nada aparece. O quadro é só leitura.

**Regras e isolamento**
- **C6.** Criar nota para uma chave sem reserva no estabelecimento responde `404 CLIENTE_NAO_ENCONTRADO`, inclusive
  quando a chave tem reservas em outro estabelecimento. Editar ou apagar nota de outro estabelecimento (ou inexistente)
  responde `404 ANOTACAO_NAO_ENCONTRADA` e não grava. Id que não é uuid: `400` sem tocar o banco.
- **C7.** A lista e o aviso nunca trazem nota de outro estabelecimento, mesmo com o mesmo e-mail ou telefone.
- **C8.** As notas não aparecem no `agendar` (página da reserva pelo token, "Minhas reservas", qualquer rota pública),
  em notificação nenhuma, nem na área administrativa.
- **C9.** Excluir a conta do consumidor (0041) **não** apaga as notas: como as reservas, são registro do
  estabelecimento (P1 da 0041). A eliminação a pedido (fatia própria) as apagará junto.

## Escopo

- **Dentro:** modelo `AnotacaoCliente` + migration; CRUD (`listar`, criar, editar, excluir) e o resumo por reserva; seção
  no detalhe do cliente e quadro no detalhe da reserva; gate próprio e extensão do `clientes.gate`; testes; docs
  (context-map, invariantes, glossário, deploy, roadmap).
- **Fora:**
  - Eliminação/anonimização dos dados de um cliente a pedido dele (R1 da 0041) — fatia própria, que passa a incluir as
    notas.
  - Nota presa a uma reserva específica; anexos, menções, fixar nota, categorias/etiquetas.
  - Histórico de edições e quem editou (só "editada").
  - Mostrar as notas na lista de clientes ou buscar pelo texto das notas.
  - Abrir o detalhe do cliente a partir do quadro da agenda.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** todas as rotas no roteador privado (`ensureAuthenticated → withTenant →
  ensureEntitlement`); o tenant vem **só** de `req.tenant!.id`. O modelo tem `tenantId` e índice por ele. Criar prova o
  cliente por `findFirst` de reserva com `tenantId` (na reserva e no item) + o predicado da chave; editar e apagar por
  `updateMany`/`deleteMany({ id, tenantId })` (`count = 0` ⇒ `404`); listar por `{ tenantId, chaveTipo, chaveValor }`; o
  resumo da reserva lê a reserva por `{ id, tenantId }` e as notas pela chave dela **no mesmo tenant**; o nome do autor
  por `user.findMany({ id in, tenantId })`.
- **Entitlement:** as rotas herdam `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento"))`. Não é recurso Premium (sem `ensureRecurso`). Teste HTTP: 401 sem sessão, 402 sem
  assinatura.
- **Superfície:** **privada** (nada no `agendar`, nenhuma rota `public/*`). Endurecimento: corpo zod estrito (chave por
  `ChaveCliente`, texto aparado 1..500), id por `z.string().uuid()`; resposta montada campo a campo e validada pelo
  contrato; `no-store` nas leituras; mutações passam pelo filtro de CSRF da core/0034; teto de 50 notas por cliente; o
  gate D7 prova que nenhum caminho público, de notificação ou do admin alcança o modelo.

## Impacto por app

- **contracts:** `AnotacaoCliente`, `ListaAnotacoesCliente`, `ListarAnotacoesInput`, `CriarAnotacaoInput`,
  `EditarAnotacaoInput`, `ResumoAnotacoesReserva`, constantes `MAX_TEXTO_ANOTACAO` e `MAX_ANOTACOES_POR_CLIENTE`.
- **api:** modelo + migration; `services/anotacoes/` (listar, criar, editar, excluir, resumo da reserva); a regra
  "chave da reserva" exportada de `consultaClientes.ts`; cinco rotas; testes e gates.
- **painel:** `lib/api/agendamento.ts`, `hooks/useAnotacoesCliente.ts`, `lib/anotacoesCliente.ts` (+ spec),
  `components/AnotacoesCliente.tsx` no `ClienteDetalheSheet`, quadro no `ReservaDetalheSheet`.
- **agendar:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento` (privado; toda a equipe):

| Rota | Entrada | Resposta |
|---|---|---|
| `POST /clientes/anotacoes/listar` | `{ chave }` | `200 ListaAnotacoesCliente` (`no-store`) · `400` · `401` · `402` · `403` |
| `POST /clientes/anotacoes` | `{ chave, texto }` | `201 AnotacaoCliente` · `404 CLIENTE_NAO_ENCONTRADO` · `409 LIMITE_ANOTACOES` · `400` · `401` · `402` · `403` |
| `PUT /clientes/anotacoes/:id` | `{ texto }` | `200 AnotacaoCliente` · `404 ANOTACAO_NAO_ENCONTRADA` · `400` · `401` · `402` · `403` |
| `DELETE /clientes/anotacoes/:id` | — | `204` · `404 ANOTACAO_NAO_ENCONTRADA` · `400` · `401` · `402` · `403` |
| `GET /reservas/:reservaId/anotacoes` | — | `200 ResumoAnotacoesReserva` (`no-store`) · `404 RESERVA_NOT_FOUND` · `400` · `401` · `402` |
| `GET /reservas/:reservaId/anotacoes/todas` (ajuste do teste) | — | `200 ListaAnotacoesCliente` (`no-store`) · `404 RESERVA_NOT_FOUND` · `400` · `401` · `402` |

## Notificações (WhatsApp / e-mail)

Nenhuma (P4).

## Riscos / questões em aberto

- **R1. Dado sensível em texto livre.** A equipe pode anotar dado de saúde (alergia, gestação). O aviso no campo e o
  fato de a nota nunca sair do painel reduzem, não impedem. Filtrar texto livre não funciona de verdade. Aceito (P4).
- **R2. Quem editou não fica registrado.** A nota guarda o autor original e "editada"; toda a equipe pode editar e
  apagar (P2). Num desacordo, vale a última ação. Aceito.
- **R3. Nota de cliente com dois e-mails.** Quem usou dois e-mails é dois clientes (P1 da 0042) e as notas de um não
  aparecem no outro. Aceito.
- **R4. O aviso da agenda é uma consulta a mais por abertura do detalhe** (não por reserva da agenda). Barato. Aceito.
- **R5. Uma nota pode sobrar sem reserva.** Se todas as reservas do cliente sumirem (hoje nada apaga reserva), as
  notas ficam órfãs e invisíveis (a área não mostra o cliente). A eliminação a pedido apagará as duas coisas juntas.
  Aceito.
