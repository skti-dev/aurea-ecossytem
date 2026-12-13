# invariantes-guard — [0046] Área de clientes — eliminar os dados de um cliente (plano, antes de implementar)

- Data: 2026-11-11 (kickoff). **Veredito geral: GO com ajustes.** Nenhum cenário de violação entre tenants fechou
  pela rota como o plano a desenha (tenant da sessão, chave do corpo só restringe, toda escrita com `tenantId`). Os
  furos encontrados estão **fora** da rota: um chamador futuro do serviço sem `tenantId` (o R2 da spec já prevê
  "eliminação manual pela SeabraTech"), a armadilha do `undefined` no `where` do Prisma no ramo da chave, e um método
  destrutivo novo num escritor que os fluxos públicos injetam. Os ajustes transformam em prova (guarda + teste + gate)
  o que o plano hoje só promete em texto.

## 1. Isolamento por tenant — GO com ajustes

- Cenários tentados e fechados:
  - **Tenant escolhido pelo corpo:** o tenant vem de `req.tenant!.id` (`withTenant`, do usuário); `EliminarClienteInput`
    é `.strict()` e o `ChaveCliente` também (`packages/contracts/src/modules/agendamento/index.ts:1117-1120`) —
    `tenantId` no corpo ⇒ `400`.
  - **Chave que só existe no tenant B (C12/C15):** o passo 1 é o predicado do detalhe da 0042
    (`ConsultarClienteService.ts:51-58`: `tenantId` na reserva **e** `itens: { some: { tenantId } }` +
    `whereDaChave`). Sem linha no A ⇒ `404`, igual a "não existe": nenhum oráculo entre tenants. As pendências (`409`)
    só são calculadas depois do `404` e com leituras do próprio tenant.
  - **Ids de uma leitura sem tenant:** os ids da reserva (passo 2), dos itens (`itens: { where: { tenantId } }`) e dos
    pagamentos (passo 3, `tenantId` no topo do `where`, fora do `OR`) saem de leituras com `tenantId`, e cada escrita
    repete o `tenantId` (`updateMany`/`deleteMany`). `in: []` no Prisma não casa nada (nunca é `notIn`).
  - **Ramo `OR` por e-mail no pagamento:** o `tenantId` está no nível de cima, então o `OR` é sempre interno ao
    tenant. Um pagamento anonimizado não volta a ganhar dados: `atualizarDados` só escreve `status: "em_andamento"`
    (`EscritorPagamentoReserva.ts:96-115`) e `em_andamento` bloqueia a eliminação.
  - **Contestações/sessões por lista de pagamentos:** `count` com `tenantId` na própria tabela **e** na relação
    (`sessao: { tenantId, … }`); `ContestacaoPagamento`, `SessaoPagamento` e `SessaoConsumidor` têm `tenantId`
    (schema). Só leitura, só contagem: nada vaza na resposta além do motivo.
  - **Cadastro do consumidor (C8/C12):** `Consumidor` e `CodigoAcessoConsumidor` são únicos por `(tenantId, email)`
    (`schema.prisma:534,552`); o mesmo e-mail no B é outro cadastro. Precedente `ExcluirContaConsumidorService.ts:39-43`.
  - **Holds no passo 2:** um hold nasce sem nome/telefone/e-mail (`CriarHoldService.ts:309-315`; os dados entram no
    `confirmar`, `ConfirmarReservaService.ts:124-133`), então `whereDaChave` nunca pega um hold em curso.
  - **Oráculo para a equipe:** `ensurePapel("owner")` antes do parse ⇒ `403` para qualquer chave; `404`/`409`/`204` só
    chegam ao dono, que já vê o cliente (detalhe) e os pagamentos (`/pagamentos` é só do dono, `routes.ts:364`).
  - **Registro novo:** `tenantId` + `@@index([tenantId])` (régua de `specs/system/invariantes.md`); sem dado da pessoa;
    sem rota de leitura; o admin não o lê (lista fechada, `core/admin/routes.gate.spec.ts:134-140`).
  - **Admin:** `core/admin` só faz `reserva.count` sobre `Reserva` e não lê `consumidor*` de reserva nem de pagamento
    (varredura sem ocorrências em `core/admin` e `apps/admin`). Nada a ajustar ali.

