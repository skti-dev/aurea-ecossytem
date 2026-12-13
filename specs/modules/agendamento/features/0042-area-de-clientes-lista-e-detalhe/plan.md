# Plano — [0042] Área de clientes no painel — lista e detalhe

## Design técnico

> Ajustes do kickoff aplicados (ver `critique.md` A1–A10 e `invariantes-guard.md` G1–G4).

### D1. A consulta de agregação (uma fonte de verdade para lista e detalhe)

`modules/agendamento/services/clientes/consultaClientes.ts` exporta
`consultaClientes({ tenantId, agora, chave?, limite, deslocamento })`, que devolve um `Prisma.Sql`. Os dois
serviços chamam `prisma.$queryRaw(consultaClientes(...))`: os contadores do detalhe e os da lista saem do
**mesmo** SQL, sem uma segunda implementação da regra em JS.

```sql
WITH reservas AS (
  SELECT r.id, r."consumidorEmail" AS email, r."consumidorTelefone" AS telefone,
         r."consumidorNome" AS nome, r.status::text AS status, r."createdAt",
         MIN(i.inicio) AS inicio
  FROM agendamento_reservas r
  JOIN agendamento_reserva_servicos i
    ON i."reservaId" = r.id AND i."tenantId" = ${tenantId}
  WHERE r."tenantId" = ${tenantId}
    AND r.status IN ('confirmada', 'cancelada')
    AND r."consumidorNome" IS NOT NULL AND r."consumidorTelefone" IS NOT NULL
    ${filtroChave}                       -- vazio na lista; no detalhe, um AND a mais
  GROUP BY r.id
)
SELECT email,
       CASE WHEN email IS NULL THEN telefone END AS "telefoneChave",
       (array_agg(nome     ORDER BY "createdAt" DESC, id DESC))[1] AS nome,
       (array_agg(telefone ORDER BY "createdAt" DESC, id DESC))[1] AS telefone,
       COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio <= ${agora}) AS realizadas,
       COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio >  ${agora}) AS proximas,
       COUNT(*) FILTER (WHERE status = 'cancelada') AS canceladas,
       MAX(inicio) FILTER (WHERE status = 'confirmada' AND inicio <= ${agora}) AS "ultimaVisita",
       MIN(inicio) FILTER (WHERE status = 'confirmada' AND inicio >  ${agora}) AS "proximaReserva",
       COUNT(*) OVER () AS total
FROM reservas
GROUP BY email, CASE WHEN email IS NULL THEN telefone END
ORDER BY MIN(ABS(EXTRACT(EPOCH FROM (inicio - ${agora})))) ASC,
         email ASC NULLS LAST, "telefoneChave" ASC
LIMIT ${limite} OFFSET ${deslocamento}
```

- **Isolamento:** `tenantId` em `r` **e** em `i` (também no `ON`), dentro do CTE, **antes** de qualquer
  agrupamento. Tudo por parâmetro (`Prisma.sql` com `${}`), nada interpolado como texto. `filtroChave` é um
  de dois fragmentos fixos (`Prisma.sql\`AND r."consumidorEmail" = ${email}\`` ou
  `Prisma.sql\`AND r."consumidorEmail" IS NULL AND r."consumidorTelefone" = ${telefone}\``) ou `Prisma.empty`.
- **P1:** o `GROUP BY email, CASE WHEN email IS NULL THEN telefone END` faz e-mail ser a chave, e o telefone só
  agrupa as reservas **sem** e-mail. Uma reserva com e-mail nunca cai num cliente de telefone.
- **C6:** "realizada" é `inicio <= agora` com `inicio` = o menor início dos itens, a regra do `reservaJaComecou`
  (`services/reservas/inicioDaReserva.ts:19-22`).
- **C3:** a ordem é a menor distância a `agora`; o desempate pela chave dá ordem total (paginação estável).
- `COUNT` volta `bigint` ⇒ `Number(...)` no mapeamento. `agora` vem do `Relogio` injetado (`container.ts:30`).
- **A1 (fuso):** todo `${agora}` acima é, na verdade, o fragmento único
  `` Prisma.sql`(${agora}::timestamptz AT TIME ZONE 'UTC')` ``: as colunas são `TIMESTAMP(3)` sem fuso, em UTC,
  e a comparação não pode depender do `TimeZone` da sessão do banco.
- **A3 (gate da ocupação):** o `$queryRaw` **nunca** fica no mesmo arquivo do SQL: `consultaClientes.ts` só
  monta o `Prisma.Sql`; os serviços chamam `this.prisma.$queryRaw(consultaClientes(...))`. Junto, o
  `ocupacao.gate.spec.ts` (G1, `PADRAO_SQL_CRU`) classificaria o arquivo como escritor da agenda.
