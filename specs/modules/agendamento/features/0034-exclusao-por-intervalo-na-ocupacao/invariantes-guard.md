# invariantes-guard — [0034] Exclusão por intervalo na ocupação

- Data: 2026-10-05 · Alvo: `spec.md`, `plan.md`, `tasks.md` (planejamento, antes de codar)
- Código lido: `CriarHoldService.ts`, `ReagendarItemService.ts`, `FinalizarPagamentoService.ts`,
  `EscritorPagamentoReserva.ts`, `IniciarPagamentoService.ts`, `ConfirmarReservaService.ts`,
  `ReservasOcupadasProvider.ts`, `CalcularSlotsService.ts`, `VerificarAgendamentosAfetadosService.ts`,
  `conferirDonoDoHold.ts`, `publicRoutes.ts`, `routes.ts`, `http/rateLimitPublico.ts`, `http/ipAnonimo.ts`,
  `consumidor/semaforo.ts`, `shared/infra/contadores/comTrava.ts`, `shared/http/errorHandler.ts`.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** (uma sugestão de defesa em profundidade) |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO com ajustes** (A1, A2, A3) |
| **Geral** | **GO com ajustes** |

Nenhum cenário consegue cruzar dados de tenant nem furar o portão de assinatura. Na superfície pública, o fail-closed
dos três caminhos (C1–C3) se sustenta. Os ajustes são três: (A1) a espera da trava segura conexões do pool
compartilhado entre todos os tenants; (A2) o argumento anti-DoS da spec se apoia em tetos por IP que um /64 IPv6
contorna; (A3) a premissa do D6 é falsa: **existe overbooking numa instância só**, sem divergência de relógio, nas
transições C4. Isso proíbe escrever "nunca overbooking" no `invariantes.md` §3 como o T10 prevê. **Se esse texto entrar
como está, A3 vira NO-GO na invariante 3.**

## Achados

