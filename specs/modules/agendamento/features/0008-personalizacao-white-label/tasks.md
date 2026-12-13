# Tarefas — [0008] Personalização do estabelecimento — white-label da tela pública

> Branch: `feat/agendamento-0008-personalizacao-white-label` (a partir da `staging`).
> Ordem: **contracts → api núcleo → ui+painel+agendar (cor/preset/rótulos) → [último] R2/upload**.
> Gates de revisão do Augusto entre passos grandes.

## Status da implementação (todos os 4 passos concluídos)

- **PASSO 1–4 implementados.** `@aurea/api` **113 testes verdes** (unit + HTTP de rota +
  upload); `contracts`/`ui` buildam; `api`/`painel`/`agendar` typecheck+lint+build sem
  novos erros. Migrations: `personalizacao`, `personalizacao_genero`.
- **Ajustes do feedback do Augusto (browser):** presets viraram **fundo** de verdade
  (`fundoPreset`, enum `folhas`→`bolhas`); **gênero por termo** (artigo concordando); o
  **painel também segue a cor** do tenant (`TemaPainel`). Ver "Ajustes pós-feedback" no
  `plan.md`.
- **Dependência externa pendente (não bloqueia o código):** credenciais/bucket **R2**. Até
  o Augusto provisionar (`R2_*` no `.env`, bucket público com `ListBucket` **negado**), o
  upload de logo é **fail-closed** (503 `STORAGE_INDISPONIVEL`) — o resto funciona. UI de
  upload cobre **logo**; `iconeFundo` custom existe na API mas sem UI dedicada na v1.

## PASSO 1 — contracts (@aurea/contracts)
- [ ] `CorHex` (regex `^#[0-9a-fA-F]{6}$`) e `IconePreset` (`z.enum(["aurea","ondas",
  "grade","folhas"])`, default `aurea`) — critério: exportados e importáveis; enum trava
  o set fechado de presets.
- [ ] `ROTULOS_PADRAO` (const, fonte única dos defaults) + `RotulosInput`
  (`z.object({...}).strict()`, todas as chaves opcionais) + `Rotulos` (resolvido, todas
  presentes) + `resolverRotulos(overrides): Rotulos` — critério: `.strict()` rejeita chave
  fora do set; `resolverRotulos({})` devolve `ROTULOS_PADRAO`.
- [ ] `PersonalizacaoInput = z.object({ corPrimaria: CorHex, iconePreset, rotulos:
  RotulosInput }).strict()`, `Personalizacao` (`{ corPrimaria, iconePreset, rotulos:
  Rotulos, logoUrl: nullable url, iconeFundoUrl: nullable url }`) e `PersonalizacaoPublica`
  (= `Personalizacao` **+ `nome: z.string()`**) — critério: `Publica` **não** tem
  `tenantId`/overrides crus; `.strict()` rejeita chave extra (ex.: `tenantId` no corpo);
  `nome` presente para identidade textual no passo 3.
- [ ] `TipoImagemPersonalizacao = z.enum(["logo","iconeFundo"])` e
  `UploadImagemResponse = Personalizacao` — critério: exportados (consumidos no passo 4).
- [ ] `derivarRampa(hex): { c50, c400, c500, c600 }` (deriva a rampa da cor-base por shift
  de luminosidade HSL, com clamp) — critério: exportado de `@aurea/ui`; `derivarRampa` de
  uma cor clara ainda gera 600 com contraste usável. (Pode viver em `@aurea/ui`; se ficar
  no contrato, reexportar.)
- [ ] `pnpm --filter @aurea/contracts build` verde; consumidores tipados.

## PASSO 2 — api núcleo (sem R2)
- [ ] Schema Prisma `PersonalizacaoAgendamento` (`tenantId @id`, `corPrimaria @default
  "#6366F1"`, `iconePreset @default "aurea"`, `rotulos Json @default "{}"`, `logoKey
  String?`, `iconeFundoKey String?`, `midiaPrefixo String?`, timestamps,
  `@@map("agendamento_personalizacao")`) — critério: `prisma:generate` ok; default =
  **aurea-500** `#6366F1` (base do Button). — **invariante: isolamento** (`tenantId` é a
  PK; 1 linha/tenant, molde `AgendamentoConfig`).
