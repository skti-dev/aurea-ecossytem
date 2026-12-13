# [0015] Identidade visual nos e-mails (cor do tenant + espaço para o logo)

- Status: concluída (gate aprovado em 2026-08-16; teste funcional OK; mergeada em staging)
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

Os e-mails transacionais do agendamento (0006 — confirmação, lembrete, cancelamento,
reagendamento) saem hoje com a identidade do **Aurea**, não a do **estabelecimento**. A cor
do botão é uma constante **hardcoded** no template:

```ts
// RenderizarNotificacaoService.ts:138
`... style="background:#6366F1;color:#fff;..."`
```

Enquanto isso, a feature **0008** já modelou a identidade do tenant e o `agendar` (e o painel)
já se tingem com ela:
- `PersonalizacaoAgendamento.corPrimaria` — `apps/api/prisma/schema.prisma:210` (`@default("#6366F1")`).
- `ObterPersonalizacaoService` — leitura tenant-scoped (`findUnique { where: { tenantId } }`),
  `services/personalizacao/ObterPersonalizacaoService.ts:16`.
- `mapPersonalizacao` resolve os PADRÕES quando o tenant não configurou nada —
  `services/selects.ts:120-133`.

Resultado: o consumidor-final agenda numa tela com a cara do salão e recebe um e-mail com a
cara de outra empresa. É o ponto de contato **mais frequente** com o cliente final (cada reserva
gera de 1 a 5 e-mails, ainda mais depois da 0014) e o único que não respeita o white-label.

### Achado da investigação — o eixo do roadmap está errado

O roadmap classifica o item #14 como **"Eixo: core (motor de e-mail)"**
(`specs/system/roadmap.md:46`). **Não existe motor de e-mail em `core`.** Evidência:

| O que | Onde está de fato |
|-------|-------------------|
| `apps/api/src/core/` | só `auth/`, `onboarding/`, `subscriptions/` — nenhum arquivo de e-mail |
| Transporte (nodemailer/SES) | `modules/agendamento/services/notificacoes/transporteEmail.ts` |
| Canal/adapter | `modules/agendamento/services/notificacoes/{CanalNotificacao,EmailCanal,LogCanal}.ts` |
| Render do HTML | `modules/agendamento/services/notificacoes/RenderizarNotificacaoService.ts` |
| Registro DI do canal | `container.ts:42-45` (aponta para classes do módulo) |
| Config de transporte/remetente | `env.ts:47-49` (`EMAIL_TRANSPORTE`, `EMAIL_FROM`, região SES) — de **app**, não de módulo |

A 0006 entregou o motor **dentro do módulo agendamento**, com o adapter `CanalNotificacao`
preparado para plugar outros canais — mas tudo sob `modules/agendamento/`. Logo esta spec é
**module:agendamento**. Ver "Riscos" para o gatilho de uma futura promoção a `core`.

## Resultado esperado (critérios de aceite)

1. **Cor do tenant no e-mail:** o HTML de todos os 4 eventos usa `corPrimaria` do tenant na
   faixa de identidade (topo) e no botão de ação — no lugar do `#6366F1` hardcoded.
2. **Fallback sempre:** tenant sem personalização (linha ausente) ou com cor ilegível no banco
   ⇒ `COR_PRIMARIA_PADRAO` (`#6366F1`). O e-mail **nunca** sai sem cor nem com estilo quebrado.
3. **Contraste legível:** a cor do texto sobre a cor do tenant é escolhida por **luminância**
   (branco ou quase-preto), de modo que um tenant com cor clara (ex.: `#FFD700`) não produza
   texto branco sobre amarelo. Determinístico e testável.
4. **Espaço do logo reservado:** o template ganha uma **faixa de identidade** no topo — bloco de
   altura fixa, tingido pela cor do tenant, exibindo hoje o **nome do estabelecimento** em texto.
   É o slot onde o `<img>` do logo entra depois, **sem** rediagramar o e-mail.
5. **Sem CSS arbitrário:** nenhum valor vindo do banco entra no `style` sem passar pelo
   validador `CorHex` (`^#[0-9a-fA-F]{6}$`). Todo texto do tenant continua escapado.
6. **Isolamento preservado:** a personalização é lida pelo **mesmo `tenantId` do job**, no mesmo
   ponto onde reserva/tenant/config já são lidos. Nenhuma query nova sem `tenantId`.
7. **Não regride a 0006/0014:** assunto, corpo em texto puro, destino, link self-service,
   entitlement, throttle e o agendamento dos N lembretes seguem idênticos. A versão **texto**
   do e-mail não muda em nada.
   > **Atenção (achado do critique):** a **cor** de um tenant sem personalização é idêntica à de
   > hoje (`#6366F1`), mas o **layout muda para todos** — a faixa de identidade é incondicional.
   > Todo tenant, inclusive quem nunca abriu a tela de Personalização, passa a receber um e-mail
   > que abre com a faixa em vez do `<p>Olá, …</p>`; isso também altera o *preview text* na caixa
   > de entrada. É mudança **deliberada** (é o slot do logo), não efeito colateral.
