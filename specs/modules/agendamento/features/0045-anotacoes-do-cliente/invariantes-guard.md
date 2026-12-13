# invariantes-guard — [0045] Área de clientes — anotações sobre o cliente (plano, antes de implementar)

- Data: 2026-11-11 (kickoff). **Veredito geral: GO com ajustes.** Nenhum cenário concreto de violação fechou contra
  o plano; os ajustes transformam em prova estrutural (gate/teste) o que o plano hoje só promete em texto.

## 1. Isolamento por tenant — GO com ajustes
- Cenários tentados e fechados:
  - **Tenant escolhido pelo corpo/param/header:** o tenant sai só da linha do usuário (`ensureAuthenticated.ts:65-69,
    103-111`, divergência token×banco ⇒ `401`) e do `withTenant.ts:18-20`; os corpos são `.strict()` (o
    `ChaveCliente` em `packages/contracts/src/modules/agendamento/index.ts:1117-1120` também), então `tenantId` no
    corpo ⇒ `400`.
  - **Chave do corpo provando cliente de outro tenant (C6):** a prova da criação é `reserva.findFirst` com `tenantId`
    na reserva **e** `itens: { some: { tenantId } }` + `whereDaChave` — o mesmo predicado do detalhe
    (`ConsultarClienteService.ts:51-58`) e equivalente ao `JOIN ... AND i."tenantId"` do SQL
    (`consultaClientes.ts:122-129`); a chave de telefone exige `consumidorEmail: null` (`consultaClientes.ts:154-157`),
    então não casa reserva com e-mail. Chave só presente no tenant B ⇒ `404 CLIENTE_NAO_ENCONTRADO`; a contagem e o
    `create` usam o `tenantId` da sessão.
  - **Editar/apagar nota de outro tenant por uuid:** `updateMany`/`deleteMany({ id, tenantId })`, `count = 0` ⇒
    `404` sem escrita; precedente vivo em promoções (`AtualizarPromocaoService`/`ExcluirPromocaoService`).
  - **Resumo da reserva (agenda):** a reserva por `{ id, tenantId }` (reserva do B ⇒ `404 RESERVA_NOT_FOUND`); a chave
    sai da própria linha e as notas são lidas por `{ tenantId, chaveTipo, chaveValor }` — o mesmo e-mail com notas no
    B não aparece (C7).
  - **Autor de outro tenant / nome do autor:** `req.user` só existe com `user.tenantId === req.tenant.id`
    (`ensureAuthenticated.ts:103-111` + `withTenant.ts:18-19`); `User` tem um único `tenantId` (`schema.prisma:59`).
    O nome é lido por `user.findMany({ id in, tenantId })` — um `autorId` qualquer nunca revela nome de fora.
  - **Vazamento pela resposta:** `AnotacaoCliente` é `.strict()` e montada campo a campo (sem `tenantId`, `autorId` e
    chave); `ResumoAnotacoesReserva` também `.strict()`.
  - **Régua "modelo novo com `tenantId` e índice"** (`specs/system/invariantes.md:90`): `tenantId` +
    `@@index([tenantId])` + o composto `(tenantId, chaveTipo, chaveValor, criadaEm)`. Cumprida.
  - **Admin e núcleo:** o `core/admin` é lista fechada (`core/admin/routes.gate.spec.ts:43-50`) e o (a) do
    `anotacoes.gate` proíbe tocar o modelo fora de `services/anotacoes/` em todo o `src` — inclusive no admin.
- **G1 (média):** o `anotacoes.gate` ganha uma regra de **forma** dentro de `services/anotacoes/`: proibidos
  `anotacaoCliente.(findUnique|findUniqueOrThrow|update|delete|upsert)` (só `findMany`/`findFirst`/`count`/`create`/
  `updateMany`/`deleteMany`), `user.findUnique` e `$queryRawUnsafe`/`$executeRawUnsafe`/`Prisma.raw`. Hoje o plano diz
  "sempre `{ id, tenantId }`", mas nada impede um `findUnique({ where: { id } })` na releitura do editar ou na leitura
  do autor — é exatamente o furo clássico que a invariante cita. Com fixture que reprova.
- **G2 (média):** `anotacoes.spec.ts` prova os dois caminhos de leitura cruzada, não só os de escrita: (i) resumo com
  reserva de outro tenant ⇒ `404` **sem nenhuma chamada** a `anotacaoCliente.*`; (ii) criar com chave que só existe no
  outro tenant ⇒ `404` sem `$transaction`/`create`; (iii) cada `where` de `anotacaoCliente` e de `user.findMany` com o
  `tenantId` da sessão; (iv) editar com releitura vazia (apagada entre o `updateMany` e a releitura) ⇒ `404`, nunca
  `parse(null)`/`500`.