| id | invariante | severidade | cenário (entrada + estado → efeito) | evidência | ajuste |
|---|---|---|---|---|---|
| A3 | 3 (fail-closed / "nunca overbooking") | **alta** (premissa D6 falsa) | O hold H1 (cliente A, 10:00–11:00) vence em `T`. Às `T-1s` chega o webhook do pagamento de A: o `nucleo` captura `agora = T-1s` e **depois** relê a sessão no Stripe (centenas de ms a segundos). Às `T+0,5s` B pede um hold às 10:30 (chave NX diferente). O motor e a releitura do helper veem H1 vencido e gravam H2. Às `T+2s` roda o `confirmarPago({ tardio: false })`, com `expiraEm > agora` usando o `agora` velho (`T > T-1s`): casa, e H1 vira `confirmada` **sem passar pelo helper**. Resultado: duas reservas sobrepostas, numa instância só e com um relógio só. A mesma janela aparece no prolongar do `IniciarPagamento`, onde o `agora` é capturado antes do `expire` no Stripe (timeout de 4 s) e o `updateMany` revive H1 até o prazo do pagamento, e também no `ConfirmarReserva` (Redis + oferta entre o `agora` e o `updateMany`) | `FinalizarPagamentoService.ts:87` (agora) → `:99-103` (Stripe retrieve) → `:271-272` (confirmarPago não tardio); `EscritorPagamentoReserva.ts:286-292` (`expiraEm: { gt: dados.agora }`); `IniciarPagamentoService.ts:184` → `:204` (`tratarAnterior` → `sessions.expire`, `TIMEOUT_EXPIRE_MS = 4000` em `constantes.ts:41`) → `:236`; `ConfirmarReservaService.ts:73` → `:79,:95` → `:105`; spec D6 ("o único buraco é relógio divergente entre instâncias") | **Preferido:** colocar C4 também sob o helper: `garantirOcupacaoLivre(tx, { ignorar: { reservaId } })` como 1º passo da transação do `confirmarPago` (também no prazo), do `confirmarNoLocal`, do `ConfirmarReserva` e do prolongar (este último numa `$transaction` com o `updateMany`). Sob a trava, a ordem fica serializada: quem chega depois enxerga o outro. O custo é igual ao do E3. Com isso o G2 vira "todo escritor de `confirmada` chama o helper", sem exceção. **Mínimo, se C4 ficar fora:** corrigir o D6, dizendo que a janela vai do `agora` capturado ao `UPDATE`, inclui chamadas ao Stripe e existe com uma instância só; registrar isso no #169; **não** escrever "nunca overbooking" no §3 |
| A1 | 3 (anti-abuso / DoS cruzado) | média | Um atacante dispara em rajada N holds concorrentes para o mesmo profissional P de um tenant, em instantes distintos e livres (durações diferentes geram mais inícios). Cada um passa pelo motor e pela NX e abre uma `$transaction` interativa. Uma conexão segura a trava e as outras **esperam segurando conexões do pool do Prisma**, que é um só para todos os tenants (padrão `num_cpus*2+1`). Enquanto a rajada dura, a vazão do pool cai para a vazão serial da fila de P, e consultas de **outros tenants** esperam pelo `pool_timeout` ou falham com `P2024`/`P2028` (500). Hoje a mesma rajada roda N `insert` em paralelo, sem espera. O efeito é limitado pela quantidade de slots livres de P e pelos tetos por IP (ver A2), mas é amplificação nova, e o argumento da spec ("a espera não segura nada além da própria transação") ignora que a transação **é** uma conexão | plan "Fluxo do garantirOcupacaoLivre" (trava como 1º comando dentro do `$transaction`); spec "Riscos — Pool de conexões"; precedente: `consumidor/semaforo.ts:1-9` (N3 do guard da 0023, "fila no pool do Prisma") | Serializar **antes** de abrir a transação, no processo: um mutex em memória por `chaveDaOcupacao` (no máximo 1 transação em voo por profissional e processo; quem passar de ~2 s na fila recebe `409 SLOT_EM_HOLD` sem tocar no pool) mais um teto global de transações de ocupação em voo (por exemplo ≤ metade do pool). A trava consultiva continua sendo a garantia entre processos. Acrescentar ao T8 um teste: "rajada em P não ocupa mais que K conexões". Opcional: um `lock_timeout` menor (500–1000 ms) |
| A2 | 3 (rate-limit / teto por IP) | média (pré-existente, mas sustenta o argumento da spec) | Um cliente IPv6 roda endereços dentro do próprio /64. O `rateLimitPublicoCriacao` (10/min) usa o `keyGenerator` padrão do express-rate-limit 7.5.1, que pega o `req.ip` inteiro, sem agrupar sub-rede. O teto de 15 slots usa `hashIp(req.ip)`, também sem agrupar. Os dois limites em que a spec apoia a defesa do A1 ficam sem efeito, e o atacante só esbarra no número de slots livres de P | `rateLimitPublico.ts:24-34` (sem `keyGenerator`); `publicRoutes.ts:152` (`hashIp`, não `hashIpAgrupado`); `ipAnonimo.ts:9-16` (o agrupamento /64 já existe e já é usado no pagamento, achado 2 do guard da 0029); spec "Invariantes — Superfície" | Usar `hashIpAgrupado` no teto do hold e `keyGenerator: (req) => grupoDoIp(req.ip)` no `rateLimitPublicoCriacao` (mudança pequena e já testada no 0029). Se ficar fora do escopo, tirar da spec a frase que diz que o rate-limit e o teto por IP limitam o atacante e registrar no roadmap |
| A4 | 3 (fail-closed) | baixa | O `SET LOCAL lock_timeout = '2000ms'` vale para **todo** o resto da transação, e não só para as travas consultivas. No `confirmarPago` tardio, um `updateMany` de sessão, pagamento ou reserva que espere uma trava de linha por mais de 2 s falha com `55P03` fora do helper. Esse erro não é mapeado e propaga. Continua fail-closed (o job retenta e nada é gravado), mas muda o comportamento das escritas de dinheiro sem que a spec diga | plan "Fluxo" (`SET LOCAL` no início); `EscritorPagamentoReserva.ts:272-302` | Depois de tomar as travas, voltar ao padrão (`SET LOCAL lock_timeout TO DEFAULT`) ou declarar o efeito na spec. Teste: um erro de trava de linha no Escritor propaga como erro, e não vira `OcupacaoEmDisputa` |
| A5 | 3 (fail-closed) | baixa | O COMMIT do `reserva.create` chega ao banco, mas a conexão cai antes da resposta e o Prisma lança erro. O `catch` do C1 solta as chaves NX de um hold que **existe**. Não há overbooking: a releitura enxerga o hold no banco. O cliente recebe 500, e o hold fica sem prova de dono até vencer (5 min) | plan C1 (`catch erro → liberarTodas`) | Aceitável; registrar nas notas. Não "corrigir" mantendo as chaves em erro desconhecido, porque isso deixaria chaves presas no caso comum (banco fora antes do commit) |
| A6 | 1 (defesa em profundidade) | baixa | O `update` do reagendar usa `{ id: item.id }`, sem `tenantId`. Hoje é seguro: o item veio de `reserva.itens` lido por `{ id: reservaId, tenantId }` e os ids são uuid. Mas é o único escritor de ocupação cujo `where` não carrega o tenant, e ele também não confere que a reserva continua `confirmada` na hora de gravar (um cancelamento pelo token não toma a trava `reagendar:`) | `ReagendarItemService.ts:93-96,108,171-174`; plan C2 ("Mantido") | Dentro da nova `$transaction`: `tx.reservaServico.updateMany({ where: { id: item.id, tenantId, reservaId, reserva: { status: "confirmada" } } })` com `count === 1`, senão `409 RESERVA_NAO_EDITAVEL` |
| A7 | 3 (gate) | baixa | O G1 e o G2 usam regex sobre chamadas Prisma. Um escritor futuro por SQL cru (`$executeRaw\`UPDATE "ReservaServico"…\``) ou com `status: variavel` passa sem ser visto | plan "Gate" G1–G3 | No G1, procurar também `INSERT INTO "Reserva` / `UPDATE "Reserva(Servico)?"` em raw e proibir `$executeRaw`/`$queryRaw` com esses nomes fora do helper. No G2, `status:` com valor não literal em `data` de `reserva` exige entrada na lista |

