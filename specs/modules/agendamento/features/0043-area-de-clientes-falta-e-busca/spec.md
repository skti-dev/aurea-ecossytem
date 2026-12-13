# [0043] Área de clientes — falta e busca (2ª fatia do #155)

- Status: concluída — testada no browser pelo Augusto e mergeada em `staging` em 2026-11-10 (aprovada no kickoff de 2026-11-10: critique e invariantes-guard GO com ajustes, ajustes
  aplicados; fatia e regras de produto decididas pelo Augusto)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#155** do `specs/system/roadmap.md` (seção AJ). Épico fatiado: a 1ª fatia (lista + detalhe) é a
  `agendamento/0042`. Esta é a **2ª fatia: falta (não comparecimento) e busca**. Anotações sobre o cliente ficam
  para a 3ª; a eliminação dos dados de um cliente a pedido dele (R1 da 0041) fica numa fatia própria.

## Problema / motivação

A área de clientes (0042) mostra quem reservou, mas não responde duas perguntas do dia a dia do lojista:

1. **"Esse cliente costuma faltar?"** Hoje não existe falta: uma reserva confirmada cujo horário passou aparece
   como "Realizada", tenha a pessoa vindo ou não. Não há onde registrar que ela não apareceu.
2. **"Cadê a Ana?"** A lista só pagina por atividade recente. Com algumas centenas de clientes, achar uma pessoa
   pelo nome, e-mail ou telefone exige folhear página por página.

## Decisões de produto (do Augusto, no kickoff de 2026-11-10)

- **P1. Esta fatia é falta + busca.** Anotações ficam para a 3ª fatia; a eliminação dos dados a pedido do cliente
  (LGPD, destrutiva) vai numa fatia própria.
- **P2. Toda a equipe marca falta**, como cancela e reagenda na agenda (sem `ensurePapel`). Só **depois que o
  horário da reserva começou** (a mesma régua do `jaComecou`, 0039). **Dá para desfazer** (marcou errado).
- **P3. A falta se marca no detalhe da reserva, na agenda.** A área de clientes só mostra (selo "Falta" e o
  contador); o detalhe do cliente segue só leitura.
- **P4. A falta é só registro.** O cliente não recebe nada, não vê nada no `agendar` e nada é bloqueado (ele
  continua podendo reservar). Pagamento online não muda (nada de reembolso automático).
- **Herdadas da 0042:** um cliente é um e-mail no estabelecimento (telefone só para as reservas antigas sem
  e-mail); toda a equipe vê a área; a área deriva só das reservas, nunca do `Consumidor`; a chave do cliente
  nunca vai para a URL.

## Decisões técnicas do kickoff (dentro do mandato)

- **D1. Falta é uma marca na reserva, não um status novo.** Uma coluna `faltaEm` (instante em que foi marcada,
  `NULL` = sem falta) em `agendamento_reservas`. A reserva continua `confirmada`: a ocupação, os pagamentos, as
  notificações, o `agendar` e os relatórios que olham o `status` não mudam (há uma dúzia de lugares que
  comparam `status` na api e mais alguns nos fronts). Um status novo obrigaria a revisar todos eles por um
  registro que não muda nenhum fluxo (P4).
- **D2. A régua de leitura é uma só:** uma reserva **é falta** quando `status = confirmada` **e** `faltaEm` é **igual
  ou posterior ao início atual** da reserva (o menor início dos itens). Como só se marca depois do início, uma marca
  válida sempre cumpre isso; uma marca que sobrou de antes de um reagendar (corrida) fica anterior ao novo início e
  nunca conta (A1 da crítica). Cancelada vence. A mesma régua no SQL dos contadores e no `ReservaPainel.falta`.
- **D3. Reagendar limpa a falta.** O reagendar não barra reserva que já começou (só a 0039 barra o cancelar);
  "faltou e remarquei" é o caso de uso. Ao mover um item, a mesma transação grava `faltaEm = NULL`.
- **D4. A busca é um `POST`** (`POST /clientes/buscar`, termo no corpo), pela mesma razão do detalhe (D2 da
  0042): nome, e-mail e telefone não entram em URL, histórico do navegador nem log de acesso. No painel, o termo
  vive só no estado da tela (nunca em `?q=`). A lista sem busca segue no `GET /clientes`.
- **D5. Quem escreve a `Reserva`:** a marcação de falta é um escritor novo de `Reserva`. O `ocupacao.gate.spec.ts`
  (lista fechada de escritores) ganha uma terceira classe, **"anota"**, travada para gravar só `faltaEm`.

