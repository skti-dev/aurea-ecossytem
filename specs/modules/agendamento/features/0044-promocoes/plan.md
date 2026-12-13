# Plano — [0044] Promoções por serviço, data e hora (#212)

> Revisado depois da 1ª rodada de validação (critique: GO com ajustes A1–A12; invariantes-guard: GO com ajustes nas três,
> G1–G7). Ver "Ajustes da validação" no fim.

## Design técnico

```
contracts  PromocaoInput · Promocao · regra pura (vale no início? · melhor promoção · aplicar desconto · situação)
api        Promocao/PromocaoServico (+ colunas no item) · CRUD privado (portaoRecurso na escrita)
           PromocoesVigentesService: lê as promoções do tenant que tocam [de, ate] — só com recursoLiberado
           /slots público: anota cada slot · /servicos: emPromocao · hold: desconto no valor congelado
painel     PromocoesPage (CRUD ou RecursoTravado + lista só leitura) · detalhe da reserva
agendar    preço por horário (grade) · selo no serviço · carrinho/resumo pelo valor do servidor
ui         HorarioSelecionavel.detalhe? (texto pequeno sob o horário)
```

### Modelo (Prisma, migration aditiva `*_0044_promocoes`)

```prisma
enum TipoDesconto { percentual  valor }

model Promocao {
  id              String       @id @default(uuid())
  tenantId        String
  nome            String
  tipoDesconto    TipoDesconto
  /// percentual: 1..90 (inteiro); valor: centavos (100..MAX_VALOR_CENTAVOS)
  desconto        Int
  todosServicos   Boolean
  dataInicio      String       // "YYYY-MM-DD", dia civil no fuso do tenant (como a disponibilidade guarda "HH:mm")
  dataFim         String       // idem; comparação lexicográfica = cronológica
  diasSemana      DiaSemana[]  // ao menos um
  horaInicio      String?      // "HH:mm" local; os dois ou nenhum
  horaFim         String?
  ativa           Boolean      @default(true)   // pausar/retomar
  createdAt       DateTime     @default(now())
  updatedAt       DateTime     @updatedAt
  servicos        PromocaoServico[]
  @@index([tenantId])
  @@index([tenantId, ativa, dataFim])
  @@map("agendamento_promocoes")
}

model PromocaoServico {
  tenantId   String
  promocaoId String
  servicoId  String
  promocao   Promocao @relation(fields: [promocaoId], references: [id], onDelete: Cascade)
  servico    Servico  @relation(fields: [servicoId], references: [id], onDelete: Cascade)
  @@id([promocaoId, servicoId])
  @@index([tenantId])
  @@index([tenantId, servicoId])
  @@map("agendamento_promocao_servicos")
}
```

`ReservaServico` ganha `valorCheioCentavos Int?` e `promocaoNome String?` (nulos = sem promoção). O vínculo tem FK com
cascade para `Promocao` e `Servico`, como `ServicoTipo` (A8); serviço inativo some da promoção na leitura. Sem FK com
`Tenant` (módulo desacoplado); o par é conferido na escrita (G1). Datas como `String` pelo mesmo motivo da `DisponibilidadeSemanal`: dia civil do tenant não
é instante, e `@db.Date` voltaria como `Date` UTC, um convite ao erro de fuso.

### A regra (contracts, `modules/agendamento/promocoes.ts`)

- **Sem ciclo de import (A2):** `DiaSemana`, `HoraMinuto` e `DataISO` saem de `index.ts` para um arquivo-folha
  (`modules/agendamento/primitivos.ts`), reexportados pelo `index.ts` sem mudar quem importa; `promocoes.ts` importa da
  folha.
- `InicioLocal = { dia: "YYYY-MM-DD"; diaSemana: DiaSemana; hora: "HH:mm" }` — o início do item no fuso do tenant. A
  api o calcula com os helpers do motor (`tempo.ts`: `instanteISO`, `diaSemanaNoFuso`), uma vez por slot/item.
