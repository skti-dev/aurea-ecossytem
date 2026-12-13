# Crítica — [0029] Esqueci-senha e reenvio sem oráculo de tempo

- Data: 2026-10-07
- Rodada 1 — veredito: **GO com ajustes** · confiança: **alta**
- Leitor adversarial: api (único app afetado). Painel/agendar/contracts: não tocados (confirmado: nenhum chamador fora
  das rotas; contrato `202 {}` inalterado).

## Dimensões

- **Produto:** resolve #198/#199 — zero consulta antes do `202` nas duas rotas. Ok.
- **Direção cross-app:** só api; sem contrato. Ok.
- **Invariantes:** ver `invariantes-guard.md` (V1 levou a rodada 2).
- **Padrões:** PT-BR, molde da 0027, `semDestino`, gate de fonte no estilo dos existentes. Ok.
- **Escopo:** a migração do `IniciarCadastroService` é o único trecho além do pedido; justificada pelo gate único e,
  na rodada 2, pelo V1 existir também lá.
- **Premissas:** todas ✅ (rotas, chamadores, molde da 0027, `LimiteEmVoo` síncrono, gates que não quebram,
  `cadastroPendente.gate` exclui `.spec.`), fora a linha do `TIMEOUT_EMAIL_MS` (declarado na `:21`, e é inatividade,
  não total).

## Achados e destino

| # | Severidade | Achado | Destino |
|---|---|---|---|
| C1 | bloqueante | Teste de freio do esqueci "32 penduradas no envio" não enche o freio (teto por destino 5 ⇒ `throttle` na 6ª; um `liberar` só; `afterEach` com `waitFor` de ~1 s; limitador 5/IP) | E6/T4: pendurar no `deleteMany` (1º passo), `zerarLimitadores()` a cada volta, contar `deleteMany`/`user.findUnique` |
| C2 | bloqueante | "reenvio cheio ⇒ esqueci ainda processa" em `onboarding.http.spec.ts` não roda (mock sem `tokenRedefinicaoSenha`) | vagas independentes provadas no unitário (T1) |
| C3 | ajuste | Gate D6 contradiz-se ("nenhum `this.prisma`" × o `findUnique` do cadastro) | D6 reescrito por serviço |
| C4 | ajuste | Gate D6 deixava passar helper sem `await`, `prisma` importado, `void this.x()`; precisa ancorar `async execute` e casar chaves | D6: **lista de comandos permitidos**; corpo por casamento de chaves |
| C5 | ajuste | "RESPONDE ANTES" pode dar `TypeError` no `liberar!()` | `vi.waitFor(liberar)` antes (D7/T4) |
| C6 | ajuste | "envio que nunca termina" do reenvio travaria com `esperarEnvio` | `vi.waitFor(updateMany × 1)` (D7/T6) |
| C7 | nota | Lista de testes afetados quase completa; faltava "teto por DESTINO" (20 ms de relógio) | incluído no D7 |
| C8 | nota | "Limitado a 10 s" inexato | D2 corrigido |
| C9 | nota | Nada antes do `202` depende da existência (limitadores por IP; token dentro da tarefa) | confirma D1 |
| C10 | nota | Nenhum gate existente quebra | — |
| C11 | nota | E5 com mock é tautológico (os `where` são a prova); E3 sequencial frágil | E5 reescrito; esperar a tarefa entre pedidos |
| C12 | nota | `.catch` do mecanismo sem rede se `descreverFalha` lançar | `try` no log + unitário (T1) |
| C13 | nota | Reenvio: desfazer falho deixa de ser tentado duas vezes | registrado no D3 |

Todos incorporados na **rodada 2** do `spec.md`/`plan.md`/`tasks.md`. As rodadas 3 e 4 (motivadas pelo
`invariantes-guard`) mantêm os ajustes C1–C13 e reduzem o escopo: o `IniciarCadastroService` não é mais migrado, então
o teste de freio da 0027 não muda, e a concorrência por rota cai para 8 (os testes de freio penduram 8, não 32).

**Veredito final: GO com ajustes (incorporados).**
