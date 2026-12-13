# [0034] Exclusão por intervalo na ocupação: fim do overbooking com inícios sobrepostos

- Status: concluída (mergeada em `staging` em 2026-10-05; testada no browser em 2026-10-07)
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui
- Roadmap: item **#165** (seção AP). Prioridade alta. Branch `fix/0034-exclusao-por-intervalo-na-ocupacao`.

> **Rodada 2** — incorpora `critique.md` (NO-GO: CR1 bloqueante, CR2–CR10) e `invariantes-guard.md` (GO com ajustes:
> A1–A7). Mudanças: as transições de hold ativo (C4) entram no helper; a trava passa a ser **sem espera**
> (`pg_try_advisory_xact_lock`) com nova tentativa fora da transação; isolamento fixado em READ COMMITTED; gate no molde
> do `pagamentoWriters.gate`. Rodada 2 do guard: GO; R2-1..R2-3 incorporados (disputa no C4 ⇒ `RESERVA_EM_ALTERACAO`,
> itens vazios ⇒ erro, aviso de disputa esgotada). Rodada 2 do crítico: GO com ajustes; R2-1 (gate por método no Escritor,
> "libera" só libera) e R2-3 (fake sem chamadas por ponto) incorporados; o R2-2 dele é o R2-1 do guard.

## Problema / motivação

A agenda de um profissional não pode ter dois atendimentos ao mesmo tempo. Hoje isso é garantido por uma trava Redis
**por instante**, não por intervalo:

- A chave do hold é `hold:<tenant>:<profissional>:<inícioMs>` (`conferirDonoDoHold.ts:10-12`, `CriarHoldService.ts:142`).
- A grade do motor depende da duração (`gerarSlots.ts:57`, passo = duração + intervalo). Serviços de durações diferentes
  do mesmo profissional geram inícios diferentes que se sobrepõem: 10:00 (60 min) e 10:30 (30 min).
- Dois `CriarHold` concorrentes pegam chaves diferentes, os dois passam pelo motor (`ReservasOcupadasProvider`) antes de
  qualquer `insert` e os dois gravam. Resultado: **duas reservas sobrepostas**. Não depende do relógio.

A mesma classe de corrida aparece em todo caminho que grava ocupação:

| # | Caminho | Ordem hoje | Corrida |
|---|---------|-----------|---------|
| C1 | `CriarHoldService.ts:166-239` | motor → `SET NX` por instante → `reserva.create` | durações diferentes (chaves diferentes); e "motor → NX" depois de outra reserva gravar e soltar a chave do mesmo instante (CR5 da 0033) |
| C2 | `ReagendarItemService.ts:145-175` | motor (fora de trava) → `comTrava("reagendar-horario", hold:<instante>)` → `update` | com o `CriarHold` e com o reagendar de OUTRA reserva do mesmo profissional, em instantes diferentes |
| C3 | `FinalizarPagamentoService.ts:280-293` (E3, pago depois do prazo) | `comTrava("horario-tardio", hold:<instantes>)` → motor → `confirmarPago({ tardio: true })` | um hold de outro instante que se sobrepõe passa pela trava por instante |
| C4 | transições de hold "ativo": `ConfirmarReservaService.ts:104`, `confirmarPago` no prazo (`EscritorPagamentoReserva.ts:286`, chamado em `FinalizarPagamentoService.ts:272`), `confirmarNoLocal` (`:355`, via `PagarNoLocalService.ts:154`), prolongar do `IniciarPagamentoService.ts:235` | `expiraEm > agora` no `where`, com um `agora` lido **antes** de chamadas ao Stripe/Redis/banco | **CR1/A3:** o hold H vence; um `CriarHold` sobreposto vê H vencido e grava H2; depois a transição roda com o `agora` velho, H ainda casa e é **confirmado** ou **prolongado** por cima de H2. Janela de até ~8 s no Finalizar (`agora` em `:87`, `sessions.retrieve` em `:100`), segundos no prolongar (`:184` → `sessions.expire` → `:235`), ms no confirmar e no "no local". Numa instância só |

Não há nenhuma proteção no banco: `schema.prisma:421` só tem `@@index([tenantId, profissionalId, inicio])`.

