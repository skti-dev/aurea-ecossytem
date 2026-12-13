# Plano — [0034] Exclusão por intervalo na ocupação

> Rodada 2 — incorpora `critique.md` (NO-GO: CR1–CR10) e `invariantes-guard.md` (GO com ajustes: A1–A7). Sem
> contrato, sem rota, sem migration. Ordem: helper → C1 → C2 → C3/C4 do pagamento → C4 confirmar/prolongar → predicado
> único → gates → docs.

## Design técnico

### O helper (`apps/api/src/modules/agendamento/services/reservas/ocupacao.ts`)

```ts
/** Sobreposição achada na releitura, sob a trava. */
export class OcupacaoIndisponivel extends Error {}
/** A trava de um profissional estava com outra transação em todas as tentativas. Nada foi gravado. */
export class OcupacaoEmDisputa extends Error {}

export interface ItemOcupacao { profissionalId: string; inicio: Date; fim: Date }

export const TENTATIVAS_OCUPACAO = 3;
/** Pausa antes da 2ª e da 3ª tentativa (ms), mais variação aleatória de até 50%. Fora da transação. */
export const PAUSAS_OCUPACAO_MS = [20, 60] as const;

export function ocupacaoAtivaWhere(agora: Date): Prisma.ReservaWhereInput {
  return { OR: [{ status: "confirmada" }, { status: "hold", expiraEm: { gt: agora } }] };
}

/** 64 bits de sha256("agendamento:ocupacao:<tenant>:<profissional>"), com sinal (int8). */
export function chaveDaOcupacao(tenantId: string, profissionalId: string): bigint

export async function garantirOcupacaoLivre(
  tx: Prisma.TransactionClient,
  e: { tenantId: string; agora: Date; itens: ItemOcupacao[]; ignorar?: { reservaId?: string; itemId?: string } }
): Promise<void>

export async function comTransacaoDeOcupacao<T>(
  prisma: PrismaClient,
  corpo: (tx: Prisma.TransactionClient) => Promise<T>,
  dormir: (ms: number) => Promise<void> = padrão
): Promise<T>
```

`garantirOcupacaoLivre`:

```
se "$transaction" in tx → throw Error("garantirOcupacaoLivre exige o cliente da transação")      // CR4
se itens vazio → throw Error("garantirOcupacaoLivre sem itens")                                   // R2-2
chaves = únicas(itens → chaveDaOcupacao) ordenadas crescentes (bigint)
para cada chave:
  [{ ok }] = tx.$queryRaw`SELECT pg_try_advisory_xact_lock(${chave}) AS ok`
  !ok → throw OcupacaoEmDisputa
para cada item:
  achou = tx.reservaServico.findFirst({ where: {
    tenantId, profissionalId: item.profissionalId,
    inicio: { lt: item.fim }, fim: { gt: item.inicio },
    ...(ignorar?.itemId ? { id: { not: ignorar.itemId } } : {}),
    ...(ignorar?.reservaId ? { reservaId: { not: ignorar.reservaId } } : {}),
    reserva: ocupacaoAtivaWhere(agora) }, select: { id: true } })
  achou → throw OcupacaoIndisponivel
```

`comTransacaoDeOcupacao` (recebe também `{ tenantId, profissionalIds }` só para o aviso):

```
para tentativa 1..TENTATIVAS_OCUPACAO:
  try return await prisma.$transaction(corpo, { isolationLevel: ReadCommitted })   // CR5: explícito
  catch OcupacaoEmDisputa → se última: console.warn(`[ocupacao:disputa-esgotada] tenant=… profissionais=…`) (só ids, R2-3) e rethrow;
                           senão dormir(pausa com variação) e repete
  catch outro → rethrow
```

- **READ COMMITTED explícito** (CR5): a releitura é um statement posterior à trava e tira snapshot novo; em REPEATABLE
  READ o snapshot nasceria no 1º `SELECT` e não veria o commit de quem segurava a chave. Comentário no código dizendo
  isso.
- **Sem espera** (A1, CR6, A4): `pg_try_` não bloqueia; não há `lock_timeout`, `SET LOCAL` nem `P2028` por disputa.
  As pausas são fora da transação — nenhuma conexão presa.
- **`$queryRaw` com `try_`** devolve `boolean` (o `void` do `pg_advisory_xact_lock` não desserializa no Prisma 5.22 —
  conferido). `BigInt` vai como `int8` e resolve a sobrecarga `(bigint)` (conferido: `pg_advisory_xact_lock(${BigInt})`
  travou e a 2ª sessão viu a disputa).
- O `dormir` injetável deixa os testes sem tempo real.

### C1 — `CriarHoldService`

