# [0010] Interface da área administrativa (`apps/admin`)

- Status: em implementação
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api (tipo + CORS) [ ] painel [ ] agendar [x] contracts [ ] ui
  · **[x] `apps/admin` — app novo**

> Continuação direta da **0008**, que entregou a área administrativa inteira do lado do
> servidor e saiu do gate **sem tela**. Esta spec é a metade que uma pessoa usa.
>
> ⚠️ **Numeração:** o roadmap chamava isto de "0008b", que não é um `NNNN` válido. Decisão do
> gate de 2026-08-19: **esta spec é a 0010** e a **0009** fica reservada para as ações sobre
> conta do lojista (revogar sessão, disparar reset). O argumento que sustenta a escolha é
> verificável: "0009" **já está citado com esse sentido** em `0008/spec.md`, `0008/plan.md` e
> no `roadmap.md`, e nenhuma dessas citações fica errada. Renumerar custaria três arquivos e o
> risco de deixar uma citação para trás; pular um número, não. (O buraco temporário no eixo
> core é conhecido e é o preço — não se pretende que "pular" seja mais sequencial que
> renumerar.)

## Problema / motivação

A área administrativa **existe e funciona — por `curl`**. `POST /admin/login` devolve um
desafio de TOTP com QR em data-URL, `POST /admin/totp/ativar` devolve a sessão e 10 códigos de
recuperação, `GET /admin/tenants` lista os estabelecimentos cruzando tenants e
`POST /admin/tenants/:id/suspender` aciona o freio da plataforma. Dez rotas, testadas ponta a
ponta contra o banco de dev.

O corte no gate da 0008 foi **de usabilidade, não de segurança**: o portão (`ensureAdmin`), a
trilha e a exceção declarada vivem inteiros do lado da api e nenhum deles depende de tela. Mas
o custo é concreto e é diário:

- **A alavanca só é acionável por quem monta um `curl` com bearer.** Suspender um
  estabelecimento por fraude exige três requisições encadeadas, uma delas com um código TOTP
  de 30 segundos de validade colado à mão.
- **A trilha de auditoria não é lida.** Ela existe, é append-only, registra tentativa de login
  com e-mail inexistente — e ninguém olha para um `GET /admin/auditoria` em JSON paginado.
  Uma trilha que ninguém lê é um custo de armazenamento com nome bonito.
- **O primeiro acesso é um beco.** A ativação do TOTP devolve `qrCodeDataUrl` — uma data-URL
  de PNG. Por `curl`, isso é uma string base64 de alguns KB no terminal. Não há como escanear.

### Sobre os "critérios 30–32" da 0008

O `spec.md` da 0008 diz, em §"App `apps/admin`", que os critérios 30–32 "foram para a 0008b e
estão preservados lá". A afirmação é **parcialmente verdadeira**, e vale registrar o que se
recuperou:

