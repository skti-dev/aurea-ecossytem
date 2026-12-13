# spec-critique — [0033] Travas de negócio sob salto de relógio do Redis

- Data: 2026-10-05
- Leitor adversarial: api (único app afetado), independente de quem escreveu o plano
- **Veredito (rodada 1): NO-GO — confiança alta**
- Motivo: uma premissa do plano é falsa (CR1: "o `devolver`/`nucleo` do E3 roda dentro da trava, como hoje") e a
  migração do E3 do jeito descrito **muda o desfecho de dinheiro**: o caminho de releitura passa a se bloquear na
  própria trava e devolve um pagamento que hoje confirma. Um teste existente já pega isso (o CA7 cai). O conserto é
  pequeno e fica numa rodada. Além disso, o desenho dos testes C6/C8/T5 não prova o que diz (CR2–CR4).

## Dimensões

| Dimensão | Resultado |
|----------|-----------|
| Produto | Resolve o problema certo. A renovação é a resposta certa para o pagamento (D1 se sustenta: o `timeout` do SDK é por inatividade e a soma dos timeouts não limita nada) |
| Direção cross-app | Só api; sem contrato nem migration. O helper fica em `shared/` e não importa nada de módulo ✅ |
| Invariantes | Intocadas. As chaves continuam com o `tenantId` (`ReagendarItemService.ts:62`, `conferirDonoDoHold.ts:10-12`); a trava não lê nem grava linha; o fail-closed se mantém (ocupada ⇒ 409/503/pula; Redis fora ⇒ rejeita) ✅ |
| Padrões | PT-BR, `console.warn` com prefixo, constante única no molde de `TRAVA_DOS_WORKERS`, gate no molde de `workers.gate.spec.ts` ✅. CA8 e T8 não batem (CR7) |
| Escopo / tasks↔plano | Coerente, mas faltam tarefas para o CR1 (o corpo do E3 devolve uma decisão), para o teste novo de releitura e para os testes do reagendar que vão quebrar (CR10) |
| Riscos / rollback | Rollback ok (sem estado novo). Falta o risco do CR5 (soltar a chave do horário logo depois de gravar), que é anterior a esta spec e independe do relógio |

## Achados

