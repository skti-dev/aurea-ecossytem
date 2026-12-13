# Plano — [0043] Área de clientes — falta e busca

## Design técnico

### D1. Dado: `faltaEm` na reserva

`schema.prisma`, `model Reserva`: `faltaEm DateTime? /// Falta (0043): quando foi marcada; NULL = sem falta.`
Migration `<timestamp>_0043_falta_na_reserva`:

```sql
ALTER TABLE "agendamento_reservas" ADD COLUMN "faltaEm" TIMESTAMP(3);
```

Aditiva e nula: sem passo de dados, sem índice (as leituras já filtram por `tenantId`). Rollback: o código antigo
ignora a coluna.

### D2. A régua da falta (uma só, em dois lugares)

> Ajustes do kickoff aplicados (ver `critique.md` A1–A12 e `invariantes-guard.md` G1–G5).

Uma reserva **é falta** ⇔ `status = 'confirmada'` ∧ `faltaEm >= menor início dos itens` (A1). Só se marca depois do
início (`faltaEm = agora >= início`), então a marca válida cumpre a régua; uma marca que sobrou de antes de um
reagendar fica anterior ao novo início e nunca conta. "Começou" fica implícito.

- `montarReservaPainel`: `falta: r.status === "confirmada" && r.faltaEm instanceof Date && inicio !== null &&
  r.faltaEm.getTime() >= inicio.getTime()` com `inicio = primeiroInicio(r.itens)` (A6: `instanceof`, para fixture sem o
  campo não virar falta).
- `consultaClientes` (SQL): o CTE `reservas` passa a expor
  `(r."faltaEm" IS NOT NULL AND r."faltaEm" >= MIN(i.inicio)) AS "comFalta"` (o `GROUP BY r.id` já permite colunas de
  `r`, chave primária). Na agregação:

```sql
COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio <= ${ag} AND NOT "comFalta") AS realizadas,
COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio <= ${ag} AND "comFalta")     AS faltas,
COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio >  ${ag})                    AS proximas,
COUNT(*) FILTER (WHERE status = 'cancelada')                                          AS canceladas,
MAX(inicio) FILTER (WHERE status = 'confirmada' AND inicio <= ${ag} AND NOT "comFalta") AS "ultimaVisita",
```

`proximas` não olha `faltaEm` (uma reserva futura nunca tem marca válida: `faltaEm <= agora < início`). Cancelada
nunca é falta. `comFalta` implica `inicio <= faltaEm <= agora`, então o `inicio <= ag` dos filtros é redundante e fica
por clareza. A ordem da lista (distância a `agora`) não muda: a falta conta como atividade.

### D3. `MarcarFaltaService` (`PUT /reservas/:reservaId/falta`)

`services/reservas/MarcarFaltaService.ts`, `execute({ tenantId, reservaId, falta }): Promise<ReservaPainel>`:

1. `reserva = prisma.reserva.findFirst({ where: { id: reservaId, tenantId }, include: { itens: { where: { tenantId } } } })`;
   ausente ⇒ `404 RESERVA_NOT_FOUND` (mesma mensagem do cancelar).
