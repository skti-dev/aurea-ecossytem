# Plano — [0023] Acesso do consumidor por código e dados lembrados

## Design técnico

### D1 — Três modelos, todos com `tenantId`

```prisma
/// Consumidor-final identificado NUM estabelecimento (0023, P1). Um por (tenant, e-mail).
/// Só nasce quando um código é confirmado (C11). Sem FK para Tenant, como os demais
/// modelos do módulo (Reserva, Servico…).
model Consumidor {
  id       String   @id @default(uuid())
  tenantId String
  email    String   // normalizado (trim + minúsculas) pelo contrato
  /// Lembrados da última reserva confirmada COM sessão (D12). Já validados pelo
  /// `ConfirmarReservaInput` (nomeExibivel, E.164) na escrita da reserva.
  nome     String?
  telefone String?
  criadoEm DateTime @default(now())

  sessoes SessaoConsumidor[]

  @@unique([tenantId, email])
  @@map("agendamento_consumidores")
}

/// Código de acesso vivo de um (tenant, e-mail). Um por par: pedir de novo SOBRESCREVE.
/// Chaveado pelo e-mail, e não pelo Consumidor, porque o cadastro ainda pode não existir.
model CodigoAcessoConsumidor {
  id            String   @id @default(uuid())
  tenantId      String
  email         String
  codigoHash    String   // HMAC-SHA256 do código (D3); o código em claro só existe no e-mail
  expiraEm      DateTime
  tentativas    Int      @default(0)
  ultimoEnvioEm DateTime @default(now())

  @@unique([tenantId, email])
  @@index([expiraEm])
  @@map("agendamento_codigos_acesso")
}

/// Sessão do consumidor (P4). Opaca, guardada no servidor: sair revoga de verdade.
model SessaoConsumidor {
  id           String   @id @default(uuid())
  tenantId     String
  consumidorId String
  tokenHash    String   @unique // SHA-256 de `gerarToken()` (256 bits), shared/infra/tokens
  expiraEm     DateTime
  renovadaEm   DateTime @default(now())
  criadoEm     DateTime @default(now())

  consumidor Consumidor @relation(fields: [consumidorId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([consumidorId])
  @@index([expiraEm])
  @@map("agendamento_sessoes_consumidor")
}
```

Migration aditiva (`agendamento_acesso_consumidor`), sem backfill. A `Reserva` **não** ganha
`consumidorId`: pelo P3, o vínculo é o e-mail (0024).

### D2 — Pedir o código: rota responde antes, serviço roda depois

**A rota responde `202 {}` logo depois do zod** e dispara o serviço sem aguardar:

```ts
const input = SolicitarCodigoInput.parse(req.body);
void container.resolve(SolicitarCodigoConsumidorService)
  .execute({ tenantId: req.tenant!.id, email: input.email })
  .catch((e) => console.warn("[consumidor:codigo] falha", (e as Error).message)); // sem destino
res.status(202).json({});
```

É a correção do S3 do `invariantes-guard` e do A2 da crítica. Com `await`, três coisas vazavam: o
tempo (a saída do intervalo de 60 s é uma leitura, o caminho completo é Redis + upsert), o Redis
fora do ar (`incrementarPorIp` lança, `RedisHoldStore.ts:39-44`, e só quem passa do passo 2 veria
`500`) e um `P2002` esporádico do upsert concorrente. Com o serviço fora da resposta, **nenhum**
desfecho do serviço chega ao cliente (C2, C3). O custo é que um erro de infraestrutura só aparece
no log: aceito, é o mesmo trade-off do envio na 0007, estendido ao resto do serviço.

⚠️ Um `await` aqui reabre os três oráculos com a suíte verde. O teste que pega é o do T-A10 com o
serviço preso numa promessa pendente e a rota já respondida.

**Limite em voo (N3 da 2ª passada).** Sem `await`, cada `202` custa quase nada a quem ataca e deixa
no servidor uma promessa e uma fila no pool do Prisma. Por isso a rota passa por um semáforo **em
processo** (`semaforo.ts`, máx. `MAX_CODIGOS_EM_VOO` = 20): cheio, o pedido é **descartado em
silêncio** (log sem destino) e a rota responde o mesmo `202`. Nenhuma chamada ao Prisma acontece
para o descartado. O slot é liberado no `finally`. Para que um SMTP lento não prenda slots, o
timeout é **do transporte**, não um `Promise.race` (que soltaria o slot e deixaria o envio correndo
por até 10 min, o default do nodemailer): `shared/infra/email/transporteEmail.ts` põe 10 s nos
dois transportes: no SES (produção), `requestHandler: { requestTimeout: 10_000, connectionTimeout:
10_000 }` do `SESv2Client` (o SDK não usa socket SMTP); no ethereal (dev), `connectionTimeout`,
`greetingTimeout` e `socketTimeout`. Vale para todo e-mail da api, o que é desejável.

