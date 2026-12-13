# Plano — [0045] Área de clientes — anotações sobre o cliente

## Design técnico

### D1. Dado: `AnotacaoCliente`

`schema.prisma`, junto dos modelos do módulo:

```prisma
enum TipoChaveCliente {
  email
  telefone
}

/// Anotação da equipe sobre um cliente (agendamento/0045). Presa à CHAVE do cliente da área de clientes (0042: e-mail;
/// telefone nas reservas antigas sem e-mail), nunca ao `Consumidor` nem a uma reserva. Só no painel (nunca no agendar,
/// em notificação ou no admin — `anotacoes.gate.spec.ts`). Sem FK para `Tenant` (como os demais modelos do módulo) nem
/// para `User` (o autor é coluna solta, como `HistoricoNomeEstabelecimento.alteradoPor`).
model AnotacaoCliente {
  id         String           @id @default(uuid())
  tenantId   String
  chaveTipo  TipoChaveCliente
  chaveValor String
  texto      String
  autorId    String
  criadaEm   DateTime         @default(now())
  editadaEm  DateTime?

  @@index([tenantId])
  @@index([tenantId, chaveTipo, chaveValor, criadaEm])
  @@map("agendamento_anotacoes_cliente")
}
```

Migration `<timestamp>_0045_anotacoes_do_cliente` (aditiva: um enum, uma tabela, dois índices). Rollback: o código
antigo ignora a tabela.

### D2. A chave da reserva (uma regra só)

`consultaClientes.ts` exporta `chaveDaReserva(r: { consumidorEmail: string | null; consumidorTelefone: string | null }):
ChaveCliente | null` — e-mail (já gravado em minúsculas) quando `!== null` (espelha o `email IS NULL` do SQL, não um teste de verdade); senão o telefone; sem os dois, `null`. É a mesma
regra do agrupamento (`mapearCliente`/`whereDaChave`); um teste confere que `whereDaChave(chaveDaReserva(r))` casa a
própria reserva nos dois tipos. `chaveParaColunas(chave)` → `{ chaveTipo, chaveValor }` (pura, no mesmo arquivo).

### D3. Serviços (`services/anotacoes/`)

Pasta nova, fora de `services/clientes/` (o `clientes.gate` tem a lista exata daquela pasta). Todos `@injectable`, um
`execute()`, `tenantId` sempre explícito:

- **`ListarAnotacoesClienteService`** `execute({ tenantId, chave }): ListaAnotacoesCliente` — `findMany({ where: {
  tenantId, ...chaveParaColunas(chave) }, orderBy: [{ criadaEm: "desc" }, { id: "desc" }], take:
  MAX_ANOTACOES_POR_CLIENTE })`; autores por `montarAnotacoes` (abaixo). Sem 404 (lista vazia: nada a revelar, a leitura é
  do próprio tenant).
- **`CriarAnotacaoClienteService`** `execute({ tenantId, autorId, chave, texto })`:
  1. existe reserva do cliente? `prisma.reserva.findFirst({ where: { tenantId, status: { in: ["confirmada",
     "cancelada"] }, consumidorNome: { not: null }, consumidorTelefone: { not: null }, itens: { some: { tenantId } },
     ...whereDaChave(chave) }, select: { id: true } })` — o predicado do detalhe da 0042. Não ⇒ `404
     CLIENTE_NAO_ENCONTRADO` ("Cliente não encontrado.").
  2. `prisma.$transaction(async (tx) => { count = tx.anotacaoCliente.count({ tenantId, ...colunas }); count >=
     MAX ⇒ 409 LIMITE_ANOTACOES ("Este cliente já tem 50 anotações. Exclua uma para adicionar outra."); create })` —
     precedente `CriarPromocaoService`. Corrida entre duas criações simultâneas pode passar de 50 por 1 (R6).
  3. devolve `AnotacaoCliente.parse(montada)`.
- **`EditarAnotacaoClienteService`** `execute({ tenantId, id, texto })` — `updateMany({ where: { id, tenantId }, data:
  { texto, editadaEm: agora } })`; `count = 0` ⇒ `404 ANOTACAO_NAO_ENCONTRADA` ("Anotação não encontrada."); relê por
  `{ id, tenantId }` (sumiu entre a escrita e a releitura ⇒ o mesmo 404, não 500).
- **`ExcluirAnotacaoClienteService`** `execute({ tenantId, id })` — `deleteMany({ where: { id, tenantId } })`; `count =
  0` ⇒ `404`.
