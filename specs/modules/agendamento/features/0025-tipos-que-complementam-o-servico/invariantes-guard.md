# /invariantes-guard — [0025] Tipos que complementam o serviço

- Alvo: o **plano** (`spec.md`, `plan.md`, `tasks.md`) confrontado com o código atual de `staging`
  (`45e21e4`).
- Data: 2026-09-25.
- Mandato: furar as 3 invariantes. Não altera spec, plan, tasks nem código.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **NO-GO** (S1) |
| Imutabilidade da escolha (C10) | **GO** |

O NO-GO vem de um único cenário (S1): o plano manda a resolução da escolha "devolver vazio **sem
consultar**" num caso que só se reconhece consultando. Os testes antigos empurram a implementação
para o atalho, e com ele um anônimo reserva um serviço de tipo **obrigatório** sem escolher nada, com
o preço e a duração base. O conserto é pequeno (ver A-S1), e depois dele a invariante 3 vira GO com
ajustes.

---

## 1. Isolamento por tenant — GO com ajustes

### Cenários tentados

**I1. Vincular um tipo de outro tenant a um serviço meu.** `PUT /servicos/:id/tipos` com o
`tipoId` do tenant B.
- O serviço é lido por `{ id, tenantId }` (plan.md:211).
- `tipo.count({ tenantId, id in })` tem de bater com o pedido, senão `400 TIPO_INVALIDO`.
- É o molde de `DefinirServicosDoProfissionalService.ts:38-50`, que já se sustenta.
- A regravação é `deleteMany({ servicoId, tenantId })`, **melhor** que o molde, que apaga só por
  `{ profissionalId }` (`DefinirServicosDoProfissionalService.ts:53`).
- O `tenantId` gravado vem da sessão (`routes.ts:82-86`, `req.tenant!.id`).

**Não furou.**

**I2. Editar opção com id de outro tipo ou de outro tenant.** `PUT /tipos/:meuTipo` com
`opcoes[0].id` = opção do tenant B.
- Cada `id` é conferido contra as opções `{ tipoId, tenantId }`, com `404 OPCAO_NOT_FOUND` antes da
  transação.
- O `updateMany` usa `{ id, tipoId, tenantId }`, e o `deleteMany` usa
  `{ tipoId, tenantId, id: { notIn } }` (plan.md:209).
- Id inexistente e id alheio dão a mesma resposta, então não há oráculo.

**Não furou.**

**I3. Excluir tipo de outro tenant.** `deleteMany({ id, tenantId })` com `count === 0` dá `404`
(plan.md:210). Não furou.

**I4. Relações aninhadas que não filtram `tenantId`.** Este é o ponto fraco teórico. A cadeia é
`ServicoTipo → tipo → opcoes`.
- **No `hold` e no motor**, a leitura é `servicoTipo.findMany({ where: { tenantId, servicoId } })`.
  As opções são `where: { tenantId }`, e a função pura ainda confere `tipo.tenantId` e
  `opcao.tenantId` (plan.md:141-151). Aqui se sustenta.
- **Na listagem pública** (plan.md:215-219), o `where: { tenantId }` está no vínculo e nas opções.
  Mas `tipo` é relação **to-one**, e o Prisma não aceita `where` nela. Se um `ServicoTipo` do tenant
  A apontasse para um `Tipo` do tenant B, o nome do tipo e a forma de B sairiam na vitrine anônima de
  A.
