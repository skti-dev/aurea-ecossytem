# Critique — [0010] Interface da área administrativa

- Data: 2026-08-19
- Alvo: `spec.md` + `plan.md` + `tasks.md` da 0010
- Método: três leitores adversariais independentes (api+contracts · scaffold/front · produto/escopo),
  com mandato de falsificar, mais verificação direta dos achados 🔴 pelo orquestrador.
- Confiança: **alta** (todo achado 🔴 abaixo foi reconferido no código, não aceito do leitor).

## Veredito — **NO-GO** (primeira passada) → **GO** após as correções

Três premissas da tabela do `plan.md` estavam **❌ falsas ou incompletas** (P3, P5, P13) e o
scaffold tinha quatro defeitos que só apareceriam depois de seis tarefas de tela. Pela regra do
`/spec-critique`, premissa ❌ ⇒ NO-GO.

⚠️ **As correções foram aplicadas** (§Correções aplicadas, no fim). O pacote que vai ao gate é o
corrigido. Este arquivo guarda o que estava errado, porque metade dos achados é sobre coisa que
*parecia* certa.

---

## 🔴 Bloqueantes

### B1 — As datas atravessam a borda como `string` tipadas como `Date`

**O achado mais caro, e ele estava invisível.** As quatro datas das projeções do admin usam
`z.coerce.date()`:

```
packages/contracts/src/core/admin.ts:186   criadoEm          (TenantAdminResumo)
packages/contracts/src/core/admin.ts:211   trialEndsAt       (TenantAdminDetalhe.cobranca)
packages/contracts/src/core/admin.ts:212   fimDoPeriodo
packages/contracts/src/core/admin.ts:322   criadoEm          (AuditoriaItem)
```

`z.infer` disso é `Date`. A api devolve `Date` de verdade, o `res.json()` serializa para ISO, e o
front — que por P9 **não validava a saída** — recebe `string` **tipada como `Date`**. O
TypeScript fica calado.

Cenário: `item.criadoEm.toLocaleDateString("pt-BR")` na `TenantsPage` →
`TypeError: … is not a function`, em runtime, na tela, com typecheck e build **verdes**. Idem na
coluna "quando" da trilha (`x-29`) e nas duas datas de cobrança (`x-25`).

⚠️ **E o repositório já tinha resolvido isso na direção oposta.** `admin.ts` é o **único** schema
de saída do monorepo que atravessa a borda com `Date`:

```
packages/contracts/src/core/index.ts:91,93,104        z.string().datetime()   ← saída
packages/contracts/src/modules/agendamento/index.ts:160  "datas em ISO string no transporte"
```

**Correção adotada:** o cliente do admin **valida a saída** com os schemas do contrato
(`TenantAdminDetalhe.parse(res.data)`, `paginaDe(TenantAdminResumo).parse(res.data)`). O
`z.coerce.date()` faz exatamente o trabalho para o qual foi feito, e o efeito colateral é o
melhor da correção: **a projeção fechada deixa de ser documentação e vira barreira de runtime no
front** — o zod remove chave desconhecida, então um campo que a api passasse a devolver por
engano é **descartado** antes de chegar à tela. Isso fortalece a invariante 1, não só conserta
uma data.

Alterar o contrato para `z.string().datetime()` foi descartado: mudaria o `return` da api e o
tipo que os serviços produzem — muito mais superfície por um ganho menor.

### B2 — P5 é ❌: `z.record` com chave de enum infere `Partial<Record<…>>`

`packages/contracts/src/core/admin.ts:245` usa `z.record(EstadoAssinatura, z.number()…)`. O
`.d.ts` publicado não deixa dúvida:

```
packages/contracts/dist/index.d.ts:945
assinaturasPorEstado: Partial<Record<"ativa"|"em_teste"|"em_graca"|"vencida"|"encerrada", number>>;
```

