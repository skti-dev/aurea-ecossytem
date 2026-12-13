# invariantes-guard — [0041] Vincular a conta Stripe que o lojista já tem

- Data: 2026-11-13 · Alvo: `spec.md`, `plan.md`, `tasks.md` e o código em que se apoiam.
- **Veredito: GO com ajustes.** Nenhuma das três invariantes fura. Os dois ajustes obrigatórios eram do eixo
  **dinheiro** (o plano não cumpria o próprio "fora: trocar uma conta que já cobrou") e entraram como **E1–E3**.

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | GO |
| 2. Entitlement | GO |
| 3. Superfície | GO |
| Dinheiro (pedido extra) | GO depois dos ajustes obrigatórios (E1, E2, E3) |

## Cenários tentados
- **CSRF do OAuth — a conta Stripe do atacante no estabelecimento da vítima:** o `state` só nasce no `POST /vinculo` da
  vítima (cookie + header próprio da core/0034) e é preso a `tenantId`+`userId`; um `?code=ATK&state=…` aberto na sessão
  da vítima dá `count 0` ⇒ `400`, sem Stripe. Não fura.
- **O inverso — a conta da vítima no estabelecimento do atacante:** o `code` cai no navegador da vítima, no
  `redirect_uri` fixo de env; a sessão dela não casa com o `state` do atacante ⇒ `400`. Não fura.
- **`state` de outro tenant/usuário; `acct_` do cliente:** consumo com os dois da sessão; corpo `.strict()`; `acct_` só
  da resposta do `oauth.token` com a chave da plataforma. Não fura.
- **`P2002` / `deauthorize` derrubando outro tenant:** sem desfazer quando há linha viva com o `acct_` (E8); a corrida
  restante exige o mesmo titular autorizando dois estabelecimentos no mesmo instante (R10, aceito).
- **Webhook resolvendo o tenant errado depois da troca:** o tenant continua pelo `@unique`; eventos de pagamento acham a
  sessão por `{ tenantId, stripeContaId, … }`. Não vaza.
- **Entitlement:** rota de conta, como a 0020; cobrar continua atrás de `ensureEntitlement` + `podeCobrar`.
- **Superfície:** nenhuma rota anônima nova; sem redirecionamento aberto; o `code` sai da URL antes de qualquer chamada
  e a página usa `no-referrer`; `CONTA_STRIPE_EM_USO` só responde a quem acabou de autorizar aquela conta e não diz qual
  estabelecimento.

## Ajustes obrigatórios (incorporados)
1. **Troca por marca `semAcessoDesde` sem reconfirmar** podia trocar uma conta que cobrou ⇒ E1: `semAcessoDesde` sozinho
   não basta; só desconectada (terminal) ou nunca cobrou.
2. **Carimbo não atômico e só no `aplicar`** ⇒ E3 (transação) + E2 (porta que confere sessões de pagamento com o `acct_`
   antigo, no início, na pré-checagem e logo antes da escrita).

## Ajustes sugeridos (incorporados)
- `deauthorized` velho derrubando uma conta revinculada ⇒ E5 (`vinculadaEm`).
- Órfã = sem linha VIVA ⇒ E8; R8 (linha desconectada segura o `acct_`).
- Log sem o `code` (`ac_…` redigido) ⇒ E12.
- A conta criada pelo Aurea escolhida no próprio Stripe continua `criada` ⇒ E4.
- Desvio declarado do `tokenOpaco` (consumo antes do efeito) ⇒ E15; R6 (conexão pendurada num timeout).