## Tentativas que NÃO furaram (o que se sustenta)

### Invariante 1 — Isolamento

- **Chave da trava.** O hash é de `agendamento:ocupacao:<tenantId>:<profissionalId>` (spec D1). Uma colisão de
  64 bits entre tenants só **serializa**: a releitura filtra `tenantId` + `profissionalId` no item (plan, `where` do
  helper), então o resultado e os dados não cruzam. **Canal lateral ou DoS cruzado por colisão:** exige achar
  sha256/64 que colida com a chave de um profissional alheio. Os ids são uuid gerados pelo servidor, o atacante não os
  escolhe e precisaria de ~2^32 criações de profissional para um *birthday* com uma vítima específica. O ganho seria
  uma espera de milissegundos. Inviável e inócuo.
- **profissionalId de outro tenant no carrinho.** O motor roda **antes** da NX e da transação
  (`CriarHoldService.ts:167-184` < `:190` < plan C1). Ele valida a posse com `profissional.findFirst({ id, tenantId })`
  e responde 404 (`CalcularSlotsService.ts:101-108`). O id alheio nunca chega ao helper. Mesmo que chegasse, a chave
  levaria o `tenantId` do slug (outra trava) e a releitura filtraria o tenant, então não haveria leitura cruzada.
- **`ignorar`.** O `itemId` vem de `reserva.itens` lido por `{ id: reservaId, tenantId }` (`ReagendarItemService.ts:93-108`)
  e o `reservaId` vem de `reserva.findFirst({ id: pagamento.reservaId, tenantId })` (`FinalizarPagamentoService.ts:242-245`).
  Um id forjado só tiraria linhas de um conjunto que continua preso a `tenantId`, sem incluir nada de fora.
- **Releitura e predicado único.** `ocupacaoAtivaWhere(agora)` é o mesmo objeto de `ReservasOcupadasProvider.ts:70-75`
  e de `VerificarAgendamentosAfetadosService.ts:92-96`. As duas consultas já têm `tenantId` no item (`:64`, `:89`).
- **SQL cru.** O `SET LOCAL` é uma constante, sem entrada. O `pg_advisory_xact_lock(${chave})` é tagged template
  parametrizado (bigint), sem injeção.

### Invariante 2 — Entitlement

- Nenhuma rota nova. O hold público continua com `rateLimitPublicoCriacao → comEntitlement` (`publicRoutes.ts:143-156`)
  e o reagendar continua no router privado `ensureAuthenticated → withTenant → ensureEntitlement`
  (`routes.ts:98-101`, `:435`).
- A exceção declarada do E3 (webhook/job sem reconferir assinatura, `invariantes.md` §2) **não muda de alcance**. Ela
  continua valendo só para reservas cujo pagamento começou atrás do portão. O helper só **acrescenta** um motivo de
  recusa e não cria ocupação por um caminho novo. A troca da `comTrava` por instante pela trava do banco não abre
  confirmação para reserva que antes não confirmaria por falta de assinatura.
