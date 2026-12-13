# [0039] Recurso por plano — a base do Premium

- Status: concluída — mergeada em `staging` em 2026-11-11 junto da `agendamento/0044`, que a provou no browser (aprovada
  pelo Augusto em 2026-11-10, com as R-5 e R-6 aceitas). Fica a T12: a conferência R-5 no Stripe de teste (`deploy.md`)
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Trilha 3 do roadmap ("spec de recurso por plano dentro do módulo"), pré-requisito do **#212** (promoções por
> serviço, data e hora) e do **#213** (assistente MCP). Número: `specs/core/features` termina na `0038`; as branches
> `fix/0039-…` e `fix/0040-…` são do eixo `agendamento`. **Regra do congelamento:** achado abaixo de severidade média
> vai para "Riscos aceitos".

## Problema / motivação

Hoje o entitlement é por **módulo**: assinar = habilitar o módulo inteiro, e o plano (`Subscription.planoKey`) não
muda nada do que o lojista pode fazer. A fundação já deixou as peças prontas, sem uso:

- `PlanoKey` (`basico < standard < premium`) e `planoAtendeMinimo` em `@aurea/contracts`
  (`core/assinatura.ts:62-85`) — a função existe "antes das travas" e não tem chamador;
- `Subscription.planoKey`, escrito só pelo cadastro (`PLANO_TRIAL`) e pelo Stripe (preço → plano pelo
  `PlanoCatalog`), inclusive numa troca de plano feita no portal (`AplicarAssinaturaStripeService.ts:106-117`);
- o painel só desvia para `/assinatura` num `402` com `ENTITLEMENT_REQUIRED` (`apps/painel/src/lib/api.ts:126-131`).

Falta o que liga um **recurso** a um **plano mínimo** e o portão que o confere. Sem isso, o #212 e o #213 teriam
de inventar cada um a sua trava — e é aí que a regra se espalha e diverge (o motivo de `planoAtendeMinimo` existir).

## Decisões (do Augusto, 2026-11-10)

- **D1 — O teste continua Básico.** `PLANO_TRIAL = "basico"` não muda (decisão de 2026-08-18: nunca tirar recurso de
  ninguém). Quem quer Premium no teste assina já; a 0036 garante que não perde os dias restantes e o `planoKey` passa a
  valer na hora.
- **D2 — Descer de plano guarda e pausa.** Os dados de um recurso de plano **nunca** são apagados por troca de plano.
  Abaixo do mínimo, o recurso **para de valer** (ex.: a promoção some do agendar) e, no painel, o lojista **vê** o que
  tinha, **travado** (sem criar, editar, ligar nem apagar), com o convite para voltar. Voltando ao plano, tudo volta
  como estava.
- **D3 — Só a base.** Esta spec entrega o mecanismo; o primeiro recurso de verdade é o #212, em spec própria do
  `module:agendamento`.
- **D4 — O plano só muda por assinatura que vale (achado E1 do `invariantes-guard`).** Hoje o webhook grava o
  `planoKey` do preço **mesmo quando o status do Stripe é `incomplete`** (checkout começado e não pago), porque o
  status é protegido (`incomplete → null`, "não mexer") e o plano não (`AplicarAssinaturaStripeService.ts:107-117`).
  Com o portão de recurso, quem está na tolerância do teste e abandona o checkout do Premium no 3DS ganharia Premium
  sem fatura paga. A partir desta spec, o `planoKey` só é gravado quando o status do Stripe é `active`, `trialing` ou
  `past_due` — os que mapeiam para `ativa`.

## Resultado esperado (critérios de aceite)

1. **Catálogo de recursos em `@aurea/contracts`** — uma lista fechada `RECURSOS_DE_PLANO`, cada entrada com `moduleKey`,
   `planoMinimo`, `nome` e `descricao` em linguagem leiga. Primeira entrada registrada: `promocoes` (agendamento,
   `premium`), a do #212 — registrada aqui, consumida lá.
2. **Uma regra só** — `recursoLiberado(situacao, recurso)`, pura, em `@aurea/contracts`: verdadeira só se a assinatura
   do módulo do recurso está `liberado` **e** `planoAtendeMinimo(planoKey, planoMinimo)`. Carve-out, vencida e
   encerrada ⇒ falso. Api e painel usam a mesma função.
3. **Portão na api** — `ensureRecurso(recurso)` devolve a função nomeada `portaoRecurso`, montada **por rota**, depois do
   portão do módulo. Abaixo do mínimo ⇒ `402` com código **`PLANO_INSUFICIENTE`** (diferente de
   `ENTITLEMENT_REQUIRED`, para o painel **não** levar à tela de bloqueio).
4. **Checagem fora de middleware** — `EntitlementsService.recursoLiberado(tenantId, recurso)` para serviços públicos e
   workers (o "pausar" da D2 acontece aqui, na hora do uso, nunca na criação).
