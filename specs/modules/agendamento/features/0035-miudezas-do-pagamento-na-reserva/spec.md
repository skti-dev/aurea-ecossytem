# [0035] Miudezas do pagamento na reserva: relógio do Finalizar, ordem Redis × banco no Iniciar e desfechos honestos

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui
- Roadmap: itens **#166**, **#167** e **#168** (seção AP, levantados na `agendamento/0033`). Branch
  `fix/0035-miudezas-do-pagamento-na-reserva`, a partir de `staging`.

> **Rodada 2** — incorpora `critique.md` (GO com ajustes, CR1–CR8) e `invariantes-guard.md` (GO com ajustes, A1–A5):
> `restaurar` sobre todas as chaves (CR1), compensação num ponto só (CR2/A1), no teto a sessão anterior não é expirada
> (CR3), efeito real do `agora` velho corrigido (CR4), redação do fail-closed (A2).

## Problema / motivação

Três sobras do pagamento na reserva (0029) que a 0033 (travas renovadas) e a 0034 (trava da ocupação por intervalo)
deixaram registradas. Nenhuma gera overbooking desde a 0034 — a ocupação é relida sob a trava do profissional em toda
escrita que ocupa a agenda —, mas cada uma deixa o sistema dizer ou fazer uma coisa diferente do que aconteceu.

### #166 — o `agora` do Finalizar é lido antes da releitura no Stripe

`FinalizarPagamentoService.nucleo` lê o relógio em `:86` e só depois relê a sessão no Stripe (`:99`, até
`timeoutMs`: 8 s no job, 4 s no inline). Esse `agora` velho segue para tudo o que vem depois:

| Uso | Linha | Efeito do `agora` velho (depois da 0034) |
|-----|-------|------------------------------------------|
| Ramo `criando` (sem Stripe) | `:90-91` | Nenhum: não há chamada ao Stripe antes dele. |
| Pix: `pixExpiraEm` de reserva (fallback) | `:131-134` | Segundos a menos no prazo do QR (fallback raro: o Stripe manda o `expires_at`). Cosmético. |
| `encerrarPorFalha` (expirado/falhou) | `:126`, `:146` | `encerradaEm` e a liberação `expiraEm = agora` segundos no passado. Liberar "mais cedo" um hold que já vai ser liberado é inofensivo. Cosmético. |
| `open` + job vencida ⇒ `expire` | `:151` | Conservador: decide "não venceu" por alguns segundos e o job pega na próxima rodada. |
| Passo 6 — "dentro do prazo" | `:271` | **Leniência:** uma reserva vencida há até `timeoutMs` é confirmada pelo caminho "no prazo", **sem o motor** (expediente e antecedência mínima, que o E3 confere). O `where` do `confirmarPago` (`expiraEm > agora`) usa o mesmo `agora`, então casa. |
| Releitura da ocupação (passos 6 e 7) | `EscritorPagamentoReserva.ts:842` | Conservador: um hold alheio vencido nesses segundos ainda contaria como ocupando. **Praticamente inalcançável** depois da 0034 (CR4): para coexistir com a nossa reserva, o hold alheio teria de nascer com ela já vencida e ter o `expiraEm` encurtado (`encerrarSessao` com `liberarReserva`) dentro dos ≤ 8 s do `retrieve`. |
| Carimbos (`pagaEm`, `reembolsoSolicitadoEm`) | `:182-192`, `confirmarPago` | Segundos de atraso. Cosmético. |

**Overbooking: nenhum** — a sobreposição é decidida na releitura sob a trava (0034), e um `agora` velho só conta MAIS
holds como ativos (`ocupacao.ts:27`). O que sobra é a **leniência de prazo** do passo 6 (e carimbos atrasados).

### #167 — o Iniciar estende a reserva no banco antes do Redis, sem desfazer

`IniciarPagamentoService.dentroDaTrava`, passo 9: estende o `expiraEm` no banco (`:246-262`, dentro de
`comTransacaoDeOcupacao`) e **só depois** prolonga as chaves do Redis (`:276-287`). Três buracos:

1. **Redis nega** (`prolongar`/NX `false`): responde `HOLD_EXPIRADO` com o banco **já estendido** até
   `expires_at + 12 min` (~43 min). O cliente ouviu "a reserva expirou"; o horário fica preso na agenda até lá.
2. **Redis lança** (caiu no meio da requisição): o erro sobe cru (500), sem `devolverTudo` e com o banco estendido.
3. **Carrinho de N itens:** a chave 1 prolongada e a 2 negada deixa a 1 com TTL de ~43 min — um `CriarHold` naquele
   instante exato leva `SLOT_EM_HOLD` até lá.

E um quarto, achado nesta spec: o **teto de 3 sessões** (E2) só é conferido no `novaSessao` (passo 10, `:290`),
**depois** de gastar os contadores e de estender banco e Redis — e o `tratarAnterior` (`:351-367`) ainda expira no
Stripe, antes disso, uma sessão anterior de outro meio que o cliente **podia pagar**. A 4ª tentativa responde
`LIMITE_DE_TENTATIVAS` tendo matado o checkout utilizável e gasto o teto por IP. (O prazo estendido em si já vinha da
3ª sessão; a 4ª só o empurra pelo tempo decorrido, sempre sob o `prazoMaximo` — CR3.)

### #168 — desfechos que não dizem o que aconteceu

- **(a)** O `devolver` do Finalizar (`:178-195`) ignora o `boolean` de `escritor.devolverSessao`
  (`EscritorPagamentoReserva.ts:387`): quando a transição não casa (outra execução já deu destino ao dinheiro — `paga`,
  `reembolso_*`), o desfecho diz `pagamento_devolvido` (ou `pagamento_divergente`), o webhook grava isso no ledger, e o
  `reembolsarSeFora` ainda roda sobre uma sessão que não é nossa para devolver. Sob a trava `pagamento:<id>` isso só
  acontece se a trava foi perdida (0033) ou se um caminho fora dela mexeu na sessão — raro, mas o registro mente.
- **(b)** O job (`ReconciliarPagamentosService.ts:93`) conta `sessoesVencidas++` também quando o Finalizar respondeu
  `"ocupado"` (não rodou: outro caminho segurava a trava). A linha de log da rodada infla.

## Decisões

### D1 — Relógio do Finalizar: um `agora` antes do Stripe, outro depois (#166)

| Relógio | Lido em | Vale para |
|---------|---------|-----------|
| `agoraAntes` | início do `nucleo` (como hoje) | só o ramo `criando` (sem `checkoutSessionId`): não há Stripe antes dele |
| `agora` | **logo depois do `sessions.retrieve`** (e da conferência do id relido) | **tudo** o que segue: Pix (`pixExpiraEm`), `encerrarPorFalha`, decisão `open` + job, e o `aoPagar` inteiro (passo 6 "no prazo", `confirmarPago`, `confirmarPagoSemReserva`, `devolverSessao`) |

- A releitura recursiva (`nucleo(entrada, true)`) relê o relógio por construção.
- **Não** se relê de novo antes de cada escrita: entre o `agora` pós-Stripe e a transação só há leituras do banco
  (milissegundos); o motor do E3 usa o próprio relógio. O resíduo — relógios divergentes entre instâncias, e o `agora`
  da api × `now()` do banco — é o **#169**, fora daqui.
- Efeito: some a leniência do passo 6 (reserva vencida vai para o E3, com o motor). Os carimbos passam a ser do
  instante da decisão. Nada fica menos seguro: o passo 6 e o `where` do `confirmarPago` usam o mesmo `agora`.

### D2 — Iniciar: Redis primeiro, banco depois; a compensação mora só no Redis (#167)

Passo 9 reordenado:

- **9a. Redis.** Para cada chave do hold, na ordem de hoje: `prolongar` (dono pelo Redis) ou `prolongar || NX` (prova
  pelo hash). O `try` envolve **só** as chamadas ao Redis e produz um resultado: `ok`, `negou` ou `lancou`.
  - `negou` ⇒ compensação → `409 HOLD_EXPIRADO`. **A reserva não foi estendida.**
  - `lancou` (Redis caiu) ⇒ compensação → `503 PAGAMENTO_INDISPONIVEL`. **No passo 9, Redis falhando ⇒ 503, sem
    estender a reserva nem criar sessão no Stripe** (fail-closed). (Redis fora desde o início falha antes, no
    `conferirDonoDoHold`/`comTravaDoPagamento` — pré-existente, fora daqui; A2 do guard.)
- **9b. Banco.** `comTransacaoDeOcupacao` exatamente como hoje (0034). Qualquer falha — `count 0`,
  `OcupacaoIndisponivel`, `OcupacaoEmDisputa`, erro de banco — ⇒ compensação → o **mesmo** erro de hoje
  (`HOLD_EXPIRADO`, `RESERVA_EM_ALTERACAO`, propaga). Um ponto só de compensação no 9b (hoje `OcupacaoIndisponivel` cai
  no `catch` e depois no `count !== 1`).
- **Compensação = `restaurar(todas as chaves do hold)` + um único `devolverTudo` em best-effort**, sempre **fora** do
  `try` do Redis (CR2/A1: senão um `devolverTudo` que lança no meio rodaria duas vezes e daria crédito ao disjuntor).
  Todas as chaves, e não só as que responderam `ok` (CR1): um `prolongar`/NX pode ter sido aplicado no Redis antes de
  o timeout chegar ao cliente.

**`restaurar(chaves)`** — o Redis volta a espelhar o banco: relê a reserva por `{ id, tenantId, status: "hold" }` e,
para cada chave, `prolongar(chave, segredo, expiraEm − agora)` se o hold ainda está no prazo, ou `liberar(chave,
segredo)` se não. Leitura falhou ⇒ `liberar`. Nunca lança (log só com ids) e para na **primeira** exceção do Redis
(CR7: cada comando pode esperar a reconexão). Sobre uma chave que esta requisição não chegou a tocar, só a reespelha.
Por que é seguro:

- **O Redis não decide ocupação** (0034): a fonte de verdade é o banco, relido sob a trava do profissional. O pior que
  uma compensação pode fazer no Redis é **soltar a prova de dono** — e não prender horário.
- **A prova de dono pelo hash existe sempre neste ponto:** o pagamento foi aberto no passo 3 com `segredoHash` do
  mesmo segredo. Uma nova tentativa do cliente passa pelo hash e re-trava com NX (`:280-282`). Quem exige a prova só
  pelo Redis não perde nada: o `ConfirmarReservaService` (`:86`) já recusa com `PAGAMENTO_EM_ANDAMENTO` quando há
  pagamento (`:91-100`); `PagarNoLocal` (`:71-72`) e a situação (`:50`) aceitam o hash (A4 do guard).
- **Nunca solta um hold que outra execução prolongou:** `prolongar`/`liberar` comparam o segredo (só tocam as chaves
  deste cliente), a restauração **lê** o prazo que o banco tem agora (se outra execução estendeu e já gravou, o Redis
  fica com o prazo dela), e a compensação nunca escreve no banco. Se a outra execução gravar depois da leitura, o Redis
  fica mais curto que o banco — só a prova pelo Redis vence antes; o hash cobre.
- **Queda do processo entre 9a e 9b:** o Redis fica estendido e o banco não. Só o NX daquele instante exato fica preso
  até o TTL; a agenda (motor e releitura) segue pelo banco. Na ordem de hoje, a mesma queda prende a **agenda**.

**Por que não "banco primeiro + desfazer o `expiraEm`":** exige uma escrita nova de desfazer (condicional pelo valor
exato gravado, para não desfazer outra execução), continua precisando desfazer as chaves parciais do Redis (buraco 3),
e uma queda entre as duas etapas deixa a agenda presa. A ordem Redis → banco precisa de uma compensação só, no lugar
que não decide ocupação.

### D2b — O teto de sessões é conferido antes de gastar contador e de estender (#167, 4º buraco)