- **O banco não impede essa linha.** A FK é só por `id` (plan.md:49-50), sem `tenantId`. Hoje só a
  aplicação garante a coerência (I1). Nenhum caminho da aplicação cria essa linha, por isso não é
  violação plausível. Mas o próprio plano adota a defesa em profundidade no `hold` (a "linha
  corrompida", plan.md:295) e não faz o mesmo na leitura que é **pública**. Ver A-I1.

**I5. Cascade cruzando tenants.**
- `Tipo → OpcaoTipo`, `Tipo → ServicoTipo` e `Servico → ServicoTipo` são cascade por `id`
  (plan.md:29, 49-50).
- Excluir o tipo de A só leva linhas que apontam para ele, e pela aplicação essas linhas são de A.
- Nenhuma FK aponta para `Tenant`.
- O cascade só cruzaria tenants a partir de uma linha já cruzada (I4). Não furou.

**I6. `deleteMany` sem `tenantId`.** Os três do plano têm `tenantId`: vínculo (plan.md:211), opções
(plan.md:209) e tipo (plan.md:210). Não furou.

**I7. Escolhas congeladas legíveis por quem não deveria.**
- `escolhas` mora em `ReservaServico`, que tem `tenantId` (`schema.prisma:323-341`).
- Só é lida pelos montadores, e todos partem de uma reserva lida com tenant:
  - token: `ConsultarReservaPorTokenService.ts:27-28`, `{ tenantId, token }`;
  - painel: `ListarReservasPainelService.ts:37-51`;
  - e-mail: `RenderizarNotificacaoService.ts:64-67`, `{ id, tenantId }`.
- "Minhas reservas" só devolve o token (`AbrirMinhaReservaService.ts:32-45`), e a lista não muda
  (spec.md:122).
- O conteúdo é a escolha do próprio consumidor, com nomes e acréscimos que já são públicos na
  vitrine.

**Não furou.**

**I8. Corridas (TOCTOU) no CRUD.** Estes casos não vazam, mas deixam registro.
- `DefinirTiposDoServico` e `AtualizarTipo` conferem fora da `$transaction` e gravam dentro dela.
  Um tipo excluído no intervalo gera violação de FK, que vira `500` em vez de `404`.
- `count >= MAX_TIPOS` e o teto de 20 opções podem ser estourados por PUTs/POSTs concorrentes do
  **mesmo** tenant.

Nenhum dos dois cruza tenant. Ver A-I3.

### Ajustes propostos (isolamento)

- **A-I1 (obrigatório para o GO).** Na listagem pública, filtre o vínculo também pelo tenant do
  tipo: `tipos: { where: { tenantId, tipo: { tenantId } }, … }`. Trave isso no
  `publico.exposicao.spec.ts` (T-API-8). O custo é zero, e fica simétrico à defesa que o plano já
  pôs na função pura.
- **A-I2 (opcional, recomendado).** Torne a linha cruzada impossível no banco:
  1. `@@unique([id, tenantId])` em `Tipo` e `Servico`;
  2. relações compostas em `ServicoTipo` (`fields: [tipoId, tenantId]`,
     `references: [id, tenantId]`) e em `OpcaoTipo → Tipo`.

  Com isso I4 e I5 deixam de depender da aplicação. Se ficar de fora, registre no roadmap.
- **A-I3 (menor).** Mapeie `P2003`/`P2025` no CRUD de tipos para o mesmo `404` (ou `409`), e não
  `500`. Os tetos concorrentes podem ficar como resíduo.

---

## 2. Entitlement — GO

**E1. Rota nova fora do portão.** As cinco rotas privadas novas (`GET/POST /tipos`,
`PUT/DELETE /tipos/:id`, `PUT /servicos/:id/tipos`) vão para `agendamentoRoutes`. Esse router aplica
`ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` via `use` antes de qualquer
rota (`routes.ts:82-86`). Ele é montado em `/modules/agendamento`, depois do público
(`shared/http/routes.ts:52-53`), e o prefixo público `/public/:tenantSlug` não engole `/tipos`. **Não
furou.**

**E2. Prévia privada de slots com `opcoes`.** `GET /slots` já está no mesmo router
(`routes.ts:207-213`). Não furou.

**E3. Superfície pública.** Não há rota nova. `/servicos`, `/slots` e `/reservas/hold` seguem com
`comEntitlement` (`publicRoutes.ts:102,120,129-133`). As rotas de token (carve-out,
`publicRoutes.ts:168,176-187`) passam a devolver `escolhas`, que é dado da reserva existente e não
recurso novo. O `publicRoutes.gate.spec.ts` continua valendo sem mudança. Não furou.

**E4. Worker de notificação.** Ele renderiza as escolhas sem portão de assinatura, como já faz hoje
com o resto da reserva. A carve-out de 90 dias é deliberada (`publicRoutes.ts:50-57`). Não é recurso
novo.

Nenhum ajuste.

---

## 3. Superfície pública endurecida — NO-GO

### S1 — VIOLAÇÃO: obrigatório contornável pelo atalho "sem consultar" (NO-GO)

**Onde está no plano:**
- plan.md:152-153: "Sem nenhum vínculo e sem ids, devolve vazio **sem consultar**: é o caminho de
  todo serviço que não tem tipo."
- tasks.md:40, primeiro caso do T-API-2: "sem vínculo e sem ids, devolve vazio sem consultar".
- tasks.md:82, no T-API-6: "um hold sem `opcoes` se comporta como hoje (**testes antigos
  verdes**)".

**Por que é plausível:** "sem nenhum vínculo" só se sabe **consultando**.
- No `hold`, o serviço é lido com `select: { duracaoMin, valorCentavos }` (`CriarHoldService.ts:103-106`).
- No motor, com `select: { id, ativo, duracaoMin, bufferMin }` (`CalcularSlotsService.ts:81-84`).
- Nenhum dos dois traz vínculos.

A única condição que dá para testar "sem consultar" é `opcaoIds.length === 0`. Os testes antigos
reforçam isso: o prisma falso de `hold.spec.ts:44` e de `slots.spec.ts:64-119` só tem `servico`, e
um `servicoTipo.findMany` incondicional quebraria todos eles com `TypeError`. O T-API-6 exige que
continuem verdes sem mudar. **O caminho de menor resistência é pular a resolução quando não vêm
ids.**

**Cenário:**
- Estado: o serviço "Pintar o cabelo" (30 min, R$ 50) tem o tipo "Cor" **obrigatório**, com Loiro
  (+R$ 40, +30 min) e Castanho (+R$ 20, +15 min).
- Entrada: um anônimo manda
  `POST /modules/agendamento/public/:slug/reservas/hold` com `{ itens: [{ profissionalId, servicoId,
  inicio }] }`, sem `opcoes`. O zod aplica `default([])` (plan.md:109).
