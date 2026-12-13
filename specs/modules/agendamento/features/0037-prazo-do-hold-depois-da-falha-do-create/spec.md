# [0037] Prazo do hold depois de uma falha do `create`: volta ao que era, só quando nenhum Checkout pode estar vivo

- Status: concluída (mergeada em `staging` em 2026-10-06; testada no browser em 2026-10-07)
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui
- Roadmap: item **#172** (seção AR, levantado na `agendamento/0035`). Branch `fix/0037-prazo-do-hold-depois-da-falha-do-create`,
  a partir de `staging`.

> **Rodada 2** — incorpora `critique.md` (GO com ajustes, CR1–CR9) e `invariantes-guard.md` (GO, GO, GO com ajustes —
> A1). Principal mudança: a escrita condicional confere também **nenhuma sessão viva no pagamento** (D3), porque o
> `prazoReserva` tem resolução de segundo e a igualdade de valor sozinha não prova que a extensão é nossa.

## Problema / motivação

`IniciarPagamentoService.dentroDaTrava` estende o hold **antes** de ir ao Stripe:

| Passo | Onde | O que faz |
|-------|------|-----------|
| 9 | `IniciarPagamentoService.ts:276-285` | travas do Redis até `prazoReserva` (`expires_at + 12 min`, ~43 min) |
| 9b | `:290-321` | `reserva.expiraEm = prazoReserva`, sob a trava da ocupação (0034) |
| 10 | `:324-340` | `novaSessao` (teto de 3 na transação) |
| 11 | `:343-348` | `checkout.sessions.create`; erro ⇒ `falhaNoCreate` (`:622-671`) |
| 12 | `:351-356` | URL fora de `checkout.stripe.com` ⇒ `expire` + `encerrarSessao` + 503 |

Se algo dá errado do passo 10 em diante, a resposta é "tente de novo" (503/422/409) e o hold segue do cliente — mas com o
prazo **estendido**. Se ele desiste, o horário fica preso até `prazoReserva`: ~43 min contra os 5 min de um hold normal
(`CriarHoldService.ts:63`, `HOLD_TTL_MS`). Nenhum Checkout existe para justificar esse prazo. Os `encerrarSessao` de
`falhaNoCreate` são chamados **sem** `liberarReserva` (de propósito: o cliente pode tentar de novo), então nada encurta.

Inventário completo dos desfechos depois do 9b (conferido no código):

| # | Desfecho | Onde | Resposta | Checkout pode estar vivo no Stripe? |
|---|----------|------|----------|-------------------------------------|
| F1 | `novaSessao` ⇒ `null` (teto, ou pagamento fora de `em_andamento`; com a trava `pagamento:<id>` perdida — 0033) | `:337-340` | 409 `LIMITE_DE_TENTATIVAS` | **desta** sessão, não (nem foi criada); de OUTRA execução, talvez — ver D3 |
| F2 | `novaSessao` lança (banco) | `:324` | 500 | não (o `create` nem foi chamado) |
| F3 | `account_invalid` | `:630-639` | 503 | não: o Stripe recusou a requisição (4xx definitivo) |
| F4 | idempotência (`erroDeIdempotencia`) | `:640-646` | 409 `PAGAMENTO_EM_ANDAMENTO` | **sim**: outra requisição com a mesma chave pode estar criando |
| F5 | dados do cliente recusados | `:647-655` | 422 `DADOS_RECUSADOS_PELO_PAGAMENTO` | não (4xx definitivo) |
| F6 | `invalid_request` | `:656-664` | 503 | não (4xx definitivo) |
| F7 | rede / timeout / 5xx / erro antes do `create` dentro do `criarCheckout` | `:665-670` | 503 | **sim**: pode ter nascido sem a resposta chegar |
| F8 | URL nula ou fora de `checkout.stripe.com` | `:351-356` | 503 | nasceu; morto **só se o `expire` deu certo** (hoje `expirarNoStripe` engole o erro, `:673-683`) |
| F9 | `registrarSessao` lança depois de um Checkout criado | `:358` | 500 | **sim** |
| F10 | erro lançado POR DENTRO do `falhaNoCreate` (`encerrarSessao` com o banco fora) | `:631,648,661` | 500 | não, mas a sessão segue viva na nossa tabela — sobe sem desfazer (conservador) |

