# [0004] Ciclo de vida da assinatura: o trial acaba, e acabar tem UX

- Status: em implementação
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui

> Item **#16a** do `specs/system/roadmap.md` — a metade **independente de gateway** do #16
> (Stripe Billing). Checkout, webhook, portal e preço ficam para a **0005 (#16b)**.

## Problema / motivação

O entitlement (invariante 2) está modelado, é checado em toda rota de módulo e devolve 402
corretamente. Só falta uma coisa: **ele nunca deixa de valer**.

**(1) O trial é infinito.** A coluna `trialEndsAt` existe (`apps/api/prisma/schema.prisma:285`)
e **ninguém escreve nela** — `CriarEstabelecimentoService` cria a `Subscription` só com
`status: "trial"` (`CriarEstabelecimentoService.ts:88`) — e **ninguém lê**: `assertAtiva` libera
qualquer linha `trial`, sem olhar data (`EntitlementsService.ts:18-22`). Qualquer pessoa que se
cadastre pelo onboarding self-serve tem o módulo de agendamento **de graça, para sempre**. Não
existe hoje nenhum caminho pelo qual um tenant deixe de ter acesso — nem por tempo, nem por
falta de pagamento.

**(2) O 402 não tem dono no painel.** O `agendar` mapeia `ENTITLEMENT_REQUIRED` para uma frase
amigável (`apps/agendar/src/lib/format.ts:51`); o **painel não trata o código**. `codigoErro`
existe (`apps/painel/src/lib/erros.ts:12`) mas nenhuma tela reage a 402, e não há rota de
assinatura em `routes.tsx`. Se o acesso caísse hoje, o lojista veria as telas do painel
quebrando uma a uma em toast genérico, **sem saber por quê nem o que fazer**.

**(3) O consumidor-final leva o erro cru.** Com o entitlement caído,
`ensureEntitlement("agendamento")` (`publicRoutes.ts:44`) derruba **todas** as rotas públicas.
O cliente que abre o link recebe `"Este estabelecimento não está com o agendamento ativo."` num
toast — sem tela, sem explicação, sem alternativa. Ele não tem nada a ver com o pagamento do
lojista.

**(4) Compromissos já assumidos evaporam em silêncio.** `ProcessarNotificacaoService` revalida o
entitlement por job e **descarta sem retry** no 402 (`ProcessarNotificacaoService.ts:41-47`).
Ou seja: no dia em que o acesso cair, quem já agendou para semana que vem simplesmente **não
recebe o lembrete** — e o link de self-service que já foi enviado por e-mail também morre (as
rotas de token estão sob o mesmo `ensureEntitlement`). Quem paga o preço da inadimplência do
lojista é o cliente dele, e ninguém é avisado.

### Premissa refutada durante a investigação

A tese inicial de que **`TenantStatus` seria código morto está ERRADA**. `withTenant` já checa
`tenant.status !== "ativo"` e devolve 404 `TENANT_NOT_FOUND`
(`apps/api/src/shared/http/middlewares/withTenant.ts:22`), nas **duas** superfícies, **antes** do
`ensureEntitlement` (ordem obrigatória de `invariantes.md`). Há cobertura:
`reservas.http.spec.ts:65` (público) e `AutenticarAssinanteService.spec.ts:66` (login).

**Consequência de escopo:** a decisão "`suspenso` tem precedência sobre a `Subscription`"
**já é verdade hoje, de graça**, pela ordem dos middlewares. Não há trabalho a fazer nesse ponto
— só um teste que **trave** a precedência, para ela não se perder numa refatoração futura.

## Resultado esperado (critérios de aceite)

**A) O trial acaba**

1. Onboarding grava `trialEndsAt = agora + 14 dias`.
2. `assertAtiva` só libera `trial` dentro do prazo **+ 7 dias de graça**. Passou disso ⇒ 402.
3. Durante a graça o acesso **continua funcionando** — graça é aviso, não bloqueio.
4. Tenants que já existem recebem `trialEndsAt` contado **da data da migration**, nunca do
   `createdAt`: ninguém acorda cortado.

**B) O lojista entende e tem para onde ir**

5. Tela **Assinatura** no painel mostra o estado (`em teste` · `em graça` · `vencida` · `ativa`),
   a data-limite e quantos dias faltam. **Sem preço** (não definido — é a 0005).
6. Faixa de aviso no layout nos **últimos 3 dias** do teste e durante **toda** a graça.
7. **PAYWALL:** sem assinatura valendo, as telas do módulo ficam inacessíveis e o lojista cai na
   tela de Assinatura — por guarda de rota, antes de a tela montar, e não só por 402 tardio.
   A navegação do módulo **some** das duas barras: aba que só devolve ao paywall é porta trancada.
