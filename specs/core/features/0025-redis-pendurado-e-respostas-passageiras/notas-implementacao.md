# Notas de implementação — [0025] Redis pendurado e respostas passageiras

Branch `feat/0025-redis-pendurado-e-respostas-passageiras`, a partir de `staging`.

## Medição real (T8) — 2026-10-06

Redis 7.4.9 **descartável** (container próprio na porta 6390, `--enable-debug-command yes`; o `aurea-redis` do dev não
foi tocado), `RedisHoldStore` real via `tsx`, db 15.

| Cenário | Resultado |
|---|---|
| Arranque a frio (`lazyConnect`, 1º comando de uma conexão nova) | **19 ms** (2º comando: 1 ms). O risco 4 da spec não aparece localmente; revisar com TLS em produção. |
| `DEBUG SLEEP 8` → `tentarSegurar` | `RedisIndisponivel` (`Command timed out`) em **1 025 ms** |
| `DEBUG SLEEP 8` → `incrementarNaJanela` | `RedisIndisponivel` em **1 003 ms** |
| Sentinela durante a queda | **um** aviso (`Socket timeout. Expecting data…`) e **uma** linha "de volta". Nenhum `console.error`. |
| Conexão depois do sono | de volta ~4 s depois, sem restart (o `socketTimeout` refez o socket) |
| `hold:t:p:1` depois | **(nil)**: o compare-and-delete do D8 apagou o fantasma |
| `holdsip:t:h` depois | **2**: o incremento desconhecido não foi devolvido, como esperado (D9). Mas foi aplicado **duas vezes**: o Redis processou o comando do socket antigo, e o `prevCommandQueue` o reenviou no novo. É o risco 1 da spec, agora medido. Sentido restritivo, limitado à janela. Vira o #185. |
| `REPLICAOF 127.0.0.1 9` → `tentarSegurar` | `RedisIndisponivel` (`READONLY You can't write against a read only replica.`) |

## Desvios do plano

- **T7 no `pagamento.http.spec.ts`**, e não num `redisPendurado.http.spec.ts` novo. O describe reaproveita a montagem
  do arquivo (Prisma, Stripe falso, seeds de pagamento e o padrão `esperar503` da 0036). O servidor falso fala RESP
  o bastante para o handshake (`CLIENT`, `SELECT`, `INFO`). O teste afirma o `status` da conexão: `ready` no modo
  `depois`, nunca no `mudo`. Assim os dois modos não podem ser o mesmo caso por engano. Tempos: hold ~2 s,
  pagamento ~1 s.
- **Gate do `commandTimeout` recortado aos arquivos que tocam o Redis** (`criarConexaoRedis`, `ioredis`, `bullmq`).
  O `socketTimeout` do SMTP (`transporteEmail.ts:43`) é outra opção, de outra biblioteca. Sem o recorte, o gate
  reprovava um falso positivo.
- **Asserção em tempo de execução do D2** (`workers.spec.ts`, K6): cobre os três workers **e** a
  `BullMqFilaNotificacoes`. As quatro conexões do BullMQ saem sem `commandTimeout`/`socketTimeout` e com
  `maxRetriesPerRequest: null`.
- Dois testes antigos foram atualizados para o D12. Eles afirmavam "para na 1ª falha":
  - `IniciarPagamentoService.spec.ts`: o `restaurar` tenta as duas chaves;
  - `hold.spec.ts`: as duas devoluções saem, com um aviso só.

## Verificação

- `pnpm --filter @aurea/api typecheck`: limpo.
- `pnpm --filter @aurea/api lint`: limpo.
- `pnpm --filter @aurea/api test`: **128 arquivos, 2 258 testes**, verde, sem rejeição sem tratamento. Inclui os
  gates travas, ocupação, publicRoutes, pagamentoWriters, workers, desligamento e os dois novos.

## Teste funcional (Augusto)

1. Com o dev no ar, congele o Redis (o processo para, as conexões ficam abertas e mudas: o "pendurado"):
   ```bash
   docker pause aurea-redis
   ```
   Conferido num container descartável: o comando estoura em ~1 s, e depois do `docker unpause` a conexão volta em
   ~1 s. Não use o `CLIENT PAUSE`, porque o relógio da VM do Docker o encerra cedo. ⚠️ Os workers do dev também
   ficam parados enquanto isso. **Não esqueça o `docker unpause aurea-redis`.**
2. Peça um horário no `agendar`. O esperado: o aviso "Não foi possível concluir agora…" em ~1-2 s, sem pendurar.
3. `docker unpause aurea-redis`: o mesmo horário segue livre, sem nenhum hold fantasma.
4. Opcional: cancele uma reserva no painel durante a pausa. Ela cancela em ~3 s, e o log mostra
   `cancelamento ainda enfileirando após o prazo`.
