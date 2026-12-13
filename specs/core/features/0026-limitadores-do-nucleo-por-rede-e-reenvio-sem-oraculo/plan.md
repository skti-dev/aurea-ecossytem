# Plano — [0026] Limitadores anônimos do núcleo por rede e reenvio sem oráculo

## Design técnico

### 1. `shared/http/ipAnonimo.ts` (D1, D4)

- `git mv apps/api/src/modules/agendamento/http/ipAnonimo.ts apps/api/src/shared/http/ipAnonimo.ts` e o mesmo para o
  `ipAnonimo.spec.ts` (histórico preservado). Corpo das funções intacto.
- `FATOR_AGREGADO_56 = 4` passa a morar aqui. `rateLimitPublico.ts` importa e **reexporta**
  (`export { FATOR_AGREGADO_56 }`), para o `rateLimitPublico.http.spec.ts` e quem mais importar dele.
- Docstring do arquivo: as funções servem os limitadores anônimos do agendamento (0036) **e** do núcleo (0026);
  `hashIpAgrupado` entra em chave persistente do Redis — não mudar o formato (teste de referência).
- **Aviso do proxy (D4).** Uma função interna `conferirProxy(req)` chamada por `chaveDoIp` e `chaveDoIp56`:
  ```ts
  type ReqComIp = { ip?: string; headers?: Record<string, unknown>; app?: { get(n: string): unknown } };
  let avisouXff = false, avisouPermissivo = false;
  function conferirProxy(req: ReqComIp): void {
    const confia = req.app?.get("trust proxy");
    if (!avisouPermissivo && confia === true) { avisouPermissivo = true; console.warn("[rate-limit] ERR_ERL_PERMISSIVE_TRUST_PROXY: TRUST_PROXY=true confia em qualquer X-Forwarded-For; use o número de saltos (ex.: 1)"); }
    // `false` OU `0` (o env transforma "0" em número): os dois são "desligado".
    if (!avisouXff && req.headers?.["x-forwarded-for"] && req.app && !confia) { avisouXff = true; console.warn("[rate-limit] ERR_ERL_UNEXPECTED_X_FORWARDED_FOR: X-Forwarded-For presente com TRUST_PROXY desligado; atrás do túnel, todo mundo divide um balde (defina TRUST_PROXY=1)"); }
  }
  ```
  O tipo do parâmetro continua aceitando `{ ip }` (os testes atuais passam objetos simples). O `app.get` do Express
  devolve o valor **compilado** do `trust proxy`? Não: `app.get("trust proxy")` devolve o valor setado (`false`,
  `true`, número) — é o que o próprio `express-rate-limit` lê (`dist/index.cjs:165-186`). Exportar
  `reiniciarAvisosDoProxyParaTestes()`.
- Teste de referência (E4): em `ipAnonimo.spec.ts`, `hashIpAgrupado("203.0.113.9")`,
  `hashIpAgrupado("2001:db8:abcd:12::1")` e `hashIpAgrupado("2001:db8:abcd:12::1", 56)` comparados com literais
  hexadecimais gerados **em `staging`, antes do `git mv`** (T1).

### 2. Os limitadores do núcleo (D2)

Em cada um dos três arquivos, para cada limitador anônimo:

```ts
export const authRateLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true,
  legacyHeaders: false, keyGenerator: chaveDoIp, message: { ... } });
export const authRateLimiterAgregado = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true, legacyHeaders: false, keyGenerator: chaveDoIp56, message: { ... } });
```

Mesma forma explícita do `rateLimitPublico.ts` (não um helper que fabrica o par): é o padrão da casa e o que o gate
lê. Mensagens e tetos de rede inalterados. Cada arquivo ganha `reiniciar…ParaTestes(ips)` que zera a chave de rede e
a de bloco de cada IP nos seus limitadores (o `resetKey` precisa da **chave**, não do endereço — mesmo motivo do
`reiniciarLimitadoresPublicosParaTestes`). Um único exportado de `shared/http/ipAnonimo.ts` não serve: ele
importaria os limitadores do núcleo.

Os comentários de cabeçalho trocam "por IP" por "pela rede /64 (IPv4: o endereço) + agregado /56"; o aviso de que
nenhum fecha e-mail-bombing/TOTP fica.

### 3. Montagem nas rotas