```
… composição, canonização, conflito intra-carrinho, motor por item, NX, teto por IP (inalterados)
try
  reserva = await comTransacaoDeOcupacao(prisma, async tx => {
    await garantirOcupacaoLivre(tx, { tenantId, agora: relogio.agora(), itens: resolvidos → {profissionalId, inicio, fim} })
    return tx.reserva.create({ … igual a hoje … })
  })
catch erro
  await liberarTodas(travadas, segredoHold)
  OcupacaoIndisponivel → 409 SLOT_INDISPONIVEL "Horário indisponível."
  OcupacaoEmDisputa    → 409 SLOT_EM_HOLD "Horário sendo reservado por outra pessoa."
  outro                → rethrow
```

### C2 — `ReagendarItemService.moverItem`

- Injeta `"Relogio"`.
- A `comTrava("reagendar-horario")` é trocada por:

```
const r = await comTransacaoDeOcupacao(prisma, async tx => {
  await garantirOcupacaoLivre(tx, { tenantId, agora: relogio.agora(),
    itens: [{ profissionalId: item.profissionalId, inicio: novo, fim }], ignorar: { itemId: item.id } })
  return tx.reservaServico.updateMany({ where: { id: item.id, tenantId, reservaId }, data: { inicio, fim } })   // A6
})
count ≠ 1 → 409 RESERVA_NAO_EDITAVEL (não deveria acontecer sob a trava da reserva; defesa)
OcupacaoIndisponivel → 409 SLOT_INDISPONIVEL; OcupacaoEmDisputa → 409 SLOT_EM_HOLD; outro → rethrow
```

A trava da reserva (`reagendar-reserva`, 0027) não muda.

### C3 e C4 do pagamento — `EscritorPagamentoReserva`

- `confirmarPago` e `confirmarNoLocal`: o `emTransacao` deles passa a ser `comTransacaoDeOcupacao` (com a conversão de
  `TransicaoRecusada` em `false` mantida), e o **1º passo** do corpo é:

```
itens = await tx.reservaServico.findMany({ where: { tenantId, reservaId }, select: { profissionalId, inicio, fim } })
await garantirOcupacaoLivre(tx, { tenantId, agora: dados.agora, itens, ignorar: { reservaId } })
… updateMany de sessão, pagamento, reserva (inalterados, na mesma ordem)
```

- Os itens são lidos **pelo próprio Escritor**, dentro da transação, com `tenantId` (assinaturas dos métodos
  inalteradas). Os itens de um hold não mudam (o único `reservaServico` update é o reagendar, que exige `confirmada`).
- O `agora` é o do chamador. Velho ⇒ releitura conservadora; a leniência do `expiraEm > agora` velho é o #166.
- `OcupacaoIndisponivel` e `OcupacaoEmDisputa` **propagam** do Escritor (não viram `false`).
- O Escritor passa a importar de `services/reservas/ocupacao.ts` (módulo agendamento → agendamento; o
  `cobranca.gate.spec.ts` não ganha aresta para o Stripe — conferir no T6).

### C3/C4 — `FinalizarPagamentoService`

```
// 6. Dentro do prazo
if (reserva.expiraEm > agora):
  try ok = await escritor.confirmarPago({ ...dados, tardio: false })
  catch OcupacaoIndisponivel → return devolver("horario_indisponivel", { cancelarReserva, encerrar })
        OcupacaoEmDisputa    → return this.conflito(sessao)
  ok ? aposConfirmar : (jaRelida ? conflito : nucleo(entrada, true))

// 7. E3 — sem comTrava
if (!(await horarioLivre(...))) return devolver("horario_indisponivel", { cancelarReserva, encerrar })
try ok = await escritor.confirmarPago({ ...dados, tardio: true })
catch OcupacaoIndisponivel → devolver(...); OcupacaoEmDisputa → conflito(sessao)        // CR7
ok ? aposConfirmar : (jaRelida ? conflito : nucleo(entrada, true))
```

Saem o `comTrava` e o `chavesDoHold` do Finalizar.

### C4 — `PagarNoLocalService`

Em volta do `escritor.confirmarNoLocal`: `OcupacaoIndisponivel` ⇒ `409 HOLD_EXPIRADO` (o mesmo de `ok === false`);
`OcupacaoEmDisputa` ⇒ `409 RESERVA_EM_ALTERACAO` "Seu horário continua reservado. Tente de novo em instantes." (R2-1). Continua dentro do `comTravaDoPagamento`.

### C4 — `ConfirmarReservaService`