- **`ResumoAnotacoesReservaService`** `execute({ tenantId, reservaId }): ResumoAnotacoesReserva` — `reserva.findFirst({
  where: { id: reservaId, tenantId }, select: { consumidorEmail, consumidorTelefone } })`; ausente ⇒ `404
  RESERVA_NOT_FOUND` (mesma mensagem do cancelar); `chaveDaReserva` nula ⇒ `{ total: 0, ultima: null }`; senão `count`
  + `findFirst(orderBy [criadaEm desc, id desc])` por `{ tenantId, ...colunas }`, montada como as outras.
- **`montarAnotacoes.ts`** (função, não serviço): `montarAnotacoes(prisma, tenantId, tz, linhas)` lê os autores em UMA
  consulta `user.findMany({ where: { id: { in: ids }, tenantId }, select: { id, nome } })` e devolve, campo a campo:
  `{ id, texto, autorNome: nome ?? "Alguém da equipe", criadaEm: instanteISO(ms, tz), editadaEm: … | null }`. Nunca
  devolve `tenantId`, `autorId` nem a chave.

O fuso vem de `ObterConfigService` (como no `ConsultarClienteService`). Relógio por `Relogio` (testável).

### D4. Rotas (`routes.ts`, bloco da área de clientes)

```ts
// Anotações do cliente (0045): toda a equipe (P2). Só no painel — o anotacoes.gate trava quem importa estes serviços.
agendamentoRoutes.post("/clientes/anotacoes/listar", …ListarAnotacoesInput.parse(req.body)… no-store);
agendamentoRoutes.post("/clientes/anotacoes", … CriarAnotacaoInput.parse(req.body), autorId: req.user!.id … res.status(201));
agendamentoRoutes.put("/clientes/anotacoes/:id", … idAnotacao(req) = z.string().uuid().parse(req.params.id) …);
agendamentoRoutes.delete("/clientes/anotacoes/:id", … res.status(204).end());
agendamentoRoutes.get("/reservas/:reservaId/anotacoes", … z.string().uuid().parse(req.params.reservaId) … no-store);
```

A ordem importa: `POST /clientes/anotacoes/listar` é declarado antes de qualquer rota com parâmetro no mesmo prefixo
(não há conflito com `PUT/DELETE /:id`, que são outros métodos). Nenhuma rota nova no `publicRoutes.ts`.

### D5. Gates

- **`anotacoes.gate.spec.ts`** (novo, no molde do `promocoes.gate`):
  - **(a)** só arquivos em `modules/agendamento/services/anotacoes/` tocam `anotacaoCliente` (acessor) ou
    `agendamento_anotacoes_cliente` (SQL cru), varrendo `apps/api/src`, `apps/api/scripts` e o `prisma/seed` (A2, como o
    `ocupacao.gate`);
  - **(b)** os únicos importadores (diretos) de `services/anotacoes/*` fora da própria pasta são exatamente
    `modules/agendamento/routes.ts` (o roteador privado), e o único importador direto dele é `shared/http/routes.ts` (A2) —
    isso fecha workers (`core/avisos`, `limpeza`, `reconciliacao`, notificações), scripts, `publicRoutes.ts` e
    `core/admin/` sem enumerar raízes; o grafo transitivo a partir de `publicRoutes.ts`, `services/notificacoes/` e
    `core/admin/` fica como segunda prova, com as funções **copiadas** do `promocoes.gate` (elas não são exportadas, e
    importar o spec registraria os testes dele de novo);
  - **(c)** forma do acesso dentro de `services/anotacoes/` (G1 do guard): proibidos `anotacaoCliente.findUnique`,
    `findUniqueOrThrow`, `update`, `delete`, `upsert` (só `findMany`/`findFirst`/`count`/`create`/`updateMany`/
    `deleteMany`, sempre com `tenantId`), `user.findUnique`, `$queryRawUnsafe`, `$executeRawUnsafe` e `Prisma.raw`;
  - **(d)** nenhum `import(` dinâmico nem `require(` de `services/anotacoes` em todo o `src` (G5: as funções herdadas do
    `promocoes.gate.spec.ts:61-83` só veem `import … from`);
  - **(e)** fixtures que reprovam: um arquivo plantado fora da pasta que toca o modelo, um `publicRoutes` plantado que
    importa um serviço de anotação, um serviço plantado com `anotacaoCliente.findUnique` e um worker plantado com
    `await import(".../anotacoes/…")`.
- **`clientes.gate.spec.ts`**: a proibição de `consumidor`/`sessaoConsumidor`/`codigoAcessoConsumidor` (e das tabelas)
  passa a valer também para `services/anotacoes/`; a lista exata de `services/clientes/` não muda.