| Router | Antes | Depois |
|---|---|---|
| `core/auth/routes.ts:59` | `post("/login", authRateLimiter, …)` | `post("/login", authRateLimiter, authRateLimiterAgregado, …)` |
| `core/auth/routes.ts:80` | `esqueciSenhaRateLimiter` | `+ esqueciSenhaRateLimiterAgregado` |
| `core/auth/routes.ts:97` | `redefinirSenhaRateLimiter` | `+ redefinirSenhaRateLimiterAgregado` |
| `core/onboarding/routes.ts:48/67/85` | `onboardingRateLimiter`, `confirmacaoRateLimiter`, `reenvioRateLimiter` | `+ …Agregado` |
| `core/admin/routes.ts:75` | `adminLoginRateLimiter` | `+ adminLoginRateLimiterAgregado` |
| `core/admin/routes.ts:84/93/102` | `adminDesafioRateLimiter` | `+ adminDesafioRateLimiterAgregado` |

As três rotas de desafio do admin compartilham o MESMO par (como hoje compartilham o mesmo limitador).
O `routes.gate.spec.ts` do admin olha assinaturas de rota e nomes de portão, não a contagem de middlewares: segue
verde (conferido: `routes.gate.spec.ts:101-103,186-209`).

### 4. Reenvio (D6, D6a)

`ReenviarConfirmacaoService.ts:56-75`:

```ts
const token = gerarToken();
const antes = { tokenHash: pendente.tokenHash, expiraEm: pendente.expiraEm };
const novoHash = hashToken(token);
let rotacionou: number;
try {
  ({ count: rotacionou } = await this.prisma.cadastroPendente.updateMany({
    where: { id: pendente.id, tokenHash: antes.tokenHash },          // condicional: corrida => count 0, sem P2025
    data: { tokenHash: novoHash, expiraEm: ..., envios: { increment: 1 }, ultimoEnvioEm: agora }
  }));
} catch (e) { console.warn("[cadastro:reenvio] falha ao rotacionar", semDestino(e, emailNormalizado)); return; }
if (rotacionou === 0) return;

// Depois da resposta (G2): nada do envio roda antes do 202.
setImmediate(() => {
  void Promise.resolve()
    .then(() => this.email.execute(emailNormalizado, montarEmailConfirmacao({ ... })))
    .then((r) => (r === "throttle" ? this.desfazer(pendente.id, novoHash, antes) : undefined))
    .catch(async (e) => {
      console.warn("[cadastro:reenvio] falha no envio", semDestino(e, emailNormalizado));
      await this.desfazer(pendente.id, novoHash, antes);
    })
    .catch((e) => console.warn("[cadastro:reenvio] falha ao desfazer", semDestino(e, emailNormalizado)));
});
```

`desfazer` = `updateMany({ where: { id, tokenHash: novoHash }, data: { tokenHash: antes.tokenHash, expiraEm:
antes.expiraEm, envios: { decrement: 1 } } })`. O `.then` do throttle e o `.catch` do envio desfazem; o último
`.catch` engole a falha do próprio desfazer.

`shared/infra/email/semDestino.ts`: `semDestino(e: unknown, destino: string): string` => `e instanceof Error ?
`${e.name}: ${e.message}` : String(e)`, com `destino` trocado por `<destino>` via `new RegExp(escapar(destino), "gi")`.
Nunca lê `cause`/propriedades. Aplicado também em `SolicitarRedefinicaoSenhaService.ts:122` e
`AvisarSenhaAlteradaService.ts:58` (hoje passam `e` inteiro).

Docstring do serviço: parágrafo "envio disparado depois da resposta" com o ⚠️ "pôr o `await` de volta reabre o
oráculo — o teste que pega é o do Redis fora em `onboarding.http.spec.ts`" (como em
`SolicitarRedefinicaoSenhaService.ts:106-108`), e o do desfazer.

### 5. Gate (D5) — `apps/api/src/core/limitadoresAnonimos.gate.spec.ts`

