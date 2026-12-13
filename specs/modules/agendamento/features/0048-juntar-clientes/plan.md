# Plano — [0048] Área de clientes — juntar e separar clientes

## Design técnico

### D1. Contrato (`packages/contracts/src/modules/agendamento/index.ts`, junto da área de clientes)

- `MAX_CONTATOS_POR_CLIENTE = 5` (o principal + 4 juntados).
- `JuntarClientesInput = z.object({ chave: ChaveCliente, outra: ChaveCliente }).strict()` — `chave` fica (principal),
  `outra` entra.
- `SepararContatoInput = z.object({ chave: ChaveCliente, contato: ChaveCliente }).strict()`.
- `ClienteDetalhe` ganha `contatosJuntados: z.array(ChaveCliente).max(MAX_CONTATOS_POR_CLIENTE - 1)` (as chaves
  juntadas, sem a principal; ordem: tipo, valor).
- `ClienteResumo` **não** muda (a chave é a da principal; `email` passa a ser o da reserva mais recente com e-mail do
  grupo).

### D2. Migration `20261112120000_0048_vinculos_cliente`

```sql
CREATE TABLE "agendamento_vinculos_cliente" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "chaveTipo" "TipoChaveCliente" NOT NULL,
  "chaveValor" TEXT NOT NULL,
  "principalTipo" "TipoChaveCliente" NOT NULL,
  "principalValor" TEXT NOT NULL,
  "autorId" TEXT NOT NULL,
  "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vinculo_cliente_nao_ele_mesmo" CHECK (NOT ("chaveTipo" = "principalTipo" AND "chaveValor" = "principalValor"))
);
CREATE UNIQUE INDEX ... ON (tenantId, chaveTipo, chaveValor);
CREATE INDEX ... ON (tenantId, principalTipo, principalValor);
```

Modelo Prisma `VinculoCliente` (`@@map("agendamento_vinculos_cliente")`, sem FK, como `AnotacaoCliente`). O `CHECK` vai
só na migration (o Prisma não o declara). Não é trilha append-only (separar apaga).

### D3. `services/juncao/grupoDoCliente.ts` (leitura; só Prisma, `tenantId` em todo `where`, vazio lança)

```ts
chaveDoVinculo(tipo, valor): ChaveCliente                         // puro
resolverPrincipal(db, tenantId, chave): Promise<ChaveCliente>      // vínculo da chave ⇒ a principal; senão a própria
contatosJuntados(db, tenantId, principal): Promise<ChaveCliente[]> // findMany por principalTipo/Valor, take MAX-1, ordenado
chavesDoGrupo(db, tenantId, chave): Promise<{ principal; chaves }> // resolve + [principal, ...contatos]
gruposDasPrincipais(db, tenantId, principais[]): Promise<Map<chaveDoMapa(principal), ChaveCliente[]>>  // p/ a lista (≤ 20)
whereDoGrupo(chaves): Prisma.ReservaWhereInput                      // { OR: chaves.map(whereDaChave) }
```

`db` é `PrismaClient | Prisma.TransactionClient`. `chaveDoMapa` vem de `consultaClientes.ts` (movida de
`anotacoesDosClientes.ts`, que passa a reexportar ou importar dali; não cria ciclo).

### D4. SQL (`services/clientes/consultaClientes.ts`)

CTE:

```sql
WITH reservas AS (
  SELECT r.id, r."consumidorEmail" AS email, r."consumidorTelefone" AS telefone, r."consumidorNome" AS nome,
         r.status::text AS status, r."createdAt", (...) AS "comFalta", MIN(i.inicio) AS inicio,
         COALESCE(v."principalTipo"::text, CASE WHEN r."consumidorEmail" IS NULL THEN 'telefone' ELSE 'email' END) AS "grupoTipo",
         COALESCE(v."principalValor", COALESCE(r."consumidorEmail", r."consumidorTelefone")) AS "grupoValor"
  FROM agendamento_reservas r
  JOIN agendamento_reserva_servicos i ON i."reservaId" = r.id AND i."tenantId" = ${tenantId}
  LEFT JOIN agendamento_vinculos_cliente v
    ON v."tenantId" = ${tenantId}
   AND v."chaveTipo"::text = (CASE WHEN r."consumidorEmail" IS NULL THEN 'telefone' ELSE 'email' END)
   AND v."chaveValor" = COALESCE(r."consumidorEmail", r."consumidorTelefone")
  WHERE r."tenantId" = ${tenantId} AND r.status IN (...) AND nome/telefone NOT NULL
  GROUP BY r.id, v."principalTipo", v."principalValor"
)
SELECT "grupoTipo", "grupoValor",
       (array_agg(email ORDER BY "createdAt" DESC, id DESC) FILTER (WHERE email IS NOT NULL))[1] AS email,
       nome, telefone, contadores... (iguais), COUNT(*) OVER () AS total
FROM reservas
${filtroDaChave(chave)}           -- WHERE "grupoTipo" = ${tipo} AND "grupoValor" = ${valor}  (fora do CTE: filtra pelo GRUPO)
GROUP BY "grupoTipo", "grupoValor"
${filtroDaBusca(busca, chavesDaBusca)}
ORDER BY MIN(ABS(...)) ASC, "grupoTipo" ASC, "grupoValor" ASC
```

