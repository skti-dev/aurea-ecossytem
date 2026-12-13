# Crítica adversarial — [0015] Identidade visual nos e-mails

- Data: 2026-08-16
- Método: `/invariantes-guard` + `/spec-critique` com 2 leitores independentes
  (api/notificações e contracts/direção de dependência), mandato de **falsificar**.
- Veredito: **GO com ajustes** — confiança **alta**.
- Ajustes: **todos incorporados** a `spec.md`/`plan.md`/`tasks.md` antes do gate.

## As 3 invariantes

| Invariante | Veredito | Cenário de violação construído? |
|-----------|----------|--------------------------------|
| Isolamento por tenant | **GO** | Não. `tenantId` é **chave primária** de `PersonalizacaoAgendamento` (`schema.prisma:209`) ⇒ `findUnique({ where: { tenantId } })` não é o antipadrão "findUnique por id". Job envenenado (`tenantId` de A + `reservaId` de B) morre na guarda `if (!reserva) return null` (`RenderizarNotificacaoService.ts:62`), antes da leitura nova. |
| Entitlement | **GO** | Não. Grep exaustivo: o render só é referenciado por `ProcessarNotificacaoService.ts:36` e pelos testes — **nenhuma rota** o alcança (`shared/http/routes.ts` não tem prefixo de debug/preview). `assertAtiva` no passo 1, render no passo 2 (`ProcessarNotificacaoService.ts:43,50`). |
| Superfície | **GO com ajuste** | Não, mas: `escapar()` não cobre `'` (`RenderizarNotificacaoService.ts:151-157`). Não explorável hoje (atributos com aspas duplas), porém a spec **adiciona um bloco com vários atributos** — categoria fechada pela **T4b**. Throttle/anti-abuso intactos (nada toca `ProcessarNotificacaoService`). |

## Decisões desafiadas

### (a) Eixo `module:agendamento` em vez do `core` do roadmap — **SUSTENTA-SE**

Tentativa de falsificação exaustiva por um segundo remetente de e-mail: onboarding
(`CriarEstabelecimentoService` não chama canal algum), recuperação de senha, convite,
verificação de e-mail — **nenhum existe** (`core/auth/routes.ts` só expõe login/logout/me).
`grep nodemailer|sendMail|resend|sendgrid|postmark|mailgun` fora de `node_modules` só acerta
`modules/agendamento/services/notificacoes/*`, `container.ts`, `env.ts`. Único gerador de HTML
do backend: `RenderizarNotificacaoService.ts:141`. Com **um** consumidor e zero outros
remetentes, `core` seria abstração sem segundo caso. `roadmap.md:46` está errado; a spec corrige.

**Ajuste incorporado:** a tabela "onde o e-mail vive" omitia `env.ts:47-49`
(`EMAIL_TRANSPORTE`/`EMAIL_FROM`/região SES) — configuração de **app**, não de módulo. Importa
para o parágrafo de promoção futura a `core`: as envs sobem junto. Ponteiro `container.ts:43-44`
corrigido para `42-45`.

### (b) `corTextoSobre` em `@aurea/contracts` — **DECISÃO MANTIDA, JUSTIFICATIVA REESCRITA**

O leitor **falsificou a justificativa original** do plano ("painel/agendar são consumidores
naturais"): `packages/ui` **não depende de `@aurea/contracts`** (`packages/ui/package.json:24-27`
= só `clsx` + `tailwind-merge`), então o consumidor natural — o `Button` — não conseguiria
importar o helper sem criar uma aresta nova. Justificativa correta, e é sólida:

- `apps/api` **não tem** `@aurea/ui` como dependência, e `ui` é ESM-only com peerDeps de
  React (`packages/ui/package.json:15,20-23`) — a api não pode importar de lá.
- `packages/ui` **não tem script `test`**; contracts tem (`package.json:21`, `vitest run`),
  já roda `concordancia.spec.ts`/`slug.test.ts` no default do vitest.
- Contracts é o **único** pacote que api, painel e agendar já consomem, e já hospeda helpers
  puros do mesmo formato (`artigoDefinido:429`, `possessivo:440`, `resolverRotulos:501`).

### (c) Recorte do logo (reservar espaço, não exibir) — **RECORTE HONESTO**

Não é entrega pela metade: a cor — o que o roadmap pede primeiro e o que se vê à distância — é
entregue por inteiro nos 4 eventos. Exibir `<img>` depende de decisões que a 0008 não tomou
(restrição de proporção do arquivo) e de env opcional (`R2_PUBLIC_URL`, `env.ts:43`). O slot de
64px torna a adição futura uma troca de conteúdo de célula, não uma rediagramação.
**Permanece como ponto de decisão explícito no gate.**