8. **Degrada bem:** o `texto` (fallback dos clientes sem HTML) e o `LogCanal` continuam
   funcionando sem qualquer noção de cor.

## Escopo

- Dentro:
  - `@aurea/contracts`: helper puro **`corTextoSobre(cor: CorHex)`** → `#FFFFFF` | `#111111`
    (contraste por luminância relativa), ao lado de `CorHex`/`COR_PRIMARIA_PADRAO`.
  - `RenderizarNotificacaoService`: injeta `ObterPersonalizacaoService` (mesmo padrão do
    `ObterConfigService` já injetado) e passa `{ cor, corTexto, estabelecimento }` ao template.
  - `renderizarHtml`: faixa de identidade no topo (slot do logo) + botão tingido; cor
    **revalidada** com `CorHex` no render (defesa em profundidade) e `escapar()` endurecido
    para cobrir `'` (achado do invariantes-guard).
  - Testes Vitest: cor aplicada, fallback (sem linha / cor inválida no banco), contraste
    claro vs. escuro, anti-injeção de CSS, isolamento por tenant, texto puro inalterado.
- Fora:
  - **Exibir o logo** (`<img src=logoUrl>`). Esta spec só **reserva o espaço** — ver
    "Riscos" para o porquê (imagens bloqueadas por padrão, dimensão livre, alt/fallback).
  - Cor no **assunto**, no corpo **texto** e no `LogCanal` (não faz sentido / não muda).
  - **Rodapé novo** no e-mail — o template de hoje não tem
    (`RenderizarNotificacaoService.ts:140-147`) e não há driver de produto para criar um.
  - **Remetente ("De:") por tenant** — continua `Aurea <nao-responda@aurea.app>`
    (`env.ts:48`, global). É o vetor de white-label mais visível na caixa de entrada, mas
    depende de **domínio verificado por tenant no SES (SPF/DKIM)** — é infra de entregabilidade,
    não render. Spec própria. Registrado aqui para não parecer esquecimento.
  - **Corrigir o contraste na web** (`text-white` fixo em `packages/ui/src/button.tsx:16`) —
    ver "Riscos".
  - Botão "à prova de Outlook" (VML) e reescrita do template em `<table>` completo.
  - `iconePreset`/`iconeFundoUrl` no e-mail (fundo decorativo é da tela pública, 0008).
  - Rótulos do tenant (`rotulos.servico`) no corpo do e-mail — é outro concern (roadmap #2),
    e o e-mail hoje nomeia o serviço pelo `servico.nome`, não pelo rótulo genérico.
  - Novos canais (WhatsApp — roadmap #17) e i18n dos e-mails (roadmap #21).
  - Promover o motor de e-mail para `core` (ver "Riscos").

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** a leitura nova é `personalizacaoAgendamento.findUnique({ where:
  { tenantId } })` via `ObterPersonalizacaoService` — e `tenantId` é a **chave primária** do
  modelo (`schema.prisma:209`), então não existe forma de a query cruzar tenant. O `tenantId`
  vem do **job** (`NotificacaoJob`), o mesmo já usado para reserva, tenant e config no
  `RenderizarNotificacaoService.execute` (linhas 58-70). Nenhum dado de outro tenant entra no
  corpo; o único texto novo é o nome do **próprio** estabelecimento, que já aparece hoje no
  assunto e na abertura (linhas 31-42, 85).
- **Entitlement:** inalterado — o `ProcessarNotificacaoService` revalida
  `assertAtiva(tenantId, "agendamento")` **antes** de chamar o render
  (`ProcessarNotificacaoService.ts:43`). O render não é alcançável por rota; roda só dentro do
  worker, depois do gate de entitlement.
- **Superfície:** **nenhuma rota nova** — nem pública, nem privada. O e-mail, porém, sai para o
  **consumidor-final**, então vale a regra de **exposição mínima** da invariante 3: entra só
  cor (apresentacional) e o nome do próprio estabelecimento. Nada de `tenantId`, `logoKey`,
  `midiaPrefixo`, id interno ou qualquer campo de outro tenant. O anti-abuso do envio
  (throttle por destino e por tenant, `ProcessarNotificacaoService.ts:54-69`) segue intacto —
  esta spec não muda **quantos** e-mails saem, só a aparência deles.

## Impacto por app

- **api:** `RenderizarNotificacaoService` (nova dependência + template) e seus testes.
- **painel:** nenhum — o lojista já escolhe a cor na tela de Personalização (0008). Esta spec
  só faz a cor existente alcançar mais um lugar.
- **agendar:** nenhum.
- **contracts (@aurea/contracts):** `corTextoSobre` (helper puro de contraste).

## Contratos de API envolvidos

Nenhuma rota nova nem alteração de payload. Consome o contrato `Personalizacao` (0008) já
existente, do lado do servidor. `corTextoSobre` é helper puro — não altera schema algum.

## Notificações (WhatsApp / e-mail)

É exatamente o assunto da spec: só o canal **e-mail**, só o campo `html` do
`ConteudoNotificacao`. `assunto` e `texto` ficam byte-a-byte iguais. O `LogCanal` (fallback
`EMAIL_TRANSPORTE=log`) loga só `assunto`+`texto` (`LogCanal.ts:14-16`), logo é indiferente à
mudança. Um canal futuro de WhatsApp (#17) não herda nada disto — o HTML é específico do e-mail.

## Riscos / questões em aberto

- **Logo: por que só reservar espaço agora** (decidido no gate de 2026-08-16). Exibir imagem
  remota em e-mail tem armadilhas que merecem decisão própria: (a) a maioria dos clientes
  **bloqueia imagens por padrão** — sem fallback textual no mesmo bloco, o topo do e-mail fica
  vazio; (b) `object-fit` não existe no Outlook, então dá para **escalar** mas não **recortar**;
  (c) um logo PNG **transparente** desenhado para fundo branco pode sumir sobre a faixa tingida
  do tenant — nenhum CSS conserta isso; (d) `logoUrl` depende de `R2_PUBLIC_URL`
  (`env.ts:43` é `.optional()`) — sem ele a URL é `null`.

  **O que NÃO é problema (esclarecido no gate):** a **dimensão** do arquivo. A 0008 não restringe
  proporção, mas o e-mail consegue impor a sua. Receita para a spec futura — o `<img>` entra na
  MESMA célula da faixa, sem rediagramar nada:

  ```html
  <img src="URL" alt="NOME ESCAPADO" height="40"
       style="height:40px;width:auto;max-width:100%;display:block;border:0" />
  ```

  `height` como **atributo** (o Outlook respeita atributo e ignora `max-height`), `width:auto`
  preserva a proporção e `max-width:100%` impede que um PNG 3000×200 estoure os 520px. Com isso,
  exibir o logo vira uma troca de conteúdo de célula + o fallback `logoUrl ? <img> : nome`.
- **Cor no banco é `String`, não `CorHex`.** A coluna é `String @default("#6366F1")`
  (`schema.prisma:210`); a validação `CorHex` acontece na **escrita** (`PersonalizacaoInput`,
  contracts `index.ts:513`). Um seed, uma migration ou um `UPDATE` manual podem gravar lixo.
  Mitigação: revalidar no render e cair no padrão — o valor **nunca** é interpolado cru no
  `style`. Coberto por teste explícito de anti-injeção.
- **Outlook desktop (motor Word).** Ignora `border-radius` e é instável com `background` em
  `<div>`. Mitigação: a faixa de identidade usa `<table role="presentation" bgcolor="...">`
  (o que o motor Word entende), e o resto do template permanece como está. O botão continua
  sendo um `<a>` com `background` — mesma limitação que já existe hoje na 0006, não é regressão;
  o "bulletproof button" (VML) fica fora.
- **Uma dependência a mais no construtor** do `RenderizarNotificacaoService` quebra os 3 sites
  de construção manual em `notificacoes.spec.ts` (linhas 267, 286, 294) — atualização mecânica,
  prevista nas tasks.
- **Promoção do motor a `core` (futuro, não agora).** Com **um** consumidor (agendamento),
  extrair um "motor de e-mail em core" seria abstração sem segundo caso. O gatilho natural é o
  **segundo módulo** com e-mail próprio ou o **canal de WhatsApp** (#17), que já vai mexer no
  adapter. Quando isso acontecer, o candidato a subir é o par
  `transporteEmail.ts` + `EmailCanal.ts` (infra, sem domínio) — o **render** é do domínio e fica
  no módulo. Este parágrafo é a correção documental do eixo anotado no roadmap.
- **O e-mail vai sair mais correto que a tela (dívida registrada).** `derivarRampa` faz
  `c500 = base` (`packages/ui/src/cor.ts:99`), ou seja, o fundo do botão na web **já é** a cor
  exata do tenant — a mesma que o e-mail usará; o clamp `L ≤ 0.42` só afeta o `c600` (hover,
  `cor.ts:101`). A diferença é que a web força `text-white` (`packages/ui/src/button.tsx:16`),
  enquanto o e-mail escolhe o texto por contraste. Consequência: com `#FFD700`, a tela pública
  **hoje** renderiza texto branco sobre amarelo. Bug **pré-existente**, fora do escopo (mexeria
  em `@aurea/ui` + painel + agendar); vira item de roadmap.
- **Matemática de cor duplicada (dívida registrada).** `packages/ui/src/cor.ts:20,23` tem cópias
  literais do regex de `CorHex` e do `#6366F1`. Consolidar exigiria uma aresta `ui → contracts`
  (hoje `ui` depende só de `clsx`/`tailwind-merge`) e mexer no tema de duas apps vivas — risco
  desproporcional nesta spec. Item de roadmap.
- **Rollback:** trivial — a mudança é uma função de render pura + uma leitura a mais. Reverter o
  commit devolve o `#6366F1` fixo; nada de migration, nada de dado a migrar.