- [ ] Migration `<ts>_personalizacao` (`CREATE TABLE ...` com defaults) — critério:
  `migrate:dev` aplica (dev server parado — engine trava no Windows). — invariante:
  isolamento.
- [ ] `selects.ts`: `personalizacaoSelect` + `mapPersonalizacao(linha, urlBase)` — critério:
  resolve rótulos via `resolverRotulos`, monta `logoUrl`/`iconeFundoUrl` a partir das keys
  (null quando sem key); **nunca** expõe `tenantId`.
- [ ] `services/personalizacao/ObterPersonalizacaoService.ts` (privado) — critério: `where
  {tenantId}`; sem linha ⇒ padrões (molde `ObterConfigService`). — invariante: isolamento.
- [ ] `services/personalizacao/AtualizarPersonalizacaoService.ts` (privado) — critério:
  `upsert {where:{tenantId}, create/update}` com `tenantId` **pinado após o spread**
  (`{ ...input, tenantId }`); grava só chaves conhecidas de rotulos. — invariante:
  isolamento (não confia em `tenantId` do corpo).
- [ ] `services/personalizacao/ObterPersonalizacaoPublicaService.ts` (público) — critério:
  `where {tenantId}`, junta o `nome` do `Tenant`, devolve `PersonalizacaoPublica`
  (exposição mínima via `select`+mapper, nunca linha crua). — **invariante: superfície**
  (mínimo) + isolamento.
- [ ] Rotas privadas em `routes.ts`: `GET /personalizacao`, `PUT /personalizacao` (valida
  `PersonalizacaoInput`) — critério: registradas **APÓS** o `.use` (herdam
  `ensureAuthenticated→withTenant→ensureEntitlement`). — **invariante: entitlement**.
- [ ] Rota pública em `publicRoutes.ts`: `GET /personalizacao` — critério: registrada
  **APÓS** o `.use` (herda `rateLimitPublicoLeitura→withTenant→ensureEntitlement`);
  `tenantId` de `req.tenant!.id` (slug), nunca de body/param extra. — **invariante:
  superfície + entitlement**.
- [ ] Testes unit (Vitest): (a) obter sem linha ⇒ padrões (cor/preset/rótulos padrão);
  (b) atualizar faz upsert e persiste overrides; (c) **isolamento:** tenant B não lê/grava
  a personalização de A (`where {tenantId}` explícito — espelhar `isolamento.spec.ts`);
  (d) **exposição mínima:** saída pública **não** contém `tenantId`/`logoKey`/overrides
  crus (tem `nome`); (e) **set fechado:** `RotulosInput.parse` rejeita chave desconhecida;
  (f) **cor:** `CorHex` rejeita valor fora de `#RRGGBB` (anti-injeção); (g)
  `resolverRotulos` mescla padrão ⊕ override; (h) **body-injection:**
  `PersonalizacaoInput.strict().parse({..., tenantId})` rejeita, e o service grava o
  `tenantId` da sessão (não o do corpo). — critério: `pnpm --filter @aurea/api test` verde.
- [ ] Testes **HTTP de rota** (montar harness supertest se ainda não houver — pendência
  registrada na 0007): (h) `GET public/:slug/personalizacao` sem assinatura ativa/trial ⇒
  **402** `ENTITLEMENT_REQUIRED`; (i) resposta pública tem só os campos de
  `PersonalizacaoPublica` (sem `tenantId`); (j) `GET/PUT /personalizacao` privado sem
  sessão ⇒ **401**. — critério: testes verdes; se o harness for inviável nesta sessão,
  **registrar explicitamente** como feito-ou-follow-up (não silenciar).

## PASSO 3 — ui + painel + agendar (cor + preset + rótulos, sem upload)
### ui / config
- [ ] `packages/config/tailwind/preset.js`: token `primaria` como **rampa por shade**
  `{50,400,500,600} = var(--cor-primaria-NNN, <aurea-NNN exato>)` — critério: `aurea`
  intacto; cada fallback = valor aurea exato (`preset.js:12-18`); `bg/text/border/ring-
  primaria-NNN` disponíveis.
- [ ] `packages/ui/src/button.tsx`: trocar os **4** usos aurea pelos shades `primaria`
  correspondentes (`bg-500`, `hover:bg-600`, `bg-50`, `ring-400`, `text-600`, `border-500`)
  — critério: var não setada ⇒ **pixel-idêntico ao aurea** (base 500 = `#6366f1`, hover
  600 distinto); com vars ⇒ tematiza. — DoD: paridade visual do painel (browser, Augusto).
