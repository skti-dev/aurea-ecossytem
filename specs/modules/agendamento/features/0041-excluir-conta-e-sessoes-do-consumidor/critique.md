# Crítica adversarial — [0041] Excluir a conta do consumidor e apagar as sessões na suspensão

- **Veredito:** **GO com ajustes**
- **Confiança:** alta
- **Escopo lido:** `spec.md`, `plan.md`, `tasks.md`; `specs/system/context-map.md`, `invariantes.md`; o código
  citado em api (`publicRoutes.ts`, `publicRoutes.gate.spec.ts`, `http/comSessaoConsumidor.ts`,
  `http/cookieConsumidor.ts`, `services/consumidor/*`, `prismaConsumidorFake.ts`, `consumidor.http.spec.ts`,
  `AlterarStatusTenantService.ts`, `RegistrarAuditoriaService.ts`, `admin.http.spec.ts`,
  `core/admin/routes.gate.spec.ts`, `container.ts`, `errorHandler.ts`, `prisma/schema.prisma`, os escritores de
  `Consumidor` em pagamentos/reservas) e em agendar (`useConsumidor.ts`, `MinhasReservasPage.tsx`,
  `AgendarPage.tsx`, `lib/sairTodos.ts`, `lib/api/agendamento.ts`, `submissoes.gate.spec.ts`,
  `minhasReservas.gate.spec.ts`, `CLAUDE.md`).
- Decisões P1–P3 não reabertas; checadas só as consequências.

Nenhuma premissa ❌ e nenhuma invariante sem garantia. Um achado **médio** (consequência não declarada de C8 na
UI); o resto é baixo e vai como risco aceito sugerido (regra do congelamento).

## Premissas conferidas (✅)

| Mandato | Resultado | Evidência |
|---|---|---|
| (a) Nenhum outro escritor recria `Consumidor` | ✅ Só o `upsert` do `entrar` cria (`EntrarConsumidorService.ts:106-111`, R6 da spec). Os outros dois escritores são `updateMany({ id, tenantId })` e atualizam zero linhas depois da exclusão: `FinalizarPagamentoService.ts:350-355` e `confirmarReservaDoHold.ts:57-66` (alcançado também por `PagarNoLocalService.ts:190-200`). Com recadastro (C9), o `consumidorId` antigo do `PagamentoReserva` (`schema.prisma:1018`, sem FK) não casa o id novo: o cadastro novo também não é tocado. C10 vale. |
| (a) Leitores de sessão/código após a exclusão | ✅ `LerSessaoConsumidorService.ts:51-99` não acha a sessão ⇒ anônimo; a renovação é `updateMany` (zero linhas). `SolicitarCodigoConsumidorService.ts:62` só testa existência. Nenhum job/cron fora do módulo toca os três modelos (grep em `src/`). |
| (a) Cascata e índices | ✅ `SessaoConsumidor` → `Consumidor` `onDelete: Cascade` (`schema.prisma:480`); `@@index([tenantId])` (`:482`) sustenta o `deleteMany({ tenantId })` da alavanca dentro da transação interativa. |
| (b) `semSessaoConsumidor` declarada depois | ✅ É `function` declarada (`publicRoutes.ts:380`), içada; e só roda em tempo de requisição. A nota do D2 é inócua. |
| (b) `clearCookieConsumidor` antes do `throw` | ✅ `express-async-errors` (`app.ts:2`) leva o `AppError` ao `errorHandler`, que só faz `res.status().json()` (`errorHandler.ts:9-14`): o `Set-Cookie` já posto sobrevive. |
| (b) Gate de rotas | ✅ As três listas a mexer existem: `ALLOWLIST_CARVE_OUT` (`publicRoutes.gate.spec.ts:47-51`), `ROTAS_COM_SESSAO` (`:64-72`), escritas com JSON (`:221-234`). A ordem portão→leitor (`:173-182`) já é exigida para toda rota com sessão. `/consumidor/excluir` não casa o filtro de "cria ocupação" (`:152-154`). |
| (c) Porta com `tx` e com `this.prisma` | ✅ `PrismaClient` é atribuível a `Prisma.TransactionClient` (este é um `Omit` daquele); `registrarNa(tx: Prisma.TransactionClient)` é o precedente (`RegistrarAuditoriaService.ts:89`). Registro por token igual a `container.ts:62`. Só `admin.http.spec.ts` resolve a alavanca, pelo container real (`:48`), então a porta registrada chega; nenhum `new AlterarStatusTenantService`. |
| (c) Mocks citados | ✅ `__tx` existe (`admin.http.spec.ts:24-32`) e **não** tem `sessaoConsumidor`, nem o raiz (`:33-41`). O plano já manda acrescentar os dois. |
| (d) `$transaction` em array no fake | ⚠️ **Não suporta hoje**: só a forma de função (`prismaConsumidorFake.ts:189-191`). O plano prevê ("se faltar"); falta, e é obrigatório (ver B2). |
| (e) Direção e padrões | ✅ contracts→api→agendar coerente; nome sem colisão no barril; escrita só em `lib/api/` com `XInput.parse(input)` (`submissoes.gate.spec.ts:66-110`); o `onError` por `codigoErro` casa o regex do gate (`minhasReservas.gate.spec.ts:80`). |
| (f) Tasks × plano | ✅ T1–T11 cobrem D1–D4, gates, testes e docs. Lacunas pequenas em B4 e B6. |