5. **Gate estrutural** (`recursos.gate.spec.ts`) — prova que: todo `portaoRecurso` vem **depois** de `portaoEntitlement`
   (ou do de carve-out) na mesma rota ou num `use` sem caminho registrado **antes** dela; nunca é montado no nível do
   router (o `cobranca.gate` exige a lista exata `[ensureAuthenticated, withTenant, portaoEntitlement]` no router
   privado); **nunca aparece no router público** (ver critério 9); o admin segue sem portão nenhum. O próprio gate é
   testado contra fixtures que precisam reprovar.
6. **Painel** — `useRecurso(recurso)` (`{ liberado, planoMinimo, carregando }`, pela mesma função, sobre o
   `GET /assinatura` que já devolve `planoKey`), o componente `RecursoTravado` (texto leigo, selo do plano e a ação
   certa) e o `SeloPlano`. Um `402 PLANO_INSUFICIENTE` numa mutação **não** desvia para `/assinatura`, recarrega a
   situação da assinatura e mostra o toast do servidor.
7. **Ação do convite por situação:**
   - assinatura ainda não paga (`status !== "ativa"`) ⇒ "Ver planos" → `/assinatura` (a vitrine, que já existe);
   - paga (`status === "ativa"` e `podeGerenciarCobranca`) ⇒ "Mudar para o {plano}" abre o portal do Stripe **direto
     na troca de plano** (`flow_data.type = subscription_update`); se o Stripe recusar o fluxo (portal sem troca de
     plano configurada), cai no portal comum, sem erro para o lojista;
   - qualquer outro caso ⇒ "Ver planos" → `/assinatura`.
   Os papéis seguem os de hoje: `/assinatura` e o portal valem para todo usuário do estabelecimento (R-4).