Inventário dos escritores de `Reserva`/`ReservaServico` (`grep` em `src`, `scripts`, `prisma/seed.ts`, confirmado pelo
crítico): criam/movem só C1 (`reserva.create`) e C2 (`reservaServico.update`); passam a ocupar ou estendem só C3/C4;
**liberam** (cancelar, `expiraEm = agora`): `CancelarReservaPainelService`, `CancelarReservaPorTokenService` e métodos
do `Escritor` (`devolverSessao`, `encerrarSessao`, cancelamentos). Nenhum caminho `cancelada → confirmada`; o painel não
cria reserva; seed e scripts não escrevem reserva; mudar o serviço não toca os itens (snapshot).

## Decisões

### D1 — Onde mora a exclusão: trava consultiva do Postgres por profissional, na transação que grava

Comparação das três opções pedidas:

| | (a) Constraint de exclusão (`tstzrange` + `btree_gist`) | (b) Trava consultiva por (tenant, profissional) + releitura na transação | (c) `comTrava` Redis por (tenant, profissional, dia) |
|---|---|---|---|
| O que garante | O banco recusa a linha, venha de onde vier. **Mas** a ocupação de um hold depende do `expiraEm` comparado ao relógio da api, e o predicado de uma constraint precisa ser imutável. Exige coluna desnormalizada no item (`ocupa`) mantida por todos os caminhos de liberação, ou "limpeza" dos holds vencidos antes de inserir — que corre contra o prolongar e contra o E3, que **revive** um hold vencido | Serializa "travar → reler ocupação → gravar" por profissional. A releitura usa o **mesmo predicado do motor**; vale para todo escritor que passa pelo helper, e o gate prova que todos passam | Serializa enquanto a chave do Redis existir. Um processo que perde a trava no meio (pausa > 90 s, Redis reiniciado) grava sem exclusão |
| Contenção | Nenhuma espera; conflito vira `23P01` | **Sem espera dentro da transação** (D1b). Cada tentativa segura uma conexão por milissegundos | Fila por profissional e dia. **Processo que morre segurando prende o profissional por até 120 s** |
| Falha de infra | Banco fora ⇒ nada grava | Banco fora ⇒ nada grava. A trava morre com a transação: sem prazo, sem relógio | Redis fora ⇒ fail-closed; salto de relógio ⇒ depende da renovação da 0033 |
| Migração | `btree_gist` (disponível no PG 16 do dev, **não instalada**), coluna nova, backfill, constraint; falharia com sobreposições antigas | **Nenhuma** (`[tenantId, profissionalId, inicio]` atende a releitura) | Nenhuma |

