# [0047] Área de clientes — ações no detalhe, cliente a partir da agenda, exportar a lista e notas na lista (5ª fatia do #155)

- Status: concluída (aprovada no kickoff de 2026-11-11: critique e invariantes-guard GO com ajustes, ajustes aplicados;
  testada e aprovada pelo Augusto no browser em 2026-11-12; mergeada em `staging` em 2026-11-12)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#155** do `specs/system/roadmap.md` (seção AJ). Fatias anteriores: `0042` (lista + detalhe), `0043`
  (falta e busca), `0045` (anotações), `0046` (eliminação a pedido). Esta é a **5ª fatia**, com as sobras que as
  anteriores deixaram em "Fora": ações a partir do detalhe (0042), abrir o cliente a partir da agenda (0045), exportar a
  lista (0042) e notas na lista / busca pelo texto das notas (0045). **Juntar/mesclar clientes fica numa 6ª fatia
  própria** (decisão do Augusto no kickoff de 2026-11-11). Número: `specs/modules/agendamento/features` termina na
  `0046`; nenhuma branch aberta usa `0047`. **Regra do congelamento:** achado abaixo de severidade média vai para
  "Riscos aceitos".

## Problema / motivação

A área de clientes mostra quem é o cliente, mas para **agir** sobre uma reserva dele a equipe precisa sair da tela,
achar o dia na agenda e abrir a reserva lá. O caminho contrário também não existe: na agenda, quem está com a reserva
aberta não chega ao histórico e às anotações do cliente. O dono não tem como levar a lista para fora (planilha,
campanha). E as anotações, que já existem, não aparecem na lista nem entram na busca ("quem era a cliente da química?").

## Decisões de produto (kickoff de 2026-11-11)

- **P1. Escopo:** quatro peças (ações no detalhe, agenda → cliente, exportar, notas na lista e na busca). Juntar
  clientes fica de fora, numa fatia própria (Augusto).
- **P2. As ações no detalhe do cliente são as MESMAS da agenda.** Cada reserva da lista do cliente ganha **"Abrir"**,
  que mostra o mesmo detalhe da reserva da agenda: cancelar, reagendar cada atendimento, marcar falta, pagamento e o
  WhatsApp com as mensagens prontas da reserva (Lembrete, Confirmar presença, Remarcar). Não existe uma segunda
  implementação de cancelar/reagendar e nenhuma regra muda (cancelar só antes do início, reembolso, travas). O WhatsApp
  do cabeçalho do cliente continua com a "Saudação".
- **P3. Agenda → cliente:** no detalhe da reserva (agenda), um botão **"Ver cliente"** abre o detalhe do cliente daquela
  reserva (histórico, contadores, anotações). Não aparece em reserva sem cliente (hold) nem em "Cliente removido" (0046).
- **P4. Exportar só pelo DONO**, como a eliminação (0046): é a lista inteira de contatos saindo do sistema. Arquivo
  CSV que abre no Excel em português, com nome, e-mail, telefone, os quatro contadores, última visita e próxima reserva.
  **Sem anotações** (P4 da 0045: as notas nunca saem do painel). Exporta a lista inteira, não o resultado da busca.
- **P5. Notas na lista:** cada cliente com anotação mostra quantas tem ("2 anotações") na linha da lista.
- **P6. A busca também procura no texto das anotações**, além de nome, e-mail e telefone. Um cliente achado só pela
  nota aparece na lista como os outros.

## Decisões técnicas do kickoff (dentro do mandato)

- **D1. "Abrir" reaproveita o `ReservaDetalheSheet`** renderizado como **irmão** do sheet do cliente (o `BottomSheet`
  não usa portal — P-A1 da 0046). A reserva mostrada é a do próprio detalhe do cliente (`ReservaPainel`, o mesmo tipo
  da agenda), relida pela invalidação de `["agendamento","reservas"]` que as mutações já fazem. Dentro do detalhe do
  cliente o sheet da reserva **não** mostra o quadro de anotações (já estão na tela de baixo) nem o "Ver cliente" (não
  há laço).
