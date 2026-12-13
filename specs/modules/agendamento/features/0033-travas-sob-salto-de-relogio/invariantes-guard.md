# invariantes-guard — [0033] Travas de negócio sob salto de relógio do Redis

- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta (rodada 1), contra o código atual de `apps/api/src` (staging, `73ac2fe`).
- Data: 2026-10-05.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública | **GO com ajustes** (A1, A2) |
| Fail-closed (transversal) | **GO** |

**Geral: GO com ajustes.** Não achei nenhum cenário plausível de violação. O que sobra são uma premissa errada da spec
sobre o corpo do E3 (A1) e uma regra de log que precisa ficar escrita (A2). Nenhum dos dois é furo de invariante hoje.

---

## 1. Isolamento por tenant — GO

### Cenários tentados

**1a. `pagamento:<id>` sem `tenantId` na chave: o tenant A tranca ou destranca o pagamento do tenant B?**
Para isso, um fluxo do tenant A teria de chegar a um `pagamentoId` de B. Conferi os 5 chamadores e o webhook. Em todos
eles o id sai de uma linha lida com o `tenantId` do contexto:
- `IniciarPagamentoService.ts:112` lê `pagamentoReserva.findFirst({ reservaId, tenantId })`, exige a prova de dono em
  `:113-115` e só depois toma a trava em `:154`.
- `PagarNoLocalService.ts:61-65` lê reserva e pagamento por `{ …, tenantId }`, com prova de posse em `:66-72`, antes
  do `:106`.
- `FinalizarPagamentoService.ts:69-72`: o `execute` lê `sessaoPagamento.findFirst({ id, tenantId })` e tira o
  `pagamentoId` dessa linha (`:74`). Ele é a entrada da situação, do webhook e do job.
- `CancelarReservaPainelService.ts:76-79` lê por `{ reservaId, tenantId }`, com o tenant da sessão do painel, e passa
  para `:91` → `:182`.
- `ReconciliarPagamentosService.ts:141-158`: a varredura seleciona `{ id, tenantId }` e tranca o `p.id` da própria
  linha.
- O id é `uuid()` (`prisma/schema.prisma:986`), único entre tenants, então a chave não fica ambígua.

O "destrancar" também não fura: o `liberar` é compare-and-delete com um segredo `randomUUID` que só o processo dono
conhece (`RedisHoldStore.ts:66-75`). O `comTrava` gera um segredo próprio por chamada (D2), que nunca sai do processo.
**Não falsificado.**

**1b. As chaves `hold:` e `reagendar:` com o tenant certo.**
- `hold:` é montado por `chavesDoHold(tenantId, itens)` (`conferirDonoDoHold.ts:10-12`). No E3 o `tenantId` é o da
  `Entrada` já conferida (`FinalizarPagamentoService.ts:282`), e os itens vêm de `reserva` lida por
  `{ id, tenantId }` (`:245-248`).
- `reagendar:${tenantId}:${reservaId}` (`ReagendarItemService.ts:62`) é tomado **antes** da leitura, com um
  `reservaId` vindo do path. Um operador de A que manda um id de B só tranca `reagendar:A:<idB>`, uma chave que nenhum
  operador de B usa. A leitura vem depois, por `{ id, tenantId }`. Com a 0033 não muda nada além do TTL (30 → 120 s),
  e só dentro do próprio tenant.
- A chave do slot no reagendar (`:192`) leva o `tenantId` da sessão.

**1c. Colisão de segredo no namespace `hold:` (trava × hold do consumidor).**
O E3 e o slot do reagendar seguram chaves `hold:` com o segredo do `comTrava`, que é diferente do `segredoHold` do
consumidor. Os outros caminhos que mexem nessas chaves fazem compare com o `segredoHold`, então nenhum deles consegue
renovar ou apagar a trava:
- `conferirDonoDoHold` (`:24-27`);
- `liberarTravas` da situação (`SituacaoPagamentoService.ts:101`);
- `prolongar` do Iniciar (`IniciarPagamentoService.ts:246-248`).

O inverso também vale: a renovação do `comTrava` não estende um hold de consumidor, porque o `prolongar` é
compare-and-PEXPIRE (`RedisHoldStore.ts:97-99`). **Não falsificado.**