- `cobranca.gate.spec.ts` e `pagamentoWriters.gate.spec.ts` estão no aceite do T6.

### Invariante 3 — Superfície pública (o que se sustenta)

- **Fail-closed nos três caminhos (C1–C3).** Sobreposição ⇒ `409 SLOT_INDISPONIVEL` / devolução. Trava não obtida ou
  deadlock ⇒ `409 SLOT_EM_HOLD` / devolução. Banco fora ⇒ a `$transaction` não abre e nada é gravado. Redis fora ⇒ a
  NX lança antes da transação (já era assim) e nada é gravado. A trava consultiva morre com a transação ou a conexão,
  sem prazo nem relógio, e nunca fica presa.
- **Chaves NX no C1:** o plano solta nos três desfechos (hoje um erro no `reserva.create` as deixava presas por 5 min,
  `CriarHoldService.ts:216-239`). Quando o processo morre entre a NX e a transação, o TTL de 5 min limpa (como hoje).
- **Deadlock:** as travas consultivas são o 1º comando de toda transação que as toma, deduplicadas e em ordem de
  `bigint` (D4). O `findFirst` da releitura não toma trava de linha. Os cancelamentos não tomam trava consultiva. Não há
  ciclo entre banco e Redis, porque toda trava Redis é NX sem espera.
- **Mensagens:** só os textos existentes ("Horário indisponível.", "Horário sendo reservado por outra pessoa."). Um
  `P2010` ou `P2028` não mapeado cai no genérico "Erro interno do servidor." (`errorHandler.ts:45-49`), sem SQL, chave
  nem código do Postgres na resposta.
- **Validação e anti-abuso intactos:** zod + honeypot (`CriarHoldInput`), composição do carrinho e teto de itens
  (`CriarHoldService.ts:81-103`), conflito no carrinho antes de qualquer trava (`:152-164`).
- **Releitura no READ COMMITTED:** a trava vem antes do `SELECT`. Quem gravou sob a mesma chave já commitou quando a
  trava foi liberada, então cada `SELECT` posterior enxerga essa gravação. O argumento do plano está correto.

## Condições para virar GO

1. **A3:** C4 sob o helper (preferido) **ou** o D6 reescrito com a janela correta (uma instância só, `agora` velho
   através do Stripe), #169 atualizado e nenhuma frase "nunca overbooking" sem a ressalva das transições C4.
2. **A1:** fila em memória por profissional (e teto global em voo) antes de abrir a transação, com teste; **ou** o
   risco aceito explicitamente na spec, com números do pool.
3. **A2:** `/64` no teto e no rate-limit do hold, **ou** a frase da spec que depende deles retirada e o item registrado
   no roadmap.
4. A4–A7: recomendados; podem ir para as notas de implementação.

---

## Rodada 2 (2026-10-05)

Alvo: `spec.md`, `plan.md` e `tasks.md` reescritos (C4 sob o helper, `pg_try_advisory_xact_lock` sem espera com até 3
tentativas e pausas fora da transação, READ COMMITTED explícito, reagendar com `updateMany({ id, tenantId, reservaId })`,
gate D8 no molde do `pagamentoWriters.gate`). Reli o código de `PagarNoLocalService.ts`, `EscritorPagamentoReserva.ts`
(`confirmarNoLocal`), `publicRoutes.ts` (rotas confirmar, pagamento e no-local) e `apps/agendar/src/lib/format.ts`, e
conferi a lista fechada de escritores com `grep`.

### Veredito — Rodada 2

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO** (três recomendações de severidade baixa, não bloqueiam) |
| **Geral** | **GO** |

### Status dos achados da rodada 1