2. `agora = relogio.agora()`.
3. **Marcar** (`falta: true`):
   - `status !== "confirmada"` ⇒ `409 RESERVA_NAO_CONFIRMADA` ("Só reservas confirmadas podem ter falta.").
   - `!reservaJaComecou(reserva.itens, agora)` ⇒ `409 RESERVA_NAO_COMECOU` ("Só dá para marcar falta depois do
     horário da reserva.").
   - `prisma.reserva.updateMany({ where: { id: reservaId, tenantId, status: "confirmada", faltaEm: null,
     itens: { some: { tenantId, inicio: { lte: agora } } } }, data: { faltaEm: agora } })`. O `where` repete as
     condições (uma escrita condicional, como o cancelar): `count = 0` é "já marcada" ou uma corrida — a releitura
     decide o que mostrar (C3).
4. **Desfazer** (`falta: false`): `prisma.reserva.updateMany({ where: { id: reservaId, tenantId, faltaEm: { not: null } },
   data: { faltaEm: null } })`, sem condição de horário nem de status.
5. Relê `findFirst({ id, tenantId }, include itens por tenant)` e devolve `ReservaPainel.parse(await
   montarReservaPainel(prisma, tenantId, tz, atual, agora))` (A10).

Importa só `AppError`, `Relogio`, `ObterConfigService`, `montarReservaPainel` e `inicioDaReserva` — nada do cancelar
(o `cobranca.gate` tem lista exata de quem alcança o Stripe).

Sem trava da reserva nem da ocupação (a corrida com o reagendar é fechada pela régua da D2, A1): a falta não ocupa nem libera horário (só grava `faltaEm`). Sem notificação
(P4). Sem `ensurePapel` (P2).

### D4. Reagendar limpa a falta (D3 da spec)

`ReagendarItemService`, dentro do `comTransacaoDeOcupacao` existente, depois do `tx.reservaServico.updateMany`
(só quando gravou 1 linha):

```ts
await tx.reserva.updateMany({ where: { id: reservaId, tenantId, faltaEm: { not: null } }, data: { faltaEm: null } });
```

### D5. Busca (`POST /clientes/buscar`)

`consultaClientes` ganha o parâmetro `busca?: string` (já validado pelo contrato: aparado, 2..100). Função pura
`padroesDaBusca(busca)` no mesmo arquivo:

- `nome`: `semAcento(busca.toLowerCase())` — `normalize("NFD").replace(/\p{M}/gu, "")` (sem escape `\u`) — envolto
  em `%…%` com os curingas escapados;
- `email`: `busca.toLowerCase()` escapado, em `%…%` (o e-mail é gravado em minúsculas desde a 0024);
- `digitos`: quando o termo é "de telefone" (`/^[0-9\s()+.-]+$/`) e tem **3 ou mais** dígitos, `%digitos%`; senão
  `null` (sem predicado de telefone — A9: "ana 2024" não procura telefone).

Escape: `ESCAPE '!'` (sem barra invertida no fonte): `s.replace(/[!%_]/g, (c) => "!" + c)` (C10).

No SQL, depois do `GROUP BY` da agregação, pelo fragmento `filtroDaBusca(busca)` (A8; `Prisma.empty` sem busca):

```sql
HAVING bool_or(
  lower(translate(nome, ${ACENTUADAS}, ${SEM_ACENTO})) LIKE ${p.nome} ESCAPE '!'
  OR email LIKE ${p.email} ESCAPE '!'
  ${p.digitos ? Prisma.sql`OR regexp_replace(telefone, '[^0-9]', '', 'g') LIKE ${p.digitos} ESCAPE '!'` : Prisma.empty}
)
```

- `bool_or` sobre as reservas do grupo: casa se **alguma** reserva do cliente casa (C8) — o filtro é no grupo, nunca
  no CTE (filtrar reservas no CTE mudaria os contadores).
- `ACENTUADAS`/`SEM_ACENTO`: constantes do arquivo (maiúsculas e minúsculas: `ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ` →
  `aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn`), passadas como **parâmetro**; um teste confere que têm o mesmo
  tamanho. Sem `unaccent` (R5).
- `COUNT(*) OVER ()` é calculado depois do `HAVING` ⇒ `total` = clientes que casam.
- Sem `busca` ⇒ `Prisma.empty` (a lista e o detalhe da 0042 ficam idênticos).
- Isolamento: o `HAVING` age sobre grupos que já saíram do CTE filtrado por tenant (reserva e item).

`ListarClientesService.execute({ tenantId, pagina, busca? })` repassa `busca` às duas leituras (inclusive a releitura
do total além do fim, A5 da 0042).

### D6. Rotas

```ts
// Falta (0043): toda a equipe (P2). Só grava `faltaEm` — não ocupa nem libera horário; sem aviso ao cliente (P4).
agendamentoRoutes.put("/reservas/:reservaId/falta", async (req, res) => {
  const { falta } = MarcarFaltaInput.parse(req.body);
  const out = await container.resolve(MarcarFaltaService).execute({ tenantId: req.tenant!.id, reservaId: req.params.reservaId, falta });
  res.json(out);
});

// Busca (0043): POST para o termo (nome, e-mail, telefone) não ir para a URL nem para os logs (D4).
agendamentoRoutes.post("/clientes/buscar", async (req, res) => {
  const { busca, pagina } = BuscarClientesInput.parse(req.body);
  const out = await container.resolve(ListarClientesService).execute({ tenantId: req.tenant!.id, pagina, busca });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});
```

### D7. Gates

- **`ocupacao.gate.spec.ts`** — terceira classe, `ANOTA = [services/reservas/MarcarFaltaService.ts]` ("só grava
  `faltaEm`"). G1 passa a comparar com `[...OCUPA, ...LIBERA, ...ANOTA]`. **G2d (novo):** em todo arquivo `ANOTA`, nenhuma
  escrita em `reservaServico` (regex própria, A7); cada escrita na agenda (`escritasDaAgenda`) tem `data` literal
  (`blocoDe(arg, "data") === null` é problema — fail-closed) com só a chave `faltaEm`; e `ocupaAgenda(fonte) === false`.
  O cabeçalho do gate passa a descrever as três classes (A12). G4 ganha dois plantados: um "anota" que grava
  `status` (pego) e um que grava só `faltaEm` (aceito).
- **`clientes.gate.spec.ts`** — segue valendo (o SQL continua com `tenantId` em `r` e `i`, sem `Prisma.raw`/`Unsafe`);
  acrescenta: a busca entra por `HAVING` (o `filtroDaBusca` não aparece dentro do CTE).

### D8. Painel

- `lib/api/agendamento.ts`: `marcarFalta(reservaId, falta)` → `PUT ${base}/reservas/${reservaId}/falta`;
  `buscarClientes(busca, pagina)` → `POST ${base}/clientes/buscar`.
- `hooks/useReservas.ts`: mutação `falta` em `useReservaMutations` (`onSuccess: invalidar` — o prefixo
  `["agendamento", "reservas"]` refaz agenda, lista e detalhe de clientes; A5: `onError` invalida também quando o
  código é `RESERVA_NAO_COMECOU`, `RESERVA_NAO_CONFIRMADA` ou `RESERVA_NOT_FOUND`, como o cancelar).
- `lib/cancelamentoReserva.ts` (A4): `comecouNoPainel(r, agora = new Date())` = `r.jaComecou` **ou** o menor início dos
  itens `<= agora` (relógio do aparelho; o servidor segue decidindo pelo `409`). `cancelavelNoPainel` passa a usar
  `!comecouNoPainel` (o "Cancelar" some junto, em vez de dar `409` ao toque). Testado.
- `ReservaDetalheSheet.tsx`: com `reserva.status === "confirmada" && comecouNoPainel(reserva)`, o rodapé (à direita,
  onde fica o "Cancelar reserva", que nessa condição não aparece) mostra **"Marcar falta"** ou **"Desfazer falta"**,
  `disabled` enquanto grava (A11); com `reserva.falta`, o corpo mostra o selo âmbar **"Faltou"**. Sem confirmação (é
  reversível); toasts "Falta registrada." / "Falta desfeita."; erro por `mensagemErro`. O sheet continua aberto: a
  `AgendaPage` deriva a reserva aberta do id (`reservaSelId`, filtrando `confirmada`), e a invalidação traz a versão nova.
- Agenda (A11): o tipo `AtendimentoBloco` (`AgendaCalendario.tsx`) ganha `falta?: boolean`, e o mapeamento em
  `AgendaPage.tsx` (junto do `pago`/`contestado`) leva `falta: r.falta`. No cartão com falta: esmaecido
  (`opacity-60`), selo âmbar **"Falta"** no lugar do "Pago" (o "Contestado" continua), e o `title` montado por partes.
- `lib/clientes.ts`: `SeloReservaCliente` ganha `"falta"` (rótulo "Falta"); `seloReservaCliente` = cancelada →
  falta (`r.falta`) → realizada → próxima; `resumoCliente` acrescenta "· N faltas" quando `faltas > 0`;
  `buscaEfetiva(texto)` (aparado; `null` abaixo de `MIN_BUSCA_CLIENTES`).
- `hooks/useClientes.ts`: `useClientes(pagina, busca: string | null)` — com busca chama `buscarClientes`, sem chama
  `listarClientes`; chave `[...CLIENTES_KEY, "lista", busca, pagina]` (memória, nunca URL). A3: o `placeholderData`
  só reaproveita a página anterior **da mesma busca** (`(ant, q) => q && q.queryKey[4] === busca ? ant : undefined`);
  trocar de busca mostra "carregando", nunca o resultado (ou o vazio) de outra.
- `ClientesPage.tsx`: campo de busca (`type="search"`, rótulo "Buscar por nome, e-mail ou telefone",
  `maxLength={MAX_BUSCA_CLIENTES}`), com espera de 300 ms (`setTimeout` num `useEffect`) antes de virar consulta; o
  callback grava o termo efetivo **e** `pagina = 1` juntos, e só quando o termo efetivo mudou (A11); vazio da busca
  "Nenhum cliente encontrado para essa busca." (o vazio do estabelecimento só sem busca); nenhum dos dois com
  `isPlaceholderData`.
- `ClienteDetalheSheet.tsx`: contador **Faltas** (quatro contadores, `grid-cols-2 sm:grid-cols-4`) e o selo `falta`
  âmbar (`bg-amber-50 text-amber-800`: nem `primaria-*`, tom de sucesso, nem o cinza de "Realizada").

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/modules/agendamento/index.ts`:

```ts
// ReservaPainel (junto do jaComecou):
  /** Falta (0043): confirmada, já começou e marcada como falta pelo estabelecimento. Só no painel. */
  falta: z.boolean(),

// Bloco da área de clientes:
export const MIN_BUSCA_CLIENTES = 2;
export const MAX_BUSCA_CLIENTES = 100;

// ClienteResumo: + faltas: z.number().int().nonnegative()

/** `PUT /modules/agendamento/reservas/:id/falta` (0043). */
export const MarcarFaltaInput = z.object({ falta: z.boolean() }).strict();
export type MarcarFaltaInput = z.infer<typeof MarcarFaltaInput>;

/** `POST /modules/agendamento/clientes/buscar` (0043) — POST para o termo não ir para a URL (D4). */
export const BuscarClientesInput = z.object({
  busca: z.string().trim().min(MIN_BUSCA_CLIENTES).max(MAX_BUSCA_CLIENTES),
  pagina: z.number().int().min(1).max(MAX_PAGINA_CLIENTES).default(1)
}).strict();
export type BuscarClientesInput = z.input<typeof BuscarClientesInput>;
```

`ReservaPublica` **não** muda (C12).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só de `req.tenant!.id`. Falta: `findFirst({ id, tenantId })` + `updateMany({ id, tenantId, … })` (outro tenant ⇒ 404, nada gravado); itens lidos por `tenantId`. Reagendar limpa por `{ id: reservaId, tenantId }`. Busca: `HAVING` sobre o CTE já filtrado por `tenantId` em `r` e `i`; termo por parâmetro. | `routes.ts` (`agendamentoRoutes.use(...)`); `withTenant.ts`; D3, D4, D5; `clientes.gate`; testes T-A6/T-A7/T-A9 |
| Entitlement | Rotas no roteador do módulo (`ensureEntitlement("agendamento")` para todas). | `routes.ts` bloco `agendamentoRoutes.use`; teste HTTP 402 |
| Superfície pública endurecida | N/A — privada. Ainda assim: zod estrito, contrato na saída, `no-store` na busca, CSRF da core/0034 em `PUT`/`POST`, termo fora da URL, curingas escapados. `ReservaPublica` sem a falta. | `exigeCabecalhoProprio.ts:6,27-29`; D5, D6; teste de `montarReservaPublica` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Não existe falta hoje (`StatusReserva` = hold/confirmada/cancelada) | ✅ | `schema.prisma:363-367`; `index.ts:519` |
| `ReservaPainel` montado só em `montarReservaPainel` | ✅ | `grep "jaComecou: "` na api: só `montarReservaPainel.ts` e `montarReservaPublica.ts` |
| `montarReservaPublica` monta campo a campo (não espalha a linha) | ✅ | `montarReservaPublica.ts:151-172`; "Minhas reservas" `ListarMinhasReservasService.ts:136-153` (G5: teste de regressão) |
| A agenda deriva a reserva aberta do id (o sheet se atualiza após invalidar) | ✅ | `AgendaPage.tsx:98,364-367` (`reservaSelId`) |
| Reagendar não barra reserva que já começou | ✅ | `ReagendarItemService.ts` (sem `reservaJaComecou`); D4 |
| O cancelar barra depois do início (falta e cancelar não se sobrepõem) | ✅ | `CancelarReservaPainelService.ts` (`erroReservaJaComecou`) |
| CSRF cobre `PUT` | ✅ | `exigeCabecalhoProprio.ts:6` (`METODOS_SEGUROS` = GET/HEAD/OPTIONS) |
| `ocupacao.gate` G1 pega um escritor novo de `Reserva` | ✅ | `ocupacao.gate.spec.ts:57-58,209-214` ⇒ D7 |
| Banco sem `unaccent` | ✅ | nenhuma migration cria a extensão ⇒ `translate` (R5) |
| `updateMany` do Prisma aceita filtro de relação (`itens: { some }`) | ✅ | Prisma 5.22 (`ReservaWhereInput`); já usado no `findMany` da 0042 |
| SQL novo válido no Postgres real | ✅ | rodado só leitura no banco de dev (`BEGIN READ ONLY … ROLLBACK`, tenant `demo`, `TimeZone` UTC; e pelo leitor da api com `PREPARE` e parâmetros); T-A10 repete com a coluna criada e dois tenants (G1) |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` + `clientes.spec.ts` (casos novos).

### api
- `prisma/schema.prisma`, `prisma/migrations/<ts>_0043_falta_na_reserva/migration.sql`
- criar `src/modules/agendamento/services/reservas/MarcarFaltaService.ts`
- alterar `services/reservas/montarReservaPainel.ts`, `services/reservas/ReagendarItemService.ts`,
  `services/clientes/consultaClientes.ts`, `services/clientes/ListarClientesService.ts`, `routes.ts`
- testes: criar `falta.spec.ts`, `falta.http.spec.ts`; alterar `clientes.spec.ts`, `clientes.http.spec.ts`,
  `clientes.gate.spec.ts`, `ocupacao.gate.spec.ts`, `reagendarItem.spec.ts`, e o teste de `montarReservaPainel`/
  `montarReservaPublica` que existir (ou um novo).

### painel
- alterar `src/lib/api/agendamento.ts`, `src/hooks/useReservas.ts`, `src/hooks/useClientes.ts`,
  `src/components/ReservaDetalheSheet.tsx`, `src/components/AgendaCalendario.tsx`,
  `src/pages/agendamento/AgendaPage.tsx`, `src/pages/agendamento/ClientesPage.tsx`,
  `src/components/ClienteDetalheSheet.tsx`, `src/lib/clientes.ts` + `clientes.spec.ts`,
  `src/lib/cancelamentoReserva.ts` + `.spec.ts` (A4), e as fixtures de `ReservaPainel`/`ClienteResumo` nos specs
  (`mensagensWhatsApp.spec.ts`, `clientes.spec.ts`).

### agendar
- nada.

### docs
- `specs/system/context-map.md` (falta e busca na área de clientes), `invariantes.md` (busca na agregação; classe
  "anota" dos escritores), `apps/api/CLAUDE.md` (lista do `ocupacao.gate`), comentário do `ClienteResumo` no contrato, `glossario.md` (**Falta**), `deploy.md` (linha da 0043: migration aditiva, api antes do
  painel), `roadmap.md` (#155 com a 2ª fatia).

## Ordem de execução

contracts (+ build) → api (migration, serviço, SQL, rotas, testes, gates) → conferir o SQL no banco de dev → aplicar
a migration no dev + `prisma generate` → painel → docs → typecheck/lint/test.

## Riscos / rollback

- Rollback: a coluna é aditiva e nula; reverter o código deixa `faltaEm` órfão e inofensivo. Ordem de deploy: api
  (com a migration) antes do painel (painel novo contra api velha: o botão dá 404 e a busca 404 — erro na tela, nada
  grava).
- R1–R5 da spec.

## Desvios na implementação

- **A4:** o `cancelavelNoPainel` ficou como estava (ele também serve à folha de conflitos de expediente, 0017). O
  relógio do aparelho entra só no detalhe da reserva: `comecouNoPainel` decide o "Marcar falta" e esconde o "Cancelar".
- **C4:** na agenda, o selo "Falta" é **cinza** (`bg-gray-200`), não âmbar: no cartão o âmbar já é do "Contestado", que
  continua. No detalhe do cliente e no "Faltou" do detalhe da reserva, âmbar, como planejado.
- **T-A10:** só o tenant `demo` tem reservas no banco de dev; o SQL real bateu (3 clientes, 27 reservas iguais à
  contagem direta, `%%` e `_a` literais, busca por nome e por telefone). O isolamento entre tenants fica provado pelos
  testes (valores do `Prisma.Sql`) e pelo `clientes.gate`.

## Ajustes do teste do Augusto (2026-11-10)

- **Falta também na área de clientes:** cada reserva do detalhe do cliente tem "Marcar falta"/"Desfazer falta", com a
  mesma regra do detalhe da Agenda (`confirmada` e `comecouNoPainel`) e a mesma mutação (`useReservaMutations().falta`,
  que refaz a Agenda e os clientes pelo prefixo). Nenhuma mudança na api: a rota `PUT /reservas/:id/falta` já servia.
- **Telefone formatado:** `formatarTelefone` no `@aurea/ui` (`whatsapp.ts`) — `+55 (21) 99999-0000` ou `+55 (21)
  3333-4444`. Só para o código 55 (um português de 12 dígitos sairia `+35 (19)…`); outro país volta como veio. Só
  exibição: o banco e o link `wa.me` seguem no E.164. Aplicado na lista de clientes, no detalhe do cliente, no detalhe
  da reserva e no editor do `BotaoWhatsApp`.
- **Um só botão de WhatsApp:** o detalhe do cliente deixou o link próprio e passou a usar o `BotaoWhatsApp` da Agenda
  (número à esquerda, botão "WhatsApp" à direita, editor com mensagem sugerida). Sem reserva em foco, a sugestão é a
  saudação (`mensagensDoCliente`: primeiro nome + estabelecimento — a mesma exposição mínima da 0016).
