# Tarefas — [0010] Interface da área administrativa (`apps/admin`)

> Branch `feat/0010-interface-area-administrativa` a partir de **`feat/0008-area-administrativa`**.
> Baseline a não regredir: **api 446 · contracts 170 · ui 30**, typecheck/lint/build limpos.
> Ordem: `contracts → api → e-0 (manual) → admin (scaffold → sessão → telas) → raiz`.
> Origem: as 8 tarefas `x-1..x-8` da 0008, com as correções dos dois validadores
> ([`critique.md`](./critique.md) B1–B8/C1–C12, [`invariantes-guard.md`](./invariantes-guard.md) A1–A5).

## contracts (`@aurea/contracts`)

- [x] **c-1** `AlterarStatusTenantSaida` em `src/core/admin.ts` (`tenantId`, `status`,
  `semEfeito`), na seção "Escrita — a alavanca", com o docstring explicando que `semEfeito`
  **não é erro** e que a 0008 contratou só a entrada. — *aceite:* casa campo a campo com o
  `return` de `AlterarStatusTenantService`; `src/core/index.ts` **não** precisa de linha nova
  (`:42` já reexporta o módulo).
- [x] **c-2** 🔴 `ResumoPlataforma.assinaturasPorEstado`: **`z.record` → `z.object`** com as
  cinco chaves. — *aceite:* o docstring explica que `z.record` de enum infere
  `Partial<Record<…>>` (`dist/index.d.ts:945`), o que faria a tela renderizar **vazio** em vez
  de `0`; o serviço já constrói os cinco (`ResumoPlataformaService.ts:61-67`), então isto
  transforma convenção em **garantia do contrato**. — achado **B2**.
- [x] **c-3** Testes em `src/core/admin.spec.ts`. — *aceite:* `semEfeito` obrigatório; `status`
  só aceita `TenantStatus`; **o resumo recusa objeto com estado faltando** (é o ponto do `c-2`);
  contracts verde com ≥ 170 + os novos.
- [x] **c-4** `pnpm --filter @aurea/contracts build` limpo. — *aceite:* **bloqueante** para tudo
  depois; o `apps/admin` lê o `dist`, não o fonte.
  ⚠️ **Não tocar nos schemas de leitura** — eles **são** a projeção da exceção à invariante 1.

## api

- [x] **a-1** `AlterarStatusTenantService.ts`: remover a `interface SaidaAlterarStatus` (linha
  **15**) e tipar o `Promise<>` pelo tipo do contrato. — *aceite:* **mudança de tipo apenas**;
  `pnpm --filter @aurea/api test` continua **446** e nenhum teste muda de semântica. (Verificado:
  duas ocorrências do símbolo, ambas no próprio arquivo; `admin.http.spec.ts:567` fixa o corpo,
  que não muda.)
- [x] **a-2** 🔴 `CORS_ORIGINS` ganha as origens do admin nos **quatro** arquivos:
  - `apps/api/.env` e `.env.dev` → `http://localhost:5175` **e** `https://seabratech-admin.exemplo.dev`
  - `apps/api/.env.example` → **só** `http://localhost:5175` (o arquivo só lista localhost hoje —
    preservar o papel dele)
  - 🔴 **`apps/api/.env.dev.example`** → as **duas**. É o **único versionado que carrega os
    túneis** (`:14`); `.gitignore:14-18` ignora `.env` e `.env.dev`.
  — *aceite:* um clone novo que faça `cp .env.dev.example .env.dev` sobe com o admin
  funcionando. ⚠️ Sem o quarto arquivo, a `a-2` edita dois arquivos que ninguém mais tem — e o
  erro **não parece de CORS** (achado **B4**). — invariante: **superfície** (duas origens
  nomeadas, sem curinga).
- [x] **a-3** `pnpm --filter @aurea/api typecheck && test` verde. — *aceite:* 446, sem mudança de
  semântica.

## Ambiente — provisionamento manual (**do Augusto**, antes do scaffold)