- **`ocupacao.gate`**: não muda — nada novo escreve `Reserva`/`ReservaServico` (o resumo só lê a reserva; os serviços
  não citam as tabelas de reserva em SQL cru).

### D6. Painel

- `lib/api/agendamento.ts`: `listarAnotacoes(chave)`, `criarAnotacao(chave, texto)`, `editarAnotacao(id, texto)`,
  `excluirAnotacao(id)`, `resumoAnotacoesReserva(reservaId)`.
- `hooks/useAnotacoesCliente.ts`: `ANOTACOES_KEY = ["agendamento", "anotacoes"]`;
  `useAnotacoesCliente(chave)` (`[...ANOTACOES_KEY, "cliente", tipo, valor]`, chave só em memória);
  `useResumoAnotacoesReserva(reservaId)` (`[...ANOTACOES_KEY, "reserva", reservaId]`); `useAnotacaoMutations()` com
  `criar`/`editar`/`excluir`, `onSuccess` invalidando o prefixo `ANOTACOES_KEY` (lista e quadro da agenda juntos; não
  refaz a agenda nem a lista de clientes) e `onError` invalidando também quando o código é `ANOTACAO_NAO_ENCONTRADA`,
  `CLIENTE_NAO_ENCONTRADO` ou `LIMITE_ANOTACOES` (conjunto fechado, não qualquer 409). A chave da query deriva o valor
  da união como `useClientes.ts:36-37` (`chave.tipo === "email" ? chave.email : chave.telefone`).
- `lib/anotacoesCliente.ts` (+ `.spec.ts`): `textoAnotacaoValido(t)` (aparado, 1..`MAX_TEXTO_ANOTACAO`),
  `rotuloAnotacao(a, hoje)` ("Ju · qui., 12 de nov." + "· editada"; com o ano fora do ano atual — reaproveita
  `rotuloDataCliente`), `restantesNoResumo(resumo)` ("+ N anotações no cadastro do cliente" ou `null`),
  `atingiuLimite(n)`.
- `components/AnotacoesCliente.tsx`: seção com `h3` "Anotações" no estilo das outras (`mb-2 text-sm font-semibold
  text-gray-900`); lista (`whitespace-pre-line break-words`); edição inline com `textarea` (`inputClass resize-none`,
  `maxLength`, contador `n/500` no molde do `MotivoModal` do admin); "Adicionar"/"Salvar" à direita (`flex justify-end
  gap-2`); "Excluir" com `useConfirm({ titulo: "Excluir esta anotação?", textoConfirmar: "Excluir", perigo: true })`;
  toasts por `useToast` e erro por `mensagemErro`. Entra no `ClienteDetalheSheet` entre os contadores e as reservas.
- `ReservaDetalheSheet.tsx` (A1 da crítica): subcomponente `QuadroAnotacoesCliente({ reservaId })`, no molde do
  `HistoricoPagamento` (o hook nunca fica condicional — a `reserva` pode ser nula), renderizado depois do bloco de
  telefone/WhatsApp só quando há `reserva.consumidor`; dentro, `useResumoAnotacoesReserva(reservaId)`; com
  `total > 0`, quadro neutro (`rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm`) com "Anotação do
  cliente", o texto (`line-clamp-3 whitespace-pre-line`) e a linha de restantes. Carregando ou erro: nada (o quadro é
  acessório; o detalhe da reserva não pode quebrar por ele).

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/modules/agendamento/index.ts`, bloco da área de clientes:

```ts
/** Anotações do cliente (0045). */
export const MAX_TEXTO_ANOTACAO = 500;
export const MAX_ANOTACOES_POR_CLIENTE = 50;

const TextoAnotacao = z.string().trim().min(1).max(MAX_TEXTO_ANOTACAO);

export const AnotacaoCliente = z.object({
  id: z.string().uuid(),
  texto: z.string(),
  autorNome: z.string(),
  criadaEm: z.string().datetime({ offset: true }),
  editadaEm: z.string().datetime({ offset: true }).nullable()
}).strict();

/** `POST /clientes/anotacoes/listar` — POST para a chave não ir para a URL (D6). */
export const ListarAnotacoesInput = z.object({ chave: ChaveCliente }).strict();
export const ListaAnotacoesCliente = z.object({ itens: z.array(AnotacaoCliente) }).strict();
export const CriarAnotacaoInput = z.object({ chave: ChaveCliente, texto: TextoAnotacao }).strict();
export const EditarAnotacaoInput = z.object({ texto: TextoAnotacao }).strict();