- [ ] `packages/ui/src/index.ts`: `derivarRampa(hex)` (já no PASSO 1) exportado e usado no
  agendar — critério: importável por `@aurea/agendar`.
- [ ] **Assets de preset** `ondas/grade/folhas` (SVG inline) + mapa `preset→asset`;
  `aurea` = visual atual — critério: os 3 presets do enum renderizam algo; padrão visual
  alinhado com o Augusto (senão manter só `aurea` + placeholders e travar o enum depois).

### painel
- [ ] `lib/api/agendamento.ts`: `obterPersonalizacao`, `atualizarPersonalizacao` — critério:
  tipadas pelos contratos.
- [ ] `hooks/usePersonalizacao.ts`: query + mutation (molde `useAgendamentoConfig`) —
  critério: mutation atualiza a cache da query ao salvar.
- [ ] `PersonalizacaoPage` (a) **esqueleto + rótulos**: form molde `ConfigPage` (Card,
  useForm, badge de dirty, toast, `ConfirmarAlteracoesModal`); campos de rótulo com
  **placeholder = `ROTULOS_PADRAO`** — critério: edita rótulos; ações à direita; toast (não
  "Salvo!").
- [ ] `PersonalizacaoPage` (b) **color picker** (controle novo — não existe no painel) —
  critério: escolhe hex; validado por `CorHex`.
- [ ] `PersonalizacaoPage` (c) **seletor de preset** (controle novo) — critério: escolhe
  entre os membros de `IconePreset`.
- [ ] `PersonalizacaoPage` (d) **preview ao vivo com var escopada** — critério: as
  `--cor-primaria-*` (via `derivarRampa`) são setadas **só num container de preview**, não
  no root do painel; chrome do painel intocado; preview é amostra representativa.
- [ ] `PersonalizacaoPage` (e) **salvamento diferido + diff leigo**: cor/preset/rótulos via
  badge de pendências + `ConfirmarAlteracoesModal`; `diffPersonalizacao` mostra **amostra
  de cor** e **nome do preset** (não hex/enum crus) — critério: modal legível por leigo.
- [ ] `routes.tsx` + `AppLayout.tsx`: rota e aba `agendamento/personalizacao` — critério:
  aba no nav (desktop + barra mobile) abre a página.

### agendar
- [ ] `lib/api/agendamento.ts`: `obterPersonalizacaoPublica(slug)` — critério: path
  `public/${slug}/personalizacao` + header `x-tenant-slug`; tipado por
  `PersonalizacaoPublica`. — endurecimento: trata 4xx/429 com fallback (não quebra).
- [ ] `hooks/useAgendamento.ts`: `usePersonalizacaoPublica(slug)` — critério: erro/loading
  ⇒ **fallback aurea** (tela nunca quebra).
- [ ] `components/TemaTenant.tsx` (novo): aplica as **4** `--cor-primaria-*` (via
  `derivarRampa(corPrimaria)`, style inline no root), provê `nome` + rótulos por contexto,
  injeta preset — critério: cor do tenant pinta os acentos `primaria`; sem config ⇒ aurea.
  — **endurecimento**: só consome campos de `PersonalizacaoPublica`.
- [ ] `pages/AgendarPage.tsx`: trocar as **6** ocorrências `aurea-*` (91,131,142,168,208,
  289) por `primaria-*` no shade certo (inclui `hover:border-aurea-400`); `<h1>` +
  títulos compostos a partir dos rótulos (`agendarAcao`, "Escolha o {servico}", etc.);
  exibir `nome` — critério: mobile-first, sem redesenho; textos do dicionário onde há
  chave (títulos sem chave, ex. "Seus dados", ficam fixos — set fechado v1).
- [ ] `pages/ReservaTokenPage.tsx`: aplicar `TemaTenant`/`usePersonalizacaoPublica` (é
  superfície pública por slug — `App.tsx:14`) e trocar `text-aurea-600`/`Button outline`
  por `primaria` — critério: a confirmação pós-agendamento herda a marca do tenant.

