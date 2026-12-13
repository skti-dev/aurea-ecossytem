# Plano — [0020] Conta de recebimento

> Spec: [`spec.md`](./spec.md). Fatia **18a** do épico #18. Nada de dinheiro se move aqui.
> ⚠️ **Revisão 3** (2026-09-25). A revisão 2 foi reescrita depois do `critique.md` (NO-GO, um
> bloqueante) e do `invariantes-guard.md` (GO com ajustes). A revisão 3 fecha o que a revalidação
> achou: o falso positivo irreversível da desconexão inferida. O mapa está em §Emendas, no fim.

## Design técnico

### Visão geral

```
painel (owner)                    api                                       Stripe
──────────────                    ───                                       ──────
POST /recebimentos/cadastro ──►   IniciarCadastroRecebimentoService
                                    ├─ sem conta? accounts.create ──────────► conta nova (acct_…)
                                    │   (idempotencyKey por tenant+geração)
                                    ├─ EscritorContaRecebimento.vincular / reconectar
                                    ├─ conta existente? relê antes de decidir o 409
                                    ├─ accountLinks.create ─────────────────► URL do cadastro
                                    └─ EscritorContaRecebimento.liberarVerificacao
◄── { url } ── window.location.assign(url) ───────────────────────────────► cadastro hospedado
◄──────────────── return_url: /recebimentos?cadastro=retorno ──────────────
GET /recebimentos ──────────────► ObterContaRecebimentoService
                                    ├─ RelerContaStripeService (cooldown, fail-open)
                                    │   ├─ accounts.retrieve(acct do NOSSO banco) ─►
                                    │   ├─ ok ⇒ Escritor.aplicar(carimbo da resposta)
                                    │   └─ sem permissão ⇒ confirma a chave ⇒ Escritor.desconectar
                                    └─ derivarEstadoContaRecebimento (contracts) + projeção por papel

Stripe ── POST /webhooks/stripe-connect (assinado c/ STRIPE_CONNECT_WEBHOOK_SECRET)
            └─ ProcessarEventoConnectService
                 ├─ tenant ← ContaRecebimento.stripeContaId = event.account
                 ├─ account.updated / capability.updated ⇒ mesma releitura ⇒ aplicar
                 └─ account.application.deauthorized ⇒ desconectar
```

### Decisões técnicas

**T1. Accounts v1 com propriedades de controlador** (e não `type: "standard"`, que é o legado, nem
Accounts v2, justificada na spec em "Fora" e no risco 4):

```ts
stripe.accounts.create({
  country: "BR",
  controller: {
    stripe_dashboard: { type: "full" },    // D1: painel Stripe completo. IMUTÁVEL depois
    fees: { payer: "account" },            // D1: tarifa do Stripe é da conta do lojista
    losses: { payments: "stripe" },        // D1: saldo negativo com o Stripe
    requirement_collection: "stripe"       // obrigatório com painel "full" (docs); Account Links
  },
  metadata: { tenantId }                   // só para achar órfã no dashboard. NUNCA lido de volta (gate)
}, { idempotencyKey: `aurea-conta-recebimento:${tenantId}:${geracao}` });
```

- **Sem `email`** (mudança da revisão 1). Os parâmetros ficam determinísticos por tenant, e a mesma
  chave de idempotência nunca chega com parâmetros diferentes (o `idempotency_error` que viraria um
  "tente de novo" enganoso por 24 h, achado 11). O cadastro do Stripe coleta o e-mail, com prova de
  posse. De quebra, a P5 deixa de importar e sai um dado pessoal da chamada.
- **Nenhuma `capabilities` pedida.** Com painel completo, quem gerencia as capacidades são o Stripe e
  o titular. `card_payments` vem por padrão numa conta BR com painel completo. Essa é a premissa P7,
  conferida no modo de teste (tarefa A12). Se não vier, `charges_enabled` fica falso e o estado mostra
  isso, sem dano silencioso.
- `geracao` é `0` na primeira conta e `desconectadaEm.getTime()` numa reconexão. A repetição dentro de
  24 h devolve a **mesma** conta, e uma reconexão legítima não recebe a antiga pelo cache de
  idempotência do Stripe.

**T2. Um escritor só, e um arquivo só: `EscritorContaRecebimento`.** Toda escrita em
`contaRecebimento` passa por ele, **inclusive a criação e a reconexão** (mudança da revisão 1, achado
6: o gate da casa funciona por arquivo, e liberar o serviço de cadastro liberaria qualquer escrita
nele). O gate `contaRecebimentoWriters.gate.spec.ts` permite **um** arquivo. Ele desvia do "um
`execute()` por serviço" do `apps/api/CLAUDE.md`, como o `EntitlementsService`, e o docstring diz por
quê: é a fronteira de escrita de uma tabela, e o valor dele é ser o único lugar a revisar.

Métodos (todos com `tenantId` no `where`):