**Escolha: (b).** É a única que serializa sem depender de relógio nem de prazo, cobre todos os caminhos num helper só e
não precisa de migração (o crítico confirmou a escolha). A (a) fica para quando a ocupação deixar de depender do relógio
da api (#169).

### D1b — Trava sem espera, nova tentativa fora da transação

Rodada 1 usava `pg_advisory_xact_lock` com `lock_timeout` de 2 s. Três achados derrubaram isso: a espera segura uma
conexão do pool **compartilhado entre tenants** (A1: uma rajada contra um profissional esvazia o pool de todos); 2 s por
chave × até 5 profissionais (`MAX_ITENS_CARRINHO = 5`) passa do `timeout` de 5 s da transação ⇒ `P2028` ⇒ 500 (CR6); e
o `SET LOCAL` contaminaria as travas de linha do resto da transação do E3 (A4).

Desenho novo:
- Dentro da transação, `pg_try_advisory_xact_lock` de cada chave, em ordem — **não espera**. Uma recusada ⇒ a
  transação inteira é desfeita (`OcupacaoEmDisputa`).
- O invólucro `comTransacaoDeOcupacao` repete a transação inteira até **3 tentativas**, com pausa curta **fora** da
  transação (≈ 20 ms, 60 ms, com variação aleatória), sem conexão presa durante a pausa. Esgotadas ⇒ `OcupacaoEmDisputa`.
- Sem espera não há `lock_timeout`, não há deadlock entre travas consultivas e o `timeout` da transação nunca é
  alcançado por disputa.
- **Conferido no Prisma 5.22 + PG 16 do dev:** `$queryRaw\`SELECT pg_try_advisory_xact_lock(${bigint}) AS ok\``
  devolve `[{ ok: false }]` em ~19 ms quando outra transação segura a chave; `$queryRaw` com o `void` do
  `pg_advisory_xact_lock` falha ao desserializar (por isso o `try_`, que devolve booleano).

Chave: 64 bits de `sha256("agendamento:ocupacao:<tenantId>:<profissionalId>")`, com sinal (`BigInt.asIntN(64, …)`).
Colisão só serializa mais; a releitura filtra `tenantId` + `profissionalId`, então nunca troca resultado nem cruza dados.

### D2 — Um ponto único para todo escritor que ocupa: C1, C2, C3 e C4

Helper do módulo, `services/reservas/ocupacao.ts`:

- `garantirOcupacaoLivre(tx, { tenantId, agora, itens, ignorar })`, **dentro da transação que grava, antes da escrita**:
  1. recusa um cliente que não é de transação (`"$transaction" in tx` ⇒ erro de programação; CR4 — conferido: o cliente
     de transação do Prisma não tem `$transaction`);
  2. `pg_try_advisory_xact_lock` de cada profissional dos itens, deduplicado e em ordem crescente da chave de 64 bits;
     uma recusada ⇒ `OcupacaoEmDisputa`;
  3. para cada item, `reservaServico.findFirst` com `tenantId`, `profissionalId`, intervalo semiaberto, o **mesmo
     predicado do motor** (`ocupacaoAtivaWhere(agora)`) e o `ignorar` (o próprio item no reagendar; a própria reserva
     nas transições dela); achou ⇒ `OcupacaoIndisponivel`.
- `comTransacaoDeOcupacao(prisma, corpo)`: `$transaction` com `isolationLevel: ReadCommitted` **explícito** (CR5: em
  REPEATABLE READ o snapshot nasceria antes da trava e a releitura ficaria cega), repetindo em `OcupacaoEmDisputa`.
- `ocupacaoAtivaWhere(agora)`: o `OR` de hoje (`confirmada` ou `hold` com `expiraEm > agora`), usado também pelo
  `ReservasOcupadasPrisma` e pelo `VerificarAgendamentosAfetadosService`.

**Por que isso fecha o C4 mesmo com o `agora` velho.** Sob a trava, a transição relê os OUTROS itens que se sobrepõem.
Se um H2 foi gravado porque H parecia vencido, ele aparece (H2 é um hold novo, `expiraEm` no futuro, ou já confirmado) ⇒
a transição recusa. Se a transição de H veio antes, o `CriarHold` de H2 relê sob a mesma trava e vê H ocupando ⇒ recusa.
Um `agora` velho na releitura só conta **mais** holds como ativos (conservador). A leniência do `expiraEm > agora` velho
sem sobreposição (confirmar um hold vencido há segundos num horário que continua livre) é o #166, que segue fora: não é
mais overbooking.

Cobertura:

| Caminho | Depois |
|---|---|
| C1 `CriarHold` | motor → NX (prova de dono) → teto por IP → `comTransacaoDeOcupacao { garantir; reserva.create }` |
| C2 reagendar | trava da reserva (0027) → motor → `comTransacaoDeOcupacao { garantir(ignorar item); reservaServico.updateMany({ id, tenantId, reservaId }) com count 1 }` (A6). A `comTrava("reagendar-horario")` **sai** |
| C3 E3 | motor (antecedência, expediente) → `confirmarPago({ tardio: true })`: o Escritor lê os itens da reserva e chama o helper como 1º passo da transação, `ignorar: { reservaId }`. A `comTrava("horario-tardio")` **sai**; a exclusão entre execuções do mesmo pagamento segue com `pagamento:<id>` |
| C4 confirmar | `ConfirmarReservaService`: o `updateMany` vai para `comTransacaoDeOcupacao { garantir(ignorar reserva); updateMany }` |
| C4 pago no prazo | `confirmarPago({ tardio: false })`: mesmo helper, mesmo `ignorar` |
| C4 no local | `confirmarNoLocal`: idem (assinaturas do Escritor inalteradas) |
| C4 prolongar | `IniciarPagamentoService` passo 9: o `updateMany` do `expiraEm` vai para `comTransacaoDeOcupacao { garantir(ignorar reserva); updateMany }` |

Os métodos do `Escritor` que ocupam (`confirmarPago`, `confirmarNoLocal`) usam o mesmo `comTransacaoDeOcupacao` (o
`emTransacao` deles passa a ser o invólucro, com a conversão de `TransicaoRecusada` em `false` mantida).

### D3 — A trava por instante (`hold:…`) continua, como prova de dono

Ela é a **prova de dono** do hold: `conferirDonoDoHold` (confirmar e pagar), o `segredoHold` do consumidor, o prolongar
e a re-trava por NX do `IniciarPagamento`. Nada disso muda. A exclusão passa a ser do banco; a chave por instante vira um
atalho (dois pedidos no mesmo instante ainda caem no `SLOT_EM_HOLD` sem tocar o banco).

`travas.gate.spec.ts`: a lista de quem chama `tentarSegurar` não muda; o teste "as travas migradas usam o comTrava"
(`:81-90`) perde o `FinalizarPagamentoService.ts` (CR3) — a trava dele agora é só a `pagamento:<id>`, e a
`travaPagamento.ts`, que a implementa pelo `comTrava`, segue na lista. O `ReagendarItemService.ts` continua (trava da
reserva, `reagendar-reserva`).

### D4 — Carrinho com vários profissionais: sem deadlock por construção

As travas consultivas não esperam (D1b) ⇒ não há ciclo entre elas. Elas são o 1º passo de cada transação, antes de
qualquer trava de linha, em ordem crescente. Duas transações que pedem (A,B) e (B,A) ao mesmo tempo: uma pega as duas, a
outra recusa e tenta de novo depois do commit. As travas Redis também não esperam (`SET NX`).

### D5 — Contenção vira 409, nunca overbooking

| Situação | C1 `CriarHold` | C2 reagendar | C3 E3 / C4 pago no prazo | C4 confirmar / no local | C4 prolongar |
|---|---|---|---|---|---|
| Sobreposição na releitura | `409 SLOT_INDISPONIVEL`, solta as NX | `409 SLOT_INDISPONIVEL` | devolve (`horario_indisponivel`, reserva cancelada) | `409 HOLD_EXPIRADO` | `409 HOLD_EXPIRADO` (devolve os contadores, como hoje no `count ≠ 1`) |
| Disputa após 3 tentativas | `409 SLOT_EM_HOLD`, solta as NX | `409 SLOT_EM_HOLD` | `"conflito"` — o job tenta de novo, **sem devolver** (CR7) | `409 RESERVA_EM_ALTERACAO` "Seu horário continua reservado. Tente de novo em instantes." (R2-1) | `409 RESERVA_EM_ALTERACAO` (devolve os contadores) |
| Banco fora / outro erro | propaga, solta as NX, nada gravado | propaga | propaga (o job retenta) | propaga | propaga (devolve os contadores) |

Códigos já existentes. Na disputa sobre o hold **do próprio cliente** (C4) a resposta não pode ser `SLOT_EM_HOLD`: o
agendar o traduz como "…Escolha outro." e o cliente abandonaria um hold válido (R2-1 do guard). Vai `RESERVA_EM_ALTERACAO`
(código que a api já usa no reagendar), que o agendar não mapeia e por isso mostra a mensagem da api
(`apps/agendar/src/lib/format.ts:152-154`) — sem mudança no front.

Toda disputa esgotada loga `[ocupacao:disputa-esgotada] tenant=<id> profissionais=<ids>` (só ids; R2-3). Lista de itens
vazia no helper é erro de programação (R2-2), nunca "livre".

### D6 — O que fica fora: relógio entre instâncias

Com o C4 dentro do helper, numa instância não há buraco. Com várias instâncias de relógios divergentes, o `expiraEm` de
um hold pode ser "vencido" para uma e "ativo" para outra — mas a releitura sob a trava continua barrando a sobreposição;
o que sobra é a leniência do #166 por instância. A troca do relógio da api pelo `now()` do banco (e, com isso, a
constraint (a) como defesa em profundidade) vai para o **#169**.