## PASSO 4 — [último] R2 / upload de logo + ícone de fundo custom
- [ ] `env.ts`: `R2_ACCOUNT_ID?`, `R2_ACCESS_KEY_ID?`, `R2_SECRET_ACCESS_KEY?`,
  `R2_BUCKET?`, `R2_PUBLIC_URL?` (opcionais) — critério: api sobe sem eles; upload
  **fail-closed** se faltarem.
- [ ] `shared/infra/storage/IStorageProvider.ts` + `R2StorageProvider.ts` (S3-compatible,
  `@aws-sdk/client-s3`) + token `"StorageProvider"` no `container.ts` — critério:
  `salvar/remover/urlPublica`; testável com **provider fake**.
- [ ] `services/personalizacao/SubirImagemPersonalizacaoService.ts` (privado) — critério
  (hardening do guard): (1) valida o **tipo pelos bytes** (`image-size` decodifica o
  buffer) e cruza com a allowlist png/jpeg/webp — **não** confia no `file.mimetype`; **sem
  SVG**; (2) **teto de tamanho** (~1–2 MB) e **dimensão**; (3) gera/reusa `midiaPrefixo`
  opaco do tenant; (4) chave `personalizacao/<midiaPrefixo>/<tipo>-<hash>.<ext>` com
  `<tipo>` do enum e **`<ext>` derivada do mime validado** (nunca do nome do cliente);
  (5) sobe no R2 com `ContentType` = mime validado; grava `logoKey`/`iconeFundoKey`;
  devolve `Personalizacao`. — **invariante: superfície (upload endurecido) + isolamento
  (chave com prefixo opaco, sem `tenantId` na URL)**.
- [ ] `services/personalizacao/RemoverImagemPersonalizacaoService.ts` (privado) — critério:
  limpa a key e remove o objeto do R2. — invariante: isolamento.
- [ ] Rotas privadas `POST /personalizacao/imagem` (multer memory + limite de tamanho) e
  `DELETE /personalizacao/imagem/:tipo` — critério: registradas **após** o `.use`
  (auth+entitlement); `:tipo`/campo validado por `TipoImagemPersonalizacao` **nos dois**.
  — invariante: entitlement + superfície.
- [ ] **Bucket R2 (ops):** policy `GetObject` anônimo só; **`ListBucket` NEGADO**;
  documentar no `.env.example` + nota de provisioning — critério: registrado (impede censo
  de tenants). — invariante: isolamento.
- [ ] deps: `@aws-sdk/client-s3`, `multer` (+ `@types/multer`), `image-size` — critério:
  instaladas em `@aurea/api`.
- [ ] Painel: upload de logo/ícone na `PersonalizacaoPage` (com preview + remover) —
  critério: sobe imagem e mostra no preview; remove volta ao padrão.
- [ ] Agendar: render do `logoUrl`/`iconeFundoUrl` no lugar do texto/preset quando houver
  — critério: logo aparece na tela pública; sem logo ⇒ preset/padrão.
- [ ] Testes: (a) validação **por bytes** rejeita png-fake (Content-Type `image/png` mas
  bytes de SVG/HTML), mime fora da allowlist, tamanho e dimensão acima do teto; (b) chave
  usa `midiaPrefixo` opaco (não o `tenantId`) e `<ext>` do mime (não do nome do cliente);
  (c) `:tipo` do POST fora do enum ⇒ rejeita (anti-traversal); (d) upload sem env R2 ⇒
  fail-closed (erro claro, não 500 silencioso); (e) HTTP: `POST /personalizacao/imagem`
  sem sessão ⇒ 401. — invariante: superfície.

## Validação final (Definition of Done)
- [ ] `pnpm --filter @aurea/contracts build` verde antes dos apps.
- [ ] `@aurea/api`, `@aurea/painel`, `@aurea/agendar` `typecheck`/`lint` sem novos erros.
- [ ] `pnpm --filter @aurea/api test` verde (unit + HTTP de rota; se o harness HTTP ficar
  como follow-up, registrar aqui explicitamente).
- [ ] Paridade visual do painel confirmada (Button/tema não alteraram o painel).
- [ ] Fluxo funcional no browser (Augusto): painel edita cor/preset/rótulos/logo com
  preview; agendar reflete a marca do tenant; sem config ⇒ padrão aurea; tela pública não
  quebra em erro/loading.