- `vincular(tenantId, stripeContaId)`: `create`. `P2002` sobe para o chamador (T7).
- `reconectar(tenantId, stripeContaIdAntigo, novoStripeContaId)`: `updateMany({ where: { tenantId,
  stripeContaId: stripeContaIdAntigo, OR: [{ desconectadaEm: { not: null } }, { semAcessoDesde: { not:
  null } }] } })`, trocando o `stripeContaId` e zerando as flags, `desconectadaEm`, `semAcessoDesde`,
  `carimboStripeEm` e `verificadoEm`. Devolve `count`. Só o `POST` do dono chama (reconexão
  **explícita**).
- `aplicar(tenantId, stripeContaIdLido, dados, carimbo)`: o `stripeContaIdLido` é o `acct_…` que foi
  **passado** ao `retrieve`, não uma nova leitura da linha (achado 4). Antes de escrever, confere
  `dados.id === stripeContaIdLido`; se diferente, lança `ContaDivergenteError` e não escreve.
  `updateMany({ where: { tenantId, stripeContaId: stripeContaIdLido, desconectadaEm: null, OR: [{
  carimboStripeEm: null }, { carimboStripeEm: { lte: carimbo } }] } })` com a tradução do T3 +
  `carimboStripeEm = carimbo` + `sincronizadoEm = agora` + **`semAcessoDesde = null`**. A leitura que
  deu certo desfaz uma perda de acesso marcada por engano (revisão 3). Com isso:
  - uma leitura que chegue depois de uma desconexão não ressuscita a conta;
  - uma leitura da conta antiga não sobrescreve a nova depois de uma reconexão;
  - **uma resposta mais velha não sobrescreve uma mais nova** (achado 2). O carimbo é o
    `carimboDaResposta` que a 0013 já tem (`StripeClient.ts:190`): o header `date` do Stripe, em
    segundos, com o instante do envio como fallback. Ele é gravado como `DateTime`
    (`carimboStripeEm`), porque um `Int` de segundos estouraria o int4 do Postgres em 2038. Duas
    respostas no **mesmo** segundo empatam
    (`lte`), e a última a gravar vence. É o limite de resolução aceito na 0013 e registrado aqui.
- `desconectar(tenantId, stripeContaId)`: **só** para o evento assinado
  `account.application.deauthorized`. `updateMany({ where: { tenantId, stripeContaId, desconectadaEm:
  null } })` ⇒ `desconectadaEm = agora`, `cobrancasHabilitadas = false`. É **terminal**: a conta não é
  mais relida, e só a reconexão do dono sai daqui.
- `marcarSemAcesso(tenantId, stripeContaId)`: perda de acesso **inferida** por releitura (T4.3).
  `updateMany({ where: { tenantId, stripeContaId, desconectadaEm: null, semAcessoDesde: null } })` ⇒
  `semAcessoDesde = agora`. É **reversível** (revisão 3): não mexe nas outras colunas, a conta continua
  sendo relida, e a primeira leitura bem-sucedida (`aplicar`) limpa a marca.
- `reivindicarVerificacao(tenantId, limite)`: o carimbo do cooldown, **antes** da chamada ao Stripe
  (vale também para conta com `semAcessoDesde`, que continua sendo relida).
  `updateMany({ where: { tenantId, desconectadaEm: null, OR: [{ verificadoEm: null }, { verificadoEm:
  { lt: limite } }] }, data: { verificadoEm: agora } })`. `count === 1` significa que esta requisição
  ganhou a vez.
- `liberarVerificacao(tenantId)`: `verificadoEm = null`. Só o `POST /cadastro` chama (T7), para que a
  primeira leitura depois da volta do Stripe releia (achado 3 da api e ajuste 1 do painel). É ação do
  dono no servidor, com teto de 10/h, então continua sem existir um "forçar" vindo do cliente.

⚠️ **O que os testes provam e o que não provam** (achado 9): a suíte da api não toca banco real
(`vitest.config.ts`). "Só uma requisição ganha a reivindicação" e "o clique duplo não cria duas
linhas" são garantidos pelo Postgres: a reavaliação do `WHERE` no `UPDATE` sob READ COMMITTED e a
unicidade da PK. Os testes afirmam o **formato** do `where` e o tratamento de `count 0` e `P2002`, e
os aceites das tarefas estão escritos assim.

**T3. Tradução** (`traduzirContaStripe`, pura, com teste de tabela). É a **única**:

| coluna | origem no Stripe |
|---|---|
| `cadastroEnviado` | `details_submitted` |
| `cobrancasHabilitadas` | `charges_enabled` |
| `repassesHabilitados` | `payouts_enabled` |
| `pixAtivo` | `capabilities?.pix_payments === "active"` |
| `pendenciasAbertas` | tamanho da união deduplicada de `requirements?.currently_due ?? []` e `requirements?.past_due ?? []` |
| `prazoPendencias` | `requirements?.current_deadline` (epoch s → `Date`) ou `null` |
| `recusada` | `requirements?.disabled_reason?.startsWith("rejected.") === true` (achado 5) |

A entrada de `derivarEstadoContaRecebimento` sai da linha com `desconectada = desconectadaEm !== null
|| semAcessoDesde !== null`. Para o lojista, os dois casos são o mesmo estado: não dá para cobrar e é
preciso reconectar. Para o sistema, só o primeiro é terminal.