**Descarte visível:** cada descarte incrementa um contador em memória e um log
`[consumidor:codigo:descartado] emVoo=20 total=<n>` (sem destino), para que a operação veja quando
o semáforo está cheio. Se isso aparecer na prática, o próximo passo é reservar vagas para
conhecidos (roadmap).

`SolicitarCodigoConsumidorService.execute({ tenantId, email })`, na ordem (o que é barato e barra
vem primeiro, a escrita por último):

1. Linha existente de `(tenantId, email)` com `ultimoEnvioEm` a menos de `SEGUNDOS_ENTRE_CODIGOS`
   (60) → sai (C4).
2. `conhecido` = existe `Consumidor` em `(tenantId, email)`.
3. **Tetos globais em dois baldes** (C6, N1 da 2ª passada): conhecido →
   `consumidor:codigo:global:conhecidos` (`CONSUMIDOR_CODIGO_CONHECIDOS_LIMITE`, env, 5000/h); novo →
   `consumidor:codigo:global:novos` (`CONSUMIDOR_CODIGO_GLOBAL_LIMITE`, env, 1000/h). Acima → sai.
   Quem esgota o balde dos novos com endereços aleatórios não tira o acesso de quem já é cliente.
4. **Teto do tenant, só para novos** (C6): `consumidor:codigo:tenant:<tenantId>`
   (`NOTIF_TENANT_LIMITE`, 200/h). Conhecidos não gastam nem são barrados por ele (S1). A isenção não
   vira oráculo porque nada do serviço chega à resposta.
5. Limpeza oportunista **do tenant**: `deleteMany({ where: { tenantId, expiraEm: { lt: agora } } })`
   (I-1). Depois dos tetos: requisição barrada não escreve.
6. `codigo = gerarCodigo()` (D3).
7. `upsert` em `(tenantId, email)`: `codigoHash`, `expiraEm = agora + 10 min`, `tentativas = 0`,
   `ultimoEnvioEm = agora`. Sobrescrever mata o código anterior (C4). Zerar `tentativas` é seguro
   porque o teto que segura a adivinhação entre códigos é o do D4, por e-mail, no Redis.
8. `this.email.execute(email, montarEmailCodigoAcesso({ codigo }), ORCAMENTO_CODIGO)` (timeout no transporte).

**Por que existe o balde dos conhecidos:** com um domínio catch-all, um atacante pode virar
consumidor de milhares de endereços próprios (cada um pelo balde dos novos) e depois pedir códigos
como "conhecido". O balde próprio e o orçamento por destino (3/h, D2b) seguram isso: para esgotar
5000/h ele precisa de mais de 1.600 cadastros confirmados, criados a no máximo 1000/h.

### D2b — Orçamento próprio de envio (S2)

`EnviarEmailService.execute` ganha um terceiro parâmetro **opcional**
`orcamento?: { prefixo: string; limite: number }`. Sem ele, o comportamento é o de hoje (prefixo
`email:core:destino:`, `NOTIF_DESTINO_LIMITE`), então os chamadores do core não mudam. O código do
consumidor usa `{ prefixo: "email:consumidor:destino:", limite: env.CONSUMIDOR_CODIGO_DESTINO_LIMITE }`
(env, default 3), na mesma janela.

Motivo: com o orçamento compartilhado, pedir 5 códigos por hora para `dono@loja.com` (em 5
estabelecimentos, porque o intervalo de 60 s é por tenant) calava a redefinição de senha e o
onboarding do dono, sem conta e indefinidamente. Agora o pior caso por vítima é 5 (core) + 3
(código) e-mails por hora, e um orçamento não esvazia o outro. O cabeçalho do `EnviarEmailService`
("mesmas envs de propósito") ganha a exceção escrita.

### D2c — Contadores atômicos no Redis (N2 da 2ª passada)

Em `RedisHoldStore.incrementarPorIp`, o `INCRBY` e o `PEXPIRE` são dois comandos: uma queda de
conexão entre eles deixa a chave **sem prazo**. Nos contadores desta spec isso vira bloqueio
permanente e silencioso (o balde dos novos travado para sempre, ou uma vítima sem entrar nunca
mais). Correção em `shared/infra/contadores/RedisHoldStore.ts`, valendo para **todos** os chamadores
(holds por IP, e-mail do core, notificações), num `EVAL` só:

```lua
local n = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return n
```

`PTTL < 0` cobre a chave nova e **conserta** chaves antigas que tenham ficado sem prazo. A janela
fixa não muda: quem já tem prazo não é renovado.