- **D2. A chave do cliente da reserva sai do servidor** (`GET /reservas/:reservaId/cliente`), como na D5 da 0045: o
  painel nunca deriva nem manda uma chave a partir da reserva. Devolve o `ClienteResumo` (o cabeçalho), pelo mesmo SQL
  da lista restrito à chave; reserva sem cliente na área (hold, anonimizada, de outro tenant, inexistente) ⇒
  `404 CLIENTE_NAO_ENCONTRADO`. `ReservaPainel` **não** muda.
- **D3. Exportar é `POST /clientes/exportar`**, `ensurePapel("owner")` antes do parse, corpo estrito vazio (`{}`).
  `POST` para exigir o header próprio do CSRF (core/0034) — um `GET` com cookie não passa pelo filtro. Resposta
  `text/csv; charset=utf-8` com BOM, separador `;`, `\r\n`, todos os campos entre aspas, `Content-Disposition:
  attachment; filename="clientes-AAAA-MM-DD.csv"` (data no fuso do estabelecimento) e `no-store`. Datas `dd/mm/aaaa`
  no fuso do estabelecimento.
- **D4. Injeção de fórmula no CSV:** toda célula de texto que começa com `=`, `+`, `-`, `@`, tab ou `\r` ganha um `'`
  na frente (OWASP). O nome vem do consumidor anônimo: é entrada não confiável. O telefone `+55…` também ganha o `'`
  (aceito: aparece `'+55…` na planilha).
- **D5. Tetos da exportação:** no máximo `MAX_CLIENTES_EXPORTACAO = 10_000` clientes (o mesmo que a lista navega:
  500 páginas × 20); a mesma ordem da lista. Rate-limit **por tenant**, 10 por hora, `skipFailedRequests` (molde do
  `rateLimitNome`), montado na rota depois do `ensurePapel`. Um log de operação sem dado de pessoa (tenant, autor,
  quantidade) — sem tabela de registro (R2).
- **D6. Contagem e busca nas notas ficam dentro de `services/anotacoes/`**, por Prisma com `tenantId` (sem SQL cru, como
  o `anotacoes.gate` exige): um arquivo novo `anotacoesDosClientes.ts` com `contarAnotacoes(prisma, tenantId, chaves)`
  (`groupBy` por `chaveTipo`/`chaveValor`, `where: { tenantId, OR: chaves }`) e `chavesComAnotacao(prisma, tenantId,
  termo)` (`findMany` com `texto contains insensitive`, `distinct` por chave, `take: 200`). Os serviços da lista, do
  detalhe e do cliente da reserva importam esse arquivo — a lista de importadores do `anotacoes.gate` (b) cresce com
  eles, e o grafo (c) continua provando que público, notificações e admin não chegam lá.
- **D7. A busca por nota entra no `HAVING` da 0043**, nunca no CTE: o fragmento continua começando por `HAVING
  bool_or(` e ganha `OR email = ANY(${emails}::text[]) OR (CASE WHEN email IS NULL THEN telefone END) =
  ANY(${telefones}::text[])` com as chaves vindas da D6 (do mesmo tenant). Sem chaves, o fragmento é o de hoje.
- **D8. `ClienteResumo` ganha `anotacoes: number`** (inteiro ≥ 0), preenchido na lista, na busca, no detalhe e no
  cliente da reserva. A exportação não o usa.

## Resultado esperado (critérios de aceite)

**Ações no detalhe do cliente (P2)**
- **C1.** Cada reserva na lista do detalhe do cliente tem o botão **"Abrir"** (à direita, ao lado do "Marcar falta"
  quando houver). Ele abre, por cima, o mesmo detalhe da reserva da agenda, com as mesmas ações e regras.
- **C2.** Cancelar ou reagendar por ali atualiza sozinho o detalhe do cliente (selo, contadores) e a lista de clientes,
  sem recarregar a página. Cancelar fecha o detalhe da reserva e volta ao do cliente.
- **C3.** O detalhe da reserva aberto pelo cliente não mostra o quadro "Anotação do cliente" nem o "Ver cliente".

