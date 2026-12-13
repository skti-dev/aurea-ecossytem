# invariantes-guard — [0022] CORS por origem e bloqueio do segundo fator inteiro

> Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta (antes da implementação).
> Código lido: `apps/api/src/app.ts`, `env.ts`, `shared/http/routes.ts`, `core/admin/**`,
> `core/auth/http/sessionCookie.ts`, `modules/agendamento/http/cookieConsumidor.ts`,
> `shared/http/middlewares/ensureAuthenticated.ts`, `node_modules/cors/lib/index.js` (cors **2.8.6**),
> `express` 4.22.2, `express-rate-limit` 7.5.1, `vitest.config.ts`, os `.env*` da api (só as linhas de CORS).
> Mandato: falsificar. Nenhum código escrito, nenhum artefato alterado.

## Veredito

| Invariante | Veredito | Motivo |
|-----------|----------|--------|
| 1. Isolamento por tenant (e a exceção do admin) | **GO** | Nada de tenant é lido/escrito; `core/admin/routes.ts` e `routes.gate.spec.ts` ficam sem diff; o contador é por `PlatformAdmin` |
| 2. Entitlement | **GO** (N/A) | Nenhum recurso de módulo tocado |
| 3. Superfície endurecida | **NO-GO** | **A1**: o contador por conta continua contornável por **concorrência**, agora nas três portas, e um acerto em voo **apaga** o bloqueio. Ajustes **A2–A4** também obrigatórios antes do GO |