- `status::text` deixa a comparação com literal independente do tipo enum.

O mapeamento linha → `ClienteResumo` (`mapearCliente`) é uma função pura no mesmo arquivo, testada sozinha:
monta `chave` (`{ tipo: "email", email }` ou `{ tipo: "telefone", telefone }`), formata `ultimaVisita`/
`proximaReserva` com `instanteISO(..., tz)` (fuso do tenant, `ObterConfigService`) e converte os `bigint`.

### D2. `ListarClientesService` (`GET /clientes`)

`execute({ tenantId, pagina })`: `limite = ITENS_POR_PAGINA_CLIENTES + 1`, `deslocamento = (pagina-1)*20`;
`temMais = linhas.length > 20`; `total` = o `total` da primeira linha. **A5:** sem linhas e `pagina > 1`,
relê com `limite: 1, deslocamento: 0` só para o `total`. Saída validada por
`PaginaClientes.parse` (estrito).

### D3. `ConsultarClienteService` (`POST /clientes/consultar`)

`execute({ tenantId, chave, pagina })`:
1. Resumo: `consultaClientes({ tenantId, agora, chave, limite: 1, deslocamento: 0 })`. Zero linhas ⇒
   `AppError("Cliente não encontrado.", 404, "CLIENTE_NAO_ENCONTRADO")` (C7).
2. Reservas: `prisma.reserva.findMany({ where: { tenantId, status: { in: ["confirmada", "cancelada"] },
   consumidorNome: { not: null }, consumidorTelefone: { not: null }, itens: { some: { tenantId } },
   ...whereDaChave(chave) }, include: { itens: { where: { tenantId } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: MAX_RESERVAS_LIDAS_CLIENTE })`,
   com `whereDaChave` = `{ consumidorEmail: email }` ou `{ consumidorEmail: null, consumidorTelefone: telefone }`
   (o mesmo predicado do SQL; **G1/A9:** itens só do tenant, como o `JOIN`).
3. Ordena em memória pelo `primeiroInicio` desc (desempate por `id`), corta a página (20), monta cada uma com
   `montarReservaPainel(prisma, tenantId, tz, r, agora)` (já filtra serviço e profissional por `tenantId`).
4. Saída `ClienteDetalhe.parse({ cliente, reservas, temMais })`.

### D4. Rotas (no `agendamentoRoutes`, depois de `/reservas/...`)

```ts
agendamentoRoutes.get("/clientes", async (req, res) => {
  const { pagina } = ListarClientesQuery.parse(req.query);
  const out = await container.resolve(ListarClientesService).execute({ tenantId: req.tenant!.id, pagina });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// Consulta (não grava): POST para a chave do cliente (e-mail/telefone) não ir para a URL. Precedente: `/expediente/impacto`.
agendamentoRoutes.post("/clientes/consultar", async (req, res) => {
  const { chave, pagina } = ConsultarClienteInput.parse(req.body);
  const out = await container.resolve(ConsultarClienteService).execute({ tenantId: req.tenant!.id, chave, pagina });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});
```

Sem `ensurePapel` (P2). O portão vem do `agendamentoRoutes.use(...)` (`routes.ts`, bloco logo depois da
criação do router).

### D5. Gate de fonte (D1 da spec)

`clientes.gate.spec.ts` lê os fontes de `services/clientes/*.ts` (exceto specs) e exige (G2/G3/A10): nenhum acessor
`\b(?:prisma|tx|this\.prisma)\s*\.\s*(?:consumidor|sessaoConsumidor|codigoAcessoConsumidor)\b` e nenhum nome de
tabela `agendamento_consumidores`/`agendamento_sessoes_consumidor`/`agendamento_codigos_acesso` (positivo e
negativo plantados); no máximo um `$queryRaw` por serviço e nenhum em `consultaClientes.ts`; o SQL contém `r."tenantId" = ${tenantId}` e
`i."tenantId" = ${tenantId}`; nenhum `$queryRawUnsafe`/`Prisma.raw`.

### D6. Painel

- `lib/api/agendamento.ts`: `listarClientes(pagina)` → `GET ${base}/clientes`;
  `consultarCliente(input: ConsultarClienteInput)` → `POST ${base}/clientes/consultar`.