`HoldStore` ganha `devolver(chave): Promise<void>`:

```lua
local v = tonumber(redis.call('GET', KEYS[1]) or '0')
if v > 0 then redis.call('DECR', KEYS[1]) end
```

O `HoldStoreMemoria` ganha as duas semânticas (piso zero, sem criar chave).

### D3 — O código em repouso: HMAC, não SHA-256 puro

Um código de 6 dígitos tem só 10⁶ valores: o SHA-256 dele se inverte em milissegundos a partir de
um dump. Por isso `codigoHash = HMAC-SHA256(chave, "<tenantId>:<email>:<codigo>")`. A chave é
**derivada** do `JWT_SECRET` por HKDF, uma vez na carga do módulo:
`Buffer.from(hkdfSync("sha256", env.JWT_SECRET, "", "aurea:consumidor:codigo", 32))` (o
`hkdfSync` devolve `ArrayBuffer`). Não precisa de env nova e fica separada da assinatura dos JWTs.
Girar o `JWT_SECRET` só invalida os códigos em voo (10 min). `codigoConfere` confere o tamanho antes
do `timingSafeEqual` (que lança com tamanhos diferentes). `gerarCodigo` = `randomInt(0, 1_000_000)`
com zeros à esquerda. Fica em `modules/agendamento/services/consumidor/codigoAcesso.ts`.

### D4 — Entrar: `EntrarConsumidorService`

`execute({ tenantId, email, codigo })` → `{ token, consumidor: { email } }` ou `AppError(400,
"CODIGO_INVALIDO", "Código inválido ou expirado. Peça um novo.")`, **sempre o mesmo** (C9). A rota
devolve **só** `{ consumidor }` no corpo; o `token` vai só para o cookie.

1. **Reserva de tentativa por e-mail, entre estabelecimentos** (C10):
   `n = incrementarPorIp("consumidor:entrar:<email>", 24 h)`. `n > MAX_ENTRADAS_POR_EMAIL_DIA` (10)
   → `CODIGO_INVALIDO`. O `INCR` atômico **antes** de olhar o código segura requisições
   simultâneas. Na entrada certa, a tentativa é **devolvida só depois do commit** da transação do
   passo 5 (quando a deleção condicional apagou uma linha), por `HoldStore.devolver(chave)` (D2c):
   decremento com **piso zero** que **não cria** chave. Sem crédito se a chave expirou, e N entradas
   simultâneas com o mesmo código geram uma devolução só, porque só uma transação passa. Falha do
   Redis na devolução só loga (a entrada não vira `500`). Só as erradas ficam contando (A5 do
   agendar).
2. `findUnique({ tenantId_email })`. Sem linha, ou vencida → `CODIGO_INVALIDO`.
3. **Reserva de tentativa no código**, também antes de comparar (A1 da crítica):
   `updateMany({ where: { id, tenantId, tentativas: { lt: MAX_TENTATIVAS_CODIGO } }, data: { tentativas: { increment: 1 } } })`.
   `count === 0` → `CODIGO_INVALIDO` (esgotado). Assim, N palpites simultâneos consomem N
   tentativas antes de qualquer comparação, e o sexto nem compara.
4. `codigoConfere` falso → `deleteMany({ where: { id, tenantId, tentativas: { gte: MAX_TENTATIVAS_CODIGO } } })`
   (só apaga se esgotou; sem ler o valor de volta). → `CODIGO_INVALIDO`.
5. Código certo → **uma** `$transaction` interativa:
   - `deleteMany({ where: { id, tenantId, codigoHash } })`; `count === 0` → `CODIGO_INVALIDO` (uso
     único sob corrida, C8; o desenho do `RedefinirSenhaService`);
   - `consumidor.upsert({ where: { tenantId_email }, … })` (C7, C11). A corrida no upsert fica
     serializada pela deleção condicional da linha do código: só uma transação passa dela;
   - `sessaoConsumidor.create({ tenantId, consumidorId, tokenHash: hashToken(token), expiraEm: agora + 30 d })`.
6. Limpeza oportunista das sessões vencidas **do tenant**.

Redis fora do ar: o passo 1 lança e a rota responde `500` **para todo mundo**, com ou sem código.
É fail-closed de propósito: sem o teto por e-mail não se confere código. A resposta continua
uniforme, porque o passo 1 vem antes de qualquer leitura por endereço.

O token da sessão é `gerarToken()` (`shared/infra/tokens/tokenOpaco.ts`, 256 bits): em claro só no
cookie. **Não** é o `TokenOpaco` do contrato (32 caracteres): este tem 43 e nunca aparece em URL.

### D5 — O cookie do consumidor

`modules/agendamento/http/cookieConsumidor.ts`:

```ts
export const COOKIE_CONSUMIDOR = "aurea.consumidor";
function opcoes(slug: string): CookieOptions {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: "lax",
           path: `/modules/agendamento/public/${slug}` };
}
setCookieConsumidor(res, req.tenant.slug, token)   // maxAge = DIAS_SESSAO_CONSUMIDOR
clearCookieConsumidor(res, req.tenant.slug)
```

- **Nome próprio**, diferente de `aurea.token`: o `ensureAuthenticated` nunca o lê (C12).
- **`path` por slug**, sempre do `req.tenant.slug` (o canônico do banco), **nunca** de
  `req.params` (I-2). O navegador só o manda para as rotas daquele estabelecimento; pela RFC 6265
  §5.1.4, `…/public/ana` não casa `…/public/ana-maria`. O slug não muda
  (`AlterarNomeEstabelecimentoService.ts:22`) e é `[a-z0-9-]`. É defesa em profundidade; a barreira
  é o D6.
- `SameSite=Lax` + host-only na api: vale porque `agendar` e api ficam no mesmo site (R1). O
  `Path` supõe que a api é servida na raiz do host (hoje: `VITE_API_URL` sem prefixo, túnel mapeia
  o host inteiro). Um proxy com prefixo (`/api`) quebraria o cookie: vai para o checklist de deploy.

### D6 — `comSessaoConsumidor` e `req.consumidor`

Middleware **nomeado** (`function comSessaoConsumidor`, o gate lê `m.name`) em
`modules/agendamento/http/comSessaoConsumidor.ts`, **por rota**, sempre depois do `withTenant` do
router:

- Sem cookie → `next()` (anônimo).
- `findUnique({ tokenHash: hashToken(cookie) }, include consumidor)`. Vencida, ausente,
  **`sessao.tenantId !== req.tenant.id`** ou **`sessao.consumidor.tenantId !== req.tenant.id`**
  (I-3) → `next()` como anônimo, sem erro (C13).
- Válida → `req.consumidor = { id, email, sessaoId }`.
- **Renovação** (C14), só quando a opção `renovar` está ligada (todas as rotas menos `sair`): se
  `renovadaEm` tem mais de 24 h, `updateMany({ where: { id, tenantId }, data: { expiraEm: agora + 30 d, renovadaEm: agora } })`
  + `setCookieConsumidor` de novo. Uma escrita por dia por sessão, não uma por requisição.

`shared/types/express.d.ts` ganha `consumidor?: { id: string; email: string; sessaoId: string }`,
com o mesmo aviso do `admin`: **campo próprio, nunca `req.user`**, porque o `withTenant` troca de
fonte (slug → usuário) quando `req.user` existe.

Rotas com sessão: `GET /consumidor/sessao`, `POST /consumidor/sair` e
`POST /reservas/:reservaId/confirmar`. Nenhuma outra.

### D7 — Rotas (em `publicRoutes.ts`)

```ts
post("/consumidor/codigo", exigeJson, rateLimitConsumidorCodigo, comEntitlement, …)   // 202 {}
post("/consumidor/entrar", exigeJson, rateLimitConsumidorEntrar, comEntitlement, …)   // 200 + cookie
get ("/consumidor/sessao", comEntitlement, comSessaoConsumidor, …)                    // 200 {consumidor|null}
post("/consumidor/sair",   exigeJson, rateLimitPublicoCriacao, comCarveOut, comSessaoConsumidorSemRenovar, …) // 204
post("/reservas/:reservaId/confirmar", rateLimitPublicoCriacao, comEntitlement, comSessaoConsumidor, …)
```

- `rateLimitConsumidorCodigo`: 5 / 15 min por IP. `rateLimitConsumidorEntrar`: 10 / 15 min por IP.
  Em `http/rateLimitPublico.ts`, com o mesmo corpo `RATE_LIMITED`. O `rateLimitPublicoLeitura` do
  router continua por cima. O `sair` divide o balde de criação com hold/confirmar/cancelar: é
  inofensivo e fica anotado.
- `sair`: `deleteMany({ where: { id: req.consumidor.sessaoId, tenantId } })` se houver sessão, e
  sempre `clearCookieConsumidor` + `204` (idempotente, sem dizer se havia sessão).
- `comSessaoConsumidorSemRenovar` é a mesma função com `renovar: false`, nomeada à parte para o gate.
- **Gate** (`publicRoutes.gate.spec.ts`): `ALLOWLIST_CARVE_OUT` ganha `"POST /consumidor/sair"`,
  com a justificativa no comentário. Teste novo: a lista **exata** de rotas com algum dos dois
  middlewares de sessão é a das três acima. Teste novo: as três escritas de `/consumidor/*` têm
  `exigeJson`.

