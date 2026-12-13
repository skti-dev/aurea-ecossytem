# Plano — [0010] Interface da área administrativa (`apps/admin`)

> Spec: [`spec.md`](./spec.md) · Validadores: [`invariantes-guard.md`](./invariantes-guard.md) ·
> [`critique.md`](./critique.md) (as correções dos dois já estão aplicadas aqui).
> Branch: `feat/0010-interface-area-administrativa`, a partir de
> **`feat/0008-area-administrativa`** — o contrato e as 10 rotas só existem lá.
>
> Baseline a não regredir: **api 446 · contracts 170 · ui 30**, typecheck/lint/build limpos.

## Design técnico

### O formato do app

Cópia do scaffold do `apps/painel`, com **sete** diferenças obrigatórias. As quatro primeiras são
decisão; as três últimas são defeito que a cópia ingênua produziria.

| | painel | admin | por quê |
|---|---|---|---|
| Porta | 5173 | **5175** | 5174 é o `agendar`; 5175 está livre. |
| Sessão | cookie httpOnly, `withCredentials: true` | **bearer em memória**, `withCredentials: false` | D1 da 0008. |
| Rampa de cor | `TemaPainel` seta `--cor-primaria-*` | **nunca seta** | CR4 — cai no fallback Aurea do preset. |
| Layout | mobile-first | **desktop-first** (`md:` colapsa em cartões) | N4. |
| `dev:all` | app + túnel + **`dev:libs`** | app + túnel, **sem `dev:libs`** — o padrão do **`agendar`** | ⚠️ ver abaixo. |
| `tsconfig` `types` | `["vite/client","react","react-dom"]` | **`+ "node"`**, e `@types/node` nas devDeps | ⚠️ ver abaixo. |
| devDeps | — | **`vitest`**, `@types/node`, `concurrently` | nenhum app web tem `vitest` hoje. |

⚠️ **Nada de `dev:libs`, e o motivo inverte o que parecia.** `turbo run dev --dry` mostra que o
turbo **já sobe** `@aurea/contracts#dev` e `@aurea/ui#dev` como tasks próprias — e o painel roda
os dois **de novo** por dentro (`apps/painel/package.json:13-14`). Hoje já existem **dois**
`tsup --watch` escrevendo em `packages/contracts/dist`; com o admin copiando o padrão, três — no
Windows, sem `--clean`, com sintoma de `EPERM/EBUSY` e bundle lido pela metade pelo Vite. O
`agendar` já resolveu isso não tendo `dev:libs` (`apps/agendar/package.json:13`). Seguimos o
agendar.

⚠️ **`types` no `tsconfig` substitui a inclusão automática de `@types/*`.** Os dois testes
estruturais leem o próprio fonte com `node:fs`, no padrão de `routes.gate.spec.ts:2,24`. Sem
`"node"` no array e sem `@types/node`, o typecheck quebra com TS2307/TS2304 — e quebraria seis
tarefas depois de o `x-5` ter passado "limpo".

⚠️ **O `content` do Tailwind precisa de `"../../packages/ui/src/**/*.{ts,tsx}"`**
(`apps/painel/tailwind.config.ts:6-10`). `@aurea/ui` é publicado só como JS; sem a glob,
**nenhuma classe do `Button` é gerada** — e o sintoma (botão sem estilo) parece o CR4 sem ser.

Tudo o mais é o mesmo: preset Tailwind de `@aurea/config`, `tsconfig` de
`@aurea/config/tsconfig/react.json`, `eslint.config.js` reexportando o base,
`scripts/env-switch.js`, `cloudflared/config.example.yml`, `optimizeDeps.exclude`.

### A sessão, e por que o token precisa de duas moradas

O interceptor do axios **não é um componente** — não pode ler o `useState` do contexto. E o
contexto não pode ser a única morada, porque o cliente HTTP é criado uma vez, no import.

**Holder de módulo** em `lib/api.ts`:

```
let tokenEmMemoria: string | null = null;   // módulo, não storage
export function definirToken(t: string | null) { tokenEmMemoria = t; }
api.interceptors.request.use(cfg => { ...Bearer tokenEmMemoria... });
```