O serviço preenche os cinco (`ResumoPlataformaService.ts:61-67`), então o **runtime** está certo
— mas a conclusão da P5 ("a tela não precisa tratar chave ausente") **não se sustenta no tipo**.
O front recebe `number | undefined` em cada estado; `{resumo.assinaturasPorEstado.encerrada}`
compila e renderiza **vazio** em vez de `0`, e `.toLocaleString()` nem compila — momento em que
alguém "conserta" com `!`.

**Correção adotada:** trocar o `z.record` por `z.object` com as cinco chaves. É mais honesto que
espalhar `?? 0`: transforma "os cinco vêm sempre" de convenção do serviço em **garantia do
contrato**. O serviço já constrói exatamente esse objeto, então nada muda do lado da api.

### B3 — P3 é ❌: faltavam cinco desfechos na tabela §N7, e um deles não existe

A tabela dos códigos de erro — que é a espinha do N7 e do `x-7`/`x-17` — estava incompleta:

| Faltando | HTTP | Origem (verificado) |
|---|---|---|
| `RATE_LIMITED` | **429** | `adminRateLimiter.ts:20-24` — **é o segundo 429 da superfície** |
| `ADMIN_INDISPONIVEL` | 503 | `exigeConfiguracaoAdmin.ts:35-39` — o `x-17` mandava tratar "o 503" sem dizer por onde reconhecê-lo |
| `VALIDATION_ERROR` | 400 | `shared/http/errorHandler.ts` — alcançável nas **10** rotas |
| `TENANT_NOT_FOUND` | 404 | `DetalharTenantService.ts:51` — a spec só o associava à **escrita** |
| *(sem `code`)* | 500 | `errorHandler.ts` — o 500 genérico **não tem campo `code`**; `decidirPor401` precisa aceitar `undefined` |

⚠️ **Dois 429 diferentes é o pior deles.** `ADMIN_BLOQUEADO` (bloqueio de conta, 15 minutos) e
`RATE_LIMITED` (cota de IP) só se distinguem pelo `code`. Mapear por **status** manda "Tente
novamente em 15 minutos" para quem estourou a cota de IP — que não é o que aconteceu.

E `VALIDATION_ERROR` é mais frequente do que parece: `AdminCodigoInput.codigo` é `/^\d{6}$/`
(`admin.ts:126`), então **5 dígitos dão 400, não `CODIGO_INVALIDO`** — e o `x-15` só previa o
segundo.

**Contradição interna, na mesma família:** o critério 16 prometia texto próprio para **`403`**.
**Não existe um único `403` em `/admin`** — `grep -rn "403" apps/api/src/core/admin/` só acha um
comentário (`registrarLeituraAdmin.ts:32`). O bloqueio por conta é **429**, como a própria tabela
§N7 e a premissa P4 dizem. Quem implementasse o critério 16 ao pé da letra escreveria um ramo
morto para 403 e deixaria o 429 real cair no toast genérico.

### B4 — P13 é ❌: existe um quarto arquivo de env, e é o único versionado com os túneis

A `a-2` mandava editar `apps/api/.env`, `.env.dev` e `.env.example`. Falta o quarto:

```
apps/api/.env.dev.example:14
CORS_ORIGINS="…5173,…5174,https://seabratech-painel.exemplo.dev,https://seabratech-agendar.exemplo.dev"
```

`.gitignore:14-18` ignora `.env` e `.env.dev` e libera só os `*.example`. Ou seja: **a `a-2`
editava dois arquivos que ninguém mais tem** e um (`.env.example`) que só lista localhost.

Cenário: clone novo → `cp apps/api/.env.dev.example apps/api/.env.dev` → `pnpm dev` → o `env:dev`
copia o `.env.dev` por cima do `.env` → o admin bate no túnel da api e apanha CORS. É
literalmente o risco #3 da spec ("o erro não parece de CORS"), materializado pela lista de
arquivos da própria tarefa.

**Correção adotada:** `a-2` cobre os **quatro**, com a divisão de papéis preservada —
`.env.example` ganha só `http://localhost:5175`; `.env.dev.example` ganha as duas origens.

### B5 — O scaffold tinha quatro defeitos que só apareceriam tarde