### D8 — Confirmar com sessão (C16)

`ConfirmarReservaService.execute` ganha `sessao?: { consumidorId: string; email: string }`. Se
vier, `sessao.email` vai para `consumidorEmail` e o `input.email` é ignorado (e o D12 grava nome e
telefone no cadastro). Quem passa é só a rota, a partir de
`req.consumidor?.email`, já conferido contra o tenant do slug (D6). Nome e telefone seguem do corpo
(e são lembrados no cadastro, D12). O contrato `ConfirmarReservaInput` **não** muda: o `agendar` envia o e-mail da
sessão no corpo (campo travado), e o servidor usa a própria verdade. O `confirmar` **não** ganha
`exigeJson` (mudaria uma rota existente sem necessidade: o CSRF ali já esbarra no `Lax` e no hold).

### D9 — E-mail do código (C5)

`modules/agendamento/emails/montarEmailCodigoAcesso.ts`, com assinatura **`({ codigo })`** apenas:
não há parâmetro por onde um texto de lojista ou de anônimo entre. Assunto "Seu código de acesso",
texto e HTML com o código em destaque, "Vale por 10 minutos", "Se não foi você, ignore este
e-mail. Ninguém entra sem o código.". Cor padrão do Aurea. Lança se `codigo` não casar `^\d{6}$`.

### D10 — `agendar`

- `lib/api.ts`: `withCredentials: true` no cliente `api`. O `apiDoTenant` é código morto (nenhum
  import) e sai. Todo request já tem preflight (header `x-tenant-slug`), e a api já responde com
  `credentials: true` (`app.ts:26`): o CORS não muda.
- `lib/api/agendamento.ts`: `solicitarCodigo(slug, input)` → `SolicitarCodigoInput.parse`;
  `entrar(slug, input)` → `EntrarConsumidorInput.parse`; `obterSessao(slug)`; `sair(slug)` → `{}`.
  Todas com `{ headers: headers(slug) }` (o G2 só enxerga escrita com terceiro argumento). O
  `it.each` do G2 ganha `solicitarCodigo`, `entrar` e `sair`.
- `hooks/useConsumidor.ts`: `useSessaoConsumidor(slug)` (query `["sessao", slug]`, `staleTime` de
  alguns minutos, `retry` padrão do app, que já não repete `4xx`), `useSolicitarCodigo`, `useEntrar`
  (sucesso → `setQueryData`), `useSair` (sucesso **ou erro** → `setQueryData(null)`: o estado local
  some mesmo quando a rota responde `402`/`404`, C15).
- `lib/codigoAcesso.ts` (novo, puro, com spec): `limparCodigo(bruto)` tira tudo que não é dígito e
  corta em 6. Colar "123 456" ou "123456 " do e-mail funciona. O input não usa `maxLength` no valor
  bruto.
- `components/EntrarSheet.tsx`: reusa `BottomSheet` e o `scroll-lock` de `@aurea/ui`. Dois passos.
  **E-mail** → "Enviar código"; mensagem sempre igual: "Se o e-mail estiver certo, você recebe um
  código em instantes.". **Código** → `<label>` visível "Código de 6 números", `inputMode="numeric"`,
  `autoComplete="one-time-code"`, foco automático, erro com `role="alert"` e `aria-describedby`;
  "Reenviar" com contagem de 60 s. Erros por `mensagemDeErro` (`lib/format.ts`), com
  `CODIGO_INVALIDO` acrescentado ao mapa `MENSAGENS` (nunca decidir pelo status: `400
  VALIDATION_ERROR` também é `400`).
- `AgendarPage.tsx`, no `header` da própria página (não no `TemaTenant`, que também envolve a
  `ReservaTokenPage`, onde o `GET /sessao` do portão padrão daria `402` na carve-out):
  - com sessão: "Você entrou como `x@y` · **Sair**" (e-mail com `truncate` a 375 px);
  - sem sessão, em **todo passo antes de `dados`**: "**Entrar** para usar seu e-mail confirmado e
    seus dados". No passo `dados` o convite some: o hold de 5 min está correndo e ir ao app de
    e-mail pode descartar a aba e o carrinho (A2 do agendar). *(Na implementação: o plano dizia
    "só `servico` e `carrinho`", mas o hold só nasce na passagem para `dados`
    (`AgendarPage.tsx`, `criarHold` → `setPasso("dados")`), então os passos de profissional e
    horário também são seguros.)*
  - No passo de dados, com sessão: o input de e-mail ganha `key={sessao?.email ?? "anon"}` (remonta
    quando a sessão chega depois do formulário; `defaultValue` sozinho não atualiza),
    `defaultValue={sessao.email}` e `readOnly` (**nunca** `disabled`, que tira o campo do
    `FormData`), com a dica "E-mail da sua conta. Para usar outro, saia.".