| id | status | evidência no novo desenho |
|---|---|---|
| A1 | **resolvido** | spec D1b, plan "Sem espera": o `pg_try_` não bloqueia, cada tentativa segura uma conexão por milissegundos e as pausas (20/60 ms + variação) acontecem com a transação fechada. Uma rajada contra um profissional não esvazia o pool dos outros tenants. O custo restante é de até 3× transações curtas por pedido disputado, um valor limitado |
| A2 | **fora do escopo, registrado** | spec "Escopo — Fora" e T11 (roadmap seção AQ). A spec deixou de usar o rate-limit e o teto por IP como argumento contra o DoS da trava. Aceito |
| A3 | **resolvido** | spec D2 e tabela de cobertura: confirmar, pago no prazo, no local e prolongar passam por `comTransacaoDeOcupacao` + `garantirOcupacaoLivre(ignorar: { reservaId })`. Sob a trava, a ordem fica serializada (quem chega depois vê o outro), e um `agora` velho na releitura só torna a checagem mais conservadora. O T11 só grava "nunca overbooking" com o C4 coberto. Conferi também com várias instâncias: o H2 gravado pela instância adiantada tem `expiraEm` = relógio dela + 5 min, então a atrasada também o vê ativo e recusa (D6 se sustenta para diferenças de relógio menores que o TTL do hold) |
| A4 | **resolvido** | sem `lock_timeout`/`SET LOCAL` (D1b). As travas de linha do Escritor voltam ao comportamento de hoje |
| A5 | **aceito e declarado** | spec "Riscos" |
| A6 | **resolvido** (isolamento) | plan C2: `updateMany({ id: item.id, tenantId, reservaId })` com `count === 1`. Resíduo fora das invariantes: não confere `reserva.status = "confirmada"` na gravação (um cancelamento pelo token concorrente moveria um item de reserva cancelada e dispararia o aviso de remarcação). Opcional: acrescentar `reserva: { status: "confirmada" }` ao `where` |
| A7 | **aceito e declarado** | spec "Riscos". O D8 já cobre SQL cru perto dos nomes das tabelas e plantou o detector (G4). Conferi a lista fechada: o `grep` do detector em `src`/`scripts`/`seed` acha exatamente os 7 arquivos da lista inicial |

### Tentativas novas que NÃO furaram

**Isolamento**
- **Leitura dos itens pelo Escritor.** O `findMany({ where: { tenantId, reservaId } })` corre dentro da transação. O
  `reservaId` vem de leituras com `{ id, tenantId }` (`FinalizarPagamentoService.ts:242-245`; no-local e iniciar pela
  reserva do slug). Com um `reservaId` de outro tenant, a lista vem vazia, nenhuma trava é tomada, nenhuma releitura
  acontece, e o `updateMany` com `tenantId` dá `count 0` ⇒ `TransicaoRecusada` ⇒ `false`. Nada é lido nem gravado fora
  do tenant (ver R2-2 para a defesa em profundidade).
- **`ignorar` no C4:** `reservaId` do `ConfirmarReserva` relido por `{ id, tenantId, status: "hold" }`
  (`ConfirmarReservaService.ts:65-67`); o do `IniciarPagamento` vem de `pagamento.reservaId`, lido com `tenantId`. Um id
  forjado só tiraria linhas de um conjunto que continua preso a `tenantId`.
- **Chave e colisão:** inalterado em relação à rodada 1 (64 bits sobre uuids do servidor). Com o `try_`, uma colisão só
  vira 409 transitório, sem leitura cruzada.

**Entitlement**
- Nenhuma rota nova. Confirmar, pagamento e no-local (`publicRoutes.ts:229-232` e equivalentes) continuam com
  `rateLimitPublicoCriacao → comEntitlement`. O `ocupacao.ts` só importa o Prisma, então não cria aresta nova até o
  `StripeClient` no `cobranca.gate.spec.ts` (o T6 confere). A exceção do E3 / webhook só ganha um motivo de recusa.

**Superfície pública**
- **DoS por try-lock: um atacante deixa o profissional P em disputa contínua para negar holds e confirmações de outros
  clientes do tenant.** Para o pedido legítimo falhar, as 3 tentativas (janela de ~100–150 ms) precisam encontrar a
  chave tomada. Isso exige ciclo de ocupação da trava perto de 100%, ou seja, dezenas a centenas de transações por
  segundo em P. Os caminhos públicos que tomam a trava de P:
  - `CriarHold`: só chega à transação depois do motor ("livre") e da NX de um instante livre. Se dá certo, **consome**
    o slot por 5 min e não pode ser repetido no mesmo instante. Se cai na releitura, precisa de uma corrida com o motor,
    que não é repetível a pedido.
  - confirmar e no-local: exigem um hold próprio e ativo, e só rodam uma vez (o sucesso muda o status). Cair
    repetidamente na releitura exigiria um hold próprio ativo já sobreposto, que o próprio helper impede de existir.
  - pagamento / prolongar: cada ida passa pelo disjuntor do tenant, pelo teto por IP do pagamento (/64), pela trava
    `pagamento:<id>` e por chamadas ao Stripe. Com o mesmo meio, a URL é reaproveitada **antes** do prolongar, sem
    tomar a trava (`IniciarPagamentoService.ts:318-325`).

  Conclusão: um atacante que conseguisse manter a disputa contínua precisaria criar holds em massa, e com isso
  ocuparia os slots de P de qualquer forma. Esse ataque (*squatting*) já existe e é mais forte, e é limitado pelos
  tetos por IP (com o furo do /64 já registrado, A2). A trava sem espera não acrescenta capacidade nova ao atacante.
  Ver R2-1 para o custo de UX.
