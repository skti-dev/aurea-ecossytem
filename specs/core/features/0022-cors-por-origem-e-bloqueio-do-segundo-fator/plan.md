# Plano — [0022] CORS por origem e bloqueio do segundo fator inteiro

> **Rodada 2** — incorpora o `invariantes-guard` (A1 NO-GO, A2–A6) e o `critique` (CR1–CR8).

## Design técnico

### 1. Env — `CORS_ORIGINS_ADMIN` (`apps/api/src/env.ts`)

```ts
CORS_ORIGINS: listaDeOrigens("http://localhost:5173,http://localhost:5174"),
CORS_ORIGINS_ADMIN: listaDeOrigens(""),
```

- `listaDeOrigens(default)` = o `transform` que já existe (split + trim), mais **descartar vazios**
  (`CORS_ORIGINS_ADMIN=""` vira `[]` — admin sem CORS, api sobe).
- `schemaEnv = z.object(...).superRefine(...)`, exportado; `env = schemaEnv.parse(process.env)`
  (zod 3.25: `superRefine` não muda o tipo inferido — confirmado no critique):
  - entrada não canônica (`new URL(o).origin !== o`, `new URL` lança, ou protocolo fora de
    `http:`/`https:` — cobre `*`, `null`, barra final, caminho, maiúscula, porta default) ⇒ issue
    nomeando a entrada e a forma esperada;
  - origem nas **duas** listas ⇒ issue `"… está em CORS_ORIGINS e CORS_ORIGINS_ADMIN. Credenciais
    são só para painel/agendar: tire a origem do admin de CORS_ORIGINS."`.

⚠️ `env.ts` faz `import "dotenv/config"` — nos testes ele lê `apps/api/.env` do Augusto. O
`vitest.config.ts` passa a fixar `CORS_ORIGINS` e `CORS_ORIGINS_ADMIN` (`test.env` vem antes e o
dotenv não sobrescreve); a suíte deixa de depender do `.env` local.

### 2. Middleware — `apps/api/src/shared/http/cors.ts` (novo)

```ts
export const PREFIXO_ADMIN = "/admin";
const MAX_AGE_PREFLIGHT_S = 86400;

export function ehRotaAdmin(caminho: string): boolean {
  // Minúsculas: o Express casa `routes.use("/admin")` sem diferenciar caixa (R2-1).
  const c = caminho.toLowerCase();
  return c === PREFIXO_ADMIN || c.startsWith(`${PREFIXO_ADMIN}/`);
}

/** Política por requisição — pura, exportada para o teste unitário. */
export function politicaCors(origem, caminho, listas = env): CorsOptions {
  if (!origem) return { origin: false };
  if (ehRotaAdmin(caminho)) {
    // /admin é EXCLUSIVO das origens do admin, e sem credenciais (D2/D2b).
    return listas.CORS_ORIGINS_ADMIN.includes(origem)
      ? { origin: origem, credentials: false, maxAge: MAX_AGE_PREFLIGHT_S }
      : { origin: false };
  }
  return listas.CORS_ORIGINS.includes(origem)
    ? { origin: origem, credentials: true, maxAge: MAX_AGE_PREFLIGHT_S }
    : { origin: false };
}

const corsDelegado = cors((req, cb) => cb(null, politicaCors(req.header("Origin"), req.path)));

export function corsPorOrigem(req, res, next) {
  res.vary("Origin");                        // sempre (A4/CR2)
  corsDelegado(req, res, (err) => {
    if (err) return next(err);
    // Origem recusada: o `cors` chama next() sem responder. Preflight recusado continua
    // terminando em 204 sem CORS, como hoje — não desce ao roteador (CR1).
    if (req.method === "OPTIONS") { res.statusCode = 204; res.setHeader("Content-Length", "0"); return res.end(); }
    next();
  });
}
```

- O `next` do `corsDelegado` só é chamado quando a política devolveu `origin: false` **ou** numa
  requisição não-OPTIONS permitida (preflight permitido o `cors` encerra sozinho com 204). Logo o
  ramo `OPTIONS` acima só pega preflight **recusado** — conferir no `node_modules/cors` na T3.
- `origin: <string>` faz o `cors` refletir a origem e acrescentar `Vary: Origin` (o `vary` é
  idempotente — não duplica). `credentials: false` ⇒ sem `Access-Control-Allow-Credentials`.
- `res.vary` do Express (o pacote `vary` não resolve a partir de `apps/api` — pnpm estrito, R2).
- `req.path` no nível do `app` é o caminho completo; `/ADMIN/login` casa `ehRotaAdmin` (R2-1),
  igual ao roteador do Express. `/administracao` não casa.
- `PREFIXO_ADMIN` é usado em `shared/http/routes.ts:53` (`routes.use(PREFIXO_ADMIN, …)`).