- `apps/agendar/CLAUDE.md`: linhas 3, 8-10 e o bloco de cuidados deixam de dizer "anônima"/"sem
  login"/"sem autenticação"; registra a sessão opcional (cookie httpOnly que o JS nunca lê,
  `withCredentials`, sessão só por `useSessaoConsumidor`) e o aviso de dev misto: `agendar` em
  `localhost` com a api no túnel são sites diferentes, e o cookie não viaja.

### D12 — Dados lembrados (C18–C20, antiga 0025)

- **Escrita:** no `ConfirmarReservaService`, quando vier `consumidorId` (da sessão; o parâmetro
  passa a ser `sessao?: { consumidorId: string; email: string }` em vez de só `emailDaSessao`),
  depois do `update` da reserva:
  `consumidor.updateMany({ where: { id: consumidorId, tenantId }, data: { nome, telefone } })`.
  Os valores são os que o `ConfirmarReservaInput` já validou (`nomeExibivel`, `TelefoneE164`):
  nada novo entra sem passar pela regra da 0020. Falha aqui não derruba a confirmação (log), porque
  a reserva já foi gravada e é o que importa.
- **Leitura:** `SessaoConsumidorPublica.consumidor` passa a `{ email, nome: string | null,
  telefone: string | null }`; a resposta do `entrar` usa o mesmo schema. O D6 inclui `nome` e
  `telefone` do consumidor em `req.consumidor`.
- **Exposição (invariante 3):** só o dono da sessão daquele tenant lê (D6 já confere os dois
  `tenantId`). Nenhuma rota anônima devolve esses campos. O e-mail do código continua sem eles (D9).
- **Agendar:** `TelefoneInput` ganha `valorInicial?: string` (E.164): escolhe o país pelo DDI mais
  longo que casa na lista `PAISES` e preenche os dígitos nacionais; sem casar, cai em BR vazio.
  Função pura `separarE164(valor)` com spec. O `AgendarPage` passa `valorInicial` e
  `defaultValue` do nome, com `key` pela sessão (mesmo motivo do e-mail, D10), e inicializa o
  estado `telefone` com o valor lembrado. Os dois ficam **editáveis**.

### D11 — `exigeJson` (S4)

No Express 4 o `express.json()` deixa `req.body = {}` quando o tipo não é JSON, em vez de recusar.
`codigo` e `entrar` cairiam no `400` do zod por acaso, mas o `sair` (corpo `{}`) passaria: um
`<form>` `text/plain` de outro site apagaria o cookie da vítima (logout forçado entre sites).
Middleware nomeado `exigeJson` em `modules/agendamento/http/`:
`if (!req.is("application/json")) throw new AppError("Envie JSON.", 415, "TIPO_NAO_SUPORTADO")`.
Nas três escritas novas, antes do rate-limit (não gasta balde com lixo). Um `<form>` não manda
`application/json` sem preflight de CORS, e o preflight só passa para `CORS_ORIGINS`.

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/modules/agendamento/consumidor.ts` (novo, reexportado pelo `index.ts` do
módulo):

```ts
export const CODIGO_ACESSO_DIGITOS = 6;
export const MINUTOS_VALIDADE_CODIGO = 10;
export const SEGUNDOS_ENTRE_CODIGOS = 60;          // ⚠️ nome ≠ SEGUNDOS_ENTRE_ENVIOS do core
export const MAX_TENTATIVAS_CODIGO = 5;
export const MAX_ENTRADAS_POR_EMAIL_DIA = 10;
export const DIAS_SESSAO_CONSUMIDOR = 30;