8. Qualquer 402 no painel leva à tela de Assinatura, e não a um toast genérico (rede para o acesso
   que cai no meio de uma sessão já aberta).
9. A tela de Assinatura **funciona com o acesso vencido** — é justamente quando ela importa — e
   diz o que continua valendo (agendamentos já marcados, avisos aos clientes, link de token).

**C) O consumidor-final vê uma tela, não um erro**

9. Link público de tenant vencido abre uma tela explicativa ("o agendamento online deste
   estabelecimento está indisponível no momento; entre em contato direto"), com a identidade
   visual preservada.
10. A tela **não revela** que o motivo é assinatura/pagamento — exposição mínima (invariante 3).

**D) Compromisso assumido é honrado**

11. Confirmações e lembretes de reservas **que já existem** continuam sendo enviados com o
    entitlement vencido.
12. O link de self-service por token (**consultar** e **cancelar**) continua funcionando com o
    entitlement vencido — o e-mail que enviamos não pode apontar para uma página morta.
13. Reserva **nova** continua bloqueada (hold/confirmar sob entitlement).
14. A carve-out vale por no máximo **90 dias após o fim do acesso**; depois disso, notificação e
    token voltam a exigir entitlement. É o que torna a cauda limitada **por construção** — ver
    ajuste A1 do `critique.md`.
15. Tenant `suspenso` (`TenantStatus`) **para tudo**, inclusive notificação e token — suspensão é
    o freio de abuso da plataforma, não uma questão de cobrança.

## Escopo

- **Dentro:** prazo de trial · período de graça · leitura do prazo no `assertAtiva` · carve-out de
  notificação e token · endpoint e tela de assinatura no painel · tratamento de 402 logado · tela
  de indisponibilidade no `agendar` · backfill · kill-switch de enforcement · testes.
