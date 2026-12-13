# Tarefas — [0036] Contadores e respostas da reserva pública

> Branch `fix/0036-contadores-e-respostas-da-reserva-publica` a partir de `staging` (não há `sprint-NN`).
> Rodada 2. A1 decidido: opção (a) (/64 + agregado /56).

## contracts (@aurea/contracts)
- Nenhuma.

## api

- [x] **A1 — `RedisIndisponivel` e o store (T3).** — Aceite (`contadores.spec.ts`; o mock de `ioredis` ganha `set`/`get`
  e o `ReplyError` vem de `vi.importActual("ioredis")`):
  - os 8 métodos do `RedisHoldStore`, com o comando rejeitando com a classe REAL `MaxRetriesPerRequestError` ⇒
    `RedisIndisponivel` com `cause` = o original;
  - `{ code: "ECONNREFUSED" }` e `new Error("Connection is closed.")` ⇒ `RedisIndisponivel`;
  - `ReplyError` e `TypeError` ⇒ sobem **intactos** (mesma instância);
  - `ehErroDeConexao` inalterado. — invariante: superfície (fail-closed).
- [x] **A2 — Contadores com janela (T2).** — Aceite (`contadores.spec.ts`, forma do `EVAL`; `HoldStoreMemoria` por
  comportamento com relógio falso):
  - `incrementarNaJanela` devolve `{ n, janela }`, com prazo só em chave sem prazo (janela fixa, como o `incrementarPorIp`);
  - `devolverNaJanela` na mesma janela desconta `min(n, valor)` num comando; piso zero; chave inexistente não é criada;
  - janela virou (chave expirou e outra requisição abriu a nova) ⇒ a nova fica **intacta**;
  - os testes do `incrementarPorIp`/`devolver` seguem verdes. — invariante: superfície (sem crédito).
- [x] **A3 — `errorHandler` (T4).** Novo `src/shared/http/errorHandler.spec.ts`. — Aceite:
  - `RedisIndisponivel` ⇒ `503 { status, code: "SERVICO_INDISPONIVEL", message }` sem "Redis";
  - três `RedisIndisponivel` em sequência ⇒ um aviso só; depois de 60 s (relógio falso) ⇒ outro, com a contagem;
  - `ReplyError` com `command: { name: "eval", args: ["segredo-x", "consumidor:entrar:a@b.c"] }` ⇒ `500`, e nada logado
    contém `segredo-x` nem o e-mail;
  - `Error` qualquer ⇒ `500` como hoje; `AppError`/`ZodError`/Stripe inalterados. — invariante: superfície (exposição).
- [x] **A4 — Pós-commit (T6).** — Aceite:
  - `comPrazo`: resolve com o valor; estoura ⇒ `"estourou"` e chama o aviso; rejeição tardia não vira `unhandledRejection`;
  - `posConfirmacao` (spec própria ou `ConfirmarReservaService.sessao.spec.ts`): `liberar` rejeita ⇒ responde a reserva e
    chama `aoConfirmar`; `aoConfirmar` que **nunca resolve** ⇒ responde em ≤ 3 s (timers falsos) com a reserva;
  - Finalizar: `aoConfirmar` que nunca resolve ⇒ `"pagamento_confirmado"` em ≤ 3 s;
  - `SituacaoPagamentoService.spec.ts`: ramo "confirmada" com `liberar` rejeitando ⇒ `situacao: "confirmada"` com o
    token. — invariante: superfície (desfecho honesto).
- [x] **A5 — Iniciar (T5).** `IniciarPagamentoService.spec.ts`. — Aceite:
  - **fixtures da 0035** em `:813`, `:823`, `:860` (e `:924`, se o caso esperar 503) passam a `new RedisIndisponivel(...)`;
    um caso novo com `Error` cru no `prolongar` ⇒ compensa (contadores devolvidos uma vez, travas restauradas) e relança o
    `Error` (500);
  - `holds.dono` rejeita com `RedisIndisponivel` ⇒ `503 PAGAMENTO_INDISPONIVEL`; `abrirPagamento`, `novaSessao` e o Stripe
    não chamados; com `TypeError` ⇒ sobe;
  - trava `pagamento:<id>` (`tentarSegurar`) com `RedisIndisponivel` ⇒ `503 PAGAMENTO_INDISPONIVEL`;
  - `devolverNaJanela` rejeitando com `RedisIndisponivel` depois do `429`, do `limite` e do `422
    DADOS_RECUSADOS_PELO_PAGAMENTO` ⇒ o desfecho original, não `503`;
  - `incrementarNaJanela(chaveIp)` rejeita ⇒ o contador do tenant é devolvido, o de IP não, e a resposta é `503`;
  - os demais casos da 0035 verdes. — invariante: superfície (fail-closed, nada criado).