- `promocaoValeNoInicio(p, servicoId, inicio)`: `p.ativa` ∧ (`todosServicos` ∨ `servicoId ∈ servicoIds`) ∧
  `dataInicio ≤ dia ≤ dataFim` ∧ `diaSemana ∈ diasSemana` ∧ (sem faixa ∨ `horaInicio ≤ hora < horaFim`).
- `aplicarDesconto(valorCheio, p)`: percentual ⇒ `round(valor × (100 − pct) / 100)`; valor ⇒ `valor − desconto`; piso
  `min(valorCheio, PISO_PRECO_PROMOCIONAL = 100)` (D1). Inteiros, sem float acumulado.
- `melhorPromocao(valorCheio, promocoes, servicoId, inicio)` ⇒ `{ valorCentavos, valorCheioCentavos, promocao } |
  null`: a de menor preço final; empate ⇒ `createdAt` mais antiga, depois `id` (determinístico). `null` se nenhuma
  vale ou se o desconto não muda o preço.
- `situacaoDaPromocao(p, hoje)` ⇒ `pausada | agendada | valendo | encerrada` (só para a tela).
- `PromocaoInput` (zod, estrito): nome 1–60 (trim, `nomeExibivel`), `desconto: { tipo: "percentual", valor: 1..90 } |
  { tipo: "valor", centavos: 100..MAX_VALOR_CENTAVOS }`, `servicos: { todos: true } | { todos: false, ids: uuid[1..100]
  únicos }`, `dataInicio`/`dataFim` (`DataISO`, fim ≥ início, ≤ 366 dias), `diasSemana` (1–7 únicos), `faixa:
  { inicio, fim } | null` (`HoraMinuto`, início < fim). `LIMITE_PROMOCOES = 50`.

Uma função só para os três usos (anotar slot, selo, hold) — a mesma garantia "oferta == revalidação" da 0025.

### api

- **CRUD** (`services/promocoes/`): `ListarPromocoesService`, `CriarPromocaoService`, `AtualizarPromocaoService`,
  `AlternarPromocaoService` (pausar/retomar), `ExcluirPromocaoService`.
  - Criar/atualizar: confere `servicoIds` como serviços **do tenant** (`servico.count({ where: { tenantId, id: { in } } })
    === ids.length`, senão `404 SERVICO_NAO_ENCONTRADO`) e o teto (`count` por tenant < 50, senão `409
    LIMITE_PROMOCOES`) — os dois na transação da escrita. Atualizar começa por `updateMany({ where: { id, tenantId } })` (`count
    === 0` ⇒ 404) e **só depois** troca os vínculos (`deleteMany` por `{ tenantId, promocaoId }` + `createMany` com o
    `tenantId` da sessão), tudo na mesma transação (G1). Pausar/retomar idem, por `updateMany` com `{ id, tenantId }`.
  - Teto de 50: `count` na transação; dois POSTs simultâneos podem chegar a 51 (A10, risco aceito: só o próprio dono).
  - Excluir: `deleteMany({ where: { id, tenantId } })`, `count === 0` ⇒ 404 (padrão do `isolamento.spec`).
  - Listar devolve `Promocao[]` com `situacao` calculada no fuso do tenant e os serviços (só ids; o painel cruza com a
    lista de serviços que já tem).
- **Rotas privadas** (`routes.ts`, router que já tem `ensureAuthenticated, withTenant, portaoEntitlement`):
  `GET /promocoes` (sem portão de recurso — D5); `POST /promocoes`, `PUT /promocoes/:id`, `POST
  /promocoes/:id/pausar`, `POST /promocoes/:id/retomar`, `DELETE /promocoes/:id` com `ensureRecurso("promocoes")`.
  `:id` validado como uuid. Papel: o mesmo das telas de configuração (serviços, tipos): qualquer usuário do painel.
