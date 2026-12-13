# Plano — [0024] Minhas reservas

## Design técnico

### D1 — E-mail em minúsculas na escrita, backfill e índice (C11, #112a)

- **Contrato:** `ConfirmarReservaInput.email` passa a `z.string().trim().toLowerCase().email().max(160)`
  (a mesma cadeia do `EmailConsumidor`). A rota já faz `ConfirmarReservaInput.parse(req.body)`, então
  o `ConfirmarReservaService` recebe o e-mail normalizado. Com sessão, o e-mail já vinha da sessão
  (minúsculo). O `agendar` também faz o `parse` antes de enviar (G2): nada muda na tela.
- **Migration** `20260925011631_0024_email_reserva_minusculo` (SQL escrito à mão, dentro do
  `migration.sql` gerado pelo `prisma migrate dev --create-only`):
  ```sql
  UPDATE "agendamento_reservas"
     SET "consumidorEmail" = lower(btrim("consumidorEmail"))
   WHERE "consumidorEmail" IS NOT NULL
     AND "consumidorEmail" <> lower(btrim("consumidorEmail"));
  CREATE INDEX "agendamento_reservas_tenantId_consumidorEmail_idx"
      ON "agendamento_reservas"("tenantId", "consumidorEmail");
  ```
  No schema: `@@index([tenantId, consumidorEmail])` em `Reserva` (o nome do índice é o que o Prisma
  gera, para o `migrate diff` ficar vazio).
- **Por que não comparar sem caixa:** `mode: "insensitive"` do Prisma vira `ILIKE`, que não usa um
  índice b-tree comum; o índice de expressão `lower(...)` não é declarável no schema e o próximo
  `migrate dev` o apagaria. Normalizar deixa a busca como igualdade no índice.
- **R4 (janela do deploy):** o `UPDATE` é idempotente; o checklist manda rodá-lo de novo depois que o
  código novo estiver no ar (registrado no roadmap).

### D2 — `ListarMinhasReservasService`

`services/consumidor/ListarMinhasReservasService.ts`. Entrada `{ tenantId, email, secao, pagina,
porPagina }`; `email` vem **só** de `req.consumidor.email` (a query não tem campo de e-mail).

