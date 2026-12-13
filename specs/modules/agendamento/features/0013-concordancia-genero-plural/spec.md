# [0013] Concordância de gênero e número nos textos do `agendar`

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [ ] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui

## Problema / motivação

A tela pública (`apps/agendar`) monta frases com o **rótulo do recurso** do tenant
(`serviço`/`profissional`, personalizáveis na spec 0008). Vários textos trazem
**determinantes de gênero/número fixos** que só concordam quando o rótulo é masculino
singular. Quando o estabelecimento renomeia o recurso para um termo **feminino** (ex.:
"sessão", "aula", "consulta") ou o texto é plural, a frase quebra a concordância:

| Onde (arquivo:linha) | Hoje | Com rótulo feminino "sessão" |
|---|---|---|
| `AgendarPage.tsx:308` (título do carrinho) | `Seus {servicoPlural}` | "**Seus** sessões" ❌ (→ "Suas sessões") |
| `AgendarPage.tsx:310` (vazio do carrinho) | `Nenhum {servico} adicionado ainda` | "**Nenhum** sessão adicionad**o**" ❌ |
| `AgendarPage.tsx:353` (botão adicionar) | `Adicionar outro {servico}` | "Adicionar **outro** sessão" ❌ (→ "outra") |
| `AgendarPage.tsx:427` (resumo dos passos) | `{n} {servicoPlural} no carrinho` | "**1 sessões** no carrinho" ❌ (n=1 → singular) |

Não é find-replace: o texto precisa **concordar** com o gênero declarado do rótulo
(`servicoGenero`/`profissionalGenero`) e com a **quantidade** (1 → singular, ≠1 →
plural). O artigo definido já concorda (`artigoDefinido()` da 0008); faltam os demais
determinantes (**possessivo, "outro", "nenhum"**) e o **plural por quantidade**.

### O que já existe (reaproveitar — spec 0008)

- `@aurea/contracts`: `GeneroTermo` (`m|f`), `artigoDefinido(genero, plural)`,
  dicionário `Rotulos` com **singular _e_ plural** (`servico`/`servicoPlural`,
  `profissional`/`profissionalPlural`) e `resolverRotulos()`.
- Persistência: `PersonalizacaoAgendamento.servicoGenero/profissionalGenero` + `rotulos`
  (Json) — **gênero e plural já são configuráveis** no painel
  (`PersonalizacaoPage.tsx`) e **já expostos** na superfície pública
  (`ObterPersonalizacaoPublicaService` → `PersonalizacaoPublica` → `PersonalizacaoContext`).

> Correção do palpite do backlog: o **plural do rótulo já existe** e o painel já o
> configura. Não há migration nem mudança de dado. O que falta são os **helpers de
> concordância** e a sua **aplicação nos templates** do `agendar`.

## Resultado esperado (critérios de aceite)

1. Com `servicoGenero = "f"` e `servicoPlural = "sessões"`, o título do carrinho lê
   **"Suas sessões"** (não "Seus sessões").
2. O estado vazio lê **"Nenhuma sessão…"** (não "Nenhum sessão…"), sem particípio
   desconcordado.
3. O botão lê **"Adicionar outra sessão"** (não "outro").
4. O resumo lê **"1 sessão no carrinho"** e **"2 sessões no carrinho"** (concorda com a
   quantidade).
5. Com o padrão masculino (`m`, "serviço/serviços"), **os textos permanecem idênticos
   aos de hoje** (sem regressão visual) — **exceto o estado vazio do carrinho**, que é
   reescrito de propósito para não depender de particípio flexionado (ver "Riscos"):
   "Nenhum serviço adicionado ainda." → "Você ainda não adicionou nenhum serviço."
6. O mesmo vale para o recurso "profissional" onde ele aparecer com determinante. (Hoje
   só há `artigoDefinido` para profissional, já correto — o critério garante
   não-regressão e prontidão para novos textos.)
7. Os helpers de concordância são **funções puras** em `@aurea/contracts`, cobertas por
   **teste unitário** (Vitest) — m/f × singular/plural × quantidade.

## Escopo

