# Crítica adversarial — [0025] Tipos que complementam o serviço

- **Veredito:** **NO-GO**
- **Confiança:** alta
- **Data:** 2026-09-25
- **Método:** três leitores independentes (api, painel, agendar + contracts) com mandato de falsificar
  cada premissa e decisão, mais checagem direta no fonte. Os caminhos da api são relativos a
  `apps/api/src/modules/agendamento/`, salvo quando outro caminho aparece.

## Resumo

A tabela "Verificação de premissas" se sustenta: as 13 linhas conferem no fonte. As invariantes 1
e 2 estão garantidas: os três modelos têm `tenantId`, todo CRUD filtra por ele e as rotas novas
ficam no router que já aplica o entitlement.

O bloqueio está na **D3**. A regra "sem vínculo e sem ids, devolve vazio **sem consultar**" é
contraditória e tem duas leituras:

- **Não consultar quando não vêm ids.** O servidor deixa de conferir o **obrigatório** para
  quem omite `opcoes`. Isso quebra a C7 e a promessa de "obrigatoriedade no servidor" que a spec
  põe na invariante 3.
- **Consultar sempre.** Uma consulta extra ao `servicoTipo` quebra cinco arquivos de teste que o
  plano não lista.

A **D4** tem o mesmo buraco na consulta de horários. O ajuste é pequeno (achados 1 a 3), mas
precisa estar no plano antes de implementar.

## Achados

### 🔴 1 — A D3 não garante o obrigatório no servidor (C7 e invariante 3)

- **Evidência:**
  - `plan.md:152-153` diz "Sem nenhum vínculo e sem ids, devolve vazio **sem consultar**", e o
    caso de teste em `tasks.md:40` repete isso. Só dá para saber que não há vínculo depois de
    consultar.
  - Se a implementação curto-circuitar por "sem ids", um hold sem `opcoes` para um serviço com tipo
    obrigatório passa. `ItemHoldInput.opcoes` tem `.default([])`, então todo cliente antigo e todo
    chamador direto cai nesse caminho.
  - O próprio plano promete o contrário: em `plan.md:362-365`, uma aba antiga "recebe
    `OPCAO_OBRIGATORIA`". A spec também: em `spec.md:151`, "obrigatoriedade no servidor (C7)"
    aparece como validação forte da invariante 3.
  - Hoje o hold lê o serviço em `services/reservas/CriarHoldService.ts:103-106`, com
    `select { duracaoMin, valorCentavos }`, e o motor em
    `services/slots/CalcularSlotsService.ts:81-84`.
- **Ajuste:**
  - Ler os vínculos **no mesmo `servico.findFirst`** que o hold e o motor já fazem:
    `tipos: { where: { tenantId }, orderBy: { ordem }, select: { obrigatorio, ordem, tipo: { select: { id, tenantId, nome, multipla, opcoes: { where: { tenantId }, orderBy: { ordem }, select: … } } } } }`.
  - Chamar a função pura `resolverEscolhas(tenantId, servico.tipos ?? [], opcaoIds)` **sempre**,
    inclusive com `opcaoIds = []`.
  - Remover a frase "sem consultar" de D3 e de T-API-2.
  - Trocar o caso de teste por: "serviço sem vínculo e sem ids devolve vazio; serviço com
    obrigatório e sem ids dá `OPCAO_OBRIGATORIA`".
- **Ganhos do ajuste:**
  - não há consulta extra, e some a leitura dupla que a D5 aceita (`plan.md:186-187`);
  - não é preciso injetar um `ResolverEscolhasService` (ver achado 2);
  - os fakes atuais, que devolvem o serviço sem `tipos`, continuam valendo como "sem vínculo".

### 🟡 2 — Injeção do resolvedor e testes que quebram sem estar no plano

- **Evidência:** o plano não diz como o `ResolverEscolhasService` chega ao motor e ao hold. Há dois
  caminhos, e os dois quebram testes:
  - **Dependência nova no construtor.** Quebra o typecheck nas chamadas posicionais de
    `slots.spec.ts:27-34` (seis argumentos) e `hold.spec.ts:51-53`
    (`new CriarHoldService(prisma, config, calcular, relogio, store)`).
  - **Nova chamada a `prisma.servicoTipo.findMany`.** Os fakes sem esse delegate dão
    `TypeError`, que vira `500`:
    - `hold.spec.ts:41-49` (o `prismaFake` só tem `servico` e `reserva`);
    - `slots.spec.ts:47+`;
    - `slots.http.spec.ts:17-29` (o teste de 200 em `:99-128`);
    - `superficie.http.spec.ts:22-35`: o teste de sanidade em `:108-113`, e "hold com instante
      extremo → 400" em `:156-166`, que passaria a dar 500.
  - **Um `mapServico` que faça `s.tipos.map`.** Quebra em `isolamento.spec.ts:20-22`, onde o
    `servico.create` devolve `{ id: "s1" }`. O `mapServico` nem é necessário: o select
    `tipos: { select: { tipoId, obrigatorio } }` já tem a forma do contrato (`services/selects.ts:46-55`).