Notas (CR5): `registrarSessao` com `count 0` não lança e devolve a URL — é **sucesso**, sem desfazer. 401/403/429 do
Stripe (`StripePermissionError`, `StripeRateLimitError`) caem em F7: conservador. F4 é praticamente inalcançável (a
chave `aurea-sessao:<sessao.id>` é nova por pedido) e fica por defesa. O replay do `comChaveDeIdempotencia` só repete
um erro guardado no cache, que prova que a 1ª tentativa falhou (`idempotencia.ts:33-43`); a 2ª dando timeout é F7.
Os detectores de F3/F5/F6 só casam respostas 4xx (`errosStripe.ts:29-51`).

## Decisões

### D1 — Quando o prazo volta: só quando sabemos que nenhum Checkout desta tentativa está vivo

Regra única: **encurta quando nenhum Checkout pode estar vivo** — a mesma razão pela qual os tetos não voltam no
timeout (0029, `:665-666`), mas não a mesma tabela (o F8 não devolve os tetos e passa a encurtar, CR5).

- **Volta:** F1, F2, F3, F5, F6 e F8 **com o `expire` confirmado**. Em todos, o Stripe recusou ou nem foi chamado, ou o
  Checkout foi expirado; o prazo estendido não protege pagamento nenhum.
- **Não volta:** F4, F7, F8 com o `expire` falhando, F9, F10. A sessão pode existir e ser paga (o cliente não tem a URL, mas
  o princípio da 0029 é não apostar nisso: os tetos também não voltam). O hold fica até `prazoReserva`, como hoje — o
  pior caso é o resíduo atual, nunca um Checkout pago com o horário já devolvido à agenda (que viraria `"conflito"` no
  pagamento tardio, E3).
- F8: `expirarNoStripe` passa a devolver se o `expire` foi aceito. Sem confirmação, F8 cai em "não volta".
- F2 (o `novaSessao` lança) entra porque o `create` nem foi chamado, mesmo que a transação tenha commitado sem a
  resposta voltar (a sessão `criando` nunca foi ao Stripe; a próxima tentativa a encerra, `:370-373`).

### D2 — Para qual valor: o que estava lá antes do 9b, com piso de um hold novo e teto no próprio valor gravado

`volta = min(gravado, max(antes, agoraDepois + 5 min))`, onde:

- **`antes`** é o `expiraEm` relido **dentro** da transação do 9b, sob a trava da ocupação, imediatamente antes do
  `updateMany` — o valor exato que este pedido substituiu. Não o do passo 1 (lido fora da trava `pagamento:<id>`, pode
  estar velho) nem "o prazo do hold sem pagamento" (não é guardado em lugar nenhum; reconstruí-lo seria um palpite).
  Quando o `antes` é a extensão de uma execução anterior cujo Checkout foi expirado no passo 5 (troca de meio), o hold
  volta a esse prazo — mais longo que o necessário, mas limitado e nunca maior que o atual.
- **Piso `agoraDepois + 5 min`** (`FOLGA_NOVA_TENTATIVA_MS = 5 min`, o mesmo `HOLD_TTL_MS` de um hold novo): o cliente
  acabou de ouvir "tente de novo" (ou, no 422, "confira o e-mail"). Se o `antes` já passou ou está para passar, voltar a
  ele mataria o hold e a nova tentativa daria `HOLD_EXPIRADO` — punir o cliente por uma falha nossa ou do lojista.
  Cinco minutos é o que qualquer hold novo ganha; desistindo, o horário volta em ≤ 5 min, não em ~43.
  **Nunca grava um valor no passado.**
- **Teto `gravado`**: o desfazer só **encurta**. Se `volta >= gravado` (o `antes` era maior — relógio que voltou — ou o
  piso alcançou o gravado), nada é escrito.

### D3 — A escrita é condicional pelo valor exato gravado E por nenhuma sessão viva no pagamento

Numa transação: `sessaoPagamento.count({ tenantId, pagamentoId, status: { in: SESSOES_VIVAS } })` tem de ser `0`; só
então `updateMany({ where: { id, tenantId, status: "hold", expiraEm: gravado }, data: { expiraEm: volta } })`.

