# Critique — [0039] Recurso por plano — a base do Premium

- Validador: `spec-critique` (adversarial), 2026-11-10
- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta
- **Classificação: GO com ajustes**
- **Confiança: alta** — toda premissa da tabela do plano foi conferida no código; nenhuma é falsa. Os achados
  são de referência errada no design (o gate e o erro do Stripe) e de cobertura, não de regra.

## Resumo

A regra está certa e é uma só. `estadoLiberado(estado)` é equivalente a `liberado` em **todos** os ramos de
`derivarEstadoAssinatura` (conferido abaixo), o `planoKey` inválido já cai em `basico` antes da regra, e o portão de
recurso nasce como segundo portão sem tocar no `use` do router privado. As 3 invariantes estão garantidas pelo que
o plano descreve. O que precisa de ajuste antes de codar:

- o gate (G1–G4) cita o `sessaoEsperada.gate` como modelo de percurso do `createApp()`, mas aquele gate **não**
  percorre o `createApp()`; percorrer o app carrega o `express-async-errors`, que troca todo `handle` (A1);
- a detecção do erro do Stripe e o `logger` não seguem o padrão do código: não existe `logger` na api, e o
  classificador de erro do Stripe mora em `modules/`, que o core não pode importar (A2).

Nenhum achado é de severidade alta. A1 e A2 são **média** e entram como ajuste; o resto é **baixa** e vai como
"risco aceito sugerido" (regra do congelamento).

## Premissas conferidas

| Premissa (plano) | Veredito | Evidência |
|---|---|---|
| `estadoLiberado(derivar(x).estado) === derivar(x).liberado` em todos os ramos | ✅ | `assinatura.ts:186-187` (ativa/true), `:206`→`graca` (`:255-261`: ativa\|em_graca true, vencida false), `:218-223` (encerrada/false), `:227-228` (em_teste/true), `:231`→`graca` (em_teste\|em_graca true, vencida false). `liberado` é verdadeiro exatamente quando `estado ∈ {ativa, em_teste, em_graca}`. |
| `planoKey` desconhecido cai em `basico` | ✅ | `EntitlementsService.ts:58-60` (`safeParse … ?? PLANO_TRIAL`). Sem isso, `planoAtendeMinimo` (`assinatura.ts:83-85`) daria `-1 >= …` = falso até para mínimo `basico`; com isso, o caso "plano inválido ⇒ 402" do T7 é coerente. |
| `GET /assinatura` devolve `estado`, `status`, `planoKey`, `podeGerenciarCobranca` | ✅ | `packages/contracts/src/core/index.ts:105-147`; `ObterAssinaturaService.ts:55-73` |
| Interceptor só desvia com `ENTITLEMENT_REQUIRED` | ✅ | `apps/painel/src/lib/api.ts:123-131` |
| Retry não repete 402 | ✅ | `apps/painel/src/lib/retry.ts:95-103` (4xx permanente) |
| `QueryCache`/`MutationCache` não conflitam com `OPCOES_PADRAO` | ✅ | `main.tsx:13` passa só `defaultOptions`; caches são opções irmãs do construtor. `retry.spec.ts:116` só trava `Object.keys(OPCOES_PADRAO.queries)`; `sessao.gate.spec.ts:156-160` só confere a ordem dos providers no texto do `main.tsx`. |
| `cobranca.gate` exige a lista exata do `use` privado | ✅ | `modules/agendamento/cobranca.gate.spec.ts:351-356` (`[ensureAuthenticated, withTenant, any]` + nome `portaoEntitlement`); `portaoRecurso` por rota não afeta, e o handler continua o último da pilha (`:200`). |
| Admin já proíbe `portao*` | ✅ | `core/admin/routes.gate.spec.ts:200-207` |
| `express.json` antes das rotas; CSRF não muda | ✅ | `app.ts:92-97` (`exigeCabecalhoProprio` → `express.json` → `routes`). O painel já manda o header em toda mutação (o portal funciona hoje: `requisicaoPropria.http.spec.ts:69`). Sem corpo, `req.body` é `{}` e `PortalInput` estrito aceita. |
| `Subscription.stripeSubscriptionId` existe | ✅ | `prisma/schema.prisma:513` |
| `useModuloLiberado` mudar não quebra nada | ✅ | Único consumidor `AppLayout.tsx:107`; "sem assinatura ⇒ true" se mantém. |
| Gates leem middlewares pelo nome | ✅ (com ressalva A1) | `publicRoutes.gate.spec.ts:113-125`; `cobranca.gate.spec.ts:192-212` |