| | Defeito | Evidência | Quando explodiria |
|---|---|---|---|
| a | `tsconfig` copiado do painel fixa `"types": ["vite/client","react","react-dom"]` (`apps/painel/tsconfig.json:4`), o que **substitui** a inclusão automática de `@types/*`. Os testes estruturais leem o fonte com `node:fs` (padrão de `routes.gate.spec.ts:2,24`). Sem `node` no array e sem `@types/node` nas devDeps, o typecheck quebra com TS2307/TS2304. | `apps/painel/package.json:34-45` (sem `@types/node`) | no `x-11`, seis tarefas depois do `x-5` "limpo" |
| b | **`vitest` não é dependência de app web nenhum** e nenhuma tarefa a adicionava — nem `concurrently`, que o `dev:all` exige. | `apps/painel/package.json:34-45` | na DoD |
| c | `tailwind.config.ts` precisa do `content` com `"../../packages/ui/src/**/*.{ts,tsx}"` (`apps/painel/tailwind.config.ts:6-10`). `@aurea/ui` é publicado só como JS — **sem essa glob, nenhuma classe do `Button` é gerada**. | `packages/ui/package.json` (tsup sem CSS) | na primeira tela — e o sintoma **parece o CR4**, que não é |
| d | `x-5` era inexecutável: "build limpo com o app vazio" falha no rollup (o `index.html` aponta `/src/main.tsx`, que só nascia no `x-12`) e `tsc` dá TS18003. E o aceite do `x-1` dependia do `env-switch.js` do `x-3`. | | no `x-5` |

### B6 — O varredor de `localStorage` seria cego para `.tsx` — o oposto de uma trava

O modelo da casa filtra `.ts`:

```
apps/api/src/core/admin/routes.gate.spec.ts:89
} else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
```

`"SessaoAdminContext.tsx".endsWith(".ts")` é **`false`**. A tarefa `x-11` mandava fazer "no
padrão dos `*.gate.spec.ts` da api" — e o resultado seria um guarda que varre `lib/*.ts` e
`hooks/*.ts` e dá **verde** com um `localStorage.setItem("adminToken", …)` dentro de
`contexts/SessaoAdminContext.tsx`: o arquivo exato que o `x-10` cria e que a decisão D1 existe
para proteger.

**Um guarda que passa quando a invariante é violada é pior que nenhum**, porque compra confiança.

### B7 — O túnel do N2 não existe, e nenhuma tarefa o cria

`x-2` versionava um `config.example.yml` e um script `dev:tunnel`. Mas o padrão do painel aponta
para um arquivo **fora do repo** com credencial:

```
apps/painel/package.json:12
"dev:tunnel": "cloudflared --config %USERPROFILE%\\.cloudflared\\config-seabratechpainel.yml tunnel run"
```

Criar o túnel nomeado no Cloudflare, gerar o `<UUID>.json`, escrever
`~/.cloudflared/config-seabratechadmin.yml` e criar o **CNAME DNS** de
`seabratech-admin.exemplo.dev` são passos manuais que nenhuma tarefa cobria.

Pior: `dev:all` usa `concurrently -k`. Sem o config, o `cloudflared` sai com erro e o **`-k` mata
o Vite junto** — e o sintoma não aponta para o túnel. E a origem que a `a-2` acrescenta ao
`CORS_ORIGINS` apontaria para um host que não resolve.

### B8 — 🔴 O QR **muda a cada tentativa de primeiro acesso**, e a tela não avisa

O achado de produto mais consequente, e ele é **comportamento deliberado da api**:

```
apps/api/src/core/admin/services/auth/AutenticarAdminService.ts:93-100
// Reemitir o segredo a cada tentativa é intencional — um cadastro abandonado no meio não
// deixa um segredo pendurado que alguém possa ter fotografado da tela.
const segredo = gerarSegredoTotp();
```

Enquanto `totpAtivadoEm` é `null`, **todo** `POST /admin/login` gera um segredo novo e um QR
novo. `montarUriTotp` usa emissor fixo + rótulo = e-mail (`totp.ts:53-55`), então as entradas no
autenticador ficam **visualmente idênticas**.