- **Leitura para o uso efetivo** — `PromocoesVigentesService.execute({ tenantId, de, ate, servicoIds? })`:
  `recursoLiberado(tenantId, "promocoes")` falso ⇒ `[]` **sem ir às promoções**; senão `promocao.findMany` por
  `{ tenantId, ativa: true, dataInicio ≤ ate, dataFim ≥ de }` e, com `servicoIds`, `todosServicos` **ou** vínculo com um
  deles (`servicos: { some: { tenantId, servicoId: { in } } }`); o `include` dos vínculos com `where: { tenantId }` (e o
  mesmo filtro de serviço); `take: LIMITE_PROMOCOES` — já filtrada pelo serviço quando há (G5). Sem cache (G7). É o
  **único** arquivo fora do CRUD que toca os modelos de promoção (gate, abaixo).
- **`/slots` público** (`publicRoutes.ts`): depois do `CalcularSlotsService` (que segue sem preço e é usado pelo hold e
  pelo painel), a rota chama `AnotarPrecoNosSlotsService` com o serviço, as opções já validadas e a resposta. **Ordem
  (A3, G5):** (1) resposta sem nenhum slot ⇒ devolve como veio; (2) lê as vigentes só do intervalo efetivo (primeiro ao
  último dia com slot) e do serviço — sem o Premium ou sem promoção ⇒ devolve como veio, sem ler o serviço; (3) só
  então relê o serviço por `{ id, tenantId, ativo: true }` com os tipos (G7) e calcula o valor cheio com
  `resolverEscolhas` (o mesmo do hold) — o motor já validou as opções, então isto não abre o `400` que a A-S5 fechou
  (`CalcularSlotsService.ts:135-152`); (4) põe `promocao: { valorCentavos, valorCheioCentavos }` só nos slots em que
  `melhorPromocao` não é nula. O `/slots` privado do painel não muda.
- **`/servicos` público**: `emPromocao = true` quando alguma vigente de `[hoje, hoje + antecedenciaMaxDias]` cobre o
  serviço em algum dia da semana do período (aproximação de vitrine: o preço de verdade é o do horário). Uma leitura
  para a lista inteira.
- **Hold** (`CriarHoldService`): depois de `resolverEscolhas` de cada item (`:142-145`), com o `inicioMs` canônico e o
  `tz` que ele já tem, calcula `InicioLocal` (do `inicioMs` + `tz`, nunca da string do cliente — G4) e aplica
  `melhorPromocao` sobre as vigentes lidas **uma vez** para o intervalo do menor ao maior dia dos itens e os serviços do
  carrinho (A6, G5), antes da transação de ocupação (a leitura não ocupa nada). O desconto **substitui o
  `valorCentavos` do próprio `ItemResolvido`** (A1/G3), então a gravação (`:292`) e a oferta (`:320`) leem o mesmo
  número; o item ganha `valorCheioCentavos` e `promocaoNome`. O preço nunca vem do corpo (`CriarHoldInput` não tem
  campo de valor — travado no teste). O construtor ganha uma dependência: ajustar `hold.spec.ts:59` e
  `ocupacao.corrida.spec.ts:66` (A7).
- **`HoldCriado` passa a trazer o que foi gravado (A1/G3):** `itens: { inicio, valorCentavos, valorCheioCentavos }[]` e
  `valorTotalCentavos`, sempre presentes (também com o pagamento online desligado). É o que o agendar mostra no resumo.
- **Montadores**: `montarReservaPainel` e `montarReservaPublica` expõem `valorCheioCentavos` e `promocaoNome` do item
  (painel: os dois; público: só `valorCheioCentavos`, para o cheio riscado — o nome é interno). O painel ganha
  `ReservaPainel.descontoCentavos` (soma de `valorCheio − valor` dos itens), para a área de clientes (A4).
- **Gate** `promocoes.gate.spec.ts` (G2, A5):
  - (a) **lista fechada** dos arquivos que tocam `promocao`/`promocaoServico` (qualquer método, e SQL cru citando
    `agendamento_promocao*`): os 5 do CRUD + `PromocoesVigentesService` — mais ninguém;
  - (b) o `PromocoesVigentesService` chama `recursoLiberado` antes da leitura;
  - (c) **grafo de imports transitivo** (como o `cobranca.gate`): a partir de `publicRoutes.ts` e do `CriarHoldService`,
    nenhum serviço do CRUD é alcançado — o único caminho até os modelos é o `PromocoesVigentesService`;
  - (d) as 5 rotas de escrita de `/promocoes` têm `portaoRecurso` na pilha (lista exata), e o `GET /promocoes` não tem;
  - (e) fixtures que reprovam (a), (c) e (d).
  - E um teste HTTP: tenant Básico **com promoção guardada** ⇒ `/servicos` sem selo, `/slots` sem `promocao`, hold com o
    preço cheio (G2).