| # | Sev. | Achado | Evidência | Ajuste sugerido |
|---|------|--------|-----------|-----------------|
| CR1 | **bloqueante** | **Premissa falsa: hoje o `devolver`, o `aposConfirmar` e a releitura do E3 NÃO rodam dentro da trava do horário.** Eles aparecem como `return <promessa>` sem `await` dentro do `try/finally`. Numa função `async`, o `finally` roda assim que a promessa é devolvida: o `nucleo(entrada, true)` aninhado começa, para no 1º `await`, e as chaves são soltas antes de ele chegar ao E3. Comprovado com um teste temporário (apagado depois): em "tardio com count 0 duas vezes", os dois `tentarSegurar` dão `[true, true]`. Com o `comTrava`, o corpo é **aguardado** (`valor = await corpo()`). Aí o `nucleo` aninhado roda com as chaves ainda tomadas, o 2º `comTrava` (outro segredo) recebe `{ ok: false }` ⇒ `devolver("horario_indisponivel", { cancelarReserva, encerrar })`. Resultado: um pagamento que a releitura confirmaria é **devolvido e a reserva cancelada**. O teste `FinalizarPagamentoService.spec.ts` "tardio com count 0 duas vezes ⇒ conflito" passa a dar `pagamento_devolvido`, e o CA7 cai | `FinalizarPagamentoService.ts:284-299` (`return devolver(…)` :287/:292, `return this.aposConfirmar(…)` :295, `return … this.nucleo(entrada, true)` :296); `FinalizarPagamentoService.spec.ts` bloco "count 0 ⇒ uma releitura" | O corpo do `comTrava("horario-tardio")` só **decide**: devolve `"livre_confirmado" \| "motor_ocupado" \| "count0"` (motor + `confirmarPago`). O `devolver`, o `aposConfirmar` e a releitura `nucleo(entrada, true)` rodam **fora**, depois de soltar as chaves. Corrigir a frase do plano ("como hoje"). Acrescentar no T6 um teste que falha com o desenho atual: `confirmarPago` false e depois true no tardio ⇒ `pagamento_confirmado`, com 2 `tentarSegurar` bem-sucedidos |
| CR2 | alta | **O teto `renovarAteMs` não tem relógio definido, e nenhum dos dois óbvios funciona no teste.** (a) Com `Date.now()`: o `vi.setSystemTime(+31 s)` do C6 também adianta o relógio do helper. Cada salto conta 31 s no "tempo de corpo", e um corpo de 5 min com ~9 saltos bate no teto por volta dos 2,5 min de timer. O aviso do teto aparece, a renovação para, e o C6 ("nenhum aviso") cai. Em prod, um ajuste de NTP no host da api faz a mesma coisa. (b) Com `performance.now()`: o Vitest 2.1.9 não falsifica `performance` por padrão (`toFake` = timers + `Date`), e o C8 nunca vê o teto. Além disso, o C6 dura exatamente `renovarAteMs` (5 min): no tick dos 300 s, o resultado depende de `>` × `>=` e da ordem dos timers | `node_modules/vitest/dist/config.js:80-92` (defaults); `vi.DgezovHB.js:3160-3180` (`setSystemTime` desloca `createdAt/callAt` dos timers e muda `clock.now`) | Definir o teto por **contagem de ticks** (`ticks × renovarACadaMs ≥ renovarAteMs`), que não depende de relógio. Ou usar `performance.now()` e, no spec, `vi.useFakeTimers({ toFake: [...padrões, "performance"] })` (o `hrtime` falso fica estável no `setSystemTime`). Pôr o C6 em 4 min 30 s (abaixo do teto) e fixar a comparação (`>=`) no plano |
| CR3 | média | **O C8/CA4b não consegue observar a trava vencendo.** Com o teto aos 5 min, a última renovação deixa a chave viva até ~6,5–7 min. Um corpo de **6 min** termina antes disso, e o `finally` apaga a chave. "Outro chamador consegue a trava" nunca acontece **durante** o corpo. O próprio D2 fala em "pior bloqueio 5 + 2 = 7 min" | spec D2 (:137-140), CA4b; tasks T3 C8 | Corpo de **8 min** no C8/CA4b. Afirmar: aviso do teto 1×; aos ~7 min um `tentarSegurar` alheio passa; o `liberar` do fim devolve `false` sem apagar a chave nova |
| CR4 | média | **O T5 não pega a regressão que a DoD promete.** Com o TTL agora de 120 s, um salto de 31 s aos 40 s deixa a chave viva **mesmo sem renovação** (Redis em 71 s < 120 s). Então "com a renovação desligada, T5 cai" é falso | tasks T5 e DoD (:191) | O T5 precisa de um corpo que passe do TTL sem renovação: por exemplo 3 min com saltos de 31 s, conferindo a 2ª chamada **perto do fim**. Ou afirmar diretamente que o prazo foi renovado (o `prolongar` foi chamado com `duracaoMs`) |
| CR5 | alta (fora do escopo, registrar) | **Corrida de overbooking que independe do relógio: soltar a chave do horário logo depois de gravar.** O `CriarHold` faz **checar (motor) → travar (NX) → gravar**. O E3 e o slot do reagendar travam, gravam e **soltam na hora**. Um `CriarHold` B que checou o motor *antes* da gravação de A (horário livre: a reserva vencida não ocupa; o item ainda não tinha sido movido) e chega ao NX *depois* do `liberar` de A consegue a chave e insere o hold ⇒ dois atendimentos no mesmo horário. A janela é de ms (o tempo de B entre o motor e o NX), mas é real. Do lado contrário, a trava do slot do reagendar **não é redundante** como diz a tabela (:36): é ela que barra o B cujo NX cai *durante* a gravação. Os holds normais não têm o problema porque seguram a chave 5 min | `CriarHoldService.ts:165-200` (motor antes do NX); `ReagendarItemService.ts:191-209`; `FinalizarPagamentoService.ts:297-299` | Corrigir a linha "redundância" da tabela. Registrar como **#169** na seção AP, ou resolver aqui de graça: o `comTrava` ganha `soltarNoFim: false` para `horario-tardio`/`reagendar-horario` no **sucesso**. A chave fica até o TTL (120 s) e barra o NX atrasado, sem efeito colateral, porque o horário já está ocupado no banco |
| CR6 | média | **Corpo do E3 ≠ "ms".** Com o desenho do plano, o `devolver` (motor ocupado) chama `reembolsarSeFora` ⇒ `ReembolsarSessaoService` (list + create ×2 + list/`relerConta`, até ~40 s com o timeout do job). A releitura `nucleo` soma um `retrieve` de 8 s. Durante isso, com a renovação, a chave do horário fica presa e um `CriarHold` naquele horário (livre no banco) recebe 409 `SLOT_EM_HOLD`. A tabela do inventário (:34) e o D1 (:100) dizem "ms, sem Stripe" | `FinalizarPagamentoService.ts:182-199`, `:373-380`; `ReembolsarSessaoService.ts:91-160` | Resolvido junto com o CR1 (tudo isso fora do corpo). Corrigir a coluna "Corpo" |
| CR7 | baixa | CA8 diz `tentarSegurar(` sem ponto: casaria `HoldStore.ts:10`, `RedisHoldStore.ts:21` e `HoldStoreMemoria.ts:18` (as definições). O T8 usa `.tentarSegurar(`, que está certo: as definições não têm ponto, e os comentários (`travaPagamento.ts:11`, `CancelarReservaPainelService.ts:176`) caem no `semComentarios` e nem têm `(`. A lista do T8 está completa: `ProcessarNotificacaoService.ts:183/:214`, `CriarHoldService.ts:191`, `IniciarPagamentoService.ts:249`, e nada em `scripts/` | grep em `src/` + `scripts/` | Alinhar o CA8 ao T8 (`.tentarSegurar(`). Opcional: travar também a **contagem** por arquivo (2/1/1/1 + `comTrava.ts`), para uma trava nova dentro de um arquivo já listado não passar calada |
| CR8 | baixa | **O `finally` espera o tick em voo, mas o ioredis do hold não tem `commandTimeout`.** Um `prolongar` pendurado (conexão meio aberta) prende a resposta do corpo já concluído. A espera também é desnecessária para a correção: `prolongar` e `liberar` vão pela **mesma conexão**, em ordem, e o compare-and-PEXPIRE de uma chave apagada devolve 0 | `RedisHoldStore.ts:15-19`; `conexaoRedis.ts:124-131` (sem `commandTimeout`) | Não esperar o tick no `finally`, ou esperar com prazo curto (`Promise.race`, ~1 s). Pôr isso no plano e num teste (C10 com o `prolongar` pendurado ⇒ o `comTrava` ainda devolve) |
| CR9 | baixa | **Chaves duplicadas se bloqueiam sozinhas.** O helper segura em ordem com **um** segredo. Uma chave repetida faz o 2º `SET NX` falhar ⇒ `{ ok: false }`. Hoje nenhum carrinho repete `(profissional, instante)` (0022), mas o helper é genérico | plan D2 | Deduplicar (`[...new Set(chaves)].sort()`) no `comTrava` e testar no C4 |
| CR10 | baixa | **Testes existentes que quebram e uma mudança de comportamento não declarada no reagendar.** (a) `reagendarItem.spec.ts:523-536` espera `console.error` com "trava da reserva"; o helper emite `console.warn` `[trava:reagendar-reserva] … falha ao soltar`. (b) `:558-563` espera `30_000` e diz "prazo curto (30 s)". (c) `ReconciliarPagamentosService.spec.ts:257` espera `60_000`. (d) Hoje um erro no `liberar` do **slot** (`ReagendarItemService.ts:207-209`) vira 500 depois de gravar; com o helper, é engolido. É uma melhoria (a mesma regra da 0027), mas não está no CA7 | arquivos citados | Listar (a)–(c) nominalmente no T7/T4 e declarar (d) no D2 ("também muda o slot do reagendar"), com um teste |
| CR11 | nota | **Estimativas e cenários conferidos.** O pior corpo do job (~60 s) se sustenta: `retrieve` 8 + `expire` 4 + `retrieve` 8 + reembolso, e pode ser maior (`relerConta`, Prisma). O D1 já assume que não há teto. (b): `confirmarPago` exige a sessão `aberta\|processando` (`EscritorPagamentoReserva.ts:274-277`); se B devolveu antes, a sessão fica `reembolso_pendente` e A não confirma ✅. (d): sem a trava, dois `Iniciar` não veem a `anterior` (`IniciarPagamentoService.ts:198-205`) ✅. (e): `encerrarSessao` põe `expiraEm = agora` sem condição de prazo (`EscritorPagamentoReserva.ts:211-224`), e o `Iniciar` prolonga antes de gravar a sessão (`:235` × `:257`) ✅. **Achado 6 seguro pelo banco** ✅: `devolverSessao` exclui `paga` (`:396-400`), `confirmarPago` exclui `reembolso_pendente`, e tudo numa transação com `exigir` | — | Nenhum |
| CR12 | nota | **Holds conferidos.** O `CriarHold` consulta o motor **antes** do NX (`CriarHoldService.ts:165-183`); o motor conta `hold` com `expiraEm > relogio.agora()` (`ReservasOcupadasProvider.ts:61-75`). Perder 31 s da chave do hold não abre overbooking; o dono perde o `confirmar` (`ConfirmarReservaService.ts:77-79`) ✅. Hold prolongado: o passo 6 do Finalizar decide só pelo banco (`FinalizarPagamentoService.ts:274-278`) ✅ | — | Nenhum |
| CR13 | nota | **Fake timers conferidos.** `setSystemTime` adianta o `Date.now()` do `HoldStoreMemoria` **sem** disparar timers (desloca `callAt`), ou seja, simula o salto direitinho. Um salto a 1 ms do tick funciona: o tick dispara 1 ms depois, com a chave ainda viva (sobra de 59 s). O `advanceTimersByTimeAsync` drena as microtarefas entre timers, então corpo com promessa controlada e `prolongar` async funcionam. O timer falso tem `unref()`. A ressalva é o CR2 (o relógio do teto) | `vi.DgezovHB.js:3160-3180` | — |
| CR14 | nota | **Roadmap e branches.** A seção AO termina em #164; #165–#168 estão livres e "AP" é a próxima letra. Nenhuma branch local está à frente de `staging` (`git rev-list staging..<b>` = 0 em todas; os dois worktrees também). Os achados #165 (passo = duração + intervalo, `gerarSlots.ts:57`; só `@@index` no schema), #166 (`:90` × `:103`), #167 (`IniciarPagamentoService.ts:235-253`, sem desfazer o `expiraEm`) e #168 (`:186` ignora o `boolean`; `ReconciliarPagamentosService.ts:93` conta `"ocupado"`) procedem | `roadmap.md:1355-1370` | Se o CR5 não entrar no escopo, ele vira o #169 |