- **(a) fonte dos três arquivos, nome a nome:** remove comentários; casa
  `/export const (\w+) = rateLimit\(\{([\s\S]*?)\n\}\);/g`; exige 17 casamentos e que o número de `\brateLimit\(`
  no arquivo seja igual. Para cada um: `trocarSenhaRateLimiter` => pula; nome `XAgregado` => corpo com
  `keyGenerator: chaveDoIp56\b` e `max: <n> \* FATOR_AGREGADO_56`, onde `<n>` é o `max` do `X` e a `windowMs` é a
  mesma (texto igual); demais => `keyGenerator: chaveDoIp\b` (o `\b` recusa o `chaveDoIp56`).
- **(b) varredura de `src/core/**`** (sem `.spec.`): para cada arquivo, número de `\brateLimit\(` = número de
  `export const X = rateLimit({...});`, e cada um tem `keyGenerator` ou `X` em `["rateLimitWebhook",
  "rateLimitWebhookConnect", "rateLimitCobranca"]`.
- **(c) montagem, rota a rota:** percorre `authRoutes.stack`, `onboardingRoutes.stack` e, em `adminRoutes.stack`, as
  camadas antes do `ensureAdmin`. Rota anônima = sem `ensureAuthenticated`/`ensureAuthenticatedSemSessaoEsperada` no
  `route.stack` nem em camada `use` anterior. A lista de anônimas é igual a `["post /auth/login", "post
  /auth/senha/esquecida", "post /auth/senha/redefinir", "post /auth/logout", "post /onboarding/", "post
  /onboarding/confirmar", "post /onboarding/reenviar", "post /admin/login", "post /admin/login/totp", "post
  /admin/totp/ativar", "post /admin/login/recuperacao"]`. Em cada uma (menos `logout`): o limitador de rede esperado
  (por **identidade**) seguido do agregado no índice seguinte; todo handle com `resetKey` é um dos 16 conhecidos.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma consulta nova nem alterada. Rotas anônimas sem tenant (login/cadastro/recuperação); admin com as mesmas 10 rotas e portões. | `core/admin/routes.gate.spec.ts:186-209` (assinaturas e ordem `ensureAdmin`) segue verde; `core/admin/routes.ts:63` (`ipDe`) intocado — D8 |
| Entitlement | Não se aplica: nenhuma rota de módulo muda; o agendamento só troca o caminho do import de `ipAnonimo`. | `modules/agendamento/publicRoutes.gate.spec.ts:250-284` (chave agrupada, par /64+/56, `hashIpAgrupado` no hold) segue verde sem alteração |
| Superfície pública endurecida | Aperta: tetos de rede com o mesmo número, chave /64; agregado /56 (4×) novo; nenhum teto sobe. Reenvio responde `202` igual em todo desfecho, também com Redis fora e no tempo. Logs sem e-mail e sem IP. | D2/D3/D6; gate novo (D5); `ReenviarConfirmacaoService.ts:67` → envio disparado; molde `AvisarSenhaAlteradaService.ts:42-58` |

## Verificação de premissas

