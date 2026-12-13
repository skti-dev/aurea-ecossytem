# Plano — [0008] Personalização do estabelecimento — white-label da tela pública

## Design técnico

Uma **configuração de personalização por tenant** (1 linha, PK = `tenantId`),
espelhando exatamente o padrão de `AgendamentoConfig` (`schema.prisma:183-194`,
`AtualizarConfigService` = `upsert`, `ObterConfigService` = merge de padrões quando não
há linha). Quatro alavancas, todas com **padrão aurea** (sem configurar, a tela continua
igual à de hoje):

1. **Dicionário de termos (rótulos).** Conjunto **fechado** de chaves canônicas com
   defaults, **fonte única no contrato** (`@aurea/contracts`). O banco guarda **só os
   overrides** (JSON), nunca a chave inteira; a leitura resolve `PADRÃO ⊕ overrides`. Set
   v1 (não abrir/infinito — risco da spec): `servico`, `servicoPlural`, `profissional`,
   `profissionalPlural`, `agendarAcao`. Validado por zod `.strict()` (chave desconhecida =
   rejeitada → anti-abuso + set fechado).
2. **Cor principal.** Um hex por tenant, validado por regex estrito `^#[0-9a-fA-F]{6}$`
   (sem CSS arbitrário → anti-injeção). É a **fundação de tema**. **Mecanismo (revisado
   após o critique):** o `Button` de `@aurea/ui` usa **quatro** shades da escala aurea
   (`bg-aurea-500` base, `hover:bg-aurea-600`, `bg-aurea-50` tint, `ring-aurea-400` —
   `button.tsx:14-16,31`); um único token plano **não** os cobre. Então o token vira uma
   **rampa por shade** com **fallback aurea exato por shade**:
   `primaria-{50,400,500,600} = var(--cor-primaria-{50,400,500,600}, <aurea-NNN exato>)`.
   - **Painel:** não seta nenhuma var ⇒ cada shade cai no valor aurea **idêntico** ⇒
     paridade visual **garantida por construção** (não por sorte).
   - **Agendar:** recebe **uma** cor-base do tenant (`corPrimaria` = o shade 500) e
     **deriva** a rampa (500 = base; 600 = escurece ~8% L; 400/50 = clareia), setando as 4
     CSS vars no root. Helper de derivação `derivarRampa(hex)` em `@aurea/ui`.
   - **Default:** `corPrimaria` = aurea-500 `#6366F1` (a **base** do Button — corrige o
     erro do rascunho anterior, que usava aurea-600). Tenant no padrão ⇒ agendar não seta
     vars (ou seta a rampa aurea exata) ⇒ tela idêntica à de hoje.
3. **Ícone de fundo + ícones da UI (presets).** Enum **fechado** de presets
   (`IconePreset`), padrão `aurea`. **Sem upload** nesta etapa; os assets dos presets vivem
   no `agendar`/`ui`.
4. **Logo + ícone de fundo custom (upload → R2).** Etapa **mais pesada e última**: infra
   de storage nova (S3-compatible/R2), upload **endurecido** (autenticado, mime/tamanho/
   dimensão validados, chave gerada pelo servidor e **namespaced por tenant**), bucket
   **público** (só imagens de marca) servido por **URL direta**.

**Resolução por superfície:**
- **Privada (painel):** tenant da **sessão** (`withTenant` do usuário). Lê/grava overrides.
- **Pública (agendar):** tenant do **slug** (`withTenant` por `:tenantSlug`). Recebe só
  `PersonalizacaoPublica` (cor, preset, `logoUrl`/`iconeFundoUrl` já resolvidas do R2,
  rótulos resolvidos, **e o `nome` do estabelecimento**) — **nada** interno, nunca
  `tenantId`, nunca chave/credencial de R2. O `nome` (já em `Tenant`) dá **identidade
  textual** desde o passo 3 (antes do logo); é dado que a tela pública é feita para exibir.