### (d) "Tenant sem personalização recebe e-mail idêntico" — 🔴 **FALSIFICADO (corrigido)**

O hex confere byte-a-byte nos três pontos (`contracts:412` = `RenderizarNotificacaoService.ts:138`
= `schema.prisma:210` = `#6366F1`), **mas a palavra "idêntico" era falsa**: a faixa de identidade
é **incondicional** ⇒ 100% dos tenants recebem layout novo, inclusive quem nunca abriu a tela de
Personalização. Consequência não prevista: muda o *preview text* na caixa de entrada (hoje o
e-mail abre em `<p>Olá, …</p>`).

Duas frases caíram e foram reescritas: a premissa 4 do plano e o risco "regressão visual
impossível por construção" (o que é impossível é regressão **de cor**, não de layout). O teste
funcional do DoD passou a exigir conferência num tenant **sem** personalização também.

### (e) tasks ↔ plano — **3 lacunas reais (corrigidas)**

1. **"Rodapé" no escopo sem task** — o template atual não tem rodapé
   (`RenderizarNotificacaoService.ts:140-147`) e nenhuma task o criava. **Removido do escopo**
   (não há driver de produto; e-mail enxuto).
2. **T8 sem reset do mock compartilhado** — o describe usa `obterConfig` compartilhado com
   `beforeEach` (`notificacoes.spec.ts:259`) justamente por isso; os casos 1/3/4 da T9
   sobrescrevem `obterPersonalizacao.execute` e vazariam para os testes de isolamento da 0006,
   furando a T7 de forma **ordem-dependente e silenciosa**. T8 passou a exigir o reset.
3. **Asserções case-sensitive** — `CorHex` aceita `a-f` (`contracts:406`), e o painel só
   normaliza para maiúsculo na escrita pela UI (`PersonalizacaoPage.tsx:259,269`); um `PUT` por
   fora grava lowercase. T9.1/T9.2 passaram a comparar case-insensitive, como já faz
   `TemaTenant.tsx:37`.

### (f) Riscos de e-mail — **BEM CALIBRADO**, com uma omissão

`<table bgcolor>` na faixa é o mínimo necessário (é o único elemento que **precisa** de cor de
fundo), e não reescrever o template inteiro em tabelas evita over-engineering. Botão mantém a
limitação de hoje — não é regressão.

**Omissão corrigida:** o campo **"De:"** continua `Aurea <nao-responda@aurea.app>`
(`env.ts:48`, global). É o vetor de white-label **mais visível** na caixa de entrada e não
constava sequer em "Fora". Agora consta, com o motivo (depende de domínio verificado no
SES/SPF/DKIM por tenant — é outra spec, de infra de entrega).

## Dívida registrada (não entra nesta spec)

- **Matemática de cor duplicada.** `packages/ui/src/cor.ts:20,23` tem cópias literais do regex
  de `CorHex` e de `COR_PRIMARIA_PADRAO`. Consolidar exigiria uma aresta `ui → contracts` e
  mexer no tema de duas apps vivas — risco desproporcional aqui. Vira item de roadmap.
- **Bug de contraste vivo na web.** A alegação do leitor de "duas doutrinas de contraste" foi
  **verificada e é imprecisa**: `derivarRampa` faz `c500 = base` (`cor.ts:99`), então o fundo do
  botão na web **já é** a cor exata do tenant — igual ao que o e-mail vai usar. O clamp
  `L ≤ 0.42` só afeta o `c600` (hover, `cor.ts:101`). A divergência real é outra e é menor: a web
  força `text-white` (`button.tsx:16`), o e-mail escolhe por contraste. Ou seja, com `#FFD700` a
  tela pública **hoje** renderiza texto branco sobre amarelo. Bug **pré-existente**, fora do
  escopo (mexeria em `@aurea/ui` + duas apps), mas agora registrado — o e-mail sai mais correto
  que a tela.
- **Ramo de fallback interno do helper** (`corTextoSobre` tratando cor inválida) é inalcançável
  pelo único consumidor, que já valida antes (T5). Mantido de propósito: o helper é superfície
  **pública** de contracts e deve ser defensivo para consumidores futuros — mas o plano deixou de
  vender isso como necessidade deste consumidor.

## Conclusão

**GO com ajustes** — todos aplicados. Nenhuma premissa ❌, nenhuma invariante não garantida,
nenhum cenário de violação construído. Restam **duas decisões de produto** para o gate (não são
bloqueios técnicos): exibir o logo já ou só reservar o espaço, e aceitar que o layout do e-mail
muda para todos os tenants.