- A ordem de desempate é a mesma de antes para quem não está juntado (`'email' < 'telefone'`, depois o valor).
- `filtroDaChave` sai do CTE e vira `WHERE` do `SELECT` externo sobre a chave do grupo — antes do `GROUP BY`. A chave é
  sempre a **principal** (os serviços resolvem antes, D3), então "um cliente" = um grupo inteiro.
- Busca por nota (0047 D7) passa a ser por reserva, dentro do `bool_or`: `OR bool_or(email = ANY(${emails}::text[]) OR
  (email IS NULL AND telefone = ANY(${telefones}::text[])))` — uma nota de qualquer chave do grupo acha o grupo.
- `LinhaCliente`: `grupoTipo`, `grupoValor`, `email` (agregado), sem `telefoneChave`. `chaveDaLinha` lê o grupo.
- O CTE continua sem o termo da busca e sem `= ANY(` (gate da 0043).

### D5. Serviços da área (`services/clientes/`)

- `ConsultarClienteService`: `{ principal, chaves } = chavesDoGrupo(...)`; SQL com a principal; reservas por
  `{ tenantId, ..., itens: { some: { tenantId } }, ...whereDoGrupo(chaves) }` (o `OR` dentro do objeto com o `tenantId`
  fora); notas = soma de `contarAnotacoes` das chaves; `contatosJuntados` no retorno.
- `ListarClientesService`: depois do SQL, `gruposDasPrincipais` das ≤ 20 linhas; `contarAnotacoes` com todas as chaves
  dos grupos; soma por grupo.
- `ClienteDaReservaService`: `chaveDaReserva` → `resolverPrincipal` → SQL; soma de notas do grupo.
- `ExportarClientesService`: nada além do SQL (uma linha por grupo).

### D6. Anotações (`services/anotacoes/`)

- `anotacoesDosClientes.ts`: `somarAnotacoesDoGrupo(contagem, chaves)` puro; `chavesComAnotacao` inalterado (devolve
  chaves de qualquer contato; o `bool_or` por reserva acha o grupo).
- `ListarAnotacoesClienteService`: `chavesDoGrupo` e `where: { tenantId, OR: chaves.map(chaveParaColunas) }`, `take:
  MAX_ANOTACOES_POR_CLIENTE * MAX_CONTATOS_POR_CLIENTE`.
- `ListarAnotacoesDaReservaService`/`ResumoAnotacoesReservaService`: chave da reserva → grupo → notas do grupo.
- `CriarAnotacaoClienteService`: resolve a principal **antes** da trava, trava a principal, **dentro** reconfirma que ela
  ainda é principal (`resolverPrincipal` igual) senão `409 CLIENTE_EM_ALTERACAO`; existência pelo grupo; cria com a
  principal; teto contado na principal (R4).
- `apagarAnotacoesDoCliente(tx, tenantId, chaves[])`: `deleteMany { tenantId, OR: chaves.map(chaveParaColunas) }`; lista
  vazia ou valor vazio lança.
- Editar/excluir nota por id: sem mudança.

O `anotacoes.gate` (b) ganha `services/juncao/` como importadora? **Não**: a junção não lê notas. As anotações importam
`services/juncao/grupoDoCliente.ts` (só leitura de vínculo) — o `juncao.gate` lista esse importador.

### D7. Juntar e separar (`services/juncao/`)