**Por que a segunda condição (rodada 2, A1/CR2):** o `prazoReserva` sai de `expiresAtSeg` (segundos inteiros). Com a
trava `pagamento:<id>` perdida, duas execuções no mesmo segundo gravam o MESMO valor; a que falhou casaria o `where` e
encurtaria por baixo do Checkout vivo da outra. A outra execução tem, nesse momento, uma sessão viva (`criando`,
`aberta` ou `processando`) — é ela que o `count` vê. No caminho normal (trava segura) não há outra sessão viva: o passo
5 encerra a `criando` anterior e expira a `aberta` de outro meio, e a nossa própria já foi encerrada pelo
`falhaNoCreate`/passo 12 antes do desfazer. Mesmo padrão do `liberarReserva` do `encerrarSessao`
(`EscritorPagamentoReserva.ts:213-226`). Consequência aceita: no F2, se a transação do `novaSessao` commitou sem a
resposta voltar, a sessão `criando` órfã é vista e o prazo não volta (conservador).

Se outra execução estendeu depois de nós (trava `pagamento:<id>` perdida, 0033), o `expiraEm` não é mais o nosso
`gravado` e o `count` é 0: o prazo dela fica. Se ela estendeu **antes** e nós sobrescrevemos, o `antes` é o prazo dela —
voltar a ele devolve exatamente o que o Checkout dela precisa (F1 com outro Checkout vivo fica coberto). Reserva já
confirmada, cancelada ou liberada pelo `encerrarSessao` (`expiraEm = agora`) não casa.

### D4 — Onde mora: um método do Escritor classificado como "libera com prazo"

`EscritorPagamentoReserva.encurtarPrazoDoHold({ tenantId, pagamentoId, reservaId, gravado, para })`. O Iniciar continua no "ocupa" do
`ocupacao.gate.spec.ts` e **não** ganha uma segunda escrita de `Reserva`; o método novo entra em
`ESCRITOR_LIBERA_COM_PRAZO` ao lado do `encerrarSessao`, com a justificativa. Ele **não** toma a trava da ocupação:
encurtar não pode sobrepor ninguém.

Para não ser uma isenção por nome, o gate **aperta** (G2c, novo; CR6/3e): todo método em `ESCRITOR_LIBERA_COM_PRAZO`
grava `Reserva` com `status: "hold"` no `where` e `data` **só** com `expiraEm`; o `encurtarPrazoDoHold`, além disso, tem
`expiraEm: <identificador>` (igualdade, nunca `{ gt… }`) no `where` e o guarda `… >= ….getTime()` com `return 0`
**antes** da escrita. O "nunca alonga" fica travado no gate e provado no `EscritorPagamentoReserva.spec`.

### D5 — Um ponto só, fora de `try` que repita, e melhor-esforço

- Os passos 10–12 passam a ser um método (`criarEEntregar`) que **devolve** o desfecho — `{ url }` ou
  `{ erro, encurtar: boolean }` — em vez de lançar. `falhaNoCreate` deixa de lançar e devolve `{ erro, encurtar }`.
- Em `dentroDaTrava`, **uma** chamada: `if (encurtar) await this.desfazerPrazo(...)`; depois `throw erro`. Fora de
  qualquer `try` (lição do CR2 da 0035: um desfazer dentro de um `try` cujo `catch` também desfaz roda duas vezes).
- `desfazerPrazo` **nunca lança**: erro na escrita ⇒ `console.warn` e segue; o desfecho já decidido (409/422/503) não
  vira 500 nem 503 (princípio da 0036, como o `devolverTudo`). Com `count === 1`, chama o `restaurar` da 0035 (que relê
  o banco e espelha o prazo novo nas travas do Redis; também nunca lança). Com `count 0` ou erro, as travas ficam como
  estão — espelham o prazo estendido, que é o que o banco ainda tem.
- Os contadores (`devolverTudo`) continuam onde estão; o desfazer do prazo é independente deles.

### D6 — Relógio