**1d. Vazamento de dado de outro tenant ou de dado pessoal pelo aviso (D6).**
O aviso é `console.warn` do servidor e não volta em resposta HTTP. As chaves só levam ids internos: `pagamento:<uuid>`,
`hold:<tenantId>:<profissionalId>:<ms>`, `reagendar:<tenantId>:<reservaId>`. Os `console.error` de
`FinalizarPagamentoService.ts:110,116,209` já imprimem `tenantId` e ids de sessão, então o nível de exposição é o mesmo.
Nenhum nome, e-mail ou telefone, e cada aviso fala de uma chave só (nunca mistura tenants). Uma ressalva vai em **A2**:
o segredo não pode ir para o log.

### Evidência de que se sustenta
O helper fica em `shared/` e não lê nem grava linha nenhuma. As escritas continuam no escritor único, com `tenantId` e o
status de origem (`pagamentoWriters.gate.spec.ts`).

---

## 2. Entitlement — GO

### Cenários tentados

**2a. Alguma rota passa a alcançar serviço sem portão?**
Não nasce nem muda rota. As que alcançam as travas continuam todas atrás de `comEntitlement`:
- `POST …/pagamento` (`publicRoutes.ts:187-209`);
- `…/pagamento/situacao` (`:212-227`);
- `…/pagamento/no-local` (`:230-244`);
- o reagendar e o cancelar do painel, no router privado com `ensureEntitlement`.

O `comTrava` só entra *dentro* dos serviços, que continuam sendo resolvidos pelos mesmos handlers.

**2b. O `cobranca.gate.spec.ts` continua valendo?**
O gate decide pelo grafo de imports de valor a partir dos handlers (`cobranca.gate.spec.ts:18-35`). Os imports mudam
assim:
- `travaPagamento.ts` troca `./constantes` por `shared/infra/contadores/comTrava`;
- `ReagendarItemService` e `FinalizarPagamentoService` passam a importar `comTrava`.

Pelo plano, `comTrava.ts` importa só `crypto` (um pacote, que o gate não segue) e o **tipo** `HoldStore` (some na
compilação). Nenhuma aresta nova chega ao `StripeClient` nem ao `situacaoCobranca`, então as duas listas exatas não
mudam. O reagendar (privado, sem Stripe) não importa `travaPagamento` e continua fora da lista STRIPE.
**Condição:** o `comTrava.ts` não pode importar nada de `modules/` (D2 / "o shared não importa módulo"). Se importar,
o grafo pode mudar e o gate acusa, o que é o comportamento desejado.

**2c. A exceção do webhook/job (invariantes §2) muda?**
Não. O webhook continua chamando `finalizar.execute` (`ProcessarEventoPagamentoService.ts:72`), e `"ocupado"` vira 503
`PAGAMENTO_OCUPADO` (`:160-162`). O job pula. Nenhum dos dois passa a reconferir ou deixar de reconferir assinatura, e
o limite de 75 min da ocupação não depende da trava (`expiraEm` no banco). **Não falsificado.**

---

## 3. Superfície pública — GO com ajustes

### Quem alcança cada trava pela superfície pública (e com que limite)

| Trava | Rota pública que alcança | Precisa | Rate-limit |
|---|---|---|---|
| `pagamento:<id>` | `POST …/pagamento` (Iniciar) | `segredoHold` (Redis ou hash), `IniciarPagamentoService.ts:113-115` | `rateLimitPublicoCriacao` 10/min/IP (`rateLimitPublico.ts:10-12`), mais o disjuntor por tenant e o teto por IP (`:224-232`) |
| `pagamento:<id>` | `…/pagamento/no-local` | prova de posse (`PagarNoLocalService.ts:66-72`) | 10/min/IP |
| `pagamento:<id>` | `…/pagamento/situacao` → `Finalizar.execute` | hash do `segredoHold` (`SituacaoPagamentoService.ts:49-52`) **e** cooldown no Postgres (`:57-63`) | `rateLimitSituacaoPagamento` 30/min/IP (`:60-62`) |
| `hold:` no E3 | situação (acima), webhook (assinado pelo Stripe), job | o pagamento **pago depois do prazo** da própria reserva | idem |
| `reagendar:` / slot | nenhuma (só o painel autenticado) | — | — |
| token (`…/token/:token/cancelar`) | **não** alcança nenhuma das travas (grep: nenhum `comTravaDoPagamento` / `tentarSegurar` em `CancelarReservaPorTokenService`) | — | — |

### Cenários tentados