e o `SessaoAdminContext` guarda o mesmo token no `useState` (para o React re-renderizar) e chama
`definirToken` no mesmo lugar em que faz `setSessao`. Duas moradas, **uma escrita**.

⚠️ **Isto continua sendo memória do documento.** Um `let` de módulo morre no reload junto com o
bundle; não é alcançável de outra origem e não sobrevive a nada. A promessa do D1 se mantém.

### A decisão de `401` é uma função pura

`401` chega por **quatro** motivos diferentes e só dois são "a sessão morreu" — e a superfície
ainda tem dois `429` distintos e um `500` **sem `code`**. Em vez de um `if` no interceptor, a
regra vira dado testável:

```
// lib/sessao401.ts
export const CODIGOS_SESSAO_MORTA = ["UNAUTHENTICATED", "SESSAO_REVOGADA"] as const;
export function decidirPor401(status: number, code: string | undefined)
  : { encerrarSessao: boolean; motivo?: "expirada" | "revogada" }
```

⚠️ `code` é **`string | undefined`**: o 500 genérico do `errorHandler` não tem o campo.

⚠️ **Allowlist, não denylist** — a mesma escolha do `RedefinirSenhaService` da 0008 (achado
**CR2**). Um código de 401 novo que a api invente no futuro **não** encerra a sessão em silêncio.

`motivo` alimenta a linha do critério 10. ⚠️ Ele vive no `useState` do contexto, então **não
sobrevive a um reload** — e é por isso que o critério 9 foi separado do 10: um reload cai num
login limpo, sem motivo, e prometer o contrário seria incumprível.

### 🔴 O cliente valida a saída — e isso conserta um bug invisível

As quatro datas das projeções do admin são `z.coerce.date()`
(`packages/contracts/src/core/admin.ts:186,211,212,322`), logo `z.infer` é **`Date`**. Mas o que
atravessa o `res.json()` é **string ISO**. Sem validar, o front recebe `string` **tipada como
`Date`** e `criadoEm.toLocaleDateString()` quebra em runtime com typecheck e build verdes.

`admin.ts` é o **único** schema de saída do monorepo que atravessa a borda com `Date`
(`core/index.ts:91,93,104` e `modules/agendamento/index.ts:160` usam string). Trocar o contrato
mexeria no `return` da api; validar no cliente não mexe em nada e usa o `coerce` para o que ele
existe.

Então cada função de `lib/api/<dominio>.ts` termina em `.parse(res.data)`:

```
export async function listarTenants(q: ListarTenantsQuery) {
  const res = await api.get(ROTAS.tenants, { params: q });
  return paginaDe(TenantAdminResumo).parse(res.data);   // ISO → Date, e strip do desconhecido
}
```

**Efeito colateral que é o melhor da correção:** o zod **remove chave desconhecida**. A projeção
fechada deixa de ser documentação e vira **barreira de runtime no front** — se a api um dia
devolver um campo a mais, ele não chega à tela. Isso fortalece a invariante 1.

### Roteamento

```
/                              ResumoPage            (inicial — N5)
/estabelecimentos              TenantsPage
/estabelecimentos/:tenantId    TenantDetalhePage     (abas: Dados | Trilha)
/auditoria                     AuditoriaPage         (?tenantId= opcional, via navegação)
/login                         LoginPage             (fora do layout)
```

Sem token em memória ⇒ tudo cai em `/login`. **Não há estado `carregando`** como no painel: lá o
`useAuth` faz um `GET /me` para recuperar o cookie; aqui não há o que recuperar — a ausência de
token é imediata e definitiva. Consequência direta do D1.

O `desafioToken` **não** entra no contexto nem na URL: vive no `useState` da `LoginPage`, que é
uma máquina de 4 estados (`senha → totp | totp_cadastro → codigos`, com o desvio `recuperacao` a
partir de `totp`).

### As telas, e o que cada uma consome