### D7 — Dados existentes

Consulta só de leitura no banco de dev (2026-10-05): 21 reservas (16 confirmadas, 5 canceladas), 30 itens; **nenhum par
sobreposto em que os dois lados ocupam** (3 pares com um lado cancelado, irrelevantes). Sem migração, sobreposições
antigas não quebram nada: a releitura só olha o intervalo novo e ignora a própria reserva.

### D8 — Gate estrutural (`ocupacao.gate.spec.ts`), no molde do `pagamentoWriters.gate.spec.ts`

Varre `src`, `scripts` e `prisma/seed.ts`, sem comentários, sem `.spec.` e sem `*Fake.ts` (os fakes de teste):

- **G1 — escritores de `Reserva`/`ReservaServico` numa lista fechada, classificada.** Detector:
  `\.(?:reserva|reservaServico)\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\b` e SQL cru
  (`\$(?:execute|query)Raw(?:Unsafe)?` perto de `agendamento_reservas|agendamento_reserva_servicos`). Cada arquivo
  achado está na lista com a classe **ocupa** (cria, move, confirma ou estende) ou **libera** (só cancela / devolve o
  horário). Arquivo novo ⇒ vermelho até alguém classificá-lo dizendo por quê.
- **G2 — todo arquivo "ocupa" chama `garantirOcupacaoLivre(`** e, se não for o `Escritor`, `comTransacaoDeOcupacao(`.
  No `Escritor`, que mistura métodos que ocupam e que liberam, o fonte é **cortado por método** (molde do `routes.gate`):
  todo método que grava `status: "confirmada"`, `expiraEm` não nulo ou escrita aninhada de itens chama o helper
  (critique R2-1).