- `hooks/useClientes.ts`: `useClientes(pagina)` com `queryKey: ["agendamento", "reservas", "clientes", pagina]`
  (`placeholderData: (anterior) => anterior`, o padrão local) e **A4:** `useCliente(chave)` com
  `useInfiniteQuery`, chave `["agendamento", "reservas", "clientes", "detalhe", tipo, valor]`,
  `initialPageParam: 1`, `getNextPageParam: (ult, todas) => ult.temMais ? todas.length + 1 : undefined`. O prefixo `["agendamento", "reservas"]` faz o
  cancelar/reagendar da agenda (que já invalida `RESERVAS_KEY`) refrescar a área também.
- `pages/agendamento/ClientesPage.tsx`: título, texto curto, lista de cartões (C2), estados de carregando/erro/
  vazio (C4), paginação "Anterior"/"Próxima" no padrão da `PagamentosPage`.
- `components/ClienteDetalheSheet.tsx`: `BottomSheet` (`@aurea/ui`) com contato, contadores e lista das
  reservas (`pages.flatMap(p => p.reservas)`, cabeçalho de `pages[0].cliente`); "Ver mais" = `fetchNextPage`.
  Erro (inclusive o 404) por `mensagemErro(error)`. Selo pela regra: `cancelada` ⇒ Cancelada; `jaComecou` ⇒ Realizada; senão Próxima
  (função pura `seloReservaCliente` em `lib/clientes.ts`, testada).
- `routes.tsx`: `<Route path="agendamento/clientes" …>` dentro do mesmo bloco das rotas do módulo (atrás do
  `ExigeAssinatura`, como a Agenda). `AppLayout.tsx`: `{ to: "/agendamento/clientes", label: "Clientes",
  icone: Contact }` logo depois da Agenda em `abasModulo` (o dono, no desktop, vê Agenda · Pagamentos · Clientes —
  A6). **A7:** `lib/abasMobile.spec.ts` (`LIBERADO`, caso de 9 abas) e o comentário de `abasMobile.ts` ("8 abas").
- **A8:** `lib/clientes.ts` também tem `rotuloDataCliente` (ano quando não é o atual), plurais ("1 cliente",
  "1 realizada") e o vazio decidido por `total === 0`.
- Formatação de datas com os helpers existentes (`lib/horario.ts`: `rotuloDiaCivil`, `diaCivilDoISO`,
  `horaDoISO`, `moedaBRL`).

## Mudanças no contrato (@aurea/contracts)

No fim de `packages/contracts/src/modules/agendamento/index.ts` (depois de `ReservaPainel`, que o detalhe usa):

```ts
export const ITENS_POR_PAGINA_CLIENTES = 20;
export const MAX_PAGINA_CLIENTES = 500;
export const MAX_RESERVAS_LIDAS_CLIENTE = 500;

// A2: leitura tolerante. A chave é a que a lista devolveu (texto do banco); a entrada aceita o mesmo texto,
// aparado e com teto — o e-mail em minúsculas, como é gravado desde a 0024.
export const ChaveCliente = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("email"), email: z.string().trim().toLowerCase().min(1).max(320) }).strict(),
  z.object({ tipo: z.literal("telefone"), telefone: z.string().trim().min(1).max(40) }).strict()
]);

export const ClienteResumo = z.object({
  chave: ChaveCliente,
  nome: z.string(),
  email: z.string().nullable(),
  telefone: z.string(),
  realizadas: z.number().int().nonnegative(),
  proximas: z.number().int().nonnegative(),
  canceladas: z.number().int().nonnegative(),
  ultimaVisita: z.string().datetime({ offset: true }).nullable(),
  proximaReserva: z.string().datetime({ offset: true }).nullable()
}).strict();

export const ListarClientesQuery = z.object({
  pagina: z.coerce.number().int().min(1).max(MAX_PAGINA_CLIENTES).default(1)
}).strict();

export const PaginaClientes = z.object({
  itens: z.array(ClienteResumo), total: z.number().int().nonnegative(), temMais: z.boolean()
}).strict();

export const ConsultarClienteInput = z.object({
  chave: ChaveCliente,
  pagina: z.number().int().min(1).max(MAX_RESERVAS_LIDAS_CLIENTE / ITENS_POR_PAGINA_CLIENTES).default(1)
}).strict();

export const ClienteDetalhe = z.object({
  cliente: ClienteResumo, reservas: z.array(ReservaPainel), temMais: z.boolean()
}).strict();
```