- **Ajuste:**
  - Com o achado 1 resolvido, a maior parte some.
  - Listar no plano ("Testes") `slots.http.spec.ts`, `superficie.http.spec.ts` e
    `isolamento.spec.ts`.
  - Tirar o `mapServico`, ou torná-lo tolerante a `tipos` ausente.
  - `ItemEntrada` (`CriarHoldService.ts:14-18`) ganha `opcoes?: string[]`.

### 🟡 3 — A consulta de horários pode ignorar a escolha em silêncio (D4, C5/C7)

- **Evidência:**
  - As duas rotas chamam o motor com spread: `routes.ts:208-211` e `publicRoutes.ts:121-124`, os
    dois com `execute({ tenantId, ...q })`. Se o campo do contrato é `opcoes` e o da `Entrada` é
    `opcaoIds`, o spread entrega `opcoes`, que o motor ignora. O TS não acusa propriedade excedente
    que vem de spread. É o caso da rota privada, onde a D4 diz "também aceita `opcoes`" sem mandar
    passar explicitamente.
  - Na pública, `opcaoIds: q.opcoes` é `undefined` quando o cliente não manda o campo. Se o motor
    só resolver quando `opcaoIds` vier definido, `/slots` devolve horários com a duração **base**
    para um serviço com tipo obrigatório, sem `400`. A C7 (`spec.md:82`) pede a recusa também na
    consulta de horários.
  - A prévia privada **não tem consumidor**. O painel não chama `/slots` (`PreviaCalendario.tsx`
    projeta localmente; o único consumo é `horariosReagendar`, em `apps/painel/src/lib/api/agendamento.ts:163-174`).
    E a spec tira a prévia do escopo (`spec.md:126-127`).
- **Ajuste:**
  - No motor, quando `duracaoMin` (reagendamento) não vem, resolver **sempre** com
    `opcaoIds ?? []`.
  - Nas duas rotas, passar `opcaoIds: q.opcoes` de forma explícita, em vez de confiar no spread.
  - Tirar da D4 a menção à prévia privada, ou manter e testar.

### 🟡 4 — A oferta e a checagem divergem acima de 720 min (D4 × D5)

- **Evidência:**
  - O teto `OPCOES_EXCEDEM_LIMITE` só existe no hold (`plan.md:180-181`). O motor aceitaria
    `duracaoMin + acrescimoMin` acima de `MAX_DURACAO_MIN` e ofereceria slots que o hold recusa
    com `422`.
  - Um serviço de 720 min com opções de +480 dá 1.200 min.
  - Oferta e revalidação deixam de ser "a mesma conta" (R1, `spec.md:216-219`).
- **Ajuste:** aplicar o mesmo teto de duração no motor (lançar `422 OPCOES_EXCEDEM_LIMITE`), dentro
  da mesma função que soma os acréscimos, e usá-la nos dois lugares.

### 🟡 5 — A D2 descreve um ciclo e um consumidor que não existem

- **Evidência:**
  - `plan.md:284-285` diz "O `tipos.ts` importa `MAX_VALOR_CENTAVOS` de `index.ts`". É
    exatamente o ciclo que `packages/contracts/src/modules/agendamento/index.ts:906-911` proíbe, e
    contradiz a D2 (`plan.md:80`) e a T-C1.
  - O arranjo correto é:
    - `limites.ts` importa só o `zod`, ou nada;
    - `tipos.ts` importa de `limites.ts` e de `../../texto.js` (`texto.ts` só importa o `zod`);
    - `index.ts` importa e reexporta os dois.
  - Esse arranjo não tem ciclo. O `index.ts` já usa as quatro constantes no `ServicoInput`
    (`index.ts:65-80`).
  - `plan.md:118-119` diz que o `agendar` usa `ConsultarSlotsQuery` como tipo. **Refutado.** O
    `consultarSlots` tem tipo inline (`apps/agendar/src/lib/api/agendamento.ts:68-77`) e passa
    `params: q` sem parse. A única ligação com o schema é o `.parse` nas duas rotas da api. A
    diferença de tipo de entrada e saída do `transform` não quebra ninguém.
- **Ajuste:** reescrever o parágrafo "Mudanças no contrato" com o arranjo acima. No agendar, o
  tipo inline ganha `opcoes?: string`.

### 🟡 6 — Lacunas da D10 no `agendar` (C4, C6, R2)

