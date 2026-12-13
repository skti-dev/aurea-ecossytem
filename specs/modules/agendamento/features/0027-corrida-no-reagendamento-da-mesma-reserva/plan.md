# Plano — [0027] Corrida no reagendamento de itens da mesma reserva

## Design técnico

**D1 — travar a reserva no `HoldStore`, não no Postgres.** As duas saídas do roadmap:

| | Trava da reserva (`HoldStore`, `SET NX PX`) | Lock de linha (`SELECT … FOR NO KEY UPDATE` numa transação) |
|---|---|---|
| Precedente na casa | ✅ o mesmo mecanismo da trava do slot, logo abaixo no serviço | ❌ nenhum `$queryRaw`/`FOR UPDATE` na api hoje |
| Segundo operador | `409` na hora ("tente de novo") | espera e recebe a resposta certa |
| Testável com fakes | ✅ `HoldStoreMemoria`, corrida real em teste | só com banco de verdade (os testes do serviço mockam o Prisma) |
| Queda no meio | TTL curto libera | transação aborta |

Escolhido o `HoldStore`: é o padrão do próprio serviço, fail-closed como o `SLOT_EM_HOLD`, e a
corrida fica provada em teste unitário. O custo (R1 da spec) é o segundo operador tentar de novo.

**D2 — a trava vem ANTES da leitura.** O `execute` passa a ser:

```ts
const chaveReserva = `reagendar:${tenantId}:${reservaId}`;
const segredoReserva = gerarTokenOpaco();
if (!(await this.holds.tentarSegurar(chaveReserva, segredoReserva, LOCK_TTL_MS)))
  throw new AppError("Esta reserva está sendo alterada agora. Tente de novo em instantes.",
    409, "RESERVA_EM_ALTERACAO");
let tz: string;
try {
  tz = await this.moverItem(...);   // o corpo atual até a gravação: lê, checa, motor, trava do slot, grava
} finally {
  await this.soltarReserva(chaveReserva, segredoReserva);   // try/catch + console.error
}
// fora da trava: aoReagendar (fail-open, como hoje) + releitura + montarReservaPainel
```

Com a leitura dentro da seção crítica, "reler os itens" e "travar a reserva" viram a mesma coisa:
não existe leitura antiga para reler. A ordem das travas é sempre reserva → slot (sem espera em
nenhuma das duas, então não há deadlock possível).

- **Namespace** `reagendar:` separado de `hold:` (a trava do slot e o hold público) e de
  `notif:`/contadores por IP, para não colidir com nenhuma chave existente.
- **TTL** o mesmo `LOCK_TTL_MS` (30 s) da trava do slot: cobre com folga o motor + a gravação.
- **Onde soltar:** logo depois da gravação (achado 3 da critique). A fila de notificação usa
  `maxRetriesPerRequest: null` (`BullMqFilaNotificacoes.ts:19-22`) e pode pendurar com o Redis
  oscilando; segurar a reserva nesse tempo trancaria os outros operadores por nada, porque a
  invariante (sem sobreposição) já foi garantida na gravação. Custo aceito: dois reagendamentos
  seguidos ainda podem intercalar o `reprogramarLembretes` — como hoje.
- **Soltar não pode trocar o desfecho** (achado 2): `liberar` que lança depois da gravação é
  logado e engolido; o TTL limpa. A trava do slot fica como está (fora do escopo).
- Comentários desatualizados a corrigir: `LOCK_TTL_MS` ("só protege a seção crítica da gravação")
  e o da 0022 ("checado antes ... da trava").

**D3 — nome do código.** `RESERVA_EM_ALTERACAO`: descreve o estado, não o mecanismo, e segue o
formato dos vizinhos (`RESERVA_NAO_EDITAVEL`, `SLOT_EM_HOLD`).