- **Dentro:**
  - Novos helpers de gramática PT-BR em `@aurea/contracts` (ao lado de `artigoDefinido`):
    possessivo, "outro", "nenhum" (concordam em gênero/número) e plural por quantidade.
  - Primeiro arquivo de teste unitário de `@aurea/contracts` cobrindo os helpers.
  - Aplicar os helpers nos 4 sites com bug de `AgendarPage.tsx`; reescrever o texto do
    estado vazio para depender só de determinante (sem particípio flexionado frágil).
  - Util de capitalização para determinante em início de frase.
- **Fora:**
  - **Mensagens de erro** em `apps/agendar/src/lib/format.ts` (`CARRINHO_VAZIO`,
    `CARRINHO_CHEIO`, `SERVICO_REPETIDO`) usam **"serviço" hardcoded** — ignoram o rótulo
    do tenant. É um problema distinto (mapa estático sem acesso a rótulos/gênero →
    exigiria injetar a personalização no formatador). **Follow-up**, não este item.
  - **i18n (#21)**: os helpers são pt-BR-específicos; a convivência com i18n é um épico à
    parte. Aqui só se registra a dependência futura.
  - **Auto-pluralização/derivação de gênero a partir do texto** do rótulo: não se adivinha
    plural nem gênero pela grafia — usa-se sempre o `servicoPlural` e o `servicoGenero`
    **explícitos** do tenant (plural irregular em PT-BR).
  - Painel: **nenhuma mudança** (gênero e plural já são configuráveis lá).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** inalterado. Os helpers são funções **puras** de
  `(genero, rótulo)`; o gênero e os rótulos já vêm resolvidos **por tenant** pelo
  serviço público existente (`ObterPersonalizacaoPublicaService`, que filtra por
  `tenantId` via `withTenant` a partir do slug). Nenhum acesso a dado novo, nenhuma query.
- **Entitlement:** inalterado. Nenhuma rota nova; a personalização pública e os serviços
  já passam por `ensureEntitlement("agendamento")`. A feature é 100% renderização no
  cliente sobre dados já entregues.
- **Superfície:** **pública** (`agendar`), mas **sem nova entrada nem novo endpoint**.
  Renderiza campos já expostos (com exposição mínima) e já validados na escrita
  (`GeneroTermo` é enum zod fechado; rótulos `max(40)` `.strict()` na 0008). Sem nova
  superfície de ataque; strings de rótulo continuam renderizadas como texto (escapadas
  pelo React) — nada de `dangerouslySetInnerHTML`.

## Impacto por app

- **api:** nenhum.
- **painel:** nenhum (gênero + plural já configuráveis em `PersonalizacaoPage.tsx`).
- **agendar:** aplica os helpers nos 4 sites de `AgendarPage.tsx`; adiciona
  `capitalizar()` em `lib/format.ts` (ou reusa) para determinante em início de frase.
- **contracts (@aurea/contracts):** novos helpers puros de concordância + teste unitário.

## Contratos de API envolvidos

Nenhum contrato de transporte muda. Só **funções utilitárias** exportadas de
`@aurea/contracts` (mesmo módulo de `artigoDefinido`). Sem schema zod novo, sem DTO novo.

## Notificações (WhatsApp / e-mail)

Não se aplica (mudança puramente de UI da tela pública). Observação: quando os textos de
notificação (spec 0006) passarem a usar o rótulo do tenant, deverão reusar estes mesmos
helpers — anotado como convergência futura.

## Riscos / questões em aberto

- **Correção garantida pela flag, não pela grafia:** os determinantes concordam pelo
  `servicoGenero`/`profissionalGenero` **explícito** (m/f), então acertam qualquer rótulo,
  regular ou irregular. O único ponto que depende do texto do tenant é o **plural**, que é
  responsabilidade do campo `servicoPlural` (default "serviços"); não auto-pluralizamos.
- **Particípio ("adicionado/adicionada"):** em vez de um flexionador de sufixo frágil,
  o estado vazio é **reescrito** para depender só de determinante (ex.: "Você ainda não
  adicionou nenhum(a) {recurso}."). Decisão a fixar no plan.
- **Onde mora `capitalizar`:** gramática (flexão) fica em `contracts`; capitalização
  (ortografia/apresentação) pode ficar em `agendar/lib/format.ts`. Decisão no plan.
- **Convergência com i18n (#21):** estes helpers são pt-BR; um motor i18n futuro terá de
  acomodá-los ou substituí-los. Fora do escopo, registrado.