`requirements`, `currently_due` e `past_due` podem vir ausentes ou `null` nos tipos do SDK
(`Accounts.d.ts:211,706,722`), e a tradução trata os três casos. Os **códigos** de pendência e de
recusa não são guardados nem expostos: o titular vê o detalhe no próprio Stripe.

**T4. Releitura: um serviço só, `RelerContaStripeService`**, usado pelo `GET`, pelo `POST` e pelo
webhook, com dois modos: `oportunista` (GET, com cooldown) e `direta` (POST e webhook, sem cooldown).

Modo oportunista (`GET /recebimentos`):

- `!cobrancaConfigurada()` ⇒ não relê e responde o que há no banco (achado 4, precedente
  `ObterAssinaturaService.ts:113`);
- sem linha, ou `desconectadaEm` ⇒ não relê. **`semAcessoDesde` continua relendo** (revisão 3);
- cooldown de **60 s** fora de `ativa`, e de **15 min** em `ativa` ou com `semAcessoDesde`;
- perdeu `reivindicarVerificacao` ⇒ não relê;
- **o `try` envolve tudo**, da reivindicação à escrita, e não só a ida ao Stripe (precedente
  `ObterAssinaturaService.ts:118`). `ContaDivergenteError`, `AppError 503` e erro de rede viram log
  `warn` (tenant e código do erro, nunca o payload) e a resposta sai com o último estado conhecido.

A ida ao Stripe (os dois modos):

1. `enviadoEm = Date.now()`; `conta = accounts.retrieve(acct, {}, { timeout, maxNetworkRetries: 0 })`,
   com `timeout` de **3 s** por chamada no GET e no POST e de **4 s** por chamada no webhook (achado
   10 e ajuste 1 da superfície). O pior caso do webhook são **duas** chamadas em série (a releitura e
   a confirmação do T4.3), ou seja **8 s**, abaixo da espera do Stripe pela entrega. Na revisão 2, com
   10 s por chamada, o pior caso chegava a 20 s. Se estourar,
   o processamento **falha**, a reivindicação do ledger é devolvida, e a reentrega processa. Sem isso,
   uma primeira entrega lenta seguraria a linha do ledger enquanto a reentrega concluísse "já
   processado" e engolisse o evento;
2. sucesso ⇒ `Escritor.aplicar(tenantId, acct, conta, carimboDaResposta(conta, enviadoEm))`;
3. **erro com código `account_invalid`** (o erro de acesso revogado, qualquer que seja a classe) ⇒
   **confirma a permissão de Connect da chave** com `accounts.list({ limit: 1 }, { timeout,
   maxNetworkRetries: 0 })`:
   - a listagem respondeu ⇒ a chave **lê contas conectadas**, e quem recusou foi aquela conta ⇒
     `Escritor.marcarSemAcesso(tenantId, acct)`. **Este é o conserto do B1**, e ele é reversível;
   - a listagem também falhou ⇒ o problema é a chave ou a rede, e nada é marcado. Fica fail-open no
     GET, e no webhook o desfecho é `sem_acesso` (200, sem reentrega em laço).

   **Qualquer outro erro de permissão** (`StripePermissionError` sem `account_invalid`) não marca nada
   e cai no fail-open.

   ⚠️ **Por que ficou assim (revisão 3, os dois validadores).** A revisão 2 confirmava pela conta da
   própria plataforma e aceitava qualquer erro de permissão. Uma chave restrita **com** leitura da
   conta da plataforma e **sem** permissão de Connect passaria nessa confirmação e daria erro de
   permissão em toda conta conectada. Resultado: **todos** os lojistas desconectados de forma
   terminal na primeira releitura, e o dono "reconectando" com uma conta nova, cadastro do zero e a
   conta boa órfã. Agora são três defesas independentes:
   - o erro aceito é estreito;
   - a confirmação exercita a **mesma** permissão que falhou;
   - a marca é **reversível**.

   Mesmo que as duas primeiras falhem, a terceira devolve o estado sozinha quando a chave for
   corrigida. E a troca da conta por uma nova só acontece por ação do dono (T7.4), depois de **mais
   uma** confirmação.

**T5. Webhook Connect em endpoint próprio**, em `core/recebimentos/webhookRoutes.ts` (a spec foi
alinhada a este caminho, achado 8):

- rota `POST /webhooks/stripe-connect`, montada no `app.ts` logo depois da do Billing (depois de
  helmet/cors, antes do `express.json`), com `express.raw({ type: "application/json", limit: "1mb" })`;
- env nova `STRIPE_CONNECT_WEBHOOK_SECRET`. Sem ela, **503 `RECEBIMENTOS_INDISPONIVEL`**;
- **helper de verificação, versão reduzida** (achado 7 e ajuste 2 da superfície): o helper
  `verificarEventoStripe(corpo, header, segredo: string)` recebe o segredo **obrigatório** e só produz
  o `400 ASSINATURA_INVALIDA`. O 503 fica **em cada rota**, com o código de cada uma. O Billing
  continua com `COBRANCA_INDISPONIVEL`, e **antes** da extração ganha um teste que afirma esse 503,
  que hoje não existe (`webhook.http.spec.ts` só afirma `ASSINATURA_INVALIDA`). Com isso, a extração
  que mudasse o 503 do Billing quebraria um teste;