`JuntarClientesService.execute({ tenantId, autorId, chave, outra })`:
1. Valida não vazios (lança). `p = resolverPrincipal(chave)`, `q = resolverPrincipal(outra)`; `p == q` ⇒ `409
   CLIENTES_JA_JUNTOS`.
2. `comTravaDoClientes(holds, tenantId, [p, q], corpo)` — a trava por cliente com as duas chaves (o `comTrava` aceita
   várias; a ordem é a dele). Dentro, numa transação:
   - reconfere `resolverPrincipal(chave) == p` e `resolverPrincipal(outra) == q`, senão `409 CLIENTE_EM_ALTERACAO`;
   - os dois existem no tenant (predicado do detalhe da 0042 sobre `whereDoGrupo` de cada grupo) senão `404`;
   - `|grupo(p)| + |grupo(q)| > MAX` ⇒ `409 LIMITE_CONTATOS_CLIENTE`;
   - `updateMany { tenantId, principalTipo/Valor: q } → principal = p` (os contatos de B vão para A);
   - `create { tenantId, chave: q, principal: p, autorId }`.
3. Log sem chave: `[juncao-cliente] tenant=… contatos=N`.

`SepararContatoService.execute({ tenantId, chave, contato })`: `p = resolverPrincipal(chave)`; trava `p`; dentro,
reconfere; `deleteMany { tenantId, chaveTipo/Valor: contato, principalTipo/Valor: p }`; `count === 0` ⇒ `404
VINCULO_NAO_ENCONTRADO`.

`apagarVinculosDoGrupo(tx, tenantId, principal)`: `deleteMany { tenantId, principalTipo/Valor }` (só a eliminação).

A trava: `travaCliente.ts` ganha `comTravaDosClientes(holds, tenantId, chaves[], corpo)` (mesmo prefixo e hash; uma
chave Redis por cliente), e `comTravaDoCliente` vira o caso de uma.

### D8. Eliminação (`services/eliminacao/EliminarClienteService.ts`)

`chave` → `p = resolverPrincipal` → trava `p` → transação: reconfere `p`; `chaves = chavesDoGrupo`; existência pelo
grupo; reservas `{ tenantId, ...whereDoGrupo(chaves) }`; pagamentos com um ramo por e-mail do grupo; pendências como
hoje; anonimiza; notas de todas as chaves; cadastro, sessões e código de **cada** e-mail do grupo; `apagarVinculosDoGrupo`;
registro como hoje (as contagens somam o grupo; nenhuma coluna nova). O painel mostra "Inclui também: …" a partir de
`contatosJuntados` do detalhe.

### D9. Rotas (`routes.ts`, depois do `agendamentoRoutes.use(...)`)

```ts
agendamentoRoutes.post("/clientes/juntar", ensurePapel("owner"), async (req, res) => {
  const body = JuntarClientesInput.parse(req.body);
  await container.resolve(JuntarClientesService).execute({ tenantId: req.tenant!.id, autorId: req.user!.id, ...body });
  res.status(204).end();
});
agendamentoRoutes.post("/clientes/separar", ensurePapel("owner"), async (req, res) => { ... 204 });
```

`ensurePapel` antes do parse (não-dono nunca chega ao zod nem ao banco).

### D10. Painel

- `lib/api/agendamento.ts`: `juntarClientes({ chave, outra })`, `separarContato({ chave, contato })`.
- `hooks/useClientes.ts`: `useJuntarClientes`, `useSepararContato` — no sucesso invalidam `["agendamento","clientes"]`
  (lista, busca e detalhe), as anotações (`["agendamento","anotacoes"]` — conferir a chave real) e as reservas.
- `components/JuntarClienteModal.tsx` (irmão do sheet, como o `EliminarClienteModal`): campo de busca (≥ 2 caracteres,
  `useClientes(1, termo)` com debounce), resultados sem o próprio cliente (comparar `chaveDoMapa`), escolher ⇒ passo de
  confirmação (C2) ⇒ `Juntar` (spinner, erro em toast com `mensagemErro`).
- `ClienteDetalheSheet`: seção "Também aparece como" (lista de `contatosJuntados`; e-mail ou `formatarTelefone`), botão
  "Separar" só para o dono (modal de confirmação simples, P3/C6); no rodapé, só o dono, "Juntar com outro cliente"
  (secundário) antes de "Eliminar dados do cliente".