## Mudanças no contrato (@aurea/contracts)
Nenhuma. Os códigos de erro não são enumerados no contrato (`ITEM_CONFLITA_NA_RESERVA`,
`SLOT_EM_HOLD` também não são); o painel mostra `response.data.message` (`erros.ts:2-5`).

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência |
|-----------|-------------------------------|-----------|
| Isolamento por tenant | Chave com o `tenantId` da sessão; leitura segue `{ id, tenantId }` | `ReagendarItemService.ts:46-49`; teste C3 com tenants diferentes |
| Entitlement | Rota inalterada | rota privada do painel sob `ensureEntitlement("agendamento")` |
| Superfície | Privada; fail-closed (exceção do store propaga, sem gravar) | D2 |

## Verificação de premissas
| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | Só o `ReagendarItemService` muda `inicio`/`fim` de item de reserva confirmada | ✅ | `grep reservaServico.update` → só `ReagendarItemService.ts:130` |
| P2 | `HoldStore.tentarSegurar` é `SET NX PX` e `liberar` é compare-and-delete | ✅ | `HoldStore.ts`; `RedisHoldStore.ts`; `HoldStoreMemoria.ts:18-33` |
| P3 | Uma chave `reagendar:*` não colide com nada | ✅ | chaves hoje: `hold:<tenant>:<prof>:<ms>`, `notif:*`, contadores por IP |
| P4 | O painel mostra a mensagem do servidor e não re-tenta a mutation | ✅ | `erros.ts:2-5`; `ReagendarPicker.tsx` (`toast.erro(mensagemErro(e))`); mutations com `retry: 0` (`retry.ts:139+`); `api.ts` só reage ao par `409`+`SESSAO_DIVERGENTE` |
| P5 | Os testes do serviço usam `HoldStoreMemoria` real (dá para provocar a corrida) | ✅ | `reagendarItem.spec.ts:6,78` |

## Arquivos por app (criar/alterar)
### api
- `src/modules/agendamento/services/reservas/ReagendarItemService.ts` — D2.
- `src/modules/agendamento/reagendarItem.spec.ts` — testes abaixo.
### painel / agendar / contracts
- nenhum.

## Testes (`reagendarItem.spec.ts`, bloco `[0027]`)
- **R-a corrida:** A e B na mesma reserva, o motor de A segurado por uma promessa pendente
  (`mockReturnValueOnce(deferred)`); B só começa depois de A chegar ao motor (`vi.waitFor`); B
  recebe `409 RESERVA_EM_ALTERACAO` **sem ler a reserva** (1 `findFirst` só, o de A) e sem gravar;
  A termina e grava.
- **R-b o cenário do #95, ponta a ponta:** Prisma com estado (o `update` muda o item que o
  `findFirst` devolve). A move o Corte para 14:00 com o motor pendente; B tenta a Barba para 14:00
  → `RESERVA_EM_ALTERACAO`; A termina; B tenta de novo → `ITEM_CONFLITA_NA_RESERVA`. Sem a trava,
  as duas gravações passariam.
- **R-c liberada em todo desfecho:** depois de 404 (reserva e item), `RESERVA_NAO_EDITAVEL`,
  `INICIO_INVALIDO`, `ITEM_CONFLITA_NA_RESERVA`, `SLOT_INDISPONIVEL`, `SLOT_EM_HOLD`, de a gravação
  lançar e de o `aoReagendar` lançar, a chave `reagendar:t1:r1` não tem dono.
- **R-c2 fora da trava:** durante o `aoReagendar` (pendente), a chave da reserva já está livre.
- **R-c3 soltar que falha não troca o desfecho:** `liberar` lança para a chave da reserva → o
  reagendamento responde a reserva normalmente (e loga).
- **R-d por reserva e por tenant:** com a trava de `r1` tomada, reagendar `r2` do mesmo tenant
  passa; e `t2:r1` também.
- **R-e fail-closed:** `tentarSegurar` lança → o erro propaga, nenhuma leitura nem gravação.
- **R-f prazo:** a trava é tomada com 30 000 ms (literal: `LOCK_TTL_MS` não é exportada).

## Ordem de execução
api (serviço → testes) → typecheck/lint/test de todos os pacotes.

## Riscos / rollback
R1/R2 da spec. Rollback: reverter o commit; nenhuma migration, nenhuma chave persistente (TTL).