```
const confirmou = await comTransacaoDeOcupacao(prisma, async tx => {
  await garantirOcupacaoLivre(tx, { tenantId, agora: relogio.agora(), itens: reserva.itens, ignorar: { reservaId } })
  return tx.reserva.updateMany({ … igual a hoje, com o mesmo `agora` … })
})
OcupacaoIndisponivel → 409 HOLD_EXPIRADO; OcupacaoEmDisputa → 409 RESERVA_EM_ALTERACAO (R2-1)
```

O `agora` do `where` é relido dentro da transação (`relogio.agora()`), não o da `:73`.

### C4 — `IniciarPagamentoService`, passo 9

```
const prolongou = await comTransacaoDeOcupacao(prisma, async tx => {
  await garantirOcupacaoLivre(tx, { tenantId, agora: relogio.agora(), itens, ignorar: { reservaId } })
  return tx.reserva.updateMany({ where: { id, tenantId, status: "hold", expiraEm: { gt: agoraDaTransacao } }, data: { expiraEm: prazoReserva } })
})
catch OcupacaoIndisponivel → devolverTudo(); throw holdExpirado()
      OcupacaoEmDisputa    → devolverTudo(); throw 409 RESERVA_EM_ALTERACAO (R2-1)
count ≠ 1 → como hoje
```