**Propagação (cache):** a leitura pública é um GET simples sob rate-limit; ao salvar no
painel, o `agendar` reflete no próximo carregamento (query invalidada no cliente ao
navegar; sem cache de borda na v1 — anotado em riscos).

## Mudanças no contrato (@aurea/contracts)

Tudo em `packages/contracts/src/modules/agendamento/index.ts` (arquivo único do módulo;
segue o par `Input`/saída + sufixo `Publico` já usado — `AgendamentoConfigInput`:166,
`ServicoPublico`:237).

- `CorHex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida (use #RRGGBB).")`.
- `IconePreset = z.enum(["aurea", "ondas", "grade", "folhas"])` — set fechado; `aurea`
  é o default. (Membros finais confirmados na task de `ui`/`agendar` quando os assets
  forem criados; enum trava o conjunto.)
- `ROTULOS_PADRAO` — **objeto const** (fonte única dos defaults):
  `{ servico: "serviço", servicoPlural: "serviços", profissional: "profissional",
  profissionalPlural: "profissionais", agendarAcao: "Agendar" }`.
- `RotulosInput = z.object({ <cada chave>: z.string().min(1).max(40).optional() }).strict()`
  — só overrides; `.strict()` rejeita chave fora do set.
- `Rotulos = z.object({ <cada chave>: z.string() })` — forma **resolvida** (todas as
  chaves presentes). Helper `resolverRotulos(overrides) → Rotulos` (merge com
  `ROTULOS_PADRAO`), exportado para a api usar.
- `PersonalizacaoInput` (privado): `z.object({ corPrimaria: CorHex, iconePreset:
  IconePreset, rotulos: RotulosInput }).strict()` — **`.strict()`** rejeita chaves extras
  (ex.: um `tenantId` injetado no corpo). **Imagens NÃO entram aqui** — são geridas por
  endpoints dedicados de upload/remoção (chave gerada no servidor).
- `Personalizacao` (privado, saída resolvida p/ o editor): `{ corPrimaria, iconePreset,
  rotulos: Rotulos, logoUrl: z.string().url().nullable(), iconeFundoUrl:
  z.string().url().nullable() }`.
- `PersonalizacaoPublica` (público, mínimo): cor, preset, rótulos resolvidos, `logoUrl`,
  `iconeFundoUrl` **e `nome: z.string()`** (nome do estabelecimento) — apresentacional
  puro, **sem** `tenantId`/overrides crus/dado interno.
- Helper de tema `derivarRampa(hex) → { c50, c400, c500, c600 }` (deriva a rampa da cor
  base; consumido pelo `agendar`; vive em `@aurea/ui`).
- `TipoImagemPersonalizacao = z.enum(["logo", "iconeFundo"])` — alvo do upload/remoção.
- `UploadImagemResponse = Personalizacao` (o upload devolve a config privada já
  atualizada, com a URL nova). Restrições do arquivo (mime/tamanho/dimensão) são validadas
  no servidor (multipart), documentadas no contrato como comentário, não no corpo zod.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | `PersonalizacaoAgendamento` tem `tenantId @id` (1 linha/tenant); todo obter/atualizar filtra por `tenantId`. `PersonalizacaoInput.strict()` + `{ ...input, tenantId }` (tenant pinado **após** o spread) impedem body-injection de `tenantId`. Privado resolve tenant pela **sessão**; público pelo **slug**. Chave de objeto no R2 usa **prefixo opaco por tenant** (`midiaPrefixo`, gerado no servidor) — `personalizacao/<prefixoOpaco>/...` — para **não** expor o UUID do tenant na URL pública. Público devolve `PersonalizacaoPublica` (sem `tenantId`). | `AgendamentoConfig` `schema.prisma:183-194`; `withTenant.ts` (user vs `resolvePorSlug`); `AtualizarConfigService.ts:17-22` (upsert); exposição mínima `ListarServicosPublicoService.ts:15-27` |