- **G1 (média) — guarda de entrada no próprio `EliminarClienteService`.** O plano põe a guarda de `tenantId` vazio só
  no `anonimizarConsumidor` (D4) e no `apagarAnotacoesDoCliente` (D5). As outras escritas são do serviço:
  `reserva.updateMany`, `reservaServico.updateMany`, `codigoAcessoConsumidor.deleteMany`, `sessaoConsumidor.deleteMany`,
  `consumidor.deleteMany`. **Cenário:** a SeabraTech atende um pedido "manual" (R2 da spec) com um script que resolve o
  serviço e passa `tenantId` de um argumento ausente (`undefined`). No Prisma, `undefined` some do `where`: o passo 1
  acha o cliente em **qualquer** tenant, o passo 2 lê as reservas dessa chave em todos os tenants, o passo 5 anonimiza
  por `id in` (ids de outros tenants), e o passo 9 vira `consumidor.deleteMany({ where: { email } })` — apaga o
  cadastro, as sessões e o código daquele e-mail em **todos** os estabelecimentos. Irreversível. A casa já trata isso
  como achado: `revogarSessoes.gate.spec.ts:45-56` (G4 da 0041, "`undefined` no where apagaria de todos").
  **Ajuste:** primeira linha do `execute` recusa `tenantId`/`autorId` vazios e chave com valor vazio (lança **antes**
  de abrir a transação); teste `it.each([[""], [undefined], [null]])` provando que nenhum método do Prisma é chamado.

- **G2 (média) — `undefined` no ramo da chave (telefone).** Duas escritas dependem do tipo da chave e um descuido de
  forma vira escrita em massa **dentro** do tenant: (a) `email: chave.tipo === "email" ? chave.email : undefined` no
  passo 9 ⇒ `consumidor.deleteMany({ where: { tenantId } })` apaga **todos** os cadastros do estabelecimento (e as
  sessões, e os códigos); (b) `{ consumidorEmail: undefined }` no `OR` do passo 3 ⇒ o ramo vira `{}` e casa todos os
  pagamentos do tenant ⇒ o passo 7 anonimiza **todos** os pagamentos do estabelecimento (e qualquer pendência de
  qualquer cliente bloqueia). O plano escreve o `OR` com spread condicional e diz "só chave e-mail" no passo 9, mas o
  teste listado ("chave de telefone não apaga cadastro") pode passar olhando só `cadastroApagado === false`.
  **Ajuste:** (i) as três exclusões do cadastro dentro de `if (chave.tipo === "email") { const email = chave.email; … }`
  (estreitamento do TS, sem `as`); (ii) testes com `toEqual` **exato** em todo `where` de escrita (não
  `objectContaining`, que aceita `{ tenantId, email: undefined }`); (iii) chave de telefone ⇒ **zero chamadas** a
  `consumidor`/`sessaoConsumidor`/`codigoAcessoConsumidor` e o `where` do pagamento **sem** a chave `consumidorEmail`
  (nem com `undefined`).

- **G3 (média) — quem chama `anonimizarConsumidor`.** O `EscritorPagamentoReserva` é injetado em 16 arquivos, vários
  em fluxos anônimos ou de webhook (`IniciarPagamentoService`, `PagarNoLocalService`, `FinalizarPagamentoService`,
  `ProcessarEventoPagamentoService`, `CancelarReservaPorTokenService`, `SituacaoPagamentoService`). O
  `pagamentoWriters.gate.spec.ts:35-38` trava **qual arquivo escreve**, não **quem chama** o método novo — que é o
  primeiro do Escritor a apagar dado de pessoa. Um serviço público que um dia chamasse
  `anonimizarConsumidor(tx, { tenantId: tenantDoSlug, pagamentoIds: idsDoCorpo })` passaria por todos os gates.
  **Ajuste:** o `eliminacao.gate` trava que `anonimizarConsumidor(` aparece só em `EscritorPagamentoReserva.ts`
  (definição) e `services/eliminacao/EliminarClienteService.ts`, varrendo `src`, `scripts` e o seed; fixture plantada em
  `services/pagamentos/` reprova.

## 2. Entitlement — GO com ajustes

- A rota entra no bloco da área de clientes (`routes.ts:499+`), depois de `agendamentoRoutes.use(ensureAuthenticated,
  withTenant, ensureEntitlement("agendamento"))` (`routes.ts:110-114`, lista travada pelo `cobranca.gate`).
  `ensurePapel` lê o papel da linha do banco e vem depois do `withTenant` (`ensurePapel.ts:13-22,26-41`): tenant
  suspenso ⇒ `404`, não `403`. Montagem: a pública (`/modules/agendamento/public/:tenantSlug`) antes da privada
  (`shared/http/routes.ts:62-63`); `/public/x/clientes/eliminar` cai no roteador privado com outro caminho e não casa
  `/clientes/eliminar`. Não é recurso Premium (sem `ensureRecurso`).