8. **Documentação** — invariantes (§2 e a ordem dos middlewares), glossário ("Recurso de plano", "Plano
   insuficiente"), context-map e `deploy.md` (configurar o portal do Stripe para permitir trocar entre os três preços).
9. **Superfície pública não revela o plano (G7 do guard).** Rota pública nunca monta `portaoRecurso` nem responde
   `PLANO_INSUFICIENTE`: esse `402` diria a qualquer anônimo com o slug se o estabelecimento é Premium. Na superfície
   pública o recurso só **deixa de valer** em silêncio (`recursoLiberado` no serviço — a promoção não aparece).
10. **Plano só por assinatura que vale (D4)** — `AplicarAssinaturaStripeService` só grava `planoKey` com status do Stripe
    `active`/`trialing`/`past_due`; teste de webhook com `incomplete` + preço Premium mantém o plano anterior.
11. **A regra trava na dúvida (G3 do guard)** — `planoAtendeMinimo` com um mínimo fora da escada devolve **falso**
    (hoje `indexOf` daria `-1` e liberaria tudo), e o `recurso` é validado por `RecursoPlano` antes de indexar o
    catálogo (`"__proto__"`, `"constructor"` ⇒ não liberado).

## Escopo

- **Dentro:** catálogo e regra no contrato; `ensureRecurso` + `recursoLiberado` + gate na api; `fluxo: "trocar_plano"`
  no `POST /assinatura/portal`; hook e componentes no painel; documentação; testes (unidade da regra, HTTP do portão
  com um router de teste, gate, portal com e sem fluxo, painel).
- **Fora:**
  - qualquer recurso implementado (#212, #213);
  - mudar o plano do teste (D1) ou a vitrine para quem já paga (a troca segue pelo portal, decisão de 2026-08-18);
  - lista "o que inclui cada plano" na vitrine — entra com o #212, quando houver recurso real para listar (listar
    agora anunciaria algo que não existe);
  - limites numéricos por plano (ex.: "até N profissionais") — outra forma de trava, sem caso hoje;
  - item de menu travado (o painel hoje esconde o que está bloqueado; o #212 decide onde mora a tela dele);
  - recurso de plano em `apps/agendar` além do que o serviço da api decide (o agendar só exibe o que a api devolve).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhum modelo novo e nenhuma consulta nova: `recursoLiberado` lê a `Subscription` pela
  chave `tenantId_moduleKey` com o tenant do `req.tenant` (privada: do usuário; pública: do slug), igual ao
  `assertAtiva`. O portal com fluxo usa o `stripeCustomerId` **e** o `stripeSubscriptionId` lidos do tenant da sessão
  — nunca de corpo ou param; o corpo só escolhe `fluxo` entre valores fechados.
- **Entitlement:** o portão de recurso é um **segundo** portão, nunca substituto: só existe depois do de módulo (gate
  G1). `recursoLiberado` exige `liberado` antes do plano, então a carve-out de 90 dias nunca concede recurso de plano.
  `/assinatura/portal` segue rota de CONTA, fora do portão (invariantes §2), como hoje.
- **Superfície:** privada (painel) nesta spec. Nenhuma rota pública nova. Rota pública nunca monta o portão de recurso
  nem responde `PLANO_INSUFICIENTE` (critério 9, travado no gate): lá o recurso só deixa de valer em silêncio, pelo
  `recursoLiberado` no serviço — o resultado (preço com ou sem promoção) é visível de qualquer forma, mas o plano do
  estabelecimento não vira resposta consultável.

## Impacto por app

- **contracts:** `RecursoPlano`, `RECURSOS_DE_PLANO`, `recursoLiberado`, `PortalInput`.
- **api:** `ensureRecurso`, `EntitlementsService.recursoLiberado`, `CriarPortalSessionService` com fluxo, rota do
  portal lendo o corpo, `AplicarAssinaturaStripeService` (D4), o classificador de erro do Stripe movido de
  `modules/agendamento` para `shared/infra/stripe`, gate e testes.
- **painel:** `useRecurso`, `RecursoTravado`, `SeloPlano`, `criarPortal(fluxo)`, tratamento do `PLANO_INSUFICIENTE`.
- **agendar:** nada nesta spec.

## Contratos de API envolvidos

- `POST /assinatura/portal` — corpo opcional `{ fluxo?: "trocar_plano" }` (estrito); resposta igual (`SessaoCobranca`).
- Erro novo: `402 { code: "PLANO_INSUFICIENTE" }` em qualquer rota com `portaoRecurso` (nenhuma nesta spec).

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R-1 — Portal sem troca de plano configurada.** O código abre o portal sem `configuration` (padrão do dashboard). Se
  a troca de plano não estiver ligada lá, o fluxo direto é recusado; o fallback abre o portal comum e o lojista não
  consegue trocar sozinho. Mitigação: passo no `deploy.md` (habilitar "trocar de plano" com os três preços) e log de
  aviso no fallback.
- **R-2 — Atraso entre pagar o Premium e o recurso liberar.** O `planoKey` muda pelo webhook; até ele chegar, o
  portão ainda diz `PLANO_INSUFICIENTE`. A volta do portal cai em `/assinatura`, que recarrega; o mesmo atraso já
  existe hoje para o status (0005, reconciliação da 0013). Aceito.
- **R-3 — Testes existentes sem `planoKey` nos mocks.** Os mocks "liberado" devolvem `{ status: "ativa" }` sem plano
  (e dois com `"essencial"`), que cai em `basico`. Nada quebra nesta spec (nenhuma rota real ganha o portão); o #212
  precisa ajustar os mocks das rotas que ganharem `portaoRecurso`.
- **R-5 — Subir de plano no portal com o cartão recusado (E2 do guard, a confirmar no Stripe em modo teste).** Com a
  proração faturada na hora (`always_invoice`), o Stripe pode aplicar o preço Premium e deixar a fatura em `past_due`.
  Pela regra de hoje (0005: falha de cobrança é aviso, não corte), o recurso segue valendo até o fim do período pago
  mais a graça, e aí cai junto com o módulo. **Proposta: aceitar** (o mesmo teto que já vale para o módulo inteiro) em
  vez de exigir `!pagamentoPendente`, que cortaria o Premium de um pagante legítimo durante as retentativas de uma
  renovação comum. A implementação confere o comportamento real no Stripe de teste e registra no `deploy.md`.
- **R-6 — Premium no teste com cartão, cancelado antes do fim (consequência da D1/0036).** Quem assina o Premium dentro
  do teste tem Premium no resto do teste e pode cancelar antes da primeira fatura. Aceito: é o mesmo acesso que o teste
  já dá ao módulo inteiro, limitado a 14 dias por estabelecimento. Variante (RA-1 do guard): se a 1ª fatura for
  recusada, a assinatura fica `past_due` e o Premium segue por ~1 mês + 7 dias sem fatura paga — a mesma exposição que
  o módulo inteiro já tem (R-4 da core/0036). Aceito pelo mesmo motivo da R-5.
- **R-8 — `STATUS_STRIPE["constructor"]` (H4 do guard, anterior a esta spec):** o `?? null` deixa uma chave do
  protótipo passar. O Stripe não manda esse status; não é explorável hoje. Aceito.
- **R-7 — Anterior a esta spec, fora do escopo:** `incomplete_expired → cancelada` (`assinatura.ts:328`) encerra a
  tolerância de quem só abandonou um checkout. Vai para o roadmap.
- **R-4 — Quem pode mexer na cobrança.** `checkout` e `portal` não conferem papel hoje, e `podeGerenciarCobranca` só
  diz se existe customer no Stripe (`ObterAssinaturaService.ts:72`): um `operador` também troca o plano. É assim desde
  a 0005 e não muda aqui; o convite segue a mesma regra. Se o Augusto quiser restringir ao dono, vira item do roadmap.