| Entitlement | **Todas** as rotas novas (privadas e pública) herdam `ensureEntitlement("agendamento")` do `Router.use(...)` já existente. **Condição (achado do guard):** as rotas novas têm de ser **registradas APÓS** o `use` (append) nos dois arquivos — vira critério de aceite. `GET public/.../personalizacao` de tenant inativo ⇒ **402** (correto). | Privado `routes.ts:45-49`; público `publicRoutes.ts:40-44`; `EntitlementsService.ts:22-28` (402) |
| Superfície pública endurecida | Novo `GET public/.../personalizacao` sob `rateLimitPublicoLeitura → withTenant → ensureEntitlement`, devolve só `PersonalizacaoPublica` (exposição mínima, via `select`+mapper, nunca a linha crua). Upload **privado** (`ensureAuthenticated`), **hardening reforçado (achados do guard):** (1) tipo validado pelos **bytes** (`image-size` decodifica o buffer) — **não** pelo `file.mimetype` do cliente (spoofável → SVG/HTML polyglot = stored-XSS no bucket público); (2) objeto gravado com o **Content-Type validado**; (3) `:tipo` do **POST e do DELETE** validado por `TipoImagemPersonalizacao`; (4) `<ext>` derivada do **mime validado**, nunca do nome do cliente; (5) chave gerada pelo servidor; (6) **sem SVG**. | `publicRoutes.ts:38-44`; upload sob `routes.ts:45-49`; `SubirImagemPersonalizacaoService` (multer memory + `image-size`) |

## Verificação de premissas

| Premissa | Existe? | Evidência |
|---------|---------|-----------|
| Padrão "1 linha/tenant + upsert + merge de padrões" para copiar | ✅ | `schema.prisma:183-194`, `services/config/AtualizarConfigService.ts` (upsert), `ObterConfigService.ts` (padrões via `.parse({})`), `selects.ts:60-66` (`configSelect`) |
| `withTenant` resolve tenant por sessão (privado) **e** por slug (público) | ✅ | `shared/http/middlewares/withTenant.ts` (`req.user` → user; senão `resolvePorSlug`) |
| Router público com rate-limit + entitlement, montado antes do privado | ✅ | `publicRoutes.ts:38-44`; `shared/http/routes.ts:24-25` (público antes do privado) |
| `Tenant` tem `slug` (único) e `nome` | ✅ | `schema.prisma:34-46` |
| `ensureEntitlement("agendamento")` (402 quando sem assinatura) | ✅ | `routes.ts:48`, `EntitlementsService` |
| Preset Tailwind compartilhado (paleta `aurea`) para pendurar o token | ✅ | `packages/config/tailwind/preset.js:10-19` (aurea-600 = `#4f46e5`) |
| Serviços resolvidos por `container.resolve(...)` (sem registro manual) | ✅ | `publicRoutes.ts:56`, `routes.ts:53` (auto-resolve tsyringe de classes `@injectable`) |
| Mecanismo de CSS var / cor dinâmica no `ui`/`agendar` | ❌ (greenfield, **em escopo**) | Cores hoje 100% estáticas (`preset.js`, classes `aurea-*`); esta feature **constrói** a alavanca — não é bloqueio, é a entrega |
| Infra de storage/R2 (env, SDK, upload) | ❌ (greenfield, **em escopo**, passo final) | Sem env R2 (`env.ts` não tem), sem SDK, sem multer; só `midiaKey String?` placeholder (`schema.prisma:105`). Vira a última task |
| Credenciais/bucket R2 por ambiente | ❌ (**dependência externa**) | Augusto provê bucket + chaves + CORS. Até lá, o passo R2 é testável com um provider fake; anotado em riscos |

Premissas ❌ de tema e R2 são **trabalho em escopo** (a spec pede o mecanismo), fatiado na
ordem de execução — não viram task que assume o contrário. A credencial R2 é dependência
externa e vira risco explícito.

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — `CorHex`, `IconePreset`,
  `ROTULOS_PADRAO`, `RotulosInput`, `Rotulos`, `resolverRotulos`, `PersonalizacaoInput`,
  `Personalizacao`, `PersonalizacaoPublica`, `TipoImagemPersonalizacao`,
  `UploadImagemResponse`. Buildar (`tsup`) antes dos apps.