**Agenda → cliente (P3)**
- **C4.** No detalhe da reserva da agenda, logo abaixo do contato do cliente, o botão **"Ver cliente"** abre o detalhe do
  cliente (fecha o da reserva). Enquanto carrega, o botão mostra "Abrindo…" e fica desabilitado; erro vira toast.
- **C5.** Não aparece em hold (sem cliente) nem em "Cliente removido". Reserva de outro estabelecimento ou id
  inexistente ⇒ `404 CLIENTE_NAO_ENCONTRADO`; id que não é uuid ⇒ `400` sem tocar o banco.

**Exportar (P4)**
- **C6.** Na tela de clientes, só para o dono, o botão **"Exportar lista"** (à direita do título). Baixa
  `clientes-AAAA-MM-DD.csv` (data do aparelho), que abre no Excel em português com acentos corretos e uma coluna por campo: Nome; E-mail;
  Telefone; Realizadas; Próximas; Canceladas; Faltas; Última visita; Próxima reserva. Toast "Lista exportada.";
  estabelecimento sem cliente baixa só o cabeçalho.
- **C7.** Quem não é dono recebe `403 PAPEL_INSUFICIENTE` (e não vê o botão). Corpo com qualquer campo ⇒ `400`. A 11ª
  exportação ⇒ `429 RATE_LIMITED` ("Você exportou muitas vezes. Tente de novo mais tarde.").
- **C8.** Nenhum dado de outro estabelecimento, nenhuma anotação, nenhum id interno no arquivo. Um nome como
  `=HYPERLINK(...)` sai como `'=HYPERLINK(...)`.

**Notas na lista e na busca (P5, P6)**
- **C9.** Na lista, cliente com anotações mostra "1 anotação" / "N anotações" na linha dos contadores; sem anotação,
  nada.
- **C10.** Buscar um termo que só aparece numa anotação acha o cliente dela (maiúsculas e minúsculas tanto faz). Nunca
  acha por anotação de outro estabelecimento, mesmo com o mesmo e-mail.

**Invariantes**
- **C11.** Todas as rotas novas: `401` sem sessão, `402` sem assinatura do módulo.

## Escopo

- **Dentro:** contrato (`anotacoes` no `ClienteResumo`, `ExportarClientesInput`, `MAX_CLIENTES_EXPORTACAO`); api (rota
  e serviço do cliente da reserva, rota e serviço da exportação com o CSV puro e o rate-limit, contagem e busca nas
  notas, o `HAVING` estendido); painel ("Abrir" no detalhe do cliente, "Ver cliente" na agenda, "Exportar lista",
  contagem de notas na lista); gates (`clientes.gate`, `anotacoes.gate`) e testes; docs (context-map, invariantes,
  glossário, roadmap).