Em dois pontos, os dois por `{ id, tenantId }`:

1. **Na releitura que já existe dentro da trava** (`:194-197`, o `select` ganha `sessoesCriadas`): no teto
   (`sessoesCriadas >= MAX_SESSOES_POR_RESERVA`), o `tratarAnterior` ainda pode **reaproveitar** a URL anterior (mesmo
   meio, valendo — não gasta teto) e ainda responde `PAGAMENTO_EM_PROCESSAMENTO` para o Pix com QR; mas, em vez de
   expirar a anterior no Stripe para criar outra, responde **`409 LIMITE_DE_TENTATIVAS` sem `expirarOuFinalizar`**
   (CR3). A sessão anterior segue viva e pagável; se o cliente pagar por ela, o webhook/job confirmam. A `criando` é
   encerrada como hoje (não há URL em mão de ninguém).
2. **Depois do `tratarAnterior` e antes do disjuntor**, relê `status` e `sessoesCriadas`: `pago` ⇒ `409
   PAGAMENTO_JA_CONFIRMADO`; não `em_andamento` ⇒ `409 PAGAMENTO_ENCERRADO` (o `tratarAnterior` pode ter finalizado a
   anterior agora — inclusive `expired` ⇒ `encerrarPorFalha` ⇒ pagamento encerrado, CR6); no teto ⇒ `409
   LIMITE_DE_TENTATIVAS`. Tudo **sem** contar disjuntor/IP e **sem** estender nada.

O `novaSessao` continua a autoridade (transacional); a pré-conferência é exata sob a trava `pagamento:<id>` (só o
Iniciar cria sessão, e sempre com ela). Se ainda assim o `novaSessao` recusar (trava perdida), segue o comportamento de
hoje — resíduo registrado no roadmap junto com o de baixo.

**Fora (registrado no roadmap):** falhas do `create` no Stripe (passo 11: `account_invalid`, dados recusados,
`invalid_request`, URL inválida) depois do passo 9 deixam o hold estendido. Ali o cliente ouve "tente de novo" e o hold
continua **dele** — encurtar exigiria a escrita de desfazer que a D2 evita.

### D3 — `devolver` honra o `boolean` do `devolverSessao` (#168a)

- `true` ⇒ como hoje: reembolso inline fora do webhook e o desfecho do ramo (`pagamento_devolvido` /
  `pagamento_divergente`).
- `false` ⇒ **sem** `reembolsarSeFora`; relê a sessão por `{ id, tenantId }`:
  - status com destino (`paga`, `reembolso_pendente`, `reembolsada`, `reembolso_falhou`) ⇒ **`"nada"`** (outra execução
    já resolveu; o idempotente do topo do `nucleo` diria o mesmo). Vale para os **8** chamadores do `devolver`
    (`:207, :214, :238, :249, :252, :273, :284, :287`); com `false`, nem o cancelamento da reserva nem o encerramento
    do pagamento se aplicam — a transação inteira é desfeita (`emTransacao`, `EscritorPagamentoReserva.ts:853-862`);
  - qualquer outro (não deveria acontecer: o `devolverSessao` aceita `aberta|processando|encerrada`) ⇒ **`"conflito"`**
    com o log de hoje.
- **Sem laço de reentrega:** o `nucleo` não recursa neste caminho. O webhook traduz `"nada"` ⇒ `ignorado` e
  `"conflito"` ⇒ `conflito` — os dois com 200 e o ledger fechado (`ProcessarEventoPagamentoService.ts:158-169`); só
  `"ocupado"` pede reentrega, como hoje. A situação ignora o desfecho e lê o banco (`SituacaoPagamentoService.ts:66`).
  O job conta a linha e, no `"conflito"`, a pega de novo na próxima rodada se a sessão ainda estiver viva. Os chamadores
  inline (`expirarOuFinalizar` do Iniciar, `PagarNoLocal`, `CancelarReservaPainel`) já relêem a sessão em desfecho não
  reconhecido.

### D4 — O job só conta o que rodou (#168b)