| Rota | Chamada | Schema |
|---|---|---|
| `/login` | `POST /admin/login` | `AdminLoginInput` → `AdminDesafio` (5/15min por IP) |
| | `POST /admin/login/totp` | `AdminCodigoInput` → `AdminSessao` |
| | `POST /admin/totp/ativar` | `AdminCodigoInput` → `AdminSessao` **com** `codigosRecuperacao` |
| | `POST /admin/login/recuperacao` | `AdminRecuperacaoInput` → `AdminSessao` |
| `/` | `GET /admin/resumo` | `ResumoPlataforma` |
| `/estabelecimentos` | `GET /admin/tenants` | `ListarTenantsQuery` → `Pagina<TenantAdminResumo>` |
| `/estabelecimentos/:id` | `GET /admin/tenants/:id` | `TenantAdminDetalhe` |
| | `POST …/suspender` · `…/reativar` | `AlterarStatusTenantInput` → `AlterarStatusTenantSaida` |
| `/auditoria` | `GET /admin/auditoria` | `ListarAuditoriaQuery` → `Pagina<AuditoriaItem>` |

**Dez rotas, e o app não conhece uma décima primeira.** Constante nomeada em `lib/rotasAdmin.ts`,
usada como allowlist pelo teste estrutural.

### Dados do servidor

TanStack Query, como o painel: `hooks/use<Dominio>.ts` chamando `lib/api/<dominio>.ts`. Chaves de
cache incluem os filtros (`["admin","tenants",{pagina,busca,status}]`), senão a paginação serve
página errada. `useMutation` para suspender/reativar, invalidando o detalhe **e** a trilha
daquele tenant no `onSuccess`.

Duas opções no **`QueryClient`** (`main.tsx`), e as duas são regra, não gosto:

- ⚠️ **`retry: false`** — um `401` re-tentado 3× gasta cota de rate-limit e atrasa o
  redirecionamento. **É opção do TanStack Query, não do axios** (o axios não tem `retry`; pôr a
  regra lá seria um no-op silencioso).
- ⚠️ **`refetchOnWindowFocus: false`** — `registrarLeituraAdmin` (`routes.ts:117`) registra
  **toda** leitura cross-tenant em log estruturado (metade da decisão D4). Com o padrão ligado,
  cada alt-tab grava linhas que ninguém pediu, e o log passa a medir foco de janela em vez de
  intenção. O comentário cita o middleware — não performance. Achado **A2** do guard.

### O modal de motivo (CR3) — dialog local, não `BottomSheet`

Componente próprio (`components/MotivoModal.tsx`), **centralizado**, local do `apps/admin`. Duas
razões, as duas verificadas (§Contratos da spec):

1. `useConfirm` resolve `Promise<boolean>` e **não tem canal de retorno nem gate de validação**
   (`confirm.tsx:21,46-50`) — um `<textarea>` cabe na `mensagem`, mas o valor não volta.
2. O `BottomSheet` em 1440px fica colado na borda inferior com **448px fixos** (`max-w-md`), tem
   **alça de arrastar** (afordância mobile) e o `travarScroll` **remove a barra de rolagem e
   desloca a página** no desktop. Sem focus trap.

Ele recebe: `titulo`, `aviso?: ReactNode` (só no suspender, com o texto do CR3), textarea de
motivo validado pelo `AlterarStatusTenantInput` do contrato — **não** por uma cópia da regra —,
botão vermelho no caso destrutivo com `disabled` + spinner. Focus no textarea ao abrir e `Esc`
fecha.

⚠️ `@aurea/ui` não é forkado nem alargado. A convenção da casa para ação destrutiva
(confirmação explícita, vermelho, carregamento) é respeitada; o componente é que não servia.

### Os testes

Três arquivos, todos em ambiente `node` — o vitest herda o `vite.config.ts` do diretório, então o
plugin de React entra sozinho e o esbuild trata `.tsx` pela extensão.