## Achados

### A1 — O modelo do percurso do gate está errado (createApp ≠ sessaoEsperada) · **média**

- **Evidência.** O plano (§O gate) diz "percorre a árvore do `createApp()` achatando routers (como
  `sessaoEsperada.gate.spec.ts:40-53`)". Mas o `sessaoEsperada` percorre **`routes`** (`shared/http/routes.ts`),
  não o app (`sessaoEsperada.gate.spec.ts:4,64`), e compara por **identidade** de função
  (`:77,98,105`). Isso só funciona porque aquele arquivo não carrega o `express-async-errors`. O `createApp()`
  carrega (`app.ts:2`), e o pacote redefine `Layer.prototype.handle` para embrulhar todo handle num `newFn`
  (`node_modules/express-async-errors/index.js:14-26,36-45`): `handle.name` vira `"newFn"` e a identidade se
  perde. Só o `layer.name` sobrevive, e o `requisicaoPropria.gate.spec.ts:26-28` documenta exatamente isso.
  Quem copiar o percurso do `sessaoEsperada` sobre o `createApp()` terá um G1 que não acha nenhum portão. O G4
  (sanidade) pegaria o erro, mas o plano aponta o caminho errado.
- **Agravante (mesma raiz).** O percurso do `sessaoEsperada` (`:55-58`) acumula todo `use` não-router na cadeia
  dos irmãos seguintes, **sem olhar o caminho**: um `router.use("/x", portaoEntitlement)` contaria como portão
  para rotas fora de `/x`. Hoje nenhum `use` com caminho monta portão, então não há furo. Mas G1 é um gate de
  invariante 2, e uma aproximação para cima vira falso-verde.
- **Ajuste.** No plano/T8, escolher um dos dois e escrever qual:
  (a) percorrer `routes` (como o `sessaoEsperada`, sem `express-async-errors`) e comparar por nome
  (`portaoEntitlement`/`portaoCarveOut`/`portaoRecurso`); ou
  (b) percorrer o `createApp()` lendo **`camada.name`** (padrão do `requisicaoPropria.gate`), nunca `handle.name`.
  Nos dois casos, G1 só aceita portão de ancestral cujo `use` seja sem caminho (ou cujo `regexp` case o prefixo
  da rota). G4 ganha uma fixture a mais: portão montado num `use("/outro", …)` não conta.

### A2 — Detecção do `StripeInvalidRequestError` e `logger.warn` fora do padrão · **média**

- **Evidência.**
  - Não existe `logger` na api. O padrão é `console.warn("[tag] …")` (ex.: `core/auth/services/TrocarSenhaService.ts:134`,
    `SolicitarRedefinicaoSenhaService.ts:194`).
  - O código classifica erro do Stripe por **duck typing** (`type === "StripeInvalidRequestError"` **ou**
    `rawType === "invalid_request_error"`): `modules/agendamento/services/pagamentos/errosStripe.ts:29-32`. Os
    testes simulam o erro com objetos simples (`recebimentos.http.spec.ts:411,433,471`;
    `pagamento.http.spec.ts:958`), e o mock do `StripeClient` em `cobranca.http.spec.ts:53` segue essa linha.
    Um `instanceof Stripe.errors.StripeInvalidRequestError` no serviço não casaria com o mock usual.
  - O helper mora em `modules/`. O core importar de `modules/` inverte a direção (o `admin/routes.gate.spec.ts:197`
    já trava isso no admin, e a regra vale para o core todo).
  - O `CriarPortalSessionService.execute({ tenantId, fluxo })` do plano não recebe `moduleKey`, mas precisa dele
    para ler por `tenantId_moduleKey`. O checkout recebe o `MODULO` da rota (`routes.ts:45,92-95`), e o portal
    deve receber igual. Não pode virar literal no serviço.