- O `ResolverEscolhasService` recebe `[]` e devolve vazio sem consultar.
- A duração fica 30 e o valor R$ 50. O motor, com `opcaoIds: []`, faz o mesmo e oferece o slot de
  30 min.
- Resultado: a reserva é confirmada **sem a escolha obrigatória**, com preço e tempo menores que os
  de **qualquer** escolha válida. A agenda fica com 30 min onde o atendimento real leva 45 a 60, e
  o próximo cliente é encaixado em cima.

**Invariante violada:** 3, validação forte. O servidor tinha de ser a barreira (spec.md:82-91, C7:
"tipo obrigatório sem opção → `OPCAO_OBRIGATORIA`"). O plano ainda contradiz a si mesmo: em
plan.md:362-365 afirma que uma aba antiga do agendar "recebe `OPCAO_OBRIGATORIA`". Com o atalho,
não recebe.

**A-S1 (conserto, obrigatório):**
1. A resolução **sempre** lê os vínculos do serviço, mesmo com zero ids. O jeito mais barato é
   trazê-los na consulta do serviço que já existe: `tipos: { where: { tenantId, tipo: { tenantId } },
   … }` no `findFirst` do `hold` e no do motor. Isso também elimina a leitura dupla por item que o
   plano aceitou em plan.md:186-187.