### api
- `apps/api/prisma/schema.prisma` — `model PersonalizacaoAgendamento { tenantId String @id;
  corPrimaria String @default("#6366F1"); iconePreset String @default("aurea"); rotulos
  Json @default("{}"); logoKey String?; iconeFundoKey String?; midiaPrefixo String?;
  createdAt; updatedAt; @@map("agendamento_personalizacao") }`. Default = **aurea-500**
  (`#6366F1`, base do Button). `midiaPrefixo` = prefixo **opaco** por tenant para as
  chaves R2 (gerado no 1º upload; mantém o `tenantId` fora da URL pública).
- `apps/api/prisma/migrations/<ts>_personalizacao/migration.sql` — `CREATE TABLE
  "agendamento_personalizacao" (...)` com defaults acima. (Gerada por `migrate:dev`;
  rodar com o dev server parado — Windows trava a engine.)
- `apps/api/src/modules/agendamento/services/selects.ts` — `personalizacaoSelect`
  (cor, preset, rotulos, logoKey, iconeFundoKey) + helper `mapPersonalizacao(linha,
  urlBase) → Personalizacao/Publica` (resolve rótulos via `resolverRotulos`, monta URLs
  públicas a partir das keys).
- `services/personalizacao/ObterPersonalizacaoService.ts` (novo, **privado**) — lê
  `where { tenantId }`; sem linha ⇒ devolve padrões (molde `ObterConfigService`).
- `services/personalizacao/AtualizarPersonalizacaoService.ts` (novo, **privado**) —
  `upsert { where:{tenantId}, create/update }` de cor/preset/rotulos(overrides).
- `services/personalizacao/ObterPersonalizacaoPublicaService.ts` (novo, **público**) —
  `where { tenantId }`, devolve `PersonalizacaoPublica` (exposição mínima; molde
  `ListarServicosPublicoService`).
- `modules/agendamento/routes.ts` (alterar) — `GET /personalizacao`, `PUT
  /personalizacao` (valida `PersonalizacaoInput`).
- `modules/agendamento/publicRoutes.ts` (alterar) — `GET /personalizacao` (herda
  rate-limit + withTenant + entitlement).
- **[passo final R2]**
  - `apps/api/src/env.ts` — `R2_ACCOUNT_ID?`, `R2_ACCESS_KEY_ID?`, `R2_SECRET_ACCESS_KEY?`,
    `R2_BUCKET?`, `R2_PUBLIC_URL?` (opcionais; upload fail-closed se faltarem).
  - `apps/api/src/shared/infra/storage/IStorageProvider.ts` (novo) — interface
    `salvar(chave, buffer, contentType)`, `remover(chave)`, `urlPublica(chave)`.
  - `apps/api/src/shared/infra/storage/R2StorageProvider.ts` (novo) — impl S3-compatible
    (`@aws-sdk/client-s3`). Registrar token `"StorageProvider"` no `container.ts`.
  - `services/personalizacao/SubirImagemPersonalizacaoService.ts` (novo, privado) —
    hardening do critique: (1) valida o **tipo pelos bytes** (`image-size` retorna
    `type` do buffer decodificado) e cruza com a allowlist png/jpeg/webp; **sem SVG**;
    (2) teto de tamanho (~1–2 MB) e de dimensão; (3) gera/reusa `midiaPrefixo` opaco do
    tenant; (4) **gera** a chave `personalizacao/<midiaPrefixo>/<tipo>-<hash>.<ext>` com
    `<tipo>` do enum e `<ext>` **derivada do mime validado** (não do nome do cliente);
    (5) sobe no R2 com `ContentType` = o mime **validado**; grava `logoKey`/
    `iconeFundoKey`. Devolve `Personalizacao`.
  - `services/personalizacao/RemoverImagemPersonalizacaoService.ts` (novo, privado) —
    limpa a key (e remove o objeto).
  - `routes.ts` — `POST /personalizacao/imagem` (multer memory + limite; `:tipo`/campo
    validado por `TipoImagemPersonalizacao`) e `DELETE /personalizacao/imagem/:tipo`
    (mesmo enum). Registradas **após** o `.use` (entitlement).
  - **Bucket R2 (infra/ops):** policy = `GetObject` anônimo só em chave conhecida,
    **`ListBucket` NEGADO** (senão anônimo enumera o prefixo e faz censo dos tenants).
    Documentar no `.env.example` + nota de provisioning.
  - deps: `@aws-sdk/client-s3`, `multer` (+ `@types/multer`), `image-size`.
