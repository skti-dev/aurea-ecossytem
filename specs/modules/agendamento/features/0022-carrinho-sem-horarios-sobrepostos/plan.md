# Plano — [0022] Carrinho sem horários sobrepostos

## Design técnico

### D1 — A regra: sobreposição de atendimento, qualquer profissional

Dois atendimentos `[ini, fim)` se sobrepõem quando `a.ini < b.fim && b.ini < a.fim`. É o
`intervalosSobrepoem` que o motor já usa (`motor/tempo.ts:74-81`), e o mesmo critério do hold.
Encostar (`a.fim === b.ini`) não é sobrepor. Na api a comparação é em **milissegundos** (instante
real), nunca por string ISO.

### D2 — api: o hold (C3)

`CriarHoldService.ts:128-143`: sai a condição `x.profissionalId === y.profissionalId`. O laço
passa a comparar **todos** os pares do carrinho. O código continua `CARRINHO_CONFLITANTE` (`409`),
e a mensagem vira "Dois serviços do seu agendamento ficariam no mesmo horário.". O comentário
explica o porquê: é uma pessoa só.

- A checagem continua **antes** dos locks e da revalidação no motor, sem consulta nova. O
  `MAX_ITENS_CARRINHO = 5` limita o laço a 10 pares.
- Os dois pares que já eram recusados (mesmo profissional) continuam recusados.

### D3 — api: o reagendamento (C4)

Em `ReagendarItemService`, depois de calcular `novoInicioMs`/`fimMs` (`:69-73`) e **antes** do
`obterConfig` e do motor (sem gastar consulta):

```ts
const conflita = reserva.itens.some(
  (outro) =>
    outro.id !== item.id &&
    intervalosSobrepoem(novoInicioMs, fimMs, outro.inicio.getTime(), outro.fim.getTime())
);
if (conflita) {
  throw new AppError(
    "Este cliente já tem outro serviço desta reserva nesse horário.",
    409,
    "ITEM_CONFLITA_NA_RESERVA"
  );
}
```

`reserva.itens` já vem carregado (`include: { itens: true }`, `:47-50`) e preso a
`{ id: reservaId, tenantId }`. A reserva é `confirmada` (conferido em `:54-60`), então todos os
itens dela são ocupação real (`ReservaServico` não tem status por item).

- **Muda um código de erro** (crítica N6): sobreposição com outro item do **mesmo** profissional
  saía como `SLOT_INDISPONIVEL` (o motor já via o outro item como ocupado) e passa a sair como
  `ITEM_CONFLITA_NA_RESERVA`, que explica melhor. O painel não trata `SLOT_*` de forma especial
  (`ReagendarPicker.tsx:149`: `toast.erro(mensagemErro(e))`).
- **Corrida aceita** (guard A1, crítica N7): as travas são por profissional e instante, então dois
  operadores movendo ao mesmo tempo itens diferentes da mesma reserva, com profissionais
  diferentes, podem gravar uma sobreposição. R3 da spec.
- **Teste explícito da exclusão do próprio item** (guard A2): mover o item dentro do próprio
  horário atual passa **porque** `outro.id !== item.id`, e o teste diz isso.

### D4 — agendar: a função pura do carrinho

`apps/agendar/src/lib/carrinho.ts` (novo):

```ts
/** Um atendimento já escolhido: início e fim são os ISO do SLOT (com offset do tenant). */
export interface Atendimento { servico: { nome: string }; inicio: string; fim: string }

/** O item do carrinho com que o horário [inicio, fim) colide, ou undefined. */
export function itemQueColide<T extends Atendimento>(
  horario: { inicio: string; fim: string },
  itens: T[]
): T | undefined

/** "Corte para sex., 10 de jul. - 14:00 às 14:30" (o prefixo "Você já tem" fica na tela). */
export function descreverItem(item: Atendimento): string
```

- **O item do carrinho guarda o `fim` do slot** (crítica A3). Hoje ele guarda só o `inicio`
  (`AgendarPage.tsx:40-44`). O `fim` vem do servidor, que o calcula em instante real e o formata
  no fuso do tenant (`gerarSlots.ts:86,92`). Assim nem a exibição nem a colisão fazem aritmética
  de hora local, que erraria num fuso com horário de verão. O `fim` do slot é `início + duração`,
  sem intervalo, igual ao `fimMs` do hold (`CriarHoldService.ts:110`): as duas regras se alinham.
- Colisão por `Date.parse` dos ISO **com offset**, então não depende do fuso do navegador.
- Exibição: dia por `diaLongo(inicio.slice(0, 10))` (o que o carrinho já mostra), horas por
  `horaLocalISO(inicio)` e `horaLocalISO(fim)`, que leem o `HH:mm` do ISO no fuso do tenant.

### D5 — agendar: a tela (C1, C2, C5)

- **Lembrete (C1):** um componente local `JaNoCarrinho` em `AgendarPage.tsx`, renderizado quando
  `itens.length > 0` e `passo` é `servico`, `profissional` ou `horario`, **acima** da `Secao`. Um
  cartão discreto (`CARTAO`, texto `text-sm text-gray-600`) com uma linha por item: "Você já tem
  **{nome}** para {dia} - {início} às {fim}". Sem ação nele: remover continua sendo no passo
  carrinho.