`app.ts:27` vira `app.use(corsPorOrigem);`, mesma posição. Comentário reescrito.

### 3. Segundo fator — reserva antes de conferir (`core/admin/services/auth/contaDoDesafio.ts`)

Três funções novas, exportadas, usadas pelas três rotas:

```ts
/** Reserva UMA tentativa antes de conferir o código. Lança erroBloqueado se não houver vaga. */
export async function reservarTentativaSegundoFator(prisma, auditoria, admin, agora, ip): Promise<void> {
  const { count } = await prisma.platformAdmin.updateMany({
    where: {
      id: admin.id,
      falhasTotp: { lt: MAX_FALHAS_TOTP },
      OR: [{ bloqueadoAte: null }, { bloqueadoAte: { lte: agora } }]
    },
    data: { falhasTotp: { increment: 1 } }
  });
  if (count === 0) {
    await aplicarBloqueioNoTeto(prisma, auditoria, admin, agora, ip); // cura reserva órfã
    throw erroBloqueado();
  }
}

/** Depois de um código RECUSADO: se o contador chegou ao teto, bloqueia (uma vez só). */
export async function registrarFalhaSegundoFator(prisma, auditoria, admin, agora, ip) {
  await aplicarBloqueioNoTeto(prisma, auditoria, admin, agora, ip);
}

async function aplicarBloqueioNoTeto(prisma, auditoria, admin, agora, ip) {
  const { count } = await prisma.platformAdmin.updateMany({
    where: {
      id: admin.id,
      falhasTotp: { gte: MAX_FALHAS_TOTP },
      OR: [{ bloqueadoAte: null }, { bloqueadoAte: { lte: agora } }]
    },
    data: { bloqueadoAte: new Date(agora.getTime() + MINUTOS_BLOQUEIO * 60_000), falhasTotp: 0 }
  });
  if (count > 0) await auditoria.registrar({ …, acao: "admin.bloqueado", resultado: "aplicado", ip });
}
```

- **Concorrência:** sob READ COMMITTED o Postgres reavalia o `WHERE` do `UPDATE` na linha
  travada — no máximo 5 reservas passam por janela. As que perdem caem em `count === 0`.
- **Bloqueio expirado:** `bloqueadoAte <= agora` com `falhasTotp = 0` (zerado ao bloquear) ⇒
  reserva volta a passar. Nenhum estado preso.
- **Reserva órfã** (processo caiu entre reservar e conferir, contador no teto sem bloqueio):
  a próxima tentativa recusa e `aplicarBloqueioNoTeto` aplica o bloqueio.
- O `estaBloqueado(admin, agora)` sobre a leitura inicial continua como **atalho barato** (recusa
  sem escrever); a garantia é a reserva.
- **Sucesso** (já é assim nas três): `update { falhasTotp: 0, bloqueadoAte: null }`. Um acerto
  dentro das 5 vagas desfaz um bloqueio aplicado pelas outras 4 — aceitável: o fator certo foi
  apresentado dentro do teto.
- `registrarFalha` privado do `ConcluirLoginAdminService` é **removido** (vira as funções acima).

Uso por serviço (ordem: `contaDoDesafio` → `estaBloqueado` → estado → **reserva** → conferência):

- **`ConcluirLoginAdminService`**: `!totpAtivadoEm || !totpSecretCifrado` ⇒ 401 sem reservar
  (estado). Reserva; decifra; código errado ⇒ `registrarFalhaSegundoFator` + 401.
- **`AtivarTotpAdminService`**: `!totpSecretCifrado` ⇒ 401 sem reservar. Reserva; decifra; código
  errado ⇒ `registrarFalhaSegundoFator` + 401. A transação de sucesso já zera.
- **`UsarCodigoRecuperacaoService`**: reserva; a transação passa a **devolver** se consumiu
  (`count === 0 ⇒ return false`, sem lançar, sem escrever). Fora dela:
  `if (!ok) { await registrarFalhaSegundoFator(...); throw erroCodigoInvalido(); }`. Retorno
  explícito (e não `catch`) para um erro de banco não virar "código errado". O zerar continua
  **dentro** da transação, só no sucesso — uso único à prova de corrida preservado.

Comentários dos três serviços, de `estaBloqueado` e do docstring do arquivo atualizados: as três
**reservam** e **leem**.

### 4. Docs, env e comentários

- `apps/admin/CLAUDE.md` regra 2: estreitamento feito (0022); regra fica como defesa em
  profundidade (requisição simples ainda levaria cookie — spec, Riscos).
- Comentários que ficam falsos (CR6 — só texto): `apps/admin/src/lib/api.ts:13-16`,
  `apps/admin/src/guardas.gate.spec.ts:183-185`, `apps/api/src/modules/agendamento/http/exigeJson.ts:10`.