- Testes (Vitest) — ver seção api em `tasks.md` (isolamento por tenant, exposição mínima
  pública, set fechado de rótulos, validação de cor, validação de upload).

### ui
- `packages/config/tailwind/preset.js` — token `primaria` como **rampa por shade**:
  `primaria: { 50: "var(--cor-primaria-50, #eef2ff)", 400: "var(--cor-primaria-400,
  #818cf8)", 500: "var(--cor-primaria-500, #6366f1)", 600: "var(--cor-primaria-600,
  #4f46e5)" }` — cada fallback é o **valor aurea exato** (`preset.js:12-18`). `aurea`
  permanece. Var não setada ⇒ shade = aurea exato ⇒ painel idêntico.
- `packages/ui/src/button.tsx` — trocar os **4** usos aurea por `primaria` no shade
  correspondente: `bg-aurea-500→bg-primaria-500`, `hover:bg-aurea-600→hover:bg-primaria-600`,
  `bg-aurea-50→bg-primaria-50`, `ring-aurea-400→ring-primaria-400`,
  `text-aurea-600→text-primaria-600`, `border-aurea-500→border-primaria-500`. Fallbacks
  exatos ⇒ painel pixel-idêntico (DoD).
- `packages/ui/src/index.ts` — exportar `derivarRampa(hex)` (base→50/400/500/600, via
  shift de luminosidade HSL). Usado pelo `agendar` para setar as 4 vars.
- **Assets de preset (novos — achado do critique):** os membros `ondas/grade/folhas` do
  enum `IconePreset` **não existem** hoje (só `aurea` implícito). Criar os 3 assets
  (SVG/inline no `agendar`, ou em `ui`) + o mapa `preset → asset`. `aurea` = o visual
  atual (nada a criar). Task explícita, com o padrão visual definido junto ao Augusto.

### painel
- `src/lib/api/agendamento.ts` — `obterPersonalizacao`, `atualizarPersonalizacao`,
  `subirImagemPersonalizacao` (FormData), `removerImagemPersonalizacao`.
- `src/hooks/usePersonalizacao.ts` (novo) — query + mutations (TanStack), molde
  `useAgendamentoConfig.ts`.
- `src/pages/agendamento/PersonalizacaoPage.tsx` (novo) — editor mobile-first. Reusa o
  **esqueleto** do `ConfigPage.tsx` (form + `Card` + `useForm` + badge de dirty + toast +
  `ConfirmarAlteracoesModal` + `diff`), mas os controles substantivos são **greenfield**
  (não existem no painel hoje): color picker, seletor de preset, upload. Decisões do
  critique:
  - **Dois modos de salvar, explícitos:** cor/preset/rótulos = salvamento **diferido** com
    badge de pendências + `ConfirmarAlteracoesModal`; imagem (logo/ícone) = **imediato** via
    endpoint próprio (com seu próprio confirmar "remover?"). A badge de pendências cobre
    **só** cor/preset/rótulos.
  - **Preview ao vivo com var escopada:** as `--cor-primaria-*` são setadas **só num
    container de preview** (não no root do painel) ⇒ chrome do painel intocado. Preview é
    uma amostra representativa (não re-renderiza o `agendar`).
  - **Diff em linguagem leiga:** `diffPersonalizacao` mostra **amostra de cor** e **nome do
    preset**, não hex/enum crus (o `ConfirmarAlteracoesModal` mostra `de→para` como string —
    `ConfirmarAlteracoesModal.tsx:57-64` — então o mapeamento leigo é responsabilidade da
    página).
  - Rótulos com **placeholder = padrão** (mostra o default do `ROTULOS_PADRAO`).