- `EliminarClienteModal`: recebe `contatosJuntados` e mostra "Inclui também: …" quando houver.
- Linguagem leiga (memória de UI): "Juntar", "Separar", "Também aparece como".

### D11. Gates

- **`juncao.gate.spec.ts` (novo):** (a) só `services/juncao/` toca `vinculoCliente` (Prisma) em src/scripts/seed, e a
  única menção à tabela `agendamento_vinculos_cliente` fora da migration é o `consultaClientes.ts`, com
  `v."tenantId" = ${tenantId}` no `ON`; (b) importadores de `services/juncao/` fora da pasta: `routes.ts` (os dois
  serviços), `services/clientes/*` e `services/anotacoes/*` e `services/eliminacao/*` (só `grupoDoCliente`; a eliminação
  também `apagarVinculosDoGrupo`); (c) dentro da pasta, todo `where`/`data` de `vinculoCliente` com `tenantId` (sem
  `findUnique`/`update`/`delete` por id); (d) as duas rotas declaradas exatamente com `ensurePapel("owner")` depois do
  `use`; (e) log sem chave; (f) sem import dinâmico; (g) fixtures que reprovam.
- **`clientes.gate`:** o `GROUP BY` travado passa a ser `GROUP BY "grupoTipo", "grupoValor"`; o `LEFT JOIN` do vínculo com
  o tenant no `ON`; o filtro da chave depois do CTE; busca por nota dentro de `bool_or(`. A pasta `services/juncao` entra
  na varredura "não toca o cadastro".
- **`anotacoes.gate`:** lista de arquivos da pasta inalterada; (c) continua (a junção não alcança notas — conferir que
  `services/juncao` não importa `services/anotacoes`).
- **`eliminacao.gate`:** importadores permitidos inalterados (a eliminação importa `juncao`, não o contrário).

## Ajustes da crítica (prevalecem sobre o texto acima — ver `critique.md`)

- **A1.** A trava por cliente sai de `services/anotacoes/travaCliente.ts` para `services/clientes/travaCliente.ts`, com
  `comTravaDoCliente` e `comTravaDosClientes`. `anotacoes`, `eliminacao` e `juncao` importam de lá; `juncao` nunca importa
  `anotacoes`.
- **A2.** Teto de 50 notas **por grupo** (a criação conta as notas de todas as chaves do grupo); listagem até 50 × 5.
- **A4/G8.** No SQL, `v."chaveTipo" = (CASE … END)::"TipoChaveCliente"`; o detalhe pré-filtra no CTE com um fragmento
  fixo por chave do grupo (`filtroDasChaves`, OR de ≤ 5) e filtra o grupo fora do CTE.
- **A5.** `EliminarClienteInput.contatos: ChaveCliente[]` (`default([])`, teto 4): os contatos que o modal mostrou;
  diferente do grupo dentro da trava ⇒ `409 CLIENTE_EM_ALTERACAO`.
- **A6.** `chavesDoGrupo` lê sem `take` e lança acima de 4 contatos; `take` só na exibição.
- **G1.** `colunasDaChave(chave)` / `colunasDaPrincipal(chave)` lançam com valor vazio; todo `where`/`data` de
  `vinculoCliente` passa por eles; listas vazias não consultam.
- **G3.** Igualdade de chave por `chaveDoMapa`; `P2002` e violação do `CHECK` viram `409 CLIENTES_JA_JUNTOS`, sem log cru.
- **G4.** `whereDoGrupo` devolve `{ AND: [{ OR: [...] }] }`.
- **G2/G5.** `juncao.gate` (c) prova o alcance a partir de público/notificações/admin; casa `vinculoCliente` e o nome da
  tabela.
- **Painel (P1–P10):** invalidar `["agendamento","reservas"]` e `["agendamento","anotacoes"]`; "Juntar"/"Eliminar"
  desabilitados até o detalhe chegar; guarda do Esc; `useBuscaComEspera` + `enabled` no `useClientes`; `flex-wrap`;
  `resumo.chave`; "Separar" por `useConfirm`; erro do juntar dentro do modal; helpers puros testados em `lib/clientes.ts`.

## Mudanças no contrato (@aurea/contracts)