- **Ajuste.** No plano/T9:
  - trocar `logger.warn` por `console.warn("[portal] …", code, param)`;
  - detectar o erro por duck typing. Ou se move `errosStripe.ts` (ou só `erroDeRequisicaoInvalida`) para
    `shared/infra/stripe/` e o agendamento passa a importar de lá, ou se escreve um helper local no core com a mesma
    regra;
  - passar `moduleKey: MODULO` da rota para o serviço;
  - no T11, simular a recusa com `Object.assign(new Error(), { type: "StripeInvalidRequestError" })`, como os testes
    vizinhos.

  Observação, sem ajuste: o fallback também engole recusas que não são de configuração, como uma assinatura com
  `cancel_at_period_end` ou um `resource_missing`. Abrir o portal comum nesses casos é o comportamento certo para o
  lojista, mas registre o `code` no log para o R-1 ser diagnosticável.

### A3 — `ExigeAssinatura` continua repetindo a regra · baixa (risco aceito sugerido)

- **Evidência.** O plano cita só `ExigeAssinatura.tsx:38-44` (`useModuloLiberado`), e o T14 só troca ali. Mas o
  guarda de rota repete a mesma negação em `ExigeAssinatura.tsx:31-32` (`bloqueado`).
- **Ajuste.** No T14, usar `!estadoLiberado(assinatura.estado)` também no `bloqueado`. É uma linha, e é o que faz
  "a constante passa a ser a fonte" ser verdade.

### A4 — `moduleKey` do catálogo não pode ser `ModuleKey` em `assinatura.ts` · baixa (risco aceito sugerido)

- **Evidência.** `ModuleKey` vive em `core/index.ts:69`, e o `index.ts` reexporta `assinatura.ts` (`:35`). Importar
  `ModuleKey` dentro de `assinatura.ts` cria um ciclo, que é o mesmo motivo de o `AssinaturaPainel` morar no
  `index.ts` (`:95-97`). Com o catálogo em `assinatura.ts`, `moduleKey` fica `string`, e quem segura a chave é só o
  G3, que lê o texto do `seed.ts`.
- **Ajuste.** Pôr `DefinicaoRecurso`/`RECURSOS_DE_PLANO` no `core/index.ts`, com `moduleKey: ModuleKey`. A chave
  passa a ser checada na compilação, e o G3 vira uma asserção contra `ModuleKey.options`, sem regex de seed. A
  regra pura (`estadoLiberado`, `recursoLiberado`) pode ficar em `assinatura.ts`, recebendo `planoMinimo`.

### A5 — O gate "sem rede" do `EntitlementsService` não cobre os métodos novos · baixa (risco aceito sugerido)