## Resultado esperado (critérios de aceite)

**Marcar falta (agenda)**
- **C1.** No detalhe de uma reserva **confirmada que já começou**, a agenda mostra o botão **"Marcar falta"**.
  Tocar grava a falta, mostra o toast "Falta registrada." e o detalhe passa a mostrar o selo **"Faltou"** e o
  botão **"Desfazer falta"** (toast "Falta desfeita."). O sheet continua aberto.
- **C2.** Reserva que ainda não começou não mostra o botão; a api recusa com `409 RESERVA_NAO_COMECOU`
  ("Só dá para marcar falta depois do horário da reserva."). Reserva cancelada: `409 RESERVA_NAO_CONFIRMADA`.
  Reserva de outro estabelecimento ou inexistente: `404 RESERVA_NOT_FOUND`.
- **C3.** Marcar duas vezes, ou desfazer o que não está marcado, responde `200` sem mudar nada (idempotente).
  Desfazer não tem condição de horário.
- **C4.** Na agenda, o cartão do atendimento com falta fica esmaecido e ganha o selo **"Falta"** (no lugar do
  "Pago"; o "Contestado" continua).
- **C5.** Reagendar um item de uma reserva com falta limpa a falta (D3).

**Área de clientes**
- **C6.** Os contadores ganham **faltas**: o detalhe mostra quatro (Próximas, Realizadas, Faltas, Canceladas); a
  linha da lista mostra "N realizadas · N canceladas" e acrescenta "· N faltas" quando há falta. **Realizada**
  passa a ser confirmada que começou **e não é falta**; "Última visita" ignora as faltas.
- **C7.** No detalhe do cliente, cada reserva com falta mostra o selo **"Falta"** (no lugar de "Realizada").

**Busca**
- **C8.** A tela de clientes ganha um campo **"Buscar por nome, e-mail ou telefone"**. Com 2 caracteres ou mais
  (depois de aparar), a lista mostra só os clientes em que **alguma** reserva casa: nome sem diferença de
  maiúscula e acento ("joao" acha "João"), e-mail por trecho, telefone pelos dígitos quando o termo é "de telefone"
  (só dígitos, espaço e `()+-.`, com 3 dígitos ou mais; "11 98765" acha "+5511987654321"; "ana 2024" não procura
  telefone). Mesma ordem (atividade recente), 20 por página, com o total
  ("2 clientes"). Mudar o termo volta para a página 1.
- **C9.** Sem resultado: "Nenhum cliente encontrado para essa busca." (o vazio do estabelecimento sem clientes,
  C4 da 0042, segue igual). Limpar o campo volta à lista completa.
- **C10.** `%` e `_` no termo valem como texto, não como curinga.

**Isolamento e superfície**
- **C11.** A busca e os contadores nunca trazem dado de outro estabelecimento, mesmo com o mesmo nome, e-mail ou
  telefone. Marcar ou desfazer falta numa reserva de outro estabelecimento responde `404` e não grava.
- **C12.** A falta não aparece no `agendar` (nem na página da reserva pelo token, nem em "Minhas reservas") e não
  dispara notificação.

## Escopo

- **Dentro:** coluna `faltaEm` + migration; `PUT /reservas/:reservaId/falta`; `POST /clientes/buscar`; contadores e
  selo de falta no SQL, no `ReservaPainel` e no painel; reagendar limpa a falta; gate de escritores e gate da área;
  testes; docs (context-map, invariantes, glossário, roadmap).
