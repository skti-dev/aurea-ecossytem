# invariantes-guard — [0044] Promoções por serviço, data e hora (#212)

> Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta, sobre o código da `feat/0039-recurso-por-plano` (2026-11-10).
> Mandato: furar as 3 invariantes com cenários concretos. Regra do congelamento: abaixo de severidade média vai como
> risco aceito sugerido.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** (G1) |
| 2. Entitlement | **GO com ajustes** (G2, obrigatório: o gate da 0044 não trava o que promete) |
| 3. Superfície pública endurecida | **GO com ajustes** (G3 obrigatório; G4–G7) |

Nenhum cenário de violação sai do **desenho** como escrito: toda leitura de uso efetivo passa por um ponto só
(`PromocoesVigentesService`, `recursoLiberado` antes), o preço é recalculado no servidor sobre o instante canônico e a
exposição pública é só de valores. Os furos estão no **cadeado** (o gate (a)–(c) deixa passar um segundo caminho de
leitura com a suíte verde) e num **contrato que não existe** (o total do hold que a spec promete ao cliente).

---

## 1. Isolamento por tenant — GO com ajustes

### Ataques tentados

- **Promoção de outro tenant aplicada num slot/hold.** A leitura é `promocao.findMany({ where: { tenantId, … },
  include: { servicos: { where: { tenantId } } } })` (`plan.md:93-96`), com o `tenantId` do slug (`publicRoutes.ts:88`,
  `withTenant`) — o mesmo que o hold usa em tudo (`CriarHoldService.ts:92, 131-133`). Não há caminho para outro tenant
  entrar. **Se sustenta**, com uma condição: nenhum cache em memória das vigentes (por `de|ate`, por serviço) que não
  tenha o `tenantId` na chave — o plano não fala de cache; ver G7.
- **`servicoIds` de outro tenant gravados.** `servico.count({ where: { tenantId, id: { in } } }) === ids.length`
  (`plan.md:82-83`) com ids únicos pelo zod (`plan.md:72-73`) — um id alheio derruba a contagem ⇒ 404. Mesmo que um
  vínculo alheio passasse, o `promocaoValeNoInicio` só é avaliado para um `servicoId` que o hold já provou ser do tenant
  (`CriarHoldService.ts:131-137`) e o `/slots` pelo motor (que valida a posse antes). **Se sustenta.**
- **PUT/DELETE/pausar por id de outro tenant.** `deleteMany`/`updateMany` por `{ id, tenantId }`, `count === 0` ⇒ 404
  (`plan.md:84-86`), padrão do `isolamento.spec.ts:70-80`. **Se sustenta** para a linha de `Promocao`. O ponto fraco é
  a **ordem** dentro do PUT, abaixo.