Não usa `EmailConsumidor`/`TelefoneE164` na chave (A2): uma reserva antiga fora do formato atual não pode
virar 500 na lista inteira. (Histórico: `EmailConsumidor` está em `consumidor.ts`; importá-lo no `index.ts` (já reexporta `./consumidor.js`). Sem
ciclo: o `consumidor.ts` não importa o `index.ts` (conferir na implementação; se importar, o bloco vai para
um `clientes.ts` que importa os dois).)

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só de `req.tenant!.id` (roteador privado). SQL filtra `tenantId` em reserva e item, antes do agrupamento; a chave é um `AND` a mais. Detalhe lê reservas por `{ tenantId, ... }` e monta com `montarReservaPainel` (serviço/profissional por `tenantId`). 404 para chave de outro tenant. | `routes.ts` (`agendamentoRoutes.use(ensureAuthenticated, withTenant, ensureEntitlement)`); `montarReservaPainel.ts` (`findFirst({ where: { id, tenantId } })`); D1, D5; testes T-API-4/5 |
| Entitlement | Rotas no roteador do módulo, que aplica `ensureEntitlement("agendamento")` a todas. | `routes.ts` (bloco `agendamentoRoutes.use`); teste HTTP 402 |
| Superfície pública endurecida | N/A — superfície privada. Ainda assim: zod estrito na entrada, contrato estrito na saída, `no-store`, CSRF da core/0034 no POST, chave fora da URL (D2 da spec). | `app.ts` (`exigeCabecalhoProprio`); D4 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| E-mail da reserva normalizado (minúsculas, aparado) | ✅ | 0024 C11 + backfill; `schema.prisma` comentário de `consumidorEmail` |
| E-mail obrigatório na escrita desde a 0016; leitura `nullable` | ✅ | 0016 C1/C4; `ReservaPainel.consumidor.email` nullable |
| Telefone gravado em E.164 | ✅ | `TelefoneE164` (`index.ts:578`) no `ConfirmarReservaInput` |
| Não existe estado "falta" | ✅ (confirmado ausente) | `enum StatusReserva { hold confirmada cancelada }` (`schema.prisma:363`) ⇒ P4 |
| `montarReservaPainel` reutilizável com `agora` | ✅ | assinatura `(prisma, tenantId, tz, r, agora)` |
| `Relogio` injetável | ✅ | `container.ts:30` |
| `$queryRaw` com template parametrizado já usado no módulo | ✅ | `services/reservas/ocupacao.ts:121` |
| `BottomSheet` em `@aurea/ui` | ✅ | `ReservaDetalheSheet.tsx:2` |
| Painel manda o header próprio em POST | ✅ | core/0034; `POST /reservas/:id/cancelar` já funciona pelo mesmo cliente |
| A 0041 mantém as reservas na exclusão | ✅ | P1/C4 da 0041; a área não lê `Consumidor` (D1) |
| SQL válido no Postgres real | ✅ | rodado só leitura no banco de dev (`BEGIN READ ONLY … ROLLBACK`, tenant `demo`): 3 clientes, `total = 3`; T-A8 repete com o fragmento do fuso |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` (blocos acima) + `clientes.spec.ts` (estrito, chave, paginação).

### api
- criar `src/modules/agendamento/services/clientes/consultaClientes.ts` (SQL + `mapearCliente` + `whereDaChave`)
- criar `.../services/clientes/ListarClientesService.ts`, `.../services/clientes/ConsultarClienteService.ts`
- alterar `src/modules/agendamento/routes.ts`
- criar `src/modules/agendamento/clientes.spec.ts` (serviços com Prisma mockado: isolamento, 404, ordenação do detalhe, mapeamento), `clientes.http.spec.ts` (401, 402, 400, 403 sem header, 200 com `no-store`, `tenantId` do usuário no SQL), `clientes.gate.spec.ts` (D5)

### painel
- alterar `src/lib/api/agendamento.ts`, `src/routes.tsx`, `src/components/AppLayout.tsx`
- criar `src/hooks/useClientes.ts`, `src/pages/agendamento/ClientesPage.tsx`, `src/components/ClienteDetalheSheet.tsx`, `src/lib/clientes.ts` + `src/lib/clientes.spec.ts`

### agendar
- nada.

### docs
- `specs/system/context-map.md` (área de clientes no módulo), `specs/system/invariantes.md` (nova leitura agregada, presa ao tenant), `specs/system/roadmap.md` (#155 ▶ com a fatia 1).

## Ordem de execução

contracts (+ build) → api (consulta, serviços, rotas, testes) → conferir o SQL no banco de dev → painel →
docs → typecheck/lint/test.

## Riscos / rollback

- Rollback: sem migration nem escrita; reverter o merge some com as rotas e a aba.
- R1–R4 da spec. Ponto de atenção técnico: o `ORDER BY` com agregado sobre a CTE e o `COUNT(*) OVER ()` depois
  do `GROUP BY` (conta clientes, não reservas) — conferido no banco real antes do painel.