export const EmailConsumidor = z.string().trim().toLowerCase().email("E-mail inválido.").max(160);
export const CodigoAcesso = z.string().regex(/^\d{6}$/, "O código tem 6 números.");
export const SolicitarCodigoInput = z.object({ email: EmailConsumidor, website: z.string().max(0).optional() });
export const EntrarConsumidorInput = z.object({ email: EmailConsumidor, codigo: CodigoAcesso });
export const ConsumidorPublico = z.object({ email: z.string(), nome: z.string().nullable(), telefone: z.string().nullable() });
export const SessaoConsumidorPublica = z.object({ consumidor: ConsumidorPublico.nullable() });
```

Os nomes não podem colidir com o barril: `SEGUNDOS_ENTRE_ENVIOS` já existe
(`packages/contracts/src/core/cadastro.ts:38`), e os dois `export *` de `src/index.ts:8-9` tornariam
o nome ambíguo. Por isso `SEGUNDOS_ENTRE_CODIGOS`. Um teste do contrato importa as seis constantes
pelo barril raiz.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só do slug (`withTenant`, router-level, antes de tudo); modelos com `tenantId` + `@@unique([tenantId, email])`; toda busca por `(tenantId, …)`; sessão só vale se `sessao.tenantId` **e** `sessao.consumidor.tenantId` forem o `req.tenant.id`, senão anônimo; limpezas e updates sempre com `tenantId`; `path` do cookie do `req.tenant.slug`; `req.consumidor`, nunca `req.user`; cookie com `path` por slug (profundidade); HMAC do código amarra `tenantId:email` | `publicRoutes.ts:126` (`use(rateLimitPublicoLeitura, withTenant)`); `withTenant.ts:18-20` (a troca de fonte que o D6 evita); `express.d.ts` (aviso do `admin`); D1, D3, D6 |
| Entitlement | codigo/entrar/sessao/confirmar no portão padrão; sair na carve-out, com allowlist do gate atualizada e teste da lista exata de rotas com sessão | `publicRoutes.gate.spec.ts:33-36` (allowlist), D7 |
| Superfície pública endurecida | rate-limit por IP dedicado (5 e 10 / 15 min) + o do router; zod estrito + honeypot; `202` devolvido **antes** do serviço (tempo, Redis e `P2002` fora da resposta); `400` uniforme na entrada; tetos com rotação de IP: destino em orçamento próprio (3/h, não cala o e-mail do core), tenant (com isenção de quem já é consumidor), global, por código (5, reservado antes de comparar) e por e-mail (10 erradas/24 h, entre tenants, `INCR` atômico); código em HMAC, sessão em SHA-256 de 256 bits; cookie httpOnly/Lax/Secure-por-env; e-mail sem texto de terceiros; `415` sem JSON nas escritas novas | D2–D11; molde `SolicitarRedefinicaoSenhaService.ts` (202 + `void`), `RedefinirSenhaService.ts` (deleção condicional na transação) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `EnviarEmailService` pode ser usado pelo módulo (é `shared`) e aplica o teto por destino | ✅ | `shared/infra/email/EnviarEmailService.ts:44-58` |
| `HoldStore.incrementarPorIp` serve de contador genérico com janela fixa | ✅ | `RedisHoldStore.ts` (`INCRBY` + `PEXPIRE` no primeiro); já usado assim no `EnviarEmailService` |
| `gerarToken`/`hashToken` existem para token de sessão de 256 bits | ✅ | `shared/infra/tokens/tokenOpaco.ts:55,69` |
| `cookie-parser` ativo e CORS com `credentials: true` | ✅ | `app.ts:26,52` |
| A origem do `agendar` está em `CORS_ORIGINS` | ✅ dev / ⚠️ prod | `env.ts:36-39` (default com `:5174`); em produção é configuração, vai no checklist de deploy |
| `agendar` e api no mesmo site (cookie `Lax` chega em XHR) | ✅ dev / ⚠️ prod | `localhost`, `*.exemplo.dev`; produção sem domínio fixo (R1) |
| O slug não muda e é seguro como `path` | ✅ | `AlterarNomeEstabelecimentoService.ts:22`; `gerarSlug` (`contracts/core`) |
| `express.json()` recusa corpo não-JSON | ❌ → D11 | Express 4 deixa `req.body = {}` e segue; por isso o `exigeJson` (`415`) |
| `incrementarPorIp` aceita incremento negativo (devolver tentativa) | ✅ | `RedisHoldStore.ts:39-44` (`INCRBY`); `PEXPIRE` só quando `n === incremento`, o que não acontece com `-1` numa chave viva |
| Redis fora do ar | ⚠️ → D2/D4 | `incrementarPorIp` lança (`maxRetriesPerRequest: 1`); D2 fora da resposta, D4 fail-closed uniforme |
| Rate-limiters e `HoldStoreMemoria` isolados entre testes | ⚠️ → T-A10 | singletons em memória; padrão `resetKey` em `onboarding.http.spec.ts:128-130` |
| `withTenant` troca a fonte do tenant quando há `req.user` | ✅ (e por isso `req.consumidor`) | `withTenant.ts:18-20` |
| O agendar não manda credenciais hoje | ✅ (muda aqui) | `apps/agendar/src/lib/api.ts` (sem `withCredentials`) |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/consumidor.ts` (novo) + reexport; `consumidor.spec.ts` (novo).

### api
- `prisma/schema.prisma` + migration `agendamento_acesso_consumidor`.
- `src/modules/agendamento/services/consumidor/`: `codigoAcesso.ts`, `SolicitarCodigoConsumidorService.ts`,
  `EntrarConsumidorService.ts`, `SairConsumidorService.ts` (+ specs).