- ledger **próprio**, `StripeConnectEvento`, com a disciplina do da 0005: reivindica pela PK, devolve
  a reivindicação se o processamento falhar e grava o desfecho no fim;
- desfechos: `aplicado | desconectado | ignorado | sem_conta | conta_divergente | sem_acesso`;
- evento sem `event.account` ⇒ `sem_conta`, 200 (é evento da plataforma no endpoint errado);
- conta com `desconectadaEm` ⇒ `ignorado` antes de qualquer chamada. Conta com `semAcessoDesde` **é
  relida** normalmente, e um `account.updated` que prove o acesso limpa a marca;
- `account.updated` e `capability.updated` ⇒ releitura **direta** (T4); o `data.object` do evento é
  ignorado;
- `account.application.deauthorized` ⇒ `Escritor.desconectar(…)` (terminal);
- o `account.updated` da conta recém-criada pode chegar **antes** do `vincular` e dar `sem_conta`. É
  inofensivo, porque a primeira leitura relê, e fica comentado no código (achado 12).

Eventos a assinar no endpoint (documentados no `.env.example`): `account.updated`,
`capability.updated`, `account.application.deauthorized`. Qualquer outro ⇒ `ignorado`.

**T5b. Billing ignora evento de conta conectada** (spec 16b). No handler `webhookStripe`
(`core/billing/webhookRoutes.ts`), **logo depois** da verificação de assinatura e **antes** de
`reivindicar`: `if (evento.account) { log; res.json({ recebido: true }); return; }`. Fica antes de
reivindicar para que o evento não grave linha em `stripe_webhook_events` (critério 16). A revisão 2
punha o ramo no processador, **depois** da reivindicação, e a linha "ignorado" entraria no sinal de
saúde do Billing. Teste no `webhook.http.spec.ts`.

⚠️ **Colisão de caminho.** `app.use("/webhooks/stripe", …)` casa por segmento no Express. O leitor da
crítica provou isso rodando o Express 4.22 local. Ainda assim, um teste prova nos dois sentidos
(tarefa A14), porque o erro aqui seria silencioso: 400 em todo evento.

**T6. Rotas privadas** em `core/recebimentos/routes.ts`, montadas em `/recebimentos`:

```
GET  /            ensureAuthenticated → withTenant → rateLimitRecebimentos → handler
POST /cadastro    ensureAuthenticated → withTenant → ensurePapel("owner") → rateLimitCadastroRecebimento → handler
```

- **Sem `ensureEntitlement`**, pela justificativa da spec (§Invariantes 2). Isso é travado duas vezes:
  pelo gate estrutural e por um **teste de comportamento**, em que GET e POST passam com a assinatura
  vencida (ajuste 2 do entitlement).
- Rate-limit **por tenant, depois da sessão** (lição do `rateLimitAssinatura`): GET 120/h, POST 10/h.
- Corpo do POST: `IniciarCadastroRecebimentoInput = z.object({}).strict()`. Um `tenantId` ou `acct_…` é
  **recusado** (400).
- **Projeção por papel** (ajuste 4 da superfície e nota 6 do painel): o handler do GET monta
  `ContaRecebimentoPainel` com `detalhes` preenchido **só** quando `req.user.role === "owner"`. Para
  os outros papéis, `detalhes: null`. O papel vem da linha do banco (`ensureAuthenticated.ts:110-114`).
- Gate `recebimentos.gate.spec.ts`: ordem exata, `ensurePapel` no POST, ausência de `ensureEntitlement`.

**T7. `IniciarCadastroRecebimentoService`** (renomeado: `IniciarCadastroService` já existe no
onboarding, `core/onboarding/services/IniciarCadastroService.ts`, achado 3 do painel).

1. `!cobrancaConfigurada()` ⇒ `503 RECEBIMENTOS_INDISPONIVEL`.
2. `linha = findUnique({ where: { tenantId } })`.
3. **Sem linha** ⇒ `accounts.create` (T1, `geracao = 0`) ⇒ `Escritor.vincular`. Se der `P2002` (ajuste
   1 do isolamento), relê **por `tenantId`**:
   - veio a linha com o **mesmo** `stripeContaId` ⇒ foi o clique duplo, segue com ela;
   - veio `null`, ou outro `stripeContaId` ⇒ `409 CADASTRO_EM_ANDAMENTO` e log de erro. Nunca "segue
     com a linha que achou" por outra chave.
4. **Linha com `desconectadaEm`** (evento assinado) ⇒ `accounts.create` (`geracao =
   desconectadaEm.getTime()`) ⇒ `Escritor.reconectar`. **Linha com `semAcessoDesde`** (inferido) ⇒
   primeiro uma releitura **direta**:
   - leu ⇒ a marca foi limpa pelo `aplicar`, e segue como linha viva (passo 5);
   - `account_invalid` confirmado de novo ⇒ `accounts.create` (`geracao = semAcessoDesde.getTime()`)
     ⇒ `Escritor.reconectar`;
   - qualquer outra falha ⇒ `503 RECEBIMENTOS_INDISPONIVEL`. **Nunca** cria conta nova na dúvida.

   `count === 0` no `reconectar` ⇒ outra requisição já reconectou; relê por `tenantId` e segue com o
   que está lá.