Passo a passo que trava:
1. `admin criar` → login → `totp_cadastro` + QR. O desafio dura **5 minutos**.
2. A pessoa escaneia e vai configurar o autenticador com calma. Passa de 5 min.
3. `DESAFIO_INVALIDO` → o critério 17 manda voltar ao passo 1. Ela loga de novo.
4. **Segredo novo, QR novo.** O autenticador tem duas entradas `Aurea (SeabraTech): email` e a
   antiga nunca mais confere. Ela vai tentar a errada.

Nenhum critério e nenhuma tarefa diziam isso. **É a tela de primeiro acesso** — exatamente onde
não pode haver beco.

**Sustenta-se, em contraste:** errar o código **não** invalida o desafio nem o segredo
(`AtivarTotpAdminService.ts:71,76` só lança `erroCodigoInvalido`), então o `x-15` ("erra o campo
sem sair do passo") é cumprível.

---

## 🟡 Ajustes

### C1 — "Zero mudança de comportamento na api" é falso, e a spec se desmente sozinha

`spec.md` §Impacto: *"Zero mudança de comportamento; … **Mais as duas origens no
`CORS_ORIGINS`**"*. Alargar a allowlist de `cors({origin, credentials: true})` (`app.ts:26`) **é**
mudança externamente observável: a api passa a responder `Access-Control-Allow-Origin` **com
credenciais** para origens que hoje recusa. O que é verdade é "zero mudança de **código de
runtime**". A frase importa porque é ela que justifica o rollback trivial. → reescrita.

### C2 — O risco do rate-limit estava calibrado no gatilho errado

A spec culpava as recargas e mitigava com HMR. O consumidor real da cota é o **B8**: cada
expiração do desafio de 5 min durante o cadastro do autenticador custa **um dos cinco**
`POST /admin/login`. Três tentativas legítimas de primeiro acesso mais duas conferências e a cota
morre — no exato fluxo que a 0010 existe para viabilizar. HMR não ajuda nisso.

E a mitigação "o passo do TOTP tem cota própria (10/15min)" está certa como fato e errada como
consolo: é **uma instância só** compartilhada pelas três rotas de desafio (`routes.ts:84,93,102`),
e o gargalo é o login, não o desafio.

### C3 — `retry: false` estava no objeto errado

O plano põe `retry: false` em §Dados do servidor (TanStack Query) e a `x-9` mandava "axios com
`retry` desligado". **O axios não tem opção `retry`** — a linha seria um no-op silencioso, e o
`401` continuaria sendo re-tentado 3× pelo padrão do TanStack, gastando exatamente a cota que a
regra queria poupar. Vai para o `QueryClient`, no `main.tsx`.

### C4 — `dev:libs` triplicaria os watchers, e o plano o citava como *mitigação*

Verificado com `turbo run dev --dry=json`: o turbo **já** sobe `@aurea/contracts#dev` e
`@aurea/ui#dev` como tasks próprias. O painel, por dentro, roda os dois **de novo**
(`apps/painel/package.json:13-14`). Hoje já há dois `tsup --watch` escrevendo em
`packages/contracts/dist`; com o admin copiando o padrão, **três** — no Windows, sem `--clean`,
com sintoma de `EPERM/EBUSY` e bundle lido pela metade.

O `agendar` **já resolveu isso**: `apps/agendar/package.json:13` não tem `dev:libs`. O plano
escolheu o padrão que duplica e ainda citava o `dev:libs` como mitigação do risco "contracts
fora de sincronia" — invertendo o efeito real. → seguir o `agendar`.

### C5 — "`pnpm dev` sobe 4 processos" é falso nas duas leituras

`turbo run dev --dry` lista **6** tasks hoje (agendar, api, config, contracts, painel, ui) — não
3. Com o admin, **7**. Em processos são ~10 hoje e ~13 depois. A frase aparecia em três lugares.
→ trocada por um aceite verificável: "`turbo run dev --dry` lista 7 tasks e o admin responde em
`http://localhost:5175`".

### C6 — Critério 9 era incumprível na metade que importa

"Recarregar a página desloga… a tela de login mostra a razão" — mas o `motivoSaida` vive no
`useState` do contexto, que o **reload destrói**. Só o caminho do interceptor (401 chegando numa
sessão viva) carrega motivo. A `x-18` já dizia o certo ("não aparece num acesso limpo"), e um
reload **é** um acesso limpo. → critério 9 separado do 10.

### C7 — O aceite da `r-2` era autorreferente e impossível

*"`grep -n "0008b" specs/` não retorna nada"*. O grep devolve 22 linhas, e a maioria é **registro
histórico de uma decisão de gate já tomada** (`0008/critique.md`, `0008/tasks.md`, o próprio
`spec.md` da 0010 — **inclusive a linha do aceite**). Satisfazê-lo exigiria reescrever artefatos
congelados de uma spec aprovada — o oposto do raciocínio que a própria 0010 usa para justificar o
N1. O item da DoD (só `roadmap.md`) já estava certo e contradizia o aceite. → o `r-2` adota o da
DoD.

### C8 — P8 (`BottomSheet` em desktop) estava otimista, e colide com o N4

O `BottomSheet` funciona em qualquer largura — mas em 1440px ele fica **colado na borda
inferior** (`bottom-sheet.tsx:65,76`), com **448px fixos** de largura (`max-w-md`) para caber
título + o aviso do Stripe + textarea de 3–500 + dois botões; tem **alça de arrastar**, uma
afordância explicitamente mobile (docstring `:4-8`); e o `travarScroll` (`:55`, `scroll-lock.ts:23`)
seta `overflow: hidden`, que **no desktop remove a barra de rolagem e desloca a página** ao
abrir — efeito que no mobile não existe porque a barra é overlay. Não há focus trap.

"Desktop-first construído sobre um componente cujo nome, animação e alça dizem mobile" é uma
tensão que a P8 despachava com "funciona em qualquer largura". → o `MotivoModal` vira **dialog
centralizado local do `apps/admin`**, consistente com o N4 que o Augusto já escolheu sabendo que
"não herda os layouts do painel literalmente". `@aurea/ui` não é forkado nem alargado.

### C9 — "Os critérios 30–32 não existem escritos em lugar nenhum" é impreciso

O **31** está citado literalmente em `0008/critique.md:168` e o **32** em `0008/plan.md:311`
("sem `dev:tunnel`") e `0008/plan.md:371`. Os dois foram recuperados de fato (viraram o CR4/crit.
35 e a decisão N2), então **nada de conteúdo se perdeu**. Só o **30** é genuinamente
irrecuperável em todo o `git log --all`. → a frase passa a dizer isso.

### C10 — A justificativa do N1 se contradizia

O argumento que derruba "0008b" é "a numeração é sequencial por eixo" — e pular para 0010,
deixando um buraco reservado, também não é sequencial. O que **de fato** sustenta a decisão é o
outro argumento, e ele se verifica: "0009" está citado para *ações sobre conta do lojista* em
`0008/spec.md`, `0008/plan.md` e `roadmap.md`, e **nenhuma** dessas citações fica errada. → a
spec passa a apoiar o N1 só no argumento que se sustenta.

### C11 — Três documentos do sistema ficariam mentindo

Nenhuma tarefa tocava `specs/system/context-map.md:25` ("Front: só web, mobile-first: `painel` e
`agendar`"), o `CLAUDE.md` da raiz (tabela de **3** apps) nem o `glossario.md` (sem termo para a
"quarta superfície" que a spec cunha). → tarefas novas.

### C12 — O bloqueio por conta não cobre o segundo fator inteiro (fato herdado da 0008)

O plano citava "bloqueio por conta (5 falhas → 15 min)" como garantia vigente da superfície. O
incremento de `falhasTotp` existe **só** em `ConcluirLoginAdminService`;
`AtivarTotpAdminService` e `UsarCodigoRecuperacaoService` lançam `erroCodigoInvalido()` **sem
contar falha**. As três rotas *leem* `estaBloqueado`, mas só uma *escreve*.

**Não é regressão da 0010** — é da 0008, e as três rotas de desafio têm o rate-limit de IP por
cima. Mas a 0010 não pode citá-lo como cobertura total. → evidência corrigida + item de roadmap.

---

## 🟢 Observações

- Citações de linha derivaram em ~8 lugares (`ensureAdmin.ts:46,52,85` → reais **48, 53, 87**;
  `SaidaAlterarStatus` em **:15**, não `:18`; `ListarAuditoriaQuery` em **:327**). Corrigidas.
- `DESAFIO_INVALIDO` também nasce em `tokenAdmin.ts:68-72`, não só em `contaDoDesafio.ts:27`.
- `cors()` não define `exposedHeaders`, então os `RateLimit-*` de `standardHeaders: true` **não**
  são legíveis pelo JS do admin — os textos de espera são necessariamente fixos.
- O critério 1 não listava `react-router-dom` nem `vitest`, ambos exigidos pelo plano.
- Contagem de telas: o roadmap #15b diz "cinco", a 0010 diz seis. É a mesma matéria — os códigos
  de recuperação viraram tela própria. Sem perda.
- `0008/spec.md:208` ainda lista "`apps/admin` completo (5 telas)" dentro de §Escopo/**Dentro**.
  É herança do corte no gate. **Deixado como está** — mesmo raciocínio do C7: não se reescreve
  artefato congelado de spec aprovada.

## O que **não** foi possível derrubar

- **As 8 tarefas `x-1..x-8` da 0008 estão todas preservadas**, e as três mudanças são
  justificadas por escrito: o túnel (N2, reverte o crit. 32), o interceptor por allowlist (N7/P3,
  **corrige** o `x-4`, que estava errado), e o modal próprio (P7). A única redução é o filtro por
  tenant do `x-8`, declarada e argumentada em §N6 com o teto de `MAX_POR_PAGINA` como motivo.
- **`a-1` e `c-1` são limpas.** `SaidaAlterarStatus` tem duas ocorrências, ambas no próprio
  arquivo; nenhum import, nenhum teste. `core/index.ts:42` já faz `export * from "./admin.js"` —
  nenhuma linha nova. `routes.gate.spec.ts` trava nomes de arquivo e chamadas Prisma, não tipos.
- **Os critérios 22–29 e 34–37 são cumpríveis** contra as 10 rotas reais, campo a campo.
- **A exceção à invariante 1 não é alargada** em ponto nenhum — e com a correção do B1 ela fica
  mais forte do que estava.
- **Contagem de rotas: exatamente 10** em `routes.ts`, travada por `routes.gate.spec.ts`.

---

## Correções aplicadas

| # | Origem | Onde |
|---|---|---|
| B1 | datas | `plan.md` §Cliente HTTP (parse com os schemas), `tasks.md` `x-9b`, crit. 38 |
| B2 | `z.record` → `z.object` | `tasks.md` `c-1b`, `plan.md` §Contrato |
| B3 | tabela de erros completa; **403 removido** do crit. 16 | `spec.md` §N7 e crit. 16, `tasks.md` `x-7`/`x-8`/`x-17` |
| B4 | `.env.dev.example` | `tasks.md` `a-2`, `plan.md` P13, crit. 4 |
| B5 | scaffold (types/node, vitest, content do tailwind, `x-5`) | `tasks.md` `x-1`/`x-5` |
| B6 | varredor lê `.tsx` | `tasks.md` `x-11` |
| B7 | provisionar o túnel | `tasks.md` `e-0` |
| B8 | o QR muda a cada tentativa | `spec.md` crit. 14b, `tasks.md` `x-15b`, risco 1 |
| C1–C12 | ver cada item acima | `spec.md`, `plan.md`, `tasks.md` |
| A1–A5 | `invariantes-guard.md` | idem |
