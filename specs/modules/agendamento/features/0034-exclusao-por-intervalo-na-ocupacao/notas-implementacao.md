# Notas de implementação — [0034] Exclusão por intervalo na ocupação

## Premissas conferidas no banco do dev (Prisma 5.22.0, PG 16.13)

Só travas e leituras; nenhuma escrita (transações terminadas em rollback).

| # | O quê | Resultado |
|---|-------|-----------|
| P0 | `lock_timeout` vale para trava consultiva | `55P03 canceling statement due to lock timeout` (não usado no desenho final) |
| P1 | `BigInt` como parâmetro int8 | `pg_advisory_xact_lock(${BigInt})` travou; a 2ª transação viu a disputa |
| P2 | Disputa sem espera | `$queryRaw\`SELECT pg_try_advisory_xact_lock(${k}) AS ok\`` ⇒ `[{ ok: false }]` em ~19 ms. `$queryRaw` com o `void` do `pg_advisory_xact_lock` ⇒ `P2010` "Failed to deserialize column" |
| P3 | Cliente de transação sem `$transaction` | `"$transaction" in tx` ⇒ `false`; no cliente raiz ⇒ `true` |
| P4 | `isolationLevel: ReadCommitted` aplicado | `current_setting('transaction_isolation')` ⇒ `read committed` |
| P5 | Visibilidade em RC após o commit de quem segurava a trava | **aceita pela semântica documentada do PG** (o commit é publicado antes de soltar as travas da transação; o `SELECT` seguinte tira snapshot novo). Não provada com escrita no banco do dev, de propósito |

O próprio `ocupacao.ts` também foi rodado contra o PG do dev por um script descartável (apagado), com tenant e
profissional inexistentes: caminho livre em `read committed`; disputa com outra conexão segurando a chave ⇒
`OcupacaoEmDisputa` em 157 ms (3 tentativas, aviso `[ocupacao:disputa-esgotada]`); cliente raiz ⇒ recusado.

## Controles conferidos à mão (uma vez)

- **Prova da corrida sem o helper:** com `garantirOcupacaoLivre` virando no-op, 13 dos 18 casos do
  `ocupacao.corrida.spec.ts` ficam vermelhos (CA1–CA7; os 5 que seguem verdes são os que devem passar de qualquer
  jeito: mover dentro do próprio horário, leniência do #166, profissionais diferentes e os dois de tenant). No CA1 em
  cadeia, 17 pares sobrepostos gravados.
- **Gate:** um `prisma.reservaServico.update(` plantado em `src/` ⇒ G1 vermelho; o `garantirOcupacaoLivre(` tirado do
  `ConfirmarReservaService` ⇒ G2 vermelho.

## Desvios do plano

- `comTransacaoDeOcupacao(prisma, aviso, corpo, dormir?)`: o aviso de disputa esgotada aceita `reservaId` além de
  `profissionalIds` — o Escritor só conhece os profissionais dentro da transação.
- O Escritor ganhou `emTransacaoDeOcupacao` (o `emTransacao` das transições que ocupam); reserva sem itens não toma
  trava e a transição condicional decide (`count 0`). O gate G2 confere método a método que `confirmarPago` e
  `confirmarNoLocal` passam por ele.
- `erroDisputaNoProprioHold()` em `ocupacao.ts`: o `409 RESERVA_EM_ALTERACAO` "Seu horário continua reservado…" de
  confirmar, "no local" e prolongar (R2-1 do guard).
- O gate não usa o corte do `routes.gate` (que não corta por método): corta os métodos da classe pela indentação e lê só
  os `data` das escritas em `reserva`/`reservaServico` (o `expiraEm` da sessão de pagamento no `novaSessao` não conta).
  `encerrarSessao` é declarado como "libera com prazo" (`expiraEm = agora`).
- Fakes de teste: `transacaoOcupacaoFake.ts` (visão de transação e instalação do mínimo) e `bancoOcupacaoFake.ts` (banco
  em memória com READ COMMITTED e trava consultiva), ambos sem chamadas por ponto que os outros gates detectem.
- CA5 de confirmar e prolongar está nos testes de unidade (`ConfirmarReservaService.sessao.spec.ts`,
  `IniciarPagamentoService.spec.ts`); na prova de corrida, o CA5 roda pelo Escritor (pago no prazo e "no local").

## Para o teste no browser (Augusto)

1. Um profissional com dois serviços de durações diferentes (ex.: 60 e 30 min).
2. Duas abas do agendar: na 1ª, escolher o de 60 min às 10:00 e parar na tela de dados (hold feito). Na 2ª, o de 30 min:
   10:30 já não deve aparecer (o motor vê o hold). Para ver a recusa da trava, os dois holds precisam sair quase juntos —
   o caminho realista é a prova de corrida; no browser, conferir que o fluxo normal segue.
3. Reservar, confirmar, pagar (no prazo e "no local") e reagendar pelo painel seguem funcionando.