## Inventário (item 1 do mandato)

Grep de `tentarSegurar`, `prolongar`, `liberar`, `incrementarPorIp`, `"PX"`, `pexpire`, `set(` em `src/` e `scripts/`.
Nenhuma trava ficou de fora. Todo `PX` passa pelo `RedisHoldStore` (`:22`, `:62`, `:67`), e não há outro `redis.set`
na api. O `express-rate-limit` não tem store Redis (nenhum `rate-limit-redis`). O BullMQ não usa `deduplication`/TTL.
As marcas de `ProcessarNotificacaoService` (`:183`, `:214`) estão classificadas certo. A premissa "nenhum fake ad hoc
de `HoldStore` nos specs" se confirma (só o `HoldStoreMemoria`).

## Premissas

| Premissa do plano | Resultado |
|---|---|
| `prolongar` é compare-and-PEXPIRE; o script do `liberar` devolve 1/0 | ✅ `RedisHoldStore.ts:30-44` |
| Só duas implementações de `HoldStore` | ✅ |
| Os 5 chamadores usam `comTravaDoPagamento` | ✅ (`:74`, `:154`, `:106`, `:154`, `:182`) |
| A lista de `tentarSegurar(` direto | ✅ |
| Holds sem overbooking ao perder 31 s | ✅ (CR12) |
| `useFakeTimers` controla o `Date.now()` do store | ✅ (CR13), mas também o do helper (CR2) |
| Só o `60_000` do Reconciliar muda nos specs | ❌ também `reagendarItem.spec.ts:523-536` e `:558-563` (CR10) |
| **E3: "o corpo devolve o desfecho, inclusive o `devolver` … como hoje"; "a ordem não importa"** | ❌ **CR1**: hoje roda fora da trava; dentro dela, a releitura se bloqueia |
| Slot do reagendar é "redundância" | ❌ CR5 |
| Corpo da tardia é "ms, sem Stripe" | ❌ CR6 |

