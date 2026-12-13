# [0042] Área de clientes no painel — lista e detalhe (1ª fatia do #155)

- Status: concluída — testada no browser pelo Augusto e mergeada em `staging` em 2026-11-10 (aprovada no kickoff de 2026-11-10: critique e invariantes-guard GO com ajustes, ajustes aplicados)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#155** do `specs/system/roadmap.md` (seção AJ), primeiro da Trilha 2. Épico fatiado: esta é a
  **1ª fatia (lista + detalhe)**. Anotações, busca e faltas ficam para as fatias seguintes.

## Problema / motivação

O lojista não tem onde ver **quem** são os clientes dele. A agenda mostra reservas por dia; para saber se a
Ana já veio antes, quantas vezes cancelou ou quando volta, ele teria de folhear semanas de agenda. O dado
existe: toda reserva confirmada guarda nome, telefone e e-mail (obrigatório desde a 0016, em minúsculas
desde a 0024). Falta juntar as reservas por pessoa, dentro do estabelecimento.

## Decisões de produto (do Augusto, no kickoff de 2026-11-10)

- **P1. Um cliente = um e-mail no estabelecimento.** É o mesmo vínculo de "Minhas reservas" (P3 da 0023,
  0024). As reservas antigas **sem e-mail** (anteriores à 0016) viram cliente pelo **telefone**, só entre si
  (nunca se juntam a um cliente de e-mail). Quem usou dois e-mails aparece duas vezes: aceito.
- **P2. Toda a equipe vê**, como a agenda (que já mostra nome, telefone e e-mail a qualquer papel). Sem
  `ensurePapel`.
- **P3. A lista ordena por atividade recente:** primeiro quem tem reserva (passada ou futura) mais perto de
  agora. Paginada. A busca por nome fica para a fatia seguinte.
- **P4. "Falta" fica para depois.** Não existe hoje (a reserva só tem `hold`, `confirmada` e `cancelada`, e
  ninguém marca presença). Marcar falta pede estado novo, ação na agenda e regra de quando pode marcar: entra
  na próxima fatia do #155, com anotações e busca. Aqui o detalhe mostra **próximas**, **realizadas**
  (confirmadas cujo atendimento já começou) e **canceladas**.

## Decisões técnicas do kickoff (dentro do mandato)

- **D1. A área deriva só das reservas, nunca do `Consumidor`.** O nome e o telefone lembrados no
  `Consumidor` (D12 da 0023) são cópias do que já está na reserva; o cadastro não acrescenta nada à área e
  é exatamente o que a 0041 apaga. Lendo só `Reserva`/`ReservaServico`, o que a exclusão da conta apaga
  (cadastro, sessões, código) nunca aparece aqui, e o que ela mantém (as reservas, P1 da 0041) continua
  aparecendo, porque é registro do estabelecimento. Um gate de fonte trava que os serviços da área não tocam
  `consumidor`, `sessaoConsumidor` nem `codigoAcessoConsumidor`.
- **D2. A chave do cliente não vai na URL.** O detalhe é `POST /clientes/consultar` com a chave no corpo
  (precedente: `POST /expediente/impacto`, consulta que não grava). No painel, o detalhe abre num
  `BottomSheet` sem mudar a rota: e-mail e telefone não entram em URL, histórico do navegador nem log de
  acesso.

## Resultado esperado (critérios de aceite)

**Lista**
- **C1.** O painel ganha a aba **Clientes** (logo depois da Agenda; no menu de cima do dono, depois de
  Pagamentos, que já ocupa esse lugar), atrás do mesmo portão do módulo: some no
  bloqueio como as outras abas do módulo. No celular ela fica entre as fixas e a Disponibilidade passa para o
  "Mais".
- **C2.** A tela lista os clientes do estabelecimento, 20 por página, com "Anterior"/"Próxima" e o total
  ("37 clientes", "1 cliente"). Cada linha: **nome** (o da reserva mais recente), **e-mail** (ou "sem e-mail") e
  **telefone** (o da reserva mais recente), e um resumo: "N realizadas · N canceladas" e "Próxima: <dia, hora>"
  ou, sem próxima, "Última visita: <dia>" (com o ano quando não é o atual).
- **C3.** Entram as reservas `confirmada` e `cancelada` com nome e telefone; `hold` nunca. Ordem: menor
  distância entre agora e o início de alguma reserva do cliente; desempate pela chave (ordem total, estável
  entre páginas).
- **C4.** Sem reserva nenhuma (total zero, não página vazia): "Nenhum cliente ainda. Eles aparecem aqui depois da primeira reserva."

**Detalhe**
- **C5.** Tocar num cliente abre o detalhe (sheet): nome, e-mail (link `mailto:`), telefone (abre a conversa no WhatsApp, `wa.me` sem mensagem pronta, pedido do Augusto no teste de 2026-11-10; número fora do formato aparece sem link), os
  contadores (próximas, realizadas, canceladas) e as reservas dele, da mais tarde para a mais cedo, 20 por
  vez com "Ver mais". Cada reserva mostra dia e hora, serviços, profissional(is), valor e o selo **Próxima**,
  **Realizada** ou **Cancelada**. Só leitura nesta fatia (cancelar e reagendar seguem na agenda).
- **C6.** "Realizada" = `confirmada` cujo atendimento já começou pelo relógio do servidor (a mesma regra do
  `jaComecou`, 0039); "Próxima" = `confirmada` que ainda não começou.
- **C7.** O detalhe de uma chave sem reserva **no estabelecimento** responde `404 CLIENTE_NAO_ENCONTRADO`,
  inclusive quando o e-mail tem reservas em outro estabelecimento.

