# invariantes-guard — [0048] Juntar e separar clientes (planejamento)

- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta (código ainda não escrito), contra o código em `staging` (7fdb9e0).
- Data: 2026-11-12.
- Mandato: provar que as 3 invariantes **não** estão garantidas pelo plano.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** (nenhum cenário de vazamento ENTRE tenants; um cenário de alcance indevido DENTRO do tenant — G1) |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO** (nada público; rotas só privadas) |
| **Geral** | **GO com ajustes** — G1 obrigatório antes de implementar; G2–G8 baixos (Riscos aceitos ou ajuste na implementação) |

## Tentativas de falsificação que NÃO se sustentaram (por que a garantia vale)

- **Tenant pelo corpo/URL.** As rotas novas entram depois de `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento"))` (`apps/api/src/modules/agendamento/routes.ts:128-132`); `withTenant` resolve pelo
  `req.user.tenantId` quando há sessão (`shared/http/middlewares/withTenant.ts:18-20`). O plano usa só
  `req.tenant!.id` (plan D9). Chaves vão no corpo e só restringem.
- **LEFT JOIN cruzando tenant.** O `v."tenantId" = ${tenantId}` fica no `ON` (plan D4, linhas 63-66) e o índice único
  (`tenantId`, `chaveTipo`, `chaveValor`) garante no máximo um vínculo por reserva — um vínculo de outro tenant com o
  mesmo e-mail nunca casa; colocar no `WHERE` viraria inner join, mas o plano não faz isso e o gate (D11) trava o `ON`.
  Reserva e item continuam presos ao tenant dentro do CTE (`consultaClientes.ts:152-154`). `tenantId` `undefined` no
  `Prisma.sql` vira parâmetro `NULL` ⇒ nada casa (falha fechada).
- **Detalhe por chave juntada não resolvida.** Com o filtro da chave fora do CTE sobre `"grupoValor"` (plan D4 l.74), uma
  chave de contato não resolvida casa só reservas não juntadas dela ⇒ vazio ⇒ `404`. Falha fechada.
- **Juntar chave de outro tenant.** `resolverPrincipal` lê o vínculo com `tenantId`; a existência usa o predicado da 0042
  com `tenantId` na reserva e no item (como `EliminarClienteService.ts:124-135`) ⇒ `404` sem escrita (plan D7, A6).
- **Escalada de poder da eliminação.** Só se junta B que já é cliente do tenant; eliminar o grupo apaga cadastro/sessões
  /código **por e-mail e `tenantId`** (`EliminarClienteService.ts:218-223`) — o dono já podia eliminar B sozinho hoje.
  Não há poder novo.
- **Trava.** `comTrava` ordena e deduplica as chaves (`shared/infra/contadores/comTrava.ts:57`) ⇒ sem deadlock ao travar
  `[p, q]`; a chave Redis leva `tenantId` + sha256, nunca o e-mail (`anotacoes/travaCliente.ts:19-24`). Reconfirmar a
  principal dentro da trava fecha as corridas juntar×juntar, juntar×nota, juntar×eliminar.
- **Entitlement / papel.** `ensurePapel("owner")` antes do parse, como `/clientes/eliminar` (`routes.ts:561`); o papel vem
  da linha do banco (`ensurePapel.ts`). Teste HTTP 401/402/403 previsto (A8).
- **CSRF.** `POST` com cookie sem `x-aurea-cliente` ⇒ `403` global (`exigeCabecalhoProprio.ts:30-35`); C13 cobre.
- **Público/notificação/admin/worker.** Nenhum leitor de `AnotacaoCliente`/`consultaClientes` fora da área (grep em `src`);
  não há caminho de exclusão de tenant que precise listar a tabela nova; a única escrita do admin em tabela de módulo é
  `sessaoConsumidor.deleteMany` (`specs/system/invariantes.md:36-40`). Nenhuma rota no `agendar`.
- **LGPD 0041 × vínculos.** Aceitável: o vínculo guarda só e-mails/telefones que já estão nas reservas que a 0041
  **mantém** ("as reservas ficam", `invariantes.md:32-35`) e tem a mesma base da `AnotacaoCliente`, que a 0041 também não
  apaga (`prisma/schema.prisma:302-304`). A eliminação a pedido (0046) apaga os vínculos (plan D8). A única outra
  anonimização de reserva é a própria eliminação (`EliminarClienteService.ts:190-193`; grep de `anonimizadaEm`), que
  resolve a principal ⇒ não sobra vínculo órfão. **Condição:** registrar essa justificativa no comentário do modelo e
  no `invariantes.md` (já previsto em D1 docs).

## Achados