- **G3 (baixa):** as evidências do plano citam linhas que não batem com o código atual — `routes.ts:112-116` (o
  `agendamentoRoutes.use` está em `routes.ts:110-114`), `consultaClientes.ts:239-243`/`:241-244` (`whereDaChave` em
  `:154-157`, `mapearCliente` em `:161-165`). Corrigir ao implementar.

## 2. Entitlement — GO com ajustes
- As cinco rotas entram no bloco da área de clientes, depois de `agendamentoRoutes.use(ensureAuthenticated,
  withTenant, ensureEntitlement("agendamento"))` (`routes.ts:110-114`). Uma rota declarada antes do `use` seria pega
  pelo `sessaoEsperada.gate.spec.ts` (G-api2: `ensureAuthenticated` herdado em toda rota do router privado); o
  `cobranca.gate` trava a lista exata do `use`. Tenant suspenso ⇒ `404 TENANT_NOT_FOUND` no `withTenant.ts:22-27`.
  Não é recurso Premium; sem `ensureRecurso` (o `recursos.gate` não se aplica).
- **G4 (baixa):** `anotacoes.http.spec.ts` cobre `401` e `402` nas **cinco** rotas (`it.each`), não numa amostra —
  nenhum gate estrutural prova o `portaoEntitlement` numa rota sem `portaoRecurso` (o `recursos.gate.spec.ts:9-24` só
  olha rotas com recurso).

## 3. Superfície pública — GO com ajustes
- Nada é público: nenhuma rota no `publicRoutes.ts`. CSRF das mutações (`POST`/`PUT`/`DELETE`, inclusive o `DELETE`
  sem corpo): `exigeCabecalhoProprio.ts:6,27-29`, global e antes do `express.json()` (`app.ts`, travado pelo
  `requisicaoPropria.gate.spec.ts`). Sessão esperada (core/0018) herdada do `ensureAuthenticated` no `use`. Chave fora
  da URL (POST), uuid no `:id`/`:reservaId`, `no-store` nas leituras, tetos de 500 caracteres e 50 notas.
- O gate D7/D5 fecha o alcance: (b) "único importador direto fora da pasta = `modules/agendamento/routes.ts`" já
  exclui `publicRoutes.ts`, `services/notificacoes/`, workers, `core/admin/` e `container.ts`; e `routes.ts` só é
  importado por `shared/http/routes.ts`. O grafo transitivo é a segunda prova.
- **G5 (média):** o (b) do `anotacoes.gate` precisa contar como importador também o `import()` dinâmico e o
  `require(` de `services/anotacoes/` — as funções do `promocoes.gate` (`promocoes.gate.spec.ts:61-83`) enxergam
  `import … from`, `export … from` e import de efeito, mas não `import()`/`require(`; sem isso, um `await import(".../anotacoes/…")`
  num worker de notificação passaria. Basta proibir `import(`/`require(` com caminho de `anotacoes` em todo o `src`,
  com fixture que reprova.

## Riscos aceitos (abaixo de média — regra do congelamento)
- **Sem rate-limit privado** nas cinco rotas (como toda a superfície privada): o custo cai no próprio tenant
  autenticado e pagante; o teto de 50×500 por cliente limita o volume, e cliente só nasce de reserva.
- **Regex de acessor do (a)** (`prisma|tx|db|client|cliente`) não pega um alias arbitrário (`const p = prisma;
  p.anotacaoCliente`) nem `prisma["anotacaoCliente"]` — mesmo limite aceito no `promocoes.gate`.
- **`apps/api/scripts/` fora da varredura** do (a): nenhum script toca o modelo; o `admin.ts` não lê tabelas de módulo.
- **Denylist do admin** (`core/admin/routes.gate.spec.ts:140`) sem `anotacaoCliente`: redundante com o (a) do gate
  novo; acrescentar é opcional.
- **Corrida no teto (R6):** 51 notas no pior caso, sem efeito entre tenants.
- **Erro zod:** `issues` saem no `400` (`errorHandler.ts:17-22`), mas `too_big`/`too_small` de string não ecoam o
  texto; `unrecognized_keys` só ecoa as chaves que o próprio chamador mandou.
- **Resumo sem o predicado do cliente** (status/nome): a reserva é do próprio tenant e as notas, da chave dela no
  mesmo tenant — nada cruza; no máximo o quadro aparece numa reserva fora da área de clientes.
