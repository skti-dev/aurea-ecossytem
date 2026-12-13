# [0003] Agendamento público — tela do consumidor-final + hold (Redis) + token self-service

- Status: concluída
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui

## Problema / motivação

A 0002 entregou o **motor de slots** (`CalcularSlotsService`) e a 0007 o **expediente
efetivo** — mas os dois só existem na **superfície privada** (painel). O
**consumidor-final** (cliente do estabelecimento, **anônimo**) ainda **não consegue
agendar**: não há tela pública, não há entidade de **reserva**, não há proteção contra
**overbooking** em corrida, e os dois ganchos que a 0002/0007 deixaram prontos continuam
**no-op**:

- `ReservasOcupadasProvider` (0002) retorna `[]` → o motor oferece horários que já
  poderiam estar tomados.
- `VerificarAgendamentosAfetadosService` (0007) não faz nada → alterar expediente/bloqueio
  que invalide uma reserva marcada passa batido (deveria ser erro).

Esta feature entrega o **fluxo ponta-a-ponta do consumidor-final** pelo **link público**
do estabelecimento (`apps/agendar`): ver serviços/profissionais/horários livres, **segurar**
um horário durante o checkout (**hold** com TTL no Redis, contra corrida), **confirmar** a
reserva, e depois **consultar/cancelar** a própria reserva por um **token self-service** —
tudo **sem conta**. E **liga os dois ganchos** à entidade de reserva recém-criada.

Notificações (WhatsApp/e-mail de confirmação) são a **0006** — aqui só o estado e o token.
Gestão/calendário no painel é a **0004**; upload/white-label é a **0005**.

## Resultado esperado (critérios de aceite)

Dado um estabelecimento (tenant) com **assinatura ativa/trial** de `agendamento` e um
**slug** de link público:

### Leitura pública (reutilizando o motor da 0002)
- **Catálogo mínimo:** o consumidor lista **serviços** (nome, descrição, duração, valor) e
  **profissionais** (nome) do estabelecimento — **exposição mínima**: nunca `bufferMin`,
  `tenantId`, config interna, nem dado de outro tenant.
- **Horários livres:** `GET public/:tenantSlug/slots?profissionalId&servicoId&de&ate`
  devolve os mesmos instantes livres da 0002, **reutilizando `CalcularSlotsService`** (o
  cálculo **não é reimplementado**). O tenant vem **do slug do link**, nunca de header/param
  do usuário.
- **Só instantes livres:** a resposta pública expõe apenas `{ inicio, fim }` livres — nunca
  bloqueios, reservas de terceiros, nomes de outros consumidores, nem estrutura interna.

### Reserva + hold (Redis) — anti-overbooking em corrida
- **Segurar (hold):** `POST public/:tenantSlug/reservas/hold { profissionalId, servicoId,
  inicio }` **revalida no servidor** que `inicio` é um slot **livre agora** (via
  `CalcularSlotsService` — nunca confia no instante do cliente), **trava o slot atomicamente
  no Redis** (`SET NX` com TTL) e cria uma `Reserva` com status **`hold`** e `expiraEm =
  agora + TTL`. Devolve `{ reservaId, expiraEm }` (+ segredo de hold para confirmar).
- **Corrida:** dois pedidos simultâneos de hold no **mesmo** `(profissional, instante)` →
  **só um** obtém o lock (`SET NX`); o outro recebe **409 `SLOT_EM_HOLD`**. O slot fica
  indisponível para novos holds enquanto o TTL não expira.
- **Confirmar:** `POST public/:tenantSlug/reservas/:reservaId/confirmar { nome, contato,
  segredoHold }` valida que o hold **ainda é válido** (Redis dono pelo segredo **e**
  `expiraEm > agora` **e** status `hold`), grava os dados do consumidor, vira status
  **`confirmada`**, **revela o token self-service** (gerado já no hold — a coluna `token` é
  não-nula desde a criação) e libera o lock efêmero (o slot passa a ser protegido pela
  reserva confirmada no banco). Devolve `{ token, reserva }`.
- **Expirar:** hold não confirmado dentro do TTL → o lock Redis expira e a `Reserva`
  status=`hold` com `expiraEm` no passado é tratada como **inativa** (não ocupa mais o
  slot). Sem job obrigatório: a expiração é natural (Redis TTL + filtro `expiraEm > agora`).

### Token self-service (sem conta)
- **Consultar:** `GET public/:tenantSlug/reservas/token/:token` devolve a **visão mínima**
  da própria reserva (serviço, profissional, `inicio/fim`, status, dados do consumidor que
  ele mesmo informou) — busca **sempre** por `{ tenantId, token }` (nunca só `token`).