**LGPD e isolamento**
- **C8.** Excluir a conta do consumidor (0041) não tira o cliente da área nem muda o que ela mostra: a área
  nunca leu o cadastro. As reservas seguem lá (P1 da 0041).
- **C9.** Nenhum dado de outro estabelecimento entra na lista, nos contadores ou no detalhe, mesmo com o
  mesmo e-mail ou telefone.
- **C10.** As respostas saem com `Cache-Control: no-store` e nunca carregam `tenantId` nem o token
  self-service das reservas.

## Escopo

- **Dentro:** contratos da lista e do detalhe; serviço de agregação com SQL parametrizado; rotas
  `GET /clientes` e `POST /clientes/consultar` no roteador privado do módulo; testes de invariante, HTTP e
  gate de fonte; aba, tela e sheet no painel; docs (context-map, invariantes) e roadmap.
- **Fora (próximas fatias do #155):**
  - Marcar falta (P4), anotações sobre o cliente, busca por nome/e-mail/telefone.
  - Ações a partir do detalhe (cancelar, reagendar, WhatsApp com mensagem pronta).
  - Juntar dois e-mails da mesma pessoa, editar ou mesclar clientes.
  - Apagar ou anonimizar os dados de um cliente nas reservas a pedido dele (R1 da 0041). A área é o lugar
    natural para isso, numa fatia própria.
  - Exportar a lista.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** as duas rotas ficam no roteador privado (`ensureAuthenticated → withTenant →
  ensureEntitlement`); o tenant vem **só** de `req.tenant!.id` (do usuário). A agregação é **uma** consulta
  SQL parametrizada (`Prisma.sql`) que filtra `"tenantId"` nas **duas** tabelas (reserva e itens, também no
  `JOIN`), antes do `GROUP BY`: não existe agregação global por e-mail ou telefone que depois se filtre. A
  chave do cliente vem do corpo, mas só **restringe** dentro do tenant (é um `AND` a mais); uma chave de
  outro estabelecimento dá 404 (C7). As reservas do detalhe e os nomes de serviço e profissional são lidos com
  `tenantId` explícito (`montarReservaPainel`).
- **Entitlement:** as rotas herdam o `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento"))`. Teste HTTP: 401 sem sessão, 402 sem assinatura.
- **Superfície:** **privada** (nada no `agendar`, nenhuma rota `public/*`). Endurecimento: query e corpo zod
  estritos (`pagina` limitada, chave por união discriminada com e-mail normalizado ou E.164); resposta
  montada campo a campo e validada pelo contrato estrito; `no-store`; o `POST` passa pelo filtro de CSRF da
  core/0034 (o painel já manda o header próprio).

## Impacto por app

- **contracts:** `ChaveCliente`, `ClienteResumo`, `ListarClientesQuery`, `PaginaClientes`,
  `ConsultarClienteInput`, `ClienteDetalhe`, constantes de paginação.
- **api:** `consultaClientes` (SQL), `ListarClientesService`, `ConsultarClienteService`; duas rotas no
  `routes.ts` do módulo; testes (isolamento, HTTP, gate de fonte).
- **painel:** `lib/api/agendamento.ts`, `hooks/useClientes.ts`, `pages/agendamento/ClientesPage.tsx`,
  `components/ClienteDetalheSheet.tsx`, rota e aba.
- **agendar:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento` (privado):

| Rota | Entrada | Resposta |
|---|---|---|
| `GET /clientes` (nova) | `?pagina=1` | `200 PaginaClientes` (`no-store`) · `400` · `401` · `402` |
| `POST /clientes/consultar` (nova) | `{ chave: { tipo: "email", email } \| { tipo: "telefone", telefone }, pagina }` | `200 ClienteDetalhe` (`no-store`) · `404 CLIENTE_NAO_ENCONTRADO` · `400` · `401` · `402` · `403` (sem header próprio) |

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1. Custo da agregação.** A lista agrega todas as reservas do estabelecimento a cada página (índice
  `tenantId`). Para um negócio pequeno (milhares de reservas) é barato; se pesar, a saída é uma tabela de
  clientes materializada, numa fatia futura. Aceito.
- **R2. E-mail não provado.** Numa reserva anônima o e-mail é o que a pessoa digitou: alguém pode reservar
  com o e-mail de outra e a reserva cair no histórico dela, **dentro do mesmo estabelecimento**. É o mesmo
  vínculo que o lojista já vê na agenda; a área só junta. Aceito.
- **R3. Holds de pagamento que viraram `cancelada`** (0029: pagamento que falhou ou expirou) contam como
  canceladas, como já aparecem na agenda com o filtro de canceladas. Aceito.
- **R5. Leitura tolerante.** A chave devolvida pela lista é texto simples (não revalida e-mail nem E.164): uma
  reserva antiga com dado fora do formato atual não derruba a lista; a entrada do detalhe aceita o que a lista
  devolve. Ajuste A2 da crítica.
- **Riscos aceitos dos validadores (abaixo de média):** custo do detalhe (`60 consultas por página); SQL sem teste
  automatizado contra Postgres real (conferido à mão, T-A8); sem rate-limit na agregação (só desempenho do próprio
  tenant). Ver `critique.md` e `invariantes-guard.md`.
- **R4. Teto de leitura no detalhe.** O detalhe lê até `MAX_RESERVAS_LIDAS_CLIENTE` reservas do cliente e
  ordena em memória (o Prisma não ordena pelo item mais cedo sem SQL cru, como na 0024). Acima disso, as mais
  antigas não aparecem na lista (os contadores, que vêm do SQL, seguem certos). Aceito.