A ordem banco → Redis do prolongar (#167) não muda.

### Predicado único

`ReservasOcupadasPrisma.ocupados` e `VerificarAgendamentosAfetadosService` usam `reserva: ocupacaoAtivaWhere(agora)`.
Mesmo objeto de hoje.

### Gate `apps/api/src/modules/agendamento/ocupacao.gate.spec.ts` (spec D8)

Molde do `pagamentoWriters.gate.spec.ts:30-125`: `fontes(src)` + `fontes(scripts)` + `prisma/seed.ts`,
`semComentarios`, ignora `.spec.` e nomes terminados em `Fake.ts`.

```ts
const PADRAO_ESCRITA = /\.(?:reserva|reservaServico)\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\b/;
const PADRAO_SQL_CRU = /\$(?:execute|query)Raw(?:Unsafe)?[\s\S]{0,300}?\b(?:agendamento_reservas|agendamento_reserva_servicos)\b/i;
const ESCRITORES = { ocupa: [...5 arquivos], libera: [...2 arquivos] };
```

- G1 `encontrados == ocupa ∪ libera` (lista fechada).
- G2 cada "ocupa" contém `garantirOcupacaoLivre(`; os que não são o Escritor contêm `comTransacaoDeOcupacao(`. No
  Escritor, corte por método (molde do `routes.gate`): método com `status:\s*"confirmada"`, `expiraEm:\s*(?!null)` ou
  `itens:\s*\{\s*(?:create|update|upsert)` exige `garantirOcupacaoLivre(` no corpo.
- G2b os "libera" não contêm `status:\s*"(?:confirmada|hold)"` nem `expiraEm:\s*(?!null)`.
- G3 `advisory_xact_lock` só em `services/reservas/ocupacao.ts`.
- G4 detector plantado (multilinha, `tx.reserva.create`, `reserva.update` com `itens: { create }`, SQL cru).

E o `travas.gate.spec.ts:81-90`: sai o `FinalizarPagamentoService.ts` da lista "migradas", com comentário (CR3).

## Mudanças no contrato (@aurea/contracts)

Nenhuma. `SLOT_INDISPONIVEL`, `SLOT_EM_HOLD` e `HOLD_EXPIRADO` já existem e já são traduzidos no agendar
(`apps/agendar/src/lib/format.ts:54-56`) e no painel.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Chave = hash de `tenantId:profissionalId`; releitura e leitura dos itens no Escritor com `tenantId`; `ignorar` só com ids lidos por `{ id, tenantId }`; update do reagendar com `{ id, tenantId, reservaId }` (A6). Colisão só serializa | spec D1b/D2; `CalcularSlotsService.ts:101-108` (posse do profissional antes do NX); testes T2/T8 (CA8) |
| Entitlement | Nenhuma rota nova nem portão mexido; exceção do E3 inalterada | `publicRoutes.ts:143`, `routes.ts:435`; `invariantes.md` §2; `cobranca.gate.spec.ts` verde (T6) |
| Superfície pública endurecida | Fail-closed em todos os desfechos (spec D5); trava sem espera dentro da transação — rajada contra um profissional não prende conexões (A1); NX soltas em todo erro do C1; mensagens de hoje | spec D1b/D5; T4–T8 |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|----------|--------|-----------|
| P0 | `lock_timeout` vale para trava consultiva | ✅ (não usado mais) | conferido no PG 16 do dev (`55P03`) |
| P1 | `$executeRaw`/`$queryRaw` com `BigInt` como int8 | ✅ | script descartável, Prisma **5.22.0**: `pg_advisory_xact_lock(${BigInt})` travou; a 2ª transação viu a disputa |
| P2 | Disputa sem espera é observável | ✅ | `$queryRaw\`SELECT pg_try_advisory_xact_lock(${k}) AS ok\`` ⇒ `[{ ok: false }]` em 19 ms; `$queryRaw` com `void` ⇒ `P2010` "Failed to deserialize column" (por isso o `try_`) |
| P3 | Cliente de transação não tem `$transaction` (guarda do CR4) | ✅ | script: `"$transaction" in tx` ⇒ `false`; no cliente raiz ⇒ `true` |
| P4 | `isolationLevel: ReadCommitted` aplicado | ✅ | script: `current_setting('transaction_isolation')` ⇒ `read committed` |
| P5 | Visibilidade em RC: depois de A commitar e soltar, a releitura de B vê a linha | ⏳ T1 | provar com o script descartável, com escrita **revertida** (ver T1) — ou aceitar pela semântica documentada do PG (crítico: `ProcArrayEndTransaction` antes de soltar as travas) |
| P6 | Escritores de `Reserva`/`ReservaServico` são só os 7 da lista | ✅ | crítico, "O que se sustenta"; `grep` da spec |
| P7 | `"Relogio"` injetável no `ReagendarItemService` | ✅ | `CriarHoldService.ts:71` |
| P8 | Itens de um hold não mudam entre a leitura e a transação | ✅ | único `reservaServico.update` é o reagendar, que exige `confirmada` (`ReagendarItemService.ts:100`) |
| P9 | Testes da casa sem Postgres real | ✅ | `vitest.config.ts`; a prova da corrida é com banco em memória (T3); a semântica do PG é P1–P5 |

## Arquivos por app (criar/alterar)

### api
- **criar** `src/modules/agendamento/services/reservas/ocupacao.ts` e `ocupacao.spec.ts`.
- **criar** `src/modules/agendamento/services/reservas/bancoOcupacaoFake.ts` (fora do gate novo por `Fake.ts`; escrito
  só com literais de objeto — nenhuma chamada `.sessaoPagamento.updateMany(` ou `.tentarSegurar(` por ponto — porque o
  `pagamentoWriters.gate` e o `travas.gate` também varrem `src`; critique R2-3).
- **criar** `src/modules/agendamento/ocupacao.corrida.spec.ts` e `ocupacao.gate.spec.ts`.
- **alterar** `CriarHoldService.ts`, `ReagendarItemService.ts`, `ConfirmarReservaService.ts`,
  `IniciarPagamentoService.ts`, `PagarNoLocalService.ts`, `FinalizarPagamentoService.ts`,
  `EscritorPagamentoReserva.ts`, `ReservasOcupadasProvider.ts`, `VerificarAgendamentosAfetadosService.ts`,
  `shared/infra/contadores/travas.gate.spec.ts`.
- **alterar testes** (CR10): `hold.spec.ts`, `reagendarItem.spec.ts`, `EscritorPagamentoReserva.spec.ts`,
  `FinalizarPagamentoService.spec.ts`, os specs do `ConfirmarReservaService` (`ConfirmarReservaService.sessao.spec.ts`
  e o que mais o instanciar), do `IniciarPagamentoService` e do `PagarNoLocalService`, `pagamento.http.spec.ts`
  (`$transaction` que lança por padrão, `:61,201-202`), `isolamento.spec.ts` (`:57,67`), `reservas.http.spec.ts`,
  `reservasPainel.http.spec.ts` — a lista exata sai de `grep -l` dos serviços tocados em `*.spec.ts` no T4.
- **docs** `apps/api/CLAUDE.md`, `specs/system/invariantes.md`, `specs/system/glossario.md`, `specs/system/roadmap.md`.

### painel / agendar / contracts
Nada.

## Ordem de execução

T1 (P5) → T2 helper → T3 banco fake → T4 C1 → T5 C2 → T6 Escritor + Finalizar + PagarNoLocal → T7 Confirmar + Iniciar →
T8 predicado único → T9 corrida → T10 gates → T11 docs → T12 DoD.

## Riscos / rollback

- **Rollback:** reverter a branch. Sem migration, sem contrato.
- **Falso 409 sob rajada:** 3 tentativas de transação de milissegundos; se aparecer, sobe `TENTATIVAS_OCUPACAO`.
- **Pool:** cada tentativa segura uma conexão por milissegundos; pausas fora da transação.
- **Escritor mais pesado:** `confirmarPago`/`confirmarNoLocal` ganham 1 `findMany` + 1 trava + N `findFirst` na
  transação. Irrelevante perto da chamada ao Stripe que os precede.
- Relógio entre instâncias e constraint: #169.