- `src/routes.tsx` — rota `agendamento/personalizacao` sob `AppLayout`.
- `src/components/AppLayout.tsx` — nova aba no array `tabs` (`{ to, label, icone }`).

### agendar
- `src/lib/api/agendamento.ts` — `obterPersonalizacaoPublica(slug)` (path
  `public/${slug}/personalizacao` + header `x-tenant-slug`).
- `src/hooks/useAgendamento.ts` — hook `usePersonalizacaoPublica(slug)`.
- `src/components/TemaTenant.tsx` (novo) — aplica as 4 `--cor-primaria-*`
  (via `derivarRampa(corPrimaria)`, style inline no root), injeta logo/preset e provê
  `nome` + **rótulos** para a árvore (contexto). Fallback aurea em erro/loading (a tela
  **nunca** quebra).
- `src/pages/AgendarPage.tsx` — troca os **6** acentos `aurea-*` (linhas 91,131,142,168,
  208,289) por `primaria-*` no shade certo (inclui `hover:border-aurea-400 →
  hover:border-primaria-400`); usa `nome` + rótulos (`<h1>` = `agendarAcao`; "Escolha o
  {servico}", "{profissional}"...). Renderiza logo/preset. Mobile-first, sem redesenho.
- `src/pages/ReservaTokenPage.tsx` — **também é superfície pública por slug**
  (`App.tsx:14`) e usa `text-aurea-600`/`Button outline` (`ReservaTokenPage.tsx:41`):
  aplica o mesmo `TemaTenant` (carrega `usePersonalizacaoPublica`) para a confirmação não
  cair numa cor genérica. — achado do critique.

## Ordem de execução

1. **contracts** (cor/preset/rótulos+defaults/`resolverRotulos`/`Personalizacao`/
   `PersonalizacaoPublica`/tipos de imagem) → buildar `@aurea/contracts`.
2. **api núcleo** (model + migration + `selects`/`mapPersonalizacao` + obter/atualizar
   privado + leitura pública + rotas privadas e pública + testes). **Sem R2 ainda.**
3. **ui + painel + agendar** (token `--cor-primaria` no preset + `Button`; página de
   Personalização no painel; consumo no `agendar` com fallback aurea). — cor + preset +
   rótulos ponta-a-ponta, **sem upload**.
4. **[último] R2/upload** (env + `StorageProvider` + multer + subir/remover imagem +
   rotas + UI de upload no painel + render do logo no `agendar`).

Gates de revisão do Augusto entre passos grandes: **(1+2) contrato+api** → **(3) painel+
agendar (cor/preset/rótulos)** → **(4) R2/upload**.

## Ajustes pós-feedback (durante o PASSO 3, validação no browser do Augusto)

Três mudanças de rumo pedidas após ver a implementação rodando — todas já aplicadas:

1. **Presets viram FUNDO de verdade.** Antes o preset só guardava o valor (confuso, "não
   fazia nada"). Agora cada preset é um **padrão de fundo decorativo** tingido pela cor
   principal (`fundoPreset()` em `@aurea/ui`, via `color-mix` sobre `--cor-primaria-*`),
   aplicado nas duas telas públicas (no `TemaTenant`) e na prévia do painel. Enum ajustado:
   `folhas` → `bolhas` (renderizável e tingível); membros: `aurea`(limpo)/`ondas`/`grade`/
   `bolhas`.
2. **Gênero por termo (concordância do artigo).** "Escolha o consulta" estava errado
   ("a consulta"). Adicionados `servicoGenero`/`profissionalGenero` (`GeneroTermo` "m"|"f",
   default "m") ao contrato/modelo + helper `artigoDefinido(genero, plural)`. O `agendar`
   monta "Escolha {a/o} {termo}"; o painel tem um toggle por termo. Estados vazios usam o
   **plural** ("Sem {servicoPlural} disponíveis") — gênero-neutro.
3. **Painel TAMBÉM segue a cor do tenant** (reverte a decisão anterior de "painel
   intocado"). `TemaPainel` seta as `--cor-primaria-*` no root do painel logado; os acentos
   `aurea-*` da **área logada** viraram `primaria-*`. Ficam em aurea: telas pré-login
   (Login/Onboarding, sem tenant) e o wordmark "Aurea · Painel" (marca da plataforma).
   Consequência: a rampa ganhou o shade **100** (`primaria-100`), usado no painel.

## Riscos / rollback

- **Tema sem virar redesenho (revisado após o critique):** o rascunho anterior usava um
  token plano com fallback aurea-**600**, o que teria **escurecido o botão do painel**
  (base real = aurea-500 `#6366f1`) e sumido com o hover — quebrando a paridade que ele
  mesmo prometia. Correção: **rampa por shade** (`primaria-{50,400,500,600}`) com
  **fallback = valor aurea exato por shade** ⇒ painel pixel-idêntico por construção; o
  `agendar` deriva a rampa da cor-base. DoD: "painel visualmente inalterado" (Augusto).
  Rollback: reverter token + classes do Button. **Risco residual:** a rampa derivada
  (`derivarRampa`) pode gerar contraste ruim para cores extremas (muito claras/escuras) —
  mitigar com clamp de luminosidade + o Augusto valida no preview.
- **Set de rótulos fechado:** `.strict()` no `RotulosInput` + defaults no contrato evitam
  set infinito. Teste trava rejeição de chave desconhecida. Se precisar de chave nova =
  mudança de contrato (consciente), não config aberta.
- **Injeção via cor:** só hex `#RRGGBB` (regex) entra na CSS var — sem `url()`/expressão.
  Teste de validação trava valores fora do padrão.
- **R2 (dependência externa):** bucket/credenciais/CORS por ambiente são do Augusto. Até
  existirem, o passo 4 é implementado e testado com um **`StorageProvider` fake** (unit),
  e fica **fail-closed** se as env faltarem (não sobe imagem, não quebra o resto). Bucket
  **público** só recebe imagem de marca; upload segue endurecido. Rollback: manter
  `logoKey`/`iconeFundoKey` nulos ⇒ agendar cai no padrão.
- **Anti-abuso do upload (endurecido pelo guard):** tipo validado pelos **bytes**
  (`image-size`), **não** pelo `mimetype` declarado (spoofável); objeto gravado com o
  Content-Type validado; `<ext>`/`<tipo>` do servidor; teto de tamanho (~1–2 MB) e
  dimensão; **chave gerada pelo servidor** com prefixo opaco; **sem SVG** (evita
  stored-XSS no bucket público). **Bucket:** `GetObject` anônimo só; **`ListBucket`
  negado** (senão censo de tenants). Nota: upload é autenticado mas **sem rate-limit** — um
  tenant pode inflar storage; anti-abuso (teto de uploads/min por tenant) fica como
  follow-up opcional (não é furo de invariante).
- **Propagação/cache:** sem cache de borda na v1; o agendar reflete no próximo load. Se
  entrar CDN depois, prever revalidação (fora do escopo).
- **Migration no Windows:** parar o dev server da api antes de `migrate:dev`/`generate`
  (a engine trava o arquivo) — conforme convenção do projeto.
- **Direção de dependência:** buildar `@aurea/contracts` antes de api/painel/agendar a
  cada mudança de contrato (senão os apps veem o tipo velho).