5. **Linha viva** ⇒ releitura **direta** (T4) antes de decidir (nota 9 do painel: o banco pode estar
   15 min atrasado). Se a releitura falhar, **não** decide o 409 por dado velho: segue para o link, e
   quem decide é o Stripe. Depois da releitura, `ativa` sem pendência ⇒ `409 CONTA_JA_ATIVA`. Se a
   releitura marcou `semAcessoDesde` (T4.3), cai no passo 4, que confirma **de novo** antes de trocar
   a conta.
6. `accountLinks.create({ account, type: "account_onboarding", refresh_url:
   \`${APP_PAINEL_URL}/recebimentos?cadastro=expirado\`, return_url:
   \`${APP_PAINEL_URL}/recebimentos?cadastro=retorno\` })`. As duas URLs saem **só** de env do
   servidor, então não há redirecionamento aberto.
7. `Escritor.liberarVerificacao(tenantId)` ⇒ `{ url }`.
8. Erros do Stripe: `StripeIdempotencyError` (a mesma chave ainda em voo; com os parâmetros agora
   determinísticos, só acontece em concorrência) ⇒ `409 CADASTRO_EM_ANDAMENTO`. Qualquer outro ⇒
   `503 RECEBIMENTOS_INDISPONIVEL`, com o detalhe **só no log**.

**T8. Painel.**

- A página fica fora do `ExigeAssinatura`, na rota ao lado de `assinatura` (`routes.tsx:129-132`).
- **Sem aba nova**, porque o menu móvel já tem sete colunas (`AppLayout.tsx:29-36,60`). As entradas
  são um card "Pagamento online · em breve" em `ConfigPage` e um link na `AssinaturaPage`. O card fica
  **fora** do `<Card>`/`<form>` de alterações não salvas (nota 7).
- Redirecionamento no molde de `AssinaturaPage.irParaOStripe` (`:242-253`), sem `finally`.
- **Retorno** (nota 5): o parâmetro `cadastro` é copiado para `useState` **antes** de limpar a URL,
  como o `aguardando` da `AssinaturaPage` (`:224-240`). No `retorno`, o aviso diz "Voltamos do
  Stripe" seguido de "atualizado em …". Se o estado for `em_analise` ou `cadastro_pendente`, a
  consulta roda com `refetchInterval` de 5 s por no máximo 60 s, no molde de
  `useAssinaturaAguardandoPagamento` (`useAssinatura.ts:38-45`). Isso relê o **nosso** banco (o
  cooldown barra o Stripe), e o objetivo é pegar o webhook. No `expirado`, o aviso diz "O link
  expirou" e **não** gera link sozinho.
- O `refetchOnWindowFocus` padrão do painel (`retry.ts:70-81`) é inofensivo aqui: cada foco é um GET,
  e o cooldown do servidor segura o Stripe.
- `409 CONTA_JA_ATIVA` ⇒ `invalidateQueries({ queryKey: ["recebimentos"] })`, **com filtro**
  (`sessao.gate.spec.ts`, G6).
- "Abrir meu Stripe" e o botão de cadastro aparecem **só** para o `owner`, que tem login no Stripe da
  conta. Os outros papéis leem "peça ao responsável pela conta".
- Os textos por estado ficam numa função pura em `lib/recebimentos.ts`, com `.spec.ts`, que é o padrão
  de teste do painel (não há teste de página).

## Mudanças no contrato (@aurea/contracts)

Arquivo novo `packages/contracts/src/core/recebimentos.ts`, exportado por `core/index.ts`. Com
`export type` ao lado de cada schema, no molde de `ModuleKey` (nota 4):

```ts
export const EstadoContaRecebimento = z.enum([
  "nao_conectada", "cadastro_pendente", "em_analise", "ativa", "com_pendencias", "recusada", "desconectada"
]);
export type EstadoContaRecebimento = z.infer<typeof EstadoContaRecebimento>;

export interface EntradaEstadoContaRecebimento {
  desconectada: boolean;   // desconectadaEm OU semAcessoDesde (T3)
  recusada: boolean;
  cadastroEnviado: boolean;
  cobrancasHabilitadas: boolean;
  pendenciasAbertas: number;
}

/** Pura. `null` = não existe conta. A ORDEM dos ramos é a regra (teste de precedência). */
export function derivarEstadoContaRecebimento(e: EntradaEstadoContaRecebimento | null): EstadoContaRecebimento {
  if (!e) return "nao_conectada";
  if (e.desconectada) return "desconectada";
  if (e.cobrancasHabilitadas) return "ativa";      // pendência com prazo futuro vira AVISO, não estado
  if (e.recusada) return "recusada";
  if (!e.cadastroEnviado) return "cadastro_pendente";
  if (e.pendenciasAbertas > 0) return "com_pendencias";
  return "em_analise";
}

/**
 * O predicado que a 18b consome para LIGAR a cobrança.
 * ⚠️ NÃO é entitlement e não o substitui: a rota de cobrança passa por
 * `ensureEntitlement("agendamento")` E por isto. Dois portões.
 */
export function podeCobrar(estado: EstadoContaRecebimento): boolean {
  return estado === "ativa";
}

export const DetalhesContaRecebimento = z.object({
  repassesHabilitados: z.boolean(),
  pixAtivo: z.boolean(),
  pendenciasAbertas: z.number().int().min(0),
  prazoPendencias: z.string().datetime().nullable(),
  sincronizadoEm: z.string().datetime().nullable()
}).strict();

/** `detalhes` só para o dono (exposição mínima); `null` para admin/operador. */
export const ContaRecebimentoPainel = z.object({
  estado: EstadoContaRecebimento,
  podeCobrar: z.boolean(),
  detalhes: DetalhesContaRecebimento.nullable()
}).strict();
export type ContaRecebimentoPainel = z.infer<typeof ContaRecebimentoPainel>;

export const IniciarCadastroRecebimentoInput = z.object({}).strict();
export const SessaoCadastroRecebimento = z.object({ url: z.string().url() }).strict();
export type SessaoCadastroRecebimento = z.infer<typeof SessaoCadastroRecebimento>;
```