### painel

- `lib/api/promocoes.ts` + `hooks/usePromocoes.ts` (`["agendamento","promocoes"]`, mutações que invalidam).
- `pages/agendamento/PromocoesPage.tsx`, no padrão de `ServicosPage` (Card de formulário no topo, lista abaixo, diff +
  `ConfirmarAlteracoesModal` ao editar, badge "Alterações não salvas", toasts):
  - `useRecurso("promocoes")`: sem o Premium ⇒ `RecursoTravado` + a lista com os botões desabilitados;
  - desconto: alternância "%"/"R$" + número; serviços: "Todos" ou chips dos serviços ativos; período: dois
    `<input type="date">`; dias: chips (`DIAS_ORDENADOS`, atalhos "Todos"/"Dias úteis"); faixa: interruptor
    "Só num horário" + dois `<input type="time">`;
  - validação pura em `lib/validarPromocao.ts` sobre o `PromocaoInput` (mensagens leigas) + spec;
  - descrição leiga de cada promoção em `lib/promocoes.ts` ("20% · Corte, Barba · 01/11–30/11 · ter e qua · 14:00–16:00").
- Aba "Promoções" (ícone `Tag`) no fim de `abasModulo` (no celular cai no "Mais"); rota dentro de `ExigeAssinatura`.
- `ReservaDetalheSheet`: item com `valorCheioCentavos` mostra "R$ 40,00 ~~R$ 50,00~~ · {promocaoNome}".
- `ClienteDetalheSheet` (área de clientes, A4): a reserva com `descontoCentavos > 0` mostra "com promoção".
- A página espera o `carregando` do `useRecurso` antes de decidir entre o formulário e o travado (A12). O
  `abasMobile.spec` é atualizado com a aba nova.

### agendar

- `slotsParaCalendario.ts`: mapa paralelo `promocaoPorInicio` (como o `fimPorInicio`, sem alargar tipos do motor).
- `AgendarPage`: grade com `detalhe` = "R$ 40 (de R$ 50)" nos horários em promoção; `adicionarItem(inicio)` congela no
  item o preço do horário (`promocao?.valorCentavos ?? valor com opções`) e o cheio; carrinho mostra o riscado.
- Resumo/confirmar: o total exibido depois do hold é `hold.valorTotalCentavos` (do servidor, campo novo), e cada item
  usa o `valorCentavos` devolvido; se diferir do carrinho, mostra o do servidor com a frase "O preço foi atualizado."
  (R-1). O pagamento já usa a oferta do servidor.
- Lista de serviços: selo "Promoção" quando `emPromocao`.
- `ReservaTokenPage`/Minhas reservas: seguem com o total (já é o pago).

### ui

- `HorarioSelecionavel.detalhe?: ReactNode` renderizado sob o rótulo, em texto pequeno (ReactNode para o cheio
  riscado — A9); quem não passa, igual a hoje.

## Mudanças no contrato (@aurea/contracts)

- `modules/agendamento/promocoes.ts` (novo, reexportado): `TipoDesconto`, `DescontoPromocao`, `PromocaoInput`,
  `Promocao` (saída: + `id`, `ativa`, `situacao`, `servicoIds`, `todosServicos`), `SituacaoPromocao`,
  `LIMITE_PROMOCOES`, `PISO_PRECO_PROMOCIONAL`, `InicioLocal` e as funções puras.
