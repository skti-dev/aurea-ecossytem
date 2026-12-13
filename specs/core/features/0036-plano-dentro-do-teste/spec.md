# [0036] Plano dentro do teste — assinar sem perder os dias e o convite antes do fim

- Status: concluída (mergeada em `staging` em 2026-10-12; testada no browser pelo Augusto — NO-GO do critique por A1 resolvido pelo Augusto em 2026-10-11: R-4 aceito, com a regra do Stripe "cancelar quando as retentativas falharem"; guard GO com ajustes, incorporados)
- Tipo: melhoria (conta)
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

> Fatia **1b** da Trilha 1 do roadmap, **segunda metade**: item **#35**. A primeira metade (#47, #48, #29, #73) é a
> `core/0035`. A saída foi escolhida pelo Augusto em 2026-10-11: **a conversa acontece dentro do teste**. O cadastro
> continua calado, o teste continua em `PLANO_TRIAL`, e nada reabre as decisões da 0004/0005.
> Número: `specs/core/features` termina na `0035` (branch `feat/0035-…`). As `fix/0036-…` existentes são do eixo
> `agendamento`. **Regra do congelamento:** achado abaixo de severidade média vai para "Riscos aceitos".
> Sem migration, sem rota nova e sem mudança de contrato.

## Problema / motivação

O lojista só descobre que existem planos quando o teste acaba, no bloqueio. A escolha de plano no cadastro foi
removida na 0006 (o teste roda sempre em `PLANO_TRIAL`, e escolher Premium no cadastro não mudava nada por 14
dias). A investigação achou três defeitos concretos:

1. **Assinar durante o teste joga fora os dias restantes.** A vitrine já aparece em `/assinatura` durante o teste
   (`mostrarPlanos = status !== "ativa"`, `AssinaturaPage.tsx:295`). Só que `CriarCheckoutSessionService` cria a
   Checkout Session sem `trial_end`, então o Stripe cobra **na hora** e o período pago começa no dia do clique. Quem
   assina no dia 3 perde 11 dias de teste. O produto pune exatamente quem decidiu cedo.
2. **A faixa de "fim do teste" nunca aparece dentro do teste.** `FaixaAssinatura` mostra o aviso quando
   `estado === "em_teste"` e `diasRestantes ≤ 3`, mas `diasRestantes` conta até `fimDoAcesso`, que no teste é
   `trialEndsAt + DIAS_GRACA` (`assinatura.ts:245`). Dentro do teste esse número é sempre ≥ 7, então o ramo
   nunca dispara, e o primeiro aviso que o lojista vê é o da tolerância, **depois** do teste acabar.