- **Cancelar:** `POST public/:tenantSlug/reservas/token/:token/cancelar` vira status
  **`cancelada`** (libera o horário para novos agendamentos). Idempotente-ish: cancelar já
  cancelada não erra de forma destrutiva.
- **Token opaco e inadivinhável:** aleatório (`crypto`), único; não vaza `tenantId` nem
  identifica outros consumidores.

### Ligar os ganchos (0002/0007) à entidade real
- **`ReservasOcupadasProvider` real:** passa a descontar **reservas confirmadas + holds
  ativos** (`status = confirmada` **ou** (`hold` **e** `expiraEm > agora`)), **sempre**
  filtrando por `tenantId` (+ `profissionalId` + janela). O motor deixa de oferecer horário
  já tomado — inclusive na revalidação do próprio hold.
- **Guard `AGENDAMENTO_AFETADO` real:** alterar **expediente** (geral, específico, trocar
  modo) **ou** criar **bloqueio** que **invalide** uma reserva marcada (confirmada ou hold
  ativo, futura) → **erro 409 `AGENDAMENTO_AFETADO`** (nunca salva por cima). A checagem
  **materializa** a reserva e a compara com o expediente/bloqueio proposto **reutilizando a
  projeção de `motor/tempo.ts`** (`projetarLocalNoFuso` + `intervalosSobrepoem`) — **sem
  duplicar** a lógica de instante no fuso.

### Tela pública (apps/agendar)
- Fluxo mobile-first: **serviço → profissional → dia/horário → dados (nome/contato) →
  confirmar**, e uma página de **consulta/cancelamento por token**. Trata **429/4xx** com
  mensagens claras (PT-BR). Envia o tenant como `x-tenant-slug` (cliente já existe).

### Invariantes (todas)
- **Isolamento:** público resolve o tenant **pelo slug**; **toda** query de reserva e de
  ocupação filtra por `tenantId`; token consultado por `{ tenantId, token }`. Cross-tenant
  (slug de A + profissional/serviço/token de B) → **404/vazio**, nunca vaza.
- **Entitlement:** cadeia pública `withTenant (slug) → ensureEntitlement("agendamento")`;
  tenant sem assinatura ativa/trial → **402 `ENTITLEMENT_REQUIRED`**.
- **Endurecimento:** rate-limit por IP na superfície pública, validação forte com zod,
  **anti-abuso** (honeypot no hold + teto de holds ativos por IP via Redis), exposição
  mínima.

## Escopo

- **Dentro:**
  - **contracts:** DTOs públicos de catálogo mínimo, `StatusReserva`, `CriarHoldInput`
    (+ honeypot), `HoldCriado`, `ConfirmarReservaInput`, `ReservaPublica`. Reuso de
    `Slot`/`SlotsDoDia`/`ConsultarSlotsResponse`/`ConsultarSlotsQuery` (0002).
  - **api:**
    - Modelo Prisma **`Reserva`** (+ enum `StatusReserva`) com `tenantId` + índices; migration.
    - **Router público** `public/:tenantSlug/...` com cadeia `rateLimit → withTenant →
      ensureEntitlement("agendamento")` (sem `ensureAuthenticated`).
    - Rotas públicas: catálogo mínimo (serviços/profissionais), **`GET /slots`** reutilizando
      `CalcularSlotsService`, **hold**, **confirmar**, **consultar/cancelar por token**.
    - **Redis** como dependência nova: abstração `HoldStore` (interface) + impl Redis
      (`ioredis`) + **fake em memória para testes**; env `REDIS_URL`; serviço no
      `docker-compose`; registro no `container.ts`.
    - **Ligar** `ReservasOcupadasProvider` real (troca o no-op) e o **guard real**
      `VerificarAgendamentosAfetadosService` (reusa `motor/tempo.ts`), incluindo novo
      call-site em `CriarBloqueioService`.
    - Rate-limiter público (modelo `authRateLimiter.ts`) + honeypot + teto de holds por IP.
    - Testes Vitest rigorosos (ver abaixo).
  - **agendar:** roteamento por slug + telas do fluxo (catálogo → slots → dados → confirmar)
    e página de token (consultar/cancelar); hooks TanStack Query; tratamento de erro/rate-limit.
