# invariantes-guard — [0024] Encerramento gracioso dos workers do BullMQ

- **Rodada 1:** GO com ajustes. Nenhum cenário concreto viola as 3 invariantes.
- **Rodada 2:** **GO**. Os ajustes G1–G4 foram incorporados aos artefatos.

## Por invariante

1. **Isolamento por tenant — GO.**
   - O desligamento não faz nenhuma query; só chama `close`/`quit`/`disconnect`/`$disconnect`.
   - O job interrompido e retomado usa o mesmo `job.data`, com o `tenantId` dele.
   - O processador de notificação relê tudo por `tenantId` em cada execução (`ProcessarNotificacaoService.ts:101-141`).
   - As varreduras de pagamento interrompidas equivalem a crash, o que já foi conferido na 0023.
2. **Entitlement — GO.**
   - Nenhum recurso de módulo novo.
   - A notificação confere entitlement e carve-out ao **processar** (`ProcessarNotificacaoService.ts:105-137`):
     um job retomado passa pelo portão de novo.
3. **Superfície pública — GO.**
   - Nenhum caminho de rede dispara o desligamento.
   - O IPC é pai↔filho, e o pai já podia matar o filho: não há privilégio novo.
   - Não há janela fail-open:
     - as etapas são em série, e a 2 só começa quando o `server.close` conclui;
     - o hold é fail-closed (`RedisHoldStore.ts:7-11`);
     - os rate-limits usam `MemoryStore` (nenhum `store:` nos `*RateLimiter.ts`);
     - o modo `encerrando` só cala log;
     - o `process.exit` no estouro mata o processo inteiro.

## Achados e destino

| # | Sev. | Achado | Destino |
|---|------|--------|---------|
| G1 | média | `process.send` existe sob PM2/cluster/PaaS. O `disconnect` do daemon desligaria todas as instâncias; a premissa "em prod não há IPC" era falsa | D8: IPC só com `AUREA_RUNNER_DEV=1`, posta pelo runner. Teste G2b. Spec e plano corrigidos |
| G2 | média | Ctrl+C = SIGINT direto no filho + IPC do runner ⇒ "segundo pedido" ⇒ saída sem desligamento | D4 (só sinal conta) + D7 (runner sem IPC no Ctrl+C). Teste G5 |
| G3 | baixa | O D9 testava o lugar errado: o risco está na linha de erro que serializa o objeto | A linha de erro de etapa usa só `erro.message`; o D9 testa erro com `tenantId`/e-mail em propriedades |
| G4 | baixa | Processador órfão depois de `close(true)` segue rodando nas etapas 2–4 | Registrado na spec (D5) como equivalente a crash e fail-closed |

O desligamento não acrescenta `tenantId` a nenhum log. Os `tenant=` que já existem vêm de 0020/0023/0032 e não
mudam.

**Veredito: GO.**