1. `agora = relogio.agora()`; `limitePassado = agora − 12 meses` (`setUTCMonth(mes − 12)`).
2. Leitura **por seção**, com teto próprio (crítica api #3, guard S5):
   ```ts
   const base = { tenantId, consumidorEmail: email };
   const porSecao = secao === "proximas"
     ? { itens: { some: { tenantId, fim: { gt: agora } } } }
     : { AND: [
         { itens: { every: { fim: { lte: agora } } } },
         { itens: { some: { tenantId, fim: { gt: limitePassado } } } }
       ] };
   // Duas leituras EXPLÍCITAS, confirmadas antes das canceladas (guard S7): a inundação de
   // canceladas não empurra as confirmadas para fora do teto (R5). NÃO trocar por
   // `orderBy: { status }` — no Postgres o enum ordena pela declaração, num mock ordena
   // alfabeticamente, e o teste "consertado" com `desc` reabriria o S5 em produção.
   const ordem = [{ createdAt: "desc" }, { id: "desc" }];
   const confirmadas = await prisma.reserva.findMany({
     where: { ...base, status: "confirmada", ...porSecao },
     include: { itens: true }, orderBy: ordem, take: MAX_RESERVAS_LIDAS_CONSUMIDOR // 200
   });
   const vagas = MAX_RESERVAS_LIDAS_CONSUMIDOR - confirmadas.length;
   const canceladas = vagas > 0
     ? await prisma.reserva.findMany({
         where: { ...base, status: "cancelada", ...porSecao },
         include: { itens: true }, orderBy: ordem, take: vagas
       })
     : [];
   ```
   (`base` = `{ tenantId, consumidorEmail: email }`; o `status` explícito em cada leitura exclui
   `hold`.)
   O `status in` exclui `hold` explicitamente (um hold nunca tem e-mail hoje, mas a lista não depende
   disso). `every` e `some` sobre `ReservaServico` (relação `Reserva.itens`, `schema.prisma:309`).
3. Em memória: `inicio = min(itens.inicio)`, `fim = max(itens.fim)`. **Próximas:** ordem `inicio`
   asc; **Anteriores:** `inicio` desc; desempate por `id` nas duas (ordem total e estável entre
   páginas).
4. Página: `slice((pagina − 1) × porPagina, pagina × porPagina)`; `temMais = total > pagina × porPagina`.
5. Só para os itens da página: `servico.findMany` e `profissional.findMany` com
   `{ id: { in: ids }, tenantId }` (duas consultas, sem N+1). Nome ausente → `""`, como o
   `montarReservaPublica`. `servicos` na ordem de `ordem`; `profissionais` sem repetição.
6. `inicio`/`fim` em ISO com offset do fuso do tenant (`instanteISO`, `ObterConfigService`);
   `valorTotalCentavos` = soma dos snapshots.
7. Sai `ReservaResumida` montada campo a campo (nunca espalhando a linha do Prisma): sem `token`,
   `tenantId`, `consumidor*`.

Por que em memória e não SQL: a ordenação é pelo **primeiro item** (`min(inicio)`), que o Prisma não
ordena sem `$queryRaw` (e os testes usam Prisma fake/mock), e o volume por pessoa é pequeno e já
está limitado pelo teto de 200 linhas por seção.
O `pagina` máximo é derivado do teto (`MAX_RESERVAS_LIDAS / MINHAS_RESERVAS_POR_PAGINA = 10`), o que
fecha a classe do #97 (skip sem teto).

### D3 — `AbrirMinhaReservaService`

`findFirst` com `{ id: reservaId, tenantId, consumidorEmail: email, status: { in: ["confirmada",
"cancelada"] }, itens: { some: { tenantId, fim: { gt: limitePassado } } } }` e `select: { token:
true }` — o mesmo recorte da lista (C9, guard S4). Achou → `{ token }`. Não achou (não existe, outro
tenant, outro e-mail, hold, fora do recorte) → `AppError("Reserva não encontrada.", 404,
"RESERVA_NOT_FOUND")`, a mesma mensagem do token (não diz qual caso). O teto de 200 da lista não se
aplica aqui: o `id` só chega a quem já o viu.

### D4 — Rotas (em `publicRoutes.ts`, bloco da 0023)

```ts
get("/consumidor/reservas", semCache, comEntitlement, comSessaoConsumidor, …)            // 200 | 401 | 400
get("/consumidor/reservas/:reservaId", semCache, comEntitlement, comSessaoConsumidor, …) // 200 | 401 | 404 | 400
```

- `semCache` — middleware **nomeado** novo (`http/semCache.ts`, `function semCache`) que só faz
  `res.set("Cache-Control", "no-store")` e `next()`. Fica **antes** do portão, para o `402` do
  portão e os erros do handler também saírem com `no-store` (guard S3). O `429` do rate-limit e o
  `404` do `withTenant` rodam no router, antes; não têm dado.
- Ordem no handler: `semSessao` → `401`; depois `parse` (query/param) → `400`; depois o serviço.
  A sessão primeiro mantém a resposta de anônimo uniforme.
- `401` = `AppError("Entre para ver suas reservas.", 401, "CONSUMIDOR_SEM_SESSAO")`.
- `GET`: nada de `exigeJson` nem de balde de criação; vale o `rateLimitPublicoLeitura` do router
  (60/min/IP). Não entram na lista `POST /consumidor/*` do gate (são `GET`) e não contêm "confirmar".
- Renovam a sessão (`comSessaoConsumidor`, não a variante sem renovar): olhar as reservas é uso.
- **Gate** (`publicRoutes.gate.spec.ts`):
  - `ROTAS_COM_SESSAO` ganha `"GET /consumidor/reservas"` e `"GET /consumidor/reservas/:reservaId"`,
    com o comentário da 0024. A allowlist da carve-out não muda.
  - **Novo assert (guard E1):** em toda rota de `ROTAS_COM_SESSAO`, o índice do portão (padrão ou
    carve-out) é **menor** que o do leitor de sessão — nenhuma sessão é renovada antes de um `402`.
  - **Novo assert:** têm `semCache` as rotas `GET /consumidor/reservas*`, **`GET /consumidor/sessao`**
    (devolve e-mail, nome e telefone) e **`GET /reservas/token/:token`** (guard N1 — já existia sem;
    uma linha em cada).
- Corrigir de passagem o comentário de `publicRoutes.ts:51`, que cita `publicRoutes.http.spec.ts`
  (o teste é o `publicRoutes.gate.spec.ts`).

### D5 — Teto absoluto da sessão (C12, #106)

`LerSessaoConsumidorService`: seleciona também `criadoEm`. `limite = criadoEm + DIAS_MAXIMOS × dia`.
- `agora ≥ limite` → `null` (anônimo), mesmo com `expiraEm` no futuro.
- Renovação: `novoExpira = min(agora + 30 d, limite)`; só grava (e só regrava o cookie) se
  `novoExpira > expiraEm` atual — no teto, para de escrever todo dia (crítica api #8).
- `EntrarConsumidorService` passa a gravar `criadoEm: agora` **explicitamente** (do `Relogio`), em
  vez do `@default(now())` do banco: o teto passa a ser testável com relógio fixo (crítica api #2).
- O cookie continua com `maxAge` de 30 dias; passar do limite no servidor basta (o cookie vira lixo
  inerte, como já acontece com a sessão vencida).

Constante `DIAS_MAXIMOS_SESSAO_CONSUMIDOR = 180` no contrato, ao lado de `DIAS_SESSAO_CONSUMIDOR`.

### D7 — Sair de todos os aparelhos (C14, guard S1)

- `SairConsumidorService.execute({ tenantId, consumidorId })` →
  `sessaoConsumidor.deleteMany({ where: { tenantId, consumidorId } })`. A rota passa
  `req.consumidor.id` (já conferido contra o tenant pelo `LerSessaoConsumidorService`). Sem sessão,
  nada muda: `204` + cookie apagado, sem dizer se havia sessão.
- Não toca em sessões de outros estabelecimentos: o `consumidorId` é de um tenant só (P1), e o
  `where` leva `tenantId` também.
- O `sair` segue na carve-out, com `exigeJson`, e sem renovar — nada muda no gate.

### D6 — `agendar`

- **Rota** `/:tenantSlug/minhas-reservas` → `MinhasReservasPage`, dentro do `TemaTenant` (como as
  outras; sem conflito com `/:tenantSlug/reserva/:token`, `App.tsx:16-32`).
- **api** (`lib/api/agendamento.ts`):
  - `listarMinhasReservas(slug, query)` → `GET …/consumidor/reservas` com
    `params: ListarMinhasReservasQuery.parse(query)`.
  - `abrirMinhaReserva(slug, reservaId)` → `GET …/consumidor/reservas/<encodeURIComponent(reservaId)>`.
    O parâmetro **chama-se `reservaId`**, que é o nome que o G3 procura
    (`submissoes.gate.spec.ts:112`); `z.string().uuid()` antes (lixo não sai do navegador) e a
    resposta validada por `AbrirMinhaReservaResponse`.
- **Hooks** (`hooks/useConsumidor.ts`), react-query v5:
  - `useMinhasReservas(slug, email, secao)` = `useInfiniteQuery` com chave
    `["minhasReservas", slug, email, secao]` (o **dono** na chave: nada da lista de A aparece para B
    no mesmo aparelho), `initialPageParam: 1`,
    `getNextPageParam: (u, todas) => (u.temMais ? todas.length + 1 : undefined)`, `enabled` só com
    `email`, `staleTime: 30_000` (o v5 rebusca todas as páginas carregadas no foco/remontagem; sem
    isso, 2 seções × até 10 páginas contra os 60/min do IP).
  - O `401` (`CONSUMIDOR_SEM_SESSAO`) é tratado **dentro da `queryFn`** (v5 não tem `onError` em
    query): `catch` → `limparDadosDoConsumidor(queryClient, slug)` → relança.
  - `limparDadosDoConsumidor(qc, slug)` (helper único): `setQueryData(["sessaoConsumidor", slug],
    { consumidor: null })` e `removeQueries` de `["minhasReservas", slug]` e `["reserva", slug]`.
    Chamado pelo `useSair` (sucesso e erro), pelo `401` e — só a parte dos `removeQueries` — no
    `onSuccess` do `useEntrar` (C10).
  - `useAbrirMinhaReserva(slug)` = `useMutation` (é leitura, mas é disparada por toque e navega):
    sucesso → navega para `/:slug/reserva/:token`; `401` → `limparDadosDoConsumidor`.
- **`useCancelarReserva`** (`hooks/useAgendamento.ts`): no sucesso também
  `invalidateQueries({ queryKey: ["minhasReservas", slug] })` (C6; obrigatório com o `staleTime`).
- **Faixa da sessão** (`AgendarPage.tsx:249-278`):
  - Link "Minhas reservas" (`<Link>` do router) **só quando não há carrinho nem hold**
    (`itens.length === 0 && !hold`) — mesma classe do A2 da 0023: navegar desmonta a página e o
    carrinho/hold vivem em `useState` (`AgendarPage.tsx:69,73`); voltando, o próprio hold ainda
    bloquearia o horário (`SLOT_EM_HOLD`).
  - "Sair" passa a pedir confirmação (`useConfirm`): "Sair em todos os aparelhos?" / "Para entrar
    de novo, peça um novo código." (C14).
- **`MinhasReservasPage`:**
  - Sessão: `sessao.isPending` → carregando; `codigoErro(sessao.error) === "ENTITLEMENT_REQUIRED"`
    → a página inteira vira `<AgendamentoIndisponivel onTentar={sessao.refetch} …/>`, igual a
    `AgendarPage.tsx:212-219` (C13); outro erro da sessão → mensagem + "Tentar novamente"; **só**
    `sessao.isSuccess && consumidor === null` → "Entre para ver suas reservas." + botão para a
    página do estabelecimento. O mesmo tratamento de `402` vale para o erro das listas.
  - Cabeçalho no `CARTAO`: "Minhas reservas", "Você entrou como **{email}**", "Voltar" para `/:slug`
    e "Sair" (com a mesma confirmação).
  - Duas `<section aria-labelledby>` com `h2` (Próximas / Anteriores), cada uma com o seu
    `useInfiniteQuery`; "Ver mais" quando `hasNextPage`. Páginas juntadas **deduplicando por `id`**
    (uma reserva que termina entre dois "Ver mais" pode mudar de seção).
  - Item = `<button>` inteiro, só com `span` dentro: `diaLongo` + hora de início, serviços unidos
    por " + ", profissional(is), `reais(valor)`, pílula de status. Em voo: `aria-busy`, desabilitado
    (sem toque duplo), "Abrindo…". Erro do abrir em `role="alert"` no topo. A pílula e o rótulo saem
    do `ReservaTokenPage` para `lib/statusReserva.ts` (uma fonte só).
  - Vazio por seção: Próximas → "Nenhuma reserva marcada." + botão "Agendar"; Anteriores →
    "Nenhuma reserva nos últimos 12 meses."
- **Formatação:** `diaLongo` recebe `YYYY-MM-DD` — extrair do ISO com offset (`iso.slice(0, 10)`,
  que é o dia **no fuso do tenant**, porque o `instanteISO` sai com o offset dele,
  `motor/tempo.ts:62-68`) e `horaLocalISO(iso)`. Helpers puros `resumoReserva(r)` e
  `juntarPaginas(paginas)` (dedup) em `lib/minhasReservas.ts`, com teste.
- **Gate estrutural** `src/minhasReservas.gate.spec.ts` (padrão do `reservaToken.gate.spec.ts`; o
  `agendar` não tem testing-library): o link "Minhas reservas" do `AgendarPage` está sob a condição
  de carrinho/hold vazios; a página trata `ENTITLEMENT_REQUIRED` com `AgendamentoIndisponivel`
  antes do estado "Entre"; a chave da lista inclui o e-mail; `useSair`, `useEntrar` e a `queryFn`
  chamam `limparDadosDoConsumidor`; `useCancelarReserva` invalida `["minhasReservas", …]`.

## Mudanças no contrato (@aurea/contracts)

Em `modules/agendamento/consumidor.ts`:

```ts
export const DIAS_MAXIMOS_SESSAO_CONSUMIDOR = 180;
export const MESES_HISTORICO_CONSUMIDOR = 12;
export const MINHAS_RESERVAS_POR_PAGINA = 20;
export const MAX_MINHAS_RESERVAS_POR_PAGINA = 50;
export const MAX_RESERVAS_LIDAS_CONSUMIDOR = 200;
export const MAX_PAGINA_MINHAS_RESERVAS =
  Math.ceil(MAX_RESERVAS_LIDAS_CONSUMIDOR / MINHAS_RESERVAS_POR_PAGINA); // 10

export const SecaoMinhasReservas = z.enum(["proximas", "anteriores"]);
export const ListarMinhasReservasQuery = z.object({
  secao: SecaoMinhasReservas,
  pagina: z.coerce.number().int().positive().max(MAX_PAGINA_MINHAS_RESERVAS).default(1),
  porPagina: z.coerce.number().int().positive().max(MAX_MINHAS_RESERVAS_POR_PAGINA)
    .default(MINHAS_RESERVAS_POR_PAGINA)
}).strict();

export const ReservaResumida = z.object({
  id: z.string().uuid(),
  status: z.enum(["confirmada", "cancelada"]),
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  servicos: z.array(z.string()).min(1),
  profissionais: z.array(z.string()),
  valorTotalCentavos: z.number().int().nonnegative()
}).strict();
export const MinhasReservasResponse = z.object({
  itens: z.array(ReservaResumida), temMais: z.boolean()
});
```

Em `modules/agendamento/index.ts`:

```ts
// Mora AQUI, não em consumidor.ts: `index.ts:902` faz `export * from "./consumidor.js"`, e
// `consumidor.ts` importar `TokenOpaco` de `index.ts` criaria um ciclo avaliado antes da
// definição (TDZ no bundle do tsup). Crítica api #1.
export const AbrirMinhaReservaResponse = z.object({ token: TokenOpaco });
// ConfirmarReservaInput.email: z.string().trim().toLowerCase().email().max(160)
```

⚠️ `pagina × porPagina` pode passar de 200 com `porPagina = 50` (`pagina ≤ 10`): o serviço apenas
devolve vazio além do lido — o custo continua limitado pelo `take: 200`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só do slug; sessão conferida contra ele; toda consulta com `tenantId` + e-mail da sessão; nomes lidos por `tenantId`; e-mail nunca vem da requisição | `publicRoutes.ts:67` (`withTenant` no router); `LerSessaoConsumidorService.ts` (comparação de `tenantId` da sessão e do consumidor); D2, D3; `express.d.ts:36-42` (`req.consumidor`, nunca `req.user`) |
| Entitlement | Portão padrão nas duas rotas (Q4); allowlist da carve-out inalterada; lista exata de rotas com sessão atualizada; portão **antes** do leitor de sessão, travado no gate | D4; `publicRoutes.gate.spec.ts:34-52` |
| Superfície pública endurecida | `401` sem sessão; zod estrito com teto de página/tamanho; `take: 200` por seção, confirmadas primeiro; uuid validado; `404` uniforme com o recorte da lista; sem token/tenantId/dados pessoais na lista; `no-store` antes do portão; rate-limit de leitura; teto absoluto de sessão; "Sair" corta todos os aparelhos; força bruta reavaliada (R1 da spec) | D2–D5, D7; `rateLimitPublico.ts:10-20` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O e-mail da sessão é minúsculo | ✅ | `EmailConsumidor` = `trim().toLowerCase().email()` (`consumidor.ts:38-43`); `Consumidor.email` gravado por ele |
| O token está em claro e pode ser devolvido a partir do `id` | ✅ | `Reserva.token String @unique` (`schema.prisma:304`); `gerarTokenOpaco` (`tokens.ts`) |
| Holds não têm e-mail | ✅ | `CriarHoldService.ts:193-199` cria sem `consumidor*`; o e-mail só nasce no confirmar (`ConfirmarReservaService.ts:86`) |
| `ConfirmarReservaService` é o único escritor de `consumidorEmail` | ✅ | `grep consumidorEmail apps/api/src` → só `ConfirmarReservaService.ts:86` escreve |
| A tela da reserva (token) cancela e está na carve-out | ✅ | `publicRoutes.ts:163,171`; `ReservaTokenPage.tsx:33-43` |
| `withTenant` barra tenant suspenso | ✅ | comentário e uso em `publicRoutes.ts:64-67` |
| O gate aceita `GET` novos sob `/consumidor/` sem mexer na regra dos `POST` | ✅ | `publicRoutes.gate.spec.ts:125-138` só olha `POST /consumidor/*` |
| O G3 do `agendar` exige `encodeURIComponent` para `reservaId` | ✅ | `submissoes.gate.spec.ts:109` |
| `SessaoConsumidor.criadoEm` existe para o teto absoluto | ✅ | `schema.prisma:384-400` |
| Os testes HTTP usam Prisma fake/mocks (nada de `$queryRaw`) | ✅ | `consumidor.http.spec.ts:15-18`; por isso D2 usa só `findMany` |
| O `prismaConsumidorFake` não cobre `Reserva` | ⚠️ | `prismaConsumidorFake.ts:45-62` lança em filtro desconhecido; a T-A7 mocka `reserva.findMany/findFirst` com implementação que filtra (ver tasks) |
| `errorHandler` preserva cabeçalhos já gravados | ✅ | `shared/http/errorHandler.ts:7-50` só faz `res.status().json()` |
| O Postgres ordena enum pela ordem de declaração | ✅ | `StatusReserva` = `hold, confirmada, cancelada` (`schema.prisma:286-290`) |
| `criadoEm` da sessão vem do relógio | ❌→✅ | hoje vem do `@default(now())` (`EntrarConsumidorService.ts:113-120`); D5 passa a gravá-lo do `Relogio` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/consumidor.ts` — constantes, query, resumida, respostas.
- `packages/contracts/src/modules/agendamento/index.ts` — `ConfirmarReservaInput.email` minúsculo e
  `AbrirMinhaReservaResponse`.

### api
- `prisma/schema.prisma` — `@@index([tenantId, consumidorEmail])`.
- `prisma/migrations/20260925011631_0024_email_reserva_minusculo/migration.sql` — backfill + índice
  (pasta renomeada para depois de `20260924230000_0023…`: o `--create-only` usa o UTC da hora).
- `src/modules/agendamento/services/consumidor/ListarMinhasReservasService.ts` (novo).
- `src/modules/agendamento/services/consumidor/AbrirMinhaReservaService.ts` (novo).
- `src/modules/agendamento/services/consumidor/LerSessaoConsumidorService.ts` — teto absoluto.
- `src/modules/agendamento/services/consumidor/EntrarConsumidorService.ts` — `criadoEm: agora`.
- `src/modules/agendamento/services/consumidor/SairConsumidorService.ts` — todas as sessões.
- `src/modules/agendamento/http/semCache.ts` (novo).
- `src/modules/agendamento/publicRoutes.ts` — duas rotas; `sair` passa `consumidorId`.
- `src/modules/agendamento/publicRoutes.gate.spec.ts` — `ROTAS_COM_SESSAO`, ordem portão→sessão,
  `semCache`.
- Testes: `minhasReservas.spec.ts` (serviços), `minhasReservas.http.spec.ts` (cadeia HTTP),
  `consumidor.http.spec.ts` ou spec do serviço de sessão (teto), `contracts.spec.ts` (e-mail).

### agendar
- `src/App.tsx` — rota.
- `src/pages/MinhasReservasPage.tsx` (novo).
- `src/pages/AgendarPage.tsx` — link na faixa (fora de carrinho/hold) e confirmação do Sair.
- `src/minhasReservas.gate.spec.ts` (novo, estrutural).
- `src/pages/ReservaTokenPage.tsx` — rótulo/pílula de status vindos de `lib/statusReserva.ts`.
- `src/lib/statusReserva.ts`, `src/lib/minhasReservas.ts` (+ spec) (novos).
- `src/lib/api/agendamento.ts` (+ spec) — duas funções.
- `src/hooks/useConsumidor.ts`, `src/hooks/useAgendamento.ts` — hooks e invalidações.
- `src/lib/format.ts` — `CONSUMIDOR_SEM_SESSAO` no mapa de mensagens.

### docs
- `apps/agendar/CLAUDE.md`, `specs/system/invariantes.md` (rotas com sessão),
  `specs/system/glossario.md` ("Minhas reservas"), `specs/system/roadmap.md` (F 3b, #106, #112,
  resíduos a partir do #114).

## Ordem de execução

contracts → api (migration → sessão → serviços → rotas → gate → testes) → agendar → docs.

## Riscos / rollback

- **Rollback do código:** reverter a branch; as rotas somem e o `agendar` antigo não as chama.
- **Rollback da migration:** `DROP INDEX` desfaz o índice; o backfill **não** volta (a caixa
  original se perde) e não precisa voltar: o código antigo lê e envia o e-mail minúsculo igual.
- **Teto absoluto:** sessões com mais de 180 dias não existem ainda (a 0023 é de hoje); nada cai no
  deploy.
- **Sair de todos:** reverter o `SairConsumidorService` volta ao "só este aparelho"; nenhum dado muda.
- Riscos de produto e de segurança: R1–R7 da spec.