1. **`guardas.gate.spec.ts` — `semStorage`.** Nenhuma ocorrência de `localStorage`,
   `sessionStorage` ou `document.cookie` em `apps/admin/src`.
   ⚠️ **Duas armadilhas do modelo da casa, e as duas quebram a trava:**
   - o varredor de `routes.gate.spec.ts:89` filtra `.endsWith(".ts")` — **`.tsx` é `false`**.
     Como quase todo o app é `.tsx` (inclusive o `SessaoAdminContext`, o arquivo que a D1 existe
     para proteger), copiar o filtro produziria um guarda que **passa quando a invariante é
     violada**. Precisa ler `.ts` **e** `.tsx`.
   - precisa **remover comentários** antes de casar (`semComentarios`, `routes.gate.spec.ts:78`),
     porque o critério 7 exige um comentário que **menciona `localStorage`** para explicar por
     que ele não está ali.
2. **`guardas.gate.spec.ts` — `rotasConhecidas`.** Dois lados, porque um só não fecha:
   - todo literal `/admin/...` em `src/lib/api/**` está na allowlist, e ela tem **exatamente 10**;
   - **e** todo call-site de `api.get/post/put/delete` recebe um **identificador importado de
     `rotasAdmin.ts`** — nunca literal, nunca expressão montada. Sem esta metade, um
     `api.get("/admin" + x)` escapa por concatenação. Achado **A3** do guard.
3. **`sessao401.spec.ts`** — os desfechos da tabela §N7: os dois que encerram, os que não
   encerram, e `code: undefined`.

## Mudanças no contrato (`@aurea/contracts`)

Três, todas em `src/core/admin.ts`. `src/core/index.ts:42` já faz `export * from "./admin.js"` —
**nenhuma linha nova no barrel**.

**1. `AlterarStatusTenantSaida`** (na seção "Escrita — a alavanca"):

```ts
/**
 * Saída de suspender/reativar.
 *
 * ⚠️ `semEfeito` é `true` quando o tenant JÁ estava no status pedido — e isso não é erro: a
 * api responde 200 e grava auditoria com `resultado: "sem_efeito"`, porque a tentativa
 * repetida é um fato que a trilha guarda. A tela precisa do campo para dizer "nada mudou" em
 * vez de "suspenso com sucesso".
 *
 * Contratada na 0010: a 0008 contratou a ENTRADA e deixou a saída numa interface local da api.
 */
export const AlterarStatusTenantSaida = z.object({
  tenantId: z.string().uuid(),
  status: TenantStatus,
  semEfeito: z.boolean()
});
```

**2. `ResumoPlataforma.assinaturasPorEstado`: `z.record` → `z.object`.**

⚠️ `z.record(EnumZod, …)` infere **`Partial<Record<…>>`** — verificado em
`packages/contracts/dist/index.d.ts:945`. O front receberia `number | undefined` em cada estado:
`{resumo.assinaturasPorEstado.encerrada}` renderiza **vazio** em vez de `0`, e `.toLocaleString()`
nem compila — momento em que alguém "conserta" com `!`. O serviço já constrói os cinco
(`ResumoPlataformaService.ts:61-67`); a troca transforma convenção do serviço em **garantia do
contrato**, e é mais honesta que espalhar `?? 0` pela tela.

**3.** Na api, `AlterarStatusTenantService.ts` remove a interface local `SaidaAlterarStatus`
(linha **15**) e tipa o `Promise<>` pelo tipo do contrato. **Só tipo** — os dois `return` já
produzem exatamente esses três campos.