- `modules/agendamento/primitivos.ts` (novo, folha): `DiaSemana`, `HoraMinuto`, `DataISO` (A2).
- `modules/agendamento/index.ts`: `Slot.promocao?: { valorCentavos, valorCheioCentavos }` (opcional — o painel e o
  motor seguem sem); `ServicoPublico.emPromocao: boolean`; itens de reserva (painel: `valorCheioCentavos`,
  `promocaoNome`; público: `valorCheioCentavos`), todos anuláveis; `ReservaPainel.descontoCentavos`; `HoldCriado` com
  `itens[]` e `valorTotalCentavos` (A1/G3).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Modelos novos com `tenantId` + índice; escrita/leitura por `{ id, tenantId }`; `servicoIds` conferidos como do tenant na transação; vínculo lido com `where: { tenantId }`; leitura pública pelo tenant do slug (`withTenant`). | padrão `CriarBloqueioService.ts:25-49`; `tiposDoServicoSelect` (invariantes §1); `isolamento.spec.ts:70-80` |
| Entitlement | Router privado já com `portaoEntitlement` (`routes.ts:103-108`); escrita com `ensureRecurso("promocoes")` por rota (`recursos.gate.spec.ts` G1–G3 passa a enxergar rotas reais); leitura das vigentes só com `recursoLiberado` (gate da 0044 (b)); carve-out não concede (regra da 0039). | `ensureRecurso.ts`; `EntitlementsService.ts` `recursoLiberado` |
| Superfície pública endurecida | Nenhuma rota pública nova; `/slots`, `/servicos` e hold mantêm limitadores, zod e portão (`publicRoutes.ts:88, 132-155`). Exposição: só valores por slot e um booleano por serviço. Sem o Premium, respostas idênticas às de hoje (sem 402). O preço nunca vem do cliente (`CriarHoldInput` sem valor; teste). | `publicRoutes.ts`; invariantes §1 "Tipos do serviço" (preço nunca do cliente) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Preço do item congelado no hold e lido por todo o resto (confirmar, oferta, pagamento, reembolso, painel) | ✅ | `CriarHoldService.ts:292`; `OfertaPagamentoService.ts:66`; `IniciarPagamentoService.ts:594`; `montarReservaPainel.ts:46-51` |
| O hold tem `inicioMs` canônico e o `tz` do tenant por item | ✅ | `CriarHoldService.ts:94, 129, 153` |
| Reagendar no painel não recalcula preço (D4) | ✅ | `ReagendarItemService.ts:166-168, 194-197` |
| `CalcularSlotsService` é compartilhado (hold, painel, público) — anotar na rota pública, não no serviço | ✅ | `CriarHoldService.ts:184-192`; `ReagendarItemService.ts:160-170`; `routes.ts` ~270 |
| Helpers de fuso para o início local | ✅ | `motor/tempo.ts:25, 32, 92` |
| Portão de recurso e `recursoLiberado` existem | ✅ na `feat/0039` (não mergeada) | `ensureRecurso.ts`; `EntitlementsService.ts` — a branch sai dela |
| A grade do `@aurea/ui` não mostra texto extra | ✅ (por isso o `detalhe?`) | `packages/ui/src/grade-horarios.tsx:5-16, 62` |
| Stripe aceita a cobrança com o piso de R$ 1,00 | ✅ (mínimo BRL 0,50) | D1 |

## Arquivos por app (criar/alterar)

### contracts
- criar `src/modules/agendamento/promocoes.ts` + `promocoes.spec.ts`; alterar `src/modules/agendamento/index.ts`

### api
- `prisma/schema.prisma` + migration `*_0044_promocoes`
- criar `src/modules/agendamento/services/promocoes/{Listar,Criar,Atualizar,Alternar,Excluir}PromocaoService.ts`,
  `PromocoesVigentesService.ts`, `inicioLocal.ts` (instante → `InicioLocal` no fuso), `AnotarPrecoNosSlotsService.ts`
- alterar `routes.ts`, `publicRoutes.ts`, `services/publico/ListarServicosPublicoService.ts`,
  `services/reservas/CriarHoldService.ts`, `montarReservaPainel.ts`, `montarReservaPublica.ts`, `container.ts` se preciso