- [ ] **e-0** 🔴 **Provisionar o túnel do admin** (achado **B7**/**P19**): criar o túnel nomeado
  no Cloudflare, gerar a credencial `<UUID>.json`, escrever
  `%USERPROFILE%\.cloudflared\config-seabratechadmin.yml` apontando
  `seabratech-admin.exemplo.dev` → `http://localhost:5175`, e criar o **CNAME DNS**. — *aceite:*
  `cloudflared --config <caminho> tunnel run` sobe sozinho. ⚠️ **Nada disso está no repo** — o
  `config.example.yml` é só o formato. Sem este passo, o `concurrently -k` do `dev:all` mata o
  Vite junto com o `cloudflared` e o sintoma não aponta para o túnel. Até lá, usar `dev:app`.

## apps/admin — scaffold (entrega um app que sobe, buildia e testa)

- [x] **x-1** Scaffold espelhando `apps/painel`, **com as sete diferenças** do `plan.md`
  §"O formato do app":
  - `vite.config.ts`: porta **5175**, `strictPort`, `allowedHosts: ["seabratech-admin.exemplo.dev"]`,
    `optimizeDeps.exclude` dos pacotes do workspace;
  - 🔴 `tailwind.config.ts`: preset de `@aurea/config` **e** `content` incluindo
    `"../../packages/ui/src/**/*.{ts,tsx}"` — `@aurea/ui` é publicado só como JS e **sem essa
    glob nenhuma classe do `Button` é gerada**; o sintoma pareceria o CR4 sem ser (achado **B5c**);
  - 🔴 `tsconfig.json`: `"types": ["vite/client","react","react-dom","node"]` **e** `@types/node`
    nas devDeps — o array `types` **substitui** a inclusão automática de `@types/*`, e os testes
    estruturais usam `node:fs`/`__dirname` (achado **B5a**);
  - 🔴 devDeps com **`vitest`**, `@types/node`, `concurrently` e script `"test": "vitest run"` —
    nenhum app web tem `vitest` hoje (achado **B5b**);
  - deps com `react-router-dom`, `@tanstack/react-query`, `react-hook-form`,
    `@hookform/resolvers`, `axios`, `zod`, `lucide-react`, `@aurea/contracts`, `@aurea/ui`;
  - `postcss.config.js`, `eslint.config.js`, `index.html` (`Aurea · Administração`),
    `src/index.css`, **e um `src/main.tsx` mínimo** (sem ele o `vite build` falha no rollup e o
    `tsc` dá TS18003 — achado **B5d**);
  - `scripts/env-switch.js` + `.env.example` (`http://localhost:3333`), `.env.dev.example` e
    `.env.prod.example` (`https://seabratech-api.exemplo.dev` — o túnel da api, porque um navegador
    em outra máquina não alcança o `localhost` desta), **e criar o `.env.dev` local** (o
    `env-switch.js` aborta com `exit(1)` se ele faltar).
  — *aceite:* `typecheck`, `lint`, `build` **e** `test` limpos, e `dev:app` sobe em
  `http://localhost:5175`.
- [x] **x-2** Scripts de dev **no padrão do `agendar`, não do painel**: `dev:app`, `dev:tunnel`,
  e `dev:all = dev:app + dev:tunnel`. 🔴 **Sem `dev:libs`** — `turbo run dev --dry` mostra que o
  turbo **já sobe** `@aurea/contracts#dev` e `@aurea/ui#dev`, e o painel os roda de novo por
  dentro; um terceiro `tsup --watch` no mesmo `dist`, no Windows e sem `--clean`, dá
  `EPERM/EBUSY` e bundle lido pela metade (achado **C4**). Mais
  `cloudflared/config.example.yml` versionado. — *aceite:* **`turbo run dev --dry` lista 7
  tasks** (hoje são 6) e o admin responde em `http://localhost:5175`.
- [x] **x-3** `apps/admin/CLAUDE.md` no formato do `apps/painel/CLAUDE.md`, com as **cinco**
  regras que só valem aqui: (1) **bearer em memória**, nunca storage nem cookie (D1); (2) **nunca
  setar `--cor-primaria-*`** (CR4); (3) **desktop-first** (N4); (4) 🔴 **nunca
  `credentials: "include"`** em fetch nenhum — `cors({credentials:true})` é global em
  `app.ts:26` e a origem do admin herdou o direito, então isso **funcionaria** (achado **A4**);
  (5) **nunca segredo em `VITE_*`** (vai para o bundle público). — *aceite:* registra também que
  o modificador de opacidade **não funciona** sobre `primaria-*`/`sobre-primaria` e **falha em
  silêncio** (achado #27 do roadmap, `preset.js:38-40`) — uma tela de tabela densa é justo onde
  alguém escreve `bg-primaria-500/5`. E que o app consome só as 10 rotas.

## apps/admin — sessão e cliente HTTP (antes das telas)

> ⚠️ Este bloco vem **antes** de qualquer tela, pela mesma razão da `a-11` da 0008: as travas
> precisam existir antes do primeiro `localStorage` que alguém escreveria por reflexo.

- [x] **x-4** `lib/rotasAdmin.ts` — as **10** rotas como constante nomeada, agrupadas em anônimas
  (4) e com sessão (6). — *aceite:* nenhum caminho `/admin/...` literal solto em `src/lib/api/**`.
  — invariante: **isolamento**.
- [x] **x-5** 🔴 `lib/sessao401.ts` — `decidirPor401(status, code: string | undefined)` **pura**,
  com `CODIGOS_SESSAO_MORTA = ["UNAUTHENTICATED","SESSAO_REVOGADA"]` como **allowlist**. Corrige
  o **`x-4` da 0008**: reagir ao status `401` faria senha errada limpar a sessão e engolir a
  mensagem do formulário. — *aceite:* `code` aceita **`undefined`** (o 500 genérico do
  `errorHandler` não tem o campo); o comentário explica allowlist vs denylist citando o **CR2**
  da 0008 — um 401 novo no futuro **não** pode encerrar sessão em silêncio.
- [x] **x-6** 🔴 `lib/sessao401.spec.ts` — a tabela §N7 inteira: `UNAUTHENTICATED` e
  `SESSAO_REVOGADA` encerram (motivo `expirada`/`revogada`); `INVALID_CREDENTIALS`,
  `DESAFIO_INVALIDO`, `CODIGO_INVALIDO`, `ADMIN_BLOQUEADO` (429), `RATE_LIMITED` (429),
  `ADMIN_INDISPONIVEL` (503), `VALIDATION_ERROR` (400) e `TENANT_NOT_FOUND` (404) **não**
  encerram. — *aceite:* mais dois casos — 401 de **código desconhecido** e **500 sem `code`** —
  que também não encerram.
- [x] **x-7** `lib/api.ts` — axios com `withCredentials: false`, holder de módulo
  `definirToken()` alimentando o interceptor de request (`Authorization: Bearer`), e interceptor
  de response delegando a `decidirPor401`. — *aceite:* teste afirmando `withCredentials === false`
  e que sem token não sai header `Authorization`. ⚠️ **Não** pôr `retry` aqui — o axios não tem
  essa opção e a linha seria um no-op (achado **C3**); ver `x-10`. — invariante: **superfície**.
- [x] **x-8** 🔴 `lib/api/{auth,tenants,resumo,auditoria}.ts` — cada função termina em
  **`.parse(res.data)`** com o schema do contrato (`TenantAdminDetalhe.parse(...)`,
  `paginaDe(TenantAdminResumo).parse(...)`, `paginaDe(AuditoriaItem).parse(...)`,
  `ResumoPlataforma.parse(...)`, `AdminDesafio.parse(...)`, `AdminSessao.parse(...)`,
  `AlterarStatusTenantSaida.parse(...)`).
  — *aceite:* o comentário explica que **não é zelo**: as quatro datas são `z.coerce.date()`
  (`admin.ts:186,211,212,322`), logo `z.infer` é `Date`, mas o que vem no `res.json()` é
  **string ISO** — sem o `parse`, `criadoEm.toLocaleDateString()` quebra em runtime com
  typecheck e build **verdes** (achado **B1**). E que o efeito colateral é a garantia: o zod
  **descarta chave desconhecida**, então a projeção fechada vira **barreira de runtime**.
  — invariante: **isolamento**.
- [x] **x-9** `contexts/SessaoAdminContext.tsx` — `token` + `AdminPublic` + `motivoSaida` em
  `useState`; a função que estabelece/limpa a sessão é a **única** que toca o holder do `x-7`. —
  *aceite:* comentário explicando que recarregar desloga **de propósito** (D1), que
  `localStorage` desfaria a decisão, **e** que o `motivoSaida` não sobrevive ao reload — por
  isso o critério 9 fala em login limpo e o 10 só vale para 401 em sessão viva.
- [x] **x-10** `contexts/ToastContext.tsx` (cópia do painel) + `lib/erros.ts`
  (`mensagemErro`/`codigoErro`) + `main.tsx` com os providers e o **`QueryClient`** com
  `defaultOptions.queries`:
  - 🔴 **`retry: false`** — um 401 re-tentado 3× gasta cota de rate-limit (achado **C3**);
  - 🔴 **`refetchOnWindowFocus: false`** — `registrarLeituraAdmin` (`routes.ts:117`) registra
    **toda** leitura cross-tenant; com o padrão ligado, cada alt-tab grava linhas que ninguém
    pediu e o log passa a medir **foco de janela** em vez de intenção (achado **A2**).
  — *aceite:* o comentário de cada uma cita a razão real, não performance. Toasts no padrão da
  casa; nada de "Salvo!".
- [x] **x-11** 🔴 `guardas.gate.spec.ts` — os **dois** testes estruturais sobre `apps/admin/src`:
  - **(i) `semStorage`** — nenhuma ocorrência de `localStorage`, `sessionStorage` ou
    `document.cookie`.
    ⚠️ **Lê `.ts` E `.tsx`.** O modelo da casa filtra `.endsWith(".ts")`
    (`routes.gate.spec.ts:89`), e `"SessaoAdminContext.tsx".endsWith(".ts")` é **`false`** —
    copiar o filtro daria **verde** sobre o arquivo exato que a D1 existe para proteger. Um
    guarda que passa quando a invariante é violada é pior que nenhum (achado **B6**).
    ⚠️ **Remove comentários antes de casar** (`semComentarios`, `routes.gate.spec.ts:78`), senão
    falha no comentário que o `x-9` exige.
  - **(ii) `rotasConhecidas`** — **duas metades**: todo literal `/admin/...` em `src/lib/api/**`
    está na allowlist, que tem **exatamente 10** entradas; **e** todo call-site de
    `api.get/post/put/delete` recebe um **identificador importado de `rotasAdmin.ts`**, nunca
    literal nem expressão montada — sem esta segunda metade, um `api.get("/admin" + x)` escapa
    por concatenação (achado **A3**).
  — *aceite:* escrever `localStorage` **num `.tsx`** quebra a suíte; acrescentar uma 11ª rota
  quebra a suíte. — invariante: **isolamento + superfície**.

## apps/admin — login (tela 1) e códigos (tela 2)

- [x] **x-12** `LoginPage` como máquina de 4 estados (`senha → totp | totp_cadastro → codigos`,
  com desvio `recuperacao` a partir de `totp`). — *aceite:* o `desafioToken` vive no `useState`
  da página e **não** vai para o contexto, para a URL nem para storage.
- [x] **x-13** `PassoSenha` → `POST /admin/login`. — *aceite:* `INVALID_CREDENTIALS` aparece no
  formulário **sem navegar e sem limpar nada** (é o `x-5` valendo na prática).
- [x] **x-14** `PassoTotp` (6 dígitos) → `POST /admin/login/totp`, e o ramo **`totp_cadastro`**
  com o **QR** (`<img src={qrCodeDataUrl}>`) **e** o `otpauthUri` em texto copiável →
  `POST /admin/totp/ativar`. — *aceite:* os dois ramos saem do **mesmo** `AdminDesafio`;
  `CODIGO_INVALIDO` erra o campo sem sair do passo (verificado: errar o código **não** invalida
  o desafio nem o segredo, `AtivarTotpAdminService.ts:71,76`).
- [x] **x-15** 🔴 **O aviso de que o QR muda a cada tentativa** (critério 14b, achado **B8**).
  Junto do QR, no ramo de cadastro: *"Se você já tinha escaneado um QR desta tela antes, **apague
  aquela entrada do autenticador** — só a deste QR vale."* — *aceite:* o texto também aparece
  quando um `DESAFIO_INVALIDO` devolve a pessoa ao passo 1 **no ramo de cadastro**.
  ⚠️ `AutenticarAdminService.ts:93-100` regenera e recifra o segredo em **todo** login enquanto
  `totpAtivadoEm` é `null` — é intencional (cadastro abandonado não deixa segredo pendurado) — e
  `montarUriTotp` (`totp.ts:53-55`) usa rótulo fixo, então duas tentativas produzem **entradas
  visualmente idênticas** no autenticador e a antiga nunca mais confere. Sem este aviso, a tela
  de primeiro acesso tem um beco.
- [x] **x-16** Link "Não tenho o telefone" → `PassoRecuperacao` →
  `POST /admin/login/recuperacao`, reusando o **mesmo** `desafioToken`. — *aceite:* não volta ao
  passo 1.
- [x] **x-17** 🔴 Textos próprios para os desfechos que não são erro de campo, **um por código,
  não por status**. ⚠️ **Os dois 429 dizem "15 minutos" com todas as letras** (decisão do gate):
  - `ADMIN_BLOQUEADO` (**429**, conta) → **"Esta conta foi bloqueada por 15 minutos após 5
    códigos errados."**, campo do código desabilitado;
  - `RATE_LIMITED` (**429**, IP) → **"Você atingiu o limite de 5 tentativas de entrada. Aguarde
    até 15 minutos e tente de novo."** — texto **diferente** do anterior: não foi a conta que
    bloqueou. ⚠️ A tela **substitui** a mensagem da api, que diz só "Muitas tentativas. Tente
    novamente mais tarde." (`adminRateLimiter.ts:20-24`) — "mais tarde" numa tela de login é a
    diferença entre esperar e achar que quebrou. ⚠️ **"Até" 15 minutos**: a janela do
    `express-rate-limit` é fixa, então quem estoura no minuto 14 espera 1 — o número é teto, e
    prometê-lo como prazo seria mentir para cima;
  - `ADMIN_INDISPONIVEL` (**503**) → "A área administrativa não está configurada neste servidor.";
  - `VALIDATION_ERROR` (**400**) → erro de campo (ex.: código com menos de 6 dígitos **dá 400**,
    não `CODIGO_INVALIDO` — `admin.ts:126`);
  - `DESAFIO_INVALIDO` → volta ao passo 1 explicando (+ o aviso do `x-15` no ramo de cadastro).
  — *aceite:* ⚠️ **não escrever ramo para `403`** — não existe um único `403` em `/admin`
  (achado **B3**); e nenhum destes cai no toast genérico. ⚠️ Os textos de espera são **fixos**:
  `cors()` não expõe os headers `RateLimit-*` ao JS.
- [x] **x-18** A linha do motivo de saída: chegando com `motivoSaida`, o login mostra "Sua sessão
  expirou. Entre de novo." ou "Sua sessão foi encerrada. Entre de novo.". — *aceite:* **não
  aparece num acesso limpo** — e um reload **é** um acesso limpo (critério 9).
- [x] **x-19** 🔴 `PassoCodigos` — os **10** códigos com aviso de que **não voltam**, botão
  **Copiar**, botão **Baixar `.txt`**, e caixa "Guardei os códigos em lugar seguro" que
  **destrava** o botão de entrar (decisão **N3**). — *aceite:* sem a marcação não dá para
  prosseguir; os códigos vivem **só** no estado desta tela.
- [x] **x-20** Os dois avisos honestos: (i) o `.txt` fica **em claro** no disco, guarde no
  gerenciador de senhas; (ii) **não há rota que os liste de novo** — perdê-los custa recriar a
  conta pelo CLI, no servidor. — *aceite:* texto leigo, sem jargão e sem código de erro.

## apps/admin — telas 3 a 6

- [x] **x-21** `components/AdminLayout.tsx` — navegação (Resumo · Estabelecimentos · Trilha),
  e-mail do admin logado e "Sair". Guarda de rota: sem token ⇒ `/login`, **sem estado
  `carregando`** (não há cookie a recuperar — consequência do D1). — *aceite:* o app **não seta
  `--cor-primaria-*`** em lugar nenhum (**CR4**); `@aurea/ui` segue usando `primaria-*` por
  dentro e isso está certo.
- [x] **x-22** `ResumoPage` em `/` (decisão **N5**): `tenantsAtivos`, `tenantsSuspensos`, os
  **cinco** estados de assinatura e `reservas30d` rotulado com `DIAS_RESUMO_RESERVAS` dias. —
  *aceite:* **só números**; nenhum campo é string vinda de linha de dado. Os cinco estados vêm
  garantidos pelo `c-2` — **sem `?? 0` espalhado pela tela**. — invariante: **isolamento**.
- [x] **x-23** `TenantsPage` em `/estabelecimentos` — tabela paginada com **busca** (nome/slug,
  com debounce) e **filtro por status**. `porPagina` respeita `MAX_POR_PAGINA`. — *aceite:* a
  chave do TanStack Query inclui os filtros, senão a paginação serve página errada.
- [x] **x-24** `components/Paginacao.tsx` + `Selos.tsx` (status do tenant e estado da assinatura)
  — reusados pela lista e pela trilha. — *aceite:* um componente só, não dois divergentes.
- [x] **x-25** `TenantDetalhePage` em `/estabelecimentos/:tenantId`, abas **Dados | Trilha**:
  identidade, status, owner (nome + e-mail), nº de usuários, `stripeCustomerId` e as datas de
  cobrança. — *aceite:* mostra **exatamente** o que `TenantAdminDetalhe` traz, e
  `404 TENANT_NOT_FOUND` **na leitura** tem texto próprio (a spec só o associava à escrita —
  achado **B3**). ⚠️ Faltou dado? A resposta **não** é alargar o `select` da api — é uma spec, e
  o `routes.gate.spec.ts` da 0008 quebra de propósito. — invariante: **isolamento**.
- [x] **x-26** 🔴 `components/MotivoModal.tsx` — **dialog centralizado local**, não o
  `BottomSheet`. — *aceite:* o comentário registra as duas razões verificadas: `useConfirm`
  resolve `Promise<boolean>` e **não tem canal de retorno nem gate de validação**
  (`confirm.tsx:21,46-50`); e o `BottomSheet` em 1440px fica colado na borda inferior com 448px
  fixos (`max-w-md`), tem **alça de arrastar** (afordância mobile) e o `travarScroll`
  (`scroll-lock.ts:23`) **remove a barra de rolagem e desloca a página** no desktop — colisão
  direta com o N4 (achado **C8**). Textarea validado pelo `AlterarStatusTenantInput` do contrato
  — não por uma cópia da regra —, foco ao abrir, `Esc` fecha, botão vermelho com estado de
  carregamento. ⚠️ `@aurea/ui` **não** é forkado nem alargado.
- [x] **x-27** 🔴 Suspender: rótulo **"Suspender por abuso ou fraude"** e, no modal, o aviso de
  que **a cobrança no Stripe não é interrompida**, com o encaminhamento para o Customer Portal
  da 0005 (ajuste **CR3**). — *aceite:* sem isso, atender "quero pausar" com uma suspensão corta
  o acesso e segue cobrando o cartão, e o passo seguinte é chargeback. Hoje o aviso só existe no
  docstring da rota e no `--help` do CLI; **a tela é o lugar dele**.
- [x] **x-28** Reativar: mesmo modal, mesmo motivo obrigatório, **sem** o aviso de cobrança. —
  *aceite:* `semEfeito: true` vira toast informando que nada mudou (não é erro);
  `404 TENANT_NOT_FOUND` tem texto próprio. A mutation invalida o detalhe **e** a trilha daquele
  tenant.
- [x] **x-29** `AuditoriaPage` em `/auditoria` (decisão **N6**) — paginada, filtro por **ação**
  (as 10 do enum), mostrando quem, o quê, quando, sobre qual tenant, motivo, resultado e IP. —
  *aceite:* ⚠️ **sem seletor de tenant** — um `<select>` de tenants truncaria em
  `MAX_POR_PAGINA` **em silêncio** passando de 100 estabelecimentos.
- [x] **x-30** 🔴 **Como a trilha identifica o estabelecimento** (achado **A1**): na tela própria,
  o `tenantId` abreviado vira **link** para `/estabelecimentos/:id`; na aba do detalhe, o nome já
  é conhecido; chegando pelo chip, o nome vem da navegação. — *aceite:* ⚠️ as duas saídas fáceis
  estão **proibidas** e o comentário diz por quê: `GET /admin/tenants/:id` por linha geraria N+1
  de requisições **e** N linhas no log de leitura cross-tenant; embutir o nome no `AuditoriaItem`
  é **alargar a projeção fechada**. — invariante: **isolamento**.
- [x] **x-31** 🔴 Linhas com `adminId: null` renderizadas **como tal** — é a tentativa de login
  com e-mail inexistente, o evento que mais importa (achado **CR1** da 0008). — *aceite:* a tela
  marca visualmente que **não há conta atrás daquele e-mail**, em vez de exibir o e-mail como se
  fosse de um admin.
- [x] **x-32** A aba **Trilha** do detalhe usa o mesmo `ListaAuditoria`, pré-filtrada por aquele
  `tenantId`; chegando de lá, `/auditoria` mostra um **chip** com o estabelecimento e um "×" para
  limpar. — *aceite:* o `tenantId` é **filtro de alvo** e nada mais.
- [x] **x-33** Passada de layout (**N4**): desktop-first, tabelas densas colapsando em cartões
  abaixo de `md:`. — *aceite:* nenhuma tela quebra nem corta conteúdo em 375px.

## raiz e documentos de sistema

- [x] **r-1** `README.md` — 4ª linha na tabela de URLs (`admin` ·
  `https://seabratech-admin.exemplo.dev` · `http://localhost:5175`), os comandos do app, o
  `cp apps/admin/.env.dev.example apps/admin/.env.dev`, e o número **certo** de tasks
  (`turbo run dev --dry` lista **7**; o README hoje diz "os 3 apps + os 3 tunnels", que já era
  impreciso — achado **C5**). — *aceite:* inclui o troubleshooting de `CORS_ORIGINS` (os
  **quatro** arquivos), que é a primeira coisa a conferir quando "a tela não faz nada".
- [x] **r-2** `specs/system/roadmap.md` — fechar o **#15b** e **corrigir o texto que diz
  "0008b"** (é a **0010**), registrando que a **0009** fica com as ações sobre conta do lojista.
  — *aceite:* nenhuma ocorrência de "0008b" **como se fosse um número de spec válido**. As duas
  que sobram no `roadmap.md` (linhas 154 e 163) são as que **explicam a renumeração** — apagá-las
  deixaria o leitor futuro sem saber por que o eixo core pula o 0009. ⚠️ O aceite original dizia
  "`grep` não retorna nada", e estava mal escrito: seria satisfeito apagando a explicação.
  ⚠️ **O aceite é sobre o `roadmap.md`, não sobre `specs/` inteiro** (achado **C7**): as outras
  ~20 ocorrências são **registro histórico de um gate já tomado** (`0008/critique.md`,
  `0008/tasks.md`, e a própria 0010). Reescrevê-las falsificaria artefato congelado de spec
  aprovada — o oposto do raciocínio que sustenta o N1.
- [x] **r-3** 🔴 Os três documentos de sistema que ficariam mentindo (achado **C11**):
  - `specs/system/context-map.md:25` — hoje diz "Front: só web, **mobile-first**: `apps/painel`
    e `apps/agendar`". Passa a haver um **quarto** app, **desktop-first**, e uma superfície nova.
  - `CLAUDE.md` da raiz — a tabela de estrutura lista **3** apps.
  - `specs/system/glossario.md` — não há termo para a **superfície privada de plataforma**
    (nem pública anônima, nem privada de tenant).
  — *aceite:* os três coerentes entre si e com a spec.
- [x] **r-4** Registrar no roadmap o que ficou de fora, **com o custo escrito**: estreitar o
  `credentials: true` do cors por origem (achado **A4**); nome do estabelecimento na trilha
  (exige alargar o `AuditoriaItem` — achado **A1**); contar `falhasTotp` também na ativação e na
  recuperação (lacuna herdada da 0008 — achado **C12**); persistir sessão entre reloads (refresh
  token); gerenciar admins pela UI; exportar a trilha; testes de componente (RTL) nos apps web.

## Ambiente — antes do teste manual

- [ ] **e-1** ⚠️ **A conta de admin do dev tem TOTP ativado com um segredo gerado num teste
  automatizado** (premissa **P15**) — não está no autenticador do Augusto, e os 10 códigos
  daquela ativação se perderam. `admin senha` **não** zera o TOTP. Para testar o primeiro acesso
  do zero: apagar a linha em `platform_admins` e rodar
  `pnpm --filter @aurea/api admin criar <email> <nome>`. — *aceite:* **confirmar com o Augusto
  antes de apagar** (a operação destrói a conta de admin do dev) e guardar a senha que o CLI
  imprime **uma única vez**.
- [x] **e-2** Reiniciar a api depois do `a-2` e conferir. — *aceite:* `GET /admin/resumo` sem
  token devolve **401** e não **503** (se der 503, `ADMIN_JWT_SECRET` está ausente ou igual ao
  `JWT_SECRET`).

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em **contracts, api, painel, agendar, admin**
- [x] `pnpm --filter @aurea/api test` verde — **446**, sem mudança de semântica
- [x] `pnpm --filter @aurea/contracts test` verde — **≥ 170** + os novos
- [x] `pnpm --filter @aurea/admin test` verde — a **4ª suíte** do monorepo
- [x] `pnpm build` limpo nos **4** apps
- [x] `turbo run dev --dry` lista **7** tasks; o admin responde em `http://localhost:5175`
- [x] O túnel `https://seabratech-admin.exemplo.dev` responde (depende do `e-0`, manual)
- [x] `roadmap.md` sem nenhum "0008b" usado como número de spec (só as menções que explicam
      a renumeração para 0010)
- [x] Fluxo manual no browser — **o Augusto** valida (Claude não dirige a app)

### Registro do fluxo manual (2026-08-19)

Ambiente conferido antes de começar: os quatro hosts locais e os quatro túneis respondendo, cada
túnel servindo o app certo (o risco de config trocado, que já mordeu uma vez nesta feature),
preflight de CORS aceitando as **duas** origens do admin, e `/admin/*` respondendo `401` e não
`503` (as envs `ADMIN_*` presentes).

**Exercitado, com evidência na trilha de auditoria:** login com e-mail inexistente (erro dentro
do formulário, sem navegar — o bug que o `x-4` da 0008 teria causado), reload sem motivo
pendurado, 375px, primeiro acesso completo **duas vezes** (QR + aviso do 14b + os 10 códigos),
login normal com TOTP, código de recuperação **duas vezes** (e um código não serve duas), a
alavanca suspendendo e reativando com motivo, e o `RATE_LIMITED` com o texto próprio da tela
dizendo o prazo de 15 minutos.

**Quatro correções saíram daqui** (commits `46aad83`, `81f3da3`, `2e27fb7`, `98248ee`): o
`noValidate` que desligava a validação do formulário de senha, o grid de duas colunas dos
códigos de recuperação que nunca coube em largura nenhuma, o `resize` do textarea do
`MotivoModal` e o rótulo "Fim do período" → "Pago até".

⚠️ **O teste 5.5 do roteiro (`semEfeito`) é inexecutável pela interface, e isso é correto.**
`TenantDetalhePage.tsx:101` renderiza "Suspender" **ou** "Reativar", nunca os dois — oferecer
"suspender" num estabelecimento já suspenso seria oferecer ação sem efeito. Logo não há como
clicar duas vezes. O ramo **não é código morto**: `semEfeito` é guarda de **concorrência** (o
estado muda por baixo de uma página parada — outro admin, ou a própria aba aberta há tempo), e
é justamente o caso que não se encena numa aba só. **A garantia do servidor está coberta por
teste automatizado**, nos dois sentidos: `admin.http.spec.ts:567` (`semEfeito: false` numa
suspensão real) e `:597-611` (`semEfeito: true`, tenant **não** atualizado, e linha de auditoria
com `resultado: "sem_efeito"`). O que fica sem verificação manual é só o ramo de toast do front
(`TenantDetalhePage.tsx:64-71`).

⚠️ **Não exercitado:** o teste 6.3 (`SESSAO_REVOGADA` via `admin senha` noutro terminal, que
distingue "Sua sessão foi encerrada" de "Sua sessão expirou") — custa uma troca de senha e ficou
de fora por escolha. A decisão de `401` em si é função pura com teste próprio
(`lib/sessao401.spec.ts`, 13 casos).