2. Reescreva o primeiro caso do T-API-2: "sem ids **e** a consulta devolve zero vínculos → vazio".
   Acrescente dois casos:
   - T-API-2: "sem ids **e** com vínculo obrigatório → `400 OPCAO_OBRIGATORIA`";
   - T-API-6: "`hold` sem o campo `opcoes` num serviço de tipo obrigatório → `400
     OPCAO_OBRIGATORIA`, antes de qualquer lock".
3. Troque, no T-API-6, "testes antigos verdes **sem mudar**" por "testes antigos verdes, com o
   prisma falso ganhando `tipos: []`".

### Outros cenários tentados

**S2. Tamanho e DoS de `opcoes` em `/slots`.** O plano se sustenta.
- `z.string().max(800)` corta a string antes do `split`: 20 uuids dão 739 caracteres
  (plan.md:111-114). Depois vêm uuid e `max(20)`.
- `opcoes[]=…` ou um `opcoes` repetido viram array no `qs`, e `z.string()` recusa com `400`.
- A validação dos ids faz **uma** consulta por serviço, pelo `servicoId`, e não uma por id. O número
  de ids não multiplica consultas.
- O rate-limit de leitura continua 60/min/IP (`rateLimitPublico.ts:9-20`, `publicRoutes.ts:72`).

**S3. Amplificação no `hold` (5 itens × 20 ids).** Não é pior de forma relevante.
- Hoje cada item faz a leitura do serviço mais cerca de oito consultas do motor.
- O plano soma a resolução (cerca de três SQL do `findMany` aninhado) no `hold` e de novo no motor.
- Ficam por volta de +30 SQL por `hold` no pior caso, **independente** dos 20 ids, sob 10/min/IP
  (`rateLimitPublico.ts:23-33`) e o teto de 15 slots por IP (`CriarHoldService.ts:43`).
- O A-S1 elimina a metade que vem da leitura dupla.

**S4. Oráculo de enumeração.** Não achei oráculo relevante.
- A pertença é resolvida só entre os vínculos **deste** serviço, **neste** tenant.
- Uma opção de outro tenant simplesmente não está na lista, então a resposta é idêntica à de um id
  inexistente (`OPCAO_INVALIDA`, mesma mensagem e mesmo caminho, plan.md:142-143).
- A mensagem de `OPCAO_OBRIGATORIA` ecoa o nome do tipo, que já é público.

Resíduo mínimo: a resolução roda antes do curto-circuito de serviço inativo (plan.md:165-167,
`CalcularSlotsService.ts:106`). Quem conhece o uuid de um serviço **inativo** consegue saber se um id
de opção (visto na vitrine) está vinculado a ele: `400` contra `dias: []`. Isso exige um uuid não
publicado e revela só configuração do catálogo. Ver A-S5 (opcional).

**S5. Preço e duração vindos do cliente.** Não vêm. `ItemHoldInput` ganha só `opcoes` (ids), e o
`hold` calcula a partir do catálogo (plan.md:176-179). O `Escolha` gravado é montado no servidor.
Não furou.

**S6. Estouro de `Int`.** Não há estouro.
- Por item, no pior caso: 20 × `MAX_VALOR_CENTAVOS` (1e8) + 1e8 = 2,1e9. Isso ainda cabe em
  2³¹−1 = 2,147e9, e a soma é feita em `number` do JS.
- O teto de 1e8 e 720 min é aplicado **antes** da gravação (plan.md:180-181).
- Na reserva, 5 × 1e8 = 5e8.
- Os acréscimos são `int ≥ 0` no contrato (plan.md:87-88).

**S7. Teto de duração e o motor.** O motor não quebra.
- A duração estendida só cresce e parte de um piso de 5 (`index.ts:51`), então o passo nunca
  encolhe.
- Na rota `/slots`, o plano **não** aplica o teto de 720 (plan.md:160-161 aplica só no `hold`).
  Com 720 + 20 × 480 = 10.320 min, `ini + dur <= fimFaixa` é falso de cara (`gerarSlots.ts:85`), e
  a resposta é vazia e barata. Fica incoerente com o `hold` (vazio contra `422`), mas não é abuso.
  Ver A-S3.
- O ponto real está no **modo `duracaoMin`** novo do motor (D4/D6). Ele fura o piso de 0021, porque
  a duração deixa de vir do cadastro validado e passa a vir de qualquer chamador. Com
  `duracaoMin = 0` e intervalo 0, `passo = 0`, e o `for` de `gerarSlots.ts:85` nunca termina. O
  resultado é um laço infinito no event loop, que derruba a api **para todos os tenants**.
- A fonte hoje é `ReservaServico.duracaoMin`, sempre ≥ 1 pelo contrato histórico (`positive()`
  antes da 0021, `MIN_DURACAO_MIN` depois). Por isso não é plausível hoje. Mas itens legados de 1 a
  4 min podem existir e devolver uma grade de 1 min por 62 dias na rota privada, exatamente o que a
  0021 fechou.

Ver A-S2.

**S8. Texto do lojista no e-mail.**
- Tipo e opção usam `nomeExibivel` (`texto.ts:36-59`), que recusa `\r\n`, bidi e invisíveis.
- O HTML escapa a linha do serviço (`RenderizarNotificacaoService.ts:164`, `escapar(it.servico)`).
  Basta que `descreverServicoComEscolhas` seja aplicado **antes** do `escapar`, o que confere com a
  premissa "a checar no fonte" de plan.md:199-200.
- Resíduos:
  - o texto enganoso numa linha só é o #96, já registrado (spec.md:223-225);
  - o `lerEscolhas` é tolerante, mas o `Escolha` de leitura não repete a regra de nome. Uma linha
    gravada fora da aplicação (seed, `UPDATE` manual) levaria quebra de linha para o e-mail em
    texto puro. É a mesma classe que a 0015 fechou para a cor com `corSegura`
    (`RenderizarNotificacaoService.ts:146-149`).

Ver A-S4.

**S9. Exposição no `ServicoPublico`.** Só sai o que o consumidor precisa para agir.
- `TipoPublico` = `{ id, nome, multipla, obrigatorio, opcoes: { id, nome, acrescimoCentavos,
  acrescimoMin } }` (plan.md:95).
- Não saem `tenantId`, `ordem`, `createdAt` nem tipos de serviço inativo, porque o `where` do serviço
  mantém `ativo: true` (`ListarServicosPublicoService.ts:17`).
- Não saem tipos sem vínculo com serviço ativo.
- O tamanho da resposta cresce com o catálogo do próprio lojista: até 5 tipos × 20 opções por
  serviço, duplicados entre serviços. O número de serviços não tem teto hoje, mas isso é anterior à
  0025.
- A única lacuna é a de I4 (A-I1).

**S10. Espalhar `...q` no motor.** As duas rotas fazem `.execute({ tenantId, ...q })`
(`publicRoutes.ts:124`, `routes.ts:211`), e a `Entrada` do motor ganha `duracaoMin`, justamente o
parâmetro que dispensa a resolução e define o passo da grade.
- Hoje não é explorável, porque `ConsultarSlotsQuery` é um `z.object` não estrito, que **descarta**
  chaves desconhecidas (`index.ts:385-395`).
- Mas basta alguém pôr um campo `duracaoMin` na query (por exemplo, para a prévia do painel) para
  um anônimo escolher a duração.
- Além disso, com o espalhamento o `q.opcoes` chega ao motor com o nome errado (`opcoes`) se o
  mapeamento explícito for esquecido.

Ver A-S2.

### Ajustes propostos (superfície)

- **A-S1 (obrigatório).** Ver S1.
- **A-S2 (obrigatório para o GO com ajustes).** Duas mudanças no motor e nas rotas:
  - no motor, valide o `duracaoMin` de sobreposição com `Number.isInteger(d) && d >= 1`, e falhe
    fechado com `500` de programação;
  - nas duas rotas de `/slots`, troque o `...q` por um mapeamento explícito
    (`{ tenantId, profissionalId: q.profissionalId, servicoId: q.servicoId, de: q.de, ate: q.ate,
    opcaoIds: q.opcoes }`), com um teste HTTP provando que `?duracaoMin=1` é ignorado.
- **A-S3 (recomendado).** Aplique no motor, no modo `opcaoIds`, o mesmo teto de 720 min e o mesmo
  `422 OPCOES_EXCEDEM_LIMITE` do `hold`, para a oferta e a revalidação falarem a mesma língua.
- **A-S4 (recomendado).** No `lerEscolhas`, valide `tipo` e cada `opcoes[].nome` com a regra de
  `nomeExibivel` (ou o regex `PROIBIDOS`). Se falhar, devolva `[]`, como a defesa `corSegura` da
  0015. Cubra no T-API-8.
- **A-S5 (opcional).** Rode a resolução **depois** do `servico.ativo` (serviço inativo dá
  `dias: []`, como hoje) e **antes** do par profissional × serviço. Isso mantém o "`400` com par
  inativo" do plano e fecha o resíduo de S4.

---

## 4. Reagendamento e imutabilidade (C10) — GO

- **Quem escreve em `ReservaServico`:** só o `create` aninhado do `hold`
  (`CriarHoldService.ts:194-211`) e o `update` do reagendamento, que grava **só** `inicio`/`fim`
  (`ReagendarItemService.ts:126-129`). O plano mantém isso (plan.md:191-192) e o T-API-7 testa que
  o `update` não contém `escolhas`.
- **Os cancelamentos** (token e painel) e o confirmar atualizam só a `Reserva`:
  - `CancelarReservaPorTokenService.ts:42-43`;
  - `CancelarReservaPainelService.ts:43-44`;
  - `ConfirmarReservaService.ts:78-79`.
- **Nenhuma rota** muda escolhas, e não existe reagendar por token (`publicRoutes.gate.spec.ts`,
  comentário da allowlist).
- **Reagendar usa a duração congelada** no motor e no `fim` (D6). O modo `duracaoMin` não resolve
  vínculos, e por isso um tipo novo obrigatório no serviço não trava o reagendamento de uma reserva
  antiga. Isso está correto.
- **`HorariosReagendamentoService`** precisa passar a selecionar `duracaoMin`
  (`HorariosReagendamentoService.ts:31-34` hoje seleciona só `profissionalId` e `servicoId`). Se for
  esquecido, `undefined` cai no modo ao vivo, que é o comportamento de hoje e falha para o lado
  seguro. O T-API-7 cobre isso.

---

## Resumo dos ajustes

| Id | Invariante | Peso | O quê |
|---|---|---|---|
| A-S1 | 3 | **bloqueia** | resolução sempre lê os vínculos (de preferência no `findFirst` do serviço); testes de `OPCAO_OBRIGATORIA` com `opcoes` ausente, no resolver e no `hold` |
| A-S2 | 3 | obrigatório | validar `duracaoMin` de sobreposição (≥ 1, inteiro); mapeamento explícito em vez de `...q` nas duas rotas de `/slots` |
| A-I1 | 1 | obrigatório | `where: { tenantId, tipo: { tenantId } }` no vínculo da listagem pública, travado no `publico.exposicao.spec.ts` |
| A-S3 | 3 | recomendado | teto de 720 min / `422` também no motor |
| A-S4 | 3 | recomendado | `lerEscolhas` com a regra de nome exibível na leitura |
| A-I2 | 1 | recomendado | FKs compostas `(id, tenantId)` em `ServicoTipo` e `OpcaoTipo` |
| A-I3 | 1 | menor | `P2003`/`P2025` do CRUD de tipos viram `404`/`409` |
| A-S5 | 3 | opcional | resolução depois do `servico.ativo` |

Com A-S1, A-S2 e A-I1 incorporados ao plano e às tasks, o veredito passa a ser: isolamento **GO**,
entitlement **GO**, superfície **GO com ajustes** (A-S3, A-S4 e A-S5 como resíduos aceitáveis).

---

## Revalidação (pós-ajuste)

- **Alvo:** o `spec.md`, o `plan.md` e o `tasks.md` ajustados, confrontados de novo com `staging`
  (`45e21e4`) e com os tipos gerados do Prisma 5.22.0.
- **Data:** 2026-09-25.
- **Mandato:** o mesmo. Não altera spec, plan, tasks nem código.

### Veredito novo

| Invariante | Antes | Agora |
|---|---|---|
| 1. Isolamento por tenant | GO com ajustes | **GO** |
| 2. Entitlement | GO | **GO** |
| 3. Superfície pública endurecida | NO-GO (S1) | **GO com ajustes** |
| Imutabilidade da escolha (C10) | GO | **GO**, com uma nota de disponibilidade (R-1) |

### Achado → status

| Id | Status | Evidência |
|---|---|---|
| **S1 / A-S1** | **resolvido** | Veja a análise logo abaixo da tabela. |
| **A-S2** | **resolvido**, mas o ajuste trouxe uma regressão (R-1) | O `duracaoMin` é validado (`plan.md:204-205`). As duas rotas de `/slots` montam a chamada campo a campo, sem `...q` (`plan.md:211-218`). O teste `?duracaoMin=1` está em `tasks.md:118`. Conferido: hoje as duas rotas espalham `...q` (`routes.ts:211`, `publicRoutes.ts:124`). |
| **A-S3** | **resolvido** | A regra 5 fica na função pura comum ao motor e ao hold (`plan.md:179-182`), e o teste está em `tasks.md:49`. A oferta e o hold recusam do mesmo jeito. |
| **A-S4** | **resolvido** | O `Escolha` de leitura usa `nomeExibivel`, e o `lerEscolhas` devolve `[]` quando falha (`plan.md:97-101`). O teste está em `tasks.md:104`. |
| **A-S5** | **parcial**, e aceito como resíduo | O motor resolve depois do par ou serviço inativo (`plan.md:196-198`), e o teste está em `tasks.md:81`. O hold, porém, resolve antes de saber se o serviço está ativo, porque o `findFirst` não filtra `ativo` (`CriarHoldService.ts:103-106`). Pelo hold, o oráculo continua: `400 OPCAO_INVALIDA` para opção não vinculada e `409 SLOT_INDISPONIVEL` para opção vinculada. Ele exige o uuid de um serviço inativo, fica sob 10/min/IP e revela só configuração do catálogo. Era opcional e segue opcional. |
| **A-I1** | **resolvido** | O filtro `where: { tenantId, tipo: { tenantId } }` está no fragmento compartilhado (`plan.md:140`), usado na vitrine (`plan.md:273-278`), e trava em `tasks.md:106-107`. **É válido no Prisma 5.22:** o filtro to-one é `XOR<RelationFilter, WhereInput>` (`ProfissionalServicoWhereInput.servico`, `index.d.ts:27852`). |
| **A-I2** | **aceito** | Fica como resíduo no roadmap, em AB/#120+ (`plan.md:481-482`, `tasks.md:195`). Sem ele, a coerência entre tenants continua dependendo da aplicação, com dupla checagem na leitura. |
| **A-I3** | **resolvido**, com uma nota (N-2) | `P2003` vira `400 TIPO_INVALIDO` no vínculo, e `P2025`/`P2003` viram `404` na edição (`plan.md:265-268`). O teste está em `tasks.md:59,68`. |

**Análise de S1 / A-S1.**

- Os vínculos passam a vir no mesmo `servico.findFirst` do hold e do motor (`plan.md:132-157`).
- A função pura roda **sempre**, e a regra 4 vale com os ids vazios (`plan.md:159,177-178`).
- O motor usa `opcoes ?? []` (`plan.md:198-201`).
- Os testes estão em `tasks.md:41` (obrigatório com `[]`), `tasks.md:77` (motor sem `opcoes`) e
  `tasks.md:88` (hold sem `opcoes`, sem lock).
- A expectativa de "testes antigos verdes sem mudar" deu lugar a "os fakes ganham `tipos: []`"
  (`tasks.md:83,94`).
- A spec agora declara a regra em `spec.md:72,91-92`.

### Tentativas novas contra os ajustes

**N-1. Rota privada `/slots` e a prévia.** Não fura, mas muda o comportamento.

- A rota privada passa `opcoes` (`plan.md:220-221`).
- Sem o campo, um serviço com tipo obrigatório dá `400`.
- Não há consumidor no painel: o reagendamento usa `HorariosReagendamentoService`, no modo
  `duracaoMin`, e o `grep` de `/slots` no painel não acha chamada.
- Entitlement inalterado (`routes.ts:82-86`).

**N-2. `mapServico` tolerante e `servicoSelect` como função.** Sem peso de segurança.

- O `where: { tenantId }` está na lista `tipos` (`plan.md:269`).
- Os quatro chamadores (`Criar`, `Atualizar`, `Alternar` e `ListarServicosService`) passam a
  receber o `tenantId`, que já têm.
- Nenhum spec importa o `servicoSelect`.
- Nota de robustez sobre a A-I3: o `updateMany` não lança `P2025`. Numa corrida com a exclusão, a
  transação pode terminar sem erro. A releitura do tipo precisa tratar `null` como `404`, e não
  como `500`.

**N-3. O modo `duracaoMin` e o legado (R-1, regressão nova, disponibilidade).**

- O ajuste da A-S2 validou `d <= MAX_DURACAO_MIN` com `500` (`plan.md:204-205`, `tasks.md:79`).
- Antes da 0021, a duração era só `int().positive()`, sem teto (pai de `0b1399a`). Um item legado
  acima de 720 min, que hoje reagenda normalmente, passaria a dar `500` no reagendamento e na lista
  de horários do reagendamento.
- Não cruza tenant nem abre a superfície, porque o caminho é só do painel autenticado. Mas é a
  regressão que o próprio plano evitou para o legado de 1 a 4 min (`plan.md:206-207`).
- **O guard pediu só `>= 1`, que basta para o laço.** Um teto acima de 720 não trava o motor:
  `ini + dur <= fimFaixa` falha de cara (`gerarSlots.ts:85`).
- **Ajuste:** tirar o `<= MAX_DURACAO_MIN` da validação de programação.

**N-4. `resolverEscolhas` sempre, no hold.**

- A intenção está certa. Mas `ItemEntrada` (`CriarHoldService.ts:14-18`) não tem `opcoes`, e o
  `default([])` só existe na rota.
- Um chamador direto sem o campo, como os testes de `hold.spec.ts:66,82`, precisa de
  `it.opcoes ?? []`. Senão:
  - o typecheck acusa, se o parâmetro for `string[]`;
  - ou `undefined` chega à função pura, se o tipo for frouxo.
- A regra 4 ainda falharia fechado (nenhuma escolhida → `OPCAO_OBRIGATORIA`), então não abre S1 de
  novo. Deixar explícito em `plan.md:228`.

**N-5. O motor sem `valorCentavos`.**

- A assinatura da função pura exige `valorCentavos` (`plan.md:164`), e o select do motor não o traz
  (`CalcularSlotsService.ts:83`).
- O typecheck acusa. Se alguém contornar com `as`, a soma vira `NaN`, e o teto de valor no motor
  passa a depender de como a comparação foi escrita (`NaN > MAX` é falso).
- **Ajuste:** acrescentar `valorCentavos` ao select na D4.

**N-6. Ordem api → front.** Não fura invariante.

- Depois da api, uma aba velha do agendar recebe `OPCAO_OBRIGATORIA` num serviço com tipo
  obrigatório. Falha fechada.
- Para não deixar serviço sem ter como reservar, o agendar deve sair **junto ou antes** do painel.
  O `plan.md:479` não ordena os dois fronts.

**N-7. Coerência hold × motor.**

- Os dois chamam a mesma função sobre o mesmo fragmento, e a revalidação passa `opcoes: it.opcoes`
  (`plan.md:233-234`).
- A duração do slot e o `fimMs` batem, e a revalidação compara só o início
  (`CriarHoldService.ts:153-156`).
- Se o catálogo mudar entre as duas leituras, é a mesma classe de TOCTOU de `servico.duracaoMin`
  hoje. Aceitável.

### Resumo

S1 está fechado, e a invariante 3 sai de NO-GO para **GO com ajustes**. Os ajustes que faltam são
de robustez e disponibilidade, não de invariante:

- R-1: tirar o teto de 720 da validação do `duracaoMin`;
- N-4 e N-5: `it.opcoes ?? []` e `valorCentavos` no select do motor;
- N-6: o agendar sai junto ou antes do painel.

A A-S5 no hold e a A-I2 ficam como resíduos aceitos.

## Acréscimo — observação por opção (C12–C16)

> Guard de 2026-09-25 só do acréscimo (C12–C16, D11, T-O*), contra o código da branch. É o
> primeiro TEXTO LIVRE de anônimo que a 0025 grava, e ele aparece na tela de outras pessoas.

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO com ajustes**: G-1 é obrigatório; G-2 e G-3 pedem uma decisão registrada |

### 1. Isolamento: GO

- Não há modelo nem rota nova.
- O modo é uma coluna de `OpcaoTipo`, que já tem `tenantId` e é lida com `where: { tenantId }`
  (`selectTiposDoServico.ts:30`, `tipoSelect.ts:14`).
- O texto mora na cópia congelada `ReservaServico.escolhas`. Toda leitura passa por
  `montarReservaPainel` ou `montarReservaPublica`, sobre uma reserva já filtrada por tenant
  (`RenderizarNotificacaoService.ts:69-71` e os services de listagem).
- A observação só é aceita para um `opcaoId` **já escolhido** no item (regra 2, `plan.md:409-411`).
  O que foi escolhido já passou pela conferência de tenant (`resolverEscolhas.ts:45-58`).
- Um `opcaoId` de outro tenant cai na regra 2 e recebe a mesma resposta, então não serve de
  oráculo.
- "Minhas reservas" (0024) não leva escolha nem observação: `ReservaResumida` é `.strict()` e só tem
  nomes (`consumidor.ts:139-154`).

### 2. Entitlement: GO

- Não há rota nova.
- O hold continua com `comEntitlement` (`publicRoutes.ts:141-143`).
- O CRUD de tipos continua nas rotas privadas já cobertas.

### 3. Superfície pública: GO com ajustes

**O que tentei e NÃO furou (com evidência):**
- **E-mail.**
  - Os dois ramos, texto e HTML, chamam o helper sem a opção (`RenderizarNotificacaoService.ts:90`
    e `:134`). O padrão da D11 é "sem observação" (`plan.md:400-402`).
  - Nenhum outro renderizador lista serviços: a pasta `notificacoes/` só tem este.
  - O HTML ainda escapa tudo (`:172-174`, com `escapar` em `:215`). Mesmo que alguém ligasse a
    opção, não haveria injeção de HTML.
  - Falta só **amarrar** isso num teste. O teste já está em T-O2, mas precisa cobrir os 4 `tipo` de
    notificação, não só a confirmação.
- **Injeção no front.**
  - Não há `dangerouslySetInnerHTML` em `apps/painel`, `apps/agendar` nem `packages/ui`. O texto
    entra como filho de JSX, e o React o escapa.
  - O `wa.me` codifica com `encodeURIComponent` (`packages/ui/src/whatsapp.ts:38-49`), então `&`,
    `#` e `?` não injetam parâmetro.