O piso usa `this.relogio.agora()` **relido no desfazer**, depois do Stripe (como o 9b relê dentro da trava, 0035). O
`where` não depende de relógio: casa pelo valor exato. O `restaurar` já relê o relógio por conta própria.

## Resultado esperado (critérios de aceite)

1. F1, F2, F3, F5, F6 e F8 com `expire` aceito: o `expiraEm` volta a `min(gravado, max(antes, agora + 5 min))`, pela
   escrita condicional com `{ id, tenantId, status: "hold", expiraEm: gravado }`; as travas do Redis acompanham.
2. F4, F7, F8 com `expire` falhando, F9 e F10: nenhuma escrita de desfazer; prazo e travas como hoje.
3. A resposta de cada desfecho é **idêntica** à de hoje (status, `code`, mensagem).
4. O desfazer lançando não muda a resposta e não roda duas vezes.
5. `expiraEm` diferente do gravado (outra execução estendeu), ou outra sessão viva no pagamento ⇒ nada muda, travas
   intactas.
6. `volta >= gravado` ⇒ nada é escrito. Nunca um `expiraEm` no passado.
7. Gates `ocupacao`, `travas`, `publicRoutes`, `pagamentoWriters`, `cobranca` verdes **sem afrouxar**; `ocupacao` ganha
   o G2c.

## Escopo

- Dentro: `IniciarPagamentoService` (passos 9b–12, `falhaNoCreate`, `expirarNoStripe`), `EscritorPagamentoReserva`
  (método novo), `constantes.ts` (a folga), `ocupacao.gate.spec.ts` (classificação + G2c), testes de unidade e HTTP.
- Fora:
  - Distinguir, em F7, um erro de banco do `servico.findMany` dentro do `criarCheckout` (antes do `create`) de um erro
    de rede: hoje os dois caem em "pode ter nascido". Conservador, fica como está (resíduo anotado no roadmap).
  - Falhas **antes** do 9b: já compensadas pela 0035.
  - O job que encerra sessões `criando` órfãs: inalterado.
  - Contrato, rota, migration, `agendar`: nada muda.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** a escrita nova tem `{ id, tenantId, status: "hold", expiraEm }` no `where`; a leitura do
  `antes` dentro do 9b, `{ id, tenantId, status: "hold" }`. O `tenantId` vem do `req.tenant` (slug), como todo o Iniciar.
- **Entitlement:** inalterado — a rota segue atrás de `withTenant → ensureEntitlement` e do `cobranca.gate.spec.ts`.
- **Superfície:** pública. A mudança só **encurta** prazo (devolve o horário à agenda mais cedo); nenhuma resposta
  muda, nenhum contador muda. Fail-closed: na dúvida (F4, F7, F8 sem `expire`, F9), nada é encurtado. A escrita não
  toma a trava da ocupação porque não ocupa; o gate G2c trava que ela não pode ocupar.

## Impacto por app

- api: o descrito acima.
- painel / agendar / contracts: nenhum. O `agendar` já trata as respostas como "tente de novo"; a diferença é só que
  o horário, se ele desistir, volta em ≤ 5 min.

## Contratos de API envolvidos

`POST public/:tenantSlug/reservas/:reservaId/pagamento` — sem mudança de contrato nem de resposta.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1 — o piso de 5 min estende um hold que ia vencer.** Só até o `gravado`, que este pedido já tinha gravado; não é
  uma ocupação nova (o 9b já a validou sob a trava). Por isso o método é "libera": em relação ao valor atual, só encurta.
- **R2 — `antes` de uma troca de meio** mantém o prazo da sessão expirada (limitado). Aceito (D2).
- **R3 — F7 conservador** deixa o resíduo de hoje nos timeouts. Aceito: é o mesmo critério dos tetos.
- **R4 — o 9b pode encurtar sozinho (CR3):** com a trava perdida, X grava `P_X < P_Y` por cima de Y. Pré-existente; aí
  `antes > gravado` e o desfazer não escreve. Não piora, não conserta.
- **R5 — "volta ao que era" com piso (CR9):** quando o `antes` está perto de vencer, o hold fica com 5 min a partir da
  falha — mais que o `antes`, menos que o estendido. É a experiência pretendida: dá tempo de tentar de novo.