- **Fora:**
  - Juntar/mesclar clientes (6ª fatia do #155).
  - Exportar o resultado da busca, escolher colunas, outros formatos (xlsx), agendar exportação.
  - Exportar as anotações (P4 da 0045).
  - Mostrar na lista **qual** nota casou com a busca; busca nas notas sem acento ("quimica" acha "química" — R4).
  - Bloquear reagendamento de reserva que já começou (comportamento atual da agenda, fora deste escopo — R6).
  - Criar reserva nova a partir do cliente.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** as três rotas novas no roteador privado (`ensureAuthenticated → withTenant →
  ensureEntitlement`); o tenant vem **só** de `req.tenant!.id`. O cliente da reserva lê a reserva por `{ id, tenantId }`
  e tira a chave no servidor (`chaveDaReserva`); o resumo sai do SQL da 0042 (tenant na reserva e no item, antes do
  agrupamento). A exportação é o mesmo SQL, sem chave. A contagem e a busca nas notas filtram `tenantId` no `where`; as
  chaves que a busca acha só restringem os grupos que **já saíram** do CTE preso ao tenant (`HAVING`), então uma chave
  de outro tenant não acharia nada mesmo se viesse.
- **Entitlement:** as rotas herdam o portão do módulo (`router.use`). Não é recurso Premium. Teste HTTP: `401`/`402`.
- **Superfície:** **privada** (nada no `agendar`). Exportar: só o dono (`ensurePapel` antes do parse), corpo estrito,
  `POST` (CSRF da core/0034), rate-limit por tenant, CSV com proteção contra fórmula, sem anotação e sem id. Cliente da
  reserva: id por `z.string().uuid()`, resposta validada pelo contrato, `no-store`. As notas continuam sem sair do
  painel (o `anotacoes.gate` (c) prova o grafo).

## Impacto por app

- **contracts:** `ClienteResumo.anotacoes`; `ExportarClientesInput`; `MAX_CLIENTES_EXPORTACAO`; `COLUNAS_CSV_CLIENTES`
  (o cabeçalho, para api e teste lerem a mesma lista).
- **api:** `services/clientes/` ganha `ClienteDaReservaService.ts`, `ExportarClientesService.ts` e `csvClientes.ts`
  (puro); `consultaClientes.ts` ganha as chaves da busca por nota; `services/anotacoes/anotacoesDosClientes.ts`; a
  lista, a busca e o detalhe preenchem `anotacoes`; `http/rateLimitExportacao.ts`; duas rotas (cliente da reserva,
  exportar); gates e testes.
- **painel:** `lib/api/agendamento.ts` (`clienteDaReserva`, `exportarClientes`); `lib/exportarArquivo.ts` (baixar o
  blob); `lib/clientes.ts` (`rotuloAnotacoes`); `ClienteDetalheSheet` ("Abrir" + sheet irmão); `ReservaDetalheSheet`
  (props `onVerCliente` e `mostrarAnotacoes`); `AgendaPage` (abre o detalhe do cliente); `ClientesPage` ("Exportar
  lista" e a contagem de notas).
- **agendar:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento` (privado):

| Rota | Quem | Entrada | Resposta |
|---|---|---|---|
| `GET /reservas/:reservaId/cliente` | equipe | — | `200 ClienteResumo` (`no-store`) · `404 CLIENTE_NAO_ENCONTRADO` · `400` · `401` · `402` |
| `POST /clientes/exportar` | dono | `{}` | `200 text/csv` (anexo, `no-store`) · `403` · `429` · `400` · `401` · `402` |
| `GET /clientes`, `POST /clientes/buscar`, `POST /clientes/consultar` | equipe | sem mudança | `ClienteResumo` com `anotacoes`; a busca também casa pelo texto das notas |

## Notificações (WhatsApp / e-mail)

Nenhuma nova. As ações no detalhe do cliente disparam os mesmos avisos que disparam na agenda (cancelar e reagendar
avisam o cliente, como hoje).

## Riscos / questões em aberto

- **R1. O arquivo exportado sai do controle do Aurea.** Depois de baixado, a LGPD do que acontece com ele é do
  estabelecimento (controlador). Mitigação: só o dono, rate-limit, sem notas. Aceito.
- **R2. Sem registro durável de quem exportou.** Só o log de operação (tenant, autor, quantidade). Um registro
  append-only como o da 0046 seria proporcional se aparecer equipe com vários usuários. Aceito.
- **R3. Mais de 10.000 clientes:** a exportação traz os 10.000 primeiros na ordem da lista. Nenhum estabelecimento está
  perto disso. Aceito.
- **R4. Busca nas notas sem normalizar acento** (o banco não tem `unaccent`; o `anotacoes.gate` proíbe SQL cru na
  pasta). "química" acha "Química", mas "quimica" não acha "química". Aceito.
- **R5. Busca nas notas limitada a 200 clientes por termo** (os primeiros que o banco achar). Um termo tão genérico
  ainda acha pelo nome/e-mail. Aceito.
- **R6. Reagendar uma reserva que já começou** é permitido hoje pela agenda (o `ReagendarItemService` não confere o
  início); abrir pelo cliente não muda isso. Fora desta fatia.
- **R7. O `'` na frente do telefone `+55…`** aparece na planilha. É o preço da proteção contra fórmula. Aceito.
- **R8 e R9:** ver `critique.md` (curingas no `contains` do Prisma; nome do cliente aberto pela reserva).