### G1 — `undefined`/vazio no VALOR da chave do vínculo alcança o tenant inteiro — **MÉDIA (ajuste obrigatório)**
O plano exige `tenantId` não vazio em `grupoDoCliente` (plan D3) e "valida não vazios" só no `JuntarClientesService`
(D7 passo 1). `SepararContatoService`, `apagarVinculosDoGrupo`, `contatosJuntados` e o `updateMany` do juntar montam
`principalTipo/principalValor` e `chaveTipo/chaveValor` sem regra equivalente. As colunas `principal*` não existem no
`chaveParaColunas` (`consultaClientes.ts:203-210`), então o implementador vai escrever um mapeamento novo — e um
`principalValor: undefined` faz o Prisma **descartar o filtro**:
- `contatosJuntados({ tenantId, principalTipo: "email", principalValor: undefined })` ⇒ lista vínculos de **outros
  clientes do tenant** como contatos do grupo ⇒ `chavesDoGrupo` os inclui ⇒ a eliminação (D8) **anonimiza reservas e
  apaga cadastros de pessoas que não pediram** (dano irreversível, LGPD).
- `apagarVinculosDoGrupo`/`deleteMany` do separar ⇒ apaga todos os vínculos daquele tipo no tenant; o `updateMany` do
  juntar ⇒ move todos para `p`.
O próprio código já trata o mesmo risco no lado das notas (`apagarAnotacoesDoCliente.ts:121-123`,
`EliminarClienteService.ts:93-96`). **Ajuste:** um helper único em `grupoDoCliente.ts` (`colunasDaChave`/
`colunasDoPrincipal`) que lança com valor vazio, usado em TODO `where`/`data` de `vinculoCliente`; `juncao.gate` (c)
exige que `principalValor`/`chaveValor` só venham desse helper; teste com valor `undefined` e `""` lançando antes do
mock ser chamado. `gruposDasPrincipais`/`whereDoGrupo` com lista vazia retornam vazio sem consultar.

### G2 — gate da junção sem o grafo a partir do público/notificações/admin — BAIXA
O `anotacoes.gate` trava também a alcançabilidade a partir do público, das notificações e do admin
(`invariantes.md:95-97`); o `juncao.gate` (plan D11 b) só lista importadores. Transitivamente fechado hoje, mas pedir o
mesmo teste de grafo é barato.

### G3 — igualdade `p == q` e erro do banco no log — BAIXA
Se a comparação for por referência (não por `chaveDoMapa`), juntar A com A passa e o `create` viola o `CHECK`; a falha
cai no genérico `console.error(err)` (`shared/http/errorHandler.ts:64-65`), e o erro do Postgres de `CHECK` traz
"Failing row contains (…)" com o e-mail. Mesma via para um `P2002` sob corrida. **Ajuste:** comparar por `chaveDoMapa`
(C4 já testa "o mesmo cliente ⇒ 409") e mapear `P2002`/violação do `CHECK` para `409 CLIENTES_JA_JUNTOS` sem logar o erro cru.

### G4 — spread de `whereDoGrupo` (`{ OR }`) sobrescreve um `OR` existente — BAIXA
Os `where` de hoje não têm `OR` (`ConsultarClienteService.ts:53-60`, `CriarAnotacaoClienteService.ts:51-58`,
`EliminarClienteService.ts:124-139`), mas o `tenantId` continua fora; preferir `AND: [whereDoGrupo(chaves)]` para um `OR`
futuro não ser engolido em silêncio.

### G5 — colisão de nome "vínculo" — BAIXA
Já existem `VinculoTipo`/`VinculoLido` em `services/tipos/`. O gate deve casar `vinculoCliente` e
`agendamento_vinculos_cliente`, nunca `/vinculo/i`, ou dá falso positivo/negativo.

### G6 — eliminação a pedido de um CONTATO elimina o principal — BAIXA (produto/LGPD, R1)
Abrir B resolve para o grupo de A; "Eliminar" apaga A também (P6). O modal lista os contatos (C11); recomendar no texto
"Para eliminar só um contato, separe-o antes". Não é furo de invariante.

### G7 — quadro de notas da reserva lê reserva sem filtro de status — BAIXA (informativo)
`ResumoAnotacoesReservaService.ts:25-27` não filtra status; com o grupo, um hold com e-mail de um contato passa a mostrar
as notas do grupo inteiro. Dentro do tenant e da equipe; aceitável.

### G8 — `v."chaveTipo"::text = CASE…` impede o índice — BAIXA (R3)
Converter o `CASE` para `::"TipoChaveCliente"` em vez de converter a coluna.

## Logs
Plano: `[juncao-cliente] tenant=… contatos=N`, sem chave (D7) e travado pelo gate (D11 e). Única via residual: G3.