⚠️ **Nada mais no contrato muda.** Os schemas de leitura **são** a projeção da exceção à
invariante 1 (`admin.ts:15`); tocá-los para caber numa tela seria alargar a exceção pela porta
dos fundos.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência |
|-----------|------------------|-----------|
| **Isolamento** | Exceção declarada da 0008, **não alargada**. O front consome só as 4 projeções fechadas, e **agora as aplica em runtime**: `.parse()` no cliente faz o zod **descartar chave desconhecida** — a projeção vira mecanismo, não promessa. | `admin.ts:15-38` · crit. 39 · `plan.md` §"O cliente valida a saída" |
| | Exatamente 10 rotas, travadas por allowlist **e** pela proibição de literal nos call-sites (as duas metades — só a primeira escapa por concatenação). | `lib/rotasAdmin.ts` + `guardas.gate.spec.ts` · achado **A3** |
| | O varredor de `localStorage` lê `.ts` **e `.tsx`** — sem isso ele daria verde justamente sobre o `SessaoAdminContext.tsx`. | `routes.gate.spec.ts:89` (a armadilha) · crit. 7 |
| | O log de leitura cross-tenant mede **intenção**: `refetchOnWindowFocus: false`, com o `registrarLeituraAdmin` citado como razão. | `routes.ts:117` · achado **A2** |
| | A trilha identifica o tenant por **id-link**, nunca por N+1 de detalhe nem por nome embutido no `AuditoriaItem`. | crit. 33 · achado **A1** |
| | `ensureAdmin` popula `req.admin` e **nunca** `req.user`; o front só manda bearer e nunca cookie. | `ensureAdmin.ts:90` · crit. 8 |
| **Entitlement** | Nenhuma exceção nova e nenhuma usada. Nenhuma rota de módulo consumida; `ensureEntitlement` não aparece em `/admin`; nenhuma rota nova nesta spec. Único contato com modelo de módulo é o `reserva.count` do L3, intocado. | `routes.ts:36-40` · `routes.gate.spec.ts` itens (iv) e (v) · `ResumoPlataformaService.ts:56` |
| **Superfície** | Endurecimento na api, **não tocado**: 5/15min no login, 10/15min **compartilhado** pelas três rotas de desafio, bloqueio por conta no 2º fator, TOTP, zod, resposta genérica, zero `Set-Cookie`, 503 fail-closed. | `adminRateLimiter.ts:33-53` · `contaDoDesafio.ts:64-70` · `exigeConfiguracaoAdmin.ts:35` |
| | ⚠️ **Lacuna herdada, declarada:** `falhasTotp` é incrementado **só** por `ConcluirLoginAdminService`; ativação e recuperação leem `bloqueadoAte` mas não escrevem. Coberto pelo rate-limit de IP; roadmap. | `ConcluirLoginAdminService.ts:61-64` vs `AtivarTotpAdminService.ts:75-77` |
| | Front: endurecimento **negativo** e testado — sem storage, sem cookie, sem persistir desafio, sem guardar códigos. | crits. 7, 8, 18, 22 |
| | 🔴 **`credentials: true` é global no cors** (`app.ts:26`): a origem nova herda o direito de requisição com cookie, e o `withCredentials: false` do app **não** é o que fecha isso. Declarado na spec, proibido no `CLAUDE.md` do app, estreitamento no roadmap. | achado **A4** · `spec.md` §Invariante 3 |
| | ✅ O túnel **não** expõe `.env`: Vite 5.4.21 traz `fs.deny = [".env",".env.*","*.{crt,pem}"]` e `fs.strict: true`. | `vite/dist/node/chunks/dep-BK3b2jBa.js:63488` |

## Verificação de premissas

✅ = verificada · ⚠️ = verificada e **mudou o desenho** · ❌ = **falsa** (corrigida)

