# Crítica — [0034] Exclusão por intervalo na ocupação

- Leitor: adversarial independente (spec.md, plan.md, tasks.md contra o código da branch
  `fix/0034-exclusao-por-intervalo-na-ocupacao`, ponta da 0033)
- Data: 2026-10-05
- **Confiança:** alta
- **Classificação:** **NO-GO**. A premissa D6 ("C4 não cria ocupação nova; o único buraco é relógio divergente entre
  instâncias") é falsa com uma instância só. Com o desenho atual o título "fim do overbooking" e o D5 ("contenção vira
  409, nunca overbooking") não se garantem. O conserto é pequeno e cabe no mesmo helper (CR1).

## Achados

| id | severidade | achado | evidência arquivo:linha | ajuste proposto |
|----|-----------|--------|-------------------------|-----------------|
| CR1 | **bloqueante** | **C4 cria e revive ocupação com um `agora` velho, numa instância só.** As transições de hold "ativo" comparam `expiraEm > agora` com um `agora` lido **antes** de chamadas de rede ou de banco. Um hold H vence; um `CriarHold` sobreposto (outro instante, outra chave NX) toma a trava consultiva com um `agora` novo, vê H vencido, grava H2 e faz commit. Depois disso, a transição C4 roda o `updateMany` com o `agora` antigo, H ainda casa, e H é **confirmado** (ou **prolongado**, quando o `expiraEm` é empurrado para o futuro). Resultado: dois atendimentos ativos e sobrepostos. As janelas: **(i)** Finalizar no prazo: o `agora` é lido antes do `sessions.retrieve` no Stripe (até `timeoutMs`, 8 s no job). O próprio roadmap registra isso como #166, mas a spec o põe **fora** do escopo. **(ii)** Prolongar do Iniciar: o `agora` é lido antes do `tratarAnterior`, que pode chamar `sessions.expire` no Stripe, e só depois vem o `updateMany` que **estende** o `expiraEm`. Isso revive um hold vencido por cima do H2. Não está registrado em lugar nenhum; o #167 trata de outra coisa. **(iii)** `ConfirmarReservaService`: o `agora` é lido antes do Redis (`conferirDonoDoHold`), do `pagamentoReserva.findFirst` e do `ofertas.execute`, e o `updateMany` vem depois. **(iv)** `PagarNoLocal`: janela de ms. Nenhuma dessas transições toma a trava consultiva, então a releitura do helper não se ordena com elas | `FinalizarPagamentoService.ts:87` (agora) → `:100-104` (retrieve) → `:271-272` → `EscritorPagamentoReserva.ts:286-291`; `IniciarPagamentoService.ts:184` → `:204`/`:336-340` (expire) → `:235-237`; `ConfirmarReservaService.ts:73` → `:79,84,95` → `:104-105`; `PagarNoLocalService.ts:154-163` → `EscritorPagamentoReserva.ts:355-356`; `roadmap.md` #166 (seção AP); spec D6 e "Fora: #166–#168" | Trazer o C4 para dentro da trava. Expor uma parte do helper que só trava, `travarOcupacao(tx, tenantId, profissionalIds)`, com a mesma ordem bigint e o mesmo `lock_timeout`, e chamá-la como **1º passo** de cada transição C4. O `agora` do `expiraEm > agora` passa a ser lido **depois** da trava (`relogio.agora()` dentro do `tx`). O `ConfirmarReserva` e o prolongar do `Iniciar` passam para `$transaction`; o `confirmarPago` no prazo e o `confirmarNoLocal` recebem o relógio em vez do `agora`. Com isso, todo escritor que cria ou estende ocupação se ordena pela mesma trava e compara com um relógio lido sob ela: na mesma instância não há buraco, e o #166 é absorvido. O D6 fica só com o relógio **entre instâncias** (#169). Novo CA: "Finalizar no prazo com `agora` velho × `CriarHold` sobreposto ⇒ a transição recusa (`count 0` ⇒ releitura/`HOLD_EXPIRADO`)", o mesmo para o prolongar, e o gate exige a trava nesses arquivos (CR2) |
| CR2 | média | **O gate G1–G3 é mais fraco que o padrão da casa e tem falsos negativos óbvios.** (a) Não vê quem **estende** a ocupação (`data: { expiraEm: <futuro> }` no prolongar), o caminho do CR1(ii). (b) Não vê escrita aninhada (`reserva.update({ data: { itens: { create \| update } } })`), porque o G1 só olha `reserva.(create\|createMany\|upsert)`. (c) A regex `\.reservaServico\.(…)\s*\(` não pega `prisma.reservaServico\n  .update(`; o gate de pagamentos usa `\s*\.\s*`. (d) Não vê SQL cru em `agendamento_reservas`/`agendamento_reserva_servicos`; o gate de pagamentos vê. (e) Não varre `prisma/seed.ts`, que o gate de pagamentos varre. (f) Em `data:\s*\{[^}]*status…`, o `[^}]*` para no 1º objeto aninhado, então `data: { escolhas: {…}, status: "confirmada" }` passa. (g) Não há o teste "o detector pega uma escrita plantada" | `pagamentoWriters.gate.spec.ts:37-40` (escrita com `\s*\.\s*` + SQL cru), `:84-89` (seed), `:112-125` (detector plantado); `IniciarPagamentoService.ts:235-237`; plan "Gate" | Copiar o molde do `pagamentoWriters.gate`: regex com `\s*\.\s*`, a família toda (`create\|createMany\|createManyAndReturn\|update\|updateMany\|upsert`) em `reserva` **e** `reservaServico`, SQL cru nas duas tabelas e o seed. O detector "plantado" deve cobrir a forma aninhada e a multilinha. Os arquivos que escrevem `status: "confirmada"` **ou** `expiraEm` não nulo (C4, depois do CR1) precisam conter `travarOcupacao(`/`garantirOcupacaoLivre(` |
| CR3 | média | **O `travas.gate.spec.ts` quebra, e a spec diz que ele "não muda" (D3).** O teste "as travas migradas usam o comTrava" exige `\bcomTrava\(` em `FinalizarPagamentoService.ts`. Sem o `comTrava("horario-tardio")`, sobra só `comTravaDoPagamento(`, que não casa (`\bcomTrava` seguido de `D`) | `travas.gate.spec.ts:81-90`; `FinalizarPagamentoService.ts:7,71,280` | Tirar o Finalizar da lista (a trava dele é a `travaPagamento.ts`, que já está nela), com o motivo no comentário. Corrigir o D3 e pôr a mudança no T6 |
| CR4 | média | **O helper aceita um `PrismaClient` em silêncio.** `Prisma.TransactionClient = Omit<PrismaClient, denylist>` é estrutural, então passar `this.prisma` compila. Fora de transação, o `SET LOCAL` não faz nada (só um WARNING) e o `pg_advisory_xact_lock` é solto no fim do próprio statement (autocommit). A exclusão some sem erro nenhum. No caminho C3 o risco é real: o E3 passa pelo `emTransacao`, e um refactor que chame o helper fora dele não seria notado | `node_modules/.prisma/client/index.d.ts` (`TransactionClient = Omit<…, ITXClientDenyList>`); `@prisma/client/runtime/library.d.ts:620` (denylist inclui `$transaction`); `library.js` `_createItxClient(…_t(vl))` (o cliente de transação **remove** essas chaves) | 1ª linha do helper: `if ("$transaction" in tx) throw new Error("garantirOcupacaoLivre exige o cliente da transação")`, mais um teste unitário. No `bancoOcupacaoFake`, o cliente de transação não deve ter `$transaction`, e chamadas ao cliente raiz dentro do corpo devem falhar o teste |
| CR5 | média | **O isolamento da transação não está fixado.** A correção depende de READ COMMITTED: a releitura é um statement **posterior** à espera pela trava, com um snapshot novo. Em REPEATABLE READ/SERIALIZABLE, o snapshot nasce no 1º statement que não é utilitário, que é o próprio `SELECT pg_advisory_xact_lock`, **antes** da espera. A releitura ficaria cega ao que foi commitado enquanto esperava, e o overbooking voltaria. Hoje vale o padrão do PG, mas nada no plano trava isso: um `isolationLevel` futuro ou um `default_transaction_isolation` no banco gerenciado quebram tudo em silêncio. A prova com banco fake (P7) não exercita essa semântica | plan "A releitura é dentro do `tx`: no `READ COMMITTED` padrão…"; `client.ts:4` (`new PrismaClient()` sem opções) | Passar `{ isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }` explícito nas transações que chamam o helper (C1–C3 e, pelo CR1, C4), com um comentário do porquê. No T1, provar também a **visibilidade**: B espera a trava; A insere e faz commit; o `SELECT` seguinte de B vê a linha |
| CR6 | média | **Os prazos não fecham.** O `lock_timeout` de 2 s vale **por statement**, e o helper faz um `pg_advisory_xact_lock` por profissional distinto. Com até 5 profissionais (`MAX_ITENS_CARRINHO = 5`), a espera pode chegar a ~10 s, o dobro do `timeout` padrão de 5 s da transação interativa. O resultado é `P2028`, que no `CriarHold` cai no "outro → rethrow" ⇒ **500** na rota pública, quando devia ser `409`. Além disso, o `SET LOCAL lock_timeout` vale para o resto da transação: no E3, os `updateMany` de sessão/pagamento/reserva que esperam trava de linha passam a falhar em 2 s com `55P03` vindo de query de model (não de raw), e isso o helper não mapeia | `packages/contracts/src/modules/agendamento/index.ts:523`; `@prisma/client/runtime/library.d.ts:2350-2351` (maxWait 2000 / timeout 5000); `EscritorPagamentoReserva.ts:273-299` | Um orçamento só: `timeout` explícito na `$transaction` (ex.: 8 s) e `maxWait` declarado, ou o `lock_timeout` dividido pelo número de chaves. Mapear `P2028`/`P2024` na fronteira do C1/C2 para `409 SLOT_EM_HOLD` (com as chaves NX soltas), ou documentar o 500 como aceito. Pôr no plano que o `SET LOCAL` cobre também as travas de linha do resto da transação |
| CR7 | baixa | **E3: uma disputa passageira devolve o dinheiro.** Se a trava não sai em 2 s (`OcupacaoEmDisputa`), o plano faz `devolver("horario_indisponivel", { cancelarReserva, encerrar })`: reembolsa e cancela uma reserva cujo horário pode estar livre. É o mesmo comportamento de hoje (`comTrava` não pegou ⇒ devolve), mas agora a disputa é só contenção de banco, e a trava `pagamento:<id>` já serializa as execuções do mesmo pagamento | `FinalizarPagamentoService.ts:289-290`; plan C3 | `OcupacaoEmDisputa` ⇒ `"conflito"` (o job tenta de novo); `OcupacaoIndisponivel` ⇒ devolve. Ou registrar a escolha atual como deliberada |
| CR8 | baixa | **O `bancoOcupacaoFake.ts` fica em `src/` sem `.spec.`, então todos os gates o varrem.** Se ele reconhecer o SQL pela string `pg_advisory_xact_lock` (provável, para simular a trava), o G3 ("só em `ocupacao.ts`") fica vermelho. Além disso, o fake prova a **orquestração** dos serviços (CA1–CA6), não a semântica do PG (commit visível antes de soltar a trava, READ COMMITTED, `lock_timeout`). Isso fica no T1 | plan "Arquivos" (`services/reservas/bancoOcupacaoFake.ts`); `travas.gate.spec.ts:48`; o mesmo filtro no G3 proposto | Pôr o fake na lista do G3 com o motivo, ou reconhecer a trava por chamada (`$executeRaw` com a chave), sem a string. Deixar explícito no plano que a prova de PG é o T1 (somado ao CR5) |
| CR9 | baixa | **Premissas P1/P2: versão e forma do erro.** Está instalado o Prisma **5.22.0**, não o 5.20 que a spec cita. O motor tem a mensagem `Raw query failed. Code: \`…\``, o que é coerente com o `P2010` + `meta.code` da P2. Mas o `40P01` numa query de **model** sai como `P2034`, não como `P2010`. Só importa se o mapeamento for usado fora dos raw (ver CR6). O `uo()` do runtime só barra `ALTER` com parâmetros, então `SET LOCAL` via `$executeRawUnsafe` sem parâmetro passa | `node_modules/@prisma/client/package.json` (`"version": "5.22.0"`); `query_engine-windows.dll.node` (string `Raw query failed. Code:`); `library.js` (`Em=/^(\s*alter\s)/i`) | Corrigir a versão na spec. No T1, anotar `code`/`meta.code` dos dois erros e confirmar que o `$executeRaw` com `BigInt` resolve a sobrecarga `pg_advisory_xact_lock(bigint)` (e não `(int,int)`) |
| CR10 | baixa | **A lista de testes afetados é vaga** ("e o que mais usar `$transaction` nos fakes") | `pagamento.http.spec.ts:61,201-202` (`$transaction` que lança por padrão), `isolamento.spec.ts:57,67`, `reservas.http.spec.ts`, `reservasPainel.http.spec.ts` | Listar no T4–T6 as specs HTTP que passam pelo `CriarHold`/reagendar/E3 e precisam de `$transaction` + `$executeRaw(Unsafe)` + `reservaServico.findFirst` no mock |

## O que se sustenta

- **Inventário de criar/mover (C1–C3)**: o grep em `src`, `scripts` e `prisma` confirma que `reserva.create` só aparece em
  `CriarHoldService.ts:218` e `reservaServico.update` só em `ReagendarItemService.ts:171`. Os `data` com
  `status: "confirmada"` estão só em `ConfirmarReservaService.ts:107` e `EscritorPagamentoReserva.ts:294,358`. Nenhum
  caminho faz `cancelada → confirmada` (os `updateMany` de `CancelarReserva*`, `devolverSessao`, `cancelarPeloCliente` e
  `encerrarSessao` só liberam). O painel não cria reserva, o seed e os scripts não escrevem reserva, e mudar a duração
  do serviço não mexe nos itens (snapshot, `schema.prisma:398-416`). O que falha é só a afirmação sobre o **C4** (CR1).
- **D1 (b) é a escolha certa entre as três.** O argumento contra a (a) procede: o predicado de uma constraint de
  exclusão tem de ser imutável, e a ocupação depende de `expiraEm` × relógio. A (c) troca o problema por um prazo
  Redis. Uma variante com `FOR UPDATE` na linha do profissional evitaria hash e SQL cru, mas disputaria com as edições
  do painel e precisaria de migration para não ser um update vazio. A (b) é melhor. O defeito está no alcance (C4), não
  na escolha.
- **Ordem e deadlock:** nenhum caminho C1–C3 toma trava de linha antes da consultiva. As travas Redis não esperam.
  Nenhum chamador do `nucleo` está dentro de uma transação de banco (`CancelarReservaPainelService.ts:209-240`,
  `PagarNoLocalService.ts:135`, `IniciarPagamentoService.ts:357`). A ordem total por bigint, deduplicada, não tem ciclo.
  No E3, o helper como 1º passo do `emTransacao` vem antes dos `updateMany` de sessão e pagamento
  (`EscritorPagamentoReserva.ts:272-299`).
- **Semântica do PG** (com o CR5 fixado): em READ COMMITTED, o PG publica o commit (`ProcArrayEndTransaction`) antes de
  soltar as travas, e o `findFirst` seguinte tira snapshot novo. "Travar → reler → gravar" serializa. Um `agora` velho
  na releitura do E3 é **conservador**: conta mais holds como ativos.
- **O predicado é o mesmo do motor:** `gerarSlots.ts:88-90` usa `[inicio, fim)` sem buffer na ocupação, igual à
  releitura proposta. `ReservasOcupadasProvider.ts:62-77` e `VerificarAgendamentosAfetadosService.ts:87-97` têm o mesmo
  `OR`, e extraí-lo para `ocupacaoAtivaWhere` não muda nenhum `where`.
- **Remover `reagendar-horario` e `horario-tardio`** não afeta a prova de dono (`conferirDonoDoHold.ts`, prolongar e
  re-trava por NX do `Iniciar`) nem a trava da reserva (0027). A releitura `nucleo(entrada, true)` sem trava do horário
  é correta e evita o auto-bloqueio que a 0033 contornava. O único efeito colateral é o gate do CR3.
- **Invariantes:** o tenant está na chave e no `where`, e a colisão de hash só serializa. Nenhuma rota ou portão de
  entitlement mudou (a exceção do E3 continua igual). Na superfície pública, conflito ou disputa viram 409 com as chaves
  NX soltas; ressalva para o 500 do CR6. P0 (`lock_timeout` vale para trava consultiva) foi conferida. Não há migration
  nem contrato, e o rollback é reverter a branch.

---

## Rodada 2

- Data: 2026-10-05. Releitura dos três artefatos reescritos (spec D1b/D2/D5/D8, plan, tasks T1–T11) contra o código.
- **Confiança:** alta
- **Classificação:** **GO com ajustes.** Nenhum bloqueante e nenhum achado alto. O desenho novo fecha o CR1, e as
  premissas P1–P4 foram conferidas no Prisma 5.22 + PG 16; a P5 foi aceita pela semântica do PG. Os ajustes abaixo
  são de gate e de mensagem.

### O que tentei falsificar, e por que se sustenta

- **A nova tentativa repete transações com efeito?** Não. A disputa (`ok: false`) nasce no helper, que é o 1º passo
  de toda transação. Antes dele só há leituras: o `findMany` dos itens no Escritor. A `$transaction` é desfeita
  inteira, então nenhum `updateMany` de sessão, pagamento ou reserva fica gravado. `TransicaoRecusada` e
  `OcupacaoIndisponivel` **não** repetem (plan `comTransacaoDeOcupacao`), e o `emTransacao` continua convertendo só a
  `TransicaoRecusada` em `false` (`EscritorPagamentoReserva.ts:819-829`). Os efeitos fora do banco (Stripe,
  notificação, `posConfirmacao`, `devolverTudo` dos contadores) estão todos fora do corpo. O `gerarTokenOpaco()` do
  `reserva.create` é regerado a cada tentativa, o que não tem efeito. As pausas acontecem dentro do `comTrava` da
  reserva ou do pagamento, que são renovados, e ficam abaixo de 100 ms.
- **C4 com `agora` velho (CR1).** Os dois ordenamentos fecham sob a trava. Se H2 é gravado antes, a releitura da
  transição de H, mesmo com o `agora` antigo, conta H2 como ativo (o `expiraEm` de H2 está no futuro ou ele já foi
  confirmado) e recusa. Se a transição vem antes, H fica confirmado ou prolongado e o `CriarHold` de H2 relê sob a
  mesma trava e recusa. Um `agora` velho só torna a releitura mais conservadora. O que sobra é a leniência do #166,
  sem sobreposição.
- **Ordem banco → Redis no `Iniciar`.** O prolongar no banco, sob a trava, vem antes do `prolongar`/re-trava NX no
  Redis (`IniciarPagamentoService.ts:235-252`). Se o Redis falhar depois do commit, o `expiraEm` estendido fica (é o
  #167, que já existia). Isso **não** abre sobreposição: H foi estendido depois da releitura sob a trava, e qualquer
  `CriarHold` posterior o enxerga. A re-trava NX negada porque um H2 no mesmo instante segura a chave por um instante
  dá `HOLD_EXPIRADO` com o banco estendido (#167), e o H2 recebe 409 na releitura. Não há overbooking.
- **Escritor fora da lista de 7?** Varredura de `.(reserva|reservaServico).(create|createMany|createManyAndReturn|
  update|updateMany|upsert|delete|deleteMany)` e de `agendamento_reserva*` em `src`, `scripts` e `prisma`, sem
  `.spec.`. Os achados são exatamente `CriarHoldService.ts:218`, `ReagendarItemService.ts:171`,
  `ConfirmarReservaService.ts:104`, `IniciarPagamentoService.ts:235`, `CancelarReservaPainelService.ts:93,121,213`,
  `CancelarReservaPorTokenService.ts:98` e o Escritor (`:221,286,355,411,438,482,515`). Não há SQL cru nessas tabelas,
  o `core` não escreve reserva e o seed também não. A única relação de outro model para `Reserva` é a
  `PagamentoReserva.reserva` (`schema.prisma:989`), e a escrita aninhada por ela só é possível no Escritor, por causa
  do `pagamentoWriters.gate`. Lista completa.
- **Deadlock / pool.** O `try_` não espera, então não há ciclo entre as travas consultivas nem conexão presa em espera.
  Não há `SET LOCAL`. O `timeout` de 5 s da transação não é alcançado por disputa. O RC explícito confere (P4) e a
  guarda `"$transaction" in tx` confere (P3, coerente com o `_createItxClient(…_t(vl))` do runtime).
- **Cobrança / entitlement.** O `ocupacao.ts` só importa tipos do Prisma. O grafo do `cobranca.gate` não ganha aresta
  para o `StripeClient` nem para a `situacaoCobranca`.

### Achados novos

| id | severidade | achado | evidência arquivo:linha | ajuste proposto |
|----|-----------|--------|-------------------------|-----------------|
| R2-1 | média | **O G2 é por arquivo, e o Escritor tem os dois tipos de método.** Ele está na lista "ocupa" e passa no G2 se contiver **um** `garantirOcupacaoLivre(`. Um método novo no Escritor que confirma (`status: "confirmada"`), estende o `expiraEm` ou faz escrita aninhada via `pagamentoReserva.update({ data: { reserva: { update } } })` passaria sem o helper. A spec descarta isso dizendo que "o teste de unidade dele prova quais chamam o helper", mas o teste só cobre os métodos que já existem. Do outro lado, os arquivos "libera" (`CancelarReservaPainelService`, `CancelarReservaPorTokenService`) não têm nenhuma asserção de que só liberam: um `data: { status: "confirmada" }` novo ali passa no G1 (o arquivo já está na lista) e não é checado pelo G2 | spec D8 ("O Escritor é 'ocupa' porque…"); `EscritorPagamentoReserva.ts:262-372` (ocupam) × `:200-233,384-520` (liberam); `schema.prisma:989`; molde de corte por método em `routes.gate.spec.ts` (`matchAll` de `^\s{2}(?:async\s+)?(\w+)\s*\(`) | **G2b:** no Escritor, cortar o fonte por método. Todo método cujo corpo escreve `reserva` com `status: "confirmada"`/`"hold"` ou `expiraEm:` diferente de `null`/`…agora`, ou tem `reserva: {` dentro de um `data`, precisa conter `garantirOcupacaoLivre(`. Além disso, travar a lista desses métodos (`confirmarPago`, `confirmarNoLocal`). **G2c:** os arquivos "libera" não contêm `status:` com `"confirmada"` ou `"hold"` em `data`, nem `expiraEm:` diferente de `null`. Pôr os dois no G4 (detector plantado) |
| R2-2 | média | **A disputa no dono do hold mostra "Escolha outro".** O D5 manda `409 SLOT_EM_HOLD` no confirmar, no "no local" e no prolongar. O agendar traduz esse código por "Esse horário está sendo reservado por outra pessoa. Escolha outro." e diz isso a quem **segura** o hold, numa contenção de milissegundos. O cliente é levado a largar uma reserva válida. No `/pagamento` o código cai no genérico de `mensagemPagamento`, com o mesmo texto | `apps/agendar/src/lib/format.ts:54,152`; `apps/agendar/src/lib/pagamento.ts:274-295` (`SLOT_EM_HOLD` não tem ramo próprio); spec D5, colunas "C4 confirmar / no local" e "C4 prolongar" | Nas rotas do dono (confirmar, no local, prolongar do `Iniciar`), mapear a disputa para o código existente `RESERVA_EM_ALTERACAO` ("Esta reserva está sendo alterada agora. Tente de novo em instantes."). Ele não está no mapa do agendar, então a mensagem do servidor aparece. Ou subir as tentativas só nesses caminhos. Manter o `SLOT_EM_HOLD` só no `CriarHold` e no reagendar. Um teste por rota |
| R2-3 | baixa | **A exclusão de `*Fake.ts` vale só para o gate novo.** O `bancoOcupacaoFake.ts` implementa `sessaoPagamento`/`pagamentoReserva.updateMany` para o Escritor (T3), mas o `pagamentoWriters.gate` e o `travas.gate` **não** excluem fakes. Se o fake chamar por ponto (`this.sessaoPagamento.updateMany(`, `.tentarSegurar(`), esses gates ficam vermelhos | `pagamentoWriters.gate.spec.ts:36-37,71` (filtro só de `.spec.`); `travas.gate.spec.ts:48`; plan "Arquivos" | No T3, escrever o fake só com literais de objeto (`sessaoPagamento: { updateMany: … }`), sem as formas `.x.updateMany(`, e anotar isso. Ou fazer os três gates ignorarem `*Fake.ts` de forma consistente |

### Status dos achados da rodada 1

| id | status | como |
|----|--------|------|
| CR1 | ✅ | C4 (confirmar, pago no prazo, no local, prolongar) entra no helper sob a trava; CA5. Argumento conferido acima |
| CR2 | ✅ parcial | O gate segue o molde do `pagamentoWriters` (multilinha, família inteira, SQL cru, seed, detector plantado, lista classificada). Falta o corte por método no Escritor e a asserção dos "libera" ⇒ R2-1 |
| CR3 | ✅ | O `travas.gate` perde o Finalizar, com comentário (D3, T6) |
| CR4 | ✅ | Guarda `"$transaction" in tx` (P3 conferida) e CA9 |
| CR5 | ✅ | `isolationLevel: ReadCommitted` explícito (P4); a P5 foi aceita pela semântica do PG e registrada nas notas (T1) |
| CR6 | ✅ | `pg_try_` sem espera e sem `SET LOCAL`; a disputa não alcança o `timeout` |
| CR7 | ✅ | Disputa no E3 e no pago no prazo ⇒ `"conflito"`, sem devolver |
| CR8 | ✅ | O fake é `*Fake.ts`, fora do gate novo. Ressalva R2-3 |
| CR9 | ✅ | Versão 5.22.0; P1/P2 conferidas; o `try_` evita o `void` |
| CR10 | ✅ | Lista de specs explícita (plan "alterar testes", T4–T7) |