3. **Nada no painel convida a escolher um plano.** A faixa, quando aparece, fala do prazo ("seu acesso termina em X
   dias") e não dos planos.

## Decisões

### D1: assinar no teste mantém os dias (decisão do Augusto, 2026-10-11)

Checkout feito com o estado `em_teste` passa `subscription_data.trial_end` = o fim do **nosso** teste
(`trialEndsAt`). O Stripe cria a assinatura em `trialing`, coleta o cartão na hora e só cobra a primeira fatura
nessa data.

- O espelho já trata isso: `trialing → "ativa"` (`STATUS_STRIPE`), `fimDoPeriodo` = o fim do trial do Stripe. A tela
  `ativa` já diz "Sua próxima cobrança é em {fimDoPeriodo}" (`AssinaturaPage.tsx:69-72`), e isso passa a ser
  exatamente a data em que o teste acabaria.
- **Mínimo de 48 h do Stripe:** o Checkout recusa `trial_end` a menos de 48 h. Nesse caso o `trial_end` vira
  `agora + 48 h + 1 h` (folga de relógio). Quem assina nas últimas 48 h do teste ganha **até ~2 dias** a mais, em
  vez de pagar antes de o teste acabar (R-1).
- Fora do teste (`em_graca`, `vencida`, `encerrada`) nada muda: a cobrança é imediata, como hoje.
- O plano escolhido vale desde já (o `planoKey` vem do preço, 0005). Não há recurso por plano hoje, então isso não
  muda acesso. Quando houver, quem assinou Premium no teste terá Premium no resto do teste, e é o que ele escolheu.

### D2: a faixa convida a partir da metade do teste

`FaixaAssinatura` ganha o ramo **convite**: `estado === "em_teste"` e dias **até o fim do teste**
(`diasDeTesteRestantes`, que conta até `trialEndsAt`) ≤ `DIAS_TRIAL / 2` (7). O texto:

> "Faltam {N} dias do seu teste. Você já pode escolher seu plano: a cobrança só começa quando o teste acabar."
> → link **"Ver planos"** (`/assinatura`).

No último dia: "Hoje é o último dia do seu teste. Escolha seu plano para o agendamento online continuar no ar." O
tom é o `primaria` (convite, não alerta). O ramo antigo `emTesteAcabando` (que nunca disparava, defeito 2) é
substituído por este. `em_graca` e cobrança falhada continuam como estão e têm precedência de tom (âmbar).

A lógica sai do componente para uma função pura (`lib/faixaAssinatura.ts`, com spec), no padrão dos `lib/*.spec.ts`
do painel.

### D3: a vitrine diz que não se perde nada

Em `/assinatura`, com `estado === "em_teste"`, abaixo do título "Escolha seu plano" entra a linha "A cobrança só
começa quando o seu teste acabar, em {data}. Até lá, nada muda." O aviso de retorno do checkout
(`?checkout=sucesso`) deixa de dizer "Pagamento recebido", que é falso quando o checkout só coletou o cartão, e
passa a dizer "Assinatura recebida".

## Resultado esperado (critérios de aceite)

1. Checkout com estado `em_teste` e `trialEndsAt` a ≥ 48 h + 1 h: a sessão leva `subscription_data.trial_end` =
   `trialEndsAt` em segundos (sem arredondar para cima).
2. Checkout com estado `em_teste` e `trialEndsAt` a menos de 49 h: `trial_end` = agora + 49 h.
3. Checkout com estado `em_graca`/`vencida`/`encerrada`: **sem** `trial_end`.
4. `subscription_data.metadata` continua `{ tenantId, moduleKey }`, e as guardas (409 `JA_ASSINADO`, catálogo, 404)
   não mudam.
5. Faixa: `em_teste` com 8+ dias de teste ⇒ nenhuma; com 7…1 ⇒ convite com a contagem; com 0 ⇒ "último dia";
   `em_graca` e cobrança falhada ⇒ como hoje. Pura e testada.
6. `/assinatura` em teste mostra a linha da D3. O retorno do checkout diz "Assinatura recebida".

## Escopo

- **Dentro:** D1 (api), D2 e D3 (painel).
- **Fora:** escolha de plano no cadastro (removida na 0006, e assim continua); trial no plano escolhido (reabre a
  0005); e-mail de "seu teste acaba em N dias" (o motor de e-mail do núcleo não tem agendamento; é candidato a item
  próprio se o volume pedir); recurso por plano (spec do Premium).

## Invariantes

- **Isolamento por tenant:** nada novo. O checkout já resolve o tenant de `req.tenant` e lê a situação por ele. O
  `trial_end` sai da **nossa** linha (`situacao.trialEndsAt`), nunca do corpo da requisição (o `CheckoutInput`
  continua só com `planoKey`).
- **Entitlement:** a rota de checkout continua a exceção deliberada ao portão (0005), e não serve recurso de módulo.
  O `trialing` mapeia para `ativa`, e o teto do acesso é o `fimDoPeriodo` do Stripe. O cartão é coletado no checkout
  (`payment_method_collection: "always"`, explícito). ⚠️ **A gratuidade NÃO para em `max(trialEndsAt, agora+49h)`**
  (A1 do critique, E1 do guard): se a primeira cobrança depois do trial falhar, a assinatura vai a `past_due`, que é
  `ativa` (`assinatura.ts:322`), o período avança um ciclo e o acesso continua até o Stripe desistir, no máximo
  `fimDoPeriodo + 7 dias` (cerca de 1 ciclo + 7 dias sem nunca ter pago). Hoje esse ramo não existe, porque o cartão
  que falha no checkout deixa a assinatura `incomplete`, sem acesso. É o **R-4**, que depende de decisão do Augusto.
- **Superfície:** privada (painel). Nenhuma rota pública tocada.

## Impacto por app

- **api:** `CriarCheckoutSessionService` (D1) e `cobranca.http.spec.ts`.
- **painel:** `lib/faixaAssinatura.ts` (novo) + spec; `FaixaAssinatura.tsx`; `AssinaturaPage.tsx` (D3).
- **contracts / agendar:** nada.

## Riscos aceitos (regra do congelamento)

- **R-1, até ~2 dias a mais:** assinar nas últimas 48 h do teste estende a gratuidade até `agora + 49 h`. É o mínimo
  do Stripe e benefício para quem decidiu, não brecha (exige cartão e assinatura).
- **R-2, `trialing` cancelado no portal antes de cobrar (A2/E2/E3):** o lojista assina no teste, cancela pelo portal
  e não paga nada. **Não** é o mesmo que não assinar: ele vira `encerrada` no `trial_end` e perde os 7 dias de
  tolerância que teria sem assinar. Se o portal estiver configurado para cancelar **na hora**, perde também o resto do
  teste. Isso só desfavorece o lojista, não dá acesso indevido. Conferir no Dashboard que o portal cancela no fim do
  período.
- **R-4, primeira cobrança que falha (A1/E1, alta, a decidir):** o teto de quem assina no teste com um cartão que
  passa na validação e falha na cobrança é `trial_end + 1 ciclo + 7 dias`, contra `trialEndsAt + 7 dias` de quem não
  assina. Vale uma vez por tenant (o trial do Stripe só existe com o estado `em_teste`, que não volta). A política do
  Stripe "quando todas as retentativas falharem" decide se termina antes (recomendado: **cancelar a assinatura**). É
  o mesmo comportamento que um pagante cuja renovação falha já tem hoje (0005/0013).
- **R-3, relógio:** `diasDeTesteRestantes` usa o relógio do navegador (como hoje). Um dia de diferença no convite não
  muda nada.

## Ajustes dos validadores

- **A1/E1** → R-4 acima, com a linha de Entitlement corrigida. `payment_method_collection: "always"` explícito na
  sessão e afirmado no teste (E1c). O fluxo manual confere a política de retentativa no Dashboard (E1b).
- **A2/E2/E3** → texto do R-2 corrigido.
- **A3 (baixa, aceito)** → nas últimas 48 h, a linha da D3 **omite a data** e diz só "a cobrança só começa quando o
  teste acabar".
- **A4 (baixa, aceito)** → o texto do último dia passa a ser "Hoje é o último dia do seu teste. Escolha seu plano
  para não perder o agendamento online."
- **A5** → o comentário de `STATUS_STRIPE.trialing` em `assinatura.ts:320` é atualizado na T1.
- **A6** → o `diasAte` vem de `@aurea/contracts`, e o `useAssinatura.ts` sai da lista de arquivos.
- **A7** → a T1 atualiza a fixture e a asserção de `subscription_data` em `cobranca.http.spec.ts:524-527`.
- **A8** → com `em_teste` e `pagamentoPendente`, vence o alerta (âmbar), coberto no spec da `lib`.
- **A9 (baixa, aceito)** → o admin não distingue trial do Stripe de pagante ("Pago até" mostra o fim do trial).
- **A10 (baixa, aceito)** → `em_teste` sem `trialEndsAt` (fail-open) cobra na hora, e o critério 3 cita isso.

## Fecho da implementação (2026-10-11)

Branch `feat/0036-plano-dentro-do-teste`, criada a partir da `feat/0035-…` (as duas tocam o `roadmap.md`). O merge
na `staging` tem de seguir a ordem 0035 → 0036. T1–T4 entregues; api, painel e typecheck do monorepo verdes.

- **T-op (Dashboard do Stripe, antes do deploy, junto do checklist do #118):**
  1. Billing › Revenue recovery › "Manage failed payments": quando todas as retentativas falharem, **cancelar a
     assinatura** (R-4). Anotar a janela de retentativa configurada.
  2. Customer Portal: o cancelamento é **no fim do período**, não imediato (R-2).
- **Teste funcional sugerido:**
  - tenant em teste com mais de 7 dias: sem faixa;
  - com 7 dias ou menos: a faixa-convite "Ver planos";
  - assinar pelo checkout de teste: o Stripe mostra "N dias grátis" até o fim do teste, a tela vira "Assinatura
    ativa · Sua próxima cobrança é em {fim do teste}" e o retorno diz "Assinatura recebida".
