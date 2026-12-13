# [0033] Travas de negócio sob salto de relógio do Redis

- Status: concluída (aprovada em 2026-10-05 — rodada 2: critique GO com ajustes, guard GO com ajustes, ajustes incorporados; testada no browser pelo Augusto em 2026-10-05; mergeada em `staging` em 2026-10-05)
- Tipo: correção (robustez de concorrência)
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#162** do roadmap (seção AN), achado da `core/0023`. Branch `fix/0033-travas-sob-salto-de-relogio`,
> saindo de `staging`. Sem rota nova, sem mudança de contrato, sem migration. Toca `shared/infra/contadores`
> (nasce o helper da trava renovada).
>
> **Rodada 2** (2026-10-05): incorpora o `spec-critique` (NO-GO ⇒ CR1–CR10) e o `invariantes-guard` (GO com
> ajustes ⇒ A1–A3). Mudou: o corpo da trava do E3 só **decide** (D2b); teto da renovação por **contagem de ticks**;
> testes C6/C8/T5 com durações que de fato provam; a trava do slot do reagendar e do E3 não é "redundância" (#165).

## Problema / motivação

O Redis conta o `PX` pelo próprio relógio. No dev, o relógio da VM do Docker (`aurea-redis`) salta ~31 s para a
frente várias vezes por dia (memória `seabratech-bullmq-missing-lock-relogio`): toda chave viva perde 31 s naquele
instante. Uma trava com ≤ 31 s restantes expira na hora. A `core/0023` resolveu isso para as travas do BullMQ
(120 s renovada a cada 30 s ⇒ tolerância de ~90 s). As travas de negócio do agendamento continuam expostas.

Em prod a causa equivalente é rara (pausa do processo **não** afeta o `PX`; um relógio de servidor corrigido para a
frente afeta), mas o inventário abaixo achou um problema que **não depende do salto**: o corpo da trava do pagamento
já pode passar dos 60 s dela.

### Inventário (grep `tentarSegurar`, `"PX"`, `pexpire`, `prolongar`, `incrementarPorIp`)

Todo prazo em chave Redis passa pelo `HoldStore` (`shared/infra/contadores/RedisHoldStore.ts`). O `express-rate-limit`
usa o MemoryStore do processo (relógio do Node, não afetado). O cooldown da situação (`COOLDOWN_SITUACAO_MS`) e os
códigos de acesso da 0023 moram no **Postgres**, com o `Relogio` da api — também não afetados.

#### Travas (o salto pesa)

| Trava | TTL | Corpo (pior caso) | Se expirar no meio | O que segura hoje | Veredito |
|---|---|---|---|---|---|
| `pagamento:<id>` (`TRAVA_PAGAMENTO_MS`, `travaPagamento.ts`) | 60 s | **job ~60 s**, iniciar ~54 s, no-local/painel ~32 s, situação ~21 s, webhook ~8 s | 2 chamadores no mesmo pagamento | banco: toda transição é `updateMany` com status de origem (`EscritorPagamentoReserva`); `confirmarPago` exige sessão `aberta\|processando` e `devolverSessao` exclui `paga` ⇒ o **achado 6** ("confirmada com o dinheiro devolvido") está seguro pelo banco | **bug real em 3 cenários** (abaixo) |
| `hold:…` no caminho tardio (`TRAVA_TARDIA_MS`, `FinalizarPagamentoService.ts:42`) | 30 s | motor + `confirmarPago` (ms). ⚠️ Hoje o `devolver` (que pode **reembolsar no Stripe**), o `aposConfirmar` e a releitura saem como `return <promessa>` **sem `await`** dentro do `try/finally` (`FinalizarPagamentoService.ts:287/292/295/296`): rodam fora da trava, porque o `finally` solta antes | um `CriarHold` no mesmo instante passa (a reserva vencida não ocupa no banco) e o `confirmarPago(tardio)` não reconfere sobreposição ⇒ **overbooking** | só a trava | **bug real** (janela de ms; com 30 s de TTL, qualquer salto durante o corpo a derruba) |
| `reagendar:<tenant>:<reserva>` (`LOCK_TTL_MS`, `ReagendarItemService.ts:26`) | 30 s | ms (leitura + motor + update) | 2º operador lê os itens antigos ⇒ reabre a corrida da 0027 (cliente em dois lugares) | nada no banco (R3 da 0027, aceito por "corpo curto") | **bug real** (mesma janela) |
| `hold:…` do novo slot no reagendar (`LOCK_TTL_MS`, `:193`) | 30 s | só o `update` (ms) | quase nada a mais | barra só um `CriarHold` que já fez o NX e ainda não gravou | **parcial, independente do TTL**: a chave é solta logo depois do `update`, e um `CriarHold` que leu o motor antes da gravação e faz o NX depois do `liberar` passa (`CriarHoldService.ts:165-200`: motor primeiro, NX depois). O mesmo vale para o E3 depois do `confirmarPago`. Vai para o #165 |

Os três cenários reais da trava do pagamento, todos sem perda de dinheiro (o Stripe e o banco seguram):

- **(b) E3 em paralelo:** A segura as travas do horário; B (a mesma sessão) não consegue e devolve com
  `horario_indisponivel` + cancela a reserva. Se B grava primeiro, o `confirmarPago(tardio)` de A cai: **um pagamento
  que podia confirmar é devolvido** e o cliente perde o horário (o lojista paga a tarifa).
- **(d) Dois Checkouts:** dois `Iniciar` (ou `Iniciar` × painel) criam sessões diferentes (chaves de idempotência por
  sessão). Se o cliente paga as duas, a segunda é devolvida; perde-se a tarifa.
- **(e) Job × Iniciar:** o `encerrarSessao(liberarReserva)` do job não vê a sessão que o `Iniciar` ainda não gravou e
  põe `expiraEm = agora` por cima do prolongamento — libera o horário com o cliente no Checkout.

**O orçamento da 0029 (T5.4) ficou velho.** O plano somou só o caminho de criação do `Iniciar` (27 s). Faltou o
`nucleo` do Finalizar rodado por dentro da trava: ele relê duas vezes, e reembolsar custa até 5 chamadas (`list`,
`create` ×2 pela retentativa do cache, `list` ou `relerConta` ×2). E o `timeout` do SDK do Stripe é
`req.setTimeout` (**inatividade do socket**, `NodeHttpClient.js:46`), não prazo total: nenhuma soma de timeouts é
teto provado.

#### Holds (o banco segura)

| Chave | TTL | Se perder 31 s | Veredito |
|---|---|---|---|
| hold do horário (`HOLD_TTL_MS`, `CriarHoldService.ts:52`) | 5 min | outro pedido é barrado pelo **banco**: o motor conta `Reserva` em `hold` com `expiraEm > relogio.agora()` (`ReservasOcupadasProvider.ts:70-75`) e nem chega ao `SET NX`. O dono perde o `confirmar` nos últimos ≤ 31 s (`conferirDonoDoHold` ⇒ `HOLD_EXPIRADO`) | **sem overbooking**; falha fechada no dono |
| hold prolongado pelo pagamento (`IniciarPagamentoService.ts:235-254`) | até 43 min (teto 75) | o `Finalizar` dentro do prazo decide **só pelo banco** (`expiraEm`); um novo `Iniciar` recupera pelo hash do segredo | **sem overbooking**; falha fechada (1ª ida ao pagamento nos últimos ≤ 31 s) |

#### Marcas e contadores (inofensivos)

| Chave | Prazo | Efeito de −31 s | Por que é inofensivo |
|---|---|---|---|
| `notif:enviado:<jobId>:<criadoEm>` | 24 h | cobre 23 h 59 min 29 s | a pior janela de reprocessamento é 2 × 150 s = 5 min (W6 da 0023); a falha libera a marca |
| `notif:aviso:pausa:<tenant>` | 1 h | 2º e-mail de pausa 31 s antes | −0,86% da janela |
| tetos `notif:destino`, `notif:tenant`, `notif:aviso:*`, orçamento do e-mail, `consumidor:codigo:*`, `pagamentotenant`, `pagamentoip` | 1 h | janela −0,86% | anti-abuso aproximado por natureza |
| `consumidor:entrar:<email>` | 24 h | −0,04% | idem |
| `auth:senha:troca:<userId>` | 15 min | o teto de 5 falhas reabre 31 s antes (−3,4%) | idem |
| `holdsip:<tenant>:<ip>` | 10 min | −5,2% (a menor janela) | idem; o teto continua limitando a taxa |

Vários saltos por dia somam (N × 31 s), e nenhum desses contadores promete exatidão. Nenhuma mudança.

## Decisões

| # | Pergunta | Decisão |
|---|----------|---------|
| D1 | Margem × renovação | **Renovação** (com uma trava de 120 s). Margem sozinha não se prova: o corpo do pagamento não tem teto (timeout = inatividade) e o pior caso estimado já iguala o TTL de hoje |
| D2 | Onde mora | **Um** helper, `comTrava(holds, { rotulo, chaves }, corpo)`, em `shared/infra/contadores/comTrava.ts`, sobre o `prolongar` (compare-and-PEXPIRE) que já existe. Nenhum timer nos serviços |
| D3 | Números | **Constante** `TRAVA_DE_NEGOCIO = { duracaoMs: 120_000, renovarACadaMs: 30_000, renovacoesMaximas: 10 }`, igual à 0023: tolerância `duracao − renovação` = **90 s** (3× o salto); a renovação para depois de **10 ticks** (~5 min de corpo, 5× o pior caso de ~60 s), e a trava some ≤ 2 min depois. Não é env |
| D4 | Quem migra | As **4** travas de corpo limitado: pagamento, tardia, reserva do reagendar e slot do reagendar. `TRAVA_PAGAMENTO_MS`, `TRAVA_TARDIA_MS` e `LOCK_TTL_MS` deixam de existir |
| D5 | Holds e marcas | **Sem mudança** (o banco segura; ver o inventário). Registrado por quê |
| D6 | Trava perdida | Aviso `[trava:<rótulo>] ⚠️ …` com a **chave** (só ids), na renovação que falha e no `liberar` que já não era dono. `liberar` passa a devolver `boolean` |
| D7 | Coerência | Teste no molde de `TRAVA_DOS_WORKERS` (tolerância ≥ 90 s e ≥ 2,9 × salto) + prova de comportamento: corpo de 4 min 30 s sobrevive a saltos de 31 s |
| D8 | Gate | `travas.gate.spec.ts`: `.tentarSegurar(` (chamada, não a definição do método) só numa lista fechada de arquivos; trava de negócio nova passa pelo `comTrava` |
| D9 | Testes | Sem Redis: `HoldStoreMemoria` + `vi.useFakeTimers` (`setSystemTime` adianta o relógio do store sem disparar timers = o salto) |

### D1. Por que renovar, e não só aumentar o TTL

A conta "timeouts somados < trava − tolerância" (o molde pedido) **não fecha** para o pagamento, e não por pouco:

- pior corpo do job: `retrieve` 8 + `expire` 4 + `retrieve` 8 + reembolso 5 × 8 = **60 s**;
- para tolerar 90 s de salto só com margem, a trava teria de ser **≥ 150 s**, e ainda assim sem prova, porque cada
  `timeout` limita a inatividade do socket, não a duração da chamada.

Com renovação, a segurança deixa de depender do tamanho do corpo: enquanto o processo vive, a trava nunca tem menos
de `duracao − renovação` = 90 s restantes. O orçamento dos timeouts continua importando, mas para outra coisa: quanto
tempo os outros esperam (409/503), não se a trava segura.

Para as três travas de corpo curto (ms), 30 s bastaria **se não houvesse salto**; com salto, qualquer valor ≤ 31 s cai
na hora. Elas entram no mesmo helper por uniformidade (um lugar, um número, um aviso), e o corpo curto não chega a
renovar (a primeira renovação é aos 30 s).

### D3. O custo do TTL maior: processo morto segurando a trava

A renovação para quando o processo morre; a trava some no TTL. Hoje 60 s (pagamento) e 30 s (as outras); passa a
120 s. Todos os chamadores **falham fechado**, nenhum atropela:

| Trava | Quem espera | Reação | Antes → depois |
|---|---|---|---|
| pagamento | cliente no `Iniciar`/no-local; lojista no painel | 409 `PAGAMENTO_EM_ANDAMENTO` | 60 → 120 s |
| pagamento | webhook | 503 `PAGAMENTO_OCUPADO`, a reivindicação do ledger volta, o Stripe reentrega (backoff dele, minutos) | sem diferença prática |
| pagamento | tela de retorno (situação) | responde o banco | 60 → 120 s |
| pagamento | job | pula; volta na próxima rodada (5 min) | sem diferença |
| tardia | `CriarHold`/reagendar naquele horário | 409 `SLOT_EM_HOLD` | 30 → 120 s (o corpo é ms: só o motor e uma transação — D2b) |
| reserva do reagendar | operador do painel | 409 `RESERVA_EM_ALTERACAO` | 30 → 120 s |
| slot do reagendar | idem tardia | 409 | 30 → 120 s |

Processo morto com trava na mão é raro: o corpo das três curtas dura ms, e o restart do dev já é gracioso
(`core/0024`). ⚠️ Residual aceito: um pagamento que fica 2 min "em andamento" depois de um crash pode empurrar a
confirmação para o caminho tardio se a reserva vencer nesse meio — a folga é de 12 min
(`MARGEM_RESERVA_ALEM_DA_SESSAO_MS`).

### D2. O helper

```
comTrava(holds, { rotulo, chaves }, corpo) → { ok: true, valor } | { ok: false }
```

- Segura as chaves **deduplicadas e em ordem** (ordenadas; nenhuma espera ⇒ sem deadlock; uma chave repetida se
  bloquearia sozinha — CR9) com um segredo próprio (`randomUUID`).
  Uma ocupada ⇒ solta as já tomadas e devolve `{ ok: false }`, sem rodar o corpo.
- Redis fora ao segurar ⇒ **rejeita** (fail-closed, como hoje), soltando o que tomou.
- Enquanto o corpo roda: `setInterval(renovarACadaMs)`, com `unref()`, sem ticks sobrepostos, faz `prolongar` de
  cada chave para `duracaoMs`. `false` ⇒ aviso de trava perdida (uma vez por chave). Erro do Redis ⇒ aviso e tenta no
  próximo tick. O corpo **não** é interrompido: as escritas do banco são condicionais, e abortar no meio de uma
  chamada ao Stripe seria pior.
- **Teto da renovação** (CR2): os ticks 1–10 renovam; o 11º para o timer e avisa uma vez
  (`… corpo passou de ~5 min; a trava deixa de ser renovada`). Conta **ticks**, não relógio: o `Date.now` é o que o
  teste adianta para simular o salto (contaria o salto como tempo de corpo), e o `performance.now` não é falsificado
  pelo Vitest por padrão. Sem isso, um corpo pendurado (um socket que pinga bytes
  e nunca estoura o timeout de inatividade) seguraria o pagamento para sempre — webhook 503 e cliente 409 sem fim.
  Com o teto, o pior bloqueio é 5 + 2 = 7 min, e só nesse caso patológico.
- No `finally`: para o timer e solta as chaves, **sem** esperar um tick em voo (CR8: os comandos vão em ordem pela
  mesma conexão, e o ioredis do hold não tem `commandTimeout` — esperar um `prolongar` pendurado prenderia a resposta). `liberar` falso ⇒ aviso (se a perda não foi avisada na renovação).
  Erro ao soltar ⇒ aviso, **sem** trocar o desfecho (a regra que o `soltarReserva` da 0027 já seguia: o TTL limpa).
  ⚠️ Muda a trava do pagamento, que hoje propagaria o erro do `liberar` e transformaria uma finalização feita em erro.
- O corpo que lança: solta e repassa o erro.
- **Avisos** interpolam só o rótulo, a chave e `(erro as Error).message` — nunca o objeto do erro: o erro do ioredis
  carrega `command.args`, com o segredo (A2).
- **Imports** do `comTrava.ts`: só `crypto` e o tipo `HoldStore` (A3). Assim nenhuma aresta nova chega ao Stripe e as
  listas exatas do `cobranca.gate.spec.ts` não mudam.
- O erro do `liberar` engolido vale também para o slot do reagendar: hoje um erro ao soltá-lo, **depois** do `update`
  feito, vira 500 (e o operador repetiria um reagendamento já gravado); passa a aviso (CR10). Declarado.

### D2b. O corpo da trava só decide (CR1, A1, CR6)

No E3 de hoje, o `try/finally` segura as chaves do horário, mas só o motor e o `confirmarPago` rodam **dentro**: o
`devolver`, o `aposConfirmar` e a releitura `nucleo(entrada, true)` são `return <promessa>` sem `await`, e o
`finally` solta antes de eles andarem. O `comTrava` aguarda o corpo. Migrar o bloco como está mudaria o desfecho: a
releitura tentaria tomar as **mesmas** chaves, ainda presas pela execução de fora, receberia `{ ok: false }` e
**devolveria um pagamento que hoje confirma** (o teste "tardio com count 0 duas vezes ⇒ conflito" quebraria). E o
`devolver` pode reembolsar no Stripe (até ~40 s), prendendo os horários do carrinho durante o reembolso.

Regra: **o corpo devolve uma decisão; as ações rodam depois de soltar.** No E3, o corpo faz `horarioLivre` +
`confirmarPago` e devolve `"confirmado" | "indisponivel" | "nao_gravou"`. Fora: `!ok` ou `"indisponivel"` ⇒
`devolver`; `"confirmado"` ⇒ `aposConfirmar`; `"nao_gravou"` ⇒ releitura ou `conflito`. É a ordem efetiva de hoje,
agora explícita.

Os outros corpos já aguardam tudo o que fazem (`comTravaDoPagamento` faz `await corpo()`; o reagendar aguarda o
`moverItem` e o `update`), então não mudam.

`comTravaDoPagamento` continua existindo (assinatura igual), agora sobre o `comTrava` com rótulo `pagamento`. Ele
segue **não reentrante**: quem já segura chama o `nucleo`.

### D6. O aviso

`console.warn`, o padrão da api (sem logger dedicado), no formato da 0023:

- `[trava:pagamento] ⚠️ trava perdida durante a execução (pagamento:<id>) — outro processo pode ter entrado.`
- `[trava:pagamento] ⚠️ trava já não era deste processo ao soltar (pagamento:<id>).`
- `[trava:pagamento] ⚠️ falha ao renovar (…): <mensagem do erro>` / `… falha ao soltar …`

Só o rótulo e a chave. As chaves só têm ids (`pagamento:<id>`, `hold:<tenant>:<profissional>:<ms>`,
`reagendar:<tenant>:<reserva>`) — nenhum nome, e-mail ou telefone. Rótulos: `pagamento`, `horario-tardio`,
`reagendar-reserva`, `reagendar-horario`. Com tolerância de 90 s, um aviso desses significa salto > 90 s, event loop
parado > 90 s ou Redis fora no meio — o mesmo sinal que o `Missing lock` passou a ter depois da 0023.

### D5. Por que o hold não muda

Perder 31 s do hold **não abre overbooking**: quem decide se o horário está ocupado é o `Reserva.expiraEm` no
Postgres, pelo relógio da api. O efeito é o dono perder o horário nos últimos ≤ 31 s, e só os holds que estavam
nesse trecho no instante do salto. Rejeitado: a chave do hold com prazo maior que o `expiraEm` (só troca quem perde,
do dono para o próximo cliente, por até 90 s) e renovação do hold (não é trava de corpo; é prazo de checkout).

## Resultado esperado (critérios de aceite)

- [ ] **CA1** As 4 travas de corpo limitado passam pelo `comTrava`; `TRAVA_PAGAMENTO_MS`, `TRAVA_TARDIA_MS` e
  `LOCK_TTL_MS` não existem mais; nenhum número de TTL de trava fora de `TRAVA_DE_NEGOCIO`.
- [ ] **CA2** Coerência: `renovarACadaMs < duracaoMs`; `duracaoMs − renovarACadaMs ≥ 90 000` e `≥ 2,9 × 31 000`;
  `renovacoesMaximas × renovarACadaMs ≥ 5 × 60 000` (o pior corpo estimado do pagamento).
- [ ] **CA3** Prova: um corpo de 4 min 30 s, com saltos de 31 s (inclusive logo antes de uma renovação), termina com a
  chave ainda do mesmo dono e nenhum aviso; nenhum outro chamador consegue a trava nesse tempo.
- [ ] **CA4** Salto > tolerância (95 s): um aviso `[trava:<rótulo>] … perdida`, o corpo termina, e o `liberar` **não**
  apaga a chave de quem entrou depois.
- [ ] **CA4b** Corpo de 8 min: os ticks 1–10 renovam (o último aos 300 s); o 11º (330 s) avisa uma vez e para o timer;
  a chave vence aos 420 s — outro chamador consegue a trava antes de o corpo terminar.
- [ ] **CA5** Ocupada ⇒ `{ ok: false }`, corpo não roda, nada alheio é solto; Redis fora ao segurar ⇒ rejeita
  (fail-closed); erro ao renovar ou soltar ⇒ aviso, desfecho mantido; corpo que lança ⇒ solta e repassa; timer
  sempre limpo.
- [ ] **CA6** `liberar` devolve `true` se era dono e apagou, `false` senão (Redis e memória).
- [ ] **CA7** Os chamadores mantêm o comportamento de hoje com a trava ocupada (`ocupado`/409/devolução no E3/pula),
  pelos testes existentes, ajustados só onde citavam `60_000`.
- [ ] **CA8** Gate: `.tentarSegurar(` só em `comTrava.ts`, `CriarHoldService.ts`, `IniciarPagamentoService.ts` (re-trava
  do hold por NX) e `ProcessarNotificacaoService.ts` (marcas).
- [ ] **CA9** Avisos sem dado pessoal e sem o segredo (só rótulo, chave e a mensagem do erro), afirmado em teste.
- [ ] **CA10** E3 (D2b): as chaves do horário são soltas **antes** do `devolver`/`aposConfirmar`/releitura; tardio com
  `confirmarPago` falso e depois verdadeiro ⇒ `pagamento_confirmado`; tardio com count 0 duas vezes ⇒ `conflito`
  (como hoje).
- [ ] **CA11** Uma trava de pagamento com corpo **maior que o TTL** (4 min) e salto de 31 s segue exclusiva até o fim;
  com a renovação desligada, esse teste cai (CR4).

## Escopo

**Dentro:** helper `comTrava` + `TRAVA_DE_NEGOCIO`; `liberar` com `boolean`; migração das 4 travas; testes de
coerência, comportamento e gate; comentário de `constantes.ts` (o orçamento dos timeouts passa a limitar a espera, não
a segurança); docs (roadmap, glossário, CLAUDE.md da api, memória).

**Fora (vão para o roadmap, seção AP):**
- **#165** chave do hold **por instante**, não por intervalo: serviços de durações diferentes geram inícios
  diferentes que se sobrepõem (`gerarSlots.ts:57`, passo = duração + intervalo); dois `CriarHold` concorrentes pegam
  chaves diferentes e os dois passam pelo motor antes de qualquer `insert`. Nenhuma constraint no banco
  (`schema.prisma` só tem `@@index`). Vale também para o slot do reagendar e o E3 (sem reconferir sobreposição), e
  para a ordem "motor → NX" do `CriarHold`: a chave do slot é solta logo depois de gravar, e um hold que leu o motor
  antes da gravação e faz o NX depois passa (CR5). Caminhos: constraint de exclusão (`tstzrange` + `btree_gist`) por
  profissional, ou manter a chave até o TTL depois de gravar. **Overbooking real, independente do relógio.**
- **#166** `agora` do `Finalizar` lido **antes** do `retrieve` (`FinalizarPagamentoService.ts:90` × `:103`, até 8 s no
  job): o passo 6 pode confirmar, sem trava do horário, uma reserva vencida há segundos.