- **Fail-closed nas rotas públicas novas (D5):** confirmar ⇒ `HOLD_EXPIRADO` / `SLOT_EM_HOLD`; pagamento (prolongar) ⇒
  `devolverTudo` + `HOLD_EXPIRADO` / `SLOT_EM_HOLD`; no-local ⇒ o erro sobe de dentro do `comTravaDoPagamento`, que
  solta a trava `pagamento:<id>` no `finally` (`comTrava.ts:112-120`). Em todos os casos nada é gravado. Webhook e job:
  indisponível ⇒ devolução; disputa ⇒ `"conflito"` sem devolver (CR7). Erro desconhecido ⇒ propaga ⇒ 500 genérico
  (`errorHandler.ts:45-49`), sem SQL, chave ou código do Postgres. A guarda "cliente raiz" (CA9) também cai no 500
  genérico.
- **Sem deadlock nem conexão presa:** o `try_` não espera; uma transação com aquisição parcial desfaz tudo e solta as
  chaves no `ROLLBACK`.
- **Exposição:** os códigos que o consumidor recebe só falam do próprio hold. Não revelam quem ocupa nem o quê, e não
  dizem mais do que `/slots` já mostra.

### Achados novos (todos baixos, não bloqueiam)

| id | invariante | severidade | cenário | evidência | ajuste |
|---|---|---|---|---|---|
| R2-1 | 3 (anti-abuso / UX do fail-closed) | baixa | Uma disputa transitória (legítima, ou causada por um atacante que cria holds em P) na **confirmação do hold do próprio cliente** responde `409 SLOT_EM_HOLD`. O agendar traduz esse código como "Esse horário está sendo reservado por outra pessoa. **Escolha outro.**", e o cliente abandona um hold válido. No C1 a mensagem está certa. No C4 (confirmar, no-local, pagamento) ela empurra o cliente a desistir e torna a disputa um vetor mais eficiente de negar o horário | spec D5 (C4 confirmar/no local/prolongar ⇒ `SLOT_EM_HOLD`); `apps/agendar/src/lib/format.ts:54` | Nas transições C4, mais tentativas (por exemplo 5, com pausas até ~200 ms; são caminhos de baixo volume) **e/ou** responder com um código já existente de "tente de novo em instantes" (por exemplo `PAGAMENTO_EM_ANDAMENTO` no pagamento/no-local, que o agendar já trata como espera). Se nada mudar, declarar o comportamento na spec |
| R2-2 | 1 / 3 (defesa em profundidade) | baixa | `garantirOcupacaoLivre` com `itens: []` passa em silêncio: não toma trava nem relê. Hoje isso só acontece com um `reservaId` errado no Escritor, e o `updateMany` salva (`count 0`). Um chamador futuro que monte a lista errado, porém, gravaria sem exclusão e passaria pelo gate (que só confere que o helper é chamado) | plan "garantirOcupacaoLivre" (laços sobre `itens`) | `itens.length === 0` ⇒ erro de programação (como a guarda do cliente raiz), com teste no T2 |
| R2-3 | 3 (operação) | baixa | Disputa esgotada é invisível para a operação: um 409 a mais, sem registro. Uma tentativa de negar o horário (R2-1) ou uma rajada legítima não aparece | plan `comTransacaoDeOcupacao` | `console.warn("[ocupacao:disputa-esgotada] tenant=… profissional=…")` só com ids, no esgotamento das tentativas |

### O que se sustenta (Rodada 2)

Tudo o que a rodada 1 listou em "O que se sustenta" continua valendo. Além disso: o C4 está fechado; não há conexão
presa nem `P2028` por disputa; o READ COMMITTED é explícito (a releitura enxerga o commit de quem soltou a trava); a
guarda do cliente raiz impede exclusão silenciosa; e o gate lista exatamente os 7 escritores de hoje, classificados.
