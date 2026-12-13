# invariantes-guard — [0019] Teto da janela de agendamento

- Alvo: `spec.md`, `plan.md` e `tasks.md` desta pasta, contra o código de `staging` (568cc78).
- Data: 2026-09-24. Modo: adversarial, tentando furar cada invariante com o plano já implementado.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** (A2) |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO com ajustes** (A1, A3) |

**Geral: GO com ajustes.** Não consegui montar nenhum cenário de violação com o plano
implementado. Achei um cenário **explorável hoje** (seção 3.1) que o `Math.min` do D2 fecha, mas o
teste planejado (linha de `400`) não exercita esse modo de falha. O A1 corrige isso.

---

## 3. Superfície pública (a invariante que a 0019 endurece)

### 3.1 Cenário explorável HOJE: o horizonte vira `"Invalid DateTime"` e o recorte desliga

**Estado:** o lojista salva `antecedenciaMaxDias = 100000000` (ou até `2147483647`). O zod aceita
(`contracts/.../agendamento/index.ts:180`, sem `.max()`) e **cabe no `Int` de 32 bits**
(`schema.prisma:247`), então não há `500`. A gravação é aceita.

**Efeito no motor** (`CalcularSlotsService.ts:102-106`):

```
DateTime.fromJSDate(agora,{zone}).plus({ days: 1e8 })  → isValid = false
.toFormat("yyyy-MM-dd")                                  → "Invalid DateTime"
ate > "Invalid DateTime"                                 → false para QUALQUER "dddd-dd-dd"
```

Confirmei com o Luxon do `apps/api` (node): de `1e8` a `3e9` dias, o `plus` devolve DateTime
inválido e `"9999-12-31" > "Invalid DateTime"` é `false`, porque `'9'` (0x39) < `'I'` (0x49). Com
isso, `ateEfetivo = ate`, e **o recorte ao horizonte é desligado em silêncio**. O
`gerarSlots.ts:56` não salva: `maxInstante = agoraMs + 1e8 × 86.400.000 ≈ 8,6e15` é número
finito, maior que qualquer slot do ano 9999.

**Entrada anônima:** `GET /public/.../slots?de=9999-11-01&ate=9999-12-31` (60 dias, passa no
`JANELA_MAX_DIAS`). Devolve slots no ano 9999. `POST /reservas/hold` com
`inicio: "9999-12-01T09:00:00-03:00"` (o `z.string().datetime()` aceita ano de 4 dígitos) revalida
via `CalcularSlotsService` com `de = ate = "9999-12-01"`, acha o slot e **reserva**. Resultado:
enumeração e reserva sem teto pela superfície pública.

**Com o plano:** `Math.min(config.antecedenciaMaxDias, 365)` roda **antes** do `plus`. O `plus`
nunca recebe mais que 365, e o horizonte é sempre válido. **O plano fecha o furo.** O teste
planejado, porém, usa uma linha de `400` (`tasks.md`, api, item 1). Com `400` o `plus` é válido
e o recorte civil já funcionava. O teste não distingue "Math.min presente" de "Math.min ausente
com um valor gigante", que é justamente o modo de falha real. Daí o **A1**.

### 3.2 Todos os caminhos passam pelo recorte? Sim

| Caminho | Passa por `CalcularSlotsService`? | Evidência |
|---|---|---|
| `GET public/slots` (anônimo) | sim, com `de`/`ate` do cliente | `publicRoutes.ts:97-103` |
| `POST public/reservas/hold` (anônimo) | sim, revalida CADA item com `de = ate = diaISO` | `CriarHoldService.ts:146-160` |
| `POST public/reservas/:id/confirmar` | não recalcula, mas só confirma um hold (TTL 5 min) já revalidado. O horizonte só anda para frente nesse tempo. | `CriarHoldService.ts:41`, `publicRoutes.ts:121-138` |
| Reagendar | **não existe por token** (só consultar/cancelar). O reagendar é privado e revalida via motor. | `publicRoutes.ts:140-160`, `ReagendarItemService.ts:79-85` |
| Horários do reagendamento (painel) | sim | `HorariosReagendamentoService.ts:39` |
| Prévia do painel | sim | `routes.ts:210` |

`gerarSlots` só é chamado em `CalcularSlotsService.ts:156` (grep em `apps/api/src`). O `agendar` não
lê a config: ela não é exposta em rota pública. A premissa "único ponto de leitura" se sustenta.

### 3.3 Recorte civil vs. por instante (coerência do `Math.min`)