- **Evidência.** `EntitlementsService.gate.spec.ts:5-38,77-131` prova que `assertAtiva` não sai para a rede.
  `assertRecurso` fica no mesmo caminho quente (toda mutação de recurso), e `recursoLiberado` fica no caminho da
  superfície pública e dos workers (#212). O plano não estende o gate.
- **Ajuste.** No T5, acrescentar `assertRecurso("t1", "promocoes")` e `recursoLiberado(...)` às armadilhas
  existentes. São duas chamadas, sem infraestrutura nova.

### A6 — T7 "app mínimo" precisa do `express-async-errors` e do `errorHandler` · baixa (risco aceito sugerido)

- **Evidência.** O portão lança `AppError` dentro de função `async` (padrão de `ensureEntitlement.ts:13-25`). No
  Express 4, sem o `express-async-errors` (que só o `app.ts:2` importa), isso vira rejeição não tratada e a
  requisição fica pendurada. O patch age quando a camada é **criada**, então o import tem de vir antes do router de
  teste.
- **Ajuste.** No T7, importar `"express-async-errors"` no topo e montar o `errorHandler`. Também vale montar o
  router de teste via `createApp()` com o Prisma stubado, como o `cobranca.http.spec.ts:52-73`. Não "resolver" com
  try/catch no middleware: ele divergiria do `portaoEntitlement`.

### A7 — `invalidateQueries(["assinatura"])` também recarrega os planos · baixa (risco aceito sugerido)

- **Evidência.** O casamento é por prefixo, e `usePlanos` usa `["assinatura", "planos"]` (`useAssinatura.ts:20`).
  Todo `402 PLANO_INSUFICIENTE` refaria a vitrine (preço via cache do Stripe).
- **Ajuste.** Usar `{ queryKey: ["assinatura"], exact: true }` no helper `planoInsuficiente.ts` e testar isso.

### A8 — `irParaOStripe` não é extraível como função de `lib/` sem mudar a forma · baixa (risco aceito sugerido)

- **Evidência.** `AssinaturaPage.tsx:256-267` usa estado do componente (`setIndoParaOStripe`) e `useToast()`
  (`:246`). Uma função pura em `lib/` teria de receber o setter e o toast. O padrão do painel para lógica com
  hooks é `hooks/use<Dominio>.ts` (`apps/painel/CLAUDE.md`).
- **Ajuste.** Extrair como `hooks/useIrParaOStripe.ts` (`{ indo, ir(criar) }`) e ajustar o T15.

### A9 — `RecursoTravado` com assinatura não liberada ou carregando · baixa (risco aceito sugerido)

- **Evidência.** `useRecurso` devolve `liberado: false` também quando está carregando e quando o estado é
  `vencida`/`encerrada`. Nesses casos o card diria "Disponível no plano Premium" a quem já é Premium, porque o
  problema é a assinatura e não o plano. As telas de módulo ficam atrás do `ExigeAssinatura` (`:31-34`), que
  redireciona, então hoje isso só aparece como um piscar durante o carregamento.
- **Ajuste.** O `RecursoTravado` não renderiza nada com `carregando`, e `acaoDoConvite` só oferece o texto de
  plano quando `estadoLiberado(estado)`. Fora disso, "Ver planos" com o texto da assinatura. Incluir o caso no
  teste da função pura (T17).

### A10 — DoD não lista o teste do painel · baixa (risco aceito sugerido)

- **Evidência.** O T19 roda `typecheck`, `lint` e `test` do painel, e o plano cria três specs no painel. Mas a
  Definition of Done só exige o `test` do `contracts` e da `api`.
- **Ajuste.** Acrescentar `pnpm --filter @aurea/painel test` à DoD.

## Dimensões

- **Produto:** resolve o problema. D1–D3 foram respeitadas, e o escopo "base sem consumidor" é honesto: a DoD
  admite que o fluxo manual fica para o #212, e o G4 existe justamente porque G1/G2 passam por vazio.
- **Direção cross-app:** `contracts → api → painel` coerente; o `agendar` fica intocado. A2 evita que o core
  importe de `modules/`.
- **Invariante 1 (tenant):** garantida. O portão e o portal leem só pelo `req.tenant.id` (`withTenant`), por
  `tenantId_moduleKey` (`EntitlementsService.ts:96-98`). O corpo só traz um enum estrito.
- **Invariante 2 (entitlement):** garantida. É um segundo portão, `ENTITLEMENT_REQUIRED` quando não está liberado
  (então a carve-out nunca concede recurso), e o portal segue como rota de CONTA (`invariantes.md` §2, linha 111).
  A1 deixa o gate que prova isso confiável, e A5 o mantém sem rede.
- **Invariante 3 (pública):** nada muda nesta spec. A recomendação de usar `recursoLiberado` no serviço, sem
  erro, na rota pública do #212 evita um oráculo novo.
- **Padrões:** A2 (`console.warn`, duck typing), A8 (hooks em `hooks/`). O PT-BR e as classes `primaria-*`
  foram respeitados.
- **Tasks ↔ plano:** tudo do plano tem tarefa. Faltam a extensão do gate sem rede (A5), o `bloqueado` (A3), o
  `moduleKey` no portal (A2) e o teste do painel na DoD (A10).
- **Riscos/rollback:** sem migration e sem rota real com o portão. Reverter o merge basta. R-1 a R-4 estão bem
  descritos, e R-1 depende do passo no `deploy.md` (T21).

## Riscos aceitos sugeridos (regra do congelamento)

A3, A4, A5, A6, A7, A8, A9, A10. São todos baratos, e A3, A5 e A10 cabem em minutos. Recomendo absorver esses três
nas tarefas, mesmo sendo de severidade baixa.

## Ajustes obrigatórios para o GO

1. **A1:** corrigir o modelo de percurso do gate (`routes` + nome, ou `createApp()` + `camada.name`), restringir
   ancestrais a `use` sem caminho e acrescentar a fixture do G4.
2. **A2:** `console.warn` em vez de `logger`, duck typing do erro sem importar de `modules/`, `moduleKey` vindo da
   rota, e o mock do T11 no formato dos testes vizinhos.