| # | Premissa | Veredito | Evidência |
|---|---|---|---|
| **P1** | `qrCodeDataUrl` é data-URL renderável em `<img src>`. | ✅ | `AutenticarAdminService.ts:110` — `qrcode.toDataURL(...)`. |
| **P2** | Existe `otpauthUri` em texto para quem não pode escanear. | ✅ | `AutenticarAdminService.ts:102,107`. |
| **P3** | O inventário de desfechos que a tela precisa distinguir. | ❌ **falsa — faltavam 5** | Faltavam `RATE_LIMITED` 429 (`adminRateLimiter.ts:20`), `ADMIN_INDISPONIVEL` 503 (`exigeConfiguracaoAdmin.ts:35`), `VALIDATION_ERROR` 400 (`errorHandler.ts`), `TENANT_NOT_FOUND` na **leitura** (`DetalharTenantService.ts:51`) e o **500 sem `code`**. Tabela §N7 refeita com **11** linhas. |
| **P3b** | O bloqueio por conta é `429`, não `403`. | ✅ **e o crit. 16 estava errado** | `contaDoDesafio.ts:64-70`. **Não existe `403` em `/admin`** — `grep -rn "403" core/admin/` só acha um comentário (`registrarLeituraAdmin.ts:32`). Ramo removido do critério. |
| **P4** | ⚠️ **O QR muda a cada tentativa de primeiro acesso.** | ⚠️ **muda o desenho** | `AutenticarAdminService.ts:93-100` regenera e recifra o segredo em **todo** login enquanto `totpAtivadoEm` é `null`, e o comentário diz que é intencional. Rótulo fixo em `totp.ts:53-55` ⇒ entradas idênticas no autenticador. Vira o **crit. 14b** e recalibra o risco 1. |
| **P4b** | Errar o código **não** invalida o desafio nem o segredo. | ✅ | `AtivarTotpAdminService.ts:71,76` só lança `erroCodigoInvalido`. O `x-15` é cumprível. |
| **P5** | `assinaturasPorEstado` dispensa tratar chave ausente. | ❌ **falsa no tipo** | `z.record` de enum infere `Partial<Record<…>>` — `packages/contracts/dist/index.d.ts:945`. Runtime certo (`ResumoPlataformaService.ts:61-67`), tipo `number \| undefined`. Corrigido: `z.record` → `z.object`. |
| **P6** | A saída de suspender/reativar **não** está em `@aurea/contracts`. | ✅ | `interface SaidaAlterarStatus` em `AlterarStatusTenantService.ts:**15**`; `grep semEfeito packages/contracts/src` vazio. |
| **P6b** | Trocar a interface local pelo tipo do contrato é seguro. | ✅ | `grep -rn SaidaAlterarStatus --include=*.ts` → **duas** ocorrências, ambas no próprio arquivo. Nenhum import, nenhum teste. `admin.http.spec.ts:567` fixa o corpo, que não muda. |
| **P7** | `useConfirm` não serve para um campo obrigatório. | ✅ **(evidência corrigida)** | Não é "só tem textos" — `confirm.tsx:14` é `mensagem?: ReactNode`. O que falta é **canal de retorno e gate de validação**: `confirm.tsx:21` resolve `Promise<boolean>` e `:46-50` resolve sem validar. |
| **P8** | O `BottomSheet` serve num app desktop-first. | ❌ **reaberta e revertida** | `bottom-sheet.tsx:65,76` — colado na borda inferior, `max-w-md` (448px), alça de arrastar (`:81-83`, docstring `:4-8` diz que é afordância mobile), `travarScroll` (`:55` → `scroll-lock.ts:23`) remove a barra no desktop e desloca a página. Sem focus trap. ⇒ dialog local. |
| **P9** | `Pagina<T>` é tipo TS, não schema. | ✅ | `admin.ts:56-70` (achado CR5 da 0008). O front usa `paginaDe(schema).parse()` — ver P17. |
| **P10** | A porta 5175 está livre. | ✅ | `netstat -an \| grep 5175` vazio; nenhum `vite.config.ts` do repo a usa. `strictPort: true` falha ruidosamente se mudar. |
| **P11** | Apps web não têm infra de teste; modelo = `@aurea/contracts`. | ✅ **(com ressalva)** | `apps/painel/package.json` e `apps/agendar/package.json` sem script `test`; `contracts` usa `"vitest run"` sem config. ⚠️ **O modelo não transporta literalmente**: o contracts não tem `vite.config.ts` e o admin terá — o vitest o **herda**, então o plugin de React entra sozinho. Funciona, e é bom saber por quê. |
| **P12** | O varredor de fonte precisa remover comentários. | ⚠️ | `routes.gate.spec.ts:78` já tem `semComentarios()` exatamente por isso. |
| **P12b** | ⚠️ **E precisa ler `.tsx`.** | ⚠️ **muda o desenho** | `routes.gate.spec.ts:89` filtra `.endsWith(".ts")`; `.tsx` é `false`. Copiar o filtro daria verde sobre `SessaoAdminContext.tsx`. |
| **P13** | `CORS_ORIGINS` do dev não tem origem do admin. | ❌ **inventário incompleto** | São **quatro** arquivos, não três. Faltava `apps/api/.env.dev.example:14` — **o único versionado que carrega os túneis** (`.gitignore:14-18` ignora `.env`/`.env.dev`). Sem ele, um clone novo apanha CORS. E `.env.example:15` tem só localhost — mantém-se assim, com `5175`. |
| **P14** | As envs de admin estão preenchidas no dev e o secret difere do `JWT_SECRET`. | ✅ | `apps/api/.env:49-52`. Se coincidissem, **toda** rota de `/admin` daria 503. |
| **P15** | ⚠️ TOTP do dev com segredo perdido. | ⚠️ **vira tarefa** | Relato do Augusto, coerente com `admin senha` não zerar `totpSecretCifrado`. Tarefa `e-1`. |
| **P16** | O `README.md` tem a tabela de URLs a atualizar. | ✅ | `README.md:36-103`. |
| **P17** | 🔴 As datas atravessam a borda como string tipada como `Date`. | ❌ **bug latente** | `admin.ts:186,211,212,322` são `z.coerce.date()`; `admin.ts` é o **único** schema de saída do repo assim (`core/index.ts:91,93,104` e `modules/agendamento/index.ts:160` usam string). Corrigido pelo `.parse()` no cliente (crit. 39). |
| **P18** | `turbo run dev` sobe 3 tasks e o admin faria 4 processos. | ❌ **falsa** | `turbo run dev --dry=json` lista **6** hoje (agendar, api, config, contracts, painel, ui) → **7** com o admin. Em processos são ~10 → ~13. Aceite trocado por "`--dry` lista 7 tasks". |
| **P19** | 🔴 O túnel do admin existe. | ❌ **não existe** | O `dev:tunnel` do painel aponta para `%USERPROFILE%\.cloudflared\config-seabratechpainel.yml`, **fora do repo** (`apps/painel/package.json:12`; `README.md:100-103` diz que exige credencial). Túnel nomeado + credencial + **CNAME DNS** são manuais ⇒ tarefa `e-0`. Sem isso o `concurrently -k` derruba o Vite junto. |
| **P20** | O `retry` desligado protege a cota. | ⚠️ **estava no objeto errado** | **O axios não tem opção `retry`** — a regra é `defaultOptions.queries.retry` do `QueryClient` (`main.tsx`). Pôr no axios seria no-op silencioso e o 401 seguiria sendo re-tentado 3×. |

