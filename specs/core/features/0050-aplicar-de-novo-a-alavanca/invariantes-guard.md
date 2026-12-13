# invariantes-guard — [0050] Aplicar de novo a alavanca

- Data: 2026-11-17. Alvo: `plan.md` e `tasks.md` (primeira versão), antes de implementar. Leitor independente, sem
  editar arquivos.

| Invariante | Veredito (1ª versão) | Depois dos ajustes | Resumo |
|-----------|----------|----------|--------|
| 1. Isolamento (L2 com `cobravelNoStripe`) | GO com ajustes | **GO** | Mesma `findUnique` por `tenantId_moduleKey`; o booleano não revela nada que o admin já não veja. Mas o gate de chaves trava o **contrato**, não a api, e os mocks sem o id não pegariam um spread. |
| 2. Entitlement | GO | **GO** | Não se aplica. |
| 3. Superfície pública | GO | **GO** | Nada público muda. |
| Regras do admin (lista fechada, 16 rotas, E1) | **NO-GO** | **GO com resíduo declarado** | V1: tela velha transforma a repetição na ação oposta, com e-mail. V2: o rate-limit citado não existe nas rotas autenticadas. |

## Cenários

- **V1 (NO-GO):** A abre o tenant X (ativo, cobrança pausada), B suspende X por fraude, A clica "Reativar de novo": a
  api vê `suspenso ≠ ativo` e **reativa** de verdade, retoma a cobrança e manda e-mail
  (`AlterarStatusTenantService.ts:155-175`). → **C5/D5:** `repeticao: true` na E1 e `409 STATUS_MUDOU` antes de
  qualquer escrita; testes no T5.
- **V2:** `adminRateLimiter` só no login (`routes.ts:98-131`). → texto corrigido (R3, "Fora", tabela do plano) e item
  de roadmap.
- **V3 (residual):** a linha `sem_efeito` é gravada antes da convergência, tolerante a falha, sem o desfecho da
  cobrança. → R4 e item de roadmap.
- **V4:** "Reativar de novo" pode cobrar um ciclo novo na hora. → aviso do C3.

## Ajustes obrigatórios (todos incorporados)

1. V1 fechado na api (D5, T3, T5).
2. R3 e a tabela do plano sem o rate-limit inexistente (resíduo declarado).
3. Teste do T5 com `stripeSubscriptionId: "sub_…"` no mock, chaves exatas da `cobranca` (e da L2 no `ativa` + id) e
   corpo sem `sub_` nem `stripeSubscriptionId`; o plano deixou de dizer que o gate de chaves trava o vazamento.

## Recomendados (incorporados)

4. Trava de texto no `routes.gate.spec.ts` contra spread e uso do id fora do `select`/`Boolean(...)` (T4).
5. R4 declarado. 6. Aviso do "Reativar de novo" (C3). 7. Caminho do `ReconciliarAssinaturasService` corrigido.
8. Aviso do "Suspender de novo" menciona as sessões apagadas de novo (C3).

## Sobre o código (2026-11-17, depois da implementação)

Leitor independente sobre `git diff staging...feat/0050-aplicar-de-novo-a-alavanca`: **GO** nas três invariantes e
nas regras do admin. O id só vira booleano (`DetalharTenantService`, literal sem spread); o `409 STATUS_MUDOU` vem antes
de auditoria, sessões, Stripe, transação e aviso; o botão da caixa só manda o status atual com `repeticao: true`.
Dois ajustes menores, incorporados: o teste da repetição confere também que as sessões do consumidor não foram
apagadas (A1), e a trava de texto pega `...(sub)` e `Object.assign` (A2).