/** `GET /reservas/:id/anotacoes` — o quadro do detalhe da reserva (D5). */
export const ResumoAnotacoesReserva = z.object({
  total: z.number().int().nonnegative(),
  ultima: AnotacaoCliente.nullable()
}).strict();
```

(+ os `type` correspondentes.) `ReservaPainel`, `ClienteResumo`, `ClienteDetalhe` e `ReservaPublica` **não** mudam.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só de `req.tenant!.id`. Modelo com `tenantId` + índice. Criar: prova do cliente por `findFirst` de reserva com `tenantId` na reserva e no item + `whereDaChave`; contagem e `create` com o `tenantId` da sessão. Editar/excluir: `updateMany`/`deleteMany({ id, tenantId })` ⇒ outro tenant = `404`, nada gravado. Listar e resumo: `{ tenantId, chaveTipo, chaveValor }`; a reserva do resumo por `{ id, tenantId }`. Autores: `user.findMany({ id in, tenantId })`. | `routes.ts:110-114` (`agendamentoRoutes.use`); `ConsultarClienteService.ts:51-58` (predicado reaproveitado); `consultaClientes.ts:154-157` (`whereDaChave`); `AtualizarPromocaoService.ts:10,29` / `ExcluirPromocaoService.ts:16-17` (precedente `{ id, tenantId }`); D3; testes T-A7/T-A8 |
| Entitlement | Rotas no roteador do módulo (`ensureEntitlement("agendamento")`). Sem `ensureRecurso` (não é Premium). | `routes.ts:110-114`; teste HTTP 402 |
| Superfície pública endurecida | N/A — privada. Ainda assim: zod estrito, uuid no `:id`, contrato na saída (sem `tenantId`/`autorId`/chave), `no-store` nas leituras, CSRF da core/0034 nas mutações, teto de 50 por cliente e 500 caracteres, chave fora da URL. O `anotacoes.gate` prova que público, notificações e admin não alcançam o modelo. | `exigeCabecalhoProprio.ts` (`METODOS_SEGUROS` = GET/HEAD/OPTIONS); D4, D5; `promocoes.gate.spec.ts:57-60` (molde) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O usuário da sessão está em `req.user.id` (para o autor) | ✅ | `shared/types/express.d.ts:8`; `ensureAuthenticated.ts:110-113` |
| `User` tem `nome` e `tenantId` | ✅ | `schema.prisma:57-87` |
| Não existe remoção de usuário hoje (autor sumido é caso raro) | ✅ | sem `user.delete` fora de specs; tratado mesmo assim ("Alguém da equipe") |
| O predicado "cliente existe no tenant" é reaproveitável sem SQL cru | ✅ | `ConsultarClienteService.ts:51-58` (`findMany` com `whereDaChave`) |
| A chave do agrupamento é e-mail, senão telefone | ✅ | `consultaClientes.ts:161-165` (`mapearCliente`), `:154-157` (`whereDaChave`) ⇒ D2 |
| `ReservaPainel` tem seis montadores (campo novo custaria em todos) | ✅ | `montarReservaPainel.ts:22-28` + chamadores (`ListarReservasPainelService.ts:56-58`, etc.) ⇒ D5 da spec |
| `clientes.gate` tem lista exata de `services/clientes/` | ✅ | `clientes.gate.spec.ts:32-36` ⇒ pasta nova `services/anotacoes/` |
| Tabela nova não dispara o `ocupacao.gate` | ✅ | `ocupacao.gate.spec.ts:66-69` (só `reserva`/`reservaServico` e as tabelas deles) |
| Módulo sem FK para `Tenant`; não existe exclusão de tenant | ✅ | `schema.prisma:250-251`; sem `tenant.delete` |
| 0041 não apaga dados presos à chave (as reservas ficam) | ✅ | `ExcluirContaConsumidorService.ts:39-43` ⇒ C9 |
| CSRF cobre `POST`/`PUT`/`DELETE` | ✅ | `exigeCabecalhoProprio.ts` (`METODOS_SEGUROS`) |
| Painel: `useConfirm`, `useToast`, `mensagemErro`, `inputClass` existem | ✅ | `PromocoesPage.tsx:135-149`; `ToastContext.tsx:80`; `campos.tsx:5` |
| A existência do cliente na 0042 é o `$queryRaw` do CTE; o `findFirst` proposto usa o mesmo predicado | ✅ | `ConsultarClienteService.ts:46-49` (prova) e `:51-58` (predicado equivalente) — ressalva da crítica |
| O `ClienteDetalheSheet` já tem a chave do cliente | ✅ | `ClienteDetalheSheet.tsx:41,45-47` |
| Painel sem teste de componente (só funções puras em `lib/*.spec.ts`) | ✅ | `apps/painel/package.json:20`; ⇒ lógica em `lib/anotacoesCliente.ts` |
| `rotuloDataCliente` serve a ISO com offset do fuso | ✅ | `apps/painel/src/lib/clientes.ts:54-59` (o `criadaEm` sai com o offset do tenant, `instanteISO`) |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` + `clientes.spec.ts` (casos novos).

### api
- `prisma/schema.prisma`, `prisma/migrations/<ts>_0045_anotacoes_do_cliente/migration.sql`
- criar `src/modules/agendamento/services/anotacoes/{ListarAnotacoesClienteService,CriarAnotacaoClienteService,
  EditarAnotacaoClienteService,ExcluirAnotacaoClienteService,ResumoAnotacoesReservaService}.ts` e `montarAnotacoes.ts`
- alterar `services/clientes/consultaClientes.ts` (`chaveDaReserva`, `chaveParaColunas`), `routes.ts`
- testes: criar `anotacoes.spec.ts` (serviços com prisma mock), `anotacoes.http.spec.ts`, `anotacoes.gate.spec.ts`;
  alterar `clientes.gate.spec.ts`, `clientes.spec.ts` (`chaveDaReserva`).

### painel
- alterar `src/lib/api/agendamento.ts`, `src/components/ClienteDetalheSheet.tsx`, `src/components/ReservaDetalheSheet.tsx`
- criar `src/hooks/useAnotacoesCliente.ts`, `src/components/AnotacoesCliente.tsx`, `src/lib/anotacoesCliente.ts` + `.spec.ts`

### agendar
- nada.

### docs
- `specs/system/context-map.md` (anotações na área de clientes), `invariantes.md` (modelo novo, lista fechada e
  alcance só pelo roteador privado), `glossario.md` (**Anotação do cliente**), `deploy.md` (linha da 0045: migration
  aditiva, api antes do painel), `apps/api/CLAUDE.md` (gate novo), `roadmap.md` (#155 com a 3ª fatia; o R1 da 0041
  passa a incluir as notas).

## Ordem de execução

contracts (+ build) → api (schema, migration, serviços, rotas, testes, gates) → aplicar a migration no dev +
`prisma generate` (memória: `--skip-generate`, matar só o filho do ts-node-dev) → painel → docs → typecheck/lint/test.

## Riscos / rollback

- Rollback: tabela e enum aditivos; reverter o código deixa a tabela órfã e inofensiva. Ordem de deploy: api (com a
  migration) antes do painel (painel novo contra api velha: a seção dá erro e o quadro não aparece — nada grava).
- **R6. Corrida no teto:** duas criações simultâneas para o mesmo cliente na 50ª podem gravar 51 (a transação não
  serializa a contagem). Sem dano além de uma nota a mais. Aceito.
- R1–R5 da spec.

## Desvios na implementação

- **Migration:** o nome do índice composto saiu truncado pelo Postgres (63 caracteres); a migration usa o nome que o
  Prisma espera (`agendamento_anotacoes_cliente_tenantId_chaveTipo_chaveValor_idx`), conferido por `migrate diff` vazio.
- **Testes de serviço:** os casos de serviço do T-A8 (leituras cruzadas, releitura vazia, autor sumido, teto) ficaram no
  `anotacoes.http.spec.ts`, pela cadeia real da rota; o `anotacoes.spec.ts` cobre as peças puras (`chaveDaReserva` com
  o `whereDaChave`, `montarAnotacoes` com o fuso e uma só leitura de autores).
- **Quadro e seção:** o `QuadroAnotacoesCliente` mora em `components/AnotacoesCliente.tsx`, junto da seção; a seção só
  monta com o sheet do cliente aberto.

## Ajustes do teste do Augusto (2026-11-11)

- **"Ver todas" no quadro da agenda:** com mais de uma nota, o quadro do detalhe da reserva ganha o botão "Ver todas
  (+ N anotações)", que abre a lista inteira ali mesmo (texto, autor e data; só leitura) e fecha com "Mostrar só a mais
  recente". Rota nova `GET /reservas/:reservaId/anotacoes/todas` (`ListarAnotacoesDaReservaService`): lê a reserva por
  `{ id, tenantId }`, tira a chave no servidor e delega ao `ListarAnotacoesClienteService` — o painel continua sem
  mandar a chave. Pedida só no toque (`enabled`), sob o mesmo prefixo de cache. O gate ganhou o arquivo na lista fechada;
  o teste HTTP cobre 401/402, 404 de outro tenant sem tocar as notas, o hold sem chave e a resposta sem dado interno.