- **G2b — os arquivos "libera" só liberam:** não gravam `status: "confirmada"`/`"hold"` nem `expiraEm` diferente de
  `null`.
- **G3 — `advisory_xact_lock` só em `ocupacao.ts`.**
- **G4 — detector plantado:** inclui um método novo do Escritor que confirma sem o helper e um "libera" que grava
  `status: "confirmada"`; o detector acha `prisma.reservaServico\n  .update(`, `tx.reserva.create(`, `itens: {
  create: … }` dentro de um `reserva.update`, e um `$executeRaw` em `agendamento_reserva_servicos`.

Lista inicial — ocupa: `CriarHoldService`, `ReagendarItemService`, `ConfirmarReservaService`, `IniciarPagamentoService`,
`EscritorPagamentoReserva`; libera: `CancelarReservaPainelService`, `CancelarReservaPorTokenService`. (O `Escritor` é
"ocupa" porque tem métodos que ocupam; o G2 confere método a método.)

## Resultado esperado (critérios de aceite)

- **CA1** Dois `CriarHold` concorrentes do mesmo profissional, 10:00 (60 min) e 10:30 (30 min), com o motor dizendo
  "livre" para os dois: exatamente um cria; o outro `409 SLOT_INDISPONIVEL`, chaves NX dele soltas.
- **CA2** "Motor → NX" atrasado: reserva em X gravada e chaves soltas; `CriarHold` em X que leu o motor antes ⇒
  `409 SLOT_INDISPONIVEL`.
- **CA3** Reagendar × `CriarHold` sobreposto; reagendar × reagendar de outra reserva do mesmo profissional: um grava, o
  outro `409 SLOT_INDISPONIVEL`.
- **CA4** E3 × `CriarHold` sobreposto, nos dois ordenamentos: hold antes ⇒ E3 devolve; E3 antes ⇒ hold `409`.
- **CA5** **C4 com `agora` velho** (CR1/A3): H vencido, H2 sobreposto gravado, depois confirmar / pagar no prazo / no
  local / prolongar H com o `agora` de antes ⇒ recusa (`HOLD_EXPIRADO` ou devolução), nada gravado em H.
- **CA6** Disputa: chave segura por outra transação nas 3 tentativas ⇒ `409 SLOT_EM_HOLD` (C1/C2/C4 HTTP) ou
  `"conflito"` sem devolução (C3/C4 pagamento) ou `409 RESERVA_EM_ALTERACAO` (C4 confirmar/no local/prolongar); nada gravado; aviso `[ocupacao:disputa-esgotada]`; solta antes de 3 tentativas ⇒ grava.
- **CA7** Carrinho com dois profissionais: travas deduplicadas e em ordem crescente; carrinhos (A,B) × (B,A)
  concorrentes terminam, um cria.
- **CA8** Isolamento: mesmo `profissionalId` em dois tenants não conflita; chave da trava diferente por tenant; toda
  releitura com `tenantId`; o update do reagendar com `tenantId` no `where`.
