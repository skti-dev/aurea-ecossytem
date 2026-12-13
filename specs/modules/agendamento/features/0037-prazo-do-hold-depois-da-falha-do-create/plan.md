# Plano — [0037] Prazo do hold depois de uma falha do `create`

## Design técnico

### 1. `constantes.ts`

```ts
/** 0037 (D2): piso do prazo devolvido depois de uma falha do `create` — o mesmo de um hold novo (`HOLD_TTL_MS`). */
export const FOLGA_NOVA_TENTATIVA_MS = 5 * 60 * 1000;
```

### 2. `EscritorPagamentoReserva.encurtarPrazoDoHold`

```ts
/**
 * 0037: devolve o prazo do hold depois de uma falha do `create` — SÓ ENCURTA. Condicional pelo valor exato que o
 * Iniciar gravou (`gravado`): outra execução que estendeu depois não é tocada. `para >= gravado` ⇒ 0, sem escrita.
 * Não toma a trava da ocupação: encurtar não sobrepõe ninguém (`ESCRITOR_LIBERA_COM_PRAZO` no gate).
 */
async encurtarPrazoDoHold(d: {
  tenantId: string; pagamentoId: string; reservaId: string; gravado: Date; para: Date;
}): Promise<number> {
  const { tenantId, reservaId, gravado, para } = d;
  if (para.getTime() >= gravado.getTime()) return 0;
  return this.prisma.$transaction(async (tx) => {
    // Rodada 2 (A1): outra execução com sessão viva pode ter gravado o MESMO valor (resolução de segundo).
    const vivas = await tx.sessaoPagamento.count({
      where: { tenantId, pagamentoId: d.pagamentoId, status: { in: [...SESSOES_VIVAS] } }
    });
    if (vivas > 0) return 0;
    const r = await tx.reserva.updateMany({
      where: { id: reservaId, tenantId, status: "hold", expiraEm: gravado },
      data: { expiraEm: para }
    });
    return r.count;
  });
}
```

### 3. `IniciarPagamentoService`

- **9b**: dentro do corpo de `comTransacaoDeOcupacao`, antes do `updateMany`, lê
  `tx.reserva.findFirst({ where: { id, tenantId, status: "hold" } })` — **sem `select`** (CR1: o spec distingue a
  releitura do `restaurar` por ser a única com `select`) — e atribui o `expiraEm` a
  `prazoAntes` (variável do `dentroDaTrava`, reatribuída a cada execução do corpo — ele pode repetir). Sem efeito fora
  do banco (regra do corpo da 0034). Um `null` aqui leva ao mesmo `count 0` ⇒ `HOLD_EXPIRADO` de hoje.
- **Passos 10–12** viram `private async criarEEntregar(...)`: `Promise<{ ok: true; url: string } | { ok: false; erro:
  Error; encurtar: boolean }>`. Mapeamento (D1):

  | Desfecho | `encurtar` |
  |----------|-----------|
  | F1 `novaSessao` null (depois do `devolverTudo`) | `true` |
  | F2 `novaSessao` lança | `true` |
  | F3 `account_invalid` | `true` |
  | F4 idempotência | `false` |
  | F5 dados recusados | `true` |
  | F6 `invalid_request` | `true` |
  | F7 rede/timeout | `false` |
  | F8 URL ruim, `expirarNoStripe` ⇒ `true` | `true` |
  | F8 URL ruim, `expirarNoStripe` ⇒ `false` | `false` |
  | F9 `registrarSessao` lança | — (sobe como hoje, fora do mapeamento; nenhum desfazer) |

  `falhaNoCreate` passa de `Promise<never>` a `Promise<{ erro: Error; encurtar: boolean }>` — mesmos efeitos colaterais
  na mesma ordem (encerrar, devolver, reler a conta), só o `throw` vira `return`. Erro lançado POR DENTRO dele
  (`encerrarSessao` com banco fora) sobe como hoje, sem desfazer (F-residual, D1 conservador).
- `expirarNoStripe` passa a devolver `Promise<boolean>` (`true` = `expire` aceito; o `catch` loga e devolve `false`).
  É chamado só no passo 12.
- Em `dentroDaTrava`, depois do 9b:

  ```ts
  const r = await this.criarEEntregar(...);
  if (r.ok) return { url: r.url };
  if (r.encurtar) await this.desfazerPrazo(tenantId, pagamento.reservaId, chaves, entrada.segredoHold, prazoReserva, prazoAntes);
  throw r.erro;
  ```

  Fora de qualquer `try`; uma chamada só.
- `private async desfazerPrazo(tenantId, reservaId, chaves, segredo, gravado, antes): Promise<void>` — nunca lança:

  ```ts
  const agora = this.relogio.agora(); // D6: relido depois do Stripe
  const piso = agora.getTime() + FOLGA_NOVA_TENTATIVA_MS;
  const volta = new Date(Math.min(gravado.getTime(), Math.max(antes?.getTime() ?? 0, piso)));
  if (volta.getTime() >= gravado.getTime()) return; // só encurta (o escritor confere de novo)
  let n = 0;
  try { n = await this.escritor.encurtarPrazoDoHold({ tenantId, pagamentoId, reservaId, gravado, para: volta }); }
  catch { console.warn(`[pagamentos] prazo do hold não devolvido (reserva …, tenant …).`); return; }
  if (n === 1) await this.restaurar(tenantId, reservaId, chaves, segredo); // nunca lança (0035)
  ```

  `antes` nulo (impossível depois de um 9b com `count 1`, mas tipado) ⇒ usa o piso.

### 4. `ocupacao.gate.spec.ts`