- **Fora:**
  - **Notificações** (WhatsApp/e-mail de confirmação/lembrete) — **0006**.
  - **Gestão/calendário** da agenda no painel (ver/editar/cancelar reservas pelo assinante) —
    **0004**.
  - **Upload/white-label** (logo, mídia dos serviços na tela pública) — **0005**.
  - Conta/login do consumidor, remarcação (reschedule), pagamento online — fora da v1.
  - Job de limpeza de holds expirados (não é necessário para correção; expiração é natural).
  - Reserva **múltipla/carrinho** (um serviço por vez na v1).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant da superfície pública vem **exclusivamente do slug**
  (`withTenant` já resolve `:tenantSlug`/`x-tenant-slug` quando não há `req.user`), nunca de
  param/header controlado pelo consumidor. `Reserva` carrega `tenantId` + índice. **Toda**
  leitura/escrita de reserva, o `ReservasOcupadasProvider` e a materialização do guard usam
  `{ tenantId, ... }` no `where`. Consulta/cancelamento por token é `findFirst({ tenantId,
  token })` — **nunca** `findUnique({ token })` sozinho (senão o token viraria chave global
  cross-tenant). `profissionalId`/`servicoId` recebidos são validados como do tenant (o
  `CalcularSlotsService` já faz `findFirst({ id, tenantId })` → 404).
- **Entitlement:** o router público aplica `ensureEntitlement("agendamento")` **depois** de
  `withTenant`, a **todas** as rotas públicas (leitura e escrita). Sem assinatura ativa/trial
  → 402 antes do handler. (Nota de risco: isso fecha também o self-service por token quando a
  assinatura do tenant caduca — ver Riscos.)
- **Superfície pública endurecida:** primeira superfície `public/*` do projeto. Endurecimento
  obrigatório: **rate-limit** por IP (limites mais apertados nas rotas de **criação**:
  hold/confirmar), **validação forte** com zod em toda entrada, **anti-abuso** (honeypot no
  hold; teto de holds ativos por IP via contador Redis com TTL), **exposição mínima** (só o
  necessário para agendar; nunca dado interno do estabelecimento nem de outro tenant). O hold
  **revalida o slot no servidor** — o cliente não escolhe um instante arbitrário.

## Impacto por app

- **contracts (@aurea/contracts):** em `src/modules/agendamento/index.ts` — DTOs públicos de
  catálogo, `StatusReserva`, `CriarHoldInput`, `HoldCriado`, `ConfirmarReservaInput`,
  `ReservaPublica`; reuso dos DTOs de slot da 0002.
- **api:** modelo `Reserva` + migration; router e rotas públicas; `HoldStore` (Redis) +
  infra; troca do `ReservasOcupadasProvider` no-op pela impl real; guard real reusando
  `motor/tempo.ts` + novo call-site em bloqueio; rate-limiter público + anti-abuso; registro
  no `container.ts`; env `REDIS_URL`; serviço Redis no `docker-compose`; testes.
- **painel:** **nenhum** (gestão da agenda é 0004).
- **agendar:** roteamento por slug; telas do fluxo de agendamento + página de token; hooks e
  cliente de API públicos; tratamento de erro/rate-limit; PT-BR.

## Contratos de API envolvidos

Base pública (todas sob `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")`):

- `GET  /modules/agendamento/public/:tenantSlug/servicos` → `ServicoPublico[]`.
- `GET  /modules/agendamento/public/:tenantSlug/profissionais?servicoId=` → `ProfissionalPublico[]`.
- `GET  /modules/agendamento/public/:tenantSlug/slots?profissionalId&servicoId&de&ate`
  → `ConsultarSlotsResponse` (reuso 0002; `ConsultarSlotsQuery` sem `tenantSlug`).
- `POST /modules/agendamento/public/:tenantSlug/reservas/hold` (`CriarHoldInput`) → `HoldCriado`.
- `POST /modules/agendamento/public/:tenantSlug/reservas/:reservaId/confirmar`
  (`ConfirmarReservaInput`) → `{ token: string, reserva: ReservaPublica }`.
- `GET  /modules/agendamento/public/:tenantSlug/reservas/token/:token` → `ReservaPublica`.
- `POST /modules/agendamento/public/:tenantSlug/reservas/token/:token/cancelar` → `ReservaPublica`.

Erros tipados: `SLOT_INDISPONIVEL` (409), `SLOT_EM_HOLD` (409), `HOLD_EXPIRADO`/`HOLD_INVALIDO`
(409/410), `RATE_LIMITED` (429), `MUITOS_HOLDS` (429), `AGENDAMENTO_AFETADO` (409, guard),
`ENTITLEMENT_REQUIRED` (402), `TENANT_NOT_FOUND` (404), `VALIDATION_ERROR` (400).

## Notificações (WhatsApp / e-mail)

**Nenhuma nesta feature.** A confirmação/lembrete por WhatsApp/e-mail é a **0006**. Aqui só o
**estado** da reserva e o **token** de self-service.

## Riscos / questões em aberto