- **Slots desabilitados (C2):** o `horariosPorDia` do dia ativo passa por um `useMemo` que marca
  `desabilitado: true` e `titulo: "Você já tem {nome} nesse horário"` nos slots que colidem.
  Precisa do `fim` de cada slot: o `slotsParaCalendario` hoje guarda só `chave` e `rotulo`; ele
  passa a guardar também `fim` num mapa paralelo (`fimPorInicio`), sem mudar o tipo
  `HorarioSelecionavel` do `@aurea/ui`. O mesmo mapa dá o `fim` que o `adicionarItem` grava.
- **O motivo visível** (crítica A1): o `titulo` vira só o atributo `title`
  (`grade-horarios.tsx:50-51`), que não aparece no toque. Por isso, quando algum horário do dia
  ativo estiver desabilitado, uma linha abaixo da grade diz "Os horários apagados coincidem com o
  que você já escolheu.".
- **Defesa no clique** (crítica A4): o `onEscolherHorario` também confere `itemQueColide`. Se
  colidir, `setErro("Você já tem {nome} nesse horário.")` e não adiciona. A grade já não dispara
  para desabilitado (`<button disabled>`), mas a regra fica num lugar só.
- O dia inicial (`primeiroDisponivel`) não sabe do carrinho, e pode abrir com todos os horários
  apagados (crítica N8). É raro, e a linha acima explica. Fica assim.
- **Texto do erro (C5):** `MENSAGENS.CARRINHO_CONFLITANTE` passa a "Dois serviços do seu
  agendamento ficariam no mesmo horário. Ajuste um deles.".

## Mudanças no contrato (@aurea/contracts)

Nenhuma. Forma de entrada e saída iguais; a regra nova é de serviço (api) e de tela (agendar). O
código de erro novo (`ITEM_CONFLITA_NA_RESERVA`) segue o padrão dos outros `AppError` do módulo,
que não são enumerados no contrato.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma consulta nova. O hold compara só os itens do próprio corpo, já resolvidos por `{ id, tenantId }` (`CriarHoldService.ts:102-105`). O reagendamento compara com `reserva.itens`, lidos por `{ id: reservaId, tenantId }` (`ReagendarItemService.ts:47-50`). | D2, D3 |
| Entitlement | Nenhuma rota nova ou alterada. Hold: `rateLimitPublicoCriacao, comEntitlement` (`publicRoutes.ts`); reagendar: router privado com `ensureAuthenticated → withTenant → ensureEntitlement`. | `publicRoutes.gate.spec.ts` inalterado |
| Superfície pública endurecida | A rota pública fica mais estrita (uma recusa a mais, antes de qualquer lock). Nada novo é exposto: o lembrete mostra ao consumidor o que ele mesmo escolheu, do estado local. Rate-limit e honeypot inalterados. | D2, D5 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Hoje o hold só recusa sobreposição do mesmo profissional | ✅ | `CriarHoldService.ts:128-143` (`x.profissionalId === y.profissionalId`); teste `hold.spec.ts:136-144` |
| O reagendamento não confere os outros itens da reserva | ✅ | `ReagendarItemService.ts:62-94` só usa o motor com `excluirReservaServicoId` |
| A grade da `@aurea/ui` aceita horário desabilitado com título | ✅ | `packages/ui/src/grade-horarios.tsx:5-14` (`desabilitado`, `titulo`) |
| Os slots chegam com `inicio` e `fim` ISO com offset | ✅ | `Slot` em `contracts/…/agendamento/index.ts` (`datetime({ offset: true })`) |
| O `inicio` do item do carrinho é o ISO do slot, com offset do tenant | ✅ | `AgendarPage.tsx:109-111` guarda `inicio` do `onEscolherHorario`, cuja chave é `s.inicio` (`slotsParaCalendario.ts:50-53`) |
| O painel mostra a mensagem do servidor no toast | ✅ | `apps/painel/src/lib/erros.ts:2-5` (`response.data.message`) |
| O agendar testa em node, sem jsdom | ✅ | leitor da 0021; testes de módulo puro |

## Arquivos por app (criar/alterar)

### api
- `src/modules/agendamento/services/reservas/CriarHoldService.ts` (D2).
- `src/modules/agendamento/services/reservas/ReagendarItemService.ts` (D3).
- `src/modules/agendamento/hold.spec.ts`: profissionais diferentes sobrepostos → 409; encostados
  passam; o teste antigo (mesmo profissional) continua.
- `src/modules/agendamento/reagendarItem.spec.ts`: sobre outro item da reserva → 409 sem motor e
  sem lock; encostado passa; o próprio horário do item não conta.

### agendar
- `src/lib/carrinho.ts` + `carrinho.spec.ts` (novos).
- `src/lib/slotsParaCalendario.ts` + `slotsParaCalendario.spec.ts` (novo; não havia teste):
  `fimPorInicio`.
- `src/pages/AgendarPage.tsx`: lembrete, slots desabilitados, defesa no clique.
- `src/lib/format.ts`: texto de `CARRINHO_CONFLITANTE`.

## Ordem de execução

api (regra + testes) → agendar (função pura + testes → tela) → typecheck/lint/test.

## Riscos / rollback

- **Rollback:** sem migration e sem mudança de contrato. Reverter o merge desfaz tudo.
- **R1** da spec (atendimento simultâneo legítimo) é aceito por decisão do Augusto.
- **Conflito de merge com a 0021:** as duas mexem em `apps/agendar/src/lib/format.ts`, em trechos
  diferentes do mapa de mensagens. Se o merge da 0021 vier antes, a resolução é manter as duas
  mudanças.