- `README.md` ("Se a tela de login não faz nada"): origem do admin em `CORS_ORIGINS_ADMIN`; e a
  mensagem de boot da sobreposição.
- `.env.example` (raiz e api), `.env.dev.example`: listas separadas. `.env.prod.example`:
  `CORS_ORIGINS_ADMIN=""` explícito.
- `.env.dev` e depois `.env` locais da api (não versionados): mover as duas origens do admin.
- `specs/system/roadmap.md`: #54 e #55 ▶; **item novo** — CSRF de requisição simples nas rotas com
  cookie (achado A5: `X-Sessao-Esperada` opcional, `POST` sem corpo, vale para todo `*.exemplo.dev`).
- `specs/system/invariantes.md`: atualizar se citar o cors global.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência |
|-----------|-------------------------------|-----------|
| Isolamento por tenant | Nada de tenant é lido/escrito. Contador por `PlatformAdmin` (sem tenant, exceção da 0008 não ampliada). Lista fechada e `routes.gate.spec.ts` intocados | `core/admin/routes.ts`; `routes.gate.spec.ts` sem diff |
| Entitlement | N/A — nenhum recurso de módulo | — |
| Superfície endurecida | Credenciais só para `CORS_ORIGINS` e fora de `/admin`; `/admin` exclusivo do admin, sem credenciais; boot falha em configuração contraditória ou não canônica. Reserva atômica antes de conferir nas três rotas de desafio; rate-limit por IP inalterado | `shared/http/cors.ts`; `env.ts` superRefine; `contaDoDesafio.ts`; testes `cors.http.spec.ts`, `env.cors.spec.ts`, `segundoFator.http.spec.ts` |

## Verificação de premissas

| Premissa | Verificação |
|----------|-------------|
| O app admin só chama `/admin/*` | ✅ `apps/admin/src/lib/rotasAdmin.ts:19-33`, um cliente axios, sem `/health` nem `fetch` (critique) |
| Painel e agendar não chamam `/admin` | ✅ nenhuma referência a `/admin` em `apps/painel/src` e `apps/agendar/src` (conferir com grep na T4) |
| O admin não precisa de credenciais | ✅ bearer em memória; `withCredentials: false`; nenhuma rota de `/admin` emite `Set-Cookie` |
| `cors@2.8.6`: delegate, `Vary` com origem string, sem ACAC sem `credentials: true`, `next()` com `origin: false` | ✅ confirmado no critique (`cors/lib/index.js`) |
| `express-rate-limit@7.5.1`: `resetKey` | ✅ existe; chave é `req.ip` (supertest: `::ffff:127.0.0.1`, numa constante nomeada) |
| `updateMany` com `increment` e filtro composto | ✅ Prisma suporta; contagem via `count` |
| Os testes HTTP podem exceder o limite de 10 do desafio | ⚠️ singleton de módulo; testes novos em **arquivo próprio** + `resetKey` no `beforeEach` |
| `env.ts` nos testes lê o `.env` local | ⚠️ resolvido fixando as listas no `vitest.config.ts` |
| `PlatformAdmin` tem `falhasTotp`/`bloqueadoAte` | ✅ sem migration |

## Arquivos por app (criar/alterar)

### api
- `src/shared/http/cors.ts` — novo
- `src/shared/http/cors.http.spec.ts` — novo
- `src/app.ts`, `src/shared/http/routes.ts`
- `src/env.ts` (+ `schemaEnv` exportado), `src/env.cors.spec.ts` — novo
- `vitest.config.ts`
- `src/core/admin/services/auth/contaDoDesafio.ts` + os três serviços
- `src/core/admin/segundoFator.http.spec.ts` — novo
- `src/core/admin/admin.http.spec.ts` — mocks ajustados (CR3): `platformAdmin.updateMany` no mock
  raiz e configurado **explicitamente** nos blocos "segundo fator" e "códigos de recuperação"; o
  teste "incrementa o contador" passa a afirmar o `updateMany` da reserva
- `src/modules/agendamento/http/exigeJson.ts` — comentário
- `.env.example`, `.env.dev.example`, `.env.prod.example` (+ `.env.dev`/`.env` locais)

### admin
- `CLAUDE.md`; comentários em `src/lib/api.ts` e `src/guardas.gate.spec.ts`

### raiz
- `.env.example`, `README.md`, `specs/system/roadmap.md` (+ `invariantes.md` se preciso)

### painel / agendar / contracts
- nada

## Ordem de execução

api (env → cors → app/routes → testes de cors) → api (contaDoDesafio → três serviços → ajuste do
`admin.http.spec.ts` → testes do segundo fator) → env/docs/comentários → typecheck/lint/test.

## Testes (o que cada um trava)