- Datas saem como **string ISO**, na lição da 0010.
- **Nenhum `acct_…` sai na resposta.**
- `sincronizadoEm` está em `detalhes`, e a tela do operador não mostra "atualizado em". Ele só
  precisa saber se a cobrança está disponível.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Privadas: tenant de `withTenant` ← `req.user` (linha do banco). Toda escrita no **arquivo único** do escritor, com `tenantId` **e** `stripeContaId` no `where`. `P2002` só segue se a releitura **por tenant** trouxer o mesmo `acct_`. Corpo do POST `.strict()` vazio. Webhook: tenant ← `findUnique({ stripeContaId: event.account })`, só depois da assinatura com o segredo **Connect**. Objeto relido precisa ter `id` igual ao `acct_` passado. Toda chamada ao Stripe leva `acct_…` do nosso banco. `metadata` do Stripe nunca é lido (gate). O Billing ignora evento com `account` (16b). | `withTenant.ts:18-19`; `ensureAuthenticated.ts:110-114`; T2, T4, T5, T5b, T7; precedente `ProcessarEventoStripeService.resolverAlvo` (`:202-232`); tarefas A5, A6, A9, A13 |
| Entitlement | Nenhuma rota de módulo: `/recebimentos` e o webhook são core, como `/assinatura` e `/estabelecimento`. Ausência de `ensureEntitlement` **declarada** e travada por gate estrutural **e** por teste de comportamento (assinatura vencida passa). `podeCobrar` documentado como "não é entitlement", e a 18b herda o gate "cobrança ⇒ `ensureEntitlement`" e o teste "conta ativa + vencida ⇒ 402". Tenant suspenso: `404` do `withTenant`. | `shared/http/routes.ts` (comentários de `/assinatura` e `/estabelecimento`); `core/tenants/routes.ts:13-20`; T6; tarefas A10, D1 |
| Superfície pública endurecida | Webhook Connect: rate-limit por IP antes do handler (instância própria), `express.raw` 1 MB antes do `express.json`, assinatura com segredo **próprio** antes de qualquer banco, 503 próprio sem segredo, idempotência pela PK de ledger próprio, devolução da reivindicação em falha **e em timeout** (4 s por chamada, 8 s no pior caso, sem retentativa), resposta fixa, payload não persistido, nenhuma rota GET. Gate irmão do da 0005. Caminho sem colisão, provado por teste. `return_url`/`refresh_url` só de env. `TRUST_PROXY` documentado. | `app.ts:45-51`; `webhookRoutes.ts` (0005, camadas a–g); `webhookRoutes.gate.spec.ts:54-92`; T4.1, T5; tarefas A13–A15 |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | O cliente Stripe é reutilizável e fail-closed sem chave | ✅ | `StripeClient.ts:32-43` |
| P2 | Existe o padrão de webhook com corpo cru antes do `express.json` | ✅ | `app.ts:45-51` |
| P3 | `app.use("/webhooks/stripe")` não captura `/webhooks/stripe-connect` | ✅ | provado pelo leitor da crítica no Express 4.22 local; teste na A14 |
| P4 | Existe portão de papel e `req.user.role` vem do banco | ✅ | `ensurePapel.ts:26-41`; `ensureAuthenticated.ts:110-114` |
| P5 | ~~`req.user` tem o e-mail do dono~~ | — | **não é mais premissa**: o `email` saiu do `accounts.create` (T1) |
| P6 | O SDK fixado tem `controller`, `capabilities.pix_payments`, `requirements.disabled_reason`, `StripeIdempotencyError`, `StripePermissionError` e `RequestOptions.timeout/maxNetworkRetries` | ✅ | `Accounts.d.ts:473,647-648,2527-2538`; `Error.d.ts:159`; `lib.d.ts:128,132` (stripe 22.5.0, conferido pelo leitor da crítica) |
| P7 | Conta BR com painel completo nasce com `card_payments` e aceita `account_onboarding` | ⚠️ docs sustentam; `AccountLinks.d.ts:61` tem o tipo | conferir em modo de teste (A12). Se falhar, `charges_enabled` falso ⇒ estado ≠ `ativa`, sem dano silencioso |
| P8 | Plataforma brasileira | ✅ declarado pelo Augusto (D8) | configuração |
| P9 | O Connect está ativado na conta da plataforma | ❓ configuração do Augusto | falha vira `503 RECEBIMENTOS_INDISPONIVEL` com log; checklist no `.env.example` |
| P10 | `account.application.deauthorized` chega com `event.account` preenchido | ⚠️ docs sustentam; `Events.d.ts:26` (`account?: string`) | **deixou de ser crítica**: sem o evento, o T4.3 marca `semAcessoDesde` pela releitura |
| P11 | O painel sabe o papel do usuário | ✅ | `CardEstabelecimento.tsx:37-39` |
| P12 | A 0013 usa `stripe_webhook_events` como sinal de saúde | ✅ | `ReconciliarAssinaturasService.ts:244` |
| P13 | `/recebimentos` é alcançável com a assinatura vencida no painel | ✅ | `routes.tsx:129-132` |
| P14 | `carimboDaResposta` é reutilizável fora do Billing | ✅ | `StripeClient.ts:190-197` (função pura exportada) |
| P15 | Conta com acesso revogado devolve erro de código `account_invalid`, e `accounts.list` continua respondendo com a mesma chave | ⚠️ docs sustentam (conhecimento da web) | teste com erro simulado + **conferência real na A12**: (a) desconectar uma conta de teste e ler com a chave normal; (b) repetir com uma chave **restrita sem Connect** e provar que nada é marcado |