- [x] **A6 — CriarHold (T7).** `hold.spec.ts`, com `HoldStoreMemoria` real e espiões. — Aceite:
  - releitura `OcupacaoIndisponivel` ⇒ `409 SLOT_INDISPONIVEL` e `holdsip` (e o agregado) de volta ao valor de antes
    (carrinho de 1 e de 3);
  - `OcupacaoEmDisputa` nas 3 tentativas ⇒ `409 SLOT_EM_HOLD`, contadores de volta, `devolverNaJanela` uma vez por
    contador (não 3×);
  - teto estourado (contador 13, carrinho de 3) ⇒ `429` e o contador volta a 13; carrinho de 2 em seguida passa;
  - erro de banco ⇒ propaga, chaves NX soltas, nada devolvido;
  - `incrementarNaJanela` do /64 lança ⇒ sobe, NX soltas, nada devolvido; o do agregado lança ⇒ só o /64 é devolvido;
  - `devolverNaJanela` lança ⇒ a resposta continua o `409`, chamado uma vez;
  - `liberar` lança ⇒ a resposta continua o `409`;
  - `tentarSegurar` lança no 2º de 3 ⇒ a 1ª e a 2ª chaves são liberadas (compare-and-delete), erro sobe, nada contado;
  - `SLOT_EM_HOLD` das travas NX ⇒ nenhum contador tocado; sem `ipHash` ⇒ idem;
  - chaves com o tenant: `holdsip:<tenant>:<hash>` e `holdsip56:<tenant>:<hash>`;
  - os casos de 0009, 0025, 0034 verdes. — invariante: superfície (sem crédito), isolamento.
- [x] **A7 — Chave agrupada (T1).** — Aceite:
  - `ipAnonimo.spec.ts`: `grupoDoIp(ip, 56)` (IPv6 ⇒ `xxxx:xxxx:xxxx:xx00::/56`; IPv4 ⇒ inteiro); `chaveDoIp`,
    `chaveDoIp56`, `undefined` ⇒ `"desconhecido"`; o teste `:17` é **reescrito**: o hold usa o hash agrupado, e
    `hashIpAgrupado(ipv4) === hashIp(ipv4)`;
  - novo `http/rateLimitPublico.http.spec.ts` (`express()` mínimo, `trust proxy` ligado, limitadores REAIS): para cada
    um dos cinco, `max` requisições de endereços diferentes da mesma /64 passam e a seguinte leva `429 RATE_LIMITED`; outra
    /64 do mesmo /56 passa no de /64 e esgota o agregado em 4× `max`; IPv4 diferentes não se afetam;
  - `publicRoutes.gate.spec.ts`: todo `rateLimit({` de `rateLimitPublico.ts` tem `keyGenerator`; toda rota com limitador
    de /64 tem o agregado logo depois; `publicRoutes.ts` não usa `hashIp(` direto;
  - teste HTTP do `/reservas/hold` (harness do `reservas.http.spec.ts`, `TRUST_PROXY` ligado no `vi.hoisted`): dois IPv6
    da mesma /64 dividem o `holdsip`;
  - `resetKey` por `chaveDoIp`/`chaveDoIp56` em `pagamento.http.spec.ts:219-222`, `consumidor.http.spec.ts:90`,
    `minhasReservas.http.spec.ts:83`. — invariante: superfície (aperta).
- [x] **A8 — HTTP com o Redis fora.** Novo `redisFora.http.spec.ts` (harness do `pagamento.http.spec.ts`, `HoldStore`
  falso que rejeita tudo com `RedisIndisponivel`). — Aceite:
  - hold ⇒ `503 SERVICO_INDISPONIVEL`, `reserva.create` não chamado;
  - confirmar ⇒ `503`, `reserva.updateMany` não chamado;
  - pagamento ⇒ `503 PAGAMENTO_INDISPONIVEL`, nada criado, Stripe com zero chamadas;
  - no-local sem prova pelo hash ⇒ `503 SERVICO_INDISPONIVEL`;
  - entrar ⇒ `503` igual para dois e-mails; código ⇒ `202` inalterado;
  - assinatura vencida + Redis fora ⇒ `402`;
  - nenhum corpo de `503` contém "Redis". — invariante: entitlement (ordem), superfície.
- [x] **A9 — Miudezas e suíte.** Comentário de `EntrarConsumidorService.ts:49-50` atualizado. Gates `travas`,
  `ocupacao`, `publicRoutes`, `cobranca`, `pagamentoWriters` verdes sem mudar as listas; `pnpm --filter @aurea/api test`,
  `tsc --noEmit` e lint sem erros novos.

## specs / roadmap

- [x] **R1 — Roadmap.** #170, #171, #173 ▶ `(spec agendamento/0036)`; seção nova (letra seguinte à AR) com R1–R7 da spec,
  numerados a partir do maior número entre as branches abertas (`git branch --no-merged staging`), com a nota
  "Numeração a partir do NN".
- [x] **R2 — Notas de implementação** (`notas-implementacao.md`): desvios do plano e a contagem de testes.

## Definition of Done

- Critérios 1–6 da spec cobertos por teste.
- Nenhuma mudança em `@aurea/contracts`, `agendar`, `painel`, Prisma.
- Augusto testa no browser (Redis parado: hold, confirmar e pagar dizem "tente de novo"; Redis parado logo depois de
  confirmar: a reserva aparece); o merge em `staging` é dele.
