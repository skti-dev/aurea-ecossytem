# Tarefas — [0035] Miudezas do pagamento na reserva

> Branch `fix/0035-miudezas-do-pagamento-na-reserva` a partir de `staging` (não há `sprint-NN`).

## contracts (@aurea/contracts)
- Nenhuma.

## api

- [x] **A1 — Job conta só o que rodou (T4).** `ReconciliarPagamentosService.ts:93`. — Aceite: spec do Reconciliar:
  `"ocupado"` ⇒ `sessoesVencidas = 0`; `"conflito"` e `"nada"` ⇒ contam 1 cada. — invariante: n/a (contagem).
- [x] **A2 — Finalizar: relógio pós-Stripe (T1).** — Aceite (spec do Finalizar, relógio falso que avança no `retrieve`):
  - reserva vence no meio do `retrieve` ⇒ E3: `calcular.execute` chamado e `confirmarPago` com `tardio: true`;
  - `agora` de `confirmarPago`, `devolverSessao`, `confirmarPagoSemReserva`, `encerrarSessao` (expired/falhou) e o
    `pixExpiraEm` de fallback = o relógio **depois** do `retrieve`;
  - `criando` no job decide com o relógio do início e sem `retrieve`;
  - os casos existentes seguem verdes (relógio parado). — invariante: superfície/ocupação (0034 inalterada).
- [x] **A3 — Finalizar: `devolver` honra o `boolean` (T2).** Constante `SESSAO_COM_DESTINO` usada no topo do `nucleo` e
  no `devolucaoNaoCasou`. — Aceite:
  - `devolverSessao` `false` + sessão relida `paga` ⇒ `"nada"`, `reembolsar` **não** chamado, `aoConfirmar` não chamado;
  - `false` + relida `reembolso_pendente` ⇒ `"nada"`;
  - `false` + relida `aberta` ⇒ `"conflito"`;
  - passo 1 (valor divergente) com `false` ⇒ `"nada"`, não `pagamento_divergente`; com `true` ⇒ `pagamento_divergente`
    como hoje;
  - a releitura é por `{ id, tenantId }`;
  - `false` num ramo com `cancelarReserva`/`encerrar` (ex.: tenant suspenso, `:214`) ⇒ `"nada"`, sem `aoConfirmar`;
  - `devolverSessao` `false` não recursa no `nucleo` (`retrieve` chamado uma vez);
  - releitura da sessão via `mockImplementationOnce` (o mock padrão devolve sempre `aberta`). — invariante: isolamento (leitura
    com `tenantId`), entitlement (a exceção do webhook/job faz menos).
- [x] **A4 — Iniciar: pré-conferência do teto (T3.1).** — Aceite:
  - `pagamentoBase` ganha `sessoesCriadas: 0`;
  - `sessoesCriadas = 3`, sem anterior ⇒ `409 LIMITE_DE_TENTATIVAS`; contadores IP/disjuntor = 0;
    `reserva.updateMany` e `prolongar` não chamados;
  - `sessoesCriadas = 3` com anterior `aberta` de OUTRO meio ⇒ `LIMITE`, **sem** `sessions.expire` e sem
    `encerrarSessao` (a anterior segue viva);
  - `tratarAnterior` com `expire` `invalid_request` e o núcleo encerrando o pagamento ⇒ `409 PAGAMENTO_ENCERRADO`, nada
    contado (CR6);
  - `sessoesCriadas = 3` com anterior `aberta`, mesmo meio, valendo ⇒ a mesma URL (inalterado);
  - pagamento relido `pago` depois do `tratarAnterior` ⇒ `409 PAGAMENTO_JA_CONFIRMADO`, nada contado;
  - leitura por `{ id, tenantId }`. — invariante: superfície (não gasta teto por IP), isolamento.
- [x] **A5 — Iniciar: Redis → banco e `restaurar` (T3.2–T3.6).** — Aceite:
  - ordem: `prolongar` antes da transação (`invocationCallOrder` < `reserva.updateMany`);
  - "prolonga as travas do Redis até o prazo da reserva" segue verde;
  - dono pelo Redis com `prolongar` negado ⇒ `409 HOLD_EXPIRADO`, `reserva.updateMany` não chamado, contadores 0, sem
    sessão;
  - prova pelo hash com NX negado ⇒ idem, e a chave segue do outro cliente;
  - Redis lança no `prolongar` ⇒ `503 PAGAMENTO_INDISPONIVEL`, banco não tocado, sem `novaSessao`, sem `create`;
  - `devolver` lançando depois de 1 decremento ⇒ ainda 503/409 e `devolver(pagamentotenant:…)` chamado **uma** vez;
  - carrinho de 2: chave 1 prolongada e chave 2 negada ⇒ **as duas** chaves reespelhadas (`prolongar` com
    `expiraEm − agora`, conferido pelos argumentos do spy — o fake usa `Date.now()`); hold vencido no banco (2ª
    resposta do `reserva.findFirst`) ⇒ `liberar` nas duas;
  - chave 2 **lançando** depois de aplicada ⇒ também restaurada (todas as chaves, CR1);
  - falha no banco depois do Redis — `count 0`, sobreposição, disputa, erro — ⇒ chaves restauradas ao prazo do banco
    (ou soltas se vencido), erro igual ao de hoje, contadores 0;
  - `restaurar` com a leitura do banco lançando ⇒ solta as chaves; com o Redis lançando ⇒ para na 1ª exceção e não
    lança (o erro da resposta é o original);
  - sobreposição no 9b ⇒ `restaurar` e `devolverTudo` uma vez cada (ponto único);
  - `restaurar` não toca chave de outro segredo. — invariante: superfície (fail-closed), isolamento (leitura da reserva
    com `tenantId` e `status: "hold"`).
- [x] **A6 — Gates e suíte.** `pagamentoWriters.gate`, `ocupacao.gate`, `travas.gate` verdes **sem** mudar listas;
  `pnpm --filter @aurea/api typecheck`, `lint` (sem erro novo) e `test` verdes.

## docs
- [x] **D1 — Roadmap.** #166, #167, #168 ✅ com `agendamento/0035`; seção **AR** ("Levantado em 2026-10-05 —
  agendamento/0035", numeração a partir do #172, conferindo branches abertas) com o resíduo: hold estendido após falha
  do `create` no Stripe e `novaSessao` recusando com a trava perdida.
- [x] **D2 — `notas-implementacao.md`** com o que divergir do plano. `spec.md` → `em implementação`.

## painel / agendar
- Nenhuma.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros na api
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual (Augusto, no browser): pagar uma reserva no agendar ponta a ponta (cartão de teste) e trocar de meio
  uma vez — nenhum comportamento visível deve mudar.