- **Evidência:**
  1. **Zerar o rascunho de opções.** Não basta zerar em `adicionarOutro`. Também é preciso zerar em
     `adicionarItem` (`AgendarPage.tsx:148-153`) e no clique em outro serviço (`:353-357`). Senão,
     as opções de um serviço vazam para o próximo e o hold dá `OPCAO_INVALIDA`.
  2. **Linha do carrinho.** Ela mostra `item.servico.duracaoMin` e `valorCentavos` crus
     (`:466`, `:471`). A C6 exige o valor e a duração **do item com acréscimos**, e a D10 só fala
     dos totais (`:133-134`).
  3. **Título de compartilhar.** `ReservaTokenPage.tsx:121` também usa `servico.nome` e não está
     no plano. A D10 cita só a linha do item (`:101`) e o `resumoItens` (`:73-79`).
  4. **Erro de opção nos horários.** 4xx é erro permanente (`lib/retry.ts:82`). Um `OPCAO_*` na
     consulta de horários cai no `ErroBusca`, e o "Tentar novamente" repete a mesma falha. O R2
     promete "pede para refazer a escolha", mas nada leva de volta ao passo `opcoes` nem invalida
     `["servicos", slug]`.
  5. **Gate de submissões.** O G1 do `submissoes.gate.spec.ts` (linhas 60-68) reprova `.delete(`
     fora de `lib/api/`. Um `Set.prototype.delete` em `lib/escolhas.ts` ou no `AgendarPage`
     derruba o gate.
  6. **Tipo do hold.** `criarHold(input: CriarHoldInput)` (`agendamento.ts:79-81`) e
     `useCriarHold` (`hooks/useAgendamento.ts:56-59`) usam `z.infer`. Com `.default([])`,
     `opcoes` fica obrigatório no tipo. Precedente de uso de `z.input`: `consumidor.ts:132`.
- **Ajuste:**
  - Acrescentar à D10 e à T-A3 os pontos 1 a 4.
  - Usar `filter` em vez de `Set.delete`.
  - Tipar o parâmetro do hold com `z.input<typeof CriarHoldInput>`, ou declarar que todo item
    manda `opcoes`.

### 🟡 7 — Lacunas da D9 no painel (C1, C2, C3, C11)

- **Evidência:**
  1. **Assinatura do `useConfirm`.** `useConfirm({ perigo: true })` (`plan.md:235`) não existe.
     O `useConfirm()` não recebe argumento e devolve `confirmar({ titulo, mensagem, perigo })`
     (`packages/ui/src/confirm.tsx:12-19,82`; uso em `ReservaDetalheSheet.tsx:27,44-50`).
  2. **Card do serviço.** Ele é uma linha só, `flex items-center justify-between`
     (`ServicosPage.tsx:249`). O `TiposDoServico` dentro dele exige reestruturar o card, e o plano
     não fala disso.
  3. **Diff de tipo.** O `ConfirmarAlteracoesModal` recebe uma lista plana
     `Mudanca { rotulo, de, para }` (`ConfirmarAlteracoesModal.tsx:3-12`). O diff de um tipo, com
     opções adicionadas, removidas ou alteradas, precisa de um `diffTipo` que achate isso, e o
     plano não descreve o formato. Merece uma função pura com spec, no molde de `diffServico`.
  4. **Estado velho no `TiposDoServico`.** O molde `ServicosDoProfissional` inicializa
     `useState(profissional.servicoIds)` uma vez só (`ProfissionaisPage.tsx:183`). Quando um tipo
     é excluído, a cascade remove o vínculo e `servicos` revalida, mas o estado local mantém o
     `tipoId` morto. O "alterado" fica verdadeiro, e salvar dá `400 TIPO_INVALIDO`.
  5. **Lugares que a C11 não cita.** Mostram o item sem a escolha:
     `ConflitosExpedienteSheet.tsx:69,142` (`AgendamentoAfetado.reserva` é `ReservaPainel`, então
     `escolhas` estará disponível), `ReagendarPicker.tsx:118` (confirmação do reagendamento) e
     `AgendaPage.tsx:131` (bloco compacto). Decidir de forma explícita.
  6. **Gates do painel.**
     - `sessao.gate.spec.ts` recusa `invalidateQueries()` sem filtro. O `useTipos` precisa
       invalidar com `queryKey`.
     - `estabelecimento.gate.spec.ts:46-52` exige o texto exato
       `mensagensDaReserva(reserva, estabelecimento?.nome)` em `ReservaDetalheSheet.tsx`. A troca
       fica dentro de `mensagensWhatsApp.ts:48` (`primeiro.escolhas` já vem na `reserva`), sem
       mudar a assinatura.
- **Ajuste:**
  - Corrigir a chamada do `useConfirm`.
  - Acrescentar `lib/diffTipo.ts` com spec.
  - Filtrar o estado local pelos tipos existentes, ou usar `key` pelo conteúdo dos vínculos.
  - Registrar as decisões do item 5 e as duas restrições de gate na T-P1 e na T-P5.

### 🟡 8 — A spec e o plano divergem no código de erro do vínculo

- **Evidência:** a spec (`spec.md:134-135`) diz que, se a contagem não bater, "a resposta é
  `404`". O plano (`plan.md:211`) e a T-API-4 (`tasks.md:64`) dizem `400 TIPO_INVALIDO`.
- **Ajuste:** ficar com `400 TIPO_INVALIDO`, que segue o precedente de
  `DefinirServicosDoProfissionalService.ts:43-48`, e corrigir a spec.
- **Atenção:** o `deleteMany` desse precedente (`:53`) **não** filtra `tenantId`. O plano faz certo
  em usar `{ servicoId, tenantId }`, e não deve copiar essa linha.

### ⚪ 9 — Nome ao vivo com escolha congelada

- **Evidência:** o nome do serviço no item é relido ao vivo
  (`services/reservas/montarReservaPublica.ts:28-31`, `montarReservaPainel.ts:27-30,42`). Se o
  lojista renomear "Pintar o cabelo" para "Coloração", uma reserva antiga mostra
  "Coloração (Cor: Loiro)", misturando as duas épocas.
