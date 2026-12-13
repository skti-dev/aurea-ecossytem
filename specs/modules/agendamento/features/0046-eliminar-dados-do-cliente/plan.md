# Plano — [0046] Área de clientes — eliminar os dados de um cliente a pedido dele

## Design técnico

### D1. Dado

`schema.prisma`:

- `Reserva` ganha `anonimizadaEm DateTime?` (com docstring: "0046: quando os dados do cliente foram eliminados a
  pedido dele; nome, telefone e e-mail ficam nulos para sempre"). Sem índice (só é lida junto da reserva).
- Modelo novo, append-only:

```prisma
/// Registro de uma eliminação de dados de cliente (agendamento/0046, P4). APPEND-ONLY no banco (trigger da migration
/// `*_0046_eliminacao_cliente`, travado por `core/trilhasAppendOnly.gate.spec.ts`). NUNCA guarda dado do cliente —
/// nem nome, nem e-mail, nem telefone, nem hash da chave: só que houve uma eliminação, quem fez e as contagens.
model EliminacaoCliente {
  id              String   @id @default(uuid())
  tenantId        String
  /// `User.id` do dono que eliminou (coluna solta, como `AnotacaoCliente.autorId`).
  autorId         String
  reservas        Int
  pagamentos      Int
  anotacoes       Int
  cadastroApagado Boolean
  criadaEm        DateTime @default(now())

  @@index([tenantId])
  @@map("agendamento_eliminacoes_cliente")
}
```

- `PagamentoReserva.consumidorNome/Telefone/Email` **continuam obrigatórios**; anonimizar grava `""` (texto vazio) e
  `consumidorId = NULL`. Tornar nulos mexeria em todo leitor tipado como `string` (reembolso, renderização, confirmação)
  por um ganho nulo. Os leitores que **mostram** o nome (`ListarPagamentosService` e o histórico do painel) passam a
  mapear `""` para `null` (o contrato `PagamentoItem.consumidorNome` já é nulável; o painel cai em "Cliente"). O e-mail
  de reembolso já descarta destino vazio (`ProcessarNotificacaoService`: `if (!render.destino) return "sem_destino"` —
  `""` é falso) — um teste prova.

Migration `<timestamp>_0046_eliminacao_cliente` (escrita à mão, conferida com `prisma migrate diff` vazio):
`ALTER TABLE agendamento_reservas ADD COLUMN "anonimizadaEm" TIMESTAMP(3)`; `CREATE TABLE
agendamento_eliminacoes_cliente` + índice; função **nova** `agendamento_recusa_alteracao_eliminacao()` (o G2 do
`trilhasAppendOnly.gate` proíbe mencionar a função da 0034 em migrations posteriores) e os dois triggers (`BEFORE UPDATE
OR DELETE … FOR EACH ROW` e `BEFORE TRUNCATE … FOR EACH STATEMENT`). Rollback: o código antigo ignora a coluna e a
tabela.

### D2. Contrato

`packages/contracts/src/modules/agendamento/index.ts`, junto da área de clientes:

```ts
export const CONFIRMACAO_ELIMINAR_CLIENTE = "ELIMINAR" as const;
export const EliminarClienteInput = z
  .object({ chave: ChaveCliente, confirmacao: z.literal(CONFIRMACAO_ELIMINAR_CLIENTE) })
  .strict();
export const MotivoBloqueioEliminacao = z.enum([
  "reserva_futura", "pagamento_em_andamento", "devolucao_pendente", "contestacao_aberta"
]);
/** Corpo do `409 ELIMINACAO_COM_PENDENCIAS` (o envelope de erro + os motivos, sem nada da pessoa). */
export const EliminacaoBloqueada = z.object({
  status: z.literal("error"), message: z.string(), code: z.literal("ELIMINACAO_COM_PENDENCIAS"),
  motivos: z.array(MotivoBloqueioEliminacao).min(1)
});
```

`ReservaPainel` ganha `clienteRemovido: z.boolean().optional()` (opcional: tolera api antiga; o painel lê `=== true`).
`ReservaPublica` não muda (já tem `consumidor` nulável).

### D3. Serviço — `services/eliminacao/EliminarClienteService.ts`

Pasta nova (fora de `services/clientes/`, cuja lista o `clientes.gate` fecha, e fora de `services/anotacoes/`).
`@injectable`, um `execute({ tenantId, autorId, chave }): Promise<ResultadoEliminacao>` onde
`ResultadoEliminacao = { resultado: "eliminado" } | { resultado: "bloqueado"; motivos: MotivoBloqueioEliminacao[] }`.
Dependências: `PrismaClient`, `Relogio`, `EscritorPagamentoReserva`.

Passos, **todos dentro de um `prisma.$transaction(async (tx) => …)`** (D3 da spec):

1. **Existe?** `tx.reserva.findFirst({ where: { tenantId, status: { in: ["confirmada","cancelada"] }, consumidorNome: {
   not: null }, consumidorTelefone: { not: null }, itens: { some: { tenantId } }, ...whereDaChave(chave) }, select: {
   id } })` — o predicado do detalhe da 0042 (o mesmo do `CriarAnotacaoClienteService`). Não ⇒ `AppError("Cliente não
   encontrado.", 404, "CLIENTE_NAO_ENCONTRADO")` (C15, e outro tenant).
2. **Reservas do cliente:** `tx.reserva.findMany({ where: { tenantId, ...whereDaChave(chave) }, select: { id, status,
   itens: { where: { tenantId }, select: { id, fim, escolhas } } } })`. (`whereDaChave` de `clientes/consultaClientes.ts`:
   e-mail ⇒ `consumidorEmail = X`; telefone ⇒ `consumidorEmail = null AND consumidorTelefone = X`.)
3. **Pagamentos do cliente:** `tx.pagamentoReserva.findMany({ where: { tenantId, OR: [{ reservaId: { in: idsReservas } },
   …(chave.tipo === "email" ? [{ consumidorEmail: chave.email }] : [])] }, select: { id, status } })` — o segundo
   ramo pega os pagamentos de holds nunca confirmados (o dado mora só no pagamento, schema :1091). O e-mail do pagamento é
   gravado normalizado (conferir no `IniciarPagamentoService`; se não for, `mode: "insensitive"`).
4. **Pendências (P2)**, montadas numa lista ordenada e sem repetição:
   - `reserva_futura`: alguma reserva `confirmada` com item de `fim > agora` (C5);
   - `pagamento_em_andamento`: algum pagamento `em_andamento`, **ou** `tx.sessaoPagamento.count({ where: { tenantId,
     pagamentoId: { in }, status: { in: ["criando","aberta","processando"] } } }) > 0`;
   - `devolucao_pendente`: `sessaoPagamento.count({ … OR: [{ status: "reembolso_pendente" }, { status: "reembolso_falhou",
     NOT: { reembolsoFalha: "contestacao_perdida" } }] }) > 0` — o mesmo `where` do `PendenciasPagamentoService.ts:28-32`
     (A1 da crítica: `contestacao_perdida` é estado final e bloquearia para sempre);
   - `contestacao_aberta`: `tx.contestacaoPagamento.count({ where: { tenantId, sessao: { tenantId, pagamentoId: { in }
     }, situacao: { in: ["consulta","aberta"] } } }) > 0`.
   Lista não vazia ⇒ devolve `{ resultado: "bloqueado", motivos }` **sem escrever nada** (a transação só leu).
   A tarifa da plataforma pendente (`tarifaPlataformaPendente`) não bloqueia: não envolve o cliente.
5. **Anonimizar reservas:** `tx.reserva.updateMany({ where: { tenantId, id: { in: idsReservas } }, data: {
   consumidorNome: null, consumidorTelefone: null, consumidorEmail: null, anonimizadaEm: agora } })`.
6. **Observações nos itens:** para cada item cujo `lerEscolhas(escolhas)` tem alguma opção com `observacao`,
   `tx.reservaServico.updateMany({ where: { id: item.id, tenantId }, data: { escolhas: semObservacoes(escolhas) } })`.
   `semObservacoes` é pura (no mesmo arquivo, exportada e testada): devolve o mesmo JSON sem a chave `observacao` em
   cada opção.
7. **Pagamentos:** `escritor.anonimizarConsumidor(tx, { tenantId, pagamentoIds })` (D4).
8. **Anotações:** `apagarAnotacoesDoCliente(tx, tenantId, chave)` (D5) → contagem.
9. **Cadastro (só chave e-mail):** `tx.codigoAcessoConsumidor.deleteMany({ where: { tenantId, email } })`,
   `tx.sessaoConsumidor.deleteMany({ where: { tenantId, consumidor: { tenantId, email } } })`,
   `tx.consumidor.deleteMany({ where: { tenantId, email } })` → `cadastroApagado = count > 0`.
10. **Registro:** `tx.eliminacaoCliente.create({ data: { tenantId, autorId, reservas, pagamentos, anotacoes,
    cadastroApagado } })` — campo a campo, sem spread.
11. Devolve `{ resultado: "eliminado" }`. Log `info` só com `tenantId` e contagens (nunca a chave).

Corrida (R4 da spec): a transação é `READ COMMITTED`; uma reserva confirmada depois do passo 2 não entra (registro novo).
Uma contestação aberta pelo webhook depois do passo 4 encontra o pagamento anonimizado e segue normal (não precisa de
dado do cliente). Aceito.

### D4. `EscritorPagamentoReserva.anonimizarConsumidor`

```ts
/** 0046: apaga os dados do cliente dos pagamentos (a pedido dele). Recebe a `tx` do chamador: a eliminação é uma
 *  transação só. Não muda status, valores, sessões nem contestações. */
async anonimizarConsumidor(tx: Tx, d: { tenantId: string; pagamentoIds: string[] }): Promise<number> {
  if (!d.tenantId) throw new Error("tenantId obrigatório");
  if (d.pagamentoIds.length === 0) return 0;
  const r = await tx.pagamentoReserva.updateMany({
    where: { tenantId: d.tenantId, id: { in: d.pagamentoIds } },
    data: { consumidorNome: "", consumidorTelefone: "", consumidorEmail: "", consumidorId: null }
  });
  return r.count;
}
```

Primeiro método público do Escritor que recebe `tx` (precedente: `RevogarSessoesConsumidorDoTenantService.revogar(db,
tenantId)`). Não escreve `reserva`, então o G2 do `ocupacao.gate` (métodos que ocupam) não muda. O
`pagamentoWriters.gate` não muda (o arquivo continua o único escritor).

### D5. Anotações — `services/anotacoes/apagarAnotacoesDoCliente.ts`

Função (não serviço): `apagarAnotacoesDoCliente(tx: Prisma.TransactionClient, tenantId, chave): Promise<number>` —
`tx.anotacaoCliente.deleteMany({ where: { tenantId, ...chaveParaColunas(chave) } })`, recusa `tenantId` vazio. Mora na
pasta das anotações (a regra "só esta pasta toca a tabela" continua verdadeira) e passa pelo (d) do gate.

### D6. Rota (`routes.ts`, bloco da área de clientes)

```ts
// Eliminar os dados do cliente (0046, R1 da 0041): só o DONO (P3). A chave no corpo (nunca na URL), a confirmação
// digitada no contrato. 204 sem corpo; 409 com os motivos (nada da pessoa).
agendamentoRoutes.post("/clientes/eliminar", ensurePapel("owner"), async (req, res) => {
  const { chave } = EliminarClienteInput.parse(req.body);
  const out = await container.resolve(EliminarClienteService)
    .execute({ tenantId: req.tenant!.id, autorId: req.user!.id, chave });
  if (out.resultado === "bloqueado") {
    return res.status(409).json(EliminacaoBloqueada.parse({ status: "error", code: "ELIMINACAO_COM_PENDENCIAS",
      message: "Este cliente tem pendências. Resolva-as antes de eliminar os dados.", motivos: out.motivos }));
  }
  res.status(204).end();
});
```

O `router.use` do módulo já põe `ensureAuthenticated` → `withTenant` → `ensureEntitlement("agendamento")` antes; o
`ensurePapel` vem antes do parse (não-dono ⇒ `403` sem ler o corpo). O `exigeCabecalhoProprio` (core/0034) já cobre.

### D7. `montarReservaPainel`

`clienteRemovido: r.anonimizadaEm != null` (P-M4: `!=`, para mocks e fakes sem o campo) (o `consumidor` já sai `null` sem nome/telefone — `:73-80`). Conferir que os
`select`/`include` que alimentam `montarReservaPainel` trazem `anonimizadaEm` (se algum `select` explícito existir,
incluir o campo).

### D8. Gates

- **`ocupacao.gate.spec.ts`** — 4ª classe **"anonimiza"**: `ANONIMIZA = [services/eliminacao/EliminarClienteService.ts]`,
  `CAMPOS_ANONIMIZA_RESERVA = ["consumidorNome","consumidorTelefone","consumidorEmail","anonimizadaEm"]`,
  `CAMPOS_ANONIMIZA_ITENS = ["escolhas"]`. G1 passa a esperar `OCUPA ∪ LIBERA ∪ ANOTA ∪ ANONIMIZA`. **G2e:** sem SQL
  cru, `!ocupaAgenda`, ao menos uma escrita, só `updateMany`, todo `data` literal e com chaves dentro da lista do modelo
  (`.reserva.` ⇒ reserva; `.reservaServico.` ⇒ itens), todo `where` com `tenantId`. Fixtures que reprovam: `status` no
  `data`, `data` como variável, `itens: { create }`, `expiraEm`, SQL cru, `update` por id. Cabeçalho e `CLAUDE.md` da api
  atualizados (quatro classes).
- **`anotacoes.gate.spec.ts`** — (a) a lista da pasta ganha `apagarAnotacoesDoCliente.ts`; (b) os importadores de fora
  passam a ser exatamente `routes.ts` **e** `services/eliminacao/EliminarClienteService.ts`; e um item novo: o único
  importador do `EliminarClienteService` é `routes.ts` (senão o (c) seria contornável por um importador do serviço novo).
  Fixture: um `publicRoutes` plantado que importa o `EliminarClienteService` reprova.
- **`trilhasAppendOnly.gate.spec.ts`** — generalizado para uma lista `{ sufixo, tabelas, funcao }`:
  `{ "_0034_trilhas_append_only", [auditoria_admin, historico_nome_estabelecimento], aurea_recusa_alteracao_append_only }`
  e `{ "_0046_eliminacao_cliente", [agendamento_eliminacoes_cliente], agendamento_recusa_alteracao_eliminacao }`; G1 e G2
  por entrada (G2 varre as migrations posteriores à da entrada; `DROP TABLE`/`RENAME` cobrem a tabela nova).
- **Gate novo `eliminacao.gate.spec.ts`** (`modules/agendamento/`): (i) só `routes.ts` importa `services/eliminacao/`;
  (ii) só `EliminarClienteService.ts` **escreve** `eliminacaoCliente` (create) e ninguém faz `update`/`delete`/`upsert` nele, nem SQL cru com a tabela, em `src`/`scripts`/seed; (iii) a rota
  `POST /clientes/eliminar` tem `ensurePapel("owner")` (texto do `routes.ts`); (iv) o `create` do registro não tem chaves
  fora de `{ tenantId, autorId, reservas, pagamentos, anotacoes, cadastroApagado }` (nenhum dado da pessoa); (v) o serviço
  não loga a `chave`/`email`/`telefone`. Fixtures que reprovam.
- **`clientes.gate`**, **`pagamentoWriters.gate`**, **`publicRoutes.gate`**, **`revogarSessoes.gate`**, **`cobranca.gate`**:
  não mudam (rodar para provar).

### D9. Painel

- `lib/api/agendamento.ts`: `eliminarCliente(chave) => api.post(\`${base}/clientes/eliminar\`, { chave, confirmacao:
  CONFIRMACAO_ELIMINAR_CLIENTE }).then(() => undefined)`.
- `lib/eliminacaoCliente.ts` (+ `.spec.ts`): `confirmacaoValida(texto)` (exatamente `ELIMINAR`, após `trim`; sem
  mudar a caixa — o dono digita o que vê), `motivosDoErro(e)` (lê `response.data` por `EliminacaoBloqueada.safeParse`;
  falha ⇒ `null`), `textoDoMotivo(m)` (lista fechada, linguagem leiga):
  - `reserva_futura` → "Tem reservas futuras. Cancele-as na agenda antes."
  - `pagamento_em_andamento` → "Tem um pagamento online em andamento. Espere ele terminar."
  - `devolucao_pendente` → "Tem uma devolução de pagamento pendente. Resolva-a em Pagamentos antes."
  - `contestacao_aberta` → "Tem uma contestação de pagamento em aberto. Espere ela ser encerrada."
- `hooks/useClientes.ts`: `useEliminarCliente()` — `onSuccess` invalida `["agendamento","reservas"]` (agenda + todas as
  consultas de clientes) e `["agendamento","anotacoes"]`.
- `components/EliminarClienteModal.tsx` (no molde do `ConfirmarAlteracoesModal`, `BottomSheet` + `Button` do
  `@aurea/ui`): texto da C2 com o nome, o aviso do Stripe (R1 da spec), campo "Digite ELIMINAR para confirmar"
  (`autoComplete="off"`), motivos do `409` em lista, **Cancelar** e **Eliminar** (`perigo`, desabilitado sem
  `confirmacaoValida` ou durante o envio), ações à direita. Erro que não é `409` ⇒ `mensagemErro` no modal.
- `ClienteDetalheSheet.tsx`: prop nova `onEliminado`; `dono = useAuth().user?.role === "owner"`; só para o dono, um
  rodapé com **"Eliminar dados do cliente"** (destrutivo, à direita) que abre o modal; sucesso ⇒ `toast.sucesso("Dados
  do cliente eliminados.")` e `onEliminado()`.
- `ClientesPage.tsx`: `onEliminado={() => setAberto(false)}` — mantém `selecionado` para a animação de saída (P-M3).
- Agenda: `ReservaDetalheSheet.tsx` título `reserva.clienteRemovido ? "Cliente removido" : (consumidor?.nome ??
  "Reserva")` e uma linha "Os dados deste cliente foram eliminados a pedido dele." (o quadro de anotações já some com
  `consumidor` nulo); `AgendaPage.tsx:174` título do evento "Cliente removido"; `ConflitosExpedienteSheet.tsx:70,169`
  não chama a reserva anonimizada de "provisória" (usa a flag).

### D10. agendar

Nada. O link do e-mail de uma reserva anonimizada mostra a reserva sem "Em nome de" (`ReservaTokenPage.tsx:180` já trata
`consumidor` nulo; `montarReservaPublica.ts:74-81`). "Minhas reservas" já não a lista (filtra por `consumidorEmail`).

### D11. Ajustes da crítica e do guard (aplicados; prevalecem sobre o texto acima onde divergirem)

**api**
- **G1 (guard).** `EliminarClienteService.execute` recusa `tenantId`/`autorId` vazios (`""`, `undefined`, `null`) **antes**
  de abrir a transação (lança, nada é chamado) — `it.each`. Idem `apagarAnotacoesDoCliente` e `anonimizarConsumidor`.
- **G2 (guard).** Os três `deleteMany` do cadastro ficam dentro de `if (chave.tipo === "email")` com a variável `email`
  conferida não vazia; o ramo `OR` do pagamento idem. Os testes conferem **cada** `where` com `toEqual` exato e, para
  chave de telefone, zero chamadas a `consumidor`/`sessaoConsumidor`/`codigoAcessoConsumidor`.
- **G3 (guard).** No `eliminacao.gate`: os únicos arquivos que chamam `anonimizarConsumidor` são o próprio Escritor e o
  `EliminarClienteService` (fixture plantada reprova).
- **G4 (guard).** O item (iii) do `eliminacao.gate` casa a declaração exata `agendamentoRoutes.post("/clientes/eliminar",
  ensurePapel("owner"),`, uma vez, depois do `agendamentoRoutes.use(`; HTTP: não-dono ⇒ 403 e o serviço não é chamado.
- **G5 (guard).** O `eliminacao.gate` varre `src`, `scripts` e o seed, tem a prova transitiva a partir de
  `publicRoutes.ts`, `services/notificacoes/` e `core/admin/routes.ts`, e proíbe `import(`/`require(` de qualquer caminho
  com `eliminacao/`. O (e) do `anotacoes.gate` passa a casar `anotacoes/` (não só `services/anotacoes`), para pegar
  `import("../anotacoes/…")` de pasta irmã.
- **A1.** `devolucao_pendente` com o `where` do `PendenciasPagamentoService` (já no passo 4).
- **M1.** `semObservacoes(raw: unknown): { json: unknown; mudou: boolean }` percorre o JSON **cru** (arrays e objetos,
  sem validar) e remove toda chave `observacao`; o item só é reescrito quando `mudou`. Testes: observação inválida
  (quebra de linha, longa), JSON fora do formato com `observacao`, nomes e preços intactos.
- **M2.** Trava curta por cliente: `comTrava` (`shared/infra/contadores/comTrava.ts`) com a chave
  `agendamento:cliente:<tenantId>:<sha256(tipo:valor)>` (nunca a chave em claro no Redis), tomada pelo
  `EliminarClienteService` em volta da transação e pelo `CriarAnotacaoClienteService` em volta da conferência + criação.
  Contenção ⇒ `409 CLIENTE_EM_ALTERACAO` ("Este cliente está sendo alterado. Tente de novo."). A função da chave fica
  num arquivo só, `services/anotacoes/travaCliente.ts` (entra na lista (a) do `anotacoes.gate`); o
  `EliminarClienteService` já é importador permitido da pasta (D8), e o `eliminacao.gate` (i) continua com `routes.ts`
  como único importador de `services/eliminacao/`.
  Conferir o comportamento do `comTrava` com Redis fora (segue o padrão da 0033).
- **M3.** `prisma.$transaction(fn, { timeout: 15_000, maxWait: 5_000 })`; teste com 600 itens no fake.
- **M4.** `nomeOuNulo(s: string | null | undefined): string | null` (aparado vazio ⇒ `null`) em
  `ListarPagamentosService` e `PendenciasPagamentoService`, com teste.
- **B1.** Texto do motivo `reserva_futura`: "Tem reservas futuras ou em andamento. Cancele as futuras na agenda ou espere
  terminarem."
- **B3.** O passo 6 visita também os itens das reservas dos pagamentos achados pelo ramo do e-mail (por `{ tenantId,
  reservaId in }`), e o passo 5 **não** as inclui (não têm dado na reserva).
- **B4 / D10.** O token da reserva não muda: o link do e-mail antigo abre a reserva sem "Em nome de" — sem dado da pessoa.
- **B5.** Fakes (`bancoOcupacaoFake`, `prismaReservasFake`) e fixtures de `Reserva` ganham `anonimizadaEm: null`.

**painel**
- **P-A1.** `ClienteDetalheSheet` devolve um fragmento: `<BottomSheet …/>` e, **irmão** dele, `<EliminarClienteModal/>`
  (o `BottomSheet` não usa portal e tem `transform`).
- **P-M2.** Modal com `fecharAoTocarFora={false}` e `onFechar` ignorado durante o envio.
- **P-M3.** `useEliminarCliente.onSuccess(chave)`: `removeQueries` do detalhe (`[...CLIENTES_KEY,"detalhe",tipo,valor]`)
  e das anotações daquele cliente, depois `invalidateQueries` de `["agendamento","reservas"]` e `["agendamento",
  "anotacoes"]`.
- **P-M5.** `||` em vez de `??` no nome do pagamento (`PagamentosPage.tsx:124`, `pagamentoOnline.ts:410,420`); nos
  pagamentos o nome vazio cai em "Cliente", como hoje.
- **P-B6.** Gatilho `variant="outline" className="border-red-200 text-red-600 hover:bg-red-50"`; confirmar `className="bg-red-600
  text-white hover:bg-red-700 hover:text-white"`.
- **P-B7.** `ConflitosExpedienteSheet` fica fora (só vê itens futuros).
- **P-B8.** `rodape={dono ? … : undefined}`.

**Riscos aceitos (abaixo de média, regra do congelamento):** reagendar uma reserva passada para o futuro em corrida
com a eliminação (B2); `session_replication_role` desliga triggers e não está no G2 do gate; um `500` pode logar o
e-mail num erro do Prisma; `anonimizadaEm` e `criadaEm` do registro com o mesmo instante (ligam as linhas, sem dado
pessoal); e-mails antigos de pagamento com caixa diferente (a normalização existe desde a 0024/0029); sem rate-limit
privado na rota (só dono, confirmação digitada); o `400` do zod devolve só a entrada de quem chamou.

## Mudanças no contrato (@aurea/contracts)

`CONFIRMACAO_ELIMINAR_CLIENTE`, `EliminarClienteInput`, `MotivoBloqueioEliminacao`, `EliminacaoBloqueada`;
`ReservaPainel.clienteRemovido` (opcional). Testes do contrato: estrito (campo a mais ⇒ falha), confirmação só
`"ELIMINAR"` (minúsculo ⇒ falha), chave inválida ⇒ falha, motivos fora da lista ⇒ falha.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só de `req.tenant` (`withTenant`, do usuário). Toda leitura e escrita com `tenantId` no `where`, também nas relações (itens, sessões e contestações por `sessao: { tenantId }`, sessões do consumidor por `consumidor: { tenantId }`); escritas só `updateMany`/`deleteMany`/`create`; a chave do corpo só restringe dentro do tenant (outro tenant ⇒ 404, passo 1). Os ids usados nas escritas saem de leituras já filtradas por tenant, e a escrita repete o `tenantId`. `apagarAnotacoesDoCliente` e `anonimizarConsumidor` recusam `tenantId` vazio. | D3, D4, D5; precedentes `CriarAnotacaoClienteService`, `ExcluirContaConsumidorService:39-43`; teste "tenant B com a mesma chave não muda" |
| Entitlement | Rota sob o `router.use` do módulo (`ensureAuthenticated` → `withTenant` → `ensureEntitlement("agendamento")`) + `ensurePapel("owner")`. Não é recurso de plano. Vencida ⇒ `402` (R2). | `routes.ts` (bloco da área de clientes); teste HTTP 402 e 403 |
| Superfície pública endurecida | Não há superfície pública nova. Só painel; o serviço só é importado pelo roteador privado (`eliminacao.gate`); nada no agendar, no admin, em notificação. Corpo zod estrito com confirmação literal; chave fora da URL; resposta sem dado; CSRF global (core/0034). | D6, D8 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Nome/telefone nulos tiram o cliente da área (lista, busca, detalhe) | ✅ | `consultaClientes.ts:125-128` (CTE exige os dois não nulos); detalhe `ConsultarClienteService` mesmo predicado |
| `whereDaChave`/`chaveParaColunas` exportados e reaproveitáveis | ✅ | `consultaClientes.ts:153-172` |
| Reserva com dados nulos não quebra o painel nem o agendar | ✅ | `montarReservaPainel.ts:73-80`, `montarReservaPublica.ts:74-81`, `ReservaDetalheSheet.tsx:121,152,163`, `ReservaTokenPage.tsx:180` |
| Notificação de reserva sem e-mail é descartada | ✅ | `ProcessarNotificacaoService.ts:156-157` (`sem_destino`); aviso ao dono trata nulo (`RenderizarAvisoEstabelecimentoService.ts:53-63`) |
| Reembolso com e-mail `""` não envia | ✅ (provar em teste) | `RenderizarNotificacaoService.ts:248-259` + `:157` (`!""`) |
| `ensurePapel("owner")` existe e dá 403 `PAPEL_INSUFICIENTE` | ✅ | `shared/http/middlewares/ensurePapel.ts:26-39`; uso `routes.ts:345` |
| O Escritor pode receber a `tx` do chamador | ✅ (método novo) | `EscritorPagamentoReserva.ts:41` (`type Tx`); precedente `RevogarSessoesConsumidorDoTenantService.ts:14` |
| Nova trilha append-only sem violar o gate da 0034 | ✅ com o gate generalizado | `trilhasAppendOnly.gate.spec.ts:23-25,64-88` (função nova) |
| `AppError` não carrega `motivos` | ✅ contornado | `errorHandler.ts:9-14`; a rota monta o 409 (D6) |
| O painel sabe o papel | ✅ | `AuthContext.tsx:158`, padrão `user?.role === "owner"` (`ReservaDetalheSheet.tsx:53`) |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` (+ teste `eliminacao.spec.ts`).

### api
- `prisma/schema.prisma`; `prisma/migrations/<ts>_0046_eliminacao_cliente/migration.sql`.
- Novo: `services/eliminacao/EliminarClienteService.ts` (+ `.spec.ts`), `services/anotacoes/apagarAnotacoesDoCliente.ts`,
  `eliminacao.gate.spec.ts`, `eliminacao.http.spec.ts`.
- Alterar: `services/pagamentos/EscritorPagamentoReserva.ts` (+ teste), `routes.ts`, `services/reservas/montarReservaPainel.ts`
  (+ selects), leitores que mostram `PagamentoReserva.consumidorNome` (`""` ⇒ `null`), `ocupacao.gate.spec.ts`,
  `anotacoes.gate.spec.ts`, `core/trilhasAppendOnly.gate.spec.ts`, `apps/api/CLAUDE.md`.

### painel
- `lib/api/agendamento.ts`, `lib/eliminacaoCliente.ts` (+ spec), `hooks/useClientes.ts`, `components/EliminarClienteModal.tsx`,
  `components/ClienteDetalheSheet.tsx`, `pages/agendamento/ClientesPage.tsx`, `components/ReservaDetalheSheet.tsx`,
  `pages/agendamento/AgendaPage.tsx`, `pages/agendamento/PagamentosPage.tsx`, `lib/pagamentoOnline.ts`.

### agendar
- Nada.

## Testes (api)

- **Serviço** (Prisma mock ou fake de transação, no estilo do `CriarAnotacaoClienteService.spec`): 404 sem reserva / outro
  tenant; cada motivo bloqueia sozinho e nada é escrito; várias pendências ⇒ todos os motivos; cancelada e passada não
  bloqueiam; `consulta` bloqueia; tarifa pendente não bloqueia; sem pendência: os `where` de toda escrita têm o `tenantId`,
  os `data` são os esperados, só itens com observação são reescritos, `semObservacoes` mantém nome e preços, pagamentos de
  hold pelo e-mail entram, chave de telefone não apaga cadastro, registro com contagens e sem chave.
- **Escritor:** `anonimizarConsumidor` com lista vazia não escreve; `tenantId` vazio lança; `where` com `tenantId`.
- **HTTP** (`eliminacao.http.spec.ts`, molde do `pagamentoPainel.http.spec.ts`): sem sessão 401; `admin`/`operador` ⇒
  403 sem ler; corpo com `confirmacao: "eliminar"`, campo a mais ou chave na query ⇒ 400; assinatura vencida ⇒ 402; 409
  com `motivos` e sem dado da pessoa; 204 sem corpo; sem `x-aurea-cliente` com cookie ⇒ 403 da core/0034.
- **Reembolso** com `consumidorEmail: ""` ⇒ `sem_destino`.
- **Gates** (D8) com fixtures.
- Postgres real (se a suíte tiver o padrão de teste de migration/trigger da 0034): o trigger recusa `UPDATE`/`DELETE` no
  registro. Se a 0034 só tem gate de texto, seguir igual.

## Ordem de execução

contracts (D2 + testes) → api (migration + schema → Escritor → anotações → serviço → rota → `montarReservaPainel` →
leitores de pagamento → gates → testes) → painel (api → lib + spec → hook → modal → detalhe → agenda) → docs.

## Riscos / rollback

- Rollback do código: a coluna e a tabela ficam, inertes. **A eliminação feita não volta** (é o ponto) — o modal diz.
- Migration manual com `migrate diff` vazio (índice com nome ≤ 63 chars: `agendamento_eliminacoes_cliente_tenantId_idx` tem 44).
- Riscos da spec (R1–R5) inalterados.