- `ESCRITOR_LIBERA_COM_PRAZO = ["encerrarSessao", "encurtarPrazoDoHold"]`, com a justificativa no comentário.
- **G2c (novo, apertado na rodada 2 — CR6/3e)**: para cada método em `ESCRITOR_LIBERA_COM_PRAZO`, toda escrita em
  `reserva` (`escritasDaAgenda`) tem um bloco `where: {…}` (extraído com `objetoEm`, como o `blocosData`) com
  `status: "hold"`, e `data` cujas chaves são **só** `expiraEm`. O `encurtarPrazoDoHold`, além disso: `where` com
  `expiraEm: <identificador>` (igualdade — `expiraEm: {` recusado) e o guarda `>= <x>.getTime()` seguido de
  `return 0` ANTES do índice da escrita. G4: plantados (sem `status: "hold"` no `where`; `status` no `data`; `itens` no
  `data`; `expiraEm: { gt }` no `where`; escrita antes do guarda) são todos vistos.
- Nada sai do G1/G2/G2b/G3. O `IniciarPagamentoService` continua no "ocupa" com `comTransacaoDeOcupacao` +
  `garantirOcupacaoLivre`.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | `where { id, tenantId, status: "hold", expiraEm: gravado }` na escrita; `{ id, tenantId, status: "hold" }` na leitura do `antes`; `tenantId` do `req.tenant` | `EscritorPagamentoReserva.encurtarPrazoDoHold` (novo); `IniciarPagamentoService.ts:290-308` (9b); D3 |
| Entitlement | Rota inalterada, atrás de `withTenant → ensureEntitlement("agendamento")`; nenhum caminho novo ao Stripe | `cobranca.gate.spec.ts` verde sem mudança |
| Superfície pública endurecida | Só encurta (`para >= gravado ⇒ 0`); condicional pelo valor; nenhuma resposta nem contador muda; na dúvida não encurta (F4/F7/F8 sem `expire`/F9); melhor-esforço sem trocar o desfecho; gate G2c impede o método de ocupar | D1, D4, D5; `ocupacao.gate.spec.ts` G2c; testes U1–U14, H1–H3 |

## Verificação de premissas

| Premissa | Status | Evidência |
|----------|--------|-----------|
| O hold novo dura 5 min (base do piso) | ✅ | `CriarHoldService.ts:63` `HOLD_TTL_MS = 5 * 60 * 1000` |
| `falhaNoCreate` encerra a sessão sem `liberarReserva` (nada encurta hoje) | ✅ | `IniciarPagamentoService.ts:631,648,661` |
| `restaurar` espelha o prazo do banco nas travas e nunca lança | ✅ | `:488-507` |
| `prolongar` do Redis aceita TTL menor (encurta a chave) | ✅ | `RedisHoldStore.ts:47` (script com `PEXPIRE` pelo segredo); `HoldStoreMemoria` idem — conferir na T2 |
| O corpo de `comTransacaoDeOcupacao` pode repetir; ler dentro dele é seguro | ✅ | `apps/api/CLAUDE.md` (0034): "nada com efeito fora do banco dentro do corpo" — leitura não é efeito |
| O gate trata `expiraEm: <não nulo>` como "ocupa" e tem a lista `ESCRITOR_LIBERA_COM_PRAZO` | ✅ | `ocupacao.gate.spec.ts` (`dataOcupa`, `ESCRITOR_LIBERA_COM_PRAZO`) |
| `pagamentoWriters.gate.spec.ts` não lista métodos (só o arquivo escritor) | ✅ | `:34` `ESCRITORES` — o método novo está no escritor único |
| O `encurtarPrazoDoHold` não escreve `PagamentoReserva`/`SessaoPagamento` | ✅ | design §2 |
| `Prisma` casa `expiraEm: Date` por igualdade exata (ms) | ✅ | coluna `timestamp(3)`; o `prazoReserva` vem de `expiresAtSeg * 1000 + 12 min` (ms inteiros, sem perda) |
| HTTP: o teste de rota pode ligar o fluxo até o `create` (`$transaction` + `$queryRaw` da trava) | ⚠️ | `pagamento.http.spec.ts` mocka `$transaction` para lançar por padrão; a T6 o implementa no `describe` novo — se o custo explodir, cair para um teste de rota do F6 só (o resto fica na unidade) |

## Arquivos por app (criar/alterar)

### api

- `src/modules/agendamento/services/pagamentos/constantes.ts` — `FOLGA_NOVA_TENTATIVA_MS`.
- `src/modules/agendamento/services/pagamentos/EscritorPagamentoReserva.ts` — `encurtarPrazoDoHold`.
- `src/modules/agendamento/services/pagamentos/EscritorPagamentoReserva.spec.ts` — casos do método.
- `src/modules/agendamento/services/pagamentos/IniciarPagamentoService.ts` — 9b (`prazoAntes`), `criarEEntregar`,
  `falhaNoCreate` devolvendo, `expirarNoStripe` booleano, `desfazerPrazo`.
- `src/modules/agendamento/services/pagamentos/IniciarPagamentoService.spec.ts` — `describe("[0037] …")`.
- `src/modules/agendamento/ocupacao.gate.spec.ts` — classificação + G2c + G4.
- `src/modules/agendamento/pagamento.http.spec.ts` — `describe("[0037] …")`.
- `specs/system/roadmap.md` — #172 ▶ e o resíduo do F7 (erro de banco no `criarCheckout`).

### painel / agendar / contracts

Nada.

## Ordem de execução

api: constante → escritor + teste → gate → Iniciar + testes de unidade → teste HTTP → roadmap.

## Riscos / rollback

- Rollback: reverter o commit; nenhuma migration nem contrato. O comportamento volta ao resíduo de ~43 min.
- Risco de regressão nas respostas: o critério 3 é travado pelos testes existentes do `describe("resposta e erros do
  Stripe no create")`, que devem passar **sem edição** (só acréscimos).