- **31** sobrevive citado literalmente em `0008/critique.md:168` ("As telas usam a paleta
  `aurea-*`, nunca `primaria-*`") — e foi **corrigido** pelo próprio CR4, virando o critério 35
  desta spec (a regra é sobre as CSS vars, não sobre as classes).
- **32** sobrevive em `0008/plan.md:311,371` ("sem `dev:tunnel`") — e é exatamente o que a
  decisão **N2** reverte, com justificativa.
- **30** é genuinamente irrecuperável: não existe em `git log --all`.

Ou seja, **nada de conteúdo se perdeu** — o que faltava era o texto de um critério cujo assunto
(o scaffold do app) esta spec cobre dos critérios 1 a 6. A §Resultado esperado abaixo substitui
os três integralmente. As 8 tarefas `x-1..x-8` da 0008 entram como ponto de partida do
`tasks.md`, com as correções que a investigação produziu.

## Decisões do Augusto (gate de 2026-08-19) — **não reabrir**

| | Decisão | Por quê |
|---|---|---|
| **N1** | Esta spec é a **0010**; a **0009** fica para as ações sobre conta do lojista | As citações de "0009" com esse sentido já existem em três arquivos e continuam corretas. |
| **N2** | ⚠️ **O app GANHA túnel**: `https://seabratech-admin.exemplo.dev`, no padrão do painel | **Reverte o critério 32 da 0008.** Ver §N2. |
| **N3** | Os 10 códigos de recuperação: **copiar + baixar `.txt` + trava "já guardei"** | Ver §N3. |
| **N4** | **Desktop-first, usável no telefone** | Ferramenta interna, usada de um computador — mas o túnel torna o telefone alcançável, então não pode quebrar lá. |
| **N5** | A tela inicial é o **resumo da plataforma** (`/`) | Separa "como vai a plataforma" de "o que faço agora". |
| **N6** | A trilha existe **nos dois lugares**: tela própria com filtro por ação **e** aba no detalhe | São duas perguntas diferentes. Ver §N6. |
| **N7** | `401` volta ao login **explicando**, com dois textos distintos | Ver §N7 e a tabela de desfechos. |

### N2 em detalhe — o túnel, e por que o risco marginal é baixo

A decisão 2 da 0008 dizia "`apps/admin` não recebe túnel Cloudflare; expor a área
administrativa é uma decisão que ninguém tomou, e ela não deve ser tomada por descuido de
configuração". **O Augusto tomou a decisão explicitamente**, e o argumento que a sustenta é
factual:

> `/admin/*` **já está exposto na internet** desde a 0008, pelo túnel da api
> (`https://seabratech-api.exemplo.dev`). O túnel do front não abre superfície de ataque nova —
> serve JavaScript estático. Quem quiser atacar a área administrativa hoje ataca a api
> diretamente, sem passar por tela nenhuma.

O que o túnel exige, e que esta spec assume:

- `CORS_ORIGINS` ganha **duas** origens: `http://localhost:5175` e
  `https://seabratech-admin.exemplo.dev`. Sem a primeira, desenvolver localmente não funciona; sem
  a segunda, o túnel não funciona. O erro, nos dois casos, **não parece de CORS**.
- `VITE_API_URL` aponta para **`https://seabratech-api.exemplo.dev`** (o túnel da api). Um
  navegador em outra máquina não alcança o `localhost` desta. Mesma escolha do `.env.dev` do
  painel.
- `allowedHosts: ["seabratech-admin.exemplo.dev"]` no `vite.config.ts`, senão o Vite recusa o host.
- ⚠️ **O túnel precisa ser provisionado à mão** — túnel nomeado no Cloudflare, credencial em
  `~/.cloudflared/`, e o **CNAME DNS**. É passo do Augusto, não de código, e tem tarefa própria
  (`e-0`). Sem ele o `concurrently -k` do `dev:all` derruba o Vite junto com o `cloudflared`, e
  o sintoma não aponta para o túnel.

### N3 em detalhe — os 10 códigos aparecem uma vez

A ativação do TOTP devolve `codigosRecuperacao: string[]` **uma única vez**. Não há rota que os
liste de novo: o servidor guarda apenas o hash. Fechar a aba perde os dez.

⚠️ **Correção de premissa:** perder os dez **não é lockout definitivo.** Quem tem acesso ao
servidor apaga a linha em `platform_admins` e roda `pnpm --filter @aurea/api admin criar` — é
exatamente o procedimento que o ambiente de dev usa hoje. O piso não é "conta perdida para
sempre", é **"operação manual no banco por quem tem acesso ao servidor"**. Isso não torna a tela
menos importante; torna a decisão calibrável em vez de dramática.

A tela entrega os três: **copiar**, **baixar `.txt`** e uma **trava** ("Guardei os códigos em
lugar seguro") que só então libera o botão de entrar. Padrão GitHub/Google.

⚠️ **Custo declarado, e ele é real:** o `.txt` fica **em claro** na pasta de Downloads — dez
credenciais de quebra-vidro num arquivo que ninguém lembra de apagar. O aviso na tela diz isso
com todas as letras e recomenda o gerenciador de senhas. A alternativa (só clipboard) trocaria
esse risco por outro pior: quem clica em copiar e fecha a aba sem colar perde tudo.

### N6 em detalhe — a trilha nos dois lugares

A API filtra a trilha por `tenantId` **e** por `acao`, e as duas perguntas são diferentes:

- **"Quem andou sondando o login da plataforma esta semana?"** — os eventos de autenticação têm
  `tenantId = null`. Numa aba dentro do detalhe do tenant eles seriam **invisíveis**, e são
  justamente o que a trilha existe para mostrar (achado **CR1** da 0008).
- **"O que aconteceu com este cliente?"** — a mesma chamada com um parâmetro a mais.

Então: **tela própria** (`/auditoria`) com filtro por ação, e **aba no detalhe** já pré-filtrada
por aquele `tenantId`. O componente de lista é o mesmo nos dois.

⚠️ **A tela própria NÃO tem seletor de tenant.** Um `<select>` alimentado por `GET /admin/tenants`
truncaria em `MAX_POR_PAGINA` (100) **em silêncio** assim que a plataforma passasse de 100
estabelecimentos. O caminho é entrar no estabelecimento e abrir a aba — a navegação natural, sem
teto. Chegando de lá, a tela mostra um chip com o estabelecimento e um "×" para limpar.

### N7 em detalhe — os **onze** desfechos que a tela precisa distinguir

`401` não é um evento só, e a superfície tem **dois 429 diferentes**. Tratar tudo pelo status
produz uma tela que mente:

| Código | HTTP | Origem | O que a tela faz |
|---|---|---|---|
| `INVALID_CREDENTIALS` | 401 | `AutenticarAdminService.ts:52` | Erro **no formulário de senha**. Não limpa sessão, não navega. |
| `DESAFIO_INVALIDO` | 401 | `contaDoDesafio.ts:27`, `tokenAdmin.ts:68` | Desafio de 5 min expirou (ou a conta foi desativada no meio). Volta ao **passo 1**. ⚠️ Ver crit. **14b**. |
| `CODIGO_INVALIDO` | 401 | `contaDoDesafio.ts:61` | Erro **no campo do código**, sem sair do passo. |
| `ADMIN_BLOQUEADO` | **429** | `contaDoDesafio.ts:64` | Bloqueio **de conta** por 5 erros no segundo fator. **"Esta conta foi bloqueada por 15 minutos após 5 códigos errados."** Campo desabilitado. |
| `RATE_LIMITED` | **429** | `adminRateLimiter.ts:20` | Cota **de IP** — 5 tentativas de login por 15 min, 10 nas rotas de desafio. **"Você atingiu o limite de 5 tentativas de entrada. Aguarde até 15 minutos e tente de novo."** ⚠️ **Texto diferente do anterior** — não foi a conta que bloqueou, e a mensagem da api ("tente novamente mais tarde") **não diz o prazo**. |
| `ADMIN_INDISPONIVEL` | **503** | `exigeConfiguracaoAdmin.ts:35` | "A área administrativa não está configurada neste servidor." Sem env própria (ou com `ADMIN_JWT_SECRET === JWT_SECRET`), **toda** rota de `/admin` responde isso. |
| `VALIDATION_ERROR` | **400** | `shared/http/errorHandler.ts` | Alcançável nas **10** rotas. ⚠️ `codigo` é `/^\d{6}$/`: **5 dígitos dão 400, não `CODIGO_INVALIDO`**. Idem UUID torto na URL e `porPagina > 100`. |
| `TENANT_NOT_FOUND` | 404 | `DetalharTenantService.ts:51`, `AlterarStatusTenantService.ts` | **Leitura e escrita.** Texto próprio nas duas. |
| `UNAUTHENTICATED` | 401 | `ensureAdmin.ts:48,53` | Sessão morreu (8h, token inválido, admin desativado). Login: **"Sua sessão expirou. Entre de novo."** |
| `SESSAO_REVOGADA` | 401 | `ensureAdmin.ts:87` | Senha trocada pelo CLI. Login: **"Sua sessão foi encerrada. Entre de novo."** |
| *(sem `code`)* | 500 | `errorHandler.ts` | O 500 genérico **não tem campo `code`**. A decisão de 401 precisa aceitar `code: undefined`. |

⚠️ **É por isso que o `x-4` da 0008, como escrito, está errado.** Ele manda o interceptor reagir
a `401` e "limpar a sessão e voltar ao login". Com essa regra, **senha errada** limpa uma sessão
que não existe e re-renderiza o login, engolindo "Credenciais inválidas" — o formulário fica
piscando sem dizer nada. O interceptor precisa de **allowlist de código**, como as duas travas
do interceptor do painel (`apps/painel/src/lib/api.ts:36,60`).

Distinguir `UNAUTHENTICATED` de `SESSAO_REVOGADA` **não é oráculo**: quem lê a mensagem já tinha
sessão válida. Não há nada a enumerar.

⚠️ **`cors()` não expõe os headers `RateLimit-*`** ao JS do admin (não há `exposedHeaders` em
`app.ts:26`), então os textos de espera são necessariamente fixos — não dá para mostrar o tempo
real restante, e ninguém deve tentar.

## Decisões herdadas da 0008 — **não reabrir**

1. **D1 — sessão é bearer em memória, nunca cookie, nunca `localStorage`.** O cookie do
   assinante é gravado pela api e o navegador o anexa pelo **destino** da requisição, então um
   app separado usando cookie **não** reduziria o raio de um XSS no painel. É a metade *bearer*
   que fecha a fronteira, não a metade *app novo*.
   ⚠️ **Consequência aceita, e ela vai para a tela em uma linha: recarregar a página desloga.**
   Quem "consertar" com `localStorage` desfaz a decisão — `localStorage` é legível por qualquer
   script daquela origem, e a origem é a única barreira que sobrou.
2. **CR3 — o rótulo é "Suspender por abuso ou fraude"**, e o modal avisa que **a cobrança no
   Stripe não é interrompida**. Suspensão a pedido do lojista é caso do Customer Portal da 0005:
   atender "quero pausar" com uma suspensão corta o acesso e segue cobrando o cartão, e o passo
   seguinte é chargeback. Hoje o aviso mora no docstring de `routes.ts:141` e no `--help` do
   CLI; **a tela é o lugar certo dele**.
3. **CR4 — o app nunca seta `--cor-primaria-*`.** Sem tenant resolvido, a rampa cai no fallback
   Aurea do preset (`packages/config/tailwind/preset.js:24-28`). ⚠️ A regra é sobre as **CSS
   vars**, não sobre as classes: `@aurea/ui` usa `primaria-*` por dentro (`button.tsx:21-24`) e
   **deve continuar usando** — "nunca `primaria-*`" ao pé da letra exigiria forkar o design
   system.
4. **Motivo obrigatório (3–500)** em suspender e reativar, já validado por
   `AlterarStatusTenantInput`.

## Resultado esperado (critérios de aceite)

### App e ambiente

1. Existe `apps/admin` — Vite + React 18 + TS + Tailwind (preset de `@aurea/config`) + TanStack
   Query + **react-router-dom** + react-hook-form + zod + axios, e **vitest** para os testes.
   Sobe em **`http://localhost:5175`** com `strictPort: true`.
2. O preset do Tailwind vem de `@aurea/config` — requisito, não conveniência: é dele que vem o
   fallback Aurea da rampa que o CR4 depende. ⚠️ E o `content` do Tailwind inclui
   `../../packages/ui/src/**/*.{ts,tsx}`: `@aurea/ui` é publicado só como JS, e **sem essa glob
   nenhuma classe do `Button` é gerada** — o sintoma pareceria o CR4 sem ser.
3. `turbo run dev --dry` passa a listar **7** tasks (hoje são 6), e o admin responde em
   `http://localhost:5175`. O README diz isso com o número certo.
4. `CORS_ORIGINS` inclui `http://localhost:5175` **e** `https://seabratech-admin.exemplo.dev` nos
   **quatro** arquivos de env da api — `.env`, `.env.dev`, `.env.example` (só a origem local,
   preservando o papel do arquivo) e **`.env.dev.example`** (as duas), que é o único versionado
   que hoje carrega os túneis.
5. O túnel `https://seabratech-admin.exemplo.dev` sobe junto do app, com
   `cloudflared/config.example.yml` versionado e `allowedHosts` no `vite.config.ts`. ⚠️ O túnel
   nomeado, a credencial e o **CNAME DNS** são provisionamento manual (tarefa `e-0`).
6. `apps/admin/CLAUDE.md` existe, no formato do `apps/painel/CLAUDE.md`, e registra as regras
   que só valem aqui: bearer em memória, nunca `--cor-primaria-*`, desktop-first, **nunca
   `credentials: "include"`** (ver §Invariante 3), **nunca segredo em `VITE_*`**, e que o
   modificador de opacidade **não funciona** sobre `primaria-*`/`sobre-primaria` (achado #27 do
   roadmap — falha em silêncio).

### Sessão (D1)

7. O token e o `AdminPublic` vivem em `useState` de um `SessaoAdminContext`. **Nenhuma
   ocorrência de `localStorage`, `sessionStorage` ou `document.cookie` em `apps/admin/src`** — e
   **um teste sobre o próprio código-fonte trava isso**, varrendo `.ts` **e `.tsx`**.
8. O cliente axios usa `withCredentials: false` e envia `Authorization: Bearer <token>`. O app
   **nunca** envia cookie para a api, em requisição nenhuma.
9. Recarregar a página desloga, **de propósito**, e cai num login **limpo**. ⚠️ O motivo **não**
   sobrevive ao reload — ele vive no mesmo `useState` que o reload destrói, e fingir o contrário
   seria um critério incumprível.
10. Quando o `401` chega numa **sessão viva**, o login explica: `UNAUTHENTICATED` → "Sua sessão
    expirou. Entre de novo."; `SESSAO_REVOGADA` → "Sua sessão foi encerrada. Entre de novo."
11. ⚠️ O interceptor reage **só** a esses dois códigos. Os outros nove desfechos da tabela §N7
    chegam **intactos** a quem chamou, e a decisão é uma **função pura testada** — não um `if`
    dentro do interceptor. Ela aceita `code: undefined` (o 500 genérico não tem `code`).

### Login (tela 1)

12. Passo 1: e-mail + senha → `POST /admin/login`. `INVALID_CREDENTIALS` aparece no formulário
    **sem navegar e sem limpar nada**.
13. Passo 2 (`desafio: "totp"`): campo de 6 dígitos → `POST /admin/login/totp` → sessão.
14. Passo 2 alternativo (`desafio: "totp_cadastro"`, primeiro acesso): a tela mostra o **QR**
    (`qrCodeDataUrl`, PNG data-URL) **e** o `otpauthUri` em texto copiável — para quem não pode
    escanear — depois o campo de 6 dígitos → `POST /admin/totp/ativar`.
15. 🔴 **14b — a tela avisa que o QR muda a cada tentativa.** `AutenticarAdminService.ts:93-100`
    regenera e recifra o segredo em **todo** login enquanto o TOTP não estiver ativado, e o
    comentário diz que é intencional (um cadastro abandonado não deixa segredo pendurado). Como
    o rótulo no autenticador é sempre `Aurea (SeabraTech): <e-mail>`, uma segunda tentativa
    produz **duas entradas visualmente idênticas** e a antiga nunca mais confere. A tela do
    primeiro acesso diz, junto do QR: *"Se você já tinha escaneado um QR desta tela antes,
    **apague aquela entrada do autenticador** — só a deste QR vale."*
    ⚠️ Sem este aviso, o fluxo que a 0010 existe para viabilizar tem um beco na primeira tela.
16. No passo 2 há "Não tenho o telefone" → campo de código de recuperação →
    `POST /admin/login/recuperacao`, com o **mesmo** `desafioToken`. Não volta ao passo 1.
17. 🔴 **Os dois 429 dizem "15 minutos", com todas as letras, e dizem coisas diferentes.**
    - `ADMIN_BLOQUEADO` (conta) → **"Esta conta foi bloqueada por 15 minutos após 5 códigos
      errados."** Campo do código desabilitado.
    - `RATE_LIMITED` (IP) → **"Você atingiu o limite de 5 tentativas de entrada. Aguarde até 15
      minutos e tente de novo."**
    ⚠️ **A mensagem que a api manda no `RATE_LIMITED` não serve** — ela diz só "Muitas
    tentativas. Tente novamente mais tarde." (`adminRateLimiter.ts:20-24`), e "mais tarde" numa
    tela de login é a diferença entre esperar e achar que quebrou. A tela **substitui** o texto
    pelo dela, mapeando por `code`.
    ⚠️ **"Até" 15 minutos, não "15 minutos".** A janela do `express-rate-limit` é fixa: quem
    estoura a cota no minuto 14 espera 1 minuto, não 15. O número é o **teto**, e prometer o
    teto como se fosse o prazo seria mentir para cima. O tempo exato não é mostrável — `cors()`
    não expõe os headers `RateLimit-*` ao JS (`app.ts:26`, sem `exposedHeaders`).
    E texto próprio, sem cair no toast genérico, também para `ADMIN_INDISPONIVEL` (**503**),
    `VALIDATION_ERROR` (**400**, ex.: código com menos de 6 dígitos) e `DESAFIO_INVALIDO`.
    ⚠️ **Não existe `403` em `/admin`** — não escrever ramo para ele.
18. O `desafioToken` vive em `useState` da página e **nunca** é persistido. Expira em 5 min;
    `DESAFIO_INVALIDO` volta ao passo 1 explicando — e, no ramo de cadastro, com o aviso do 14b.

### Códigos de recuperação (tela 2)

19. Depois da ativação, a tela mostra os **10 códigos** com: aviso de que **não voltam**, botão
    **Copiar**, botão **Baixar `.txt`**, e uma caixa "Guardei os códigos em lugar seguro" que
    **destrava** o botão de entrar (decisão **N3**).
20. O aviso diz que o arquivo baixado fica **em claro** no disco e recomenda o gerenciador de
    senhas.
21. O aviso diz o que acontece se perder: **não há rota que os liste de novo**, e a saída é
    recriar a conta pelo CLI, no servidor.
22. ⚠️ A tela **não guarda os códigos em lugar nenhum** — nem estado global, nem storage. Eles
    vivem no estado daquela tela e somem com ela.

### Resumo da plataforma (tela 3, inicial)

23. `/` é o resumo: `tenantsAtivos`, `tenantsSuspensos`, os **cinco** estados de assinatura e
    `reservas30d`, rotulado com a janela de `DIAS_RESUMO_RESERVAS` dias.
24. Os cinco estados aparecem **sempre**, zerados inclusive. ⚠️ Isso vira **garantia do
    contrato** (crit. 39), não convenção do serviço.
25. Só números. Nenhum campo desta tela é `string` vinda de linha de dado — é a garantia do L3,
    e a tela não a alarga.

### Estabelecimentos (telas 4 e 5)

26. `/estabelecimentos` lista `TenantAdminResumo` paginado, com **busca** (nome ou slug) e
    **filtro por status**. `porPagina` respeita `MAX_POR_PAGINA`.
27. `/estabelecimentos/:id` mostra o `TenantAdminDetalhe` inteiro: identidade, status, owner
    (nome + e-mail), nº de usuários, `stripeCustomerId` e as datas de cobrança. `404
    TENANT_NOT_FOUND` **na leitura** tem texto próprio.
28. A tela mostra **exatamente** o que o schema traz. Faltou dado? A resposta **não** é
    acrescentar campo ao `select` da api — é uma spec. O `routes.gate.spec.ts` da 0008 quebra se
    alguém tentar, e quebra de propósito.
29. **Suspender**: botão rotulado **"Suspender por abuso ou fraude"**, em modal de confirmação
    que exige **motivo** (3–500) e traz o aviso **"a cobrança no Stripe não é interrompida"**
    com o encaminhamento para o Customer Portal. Botão com estado de carregamento.
30. **Reativar**: mesmo modal, mesmo motivo obrigatório, sem o aviso de cobrança.
31. `semEfeito: true` **não é erro**: toast informando que nada mudou.

### Trilha (tela 6 + aba)

32. `/auditoria` lista `AuditoriaItem` paginado com filtro por **ação** (as 10 do enum) e mostra:
    quem (`adminEmail`), o quê, quando, sobre qual tenant, motivo, resultado e IP.
33. ⚠️ **Como a trilha identifica o estabelecimento.** `AuditoriaItem` traz `tenantId` e **não**
    traz o nome. A tela resolve assim, e a escolha é deliberada:
    - na **aba do detalhe**, o nome já é conhecido (estamos na página daquele tenant);
    - na **tela própria**, o id abreviado vira **link** para `/estabelecimentos/:id` — zero
      requisição extra, zero linha no log de leitura;
    - chegando pelo chip, o nome vem da navegação.
    ⚠️ **As duas saídas fáceis estão proibidas**: buscar `GET /admin/tenants/:id` por linha
    geraria N+1 de requisições **e** N linhas no log de leitura cross-tenant
    (`registrarLeituraAdmin`), e embutir o nome no `AuditoriaItem` é **alargar a projeção
    fechada** — proibido pelo crit. 28.
34. Linhas com `adminId: null` são renderizadas **como tal** — é a tentativa de login com e-mail
    inexistente, o evento que mais importa (achado **CR1**). A tela marca que **não há conta
    atrás daquele e-mail**, em vez de exibir o e-mail como se fosse de um admin.
35. O detalhe do estabelecimento tem uma **aba "Trilha"** com a mesma lista, pré-filtrada.
    Chegando de lá, `/auditoria` mostra um chip com o estabelecimento e um "×" para limpar.

### Layout (N4)

36. Desktop-first: listas em **tabela densa** com colunas, colapsando em cartões abaixo de `md:`.
    Nenhuma tela quebra ou corta conteúdo em 375px.
37. O app **não seta `--cor-primaria-*`** em lugar nenhum — a rampa cai no fallback Aurea (CR4).
38. A área logada tem layout com navegação entre as três rotas, o e-mail do admin logado e um
    "Sair" que limpa a sessão em memória.

### Contrato e borda

39. 🔴 **O cliente do admin valida a saída com os schemas do contrato**
    (`TenantAdminDetalhe.parse(...)`, `paginaDe(TenantAdminResumo).parse(...)`).
    ⚠️ **Não é zelo — é correção de um bug que o TypeScript não pega.** As quatro datas das
    projeções são `z.coerce.date()` (`admin.ts:186,211,212,322`), logo `z.infer` é `Date` — mas
    o que atravessa o `res.json()` é **string ISO**. Sem o `parse`, `criadoEm.toLocaleDateString()`
    quebra em runtime com typecheck e build **verdes**. O `coerce` faz exatamente essa conversão.
    **Efeito colateral que é o melhor da correção:** o zod remove chave desconhecida, então a
    projeção fechada deixa de ser documentação e vira **barreira de runtime no front**.
40. `ResumoPlataforma.assinaturasPorEstado` passa de `z.record` para `z.object` com as cinco
    chaves. ⚠️ Com `z.record` de enum, o zod infere `Partial<Record<…>>` — o front receberia
    `number | undefined` e renderizaria vazio em vez de `0`. O serviço já constrói os cinco
    (`ResumoPlataformaService.ts:61-67`); a mudança transforma convenção em contrato.
41. A resposta de suspender/reativar ganha schema (`AlterarStatusTenantSaida`), e o serviço da
    api passa a derivar o tipo dele. A 0008 contratou a **entrada** e deixou a saída numa
    interface local (`AlterarStatusTenantService.ts:15`).

## Escopo

### Dentro
- `apps/admin` completo: scaffold, sessão, cliente HTTP, 6 telas (login, códigos de recuperação,
  resumo, lista, detalhe com a aba, trilha) e o layout da área logada.
  *(O roadmap #15b diz "cinco telas" — é a mesma matéria: os códigos de recuperação viraram tela
  própria por causa do N3.)*
- O túnel Cloudflare do app + as duas origens no `CORS_ORIGINS` dos **quatro** arquivos de env.
- Três mudanças no contrato: `AlterarStatusTenantSaida`, `z.record → z.object` no resumo, e o
  `parse` da saída no cliente do admin.
- Testes de unidade do app: a decisão de `401`, o cliente HTTP e **dois testes estruturais**
  sobre o próprio código-fonte.
- README da raiz, `context-map.md`, `CLAUDE.md` da raiz e `glossario.md` atualizados — o
  ecossistema passa a ter **quatro** apps e uma superfície nova.
- Fechar o **#15b** no `roadmap.md`, corrigindo o texto que diz "0008b".

### Fora (declarado, com motivo)
- **Mudança de comportamento de negócio na api.** As 10 rotas já existem e estão testadas. A api
  muda em três pontos e nenhum é regra: um tipo de `return`, um schema de saída, e o
  `CORS_ORIGINS`. ⚠️ **O CORS é mudança observável** — ver §Impacto.
- **Gerenciar admins pela UI** — segue por CLI, como a 0008 declarou.
- **Revogar sessão do lojista / disparar reset pelo admin** — é a **0009**.
- **Impersonation** — fora desde a 0008.
- **Escrever em `Subscription`** — colide com o espelho do Stripe da 0005.
- **Persistir a sessão entre reloads** — é desfazer o D1.
- **Estreitar o `credentials: true` do cors por origem** — ver §Invariante 3. Exige um segundo
  middleware de cors e teste próprio; vai para o roadmap com o custo escrito.
- **Contar falha de TOTP nas rotas de ativação e recuperação** — lacuna herdada da 0008 (só
  `ConcluirLoginAdminService` incrementa `falhasTotp`), coberta pelo rate-limit de IP. Roadmap.
- **Exportar a trilha** (CSV/SIEM) — fundação para um problema que ainda não existe.
- **Nome do estabelecimento embutido no `AuditoriaItem`** — alargamento da projeção. Roadmap.
- **Testes de componente com jsdom/RTL.** Os apps web não têm infra de teste; montar RTL aqui
  seria fundação nova. Entra **Vitest em ambiente `node`** sobre lógica pura e sobre o
  código-fonte — onde moram as garantias que importam.
- **i18n** e **deploy/build de produção** — #21 e §7 do context-map seguem abertos.

## Invariantes (obrigatório — ver `system/invariantes.md`)

⚠️ Esta é a interface da **única superfície do Aurea que quebra a invariante 1 de propósito**.

### 1. Isolamento por tenant — a exceção, vista do front

A garantia do lado da tela é uma frase: **a interface não pode alargar a exceção.**

- O app consome **exclusivamente** as projeções fechadas de `@aurea/contracts` e **deriva os
  tipos delas** — não redeclara nem estende nenhuma.
- 🔴 **E agora ele as aplica em runtime** (crit. 39): validar a saída com o schema do contrato
  faz o zod **descartar chave desconhecida**. Se a api um dia passar a devolver um campo a mais,
  ele não chega à tela. A projeção deixa de ser promessa e vira mecanismo.
- O app chama **exatamente as 10 rotas** da 0008. Uma décima primeira não existe, e um **teste
  estrutural** afirma isso por dois lados: a allowlist nomeada, e a proibição de literal de
  caminho nos call-sites.
- O app **nunca** monta um `tenantId` que não tenha vindo de uma resposta da api. Não há campo
  onde digitar UUID de tenant. Digitar um na barra de endereços é uso previsto — o admin pode
  ler qualquer tenant; essa é a exceção declarada, não um escalonamento.
- ⚠️ **O log de leitura cross-tenant precisa medir intenção, não foco de janela.**
  `registrarLeituraAdmin` registra toda leitura; com o `refetchOnWindowFocus: true` padrão do
  TanStack Query, cada alt-tab gravaria linhas que ninguém pediu. Ele é desligado, e o
  comentário cita o middleware como razão — não performance.
- O front **não** é lugar de isolamento: quem isola é a api, travada por
  `core/admin/routes.gate.spec.ts`. O que o teste do front acrescenta é a segunda metade da
  mesma frase — nem a tela nem a api podem crescer sozinhas.

### 2. Entitlement

**Nenhuma exceção nova e nenhuma usada.** Não existe assinatura da SeabraTech com a SeabraTech:
`ensureEntitlement` não aparece em rota nenhuma de `/admin` e o app não consome rota de módulo.
O único contato com modelo de módulo em toda a superfície é o `reserva.count` do L3 — e contar
não é servir o módulo. Esta spec **não acrescenta rota de api nenhuma**, então não há rota nova
que pudesse nascer sem portão.

### 3. Endurecimento da superfície

O `apps/admin` é uma **quarta superfície**: nem pública anônima (`agendar`), nem privada de
tenant (`painel`). É privada de **plataforma**.

- O endurecimento que vale está **na api e não é tocado**: rate-limit por IP (5/15min no login;
  10/15min compartilhado pelas três rotas de desafio), bloqueio **por conta** no segundo fator,
  TOTP obrigatório, zod, resposta genérica no passo 1, zero `Set-Cookie`, `503` fail-closed.
  ⚠️ O bloqueio por conta é incrementado **só** por `ConcluirLoginAdminService` — ativação e
  recuperação leem `bloqueadoAte` mas não escrevem `falhasTotp`. Lacuna herdada da 0008, coberta
  pelo rate-limit de IP, declarada em §Fora.
- Do lado do front o endurecimento é **negativo** — é o que ele se recusa a fazer: sem storage
  (testado), sem cookie, sem persistir `desafioToken`, sem guardar os códigos, sem expor dado
  que o schema não trouxe.
- 🔴 **O que a origem nova no CORS realmente concede.** `app.ts:26` é
  `cors({ origin: env.CORS_ORIGINS, credentials: true })` — e `credentials: true` é **global,
  não por origem**. Acrescentar `https://seabratech-admin.exemplo.dev` concede àquela origem o
  direito de fazer requisições **com cookie** à api.
  ⚠️ **O `withCredentials: false` do app não é o que fecha isso** — ele é opção do cliente
  axios; quem concede é o navegador, a partir do header que a api devolve. Um script na origem
  do admin pode fazer `fetch(api, { credentials: "include" })` e o navegador enviará o cookie do
  **lojista** de quem estiver logado no painel no mesmo navegador. É o espelho do raciocínio do
  D1: o cookie é anexado pelo **destino**.
  **Calibragem:** não é classe nova — painel e agendar já têm esse direito, e a superfície de
  XSS do admin é pequena (React, sem `dangerouslySetInnerHTML`; a única entrada externa
  renderizada é o `qrCodeDataUrl` num `<img src>`, onde `javascript:` não executa). O que muda é
  haver **três** origens, e a terceira ser pública pelo túnel. Mitigação nesta spec: o
  `CLAUDE.md` do app **proíbe** `credentials: "include"`, e o estreitamento por origem vai para
  o roadmap com o custo escrito.
- ✅ **Verificado: o túnel não expõe os `.env`.** O dev server do Vite serve `/@fs/`, e num
  monorepo pnpm o `fs.allow` default é a raiz do workspace — a pergunta era legítima. O Vite
  5.4.21 traz `fs.deny = [".env", ".env.*", "*.{crt,pem}"]` por padrão e `fs.strict: true`. O
  que fica exposto é o código-fonte do app, como já vale para os túneis do painel e do agendar.

## Impacto por app

- **api:** três mudanças, **nenhuma de regra de negócio**: (i) um `return` passa a derivar o
  tipo do contrato; (ii) `ResumoPlataforma` vira `z.object` (o serviço já produz o objeto
  completo); (iii) `CORS_ORIGINS` ganha duas origens em quatro arquivos.
  ⚠️ **(iii) É mudança de comportamento externamente observável** — a api passa a responder
  `Access-Control-Allow-Origin` **com credenciais** para origens que hoje recusa. Dizer "zero
  mudança de comportamento" seria falso; o que é verdade é **zero mudança de código de runtime**,
  e é isso que torna o rollback trivial. Nenhum teste existente assere sobre CORS.
- **painel / agendar:** nenhum.
- **contracts:** um schema novo, uma troca de `z.record` por `z.object`, e os testes.
- **ui:** nenhum. `@aurea/ui` é consumido como está — `Button`, `cn`. ⚠️ Ver a nota sobre o modal.
- **`apps/admin`:** o app inteiro.

## Contratos de API envolvidos

Todos já existem em `packages/contracts/src/core/admin.ts`: `AdminLoginInput` · `AdminDesafio` ·
`AdminCodigoInput` · `AdminRecuperacaoInput` · `AdminSessao` · `AdminPublic` ·
`TenantAdminResumo` · `TenantAdminDetalhe` · `ListarTenantsQuery` · `ResumoPlataforma` ·
`AlterarStatusTenantInput` · `AuditoriaItem` · `ListarAuditoriaQuery` · `AcaoAuditoria` ·
`ResultadoAuditoria` · `Pagina<T>` · `paginaDe` · `PaginacaoQuery` · `MAX_POR_PAGINA` ·
`DIAS_RESUMO_RESERVAS`. As três mudanças estão nos critérios 39–41.

### Nota sobre o modal de confirmação

O `x-7` da 0008 diz "modal de confirmação exigindo motivo" e "segue a convenção do painel para
ação destrutiva". Duas coisas impedem o reuso direto:

1. ⚠️ **`useConfirm` de `@aurea/ui` não serve**: ele resolve `Promise<boolean>` e **não tem
   canal de retorno nem gate de validação** (`confirm.tsx:21,46-50`). Um `<textarea>` até cabe
   na `mensagem` (que é `ReactNode`), mas o valor não tem por onde voltar.
2. ⚠️ **O `BottomSheet` colide com o N4.** Ele funciona em qualquer largura, mas em 1440px fica
   colado na borda inferior com **448px fixos** (`max-w-md`), tem **alça de arrastar** — uma
   afordância explicitamente mobile — e o `travarScroll` seta `overflow: hidden`, que **no
   desktop remove a barra de rolagem e desloca a página** ao abrir (no mobile a barra é overlay,
   por isso nunca apareceu). Não há focus trap.

Então o `MotivoModal` é um **dialog centralizado local do `apps/admin`**. Isso é consistente com
o N4, que o Augusto escolheu sabendo que "não herda os layouts do painel literalmente — o
Tailwind e os componentes são os mesmos, o arranjo não". `@aurea/ui` não é forkado nem alargado:
a convenção (confirmação explícita, botão vermelho, estado de carregamento) é respeitada.

## Notificações (WhatsApp / e-mail)

Nenhuma. ⚠️ **Avisar o lojista de que foi suspenso** continua item aberto do roadmap (seção L da
0008): a tela aciona a mesma rota que o `curl` acionava, e aquela rota não notifica.

## Riscos / questões em aberto

1. 🔴 **A cota de 5 logins/15min por IP vai morder no primeiro acesso**, e o gatilho **não** é o
   que parecia. O consumidor real não são as recargas: é o **14b**. Cada expiração do desafio de
   5 min enquanto a pessoa configura o autenticador custa **um** `POST /admin/login`. Três
   tentativas legítimas de cadastro mais duas conferências e a cota morre por 15 minutos — no
   exato fluxo que a 0010 existe para viabilizar. HMR não ajuda nisso, e a cota do desafio
   (10/15min, **compartilhada** pelas três rotas) também não: o gargalo é o login.
   Mitigação: o aviso do 14b reduz as tentativas perdidas, e — decisão do Augusto no gate — a
   tela **diz o prazo**: "Você atingiu o limite de 5 tentativas de entrada. Aguarde até 15
   minutos e tente de novo." (critério 17). A mensagem que a api manda ("tente novamente mais
   tarde") não diz o prazo, e numa tela de login isso é a diferença entre esperar e achar que
   quebrou. **Não** mexemos no limite da api.
2. 🔴 **TOTP do dev com segredo perdido.** A conta de admin do dev está ativada com um segredo
   gerado num teste automatizado, e os 10 códigos daquela ativação se perderam. `admin senha`
   **não** zera o TOTP. Para testar o primeiro acesso é preciso apagar a linha em
   `platform_admins` e rodar `admin criar` (tarefa `e-1`).
3. 🔴 **O túnel precisa ser criado antes de qualquer aceite que envolva `dev:all`** — túnel
   nomeado, credencial e CNAME. Sem isso o `concurrently -k` derruba o Vite junto (tarefa `e-0`).
4. **`CORS_ORIGINS` incompleto barra tudo, e o erro não parece de CORS.** É a primeira coisa a
   conferir se a tela de login "não faz nada". São **quatro** arquivos.
5. **Recarregar desloga** é a decisão D1. Se incomodar em uso real, a saída **não** é
   `localStorage` — é spec própria discutindo refresh token com cookie restrito a `/admin`.
6. **O `.txt` dos códigos fica em claro no disco.** Aceito e escrito na tela.
7. **Sem infra de teste nos apps web.** Esta spec cria a primeira (`vitest`, ambiente `node`).
   ⚠️ O vitest herda o `vite.config.ts` do diretório, então o plugin de React entra sozinho —
   o desenho funciona, e é bom que se saiba por quê.
8. **Rollback:** aditivo. Remover `apps/admin` do workspace, reverter as origens do
   `CORS_ORIGINS` e os dois schemas volta ao estado da 0008. Nenhuma migration, nenhum dado.