- **CA9** Helper chamado com o cliente raiz (fora de transação) ⇒ erro, nunca exclusão silenciosa; transações do helper
  em READ COMMITTED explícito.
- **CA10** Gate G1–G4 verde; vermelho com um escritor novo não classificado, com um "ocupa" sem o helper ou com SQL cru.
- **CA11** Prova de dono inalterada: confirmar, pagar (prolongar e re-trava por NX) e o `segredoHold` seguem funcionando.
- **CA12** Suíte da api verde (inclusive `travas.gate`, `pagamentoWriters.gate`, `cobranca.gate`); typecheck e lint sem
  erros novos.

## Escopo

- Dentro: helper + invólucro + predicado único; C1–C4; gate; ajuste do `travas.gate`; testes de corrida; docs
  (CLAUDE.md da api, invariantes, glossário, roadmap).
- Fora: relógio do banco e constraint de exclusão (#169); #166 (leniência do `agora` velho sem sobreposição), #167,
  #168; corrida bloqueio do painel × hold (outra regra, não é overbooking entre reservas); rate-limit e teto do hold
  sem agrupar IPv6 por /64 (A2, já existia — vai para o roadmap).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** a chave da trava é derivada de `tenantId` + `profissionalId`; a releitura filtra `tenantId`
  + `profissionalId` no item; a colisão de hash só serializa (explorá-la exigiria colidir 64 bits contra uuids do
  servidor). O `ignorar` é sempre um id lido com `{ id, tenantId }`. O `profissionalId` de outro tenant é barrado pelo
  motor (`CalcularSlotsService.ts:101-108`) antes do NX e da transação. O update do reagendar ganha `tenantId` no
  `where` (A6).
- **Entitlement:** inalterado. Nenhuma rota nova nem portão mexido; a exceção declarada do E3 (webhook/job) não muda de
  alcance — o helper só acrescenta um motivo de recusa.
- **Superfície:** pública (`POST public/:slug/reservas/hold`, confirmar, pagamento, no local) e privada (reagendar).
  Fail-closed em todos os desfechos (D5); a trava não espera dentro da transação, então uma rajada contra um
  profissional não prende conexões do pool compartilhado (A1): cada tentativa dura milissegundos e as pausas são fora
  da transação. Rate-limit, zod, honeypot e teto por IP do hold não mudam. Mensagens de erro são as de hoje (sem SQL nem
  chave).

## Impacto por app

- api: `ocupacao.ts` (novo), `CriarHoldService`, `ReagendarItemService`, `ConfirmarReservaService`,
  `IniciarPagamentoService`, `PagarNoLocalService`, `FinalizarPagamentoService`, `EscritorPagamentoReserva`,
  `ReservasOcupadasPrisma`, `VerificarAgendamentosAfetadosService`, `ocupacao.gate.spec.ts` (novo),
  `travas.gate.spec.ts`, testes. Sem migration.
- painel / agendar / contracts: nada.

## Contratos de API envolvidos

Nenhum novo. As rotas do hold, do confirmar, do pagamento, do no local e do reagendar podem passar a responder
`SLOT_INDISPONIVEL`, `SLOT_EM_HOLD` ou `HOLD_EXPIRADO` onde antes gravavam a sobreposição — códigos existentes.

## Notificações (WhatsApp / e-mail)

Nenhuma mudança. Confirmar, reagendar e E3 continuam notificando depois de gravar, fora da transação.

## Riscos / questões em aberto

- **Falso 409 sob rajada legítima:** sem espera, dois clientes no mesmo profissional no mesmo instante disputam; com 3
  tentativas espaçadas, a transação curta (ms) quase sempre passa. Se aparecer em produção, sobe o número de tentativas.
- **A5 (aceito):** se o commit do hold passar e a resposta falhar depois, as chaves NX são soltas com o hold existindo.
  Sem overbooking (o banco decide); o cliente perde a prova de dono e refaz.
- **A7 (aceito):** o gate é por regex; escrita com `status` vindo de variável ou SQL montado fora do padrão passa. A
  revisão humana cobre; a lista fechada força a classificação de todo arquivo novo que escreve reserva.
- Relógio entre instâncias e constraint de banco: #169.