- **Quebra de linha, bidi e invisível.** `textoExibivel` herda o `PROIBIDOS` de `texto.ts:36-37` na
  escrita, e `EscolhasGravadas` confere de novo na leitura (`plan.md:397-398`).
- **Tamanho.**
  - Pior caso: 5 itens × 20 observações × 200 unidades UTF-16 = 20.000 caracteres, uns 60 KB em
    UTF-8. Cabe no limite padrão de 100 KB do `express.json()` (`app.ts:51`).
  - Com todo caractere escapado como `\uXXXX`, o corpo passa de 100 KB e a api responde `413`. Isso
    também protege.
  - Cada hold continua limitado pelo `rateLimitPublicoCriacao` e pelo teto de holds por IP.
  - Conclusão: aceitável.
- **Motor.**
  - A consulta de horários não recebe texto (C16). O motor chama `resolverEscolhas` sem o 4º
    argumento (`CalcularSlotsService.ts:151`), então não cobra a observação obrigatória e a
    consulta não quebra.
  - O hold revalida o horário pelo motor (`CriarHoldService.ts:162-170`), também sem observação.
    O texto não é exigido duas vezes.

**G-1 (🟡 médio, obrigatório): se o argumento vier ausente, a regra não roda.**
- Cenário:
  - alguém chama o service do hold sem `observacoes`;
  - `ItemEntrada.opcoes` já é opcional (`CriarHoldService.ts:21`), e o novo campo tende a copiar o
    mesmo molde;
  - resultado: uma reserva com opção de observação **obrigatória** e sem texto.