- testes: `promocoes.http.spec.ts` (CRUD, 402 sem Premium na escrita, GET com o básico, isolamento, teto, serviço de
  outro tenant), `promocoesPublico.http.spec.ts` (slots anotados, selo, hold com desconto, sem Premium ⇒ igual a hoje,
  preço no corpo ignorado/recusado, piso, sobreposição, faixa e fuso), `promocoes.gate.spec.ts`, casos em
  `isolamento.spec.ts` e `publico.exposicao.spec.ts`

### painel
- criar `lib/api/promocoes.ts`, `hooks/usePromocoes.ts`, `pages/agendamento/PromocoesPage.tsx`,
  `lib/validarPromocao.ts` + spec, `lib/promocoes.ts` + spec
- alterar `routes.tsx`, `components/AppLayout.tsx`, `components/ReservaDetalheSheet.tsx`

### agendar
- alterar `lib/slotsParaCalendario.ts` (+ spec), `pages/AgendarPage.tsx`, `lib/escolhas.ts` se o cálculo do item mudar

### ui
- alterar `packages/ui/src/grade-horarios.tsx` (+ `seletor-horario.tsx` se repassa o tipo)

### docs
- `invariantes.md` (§1 promoções; §2 primeiro uso do portão de recurso), `glossario.md` ("Promoção", "Preço cheio"),
  `context-map.md` (§2/§6), `deploy.md` (migration aditiva; ordem api → agendar/painel), `roadmap.md` (#212).

## Ordem de execução

contracts (regra + schemas + testes, build) → api (schema + migration, CRUD, vigentes, slots/servicos/hold,
montadores, gates, testes) → ui (detalhe) → painel → agendar → docs.

## Riscos / rollback

- Rollback: migration **aditiva** (tabelas novas, duas colunas nulas). Reverter o código deixa as colunas sem uso;
  reservas feitas com desconto continuam com o `valorCentavos` certo (é o que foi pago).
- Deploy: **api antes** do agendar/painel (agendar novo contra api velha só não vê promoção; painel novo contra api velha
  recebe 404 na tela Promoções).
- R-1 a R-4: ver a spec.

## Ajustes da validação (1ª rodada)

| Achado | Origem | Onde foi absorvido |
|---|---|---|
| A1 / G3 — o hold não devolve total | critique (alta) + guard (obrigatório) | `HoldCriado.itens`/`valorTotalCentavos`; desconto no `ItemResolvido` |
| G2 / A5 — gate não pega outro caminho nem prova o portão nas rotas | guard (obrigatório) + critique | gate (a)–(e) com lista fechada, grafo transitivo e fixtures; HTTP com Básico + promoção guardada |
| A2 — ciclo de import no contrato | critique | `primitivos.ts` (folha) |
| A3 — oráculo A-S5 e leitura sem Premium no `/slots` | critique | ordem: sem slot/sem vigente ⇒ devolve; só depois lê o serviço |
| A4 — área de clientes | critique | `descontoCentavos` + `ClienteDetalheSheet` |
| A6 / G5 — carrinho em vários dias; leitura larga | critique + guard | intervalo menor→maior dia; filtro por serviço; intervalo efetivo dos slots |
| G1 — posse antes dos vínculos no PUT | guard | `updateMany {id, tenantId}` primeiro |
| G4 — `InicioLocal` do instante, não da string | guard | hold e teste com `Z` × `-03:00` |
| G6 — critério do Básico | guard | T12: "Básico = Premium sem promoção" |
| G7 — releitura por tenant, sem cache | guard | `AnotarPrecoNosSlotsService` |
| A7 — construtor do hold nos testes | critique | T9 |
| A8 — FK do vínculo | critique | FK com cascade, como `ServicoTipo` |
| A9 — `detalhe` com riscado | critique | `ReactNode` |
| A10 — corrida no teto de 50 | critique | risco aceito |
| A11 — consulta a mais da assinatura | critique | risco aceito (R-3) |
| A12 — piscar do travado; `abasMobile.spec` | critique | espera o `carregando`; spec atualizada |
| RA-1 a RA-5 (guard) | guard | riscos aceitos na spec (R-5) |