- **Redis é dependência nova (infra):** primeiro uso de Redis no projeto. Introduzido atrás
  de `HoldStore` (interface) para testar com **fake em memória** sem subir Redis. Precisa de
  serviço no `docker-compose`, `REDIS_URL` no env e deploy provisionar Redis (deploy ainda é
  manual — `context-map.md:52`). **Modo de falha a travar no gate:** Redis indisponível no
  **hold** deve ser **fail-closed** (não segurar → não agendar) — nunca fail-open (agendar sem
  lock = risco de overbooking). Diferente do fail-open dos feriados (0002), porque aqui a
  corrida é o ponto.
- **Fonte de verdade do slot ocupado = banco; Redis = trava atômica da seção crítica.** O
  `ReservasOcupadasProvider` lê ocupação **do Postgres** (confirmadas + holds ativos), não do
  Redis — mantém o isolamento por tenant em SQL e evita `SCAN` no caminho do motor. O Redis só
  arbitra a corrida no instante do hold (`SET NX`). Decisão a confirmar no gate.
- **Guard: assinatura muda e ganha call-site novo.** Tornar o guard real exige que os **3**
  chamadores atuais (definir geral, definir específico, trocar modo) passem o **estado
  proposto** (faixas novas) e adicionar um **4º** call-site em `CriarBloqueioService`
  (bloqueio que cobre uma reserva marcada = 409). Custo real de refactor + atualizar os testes
  no-op da 0007. Alternativa (checar dentro da transação, pós-escrita) foi descartada por
  exigir threading do client de transação pelo resolver — ver plano.
- **Entitlement fecha o self-service quando a assinatura caduca.** Aplicar
  `ensureEntitlement` a **todas** as rotas públicas (invariante 2) implica que, se a
  assinatura do tenant expira, o consumidor **não consegue nem cancelar** pelo token (402).
  Aceitável v1 (superfície pública inteira fecha), mas **decisão do gate**: manter estrito ou
  abrir exceção só para cancelar.
- **Hold sem dados do consumidor.** No fluxo escolhido o hold trava o slot **antes** de
  coletar nome/contato (coletados no confirmar). O teto de holds por consumidor não é
  aplicável no hold; o anti-abuso do hold é **honeypot + rate-limit por IP + teto de holds
  ativos por IP** (contador Redis com TTL) — IP **não** é persistido no banco (fica só no
  Redis, efêmero). Decisão de UX/anti-abuso a confirmar no gate.
- **Relógio e antecedência na revalidação.** O hold revalida o slot via `CalcularSlotsService`
  (usa o `Relogio` injetável da 0002) — a antecedência mínima/máxima e o desconto de ocupação
  valem no instante do hold, fechando a janela entre "ver slots" e "segurar".
- **Semântica de fronteira preservada:** colisão de reserva/hold usa `intervalosSobrepoem`
  semiaberto `[inicio, fim)` da 0002 — reserva que começa exatamente no fim de outra **não**
  conflita. Coberto por teste.
- **Overbooking por caminhos concorrentes:** dois holds no mesmo instante são barrados pelo
  `SET NX`; confirmar re-verifica dono+validade do hold; e o `ReservasOcupadasProvider` real
  remove o instante dos slots ofertados assim que há hold ativo/confirmada. Teste de corrida
  fixa "só um confirma".
- **Migration nova:** `Reserva` + enum `StatusReserva`. Sem alterar tabelas existentes
  (adição pura). Rollback = drop da tabela/enum.
- **Ordem de montagem dos routers (achado dos validadores):** o router privado já cobre o
  prefixo `/modules/agendamento` inteiro com `ensureAuthenticated`; se o `publicRoutes` for
  registrado **depois**, `/public/*` cai no privado e devolve **401** (falha **fechada**, sem
  vazamento). Mitigação obrigatória: registrar o `publicRoutes` **antes** do privado (ou
  escopar o privado) e manter **toda** rota pública **dentro** do `publicRoutes`. Ver plano.
- **Canonização do instante do hold (achado dos validadores):** `inicio` do cliente deve ser
  **parseado para instante numérico** e usado (canonizado) tanto na chave do lock Redis
  quanto na checagem de pertinência ao slot — **nunca** comparar/derivar a chave por string
  ISO crua (`Z` vs `-03:00` gerariam chaves distintas → risco de overbooking). O "dia" de
  `inicio` é derivado no **fuso do tenant**. Ver plano.
- **Guard não cobre mudança de config (limitação v1 conhecida):** o guard liga em
  expediente/bloqueio (os 4 pontos do escopo). Alterar `timezone`/`atendeFeriadosNacionais`/
  `antecedenciaMaxDias` (via `AtualizarConfigService`) também pode invalidar reserva marcada —
  fica **fora** desta feature (documentado; evolução futura).