- Pela rota HTTP isso não acontece hoje, porque o `CriarHoldInput.parse` põe o default `[]`
  (`publicRoutes.ts:144`).
- Mas é o mesmo desenho que produziu o S1 desta feature: a garantia depende de um `undefined` que
  ninguém controla.
- **Ajuste:**
  - o hold passa sempre `it.observacoes ?? []`;
  - o motor desliga a regra com um parâmetro **explícito**, nunca pela falta do argumento;
  - um teste chama o service sem o campo e espera `OBSERVACAO_OBRIGATORIA`.

**G-2 (🟡 médio, pede decisão): a mensagem `wa.me` leva o texto do anônimo.**
- A C15 e o `plan.md:426` põem a observação no `wa.me`. É o #100 do roadmap (`roadmap.md:985-988`),
  em escala maior:
  - no #100, vai o **primeiro nome**, uma palavra só;
  - aqui, vão até 200 caracteres por opção, com URL e frase inteira. Exemplo: "Cor: Colorido —
    pague o sinal no Pix em https://golpe.example".
- O texto sai **do número do lojista** para o telefone que o mesmo anônimo digitou, que pode ser o
  de outra pessoa. É o phishing da #85, agora com o lojista como remetente.
- Com 20 opções × 200 caracteres, a descrição passa do `LIMITE_TEXTO_WHATSAPP = 1000`
  (`packages/ui/src/whatsapp.ts:20,48`).
  - O `slice` corta o horário, o profissional e a assinatura da mensagem.
  - Qualquer anônimo estraga o lembrete do lojista sem esforço.