- **Ajuste:** a C9 só promete congelar as escolhas. Registrar o comportamento na spec, ou num item
  de roadmap.

### ⚪ 10 — Filtro por tenant no `tipo` aninhado da listagem pública

- **Evidência:** em `ServicoTipo`, `tipo` é relação to-one e não aceita `where` no select. O
  `tenantId` só filtra em `tipos` (lista) e `opcoes` (lista). O plano (`plan.md:215-217`) está
  certo nesse ponto, mas a asserção do `publico.exposicao.spec.ts` deve travar os dois `where`
  aninhados, e não um no `tipo`.
- **Ajuste:** de defesa em profundidade, selecionar `tipo.tenantId` e descartar no código o que
  divergir, como a função pura faz. A alternativa é deixar escrito que o vínculo com `tenantId`
  basta.

### ⚪ 11 — Imprecisões de documentação

- `plan.md:64-66` diz que "as FKs com cascade são novidade" e que só `ProfissionalServico` e
  `ReservaServico` têm relação. Também têm `DisponibilidadeSemanal → Profissional`
  (`prisma/schema.prisma:220`) e `SessaoConsumidor → Consumidor` (`:397`).
- `ListarImpactoExpedienteService.ts:59` também passa por `montarReservaPainel` e recebe
  `escolhas` sozinho, via `include: { itens: true }`, como os demais chamadores. Vale citar como
  coberto.
- `plan.md:198-200` deixa "o HTML escapa… (a checar)". **Checado:** o `escapar`
  (`services/notificacoes/RenderizarNotificacaoService.ts:207`) já é aplicado ao nome do serviço
  (`:164`). Basta trocar o valor em `:83` (texto) e em `:126` (dado do HTML).

### ⚪ 12 — Ordem de deploy e tolerância no cliente

- **Evidência:** nem o painel nem o agendar fazem parse das respostas: são genéricos do axios em
  `apps/painel/src/lib/api/agendamento.ts:38-45` e `return data` no agendar.
- **Risco:** se o front sair antes da api, `item.escolhas` e `servico.tipos` chegam `undefined`.
- **Ajuste:**
  - `descreverServicoComEscolhas` e os componentes tratam `?? []`.
  - `lerEscolhas(undefined)` devolve `[]`, o que também protege os fixtures da api sem a coluna
    (`notificacoes.spec.ts`, `reagendarItem.spec.ts`).
  - O `publico.exposicao.spec.ts:106` faz `toEqual` exato do item e **vai** quebrar. Já está
    listado.

## Verificações que passaram

- **Motor:** o serviço é carregado (`CalcularSlotsService.ts:81-87`) **antes** do curto-circuito do
  par inativo (`:102-108`), então encaixar a resolução entre os dois é possível, como a D4 quer.
- **Slot:** o `fim` do slot sai de `gerarSlots.ts:57-58,86-92` com a duração passada, e o `fimPorInicio` do agendar
  (`AgendarPage.tsx:140`) herda a duração estendida.
- **Revalidação no hold:** compara só o início (`CriarHoldService.ts:153-156`). Por isso passar
  `opcaoIds` ao motor na revalidação é **obrigatório**, e a D5 faz isso.
- **`excluirReservaServicoId`:** só filtra a ocupação (`ReservasOcupadasProvider.ts:69`) e combina
  sem conflito com `duracaoMin` congelada.
- **Ordem da resolução no hold (D5):** fica no laço de itens (`CriarHoldService.ts:95-123`), antes
  do conflito do carrinho (`:130-142`), do motor, das travas (`SET NX`, `:162-177`) e do contador
  por IP. A T-API-6 ("antes de qualquer lock") é coerente.
- **R4/D6:** confirmado em `ReagendarItemService.ts:72` × `:97-104` e
  `HorariosReagendamentoService.ts:31-34,39-46` (o select precisa ganhar `duracaoMin`).
- **`ReagendarPicker`:** já filtra com `item.servico.duracaoMin` (`ReagendarPicker.tsx:77,82`), que
  é o snapshot (`montarReservaPainel.ts:43-44`). A D6 alinha servidor e cliente e não cria efeito
  colateral.
- **Montadores:** todo chamador usa `include: { itens: true }`, e a coluna `escolhas` chega sem
  mudar select: token, cancelamentos, confirmação, painel, reagendar, e-mail e impacto de
  expediente.
- **Prisma e Postgres:** Prisma 5.22 com Postgres 16 suporta `updateMany` com `where` composto,
  `$transaction` em array, `createMany` e `where`/`orderBy` em select aninhado de relação lista.
  `ADD COLUMN … NOT NULL DEFAULT '[]'` só mexe em metadado. Não há campo nem modelo chamado
  `tipos`, `Tipo`, `OpcaoTipo` ou `ServicoTipo`. Já existe coluna `Json` no schema
  (`schema.prisma:275`).
- **`.strict()`:** nenhum parse estrito de `Servico`, `ServicoPublico`, `ItemReservaPublica` ou
  `ItemReservaPainel` na api, no painel ou no agendar. `ItemHoldInput` e `CriarHoldInput` não são
  `.strict()`.