O D2 passa **a mesma variável** ao `plus` e ao `gerarSlots`, então os dois recortes usam 365. Eles
diferem só na aritmética: o civil soma 365 dias de calendário no fuso, e o por instante soma
365 × 24 h. Testei no fuso `America/New_York`. Quando `agora` e o horizonte caem em lados
diferentes do DST (ex.: `agora` entre o início do DST de um ano e o do seguinte), os dois diferem
em 1 h. Como os dois filtros se aplicam em série (`ate ≤ horizonte` **e** `ini ≤ maxInstante`),
vale a interseção: a exposição nunca passa de 365 × 24 h. Não abre fresta. Isso já é o
comportamento de hoje.

Bordas conferidas, nenhuma furável:
- **`ate` no último dia:** `ateEfetivo = horizonte`, e o slot do dia do horizonte depois do
  horário de `agora` cai no `maxInstante` (`gerarSlots.ts:87`).
- **Fuso:** vem da config do tenant (`CalcularSlotsService.ts:85`), não do cliente. O offset do
  `inicio` do hold é canonizado para ms e reprojetado no fuso do tenant (`CriarHoldService.ts:97-117`).
- **Ano bissexto:** `plus({days:365})` é aritmética de calendário. 2024-01-01 + 365 = 2024-12-31.
- **`Math.min(NaN, 365)`** daria `NaN`, mas a coluna é `Int NOT NULL`, e o fallback
  (`ObterConfigService.ts:19`) devolve `60`. Não é alcançável.

### 3.4 Entradas públicas com inteiro sem `.max()`

Nenhuma. As entradas públicas são `ConsultarSlotsQuery` (uuid + `DataISO`), `CriarHoldInput`
(uuid + `datetime`, `max(5)` itens, honeypot `max(0)`), `ConfirmarReservaInput` (strings com
`max`) e `TokenParam`/`UuidParam` (`publicRoutes.ts:67-68`). Não há `z.number()` em entrada
anônima. Os inteiros sem teto do módulo (`ServicoInput.duracaoMin`, `bufferMin`,
`valorCentavos`) são escrita **privada**. Estouram para `500` no painel, mas não dão ao anônimo
nem janela maior nem amplificação. Um `duracaoMin`/`bufferMin` gigante **reduz** os slots, porque
`ini + dur <= fimFaixa` falha logo (`gerarSlots.ts:85`). A exclusão no "Fora" da spec está
correta quanto à invariante 3.

### 3.5 Achados pré-existentes, fora do escopo (registrar no roadmap, não bloqueiam)

- **O-1 — `DataISO` aceita data impossível, e a largura vira `NaN`.** A regex
  `^\d{4}-\d{2}-\d{2}$` (`index.ts:229-231`) aceita `2026-13-01`. Com `ate = "2026-13-01"`,
  `larguraDias` dá `NaN`, e `NaN > 62` é `false`: a checagem de janela é pulada
  (`CalcularSlotsService.ts:111-121`). **Não amplifica**, porque `gerarSlots` sai do laço com
  `cursor <= ultimo` inválido (`gerarSlots.ts:67`). Mas o `ReservasOcupadasPrisma` recebe
  `Invalid Date` em `inicio: { lt: ate }`, o que provavelmente vira um erro de validação do
  Prisma e um **500 numa rota pública** (não conferido contra o banco). É validação fraca da
  invariante 3. Não é introduzido nem tocado pela 0019. Sugestão: `.refine` de data real no
  `DataISO`.
- **O-2 — amplificação por faixas sobrepostas + `duracaoMin = 1`.** `DefinirDisponibilidadeInput`
  não barra faixas sobrepostas no mesmo dia (não há checagem em
  `services/disponibilidade/` além do bloqueio). Com até 70 faixas e `duracaoMin = 1`, um
  `GET public/slots` de 62 dias pode devolver centenas de milhares de slots, e um anônimo repete
  isso 60×/min (`rateLimitPublico.ts:11-12`). A causa é da config do lojista, não do anônimo.
  Cabe no item "outros inteiros sem teto" (um piso para `duracaoMin`) mais a deduplicação de
  faixas.

---

## 1. Isolamento por tenant

Tentativa: mandar `tenantId` no corpo do `PUT /config` para gravar a config de outro tenant.

- `routes.ts:246-252` passa `req.tenant!.id` (sessão, via `withTenant`).
- `AtualizarConfigService.ts:24-28` monta `create: { tenantId, ...dados }`, e **o spread vem
  depois do `tenantId`**. Se `dados` tivesse `tenantId`, **sobrescreveria** o da sessão no
  `create`. Hoje isso não acontece, porque `AgendamentoConfigInput` é um `z.object` com `strip`
  padrão e descarta a chave. A garantia, portanto, depende de um detalhe do zod que ninguém
  trava por teste. A 0019 mexe exatamente nesse schema (três `.max()`). Um `.passthrough()` ou
  `.catchall()` futuro reabriria o furo sem nenhum teste quebrar.