- **#167** o `Iniciar` estende o `expiraEm` no banco antes do `prolongar` no Redis, sem desfazer se o `prolongar` falha
  (`IniciarPagamentoService.ts:235-253`): horário preso por até ~43 min se o cliente desistir.
- **#168** miudezas: o `devolver` do Finalizar ignora o `boolean` do `devolverSessao` (rótulo
  `pagamento_devolvido` no ledger sem ter devolvido); o job conta `sessoesVencidas++` também com `"ocupado"`.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** inalterado. As chaves continuam as mesmas (`reagendar:` e `hold:` com o `tenantId` da
  sessão; `pagamento:<id>` só é alcançado depois de ler o pagamento por `{ id, tenantId }`). A trava não lê nem grava
  dado; as escritas seguem pelo escritor único com `tenantId` e status de origem. O helper é `shared/` e não conhece
  tenant.
- **Entitlement:** inalterado. Nenhuma rota nova; os portões seguem antes dos serviços. A exceção declarada (webhook e
  job sem reconferir assinatura) não muda.
- **Superfície:** nenhuma rota nova nem alterada. A trava continua **fail-closed** (ocupada ⇒ 409/503/pula; Redis fora
  ⇒ erro). Muda só quanto tempo um processo morto bloqueia (D3), sempre fechado. Os avisos não expõem dado pessoal.

## Impacto por app

- **api:** `shared/infra/contadores/` (`comTrava.ts` novo, `HoldStore`/`RedisHoldStore`/`HoldStoreMemoria` com
  `liberar: boolean`, gate novo); `modules/agendamento/services/pagamentos/` (`travaPagamento.ts`, `constantes.ts`,
  `FinalizarPagamentoService.ts`); `services/reservas/ReagendarItemService.ts`.
- **painel / agendar / contracts / ui:** nada.

## Contratos de API envolvidos

Nenhum.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1** Event loop parado > 90 s (ou salto > 90 s, host hibernado) ainda perde a trava. Agora vira aviso; o banco
  continua segurando o achado 6. Idem um corpo que passa de 5 min (teto da renovação).
- **R2** Mais tempo bloqueado depois de um crash (D3). Aceito.
- **R3** Um timer por trava ativa (no máximo dezenas). `unref()` para não segurar o desligamento (`core/0024`).
- **R4** O `prolongar` por tick é 1 comando por chave a cada 30 s — desprezível.
- **R5** #165 é mais grave que este item e independe do relógio; sugiro priorizá-lo logo depois.