- **Entitlement:** `routes.ts:82-86` aplica os três middlewares no router inteiro. As rotas
  públicas `/servicos`, `/slots` e `/reservas/hold` seguem com `comEntitlement`
  (`publicRoutes.ts:102,120,129-131`).
- **"Minhas reservas":** fora de escopo e coerente. `ReservaResumida` não muda, e o agendar não tem
  reagendamento pelo token, então o R4 só toca a api e o painel.
- **Roadmap:** numerar a partir do **120** está certo (o último é o #119, na seção AA). A próxima
  seção é a **AB**.

## Invariantes

| Invariante | Situação |
|---|---|
| Isolamento por tenant | ✅ Modelos com `tenantId` e índice. CRUD, vínculo e edição de opção filtram por tenant. A resolução confere de novo o tenant na função pura. |
| Entitlement | ✅ Rotas novas no router privado com `ensureEntitlement`. Nenhuma rota pública nova. |
| Superfície pública endurecida | ⚠️ Ids com teto, preço e duração só no servidor, rate-limit e honeypot inalterados, exposição mínima travada por teste. **Mas** o obrigatório no servidor não está garantido (achados 1 e 3), e a oferta passa do teto que o hold impõe (achado 4). |

## Para virar GO

1. Aplicar os ajustes dos achados 1, 3 e 4 em D3, D4, D5, T-API-2, T-API-5 e T-API-6.
2. Listar os testes do achado 2.
3. Incorporar os achados 5 a 8 ao plano e às tasks.
4. Os achados ⚪ são opcionais, mas baratos.

## Revalidação (pós-ajuste)

- **Veredito:** **GO com ajustes**
- **Confiança:** alta
- **Data:** 2026-09-25
- **Método:** releitura adversarial do `spec.md`, do `plan.md` e do `tasks.md` ajustados, sem
  confiar no autor. Cada afirmação nova foi conferida no fonte de `staging` e nos tipos gerados do
  Prisma 5.22.0 (`node_modules/.pnpm/@prisma+client@5.22.0_prisma@5.22.0/node_modules/.prisma/client/index.d.ts`).

### Checagens pedidas

- **`tipos: { where: { tenantId, tipo: { tenantId } } }` é válido no Prisma 5.22?** Sim. O filtro
  de relação to-one é `XOR<XRelationFilter, XWhereInput>`. Um exemplo já gerado é
  `ProfissionalServicoWhereInput.servico` (`index.d.ts:27852`), então `tipo: { tenantId }` entra
  como `TipoWhereInput` direto. O `where` fica na lista `tipos`, e não no to-one, o que está correto.
- **`tiposDoServicoSelect(tenantId)` no select do `findFirst` do motor e do hold.** Funciona. O
  `satisfies` preserva os literais (`"asc"`, `true`), e o `findFirst` infere `tipos` no retorno. Há
  um porém: a assinatura de `resolverEscolhas` (`plan.md:164`) exige `valorCentavos`, e o select do
  motor não o traz hoje (`CalcularSlotsService.ts:83`). A D4 (`plan.md:195`) não manda acrescentar.
  O typecheck acusa, então não é silencioso. Ver P2.
- **`resolverEscolhas` roda sempre, inclusive sem `opcoes`?**
  - No motor, sim: `plan.md:198-201` usa `opcoes ?? []`, e `tasks.md:77` testa.
  - No hold, a intenção é a mesma (`plan.md:228`, `tasks.md:88`), mas o texto chama com
    `it.opcoes`. Hoje `ItemEntrada` (`CriarHoldService.ts:14-18`) não tem o campo, e os testes
    diretos (`hold.spec.ts:66,82,91`) chamam sem ele. O tipo precisa ser `opcoes?: string[]`, e a
    chamada precisa usar `it.opcoes ?? []`. O `default([])` do zod só cobre a rota. Ver P3.
- **A resolução no motor depois do curto-circuito do par inativo é coerente com o hold?** Sim, para
  o resultado. O hold resolve antes do motor e lança primeiro, e o motor chega à mesma duração
  pela mesma função pura. Em serviço inativo, os dois falham fechado, embora com códigos
  diferentes: o hold dá `400 OPCAO_*` ou `409 SLOT_INDISPONIVEL`, e o `/slots` dá `dias: []`.
  - **Resíduo:** o hold resolve **antes** de saber se o serviço está ativo, porque o `findFirst`
    dele não filtra `ativo` (`CriarHoldService.ts:103-106`). O oráculo que a A-S5 fechou no
    `/slots` continua aberto no hold: `400` para opção não vinculada, `409` para opção vinculada.
    É opcional, como já era no guard.
  - **TOCTOU entre as duas leituras:** o catálogo pode mudar entre a leitura do hold e a do motor.
    A classe é a mesma de hoje com `servico.duracaoMin`, e é aceitável.

### Achado → status

| # | Achado | Status | Evidência |
|---|---|---|---|
| 1 | D3 não garante o obrigatório | **resolvido** | `plan.md:128-187`: fragmento no `findFirst`, função pura "chamada sempre", regra 4 vale com ids vazios; `tasks.md:41,77,88`; `spec.md:72,91-92` |
| 2 | Injeção e testes que quebram | **resolvido**, com uma lacuna (P3) | Não há serviço injetado nem consulta nova (`plan.md:132`). Os testes estão listados em `plan.md:442-450` e `tasks.md:83,94`. O `mapServico` tolera `?? []` (`plan.md:269-272`), e isso vale: `isolamento.spec.ts:20-33` só confere o `data`. Falta dizer que `ItemEntrada.opcoes` é opcional (P3) e que os fakes do motor precisam de `valorCentavos` (P2). |
| 3 | `/slots` ignora a escolha | **resolvido** | O campo agora se chama `opcoes` nos dois lados (`plan.md:194`). As duas rotas montam a chamada campo a campo (`plan.md:211-218`), o motor usa `opcoes ?? []` e a prévia privada ficou justificada (`plan.md:220-221`). |
| 4 | Teto de 720 min só no hold | **resolvido** | A regra 5 fica na função pura usada pelo motor e pelo hold (`plan.md:179-182`); teste em `tasks.md:49`. |
| 5 | Ciclo `tipos.ts` ↔ `index.ts`; `ConsultarSlotsQuery` no agendar | **resolvido** | `plan.md:383-392` (`limites.ts` → `tipos.ts` → `index.ts`; conferido: `texto.ts` só importa `zod`); `plan.md:120-122` |
| 6 | Lacunas do agendar | **resolvido**, com uma lacuna (P4) | 6.1 em `plan.md:344-345`; 6.2 em `:350-352`; 6.3 em `:369`; 6.5 em `:330-331`; 6.6 em `:123-124,362`. Sobre 6.4 (`:354-358`), o "Escolher de novo" zera o rascunho, mas **não** revalida `["servicos", slug]`. Ver P4. |
| 7 | Lacunas do painel | **resolvido** | 7.1 em `plan.md:300-302`; 7.2 em `:312-314`; 7.3 em `:294-297` (`diffTipo` dentro de `validarTipo.ts`, com spec); 7.4 em `:309-311`; 7.5 em `:315-321` e `spec.md:108-109`; 7.6 em `:284,322-325` |
| 8 | `404` × `400 TIPO_INVALIDO` | **resolvido** | `spec.md:139-140`; `plan.md:265` com `deleteMany({ servicoId, tenantId })` |
| 9 | Épocas misturadas | **aceito** | `plan.md:253-255`; resíduo no roadmap em `plan.md:483` e `tasks.md:195` |
| 10 | `tenantId` no `tipo` da listagem pública | **resolvido** | `where: { tenantId, tipo: { tenantId } }` na lista (`plan.md:140,273-278`), válido no Prisma 5.22 (ver acima); trava em `tasks.md:106-107` |
| 11 | Imprecisões de documentação | **parcial** | O escape do HTML foi incorporado (`plan.md:249-251`). Continua errado `plan.md:64-66` ("só `ProfissionalServico` e `ReservaServico` têm relação"): existe `DisponibilidadeSemanal → Profissional` com cascade (`schema.prisma:220`). O `ListarImpactoExpedienteService` segue sem citação, mas é coberto pelo montador. Ver P6. |
| 12 | Ordem de deploy e tolerância | **resolvido**, com uma nota (P5) | `plan.md:373-375,479` |

### Pendências (para o GO pleno; nenhuma bloqueia)

- **P1 (🟡, regressão nova da A-S2):** `plan.md:204-205` valida `d <= MAX_DURACAO_MIN` no modo
  `duracaoMin` e falha com `500`.
  - Antes da 0021 a duração não tinha teto (`duracaoMin: z.number().int().positive()` no pai de
    `0b1399a`). Um item legado acima de 720 min passaria a dar `500` ao reagendar e ao listar
    horários de reagendamento, e hoje isso funciona.
  - O próprio plano protege o legado de 1 a 4 min (`:206-207`), mas não esse.
  - **Ajuste:** manter só `Number.isInteger(d) && d >= 1`, que é o que o guard pediu. O
    `gerarSlots` já devolve vazio quando a duração não cabe (`gerarSlots.ts:85`). Corrigir também
    `tasks.md:79`.
- **P2 (⚪):** a D4 (`plan.md:195`) deve dizer que o select do motor ganha `valorCentavos`, que a
  assinatura de `resolverEscolhas` exige (`plan.md:164`). Os fakes do motor (`slots.spec.ts`,
  `slots.http.spec.ts:106-111` e `superficie.http.spec.ts:83`) ganham `valorCentavos` além de
  `tipos: []`. Sem isso, a soma dá `NaN`, e uma checagem de teto escrita no estilo da 0021
  (`!(v <= MAX)`) derruba os testes com `422`.
- **P3 (⚪):** `plan.md:228` e T-API-6: `ItemEntrada` ganha `opcoes?: string[]`, e a chamada fica
  `resolverEscolhas(tenantId, servico, it.opcoes ?? [])`. O typecheck inclui os specs
  (`tsconfig.json` com `include: ["src"]`), e `hold.spec.ts` chama sem o campo.
- **P4 (🟡):** `plan.md:354-356` e `tasks.md:180-181`.
  - `OPCAO_*` só acontece quando o catálogo mudou.
  - Nesse caso, "Escolher de novo" precisa também chamar
    `invalidateQueries({ queryKey: ["servicos", slug] })`. O `useServicos`
    (`apps/agendar/src/hooks/useAgendamento.ts:27-32`) continua montado e não refaz a busca ao
    trocar de passo. Com os tipos velhos em cache, o consumidor escolhe de novo a mesma opção
    inválida e fica em laço.
  - O mesmo vale para o `OPCAO_*` no `finalizar`.
- **P5 (⚪):** `plan.md:479` diz "api primeiro, depois os fronts". Falta dizer que o **agendar sai
  junto ou antes do painel**. Se o painel sair antes, um lojista pode marcar um tipo obrigatório
  enquanto o agendar público ainda está velho. Aí o serviço fica impossível de reservar:
  `OPCAO_OBRIGATORIA` em `/slots` e no hold, e o front velho não tem o passo de opções.
- **P6 (⚪):** corrigir a frase de `plan.md:64-66` (achado 11).
- **P7 (⚪):** em `plan.md:267-268`, o `updateMany` não lança `P2025`. Numa corrida com a
  exclusão, a transação pode terminar sem erro com `count: 0`, quando não há opção nova para criar.
  A releitura do tipo depois da transação precisa tratar `null` como `404 TIPO_NOT_FOUND`, e não
  como `500`.

### Invariantes

| Invariante | Situação |
|---|---|
| Isolamento por tenant | ✅ Os vínculos do hold, do motor e da vitrine vêm com `where: { tenantId, tipo: { tenantId } }`, e a função pura confere de novo. |
| Entitlement | ✅ Sem mudança desde a crítica. |
| Superfície pública endurecida | ✅ O obrigatório vale no servidor sempre, o teto é igual na oferta e no hold, a chamada ao motor é campo a campo e o `duracaoMin` é só interno. Resíduo opcional: o oráculo de serviço inativo pelo hold. |

## Acréscimo — observação por opção (C12–C16)

> Validação adversarial feita em 2026-09-25, só sobre o acréscimo:
> - C12–C16 em `spec.md:118-143`;
> - a D11 em `plan.md:381-436`;
> - as tarefas T-O1..T-O5 em `tasks.md:200-220`.
>
> A conferência foi contra o código da branch `feat/0025-…`, que já está implementada.
> **Veredito: GO com ajustes** (confiança **alta**). Nenhuma premissa ❌. Os ajustes abaixo são de
> dois tipos: arquivos que a D11 não nomeia e dois pontos de desenho que ela precisa fixar antes do
> código.

### Premissas conferidas

| Premissa da D11 | Situação | Evidência |
|---|---|---|
| O motor chama `resolverEscolhas` sem 4º argumento | ✅ | `CalcularSlotsService.ts:151` (3 args) |
| O hold passa pelo mesmo `resolverEscolhas` | ✅ | `CriarHoldService.ts:122` |
| O reagendamento não recalcula a escolha e preserva o texto | ✅ | `ReagendarItemService.ts:105` usa a duração congelada |
| O e-mail usa o helper nos dois ramos (texto e HTML) | ✅ | `RenderizarNotificacaoService.ts:90` e `:134` |
| "Minhas reservas" (0024) não mostra escolha | ✅ | `ReservaResumida` `.strict()` só com nomes (`consumidor.ts:139-154`; `ListarMinhasReservasService.ts:140`) |
| `EscolhasGravadas` descarta chave desconhecida | ✅, e por isso o campo TEM de entrar lá | `tipos.ts:192-206`, `z.object` sem `.passthrough()` |
| `tiposDoServicoSelect` é a única leitura das opções | ❌ parcial | o painel lê por `tipoSelect` + `mapTipo` (`tipoSelect.ts:8-38`). Ver A-1 |

### Achados

**A-1 (🟡 médio): o painel lê as opções por outro select, que a D11 não cita.**
- `plan.md:416` só põe `observacao` em `tiposDoServicoSelect`. A saída `Tipo` do painel vem de
  `tipoSelect` + `mapTipo`, com os campos escritos à mão (`apps/api/.../tipos/tipoSelect.ts:16` e
  `:31-36`).
- Sem o campo ali, `formDoTipo` (`apps/painel/src/lib/validarTipo.ts:43`) carrega toda opção como
  `desligada`, que também é o default de `OpcaoTipoInput.observacao`. **Salvar um tipo por
  qualquer motivo, até para renomear, desliga a observação de todas as opções**, e ninguém é
  avisado.
- A vitrine tem o mesmo problema. `ListarServicosPublicoService.ts:47-52` monta o objeto campo a
  campo, então pôr o campo no select não o expõe na resposta.
- **Ajuste:**
  - D11 e T-O2 nomeiam:
    - `tipoSelect` e `mapTipo`;
    - `VinculoLido` (`selectTiposDoServico.ts:47-60`);
    - o map de `ListarServicosPublicoService`;
    - a escrita em `CriarTipoService` e `AtualizarTipoService`.
  - T-O3 nomeia `formDoTipo`, `paraTipoInput` e `OpcaoForm` (`validarTipo.ts:19,43,57`) e ganha o
    teste "editar o nome preserva o modo".

**A-2 (🟡 médio): "ausente = não roda" deixa a checagem aberta por padrão, o mesmo desenho do S1.**
- Em `plan.md:405-407`, a regra da obrigatória só roda quando `observacoes !== undefined`. No
  hold, a garantia é o default `[]` do zod.
- Só que `ItemEntrada.opcoes` já é opcional no service (`CriarHoldService.ts:21`), e a P3 da
  crítica anterior fez os specs chamarem o service sem esse campo. Se `observacoes?` seguir o mesmo
  molde, uma chamada do service sem o campo (um spec ou uma chamada interna futura) grava uma opção
  de observação obrigatória **sem** texto.
- **Ajuste:** deixar a intenção explícita em vez de deduzi-la de um `undefined`.
  - O hold chama `resolverEscolhas(..., it.observacoes ?? [])`, então o argumento sempre existe.
  - O motor desliga a regra com um marcador explícito (ex.: `{ conferirObservacao: false }`) ou
    com `null`.
  - T-O2 ganha o caso "service chamado sem `observacoes` recusa a obrigatória".

**A-3 (🟡 médio): o agendar não sabe reagir aos códigos novos.**
- `plan.md:436` só acrescenta as mensagens em `format.ts`. O "Escolher de novo" depende de
  `CODIGOS_DE_OPCAO` (`apps/agendar/src/lib/escolhas.ts:91`), usado em `AgendarPage.tsx:116` e
  `:226`.
- Cenário:
  1. O cliente já tem um item no carrinho.
  2. O lojista muda "Colorido" de desligada para obrigatória, ou o contrário.
  3. O hold devolve `OBSERVACAO_OBRIGATORIA` ou `OBSERVACAO_INVALIDA`.
  4. A tela mostra um toast e não reabre o passo de opções. O carrinho fica travado.
- **Ajuste:** incluir `OBSERVACAO_*` em `ehErroDeOpcao`, junto com o `invalidateQueries` da P4
  anterior, ou criar uma função irmã que reabra o passo de opções daquele item. Teste em
  `escolhas.spec.ts`.

**A-4 (⚪ baixo): a leitura tolerante é tudo-ou-nada.**
- `lerEscolhas` (`tipos.ts:213-216`) devolve `[]` se QUALQUER campo falhar. Com `observacao`
  validada por `textoExibivel` dentro de `EscolhasGravadas`, uma observação inválida apaga a
  escolha inteira da reserva, e "Cor: Colorido" some do painel. Isso acontece com um JSON editado à
  mão ou com um teto futuro menor.
- **Ajuste:** `observacao: textoExibivel(1, MAX_OBSERVACAO).optional().catch(undefined)`. Assim
  só a observação cai.

**A-5 (⚪ baixo): espaço em branco e caractere proibido chegam como 400 genérico.**
- `observacoesDoItem` só manda "texto não vazio" (`plan.md:434`), mas o schema apara o texto antes
  do `min(1)`. "   " numa observação opcional vira um `400` de validação, sem código de negócio.
  Colar um TAB ou um caractere invisível dá o mesmo resultado.
- **Ajuste:** `faltaObservacao` e `observacoesDoItem` usam `trim()`. O campo valida no front com o
  MESMO `textoExibivel` do contrato e mostra a mensagem logo abaixo.

**A-6 (⚪ baixo): texto livre dentro de um formato estruturado.**
- "Cor: Colorido — azul); Pagamento: Pix antecipado (" cabe numa linha e forja um tipo a mais no
  painel. A vírgula e o ponto e vírgula também se confundem com os separadores de opção.
- **Ajuste (escolher um):**
  - aceitar e registrar;
  - ou, no detalhe e no reagendamento do painel, mostrar a observação numa linha própria abaixo do
    serviço, e deixar o `comObservacao` só para os textos corridos.

**A-7 (⚪ baixo): tamanho na tela e no `wa.me`.** Ver G-2 no guard.
- Até 20 × 200 caracteres por item estouram o `LIMITE_TEXTO_WHATSAPP = 1000`
  (`packages/ui/src/whatsapp.ts:20,48`).
- Também estouram a célula da agenda (`AgendaPage.tsx:132`), que precisa de corte visual
  (`line-clamp` ou `truncate`).

**A-8 (⚪ baixo): tasks↔plano.**
- T-O2 não lista `tipoSelect`, o map da vitrine, `CriarTipoService` e `AtualizarTipoService` (A-1).
- T-O4 não lista `escolhas.ts` (A-3) nem `ReservaTokenPage.tsx:75`, que monta o texto de
  compartilhar.
- A seção "Arquivos por app" do plano (`plan.md:~500-523`) não recebeu os arquivos da D11.
- A migration nova é correta mesmo com a 0025 ainda não mergeada, porque os bancos de dev já
  aplicaram a primeira. Não fundir as duas.

### Resumo

**GO com ajustes.**
- **Obrigatórios antes do código:** A-1, A-2 e A-3.
- **Recomendados, e baratos:** A-4 a A-8.
- Os pontos de segurança (e-mail, `wa.me` e a tela do token) estão na seção equivalente de
  `invariantes-guard.md`.
