# Plano — [0026] O reagendar do painel apaga os horários que colidem com a própria reserva

## Design técnico

**D1 — função pura em `apps/painel/src/lib/reagendar.ts`:**

```ts
/** O OUTRO item da reserva com que `inicio` (movendo `item`) colide, ou `undefined`. */
export function outroItemQueColide<T extends { id: string; inicio: string; fim: string }>(
  inicio: string,
  item: { id: string; servico: { duracaoMin: number } },
  itens: T[]
): T | undefined
```

- `ini = Date.parse(inicio)`, `fim = ini + item.servico.duracaoMin * 60_000` — a mesma fórmula
  do servidor (`ReagendarItemService.ts:73`: `novoInicioMs + item.duracaoMin * 60 * 1000`).
  `ItemReservaPainel.servico.duracaoMin` **é** o `item.duracaoMin` congelado
  (`montarReservaPainel.ts:44`).
- ignora `outro.id === item.id`; colide quando `ini < fim(outro) && inicio(outro) < fim`.

**Por que a duração e não o `fim` do slot** (o agendar usa o `fim` do slot, via `fimPorInicio`):
no reagendar os dois coincidem (`HorariosReagendamentoService.ts:47` passa a duração congelada ao
motor), mas a duração é literalmente a fórmula que o servidor aplica no 409, e não exige mudar o
`slotsParaCalendario` do painel.

**D2 — a decoração dos horários também vira função pura** (achados 1 e 2 da critique), em
`lib/reagendar.ts`, e o `useMemo` do picker só a chama e aplica o `isPending` por cima:

```ts
export function decorarHorariosReagendar(entrada: {
  horarios: HorarioSelecionavel[];      // do dia ativo
  item: ItemReservaPainel;
  itens: ItemReservaPainel[];           // reserva.itens
  mesmoDiaDoAtual: boolean;
  inicioAtualMin: number;
}): { horarios: HorarioSelecionavel[]; algumApagado: boolean; algumDestacado: boolean }
```

`minutosDoISO` é importado direto: ele fatia a hora local do tenant da própria string ISO, sem
fuso do navegador, então a função segue pura e testável.

Ordem: (1) no dia do item, o atual fica desabilitado e os anteriores destacados ("adiantar"),
como hoje; (2) a **colisão por último** → `desabilitado: true, destacado: false, titulo`.
`algumApagado` sai da **colisão** (nunca de `desabilitado`, que também marca o horário atual e,
no picker, a trava do envio); `algumDestacado` sai do resultado final (C10). O `isPending`
continua no componente, depois (desabilita tudo, preserva o `titulo`).

No `escolher`, antes do `pedirConfirmacao`, `outroItemQueColide` de novo → `toast.erro(...)` com
o mesmo texto do título e `return` (C7).

**D3 — texto.** "Este cliente já tem Corte nesse horário" (nome vazio → "outro serviço", C9) (o do agendar fala com o próprio
cliente: "Você já tem"). A linha: "Os horários apagados coincidem com outro serviço desta
reserva." Linguagem leiga (convenção do painel).

## Mudanças no contrato (@aurea/contracts)
Nenhuma.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência |
|-----------|-------------------------------|-----------|
| Isolamento por tenant | Nenhuma consulta nova; usa a `ReservaPainel` já carregada por rota privada | `ReservaDetalheSheet.tsx:134`, `ConflitosExpedienteSheet.tsx:179` passam `reserva` |
| Entitlement | Nenhuma rota nova | — |
| Superfície | Privada; filtro de conveniência, o servidor segue recusando | `ReagendarItemService.ts:77-90` |

## Verificação de premissas
| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | O picker recebe a reserva **com todos os itens** nos dois usos | ✅ | detalhe: `ReservaPainel`; conflitos: `AgendamentoAfetado.reserva: ReservaPainel` montada com `include: { itens: true }` (`ListarImpactoExpedienteService.ts:59,66`) |
| P2 | `ItemReservaPainel.servico.duracaoMin` é a duração congelada do item | ✅ | `montarReservaPainel.ts:44` (`duracaoMin: item.duracaoMin`) |
| P3 | O servidor usa essa duração no 409 e nos slots oferecidos | ✅ | `ReagendarItemService.ts:73,107`; `HorariosReagendamentoService.ts:47` |
| P4 | `HorarioSelecionavel` aceita `desabilitado`/`titulo`/`destacado` e a grade não dispara para desabilitado | ✅ | `packages/ui/src/grade-horarios.tsx:5-16` (conferir o `disabled` no botão) |
| P5 | `ItemReservaPainel.inicio/fim` são ISO com offset | ✅ | `contracts/.../index.ts:770-771` |
| P6 | O painel testa lib pura com vitest | ✅ | `apps/painel/src/lib/*.spec.ts` |

## Arquivos por app (criar/alterar)
### painel
- `src/lib/reagendar.ts` (novo) — `outroItemQueColide`, `decorarHorariosReagendar`,
  `textoColisao`.
- `src/lib/reagendar.spec.ts` (novo) — testes.
- `src/components/ReagendarPicker.tsx` — decoração, linha explicativa, defesa no clique.
### api / agendar / contracts
- nenhum.

## Testes (`reagendar.spec.ts`)
- **T-a** sobrepõe outro item de outro profissional → devolve o outro.
- **T-b** só sobrepõe a posição atual do próprio item → `undefined` (C2).
- **T-c** encosta no fim e no início de outro item → `undefined` (C3).
- **T-d** usa a duração do item (com acréscimo): 30 min colide, mesma âncora com 15 min não.
- **T-e** offsets diferentes no ISO (o mesmo instante escrito em `-03:00` e `Z`) → compara por
  instante.
- **T-f** reserva de um item só → `undefined`.
- **T-g** decoração: anterior ao atual que colide → desabilitado, **não** destacado, com título (C5).
- **T-h** decoração: só o horário atual desabilitado → `algumApagado === false` (C6).
- **T-i** decoração: colisão em outro dia → `algumApagado === true`, título certo.
- **T-j** decoração: todos os anteriores apagados → `algumDestacado === false` (C10).
- **T-k** `textoColisao` com nome vazio → "outro serviço" (C9).

## Ordem de execução
painel (lib + testes → picker) → typecheck/lint/test de todos os pacotes.

## Riscos / rollback
R1/R2 da spec. Rollback: reverter o commit do painel; nada no servidor.