`MAX_CONTATOS_POR_CLIENTE`, `JuntarClientesInput`, `SepararContatoInput`, `ClienteDetalhe.contatosJuntados`. Teste no
`clientes.spec.ts` do contracts (estritos, `contatosJuntados` com teto).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência / teste |
|---|---|---|
| 1. Tenant | rotas no roteador privado; `tenantId` de `req.tenant`; vínculo com `tenantId` em todo `where` e no `ON` do SQL; chaves só restringem dentro do tenant; `tenantId` vazio lança | `juncao.spec.ts` (mock confere `tenantId` em cada chamada; juntar com chave de outro tenant ⇒ 404 sem escrita); `clientes.gate`/`juncao.gate` |
| 2. Entitlement | `agendamentoRoutes.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))` + `ensurePapel("owner")` | `clientes.http.spec.ts`: 401, 402, 403 não-dono (sem tocar o serviço), 403 sem header |
| 3. Superfície | só privada; zod estrito; chaves no corpo; `POST` (CSRF); `204`; sem log de chave | `juncao.gate` (d)(e); http 400 com campo extra |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O cliente é agrupado pelo SQL único da 0042 (lista, detalhe, cliente da reserva, exportação) | ✅ | `services/clientes/consultaClientes.ts`, um `$queryRaw` por serviço |
| As notas são lidas só por `services/anotacoes/` com `{ tenantId, chaveTipo, chaveValor }` | ✅ | `anotacoesDosClientes.ts`, `ListarAnotacoesClienteService.ts`, `ResumoAnotacoesReservaService.ts` |
| A trava por cliente (0046) serializa nota × eliminação, e o `comTrava` aceita várias chaves | ✅ | `services/anotacoes/travaCliente.ts` (`chaves: [...]`) |
| A eliminação lê as reservas por `whereDaChave` e o cadastro por e-mail | ✅ | `EliminarClienteService.ts` passos 1–9 |
| O enum `TipoChaveCliente` existe e serve à tabela nova | ✅ | `schema.prisma:297` |
| `ensurePapel("owner")` já protege `/clientes/eliminar` e `/clientes/exportar` | ✅ | `routes.ts:546`, `routes.ts:561` |
| "Minhas reservas" (`agendar`) lê as reservas pelo e-mail do consumidor, sem passar pela área | ✅ | P1 da 0023/0024; nada no `agendar` importa `services/clientes` (D1 da 0042) |
| O `BottomSheet` não usa portal — modais irmãos | ✅ | P-A1 da 0046, `ClienteDetalheSheet.tsx` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts`; `clientes.spec.ts`.

### api
- `prisma/schema.prisma`; `prisma/migrations/20261112120000_0048_vinculos_cliente/migration.sql`.
- Novos: `services/juncao/grupoDoCliente.ts`, `JuntarClientesService.ts`, `SepararContatoService.ts`,
  `apagarVinculosDoGrupo.ts`; `juncao.gate.spec.ts`; `juncao.spec.ts`.
- Alterados: `services/clientes/{consultaClientes,ConsultarClienteService,ListarClientesService,ClienteDaReservaService}.ts`;
  `services/anotacoes/{anotacoesDosClientes,CriarAnotacaoClienteService,ListarAnotacoesClienteService,ListarAnotacoesDaReservaService,ResumoAnotacoesReservaService,apagarAnotacoesDoCliente,travaCliente}.ts`;
  `services/eliminacao/EliminarClienteService.ts`; `routes.ts`; testes e gates existentes da área (`clientes*.spec.ts`,
  `anotacoes*.spec.ts`, `eliminacao*.spec.ts`, `clientes.http.spec.ts`).

### painel
- `lib/api/agendamento.ts`, `hooks/useClientes.ts`, `components/JuntarClienteModal.tsx` (novo),
  `components/ClienteDetalheSheet.tsx`, `components/EliminarClienteModal.tsx`.

### agendar
- nada.

### docs
- `specs/system/context-map.md`, `invariantes.md`, `glossario.md` ("Juntar clientes", "Contato juntado", "Separar"),
  `roadmap.md` (#155 6ª fatia), `apps/api/CLAUDE.md` (regra da junção).

## Ordem de execução

contracts (build) → migration + generate → `grupoDoCliente` → SQL → serviços da área → anotações → trava → juntar/separar
→ eliminação → rotas → gates e testes → painel → docs.

## Riscos / rollback

- Rollback: a migration só cria a tabela; reverter o código e dropar a tabela volta ao comportamento da 0047 (nenhuma
  reserva foi reescrita — P1).
- Riscos da spec (R1–R4).