**3a. Um anônimo toma `pagamento:` de outra pessoa e prende o pagamento dela por 2–7 min.**
Para tomar a trava, ele precisa passar pela prova de posse da reserva, seja o `segredoHold` contra o Redis ou o hash
gravado. Segredo errado devolve o mesmo 404, antes da trava. Então ele só tranca **o próprio** pagamento. Para segurar
o próprio por 7 min, precisaria de um corpo pendurado no Stripe (o socket que pinga bytes), e quem controla esse socket
é o Stripe, não o cliente. Cada requisição dele dura o tempo dela e solta a trava no `finally`. **Não falsificado.**

**3b. Um anônimo prende um horário (`hold:`) de outra pessoa pela trava renovada.**
O caminho público direto para segurar um `hold:` é o `CriarHold`, que **já** segura qualquer horário livre por **5 min**
(`CriarHoldService.ts:52,191`), sem pagar nada, limitado pelo `holdsip` e por 10/min. A trava do E3 só existe com uma
reserva **paga** e vencida, e só nos instantes **dessa** reserva. Com a 0033 ela dura o tempo do corpo (até 5 + 2 min no
caso patológico, contra 30 s antes). Isso segue dominado pelo vetor já aceito do `CriarHold`: custa dinheiro de
verdade, não escala e não alcança o horário de mais ninguém. **Não falsificado**, mas veja o **A1**: o corpo do E3 não
é "ms", como diz a spec.

**3c. Comparação com hoje (60 s / 30 s → 120 s renovada até 5 min).**
- Iniciar/no-local/painel em espera: 409 por até 120 s depois de um crash, contra 60 s. É fechado, e só afeta o dono.
- Situação: responde pelo banco, sem diferença de exposição.
- Webhook: 503, e o Stripe reentrega. Job: pula.
- `CriarHold`/reagendar no instante do E3: 409 `SLOT_EM_HOLD`. É fechado; na pior hipótese um horário fica
  indisponível por mais tempo, e nunca fica com dois donos.

Em todos os casos a falha continua fechada, e nenhuma resposta passa a expor dado novo.

**3d. A trava maior muda a validação ou a exposição das rotas?**
Não. As entradas continuam com zod e `UuidParam`, e as respostas não mudam. CA7 cobre isso pelos testes existentes.

### Achado que motiva o A1 (premissa errada, não violação)

A spec (inventário, linha da trava `hold:… no caminho tardio`) e o plan (`E3 (Finalizar)`) dizem que o corpo do E3 é
"ms (motor + 1 transação, **sem Stripe**)". **No código não é.** Dentro do `try` do E3
(`FinalizarPagamentoService.ts:284-299`), o ramo "o motor diz que não está livre" (`:291-293`) chama `devolver`, que
roda `reembolsarSeFora` (`:197`). Fora do webhook, esse método chama o Stripe na hora (`:373-380`). O
`ReembolsarSessaoService` faz até 5 chamadas, cada uma com um timeout de inatividade, e não um prazo total (o próprio
inventário da spec diz isso). Na origem `situacao`, que é pública, e no `job`, o corpo do E3 inclui reembolso no Stripe
com as chaves `hold:` dos instantes da reserva seguras.

- **Hoje** o TTL de 30 s corta isso: no máximo 30 s de `SLOT_EM_HOLD` nos instantes que estavam livres (carrinho com
  vários itens, item 1 livre e item 2 não).
- **Com a 0033** a trava é renovada e o bloqueio dura o reembolso inteiro, até 5 + 2 min se o socket pendurar.
- O plan **mantém o `devolver` dentro do corpo** ("O corpo devolve o desfecho (inclusive o `devolver` quando o motor diz
  que o horário não está livre, como hoje)").

Não é DoS de terceiros, porque o disparo exige pagar e ser devolvido (3b). Mas é exatamente o "corpo pendurado segura
recurso público" que o teto da D2 existe para conter, aplicado a uma trava que a spec julgou curta.

---

## 4. Fail-closed — GO

**4a. Redis fora ao segurar.**
O `comTrava` rejeita sem rodar o corpo e solta o que já tomou (D2 e CA5). Os chamadores reagem como hoje:
- Iniciar e no-local: erro;
- painel: 503 `PAGAMENTO_INDISPONIVEL` (`CancelarReservaPainelService.ts:182-195`, com o `.catch` que trata não-`AppError`);
- webhook: erro, e o Stripe reentrega;
- job: o `umaLinha` captura o erro (`ReconciliarPagamentosService.ts:248-251`).