- `src/modules/agendamento/emails/montarEmailCodigoAcesso.ts` (+ spec).
- `src/modules/agendamento/http/cookieConsumidor.ts`, `comSessaoConsumidor.ts`, `exigeJson.ts`; `rateLimitPublico.ts` (2 limiters).
- `src/shared/infra/email/EnviarEmailService.ts` (parâmetro `orcamento?`, D2b) + spec.
- `src/shared/infra/contadores/HoldStore.ts`, `RedisHoldStore.ts` (Lua atômico + `devolver`),
  `HoldStoreMemoria.ts` (D2c) + spec.
- `src/modules/agendamento/services/consumidor/semaforo.ts` (limite em voo do D2) + spec.
- `src/shared/infra/email/transporteEmail.ts` (timeouts de 10 s do nodemailer).
- `src/env.ts`: `CONSUMIDOR_CODIGO_DESTINO_LIMITE` (3) e `CONSUMIDOR_CODIGO_GLOBAL_LIMITE` (1000) e `CONSUMIDOR_CODIGO_CONHECIDOS_LIMITE` (5000), com default; `.env.example`.
- `src/modules/agendamento/publicRoutes.ts` (4 rotas + sessão no confirmar).
- `src/modules/agendamento/services/reservas/ConfirmarReservaService.ts` (`sessao?`, D8 + D12).
- `src/shared/types/express.d.ts` (`consumidor?`).
- `src/modules/agendamento/publicRoutes.gate.spec.ts` (allowlist + lista de rotas com sessão).
- `src/modules/agendamento/consumidor.http.spec.ts` (novo).
- `container.ts` só se algum serviço precisar de token DI (os `@injectable` por classe dispensam).

### agendar
- `src/lib/api.ts`, `src/lib/api/agendamento.ts`, `src/hooks/useConsumidor.ts` (novo),
  `src/components/EntrarSheet.tsx` (novo), `src/components/TelefoneInput.tsx` (`valorInicial`),
  `src/lib/telefone.ts` (`separarE164`, novo, + spec), `src/lib/codigoAcesso.ts` (novo, + spec), `src/lib/format.ts`
  (`CODIGO_INVALIDO`), `src/pages/AgendarPage.tsx`, `src/submissoes.gate.spec.ts` (`it.each`),
  `apps/agendar/CLAUDE.md`, `.env.dev.example` (aviso de dev misto).

### docs
- `CLAUDE.md` da raiz ("agendar (anônimo, …)"), `specs/system/context-map.md` (§2 e tabela do §2b), `glossario.md` (consumidor-final
  não é mais só anônimo; termos **Consumidor**, **Código de acesso**, **Sessão do consumidor**),
  `invariantes.md` (sessão do consumidor: campo próprio, conferida contra o slug),
  `roadmap.md` (#3 fatiado; resíduos a partir do **#105**).

## Ordem de execução

contracts (T-C1..2) → api: migration → `codigoAcesso` → serviços → cookie/middleware → rotas + gate
→ confirmar → testes HTTP → agendar: cliente → hooks → folha → página → docs.

## Riscos / rollback

- **Rollback:** as tabelas são novas e nada antigo depende delas. Reverter o código deixa as
  tabelas órfãs e inofensivas; o fluxo anônimo não muda em nenhum ponto. O único ponto que toca
  código existente é o `ConfirmarReservaService` (parâmetro opcional).
- **`withCredentials` no agendar** passa a mandar cookies da api em toda chamada pública. Só existe
  o `aurea.consumidor` (com `path` por slug) e, se o mesmo navegador estiver logado no painel, o
  `aurea.token` (`path=/`). O público **não** lê `aurea.token` (nenhuma rota pública usa
  `ensureAuthenticated`, e o `withTenant` só usa `req.user`, que só o `ensureAuthenticated`
  preenche). Um teste HTTP trava isso: requisição pública com `aurea.token` de outro tenant resolve
  o tenant pelo slug.
- R1–R8 da spec.
- **Revisão pós-validação (2026-09-24):** o `invariantes-guard` deu NO-GO na superfície (S1 teto do
  tenant esgotável, S2 orçamento compartilhado com o core, S3 202 não uniforme com Redis fora e pelo
  tempo, S4 JSON não exigido) e a crítica apontou a corrida das tentativas (A1). D2, D2b, D4, D6, D7
  e D11 são a correção. A 2ª passada fechou I-1..I-3 e S2..S4 e deu NO-GO em N1 (teto global antes
  da isenção), N2 (contador sem prazo) e N3 (trabalho sem limite em voo): D2 (baldes + semáforo),
  D2c e a devolução depois do commit no D4 são a correção. A 3ª passada deu GO com ajustes
  (timeout no transporte, descarte visível), já aplicados. Ver `critique.md` e
  `invariantes-guard.md`.