## Invariantes

- **Isolamento:** o tenant vem só do slug (`publicRoutes.ts:84`); o dono só de `req.consumidor`, conferido contra o
  tenant em `LerSessaoConsumidorService.ts:93-99`. Os três `deleteMany` levam `tenantId` e o dono. Na alavanca, o
  tenant vem do path do admin, como o `update` que a acompanha. ✅
- **Entitlement:** carve-out consciente, com a allowlist do gate crescendo. ✅ (ver M1 sobre o alcance na UI)
- **Superfície:** `exigeJson`, criação + agregado, zod estrito, `401` uniforme, leitura sem renovar depois do
  portão, `204` sem corpo. ✅

## Achados

### Médio

**M1. C8 ("excluir vale na carve-out") só é verdade na api: a UI não alcança o botão com a assinatura vencida.**
- Evidência: o link fica só em `MinhasReservasPage` (D4). Com a assinatura vencida, `GET /consumidor/sessao` está
  no portão **padrão** (`publicRoutes.ts:337-341`) e responde `402`. A página então cai no ramo `semAcesso` e renderiza
  `AgendamentoIndisponivel` antes de tudo (`MinhasReservasPage.tsx:43-59`). Na `AgendarPage` acontece o mesmo
  (`AgendarPage.tsx:213`, `:492`). Nenhum caminho da UI mostra "Excluir minha conta" durante a carve-out.
- Consequência não declarada: a spec diz que "o direito de apagar não pode depender de o lojista pagar" (C8), mas na
  prática depende, até a pessoa pedir pela SeabraTech. O `Sair` já tem a mesma limitação hoje, então é coerente
  com o existente, mas a spec promete mais do que entrega.
- **Ajuste proposto (escolher um):**
  (a) declarar no C8 e no R2 que, durante a carve-out, a exclusão vale **na api** (chamada direta ou tela aberta
  antes do vencimento) e que, pela UI, o caminho é o pedido manual, como já é com o estabelecimento suspenso; ou
  (b) pôr o link "Excluir minha conta" também no estado `402` de `MinhasReservasPage`, abaixo do
  `AgendamentoIndisponivel`. A rota resolve sozinha: sem sessão dá `401`, e a tela diz "Você não está conectado".
  (a) é o mais barato e não mexe no escopo.

### Baixo — riscos aceitos sugeridos (não bloqueiam)