- **PUT por id alheio grava vínculo pendurado na promoção alheia.** `PromocaoServico.promocao` é FK simples para
  `Promocao.id` (`plan.md:46`), sem `tenantId` no par — o mesmo padrão de `ServicoTipo`/`ProfissionalServico`
  (`schema.prisma:227-274`). Cenário: tenant B faz `PUT /promocoes/<id-da-A>` com serviços de B. Se o serviço fizer
  `deleteMany({ tenantId: B, promocaoId: idA })` (apaga nada) + `createMany([{ tenantId: B, promocaoId: idA, servicoId:
  sB }])` **antes** do `updateMany({ id: idA, tenantId: B })` que dá `count 0`, a FK aceita (a promoção da A existe).
  Só não fica gravado se o 404 for lançado **dentro** da transação. O plano diz "na mesma transação, por `{ id,
  tenantId }`" (`plan.md:84-85`), sem fixar a ordem. Consequência se escapar: linha `tenantId=B` sob a promoção da A,
  invisível às duas leituras (a A filtra o vínculo por `tenantId: A`; a B nunca lê a promoção da A) — não vaza, mas é
  escrita de um tenant amarrada a dado de outro. Severidade: baixa-média ⇒ G1.
- **O `include` dos vínculos sem `tenantId`.** O plano o tem (`plan.md:95-96`) e o `promocoes.gate` deveria prender
  (G2).
- **O `findMany` das vigentes.** `tenantId` + `ativa` + interseção de datas, `take: 50` (`plan.md:94-96`). **Se
  sustenta.**

## 2. Entitlement — GO com ajustes

### O que se sustenta

- Escrita com `ensureRecurso("promocoes")` por rota, no router que já tem `ensureAuthenticated, withTenant,
  portaoEntitlement` (`routes.ts:103-107`); o `recursos.gate.spec.ts` G1–G3 passa a ter rotas reais para conferir
  (`recursos.gate.spec.ts:93-107`). Módulo vencido ⇒ `402 ENTITLEMENT_REQUIRED`, plano abaixo ⇒ `PLANO_INSUFICIENTE`
  (`EntitlementsService.ts:152-171`).
- **Hold direto pela API, sem passar pelo `/slots`.** O desconto é recalculado no hold a partir das vigentes, que
  devolvem `[]` sem `recursoLiberado` (`plan.md:93-94, 105-108`). Um tenant Básico com promoções guardadas não dá
  desconto por nenhuma porta.
- **A carve-out.** `/slots`, `/servicos` e hold estão no portão padrão (`publicRoutes.ts:114, 132, 155`); e o
  `recursoLiberado` do contrato exige `estadoLiberado` (`contracts/src/core/index.ts:136-139`). Carve-out não concede.
- **Desce de plano entre o `/slots` e o hold.** O hold relê `recursoLiberado` na hora ⇒ preço cheio. Direção segura
  para o invariante (o recurso deixa de valer). O efeito colateral no cliente é o G3.
- **GET que serve o recurso.** `GET /promocoes` sem portão de recurso é a D5 (ver o que tinha), atrás do portão do
  módulo. Não serve uso efetivo.

### Furo — o gate da 0044 não trava o ponto único (G2, obrigatório)

O plano promete "um só ponto de leitura, travado por gate" (`plan.md:96`), mas o gate descrito (`plan.md:112-114`)
prende só `promocao.findMany` fora do CRUD e só imports **diretos** de `publicRoutes.ts`. Cenários que passam com a
suíte verde:

1. **Selo por `count`.** O `ListarServicosPublicoService` (`services/publico/ListarServicosPublicoService.ts:19-31`)
   implementa o `emPromocao` com `prisma.promocao.count(…)`/`findFirst(…)` ou `prisma.promocaoServico.findMany({ where:
   { tenantId, promocao: { ativa: true, … } } })` — nenhum é `promocao.findMany`. Estado: tenant Básico com promoções
   guardadas (D5). Resultado: selo "Promoção" no agendar sem o Premium — recurso servido sem o plano **e** violação do
   critério 11 (revela promoção guardada a um anônimo).
2. **Import transitivo.** O `CriarHoldService` (não é `publicRoutes.ts`) importa o `ListarPromocoesService` do CRUD
   para "reaproveitar" a leitura — sem `recursoLiberado`. O (c) só olha `publicRoutes.ts`. Hold com desconto sem o
   Premium.

Cada um é uma escolha de implementação plausível que o cadeado declarado não pega. Ver G2.

## 3. Superfície pública endurecida — GO com ajustes

### O que se sustenta

- **Preço no corpo do hold.** `ItemHoldInput`/`CriarHoldInput` não têm campo de valor e não são `.strict()`
  (`contracts/.../index.ts:530-556`): um `valorCentavos` no corpo é descartado pelo parse. O valor vem de
  `resolverEscolhas` sobre o serviço relido por `{ id, tenantId }` (`CriarHoldService.ts:131-145`). **Se sustenta.**
- **`inicio` fora do slot para ganhar o desconto de outro horário.** O hold só aceita um instante que é slot livre do
  motor (`CriarHoldService.ts:183-199`, por ms), e o desconto é avaliado sobre esse mesmo instante. Para ganhar o preço
  das 14h é preciso reservar as 14h. **Se sustenta**, desde que o `InicioLocal` saia do `inicioMs` + `tz` e nunca da
  string do cliente (G4).
- **Opções.** O desconto incide sobre serviço + opções calculados no servidor; o cliente só manda ids (invariantes §1,
  "Tipos do serviço"). **Se sustenta.**
- **Exposição.** `Slot.promocao` só com `{ valorCentavos, valorCheioCentavos }`, `emPromocao` booleano, `promocaoNome`
  fora do montador público (`plan.md:110-111`). O `montarReservaPublica` monta campo a campo
  (`montarReservaPublica.ts:46-58`), então a coluna nova não vaza por espalhamento. Nome, id e regra não saem. **Se
  sustenta.**
- **Oráculo do plano por diferença de resposta (regra G7 da 0039).** Sem o Premium: sem `promocao` nos slots,
  `emPromocao: false`, hold cheio, nenhum 402 — a mesma forma de um Premium **sem** promoção valendo. A diferença só
  aparece quando o lojista publica uma promoção, que é a exposição que ele escolheu (0039, guard §3 P1). **Se
  sustenta**, com a ressalva de forma do G6.
- **Rate-limit e validação.** Nenhuma rota nova; as três seguem sob `rateLimitPublicoLeitura(+Agregado)`
  (`publicRoutes.ts:88`) e o hold sob o de criação (`:153-154`). O `/slots` tem janela máxima de 62 dias e recorte ao
  horizonte (`CalcularSlotsService.ts:157-191`).

### Furo — o total do servidor prometido ao cliente não existe (G3, obrigatório)

A spec promete "o total exibido antes de confirmar é o devolvido pelo servidor no hold" (`spec.md:63-65`) e o plano
usa `hold.valorTotalCentavos` (`plan.md:135`). O `HoldCriado` é `{ reservaId, expiraEm, segredoHold, pagamento }`
(`contracts/.../index.ts:561-570`); o único valor é `pagamento.valorServicosCentavos`, que é `null` com o pagamento
online desligado, sem conta Stripe ou abaixo do mínimo (`OfertaPagamentoService.ts:59-67, 90`). A seção "Mudanças no
contrato" (`plan.md:144-151`) não acrescenta o campo.

Cenário: tenant Premium com promoção de 20% e pagamento online desligado. O cliente vê "R$ 40 (de R$ 50)" no horário;
o lojista pausa a promoção (ou o tenant desce de plano, ou a promoção encerra à meia-noite) antes do hold. O hold grava
R$ 50 (`valorCentavos`), devolve `pagamento: null`, e o agendar — sem total do servidor — mostra o R$ 40 que montou no
cliente (`plan.md:133-134`). O cliente confirma acreditando no desconto e paga R$ 50 no balcão. É dado exibido ao
consumidor-final que diverge do que o servidor gravou: exatamente o que o R-1 diz mitigar e não mitiga. Severidade
média.

Acoplado: o hold monta a oferta com `resolvidos.map(i => i.valorCentavos)` (`CriarHoldService.ts:320`). Se o desconto
for aplicado só no `create` (`:292`) e não no próprio `resolvidos[i].valorCentavos`, a oferta exibida sai cheia
enquanto o `IniciarPagamentoService` cobra do banco (`IniciarPagamentoService.ts:594`) o valor com desconto.

### Ajustes menores

- **G4 — `InicioLocal` só do instante canônico.** Cenário: `inicio: "2026-11-10T17:00:00Z"` (= 14:00 em `-03:00`) ou um
  offset exótico (`-03:30`). Se a hora/dia local for lida da string, a faixa `[14:00, 16:00)` erra para um lado ou
  outro. O plano diz "`inicioMs` canônico e o `tz`" (`plan.md:105-106`); falta o teste.
- **G5 — custo.** `include: { servicos }` traz até 50 × 100 = 5.000 vínculos por chamada (`plan.md:73, 95`), e o
  `/slots` anota até 62 dias de slots × 50 promoções. Tudo limitado pelo próprio lojista (o anônimo não aumenta), e
  sob os limitadores — mas é barato reduzir.
- **G6 — forma da resposta.** O T12 pede "respostas iguais às de hoje" sem o Premium (`tasks.md:36`), mas `emPromocao`
  é campo novo obrigatório (`plan.md:150`). O que precisa ser igual é a resposta do **Básico** à de um **Premium sem
  promoção valendo**, não à de hoje.
- **G7 — leitura do serviço no `AnotarPrecoNosSlotsService`.** "Com o serviço" (`plan.md:98`) precisa ser relido por
  `{ id, tenantId }` com `tiposDoServicoSelect(tenantId)`, como o hold (`CriarHoldService.ts:131-133`); sem cache das
  vigentes, ou com o `tenantId` na chave.

## Dinheiro

- **Piso × Stripe.** Piso por item `min(cheio, 100)` (`plan.md:65-66`) ⇒ todo carrinho com preço > 0 tem ≥ R$ 1,00 ≥
  `minimoCentavos: 50` (`contracts/.../pagamento.ts:30`). A oferta já descarta o meio abaixo do mínimo
  (`OfertaPagamentoService.ts:73, 83`). **Se sustenta.**
- **Reembolso parcial / devolução / oferta / taxa / 1%.** Todos saem do `valorCentavos` gravado
  (`OfertaPagamentoService.ts:66, 97`; `IniciarPagamentoService.ts:594`; invariantes §2 "o valor sai do preço
  gravado"). Com o item gravado já com desconto, a devolução nunca passa do que foi pago. **Se sustenta** (G3 cobre a
  coerência da oferta exibida).
- **Líquido do lojista em preço muito baixo** (R$ 1,00 com a tarifa fixa do cartão): a taxa é do consumidor na tabela
  da 0029; o lojista escolheu o desconto. Risco aceito sugerido.

---

## Ajustes

**Obrigatórios**

- **G2 (entitlement):** o `promocoes.gate.spec.ts` prende **o modelo**, não um método: (a) só os arquivos do CRUD
  (`services/promocoes/{Listar,Criar,Atualizar,Alternar,Excluir}PromocaoService.ts`) e o
  `PromocoesVigentesService.ts` acessam `prisma.promocao.*`, `prisma.promocaoServico.*`, `tx.promocao*` ou SQL cru com
  `agendamento_promocao` — lista fechada de arquivos, qualquer método; (b) o `PromocoesVigentesService` chama
  `recursoLiberado` antes do acesso e devolve `[]` sem ele (teste de unidade: mock do Prisma sem nenhuma chamada a
  `promocao` quando falso); (c) nenhum arquivo alcançável **por import transitivo** a partir de `publicRoutes.ts`
  (nem do `CriarHoldService`/`ListarServicosPublicoService`/`AnotarPrecoNosSlotsService`) importa os serviços do CRUD
  — pelo grafo de imports, como o `cobranca.gate.spec.ts`; (d) fixture que reprova cada regra (um `promocao.count`
  num arquivo de fora; um import transitivo do CRUD). No `promocoesPublico.http.spec.ts`: tenant **Básico com
  promoção guardada que cobriria o slot** ⇒ `/servicos` com `emPromocao: false`, `/slots` sem `promocao`, hold cheio.
- **G3 (superfície/dinheiro):** acrescentar ao `HoldCriado` um total do servidor (`valorTotalCentavos`, e o cheio por
  item se a tela quiser o riscado — sem nome/id da promoção), sempre presente, independente do `pagamento`; o agendar
  mostra **só** ele depois do hold, com a frase do R-1 quando difere do carrinho. No `CriarHoldService`, o desconto
  substitui o `valorCentavos` do próprio `ItemResolvido`, para gravação (`:292`) e oferta (`:320`) lerem o mesmo
  número. Teste: promoção pausada entre `/slots` e hold, pagamento desligado ⇒ hold devolve o total cheio; e com
  pagamento ligado, `pagamento.valorServicosCentavos === valorTotalCentavos`.

**De custo baixo (recomendados)**

- **G1 (isolamento):** no `AtualizarPromocaoService`, primeiro `updateMany({ where: { id, tenantId } })` com `count
  === 0` ⇒ 404, **depois** `deleteMany`/`createMany` dos vínculos, tudo na transação. No `promocoes.http.spec.ts`, o
  PUT por id alheio afirma também que nenhuma linha de `agendamento_promocao_servicos` com `promocaoId` alheio foi
  criada. (Opcional, defesa em profundidade: FK composta `(promocaoId, tenantId) → Promocao(id, tenantId)`.)
- **G4:** caso no T12 com o mesmo instante enviado como `…T17:00:00Z` e `…T14:00:00-03:00` ⇒ o mesmo preço; e um
  instante válido com offset não canônico ⇒ ou o mesmo preço, ou 409 do motor — nunca o desconto de outra faixa.
- **G5:** no `/slots` e no hold, ler as vigentes já filtradas pelo serviço (`OR: [{ todosServicos: true }, { servicos:
  { some: { tenantId, servicoId } } }]`, vínculos com `where: { tenantId, servicoId }`); no `/slots`, não ler nada
  quando o motor devolveu `dias` vazio, e usar o intervalo **efetivo** dos dias devolvidos (não o `de`/`ate` cru). No
  hold, ler o intervalo `[menor dia, maior dia]` dos itens — o carrinho pode cruzar dias (`CriarHoldService.ts:153`), e
  "o dia dos itens" (`plan.md:106-107`) no singular daria o preço cheio ao segundo dia mostrado com desconto.
- **G6:** reescrever o critério do T12: "sem o Premium ⇒ resposta igual à de um Premium sem promoção valendo"
  (`emPromocao: false` presente, sem `promocao` nos slots, hold cheio).
- **G7:** o `AnotarPrecoNosSlotsService` relê o serviço por `{ id, tenantId }` com `tiposDoServicoSelect(tenantId)`;
  nenhum cache das vigentes (ou com `tenantId` na chave) — registrar no plano.

## Riscos aceitos sugeridos (abaixo de média)

- **RA-1 — Oráculo de tempo do plano.** O Básico pula a consulta das promoções (`plan.md:93-94`); o Premium sempre a
  faz, mesmo sem promoção. Com muitas amostras (sob o limitador de leitura) dá para estimar ~1 ms de diferença e
  inferir "é Premium" de um estabelecimento sem promoção publicada. Ruidoso, dado comercial de baixo valor, e o próprio
  desenho da 0039 aceita que a promoção publicada revele o plano. Mitigar exigiria ler as promoções sem o recurso, o
  que contraria o (b) do gate.
- **RA-2 — Desce de plano entre o hold e o confirmar/pagar.** O preço congelado no hold vale (D4); janela de 5 min.
- **RA-3 — Reconstrução da regra pela grade.** Amostrando slots dá para deduzir dias/faixa/percentual da promoção; é o
  preço que o lojista publicou.
- **RA-4 — Líquido do lojista com preço no piso** (tarifa fixa do cartão sobre R$ 1,00): decisão comercial do lojista.
- **RA-5 — Vínculo sem FK composta** (mesmo padrão aceito em `ServicoTipo`/`ProfissionalServico`), se o G1 opcional não
  for adotado.
