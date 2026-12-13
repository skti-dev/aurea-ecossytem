# invariantes-guard — [0020] Conta de recebimento

- Data: 2026-09-25
- Alvo: plano e tarefas (antes da implementação), em duas rodadas.
- Método: tentar montar um cenário concreto de violação para cada invariante, citando `arquivo:linha`.

## Veredito

| Invariante | Rodada 1 (rev. 1) | Rodada 2 (rev. 2) | Depois da rev. 3 |
|---|---|---|---|
| 1. Isolamento por tenant | GO com ajustes | **GO** | GO |
| 2. Entitlement | GO com ajustes | **GO** | GO |
| 3. Superfície pública | GO com ajustes | GO com ajustes | GO (ajustes incorporados) |

Nenhuma rodada encontrou um cenário concreto de um tenant lendo ou escrevendo dado de outro, de
recurso de módulo servido sem assinatura válida, ou de escrita anônima sem assinatura criptográfica.

## 1. Isolamento por tenant

**Sustenta-se:**
- tenant da linha do banco (`ensureAuthenticated.ts:106-114` → `withTenant.ts:18-19`);
- corpo do `POST` `.strict()` vazio;
- toda chamada ao Stripe leva o `acct_` do próprio tenant;
- chave de idempotência com `tenantId`;
- escritas com `tenantId` + `stripeContaId`;
- webhook resolvendo o tenant por `event.account` no nosso banco, só depois da assinatura com o
  segredo **Connect**;
- conta relida conferida contra o `acct_` passado;
- ledger com `tenantId` só de auditoria, como `StripeWebhookEvent` (`schema.prisma:554-565`).

**Ajustes incorporados:**
- `P2002` relido **por tenant**, e recusa se o `acct_` divergir;
- escritor em **arquivo único**;
- gate proibindo leitura de `.metadata` em `core/recebimentos/**`;
- Billing ignorando evento com `event.account`, **antes** de reivindicar. No dev, `stripe listen
  --forward-connect-to` assina os dois fluxos com o mesmo segredo.

**Ramo novo da rev. 2/3 (desconexão inferida):** não pode ser disparado contra outro tenant. O `acct_`
sai da linha do próprio tenant; o gatilho é GET/POST do próprio estabelecimento ou evento assinado; e
a escrita leva `tenantId` + `stripeContaId`.

## 2. Entitlement

**Sustenta-se:**
- `/recebimentos` e o webhook não servem recurso de módulo, com o mesmo desenho de `/assinatura`
  (`subscriptions/routes.ts:19-31`) e `/estabelecimento` (`shared/http/routes.ts:26-33`);
- tenant suspenso cai no `404` do `withTenant`;
- o abuso "criar contas com assinatura vencida" não se sustenta: a conta é reusada, e uma conta nova
  exige desconexão pelo Stripe **e** a ação do dono, com teto de 10/h.

**Ajustes incorporados:**
- `podeCobrar` documentado como "não é entitlement", e a 18b herda o gate "rota de cobrança ⇒
  `ensureEntitlement`" e o teste "conta ativa + vencida ⇒ 402";
- teste de **comportamento** (GET/POST passam com a assinatura vencida) ao lado do gate estrutural.

## 3. Superfície pública

**Sustenta-se:**
- rate-limit por IP antes do handler, com instância própria;
- `express.raw` 1 MB antes do `express.json` (`app.ts:45-51`);
- assinatura antes do banco, 503 sem segredo, idempotência pela PK com devolução;
- resposta fixa, payload não persistido, sem GET, gate irmão (`webhookRoutes.gate.spec.ts:54-94`);
- sem colisão de caminho (Express 4.21, casamento por segmento);
- um anônimo só vê 400/429/503;
- `return_url`/`refresh_url` só de env: sem redirecionamento aberto.

**Ajustes incorporados:**
1. **Evento engolido por reentrega concorrente** (o `retrieve` do webhook sem teto de tempo) ⇒ 4 s
   por chamada, 8 s no pior caso (duas chamadas), sem retentativa, com devolução da reivindicação.
2. Helper de verificação só com o 400; o 503 fica em cada rota, com o teste do 503 do Billing antes da
   extração.
3. `TRUST_PROXY=1` documentado.
4. **Exposição mínima por papel:** `detalhes` só para o dono. Resíduo: o cache do painel entre
   sessões, coberto pela limpeza da 0014 e conferido na P5.

## Fora das invariantes (achado da rodada 2, incorporado na rev. 3)

A confirmação por `GET /v1/account` dava **falso positivo** com chave restrita sem permissão de
Connect e desconectava todos os lojistas de forma **terminal**. A rev. 3 fechou isso com três
defesas: só `account_invalid`, confirmação por `accounts.list` e marca `semAcessoDesde` reversível.
A P15 virou conferência real na A12, com uma chave restrita.