## Para a rodada 2

Obrigatórios: **CR1** (decisão dentro, efeitos fora + teste de releitura), **CR2** (relógio do teto), **CR3**, **CR4**.
Recomendados: CR5 (corrigir a tabela e registrar o #169, ou `soltarNoFim: false`), CR6, CR7, CR8, CR10. Opcional: CR9.

---

## Rodada 2

- Data: 2026-10-05
- **Veredito (rodada 2): GO com ajustes — confiança alta.** Os CR1–CR10 foram resolvidos de fato. Os ajustes abaixo
  são de precisão e podem entrar durante a implementação, sem nova rodada.

### Conferência dos CR

| CR | Resolvido? | Como conferi |
|----|-----------|--------------|
| CR1 | ✅ | O código do plano (`plan.md:53-62`) refeito à mão contra cada teste tardio de `FinalizarPagamentoService.spec.ts`, todos sem mudança. **7** (livre): corpo ⇒ `"confirmado"`, chaves soltas no fim, `aposConfirmar` fora ✅. **7b** (trava negada): `!r.ok` ⇒ `devolver`; `calcular` e `confirmarPago` não são chamados; a chave alheia fica ✅. **7c** (motor ocupado): `"indisponivel"` ⇒ `devolver` com as chaves já soltas ✅. **"count 0 duas vezes"**: `"nao_gravou"` ⇒ solta ⇒ `nucleo(true)` toma as chaves livres ⇒ `"nao_gravou"` ⇒ `conflito`, com 2 `retrieve` ✅. A chamada seguinte com `job` refaz o mesmo caminho de hoje ✅. Redis fora ao segurar ⇒ rejeita, como hoje ✅. A DoD ainda pede a prova "sem a D2b, cai" |
| CR2 | ✅ | Teto por contagem de ticks, sem relógio. O C7 tem 270 s: 9 ticks < 10, longe da fronteira |
| CR3 | ✅ | C9 com 8 min. A última renovação cai aos 270–300 s ⇒ a chave vence aos 390–420 s, antes dos 480 s do corpo, e outro chamador consegue a trava durante o corpo |
| CR4 | ✅ | T5: corpo de 240 s e checagem aos 230 s. **Com** renovação: último tick aos 210 s, Redis em 261 s, chave viva até 361 s ⇒ `{ ok: false }`. **Sem** renovação: a chave vence aos 120 s (Redis) ⇒ a 2ª chamada passa e o teste cai. Prova a renovação; o salto de 31 s aqui é só figurante (a tolerância é provada no C7) |
| CR5 | ✅ | Tabela corrigida ("parcial, independente do TTL"). Incorporado ao #165, com o caminho "manter a chave até o TTL" |
| CR6 | ✅ | O corpo do E3 é motor + 1 transação (D2b; D3 :119) |
| CR7 | ✅ | CA8 com `.tentarSegurar(` |
| CR8 | ✅ | `finally` sem esperar. Ver R2-3 (efeito colateral pequeno) |
| CR9 | ✅ | Deduplicação + C5 |
| CR10 | ✅ | `:523-536`, `:558-563`, o `:257` do Reconciliar e o caso novo "erro ao soltar o slot ⇒ sem 500" estão em T4/T7, e a mudança está declarada no D2 |

A1–A3 do `invariantes-guard.md` também entraram: segredo fora dos avisos (D2 + C13) e imports só `crypto` + tipo (T2).

### Achados novos

| # | Sev. | Achado | Ajuste sugerido |
|---|------|--------|-----------------|
| R2-1 | baixa | **Off-by-one no teto.** O plano (`plan.md:16`) avisa no tick em que "já foram 10" (o 11º, aos 330 s; a última renovação foi aos 300 s). A spec (CA4b) diz "para **no** 10º tick", e o C9 diz "aviso do teto no 10º tick" (300 s, com a última renovação aos 270 s). As duas leituras passam no CA2 e no C9 de 8 min, mas o teste não pode afirmar um instante exato com o texto ambíguo | Fixar uma leitura: "10 renovações; o aviso sai no 11º tick (330 s)". Fazer o C9 afirmar o instante do aviso e a chave alheia possível a partir de 300 + 120 s |
| R2-2 | baixa | **Aviso falso de "perdida" com várias chaves.** Sem esperar o tick no `finally` (CR8), um tick que está no meio do laço (`prolongar(k1)` resolvido, `prolongar(k2)` ainda não enviado) pode mandar o `prolongar(k2)` **depois** do `liberar(k2)`. Ele devolve `false` e o tick avisa "trava perdida" sem perda nenhuma. Só acontece com várias chaves e corpo > 30 s, o que hoje não existe (o E3 é ms; o pagamento tem 1 chave), mas o helper é genérico | Uma flag `encerrado`, ligada no início do `finally`: o tick confere antes de cada `prolongar` e não avisa depois dela. Um caso no C11 ou C12 |
| R2-3 | baixa | **Premissa velha no plano.** A linha "só o `toHaveBeenCalledWith(…, 60_000)` muda" (`plan.md`, Verificação de premissas) continua ✅, mas o próprio plano agora altera também `reagendarItem.spec.ts:523-536` e `:558-563` | Reescrever a linha: "nos specs, mudam só `ReconciliarPagamentosService.spec.ts:257` e `reagendarItem.spec.ts:523-536, :558-563`" |
| R2-4 | nota | Um tick pulado (por `renovando`) não conta para o teto. Com um `prolongar` pendurado para sempre, o timer segue disparando à toa até o `finally`. É inofensivo (`unref`, corpo finito), e o risco já está aceito no plano | — |

Nenhuma regressão nova nas invariantes, nos chamadores do pagamento (`comTravaDoPagamento` já fazia `await corpo()`)
nem no reagendar (o `moverItem` e o `update` são aguardados; a ordem reserva → slot se mantém).