- O plano não adiciona consulta nova. O `where: { tenantId }` do `upsert` usa a sessão.

Não consegui montar cenário com o código atual. **GO com ajustes:** o A2 trava isso no teste HTTP
que o plano já cria.

## 2. Entitlement

- `/config` está sob `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento"))` (`routes.ts:82-86`), na ordem da invariante.
- O `config.http.spec.ts` planejado cobre 401 e 402 com a cadeia real, no padrão de
  `reservasPainel.http.spec.ts` (`createApp()` + prisma mockado). Lembrete de implementação: o
  `beforeEach` precisa de `prismaMock.user.findUnique` (`usuarioDaSessao()`), senão o
  `ensureAuthenticated` da 0007 derruba tudo em 401, e o 402/400 passam por motivo errado.
- **Carve-out (0004/0005):** o D4 só mexe em comentários. `DIAS_CARVE_OUT`, `carveOutAtiva`
  (`assinatura.ts:270-281`) e `ensureCarveOutOuEntitlement` ficam intactos, e as rotas de token
  continuam só consultando e cancelando. A relação 365 > 90 **não cria fresta**: a cauda continua
  limitada pelos 90 dias, não pelo horizonte, e hold/confirmar seguem sob `ensureEntitlement`.
  Consequência de produto (não de invariante): com horizonte acima de 90, as reservas marcadas
  entre o dia 90 e o 365 depois do fim do acesso perdem lembrete e link de token. Ver A3.

**GO.**

---

## Ajustes

### Obrigatórios

- **A1 — o teste do recorte tem de usar o valor que quebra o Luxon, não `400`.** Em `slots.spec.ts`,
  além (ou no lugar) da linha de `400`, usar `antecedenciaMaxDias: 2147483647` (máximo do `Int`,
  gravável hoje) e afirmar:
  (a) `de=ate` bem além de 365 dias (ex.: `2030-06-01`) devolve `dias: []` e não lê expediente.
  (b) Com o relógio de `slots.spec.ts` (`2024-01-01T00:00-03:00`), o recorte a 365 dá horizonte
  `2024-12-31` e `maxInstante = 2024-12-31T00:00-03:00`. Então `de=ate=2024-12-31` com expediente
  de dia **não tem slots**, e `de=ate=2024-12-30` tem. Isso prova que o `gerarSlots` recebeu o
  valor recortado (C3). Sem o recorte no `gerarSlots`, o dia 31 às 09:00 apareceria.
  É o único teste que cobre o furo explorável da seção 3.1.
- **A2 — travar o isolamento no `config.http.spec.ts`.** No caso 200, mandar no corpo
  `tenantId: "t2"` e afirmar que o `upsert` recebeu `where: { tenantId: "t1" }` **e**
  `create.tenantId === "t1"` (o `tenantId` do token). Uma linha a mais. Trava a ordem do spread em
  `AtualizarConfigService.ts:24-26`, que a 0019 torna mais visível ao mexer no schema. Nos casos
  400, afirmar também que o `upsert` não foi chamado, como já está no `tasks.md`.
- **A3 — o comentário do `DIAS_CARVE_OUT` não pode seguir prometendo cobertura total.**
  `assinatura.ts:42-43` diz que "o lojista de boa-fé com a agenda cheia fica inteiramente coberto"
  porque 90 > 60. Com teto de 365, isso só vale para horizonte ≤ 90. O D4 precisa reescrever essa
  frase, não só a do "não tem máximo". Deve dizer que a carve-out cobre o horizonte padrão (60) e
  que, acima de 90, a cauda é cortada de propósito. Sem isso, o C6 ("passam a dizer a verdade")
  não se cumpre. Nenhuma mudança de comportamento.

### Opcionais

- **O-A — falhar fechado se o horizonte for inválido.** Depois do `plus`, fazer
  `if (!horizonteDt.isValid) return { timezone: tz, dias: [] }`. Com o `Math.min` é inalcançável,
  mas é a defesa de profundidade contra o modo de falha "string mágica comparada
  lexicograficamente" se alguém mexer no recorte.
- **O-B — levar O-1 e O-2 (seção 3.5) ao roadmap**, junto do item novo "outros inteiros sem teto"
  que o DoD já prevê.
- **O-C —** o cabeçalho de `CalcularSlotsService.ts:36` ainda diz "Superfície: privada". Ao
  mexer no arquivo, vale citar que ele é o recorte da superfície pública.