- **Fora:**
  - Anotações sobre o cliente (3ª fatia do #155).
  - Eliminação/anonimização dos dados de um cliente a pedido dele (R1 da 0041) — fatia própria.
  - Marcar falta pelo detalhe do cliente (P3) ou em lote.
  - Quem marcou a falta (autoria) e histórico de marcações.
  - Qualquer consequência da falta: aviso, bloqueio, cobrança de taxa, reembolso (P4).
  - Busca por trecho em outros campos (serviço, profissional), ordenação por relevância.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** as duas rotas novas ficam no roteador privado (`ensureAuthenticated → withTenant →
  ensureEntitlement`); o tenant vem **só** de `req.tenant!.id`. A falta grava por `updateMany` com `{ id, tenantId,
  ... }` (reserva de outro tenant ⇒ 0 linhas ⇒ `404`), depois de um `findFirst({ id, tenantId })`. A busca é um
  `HAVING` sobre o mesmo SQL da 0042, que já filtra `tenantId` em reserva e item **antes** do agrupamento; o termo só
  restringe dentro do tenant, por parâmetro (`Prisma.sql`), nunca como texto. O reagendar limpa a falta com
  `{ id: reservaId, tenantId }` dentro da transação que já existe.
- **Entitlement:** as rotas herdam `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento"))`. Teste HTTP: 401 sem sessão, 402 sem assinatura.
- **Superfície:** **privada** (nada no `agendar`, nenhuma rota `public/*`). Endurecimento: corpo zod estrito
  (`{ falta: boolean }`; `{ busca: 2..100 caracteres, pagina }`); resposta montada campo a campo e validada pelo
  contrato (`ReservaPainel.parse`, `PaginaClientes.parse`); `no-store` na busca; `PUT` e `POST` passam pelo filtro de CSRF da core/0034 (o painel já manda o header
  próprio); o termo vai como parâmetro com `LIKE … ESCAPE` e os curingas escapados (C10). A falta não aparece na
  superfície pública (`ReservaPublica` não muda — C12).

## Impacto por app

- **contracts:** `ReservaPainel.falta`; `ClienteResumo.faltas`; `MarcarFaltaInput`; `BuscarClientesInput`;
  constantes do termo (`MIN_BUSCA_CLIENTES`, `MAX_BUSCA_CLIENTES`).
- **api:** migration `faltaEm`; `MarcarFaltaService`; `ReagendarItemService` limpa a falta; `montarReservaPainel`
  calcula `falta`; `consultaClientes` com `faltas`, a régua nova de `realizadas`/`ultimaVisita` e o filtro de busca;
  `ListarClientesService` aceita `busca`; duas rotas; testes e gates.
- **painel:** botão "Marcar falta"/"Desfazer falta" no `ReservaDetalheSheet`; selo "Falta" no cartão da agenda;
  campo de busca na `ClientesPage`; contador e selo de falta no `ClienteDetalheSheet` e na linha da lista.
- **agendar:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento` (privado):

| Rota | Entrada | Resposta |
|---|---|---|
| `PUT /reservas/:reservaId/falta` (nova) | `{ falta: boolean }` | `200 ReservaPainel` · `404 RESERVA_NOT_FOUND` · `409 RESERVA_NAO_COMECOU` · `409 RESERVA_NAO_CONFIRMADA` · `400` · `401` · `402` · `403` (sem header próprio) |
| `POST /clientes/buscar` (nova) | `{ busca: string, pagina }` | `200 PaginaClientes` (`no-store`) · `400` · `401` · `402` · `403` |
| `GET /clientes`, `POST /clientes/consultar` | iguais | `ClienteResumo` ganha `faltas` |
| `GET /reservas` e as que devolvem `ReservaPainel` | iguais | `ReservaPainel` ganha `falta` |

## Notificações (WhatsApp / e-mail)

Nenhuma (P4).

## Riscos / questões em aberto

- **R1. Falta não tem autor.** Não se grava quem marcou (fora do escopo). Toda a equipe pode marcar e desfazer;
  num desacordo, vale a última ação. Aceito.
- **R2. Falta com pagamento online.** A reserva paga continua paga; devolver (ou não) é com o lojista, pelo
  Stripe, como qualquer reembolso depois do início (D6 da 0039). Aceito (P4).
- **R3. Corrida marcar × cancelar/reagendar.** O cancelar só vale antes do início e a falta só depois; numa corrida
  pode sobrar `faltaEm` numa reserva cancelada (cancelada vence) ou movida para o futuro (a marca fica anterior ao
  novo início). A régua de leitura (D2) ignora os dois casos, também depois que o novo horário chega. Aceito.
- **R6. Botão pelo relógio do aparelho.** O painel mostra "Marcar falta" quando o servidor disse que começou **ou** o
  relógio do aparelho já passou do início (agenda aberta desde antes do horário). Com o aparelho adiantado, o botão
  aparece cedo e a api recusa com `409`. Aceito.
- **R4. Custo da busca.** A busca roda o mesmo SQL agregado da lista, com um `HAVING` a mais (R1 da 0042); o
  `translate`/`regexp_replace` por reserva não usa índice. Barato para milhares de reservas; uma tabela de
  clientes materializada resolve se pesar. Aceito.
- **R5. Acento só nas letras comuns do português.** A normalização cobre á à â ã ä é è ê ë í ì î ï ó ò ô õ ö ú ù
  û ü ç ñ (sem a extensão `unaccent`, que o banco não tem). Aceito.