## Arquivos por app (criar/alterar)

### contracts
- **criar** `packages/contracts/src/core/recebimentos.ts` + `recebimentos.spec.ts`
- **alterar** `packages/contracts/src/core/index.ts` (export)

### api
- **alterar** `prisma/schema.prisma`: `ContaRecebimento` (+ relação 1–1 opcional em `Tenant`) e
  `StripeConnectEvento`
- **criar** migration `…_0020_conta_de_recebimento` (aditiva)
- **alterar** `src/env.ts` (`STRIPE_CONNECT_WEBHOOK_SECRET`), `.env.example` e `.env.*.example`
- **alterar** `package.json` (script `recebimentos:fumaca`)
- **criar** `src/shared/infra/stripe/verificarEventoStripe.ts` (+ spec)
- **alterar** `src/core/billing/webhookRoutes.ts` (usa o helper e mantém o próprio 503),
  `src/core/billing/services/ProcessarEventoStripeService.ts` (T5b) e `webhook.http.spec.ts` (+ 503
  `COBRANCA_INDISPONIVEL`, + evento com `account` ⇒ ignorado)
- **criar** `src/core/recebimentos/`:
  - `routes.ts`, `webhookRoutes.ts`
  - `http/rateLimitRecebimentos.ts`, `http/rateLimitCadastroRecebimento.ts`, `http/rateLimitWebhookConnect.ts`
  - `services/EscritorContaRecebimento.ts`, `services/traduzirContaStripe.ts`
  - `services/RelerContaStripeService.ts`, `services/ObterContaRecebimentoService.ts`
  - `services/IniciarCadastroRecebimentoService.ts`, `services/ProcessarEventoConnectService.ts`
  - `avisoConfiguracaoRecebimentos.ts` (função pura do aviso de boot)
  - testes: `recebimentos.http.spec.ts`, `recebimentos.semStripe.http.spec.ts` (env sem chave, em
    arquivo próprio porque o `env` é validado na importação), `webhookConnect.http.spec.ts`,
    `recebimentos.gate.spec.ts`, `webhookConnect.gate.spec.ts`, `contaRecebimentoWriters.gate.spec.ts`,
    `traduzirContaStripe.spec.ts`, `EscritorContaRecebimento.spec.ts`, `RelerContaStripeService.spec.ts`,
    `avisoConfiguracaoRecebimentos.spec.ts`
- **alterar** `src/app.ts`, `src/shared/http/routes.ts`, `src/server.ts`
- **criar** `scripts/recebimentos-fumaca.ts`

### painel
- **criar** `src/lib/api/recebimentos.ts`, `src/hooks/useRecebimentos.ts`
- **criar** `src/lib/recebimentos.ts` + `recebimentos.spec.ts`
- **criar** `src/pages/RecebimentosPage.tsx`
- **alterar** `src/routes.tsx`, `src/pages/agendamento/ConfigPage.tsx`, `src/pages/AssinaturaPage.tsx`

### agendar
- nenhum

### specs / system
- **alterar** `roadmap.md`, `glossario.md`, `context-map.md`

## Ordem de execução

contracts → api (schema/migration → teste do 503 do Billing → helper de verificação e T5b, em commit
próprio, com a suíte da 0005 verde → tradução → escritor + gate → releitura → rotas privadas →
webhook Connect → gates → aviso de boot → script de fumaça) → painel (api/hook → lib pura → página →
entradas) → docs de sistema.

## Riscos / rollback

1. **Mexer no webhook do Billing** (helper + T5b). Mitigação: o teste do 503 entra **antes** da
   extração; o helper só produz o 400; tudo num commit isolado, com `webhook.http.spec.ts` e
   `webhookRoutes.gate.spec.ts` verdes. Se algo cheirar mal, o helper fica só no Connect, e a T5b, que
   é uma linha, fica.