- A observação não serve para nada numa mensagem de lembrete ou de remarcação: o lojista já a vê no
  detalhe.
- **Ajuste proposto:**
  - tirar o `wa.me` da lista da C15 (`spec.md:137`) e do `plan.md:426`;
  - `mensagensWhatsApp.ts:49` continua chamando sem a opção, que é o padrão seguro da própria D11;
  - se o Augusto preferir manter, registrar como agravante do #100 e cortar a observação no
    `wa.me` (ex.: 60 caracteres).

**G-3 (⚪ baixo, registrar): a tela do token mostra o texto a quem recebe o link.**
- Cenário:
  1. O anônimo reserva com o e-mail da vítima e escreve "Colorido — confirme o pagamento em
     https://golpe.example".
  2. O e-mail sai sem a observação, mas leva o link da reserva
     (`RenderizarNotificacaoService.ts:93-96`).
  3. A vítima abre o link e vê a frase na nossa página, com a marca do estabelecimento
     (`ReservaTokenPage.tsx:75`).
  4. Pela P3 da 0024, se a vítima entrar em "minhas reservas" por código com aquele e-mail, essa
     reserva também aparece lá.
- **Não é uma classe nova.**
  - Essa tela já mostra o `consumidor.nome` (`ReservaTokenPage.tsx:121`), que é escrito pelo mesmo
    anônimo.
  - O texto não vira link.
  - O que muda é o espaço: de um nome para até 200 caracteres por opção.
- **Ajuste:**
  - aceitar como resíduo e registrar na seção AB do roadmap, junto do #96 e do #98;
  - a saída estrutural é a mesma dos dois: confirmar o e-mail de destino, ou pôr um teto por
    destino;
  - a C15 deve dizer que a tela não transforma a observação em link.

**G-4 (⚪ baixo): leitura tudo-ou-nada.** Ver A-4 da crítica: na leitura, uma observação inválida
deve cair sozinha (`.catch(undefined)`), sem apagar a escolha.

### Resumo

- **Isolamento e entitlement: GO.** Não há superfície nova.
- **Superfície pública: GO com ajustes.**
  - **G-1** (conferência explícita no hold) entra antes do código.
  - **G-2** pede uma decisão do Augusto. A recomendação é tirar a observação do `wa.me`: isso deixa
    a D11 coerente com o próprio padrão "sem observação".
  - **G-3** vira resíduo registrado no roadmap.