- **G4 (baixa) — o (iii) do gate ancorado.** "Tem `ensurePapel("owner")` (texto do `routes.ts`)" passa com uma menção
  solta. **Ajuste:** regex na declaração exata (`agendamentoRoutes.post(\s*"/clientes/eliminar",\s*ensurePapel("owner")`),
  ocorrência **única** de `"/clientes/eliminar"` no arquivo e posição depois do `agendamentoRoutes.use(`. No HTTP:
  `admin`/`operador` ⇒ `403` com o serviço mockado **não chamado**; `401` sem sessão; `402` vencida.

## 3. Superfície pública — GO com ajustes

- Nenhuma rota pública nova; nada no `agendar`, admin ou notificações (C13); CSRF global (`exigeCabecalhoProprio`,
  core/0034); corpo estrito com confirmação literal; chave fora da URL; `204` sem corpo; `409` com `motivos` de lista
  fechada e mensagem fixa.
- **G5 (média) — o `eliminacao.gate` (i) com a mesma força do `anotacoes.gate`, e o furo de caminho relativo.**
  (a) O (i) precisa varrer `src` + `scripts` + seed, contar `import type`/`export … from`/import de efeito como
  importador, e ter o fecho transitivo das raízes perigosas (`publicRoutes.ts`, workers, `core/admin/routes.ts`) — o
  `anotacoes.gate.spec.ts` já tem `alcancaveis`/`importadoresDiretos` (`:129-156,196-236`); reutilizar e incluir
  `services/eliminacao/` e o `apagarAnotacoesDoCliente`. (b) O (e) do `anotacoes.gate` só pega `import(`/`require(`
  cujo texto contém `services/anotacoes` (`anotacoes.gate.spec.ts:83`). A partir desta feature existe uma pasta irmã que
  importa `../anotacoes/…`: um `await import("../anotacoes/apagarAnotacoesDoCliente")` num serviço de
  `services/notificacoes/` escaparia do (e) e do (b) (que só resolve imports estáticos). **Ajuste:** a regex do (e)
  passa a casar o segmento (`/\b(?:import|require)\s*\(\s*["'`][^"'`]*\banotacoes\//`), e o novo gate tem a irmã para
  `eliminacao/`; fixtures com caminho relativo reprovam.

## Registro append-only (P4)

- Sustenta-se: trigger `BEFORE UPDATE OR DELETE … FOR EACH ROW` + `BEFORE TRUNCATE`, função **própria**; o G2 do
  `trilhasAppendOnly.gate.spec.ts:66-77` (`DROP/DISABLE/ENABLE REPLICA TRIGGER` genéricos + menção à função + `DROP
  TABLE`/`RENAME`) passa a valer por entrada. A migration 0046 não pode citar `DROP TRIGGER` nem a função da 0034 (é
  posterior a ela) — o plano já cria função nova. O app não tem caminho de `update`/`delete` (o (ii) do gate novo) e,
  se tivesse, o banco recusaria. Sem PII: `tenantId`, `autorId`, contagens, `criadaEm` — o (iv) trava as chaves do
  `create`.

## Riscos aceitos (abaixo de média — regra do congelamento)

- **`SET session_replication_role = replica`** desliga triggers numa sessão e não está na lista do G2 da trilha
  (lacuna que já existe para a 0034); a credencial de dono é o R-50. Acrescentar ao G2 generalizado é barato e opcional.
- **Log do `500`:** `errorHandler.ts:64-65` faz `console.error(err)`; um erro do Prisma dentro da transação pode trazer
  os argumentos da chamada (o e-mail da chave) no texto. Só em falha, igual às rotas da 0042/0045 — mas é justamente o
  dado de quem pediu para sumir. Se for barato, o serviço captura e relança um erro sem a mensagem do Prisma.
- **Ligação registro ↔ reservas pelo instante** (`anonimizadaEm` ≈ `criadaEm`): liga a eliminação às reservas já
  anônimas; nenhum dado da pessoa.
- **Caixa do e-mail no pagamento antigo:** se algum `PagamentoReserva.consumidorEmail` antigo não estiver em
  minúsculas, o ramo `OR` não o pega (completude LGPD, não isolamento) — o plano já manda conferir/usar
  `mode: "insensitive"`, sempre dentro do `tenantId`.
- **Sem rate-limit privado** na rota: só o dono, autenticado e pagante; cada eliminação some com o cliente (`404` na
  segunda).
- **`400` do zod** ecoa `issues`: `invalid_literal` mostra o texto digitado na confirmação e `unrecognized_keys` as
  chaves do próprio chamador; nada de outro tenant.