2. **Conta órfã** (criada no Stripe, gravação falhou): idempotência de 24 h + `metadata.tenantId`.
3. **A perda de acesso inferida por releitura depende da P15.** Se o Stripe responder à conta
   inacessível com outro código, o ramo não dispara e o comportamento cai no fail-open. É pior, mas não
   é perigoso, e a A12 confere isso. Um falso positivo se desfaz sozinho (`semAcessoDesde`), e trocar
   de conta exige ação do dono **e** uma segunda confirmação.
4. **Carimbo com resolução de segundos**: duas respostas no mesmo segundo empatam (aceito na 0013).
5. **Cache do painel entre sessões.** A chave `["recebimentos"]` não inclui o papel. Numa troca de
   sessão no mesmo navegador, quem garante que o operador não vê os `detalhes` do dono em cache é o
   `limparDadosDaSessao` da 0014 (`lib/sessao.ts:126-129`), que remove toda query menos `auth/me`. A
   tarefa P5 confere isso.
6. **Rollback:** migration aditiva; reverter o código deixa duas tabelas sem leitor. A T5b é
   independente e pode ficar.
7. **Deploy manual:** migration antes do código; envs opcionais.

## Emendas (revisão 2, 2026-09-25)

| Achado | Origem | Onde entrou |
|---|---|---|
| **B1** desconexão sem evento prende o dono | crítica api (bloqueante) | T4.3, T7.5, P10, P15, A8/A9/A13 |
| ordem entre duas releituras | crítica api 2 | T2 `aplicar` (carimbo) |
| volta do cadastro dentro do cooldown | crítica api 3 · painel 1 | T2 `liberarVerificacao`, T7.7, T8 |
| fail-open só para erro do Stripe | crítica api 4 | T4 (guarda + `try` total + `acct` passado) |
| conta recusada presa em "em análise" | crítica api 5 | T3 `recusada`, contrato (7º estado) |
| escritor único com exceção | crítica api 6 · guard iso 2 | T2 (arquivo único) |
| extração do verificador sem rede | crítica api 7 · guard sup 2 | T5 (helper só 400, teste do 503 antes) |
| spec × plano no caminho do webhook | crítica api 8 | spec alinhada a `core/recebimentos/` |
| concorrência não testável sem banco | crítica api 9 | T2 (nota), aceites A5/A9 |
| timeout no webhook / evento engolido | crítica api 10 · guard sup 1 | T4.1 (10 s, sem retentativa, devolve) |
| idempotência com e-mail variável | crítica api 11 | T1 (sem `email`) |
| `sem_conta` na criação | crítica api 12 | T5 (comentário) |
| lacunas de arquivo/teste | crítica api 13 · painel 8 | lista de arquivos, A10, A16 |
| desvio do `execute()` | crítica api 14 | T2 (docstring) |
| P2002 por outra chave | guard iso 1 | T7.3 |
| `metadata` nunca lido | guard iso 3 | gate A6 |
| Billing aceita evento Connect | guard iso 4 | T5b, spec 16b |
| `podeCobrar` × entitlement | guard ent 1 | contrato (docstring), D1 do roadmap |
| teste de comportamento sem entitlement | guard ent 2 | A10 |
| `TRUST_PROXY` | guard sup 3 | A2 |
| exposição por papel | guard sup 4 · painel 6 | T6, contrato (`detalhes`) |
| entradas prometem o que não existe | painel 2 | spec 5b, T8, D1 |
| nome `IniciarCadastroService` já existe | painel 3 | T7 (renomeado), D2 |
| `export type` | painel 4 | contrato |
| aviso some ao limpar a URL | painel 5 | T8 |
| card dentro do formulário | painel 7 | T8 |
| 409 por dado velho | painel 9 | T7.5 |

## Emendas (revisão 3, 2026-09-25: revalidação)

A revalidação deu **GO com ajustes** nos dois validadores. O `invariantes-guard` deu GO em isolamento
e entitlement e GO com ajustes em superfície. Os dois acharam, cada um pelo seu caminho, o mesmo
problema no conserto do B1.

| Achado | Origem | Onde entrou |
|---|---|---|
| a desconexão inferida era **irreversível**, e a confirmação não provava a permissão de Connect (chave restrita) | crítica api (rev. 2) · guard (rev. 2) | T2 (`marcarSemAcesso` × `desconectar`), T3 (entrada do estado), T4 (segue relendo), T4.3 (`account_invalid` + `accounts.list`), T5, T7.4, P15, risco 3 |
| orçamento de tempo do webhook com duas chamadas | guard sup (rev. 2) | T4.1 (4 s por chamada, 8 s no pior caso) |
| `carimboStripe Int` estoura em 2038 | crítica api (rev. 2) | T2 (`carimboStripeEm DateTime`) |
| a T5b gravava linha no ledger do Billing | crítica api (rev. 2) | T5b (antes de `reivindicar`) |
| `retrieve()` sem id não compila | crítica api (rev. 2) | saiu: a confirmação agora é `accounts.list` |
| cache `["recebimentos"]` entre sessões | crítica api · guard (rev. 2) | risco 5, tarefa P5 |