**B1. D3, sem efeito: a justificativa está errada, e a falha bloqueia o reparo da cobrança.**
`plan.md` D3 diz que uma falha da porta no `semEfeito` "vira erro da requisição, como uma falha da auditoria
hoje". Só que o ramo sem efeito usa `auditoria.registrar` (`AlterarStatusTenantService.ts:117`), que **engole** a
falha (`RegistrarAuditoriaService.ts:80-86`). Com a porta antes da auditoria, um erro no `deleteMany` gera um 500,
a tentativa não fica na trilha e o `cobranca()` não roda. Esse `suspender` repetido é justamente o caminho de reparo
da cobrança (`:53-54`).
*Ajuste:* no sem efeito, chamar a porta **depois** da auditoria e da convergência, ou envolvê-la em try/catch com
log (fail-open, como o `registrar`), e corrigir a frase do plano. Se o 500 for a escolha, que fique escrito.

**B2. O fake precisa das duas formas de `$transaction`.**
`prismaConsumidorFake.ts:189-191` aceita só uma função. A forma em array do D1 quebraria com "fn is not a
function". O `EntrarConsumidorService` (`:100`) continua usando a forma interativa.
*Ajuste:* em T2, tirar o "se faltar". A tarefa vira: `$transaction(arg)` com `Array.isArray(arg) ? Promise.all(arg) : arg(prisma)`.
O `consumidor.http.spec.ts:70` herda pelo `Object.assign`.

**B3. C13 sustenta mais do que o texto diz.**
A spec diz que reativar e apagar "só alcança as sessões de uma suspensão anterior ao deploy". Mas há uma corrida: um
`entrar` passa pelo `withTenant` com o tenant ainda `ativo`, a suspensão comita e o `entrar` cria a sessão
**depois** do `deleteMany` (`EntrarConsumidorService.ts:100-125`, sem relação com o status). Essa sessão fica inerte
enquanto o tenant está suspenso, e quem a apaga é o C13 na reativação.
*Ajuste:* acrescentar isso ao C13/D3, para ninguém tirar a revogação da reativação achando que ela só serve aos dados
legados, e cobrir com um teste unitário: reativar com sessão viva apaga.

**B4. O gate do admin não enxerga os modelos do consumidor.**
O regex "nenhum serviço de admin toca modelo de MÓDULO" (`core/admin/routes.gate.spec.ts:139-145`) não lista
`sessaoConsumidor`/`consumidor`/`codigoAcessoConsumidor`. Hoje a porta é o único caminho, mas um
`tx.sessaoConsumidor.deleteMany` direto no admin passaria sem o gate reclamar.
*Ajuste (opcional, em T6):* incluir os três modelos no regex. Assim a porta continua sendo o único jeito de a
alavanca tocar o módulo.

**B5. Lampejo de "Entre para ver" depois da exclusão.**
O `onSuccess` do hook (`limparDadosDoConsumidor`) zera a sessão no cache **antes** de o callback da página marcar
`contaExcluida` (react-query v5: primeiro o `onSuccess` do hook, depois o do `mutate`). Pode haver um render com
`email === null`.
*Ajuste:* marcar o estado antes de limpar, por exemplo com um callback `aoExcluir` passado ao hook e chamado
primeiro no `onSuccess`, ou a página ler `excluir.isSuccess` **e** checar antes do `!email`. Cobrir no gate
estrutural (T10).

**B6. Docstring do router desatualizada.**
O cabeçalho de `publicRoutes.ts:62-69` descreve a carve-out como "as rotas de token" (já está defasado desde o
`sair`), e o comentário da allowlist (`publicRoutes.gate.spec.ts:40-46`) só justifica o `sair`.
*Ajuste:* em T3/T4, atualizar os dois textos com a exclusão.

**B7. O 401 da exclusão mostra "Entre para ver suas reservas."**
O texto vem de `publicRoutes.ts:381` e do `lib/format.ts`. Como o `onError` com `CONSUMIDOR_SEM_SESSAO` limpa
tudo, a página cai no estado "Entre para ver", que é coerente. Aceitável como está.

## Resumo para o gate

GO com ajustes: resolver **M1** com uma linha na spec (opção a) ou com o link no estado 402 (opção b), e incorporar
B1–B2 nas tarefas, porque são baratos e evitam surpresa na implementação. B3–B7 ficam como riscos aceitos
sugeridos.