`resumo.sessoesVencidas++` só quando o desfecho **não** é `"ocupado"`. `"conflito"` e `"nada"` contam (o Finalizar
rodou sobre a linha).

## Resultado esperado (critérios de aceite)

1. **#166:** com o relógio avançando durante o `retrieve`, uma reserva que vence nesse intervalo vai para o E3 (motor
   consultado, `confirmarPago` com `tardio: true`), e não para o passo 6.
2. O `agora` entregue a `confirmarPago`, `confirmarPagoSemReserva`, `devolverSessao`, `encerrarSessao` (via
   `encerrarPorFalha`) e `marcarProcessando` (`pixExpiraEm` de fallback) é o lido **depois** do `retrieve`.
3. O ramo `criando` continua decidindo com o relógio do início e **sem** chamar o Stripe.
4. **#167:** Redis negando no passo 9 ⇒ `409 HOLD_EXPIRADO`, `reserva.updateMany` **não** chamado, contadores
   devolvidos, sem sessão.
5. Redis lançando no passo 9 ⇒ `503 PAGAMENTO_INDISPONIVEL`, reserva não estendida, sem sessão nova, sem `create` no
   Stripe; com o `devolver` também lançando, ainda 503 e o disjuntor devolvido **uma** vez só.
6. Carrinho de 2: chave 1 prolongada e chave 2 negada (ou lançando) ⇒ as **duas** chaves voltam ao prazo que o banco
   tem (ou são soltas se o hold venceu).
7. Falha no banco (count 0, sobreposição, disputa, erro) depois de prolongar o Redis ⇒ as chaves voltam ao prazo do
   banco; o erro é o de hoje; contadores devolvidos.
8. `restaurar` nunca toca chave de outro segredo e nunca lança (leitura do banco falhando ⇒ solta; Redis falhando ⇒
   para na 1ª exceção, log com ids).
9. Teto: `sessoesCriadas = 3` ⇒ com URL reaproveitável (mesmo meio, valendo) ⇒ a mesma URL, como hoje; com anterior
   `aberta` de outro meio ⇒ `409 LIMITE_DE_TENTATIVAS` **sem** `expire` no Stripe; sem anterior ⇒ `LIMITE`. Sempre
   **antes** de contar e de estender.
9b. Pagamento relido depois do `tratarAnterior`: `pago` ⇒ `PAGAMENTO_JA_CONFIRMADO`; `encerrado` ⇒
   `PAGAMENTO_ENCERRADO`; nada contado.
10. **#168a:** `devolverSessao` `false` ⇒ sem `reembolsar`; desfecho `"nada"` com a sessão relida já com destino,
    `"conflito"` caso contrário; vale para o passo 1 (divergente) e para os demais `devolver` (incluindo um ramo com
    `cancelarReserva`/`encerrar`).
11. **#168b:** `"ocupado"` não conta em `sessoesVencidas`; os demais desfechos contam.
12. Nenhum contrato, rota ou migration. Os gates `pagamentoWriters`, `ocupacao` e `travas` seguem verdes **sem**
    mudança de lista.

## Escopo