O lado do CORS (#54) **se sustenta** contra os vetores de leitura pedidos (ver "O que se sustenta").
O NO-GO é do lado do segundo fator (#55) — a propriedade que a spec promete ("na 5ª falha a conta é
bloqueada", critério 11; "o que realmente fecha", D9 da 0008) não vale sob requisições simultâneas.

---

## Achados

### A1 — 🔴 Corrida: a conferência do bloqueio é sobre um retrato velho; N requisições em paralelo = N palpites, e o acerto zera o bloqueio (NO-GO, inv. 3)

**Cenário.** Atacante com a senha (o modelo de ameaça da própria D9):
1. `POST /admin/login` → `desafioToken` (JWT sem estado, **reutilizável** por 5 min —
   `tokenAdmin.ts`, `emitirDesafioAdmin`/`lerDesafioAdmin`, sem marca de uso).
2. Dispara em paralelo, de K IPs (10 por IP no `adminDesafioRateLimiter`), K×10 requisições
   misturadas em `/admin/login/totp` e `/admin/totp/ativar` (esta passa a contar, mas **não** recusa
   conta com TOTP já ativado — confere o código contra o segredo vigente), cada uma com um código de
   6 dígitos diferente.
3. Cada requisição faz `contaDoDesafio` → `findUnique` (`contaDoDesafio.ts:25`) e confere
   `estaBloqueado(admin, agora)` sobre **esse retrato** (`ConcluirLoginAdminService.ts:49`,
   `AtivarTotpAdminService.ts:64`, `UsarCodigoRecuperacaoService.ts:58`). Todas leem
   `bloqueadoAte = null` antes que a 5ª falha grave o bloqueio — todas seguem para
   `conferirCodigoTotp`. O `increment` atômico (`ConcluirLoginAdminService.ts:99-103`) impede
   contagem perdida, mas **não limita quantos palpites são avaliados**: o contador é escrito
   *depois* do palpite, e lido *antes*, sem relação entre os dois.
4. O palpite certo, ainda que avaliado depois do bloqueio gravado, executa o ramo de sucesso, que
   grava `falhasTotp: 0, bloqueadoAte: null` **incondicionalmente**
   (`ConcluirLoginAdminService.ts:68-71`; `AtivarTotpAdminService.ts:90-93`, dentro da transação) e
   devolve a sessão. O bloqueio é desfeito pelo próprio atacante.

**Ordem de grandeza.** Tolerância de ±30 s (`totp.ts`, `epochTolerance: 30`) ⇒ ~3 códigos válidos
em 10⁶. Com 1000 IPs (o código diz "rotacionar IP é barato", `adminRateLimiter.ts`), ~10 000
palpites por rajada ⇒ ~3% por ciclo de 15 min, ~50% em ~6 h. Sem a corrida seriam 5 palpites por
ciclo (1,5·10⁻⁵). O contador vira decorativo exatamente contra quem ele existe para conter.

**Por que é do escopo da 0022.** A falha existe hoje no TOTP, mas a 0022 é a spec que declara o
segundo fator "fechado" e **replica o mesmo padrão** (lê-confere-depois-conta) em mais duas portas;
o critério 12 ("provado por serem a mesma função e o mesmo campo") e o S1–S9 testam só a sequência,
nunca a simultaneidade. A corrida também atravessa rotas — o que o mandato pediu para checar.

**Ajuste (obrigatório).** O direito de **tentar** tem de ser reservado atomicamente **antes** de
conferir o código, no banco, numa única escrita condicional — e o bloqueio conferido nela, não no
retrato:
- `registrarFalhaSegundoFator` vira (ou ganha a irmã) `reservarTentativaSegundoFator(prisma, adminId, agora)`:
  `updateMany({ where: { id, falhasTotp: { lt: MAX_FALHAS_TOTP }, OR: [{ bloqueadoAte: null }, { bloqueadoAte: { lte: agora } }] }, data: { falhasTotp: { increment: 1 } } })`;
  `count === 0` ⇒ `erroBloqueado()` **sem** conferir o código. Assim, no máximo `MAX_FALHAS_TOTP`
  palpites ficam em voo por ciclo, qualquer que seja a concorrência e a rota.
- Falha: se o valor reservado atingiu o teto, grava `bloqueadoAte` (+ zera) e audita `admin.bloqueado`.
- Sucesso: zera o contador **condicionado** a não haver bloqueio vigente gravado por outra
  requisição (`updateMany where { id, OR: [bloqueadoAte null, bloqueadoAte lte agora] }`) — ou,
  mais simples e suficiente com a reserva, aceitar que o sucesso só é possível dentro das 5 vagas.
- Tratar o estado "contador no teto sem `bloqueadoAte`" (reserva feita e processo morto antes de
  gravar o bloqueio): a reserva recusada por `falhasTotp >= MAX` sem bloqueio vigente deve gravar o
  bloqueio, para não travar a conta para sempre.
- A recuperação pode usar a mesma reserva (a spec pede um contador e uma função só).
- Teste novo (S10): N > 5 chamadas concorrentes (`Promise.all`) com o mock simulando o
  `updateMany` condicional ⇒ no máximo 5 chegam a `conferirCodigoTotp`; e um sucesso não grava
  `bloqueadoAte: null` sobre um bloqueio vigente.
- Atualizar critério 11/12 da spec: "no máximo 5 palpites avaliados por ciclo, **inclusive sob
  concorrência**".

---

### A2 — 🟠 A validação do `env.ts` compara strings; não impede configuração contraditória equivalente (ajuste obrigatório)

**Cenário.** `CORS_ORIGINS="…,https://seabratech-admin.exemplo.dev"` (não migrado no `.env` do túnel,
ou alguém seguindo o hábito da 0010) e `CORS_ORIGINS_ADMIN="https://seabratech-admin.exemplo.dev/"`
(barra final), ou `HTTPS://Seabratech-Admin.exemplo.dev`, ou `https://seabratech-admin.exemplo.dev:443`.
O `superRefine` do plano (plan §1) compara strings: **não acusa sobreposição**. O navegador manda
`Origin` canônico (minúsculo, sem barra, sem porta default) — a entrada do admin não casa nada e a
de `CORS_ORIGINS` casa primeiro (`politicaCors`, ramo com `credentials: true`). A api sobe, o admin
funciona, e a origem do admin **continua recebendo credenciais**, que é exatamente o #54.

Também passam hoje: `"null"` (qualquer página produz `Origin: null` — iframe `sandbox`, `data:`,
`file://`; em `CORS_ORIGINS` seria leitura com cookie por **qualquer site**), entradas com caminho
(`https://x.dev/painel`), e lixo sem esquema.

**Evidência.** `env.ts:36-39` (split+trim, nada mais); plan §1 (só "nas duas listas" e `*`);
`cors/lib/index.js:27-29` (comparação `===`).

**Ajuste.** `listaDeOrigens` valida **cada** entrada como origem canônica:
`new URL(o).origin === o` (recusa `null`, `*`, barra final, caminho, maiúscula, porta default) e
esquema `http`/`https`; mensagem dizendo a forma esperada. A sobreposição é então comparada sobre
valores canônicos. Casos em `env.cors.spec.ts`: barra final, maiúscula, `:443`, `null`, caminho.

---

### A3 — 🟠 O resíduo aceito em D1 ("origem do admin só em `CORS_ORIGINS`") tem fechamento barato: invertam o critério 6 (ajuste obrigatório)

**Cenário.** O caso mais provável de erro — origem do admin deixada **só** em `CORS_ORIGINS` (prod
futura, `.env` de outra máquina, rollback mal desfeito) — passa em silêncio: o `superRefine` não vê
sobreposição, o admin funciona pelo ramo com credenciais, e o #54 não existe naquele ambiente. A
spec aceita isso (D1, "Resíduo de configuração") apoiada em documentação.

**Evidência.** spec D1 §Resíduo; critério 6 ("`/admin/*` vindo de origem do painel: continua com
credenciais"); plan §2 (`CORS_ORIGINS` testado **antes** do ramo admin, sem olhar caminho).

**Ajuste.** Em `/admin` e `/admin/*`, **só** `CORS_ORIGINS_ADMIN` recebe CORS; origem de
`CORS_ORIGINS` ali é "desconhecida". O painel e o agendar não chamam `/admin` (premissa do próprio
plano), então nada legítimo quebra — e a origem do admin mal colocada passa a **quebrar o login do
admin** (CORS no `/admin/login`), forçando a correção para `CORS_ORIGINS_ADMIN`, onde o A2 impede
que ela fique também na outra lista. O resíduo deixa de ser silencioso. Ajustar critério 6, C-teste
correspondente e a frase da spec ("regra sem ameaça" — a ameaça é a configuração).

---

### A4 — 🟡 `Vary: Origin` some das respostas sem CORS (ajuste obrigatório, pequeno)

**Cenário.** Hoje, com `origin: <array>`, o `cors` emite `Vary: Origin` em **toda** resposta, mesmo
para origem recusada (`cors/lib/index.js:57-67`). Com o delegate do plano, origem ausente/recusada
devolve `{ origin: false }` ⇒ o wrapper chama `next()` sem header nenhum (`index.js:208-229`).
Resposta de `/auth/me` sem `Origin` (ou de origem estranha) sai **sem** `Vary`, enquanto a mesma URL
para o painel sai com ACAO+ACAC+`Vary`. Um cache compartilhado (CDN do túnel, proxy corporativo)
pode guardar a variante sem CORS e servi-la ao painel (quebra) — ou o contrário. Não há vazamento
de leitura (ACAO de outra origem é recusado pelo navegador), mas o critério 8 da spec promete o
`Vary` e o plano só o garante no ramo permitido.

**Ajuste.** `corsPorOrigem` faz `vary(res, "Origin")` (ou `res.vary("Origin")`) **sempre**, antes
de delegar; C-teste: `Vary` contém `Origin` também em C5/C6/C7.

---

### A5 — 🟡 A mitigação de CSRF citada em "Riscos" está errada (doc; não bloqueia)

A spec diz que requisição simples com cookie é "mitigada" porque "mutação exige
`application/json`" e "o painel manda `X-Sessao-Esperada`". Falso para o painel:
- `exigeJson` existe só no agendamento público (`modules/agendamento/http/exigeJson.ts`); nas rotas
  privadas o `express.json()` deixa `req.body = {}` para `text/plain`.
- `X-Sessao-Esperada` **ausente passa** (`ensureAuthenticated.ts:140-146`, "Só `undefined` é
  ausência, e ausência passa").
- Há mutações sem corpo: `POST /modules/agendamento/reservas/:reservaId/cancelar`
  (`modules/agendamento/routes.ts:426`), `POST …/pagamentos/sessoes/:id/reembolso-manual`
  (`:360-364`, `z.object({}).strict()` aceita `{}`), `POST /auth/logout` (`core/auth/routes.ts:144`).
  Um `<form>`/`fetch` `text/plain` de **qualquer origem do mesmo site** (`*.exemplo.dev`, inclusive a
  do admin — `SameSite=Lax` em `sessionCookie.ts`) executa a escrita; não lê a resposta.

Não é leitura nem é introduzido pela 0022 (é pré-existente e de **qualquer** subdomínio do site), e
a spec o declarou fora de escopo — por isso não entra no veredito. **Ajuste:** corrigir o texto de
Riscos (a mitigação real hoje é só "o atacante precisa do id"), manter a regra 2 do
`apps/admin/CLAUDE.md` com força de regra (não só "defesa em profundidade") e abrir item no roadmap
(CSRF: exigir `application/json` ou o header customizado em toda mutação privada).

---

### A6 — ⚪ Resíduo de 24 h do cache de preflight (registrar)

`maxAge: 86400` vale também para o que já foi cacheado **antes** do deploy: um preflight
credenciado que a origem do admin tenha obtido para uma URL não-`/admin` continua no cache do
navegador (Firefox até 24 h; Chromium limita a 2 h) e uma requisição não-simples com cookie sai
sem novo preflight. A **leitura** continua barrada (a resposta real não traz ACAO/ACAC), e só
existe entrada no cache se algo na origem do admin já fez essa chamada — ou seja, comprometimento
anterior. Registrar em Riscos/rollback; nenhum código.

---

## O que se sustenta (tentativas de falsificar que falharam)

**(a) Origem do admin lendo resposta com cookie do lojista/consumidor — não, após o plano (dado A2/A3).**
- **Credenciais:** `configureCredentials` só emite ACAC com `=== true` (`cors/lib/index.js:84-92`);
  `credentials: false` ⇒ sem ACAC ⇒ o navegador recusa a leitura de toda resposta credenciada.
- **Origem recusada:** `{ origin: false }` ⇒ `next()` sem headers (`index.js:212-229`); não cai no
  ramo `!options.origin ⇒ '*'` (`index.js:41-46`) porque o wrapper desvia antes. ⚠️ Manter: o
  delegate nunca pode devolver objeto **sem** `origin` e `cors(...)` direto — o `assign` com
  `defaults` (`origin: '*'`) só é neutralizado porque `origin: false` sobrescreve.
- **Preflight cache:** a chave do cache é origem+URL+modo de credenciais; preflight do painel não
  serve à origem do admin. `maxAge` igual nos dois ramos não muda isso (resíduo em A6).
- **Caixa (`/ADMIN/...`):** o Express casa `/admin` sem caixa, `ehRotaAdmin` com caixa ⇒ só falha
  fechada (sem CORS). O inverso (ehRotaAdmin verdadeiro e o Express rotear para fora de
  `adminRoutes`) não existe: `^/admin(/|$)` com caixa ⊂ o regex do `routes.use("/admin")`.
- **`/admin/../auth/me`, `%2e%2e`:** o navegador normaliza segmentos de ponto (inclusive `%2e`)
  antes de enviar; se chegar cru (cliente não-navegador, sem CORS de qualquer jeito), o Express
  roteia para `adminRoutes` (prefixo literal) e cai no `ensureAdmin` ⇒ 401 — nunca no `/auth/me`.
  `/admin%2F..%2Fauth/me` não casa nem `ehRotaAdmin` nem o roteador.
- **`req.path` vs `originalUrl`:** `app.use(corsPorOrigem)` sem prefixo ⇒ `req.path` é o caminho
  completo sem query (`parseurl`), o mesmo que o roteador usa para casar. Query string não
  interfere.
- **Dentro de `/admin`, nada lê cookie:** `ensureAdmin.ts:17-23,50` (só `Authorization`), e o
  bearer não é anexado pelo navegador.
- **Cookie do consumidor:** `path=/modules/agendamento/public/<slug>` (`cookieConsumidor.ts`) — fora
  de `/admin`, então a origem do admin não recebe CORS onde ele viaja.
- **`Origin: null`, barra final, porta default:** só viram problema por configuração — fechado
  pelo A2.

**(b) Contador — o que vale além do A1.**
- **Terceiro sem senha não bloqueia a conta:** as três rotas exigem `desafioToken` assinado com
  `ADMIN_JWT_SECRET`, emitido só após `bcrypt.compare` (`AutenticarAdminService`). O DoS de bloqueio
  exige a senha — e quem tem a senha já é o adversário da D9 (pode manter a conta travada em ciclos
  de 15 min; pré-existente, registrado).
- **Sucesso de uma rota zerando falhas de outra:** só com fator válido (TOTP vigente ou código de
  recuperação). Quem só tem a senha de conta **já ativada** recebe `desafio: "totp"` sem segredo, não
  consegue sucesso em rota alguma. Em conta **não ativada**, a senha já entrega o segredo
  (`totp_cadastro`) por desenho da 0008 — não é exploração do contador. (Exceção: o A1, onde o
  sucesso vem de palpite em voo.)
- **Ramos que lançam antes de contar:** `!totpSecretCifrado` (ativação) e
  `!totpAtivadoEm || !totpSecretCifrado` (login) independem do código ⇒ não são oráculo; zod
  (`^\d{6}$`, `min(16)`) recusa forma, não palpite; erro de `decifrar` independe do código.
- **Falha dentro da transação revertida:** o plano devolve booleano da transação e conta **fora**
  (plan §3), o que resolve; e evita contar erro de banco como palpite. Garantir no S4 que o
  `increment` é no cliente raiz e **depois** do `$transaction` resolvido.

**(c) Rate-limit por IP — inalterado.** `adminDesafioRateLimiter` (`adminRateLimiter.ts:47`, 10/15
min) segue como instância única nas três rotas (`core/admin/routes.ts`, linhas das três `post`);
o plano não toca o arquivo. Preflight não consome balde (limitador é por rota `POST`; o `cors`
encerra o `OPTIONS` permitido antes). O S8 trava o compartilhamento.

**(d) Validação do env.** Fecha `*` e sobreposição literal; **não** fecha equivalências nem `null`
(A2), nem a origem do admin só em `CORS_ORIGINS` (A3). O `vitest.config.ts` fixando as listas
funciona: `dotenv` não sobrescreve variável já presente.

**Inv. 1 — exceção do admin.** O plano não toca `core/admin/routes.ts`; `shared/http/routes.ts:53`
só troca o literal por `PREFIXO_ADMIN` (o `routes.gate.spec.ts` lê `adminRoutes.stack`, não o
ponto de montagem). Nenhuma leitura nova, nenhuma rota nova. Os ajustes A1–A4 também não tocam a
lista fechada.

## Para virar GO

1. **A1** — reserva atômica da tentativa antes de conferir o código (três rotas, uma função), sucesso
   que não desfaz bloqueio vigente, teste de concorrência (S10), critérios 11/12 reescritos.
2. **A2** — origens canônicas validadas no `env.ts` (recusa `null`, barra, caminho, caixa, porta default).
3. **A3** — `/admin/*` só com CORS para `CORS_ORIGINS_ADMIN`; critério 6 invertido.
4. **A4** — `Vary: Origin` incondicional.
5. **A5/A6** — texto de Riscos corrigido e item de CSRF no roadmap.

---

# Rodada 2 (2026-10-05)

> Alvo: `spec.md` (D2b, D3, D4, D8, critérios 1–16), `plan.md` (§1–§3, testes C1–C9 / S1–S14),
> `tasks.md` (T1–T12), reescritos sobre A1–A6 e CR1–CR8. Mesmo mandato: falsificar. Artefatos não
> alterados.

## Veredito — rodada 2

| Invariante | Veredito | Motivo |
|-----------|----------|--------|
| 1. Isolamento por tenant (exceção do admin) | **GO** | Nada mudou: `core/admin/routes.ts` e `routes.gate.spec.ts` sem diff, contador por `PlatformAdmin` |
| 2. Entitlement | **GO** (N/A) | — |
| 3. Superfície endurecida | **GO com ajustes** | A1 fechado pela reserva (D8); A2–A6 incorporados. Sobram R2-1 (caixa do `/admin` diverge do Express e devolve credenciais a `CORS_ORIGINS` em rota servida pelo `adminRoutes`) e R2-2 (confirmar que o `updateMany` vira **um** `UPDATE … WHERE`). Nenhum dos dois produz vazamento hoje, por isso não é NO-GO |

## (1) A reserva fecha a corrida do A1? — **sim**, com uma verificação

Tentativas de furar, e por que falham:

- **Concorrência pura.** `UPDATE … SET falhasTotp = falhasTotp + 1 WHERE id = $1 AND falhasTotp < 5
  AND (bloqueadoAte IS NULL OR bloqueadoAte <= $agora)`: sob READ COMMITTED, a segunda transação
  espera a trava da linha e **reavalia o `WHERE` sobre a versão nova** (EvalPlanQual). No máximo 5
  reservas passam entre dois zeramentos, qualquer que seja o número de IPs ou a mistura de rotas.
  O palpite só é avaliado depois de `count === 1` (plan §3, ordem "estado → reserva → conferência";
  critério 10 exige não decifrar nem tocar em `codigoRecuperacaoAdmin` quando negada). Não existe
  outro ponto que confira código: `conferirCodigoTotp` só é chamado em
  `ConcluirLoginAdminService.ts:61` e `AtivarTotpAdminService.ts:75`; o `deleteMany` de
  recuperação só em `UsarCodigoRecuperacaoService.ts:65` — todos cobertos pela T8.
- **Bloqueio expirado.** O bloqueio grava `falhasTotp: 0`; enquanto vigente nenhuma reserva
  incrementa; o sucesso também zera. Ao expirar, o contador está em 0 — sem estado preso e sem
  "crédito" acumulado. Um `agora` velho (requisição lenta) só torna a condição **mais** estrita.
- **Reserva órfã.** `falhasTotp = 5`, `bloqueadoAte = null` ⇒ a próxima reserva tem `count = 0` e
  `aplicarBloqueioNoTeto` (condicional: `gte 5` e sem bloqueio vigente) bloqueia e audita uma vez
  (S11). Observação, não furo: numa rajada normal esse ramo dispara já com 5 reservas **em voo**
  (ainda não órfãs) — o bloqueio sai mais cedo, o que é conservador; as 5 em voo, ao errarem,
  chamam `aplicarBloqueioNoTeto` com o contador já zerado ⇒ no-op (auditoria uma vez só).
- **Sucesso zerando um bloqueio aplicado pelas outras reservas.** Só ocorre com o fator **certo**
  avaliado dentro das 5 vagas — o atacante já teria vencido o teto de 5 palpites, que é a garantia
  da D9. O caso "o admin legítimo entra e devolve 5 vagas a quem tem a senha" é inerente a
  "tentativas **seguidas**" e pré-existente; não é exploração. Aceito (plan §3).
- **Checagens de estado antes da reserva.** `!totpAtivadoEm || !totpSecretCifrado` (login) e
  `!totpSecretCifrado` (ativação) independem do código ⇒ não são oráculo; `hashToken(codigo)` antes
  da reserva na recuperação não responde nada. `estaBloqueado` sobre o retrato é só atalho; a
  garantia é a reserva. Ativação em conta já ativada reserva (S3, CR8). ✅
- **Erro de banco depois da reserva.** Gasta uma vaga sem registrar falha — conservador. ✅
- **DoS por terceiro.** Continua exigindo `desafioToken` ⇒ senha. ✅

**R2-2 🟡 — confirmar o SQL do `updateMany` (verificação na T7).** A garantia inteira depende de a
condição (`falhasTotp < 5`, `bloqueadoAte`) estar no `WHERE` do **mesmo** `UPDATE`. Se o Prisma
(`@prisma/client ^5.20`) emitisse "`SELECT` dos ids ⇒ `UPDATE … WHERE id IN (…)`" sem repetir o
filtro, a reavaliação sob trava sumiria e a corrida voltaria. Para filtro só de escalares o Prisma 5
emite um `UPDATE … WHERE` único, mas isso é premissa **não verificada** (a tabela de premissas diz só
"Prisma suporta"). **Ajuste:** na T7, ligar `log: ["query"]` uma vez contra o Postgres local e
anotar no plano o SQL observado; se não for um único `UPDATE` com o filtro, usar `$executeRaw` com
`UPDATE … WHERE … RETURNING`. O S10 com mock prova a lógica, não isto (o próprio plano admite).

**R2-3 ⚪ — critério 14 × S10.** O critério fala em **20** palpites concorrentes; o S10 usa **10** (o
teto do rate-limit por IP). Alinhar um ao outro. Sem efeito de segurança.

## (2) `/admin` exclusivo, `Vary` sempre, `204` no preflight recusado

- **`204` no preflight recusado (CR1).** Conferido em `cors/lib/index.js`: preflight **permitido** é
  encerrado pelo próprio `cors` (`preflightContinue: false`, linhas 173-181) e nunca chama o `next`;
  permitido não-OPTIONS chama `next()` (188); recusado chama `next()` sem headers (219-221). O ramo
  `OPTIONS` do wrapper só pega recusado e responde sem ACAO/ACAC — como hoje (com `origin: <array>`
  o recusado também saía em 204 sem ACAO). Também captura `OPTIONS` sem `Origin`: 204 em vez do
  `Allow` automático do Express — inócuo. Não abre nada. ✅
- **`Vary: Origin` sempre.** Sem furo. ⚠️ O pacote `vary` **não** é resolvível a partir de
  `apps/api` (`apps/api/node_modules/vary` não existe — pnpm estrito). **Ajuste:** usar
  `res.vary("Origin")` como primeira opção (o plano já prevê como fallback).
- **`/admin` exclusivo de `CORS_ORIGINS_ADMIN` (D2b).** Fecha o resíduo do A3: origem do admin
  esquecida em `CORS_ORIGINS` quebra o login do admin. Painel/agendar não chamam `/admin`. ✅

**R2-1 🟡 — `ehRotaAdmin` com caixa diverge do roteador e devolve credenciais em `/ADMIN/*`.**
O Express casa `routes.use("/admin")` **sem** caixa (`path-to-regexp`, `sensitive: false`), então
`/ADMIN/login` e `/Admin/tenants` são servidos pelo `adminRoutes`. O plano (§2, nota de `/ADMIN`)
deixa `/ADMIN/*` cair na regra geral: origem de `CORS_ORIGINS` recebe ACAO + **ACAC `true`** numa
rota do admin. Isso contradiz D2b/critério 6 ("`/admin` exclusivo") por uma troca de caixa, e a
justificativa ("`/admin` não lê cookie") é verdadeira mas é a garantia "por ausência" que a 0022
veio trocar por política. Cenário: XSS no painel faz
`fetch(api + "/ADMIN/login", { credentials: "include", … })` e **lê** a resposta — sem ganho hoje
(precisa da senha do admin; o bearer não existe no painel), por isso não é NO-GO. **Ajuste:**
`ehRotaAdmin` compara em minúsculas (`caminho.toLowerCase()`), espelhando o roteador; C8 passa a
afirmar `/ADMIN/login` ⇒ CORS **do admin** (sem ACAC) para a origem do admin e **nenhum** CORS para a
do painel. (Encodings — `/%61dmin`, `/admin%2F…`, `//admin` — não casam nem o roteador nem o
`ehRotaAdmin`; o navegador normaliza `..`/`%2e`. Conferido.)

## (3) Validação canônica do env — **fecha**

`new URL(o).origin === o` conferido no Node desta máquina: recusa `HTTP://x.dev`,
`https://x.dev:443`, `http://x.dev:80`, `https://x.dev/`, `?a`, `#a` e credenciais na URL; `null` e
`*` lançam; `file:`/`data:`/`chrome-extension:` têm origem `"null"` ⇒ recusados; IDN exige punycode
(falha fechada). A sobreposição passa a ser comparada sobre valores canônicos ⇒ A2 fechado. ✅

- ⚪ Aceita `ftp://x.dev` e `ws://x.dev` (origem tupla, `=== o`). Inócuo — o navegador nunca manda
  `Origin` com esses esquemas —, mas restringir a `http:`/`https:` custa uma linha. Opcional.
- ⚪ Resíduo restante: uma origem do admin **que ninguém usa** (ex.: a do túnel, com o admin testado
  só local) esquecida em `CORS_ORIGINS` mantém credenciais fora de `/admin` sem nada quebrar — o
  "falhar alto" do D2b só aparece quando aquela origem tenta logar. Mitigado pela migração explícita
  de `.env.dev`/`.env` (T6). Registrar em Riscos.

## Para fechar a rodada 2

1. **R2-1** — `ehRotaAdmin` sem caixa + C8 ajustado.
2. **R2-2** — SQL do `updateMany` conferido e anotado na T7 (ou `$executeRaw`).
3. `res.vary("Origin")` como primeira opção; R2-3 (critério 14 × S10) alinhado.
4. Opcionais: esquema `http`/`https` no env; resíduo da origem não usada em Riscos.

Nenhum destes exige nova rodada do guard: são ajustes locais, verificáveis na implementação.