- **Fora:** Stripe (checkout/webhook/portal/`stripe_customer_id`) · preço e `ModuleCatalog.preco` ·
  cobrança, nota fiscal, dunning · e-mail de aviso de vencimento (só painel nesta spec) · área
  administrativa para estender prazo pela UI (**é o #15**) · máquina de estados de cobrança
  própria (seria retrabalho quando o Stripe virar fonte de verdade).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nada muda de forma. `GET /assinatura` lê a `Subscription` pela PK
  composta `(tenantId, moduleKey)` com o `tenantId` vindo de `req.tenant` (resolvido do usuário
  autenticado). O worker de notificação já carrega só `tenantId`/`reservaId` e relê tudo por
  `tenantId`. Nenhum modelo novo.

- **Entitlement:** é o **coração** desta spec — o gate deixa de ser decorativo. Duas exceções
  deliberadas, ambas documentadas e escopadas:
  - `GET /assinatura` roda **sem** `ensureEntitlement` (como o onboarding). Um gate que bloqueia
    a única tela capaz de explicar o bloqueio seria um beco sem saída.
  - Notificação de reserva pré-existente e rotas de token trocam `assertAtiva` por checagem de
    **`TenantStatus`**. Justificativa: nenhuma delas **cria ocupação nova** — as rotas de token só
    **consultam** e **cancelam** (`publicRoutes.ts:118-137`; não existe reagendar por token), e
    cancelar *reduz* uso. O lojista **não tem como lucrar** com a exceção, então ela não vira
    fresta de tier grátis. **Limite temporal (A1):** a exceção expira **90 dias após o fim do
    acesso**. Sem esse teto a cauda seria finita mas de duração indeterminada, porque
    `antecedenciaMaxDias` não tem máximo no contrato
    (`packages/contracts/src/modules/agendamento/index.ts:180`) — um tenant poderia deixar
    reservas a 10 anos e nos custear e-mail até lá. Cenário completo no `critique.md`.
  - **Efeito colateral registrado:** com a carve-out, `POST token/cancelar` — rota **pública e
    anônima** — dispara e-mail de saída (`CancelarReservaPorTokenService.ts:50-52`) para um tenant
    sem assinatura. Fechado por idempotência (só na transição real, `:49`), pelo throttle por
    destino/tenant e pelo teto de 90 dias.

- **Superfície:** ambas. Na pública, nada de rate-limit ou validação muda; o cuidado novo é de
  **exposição mínima** — a tela de indisponibilidade e o 402 público **não podem** vazar situação
  financeira/comercial do tenant para um anônimo. As rotas de token saem do `ensureEntitlement`
  mas **permanecem** sob `rateLimitPublicoLeitura`/`Criacao` e `withTenant`.

## Impacto por app

- **api:** `trialEndsAt` no onboarding; `assertAtiva` passa a derivar estado; novo
  `GET /assinatura`; `ProcessarNotificacaoService` troca o gate; split do router público em dois
  grupos; migration de backfill; env de kill-switch; testes.
- **painel:** rota + tela `Assinatura`; faixa de aviso no `AppLayout`; interceptor de 402 no
  cliente axios.
- **agendar:** tela de indisponibilidade em `AgendarPage` no 402 (o `TemaTenant` fica intacto —
  ele já tolera erro por design e não deve virar guard).
- **contracts:** estado derivado da assinatura como **função pura compartilhada** + schema da
  resposta do painel.

## Contratos de API envolvidos

- **Novo:** `GET /assinatura` → `AssinaturaPainel`.
- **Novo em `@aurea/contracts/core`:** `EstadoAssinatura`, `AssinaturaPainel`,
  `derivarEstadoAssinatura()` (pura — a **mesma** função decide o 402 na api e o rótulo no
  painel; sem duas verdades).
- **Sem mudança de shape:** `Entitlement`, `TenantPublic`, `OnboardingResponse`.

## Notificações (WhatsApp / e-mail)

Nenhuma notificação nova nesta spec. O que muda é **quando** as existentes deixam de sair: hoje
param no vencimento do entitlement; passam a parar só se o tenant for `suspenso`.

Aviso de vencimento por e-mail ficou **fora** — o painel avisa, e um canal de e-mail transacional
do *core* não existe (achado da 0015: o motor de e-mail vive em
`modules/agendamento/services/notificacoes/`, e o gatilho para promovê-lo a `core` é o **2º
módulo que notifica**, não este caso).

## Riscos / questões em aberto

1. ~~**Bloquear sem ter como pagar** — mitigado por um kill-switch de enforcement.~~
   **REVISTO (decisão do Augusto, 2026-08-18): o kill-switch foi REMOVIDO.** Ele resolvia o
   problema errado: para não precisar mostrar uma tela de bloqueio, deixava *todos* os tenants
   com acesso liberado por tempo indeterminado — ou seja, a feature inteira ficaria inerte em
   produção. A resposta certa para "cortado sem saber o que fazer" é **um paywall que diz o que
   fazer**, não desligar o corte. Sem assinatura valendo, o painel bloqueia as telas do módulo e
   leva à tela de Assinatura, que explica a situação e aponta o canal de contato. Enquanto a 0005
   não existe, o caminho de reativação é atendimento humano + `UPDATE` no banco — explícito e
   pontual, em vez de uma trava global desarmada.
2. **`trialEndsAt` nulo ⇒ libera (fail-open) deliberado.** Uma `Subscription` `trial` sem prazo é
   tratada como liberada. Cortar por dado ausente puniria o tenant por um erro nosso, e o gate é
   de **cobrança**, não de segurança (isolamento e superfície não dependem dele). O backfill
   garante que não sobre nenhuma; um teste trava o comportamento para ele ser **escolha**, não
   descuido. **Ajuste A2 do guard:** somado ao kill-switch, passam a existir *duas* formas de o
   gate não valer sem ninguém notar — por isso o arranque **loga** quando o enforcement está
   desligado, e há teste afirmando que o backfill não deixa linha nula.
3. **A carve-out enfraquece a invariante 2 na letra.** Aceita conscientemente, com limite provado
   (§ Invariantes). O risco real é **erosão futura**: alguém adicionar uma rota ao grupo sem
   entitlement por conveniência. Mitigação: os dois grupos ficam explicitamente nomeados e
   comentados no router, e há teste HTTP afirmando **quais** rotas exigem entitlement e quais não.
4. **14 + 7 = 21 dias de acesso grátis.** Foi a escolha registrada; vale revisitar com dados reais
   de conversão quando o #16b estiver vendendo.
5. **Fuso do prazo.** `trialEndsAt` é `DateTime` em UTC; o painel exibe no fuso do navegador. Com
   granularidade de dias e 7 de graça a borda não é material — mas "dias restantes" precisa ser
   calculado por **data local**, senão o lojista vê "0 dias" com o dia ainda válido.
6. **Sem pipeline de deploy** (context-map §7): a migration de backfill é manual e precisa rodar
   **antes** de o enforcement ligar. Se inverter, o item 2 (fail-open) é a rede de proteção — mas
   a ordem correta continua sendo migration → deploy.