`cors.http.spec.ts` (supertest sobre `createApp()`; listas fixas; **sem** tocar banco — corpos
inválidos que o zod barra, CR7):
- C1 preflight `OPTIONS /admin/login` da origem admin: ACAO = origem, **sem** ACAC, `Vary` ∋ `Origin`.
- C2 `POST /admin/login` real da origem admin, corpo inválido (400): ACAO = origem, sem ACAC.
- C3 preflight `/auth/me` e `/modules/agendamento/config` da origem do painel: ACAC `true`.
- C4 preflight de rota pública do agendar da origem do agendar: ACAC `true`.
- C5 origem admin em `/auth/me`: sem ACAO/ACAC.
- C6 origem do **painel** em `/admin/login` (preflight e real): sem ACAO (D2b).
- C7 origem desconhecida: sem ACAO; preflight dela ⇒ `204` sem CORS (CR1); `Vary` ∋ `Origin`.
- C8 `/administracao` da origem admin: sem ACAO; `/ADMIN/login`: tratado como `/admin` (origem admin sem ACAC; origem do painel sem CORS).
- C9 unitários de `politicaCors` com listas injetadas (sem `Origin` ⇒ `false`; tabela origem×caminho).

`env.cors.spec.ts` (sobre `schemaEnv.safeParse` com env mínima): sobreposição ⇒ erro com a mensagem;
`*`, `null`, `https://x.dev/`, `HTTPS://x.dev`, `https://x.dev:443`, `https://x.dev/a` ⇒ erro;
`CORS_ORIGINS_ADMIN=""` ⇒ `[]`; default ⇒ `[]`.

`segundoFator.http.spec.ts` (padrão de mock do `admin.http.spec.ts`; o `updateMany` do mock
**simula a condição atômica** sobre um estado em memória — `falhasTotp`/`bloqueadoAte` —, para os
testes de teto e concorrência valerem pelo comportamento e não pela chamada):
- S1 ativação com código errado ⇒ 401 + reserva (`updateMany` com `falhasTotp: { lt: 5 }`).
- S2 ativação sem segredo ⇒ 401 e **nenhuma** reserva.
- S3 ativação em conta **já ativada** com código errado ⇒ reserva (CR8).
- S4 ativação: 5ª falha ⇒ `bloqueadoAte` + `admin.bloqueado` uma vez.
- S5 recuperação com código inexistente ⇒ 401 + reserva no `prisma` raiz (fora do `tx`).
- S6 recuperação: 5ª falha ⇒ bloqueio + auditoria.
- S7 recuperação válida ⇒ 200; zera dentro do `tx`.
- S8 bloqueio aplicado pela ativação/recuperação ⇒ `/login/totp` 429 `ADMIN_BLOQUEADO`, **sem**
  decifrar (segredo cifrado com chave errada não chega a dar 500).
- S9 reserva negada ⇒ 429 sem conferir: recuperação não chama `codigoRecuperacaoAdmin.deleteMany`.
- S10 **concorrência:** 10 requisições simultâneas (o teto do rate-limit por IP) misturando
  `/login/totp` e `/totp/ativar` com código errado ⇒ exatamente 5 reservas aceitas e 5 respostas
  `429 ADMIN_BLOQUEADO`; nenhuma `RATE_LIMITED`.
- S11 reserva órfã: estado `falhasTotp = 5`, `bloqueadoAte = null` ⇒ 429 e bloqueio aplicado.
- S12 bloqueio expirado ⇒ reserva volta a passar.
- S13 rate-limit inalterado: 10 requisições **misturadas** nas três rotas e a 11ª ⇒ 429 `RATE_LIMITED`.
- S14 login TOTP continua bloqueando na 5ª falha (regressão do refactor).

## Riscos / rollback

- **Boot quebrado no ambiente do Augusto** se o `.env` não for migrado: só na sobreposição — e a
  mensagem diz o que fazer. Configuração só velha quebra o **login do admin** (D2b), não o boot.
  Mitigado migrando `.env.dev` e `.env` nesta entrega.
- **SQL do `updateMany` (R2-2) — ✅ conferido em 2026-10-05** contra o Postgres local
  (Prisma com `log: ["query"]`): um único statement, dentro de `BEGIN/COMMIT`:
  `UPDATE "public"."platform_admins" SET "falhasTotp" = ("…"."falhasTotp" + $1), "atualizadoEm" = $2
  WHERE ("…"."id" = $3 AND "…"."falhasTotp" < $4 AND ("…"."bloqueadoAte" IS NULL OR "…"."bloqueadoAte" <= $5))`.
  O filtro inteiro está no `WHERE` — o Postgres o reavalia sob a trava de linha. Sem `$executeRaw`.
- **S10 com mock:** prova a lógica da reserva, não o Postgres. A atomicidade vem do `UPDATE ...
  WHERE` (reavaliado sob trava de linha) — registrado; não há suíte de integração com banco.
- **Rollback:** reverter os commits e devolver as origens do admin a `CORS_ORIGINS`.