## Arquivos por app (criar/alterar)

### contracts (`@aurea/contracts`)
- **alterar** `src/core/admin.ts` — `AlterarStatusTenantSaida` + `z.record` → `z.object`.
- **alterar** `src/core/admin.spec.ts` — testes dos dois.
- `src/core/index.ts` — **nada** (`:42` já reexporta o módulo inteiro).

### api
- **alterar** `src/core/admin/services/escrita/AlterarStatusTenantService.ts` — só tipo.
- **alterar** `.env`, `.env.dev`, `.env.example`, **`.env.dev.example`** — `CORS_ORIGINS`.

### `apps/admin` (novo)
```
package.json · vite.config.ts · tailwind.config.ts · postcss.config.js
tsconfig.json · eslint.config.js · index.html · CLAUDE.md
.env.example · .env.dev.example · .env.prod.example
scripts/env-switch.js · cloudflared/config.example.yml
src/
  main.tsx · routes.tsx · index.css
  contexts/SessaoAdminContext.tsx · contexts/ToastContext.tsx
  lib/api.ts · lib/sessao401.ts · lib/erros.ts · lib/rotasAdmin.ts
  lib/api/{auth,tenants,resumo,auditoria}.ts
  hooks/{useResumo,useTenants,useTenantDetalhe,useAuditoria,useAlterarStatus}.ts
  components/{AdminLayout,Paginacao,MotivoModal,ListaAuditoria,Selos,campos}.tsx
  pages/{LoginPage,ResumoPage,TenantsPage,TenantDetalhePage,AuditoriaPage}.tsx
  pages/login/{PassoSenha,PassoTotp,PassoRecuperacao,PassoCodigos}.tsx
  lib/sessao401.spec.ts · guardas.gate.spec.ts
```
⚠️ `campos.tsx` do painel importa `./InfoTooltip` (`campos.tsx:2`) — copiar só o que for usado,
sem arrastar a dependência.