| Premissa | Verificação | Resultado |
|---|---|---|
| Os 8 limitadores contam por `req.ip` cru | Nenhum `keyGenerator` em `authRateLimiter.ts:8,38,51`, `onboardingRateLimiter.ts:23,39,48`, `adminRateLimiter.ts:33,47` | ✅ |
| O core não importa de módulo | `ipAnonimo` vai para `shared/` antes; nenhum import `modules/` em `core/` novo | ✅ |
| Os limitadores são `MemoryStore` | `grep "store:"` em `src/**` sem resultado para rate-limit | ✅ |
| `hashIpAgrupado` entra em chave persistente | `publicRoutes.ts:158-159,211` → tetos do hold no Redis | ✅ (por isso D1 congela a saída) |
| O aviso do proxy só sai no gerador padrão | `express-rate-limit@7.5.1` `dist/index.cjs:655-659`; os sem `keyGenerator` que sobram são webhooks/cobrança | ✅ (D4 repõe) |
| `app.get("trust proxy")` é o valor setado | `app.ts:38` `app.set("trust proxy", env.TRUST_PROXY)`; o `express-rate-limit` lê assim (`dist/index.cjs:165-186`) | ✅ |
| Teste HTTP consegue variar o IP | `rateLimitPublico.http.spec.ts:24-34` (`trust proxy` + `X-Forwarded-For`); `pagamento.http.spec.ts:26` (`TRUST_PROXY=true` antes do import) | ✅ |
| Corpo inválido conta no limitador | `skipFailedRequests` é `false` em todos; o limitador roda antes do `parse` | ✅ (o teste HTTP usa corpo vazio ⇒ `400` até estourar ⇒ `429`, sem tocar Prisma) |
| As rotas do admin respondem nos testes | `exigeConfiguracaoAdmin` exige `ADMIN_JWT_SECRET`/`ADMIN_TOTP_KEY`; `segundoFator.http.spec.ts:12,32` usa `env.ADMIN_*` do setup de teste | ✅ (T6 confere; se faltar, o spec define antes do import) |
| Nenhum outro oráculo "Redis fora × e-mail existe" no núcleo | Tabela D7: login/admin sem `HoldStore`; esqueci e aviso já `void`; `/onboarding` mantém a partição `409 × resto` | ✅ |
| Testes atuais zeram os limitadores | `onboarding.http.spec.ts:127-131` e `senha.http.spec.ts:157-162` já zeram `"127.0.0.1"` (a nova chave de rede do `::ffff:127.0.0.1`), mas ninguém zera os **agregados** (26 posts a `/onboarding*` contra 20/h); `segundoFator.http.spec.ts:115,167` só zera `"::ffff:127.0.0.1"` | ⚠️ → T5 ajusta |
| A conexão do `HoldStore` do envio tem prazo | `RedisHoldStore.ts:28-34` (`commandTimeout` 1 s, `socketTimeout` 3 s, core/0025); SMTP 10 s (`transporteEmail.ts:41-43`): um envio disparado não fica pendurado sem fim | ✅ |
| `err.command.args` do ioredis leva o e-mail | `ioredis/built/DataHandler.js:40-43`; chave em `EnviarEmailService.ts:102`; `RedisIndisponivel` guarda em `cause` (`conexaoRedis.ts:53`) | ✅ (D6a) |

## Arquivos por app (criar/alterar)

### api
- `src/shared/http/ipAnonimo.ts` (movido de `modules/agendamento/http/`; + `FATOR_AGREGADO_56`, aviso do proxy)
- `src/shared/http/ipAnonimo.spec.ts` (movido; + referência dos hashes, + aviso do proxy)
- `src/modules/agendamento/http/rateLimitPublico.ts` (import + reexport; comentário do aviso corrigido)
- `src/modules/agendamento/publicRoutes.ts` e `src/modules/agendamento/pagamento.http.spec.ts` (import)
- `src/core/auth/http/authRateLimiter.ts`, `src/core/onboarding/http/onboardingRateLimiter.ts`,
  `src/core/admin/http/adminRateLimiter.ts` (chave + agregados + `reiniciar…ParaTestes`)
- `src/core/auth/routes.ts`, `src/core/onboarding/routes.ts`, `src/core/admin/routes.ts` (montagem)
- `src/core/onboarding/services/ReenviarConfirmacaoService.ts` (rotação condicional, envio depois da resposta, desfazer)
- `src/shared/infra/email/semDestino.ts` + spec (novo); `src/core/auth/services/SolicitarRedefinicaoSenhaService.ts` e
  `AvisarSenhaAlteradaService.ts` (log por `semDestino`)
- `src/core/limitadoresAnonimos.gate.spec.ts` (novo)
- `src/core/limitadoresAnonimos.http.spec.ts` (novo — as 10 rotas reais)
- `src/core/onboarding/onboarding.http.spec.ts` (reenvio com Redis fora/canal falhando/envio pendurado; zerar)
- `src/core/auth/senha.http.spec.ts`, `src/core/admin/segundoFator.http.spec.ts` (zerar pela chave)

### painel / agendar / contracts
Nada.

## Ordem de execução

T1 referência dos hashes (em staging) → T2 mover `ipAnonimo` → T3 aviso do proxy → T4 limitadores + rotas →
T5 testes que zeram → T6 HTTP das 10 rotas → T7a `semDestino` nos três → T7 reenvio → T8 gate → T9 docs/roadmap
(#176/#177 ▶; seção AV com #186–#189) → DoD.

## Riscos / rollback

- Rollback: reverter o merge. Nada persistente muda (limitadores em memória; nenhuma chave de Redis muda de formato —
  E4 trava).
- R1–R4 da spec. O aviso do proxy dispara nos testes que ligam `trust proxy` (ruído de uma linha por arquivo).