- **Dentro:** `FinalizarPagamentoService` (relógio pós-Stripe, `devolver`), `IniciarPagamentoService` (passo 9
  reordenado, `restaurar`, pré-conferência do teto), `ReconciliarPagamentosService` (contagem), e os specs desses três.
  Roadmap (#166–#168 ✅, item novo do resíduo), notas de implementação.
- **Fora:** relógio do banco nas transições e constraint de exclusão (#169); IPv6 /64 no hold (#170); devolução do
  teto do `CriarHold` (#171); hold estendido após falha do `create` no Stripe (item novo, D2b); qualquer mudança no
  `EscritorPagamentoReserva`, no `HoldStore` ou nas rotas.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma escrita nova. As leituras novas são por `{ id, tenantId }` (sessão relida no
  `devolver`; reserva relida no `restaurar`; pagamento relido na pré-conferência). As escritas continuam no escritor
  único (`pagamentoWriters.gate.spec.ts`) e no `comTransacaoDeOcupacao` do Iniciar (`ocupacao.gate.spec.ts`), com
  `tenantId` no `where`. As chaves do Redis já levam o `tenantId` (`chavesDoHold`).
- **Entitlement:** inalterado. O Iniciar segue atrás do portão (`cobranca.gate.spec.ts`); a exceção declarada do
  webhook/job (finalização e reembolso sem reconferir a assinatura) não muda de alcance — o `devolver` passa a fazer
  **menos** (não reembolsa quando não devolveu).
- **Superfície:** pública (`POST public/:slug/reservas/:reservaId/pagamento`), já com rate-limit, zod, teto por IP e
  disjuntor. Fica **mais** fechada: no passo 9, Redis falhando ⇒ 503 sem estender a reserva nem criar sessão no Stripe
  (fail-closed); a pré-conferência do teto não gasta contador nem expira checkout utilizável; nenhum erro novo exposto;
  nenhuma resposta passa a dizer mais do que hoje.

## Impacto por app

- **api:** os três serviços e os três specs.
- **painel / agendar:** nenhum. Os códigos de erro são os de hoje (`HOLD_EXPIRADO`, `PAGAMENTO_INDISPONIVEL`,
  `LIMITE_DE_TENTATIVAS`, `RESERVA_EM_ALTERACAO`, `PAGAMENTO_JA_CONFIRMADO`, `PAGAMENTO_ENCERRADO`), já mapeados.
- **contracts:** nenhum (`DesfechoFinalizacao` e `ResultadoPagamentoConnect` são internos da api e não mudam).

## Contratos de API envolvidos

Nenhum novo. `POST public/:slug/reservas/:reservaId/pagamento` muda só **quando** responde cada erro, sempre com códigos
já mapeados no agendar:

- Redis caindo no passo 9: `503 PAGAMENTO_INDISPONIVEL` em vez de 500;
- 4ª tentativa: `LIMITE_DE_TENTATIVAS` mais cedo (sem contar, sem estender, sem expirar a anterior de outro meio);
- `tratarAnterior` encerrou o pagamento (sessão `expired`, CR6): `PAGAMENTO_ENCERRADO` em vez de `HOLD_EXPIRADO`;
- `tratarAnterior` achou a anterior paga: `PAGAMENTO_JA_CONFIRMADO` em vez de `HOLD_EXPIRADO` (R4).

## Notificações (WhatsApp / e-mail)

Nenhuma mudança. O e-mail de devolução (0030, #136) sai do job pela sessão `reembolsada` — com o D3, uma sessão que não
foi devolvida por esta execução simplesmente não é marcada por ela.

## Riscos / questões em aberto

- **R1 — Redis estendido sem banco (queda entre 9a e 9b):** só o NX do instante exato fica preso até o TTL (~43 min);
  a agenda segue pelo banco. Aceito (D2).
- **R2 — `restaurar` com o Redis caindo:** as chaves ficam no TTL de 9a. Mesmo efeito de R1; logado.
- **R5 — NX pelo hash antes da conferência do banco (A3 do guard):** se o hold venceu entre o passo 1 e o 9a, a chave
  re-travada fica com TTL longo até o 9b falhar e o `restaurar` soltá-la (milissegundos; ~43 min só com R2). Sem
  overbooking (o banco decide) e não repetível como bloqueio (cada tentativa exige hold válido no passo 1). Aceito.
- **R3 — teto com trava perdida:** se a trava `pagamento:<id>` cair (0033) e duas execuções passarem pela
  pré-conferência, o `novaSessao` recusa a 4ª com o horário já estendido — o comportamento de hoje, num caso mais raro.
- **R4 — `"nada"` no inline do Iniciar:** quando o `devolver` não casa porque outra execução confirmou, o
  `expirarOuFinalizar` relê a sessão (`paga`, não viva) e segue; a pré-conferência da D2b relê o pagamento `pago` e
  responde `PAGAMENTO_JA_CONFIRMADO` — antes desta spec, o prolongar não casava (reserva `confirmada`) e respondia
  `HOLD_EXPIRADO` depois de gastar os contadores.