### raiz e sistema
- **alterar** `README.md` — 4ª linha na tabela, comandos, envs, troubleshooting de CORS.
- **alterar** `specs/system/roadmap.md` — fechar o #15b, corrigir "0008b", abrir os itens novos.
- **alterar** `specs/system/context-map.md:25` — hoje diz "Front: só web, mobile-first: `painel`
  e `agendar`". Passa a haver um **quarto** app, **desktop-first**.
- **alterar** `CLAUDE.md` da raiz — a tabela de estrutura lista **3** apps.
- **alterar** `specs/system/glossario.md` — não há termo para a superfície privada de plataforma.

## Ordem de execução

```
1. contracts  → os 2 schemas + testes + build            (bloqueante: o admin lê o dist)
2. api        → adota o tipo (só tipo) + CORS nos 4 .env
3. e-0        → provisionar o túnel (MANUAL, do Augusto)
4. admin      → scaffold COMPLETO e executável (com main.tsx mínimo, deps de teste, env.dev)
5. admin      → sessão + cliente HTTP + parse + sessao401 + os 2 testes estruturais
6. admin      → LoginPage (4 passos, com o aviso do 14b) + tela dos códigos
7. admin      → layout + ResumoPage
8. admin      → TenantsPage + TenantDetalhePage + MotivoModal
9. admin      → AuditoriaPage + a aba do detalhe
10. raiz      → README + roadmap + context-map + CLAUDE.md + glossário
```

⚠️ **O passo 4 entrega um app que sobe, buildia e testa** — não um esqueleto parcial. A ordem
anterior pedia "build limpo com o app vazio", o que é impossível: o `index.html` aponta
`/src/main.tsx` (rollup falha) e `tsc` com `include: ["src"]` sem nenhum `.ts` dá TS18003. E o
`.env.dev` (gitignorado) precisa existir antes de qualquer `dev:app`, senão o `env-switch.js`
aborta com `exit(1)`.

⚠️ **O passo 5 vem antes de qualquer tela**, pela mesma razão da `a-11` da 0008: as travas
precisam existir antes do primeiro `localStorage` que alguém escreveria por reflexo.

## Riscos / rollback

| Risco | Mitigação |
|---|---|
| 🔴 **Cota de 5 logins/15min por IP**, e o gatilho é o **14b**: cada expiração do desafio de 5 min durante o cadastro do autenticador custa um login. Três tentativas + duas conferências e a cota morre — no fluxo que a spec existe para viabilizar. | O aviso do 14b reduz as tentativas perdidas; a tela mostra `RATE_LIMITED` com texto próprio. A cota do desafio (10/15min, **compartilhada** pelas 3 rotas) **não** ajuda: o gargalo é o login. **Não** mexer no limite. |
| 🔴 **Túnel não provisionado** ⇒ `concurrently -k` derruba o Vite e o sintoma não aponta para o túnel. | Tarefa `e-0`, **antes** de qualquer aceite que use `dev:all`. Enquanto isso, `dev:app`. |
| 🔴 **TOTP do dev com segredo perdido.** | Tarefa `e-1`, com confirmação do Augusto (a operação destrói a conta de admin do dev). |
| **`CORS_ORIGINS` incompleto** — a tela "não faz nada" e o erro não parece de CORS. | Tarefa `a-2` cobre os **quatro** arquivos; primeiro item do troubleshooting do README. |
| **Contracts fora de sincronia** — o app lê o `dist`. | O `@aurea/contracts#dev` do turbo já roda em watch. ⚠️ **Não** acrescentar `dev:libs` (ver §formato). |
| **Reload deslogar incomoda mais que o previsto.** | Roadmap, **não** `localStorage`. |
| **`pnpm test` da raiz ganha uma 4ª suíte.** | Declarado na DoD: api 446 · contracts 170+n · ui 30 · **admin n**. |
| **Rollback** | Aditivo. Remover `apps/admin`, reverter as origens do `CORS_ORIGINS` e os dois schemas volta ao estado da 0008. Sem migration, sem dado. ⚠️ A reversão do CORS é a única parte com efeito externo. |