**4b. Redis fora no meio (a renovação falha e o corpo segue).** Tentei três casos:
- **O processo perde só a conexão dele, e outro processo continua falando com o Redis.** A chave vence no relógio do
  Redis 120 s depois da última renovação. Antes vencia em 60 s ou 30 s, então a janela de outro entrar é
  **menor**. Se outro entrar, quem segura o dinheiro é o banco: `updateMany` com status de origem, e `confirmarPago`
  exige sessão `aberta|processando` (achado 6 da 0029). A janela residual de overbooking do E3 já existe hoje, é menor
  com a 0033 e é a mesma família do #165. **Não abre nada novo.**
- **O Redis cai para todos.** Ninguém consegue tomar a trava (`tentarSegurar` rejeita em todos os chamadores) nem criar
  hold. A falha é fechada.
- **O Redis reinicia sem persistência.** A chave some, igual a hoje, e o banco segura.

**4c. Erro ao soltar engolido (mudança de comportamento da trava do pagamento).**
Hoje o `liberar` que lança em `travaPagamento.ts:26` transforma uma finalização feita em erro: o painel responde 503
com a reserva já cancelada. Com a 0033, ele vira um aviso e o desfecho fica mantido. A chave vence pelo TTL e, até lá,
continua fechada. Isso é mais correto e não abre nada.

**4d. Teto da renovação.**
Depois de 5 min a trava deixa de ser renovada e vence 2 min depois. Ela só abre se o corpo ainda estiver rodando aos
7 min. Nesse caso as escritas condicionais seguram, como em R1. É aceitável e está declarado.

---

## Ajustes

- **A1 (superfície: corrigir a premissa e tirar o Stripe do corpo do E3).**
  - Corrigir na spec (inventário e D3) e no plan (`E3 (Finalizar)`): o corpo do E3 **inclui reembolso no Stripe** quando
    o motor recusa o horário e a origem não é o webhook (`FinalizarPagamentoService.ts:291-293` → `:197` → `:373-380`).
  - No T6, o corpo do `comTrava("horario-tardio")` devolve só a **decisão** (`livre` / `indisponivel` / o resultado do
    `confirmarPago`). O `devolver("horario_indisponivel", …)` roda **depois** de soltar as chaves, como o plan já faz no
    ramo `!r.ok`. O `devolver` não toca o horário (cancela a reserva e devolve a sessão), então a ordem não importa
    para a correção, e o corpo volta a ser motor + 1 transação.
  - Acrescentar ao T6 um teste: "motor diz ocupado ⇒ `liberar` das chaves acontece **antes** do reembolso" (espião de
    ordem no `HoldStoreMemoria` × `ReembolsarSessaoService`).
  - O mesmo cuidado vale para o `aposConfirmar` (`:329-350`): hoje ele roda dentro do `try` do E3 (enfileirar a
    notificação e o `updateMany` do consumidor). É curto, mas pode ir para fora do corpo junto.
- **A2 (superfície: nada de segredo no aviso).** No D6/T2, escrever a regra: o aviso interpola **só** o rótulo, a chave e
  `(erro as Error).message`, nunca o objeto do erro. O erro do ioredis carrega `command.args`, e nos scripts de
  `prolongar`/`liberar` isso é `[chave, segredo, …]` (`RedisHoldStore.ts:69-74, 78`). Hoje o segredo do `comTrava` é um
  UUID próprio, mas logá-lo daria a quem lê o log o poder de soltar ou renovar a trava. Estender o C12/CA9: o aviso
  **não contém o segredo** (afirmar com o `randomUUID` espionado ou com um `HoldStore` que lança um erro com
  `command.args`).
- **A3 (entitlement: registrar a condição do gate).** No T2, deixar escrito que `comTrava.ts` só importa `crypto` e
  `type HoldStore`. Rodar o `cobranca.gate.spec.ts` na DoD (já entra em `pnpm --filter @aurea/api test`) e conferir que
  as listas exatas não mudaram.

## O que não precisa mudar

- As chaves continuam como estão. Pôr `tenantId` em `pagamento:<id>` seria só defesa em profundidade: o id é um UUID e
  todo caminho até ele passa por uma leitura com `{ …, tenantId }`. Fora de escopo.
- `invariantes.md` não muda, porque nenhuma regra nova de invariante nasce aqui (como o T10 já prevê).
