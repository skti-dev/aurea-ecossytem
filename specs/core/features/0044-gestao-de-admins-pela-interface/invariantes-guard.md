# invariantes-guard — [0044] Gestão de super-admins pela interface

- Alvo: **plano** (`spec.md`, `plan.md`, `tasks.md`), com o código atual como evidência. A árvore já tem início de
  implementação (`services/contas/{reautenticarAdmin,senhaGerada,travarContas}.ts`, contrato, migration); só o
  `travarContas.ts` foi lido como amostra e bate com o plano.
- Data: 2026-11-13. Mandato: falsificar as 3 invariantes e as mitigações D2–D7.

## Veredito

| Invariante | Veredito | Resumo |
|---|---|---|
| 1. Isolamento por tenant | **GO com ajustes** | Nenhuma rota nova lê ou escreve dado de tenant. Mas a trava da pasta `contas/`, como foi descrita, tem buracos (imports por denylist, regex por nome do receptor, SQL cru só "mencionando" a tabela) (G1–G3). A projeção da L4 cresce e o plano diz que as listas ficam "inalteradas" (G4). E a frase "não alarga a exceção" só vale para as **leituras**: na prática, a feature abre um caminho online para criar novos principais da exceção (G5). |
| 2. Entitlement | **GO** | Nada concede nem corta acesso de tenant. `Subscription` é proibida em todo o `core/admin` (`routes.gate.spec.ts:155-166`, que varre a pasta nova por recursão, `:89-101`). Os imports de billing/stripe são uma lista fechada de 3 (`:168-187`). `withTenant`/`portao*` são proibidos no router (`:237-245`). |
| 3. Superfície (privada de plataforma) | **GO com ajustes** | `ensureAdmin`, `.strict()`, `uuid` e o contador por conta compartilhado se sustentam, e a rota não vira oráculo de TOTP. Ficaram abertos: o replay do código (um código autoriza N escritas, G6), a trilha inundável (G7), o bloqueio da conta da vítima só com o bearer (G8), a senha retida no MutationCache e sem `no-store` (G9) e a redefinição da própria senha, que desloga antes de mostrar a senha nova (G10). |

Nenhum cenário de **vazamento de dado de tenant** foi construído. Por isso não há NO-GO. Os achados G5, G6 e G10 são os
de maior peso.

---

## 1. Isolamento por tenant

### O que se sustenta (evidência)
- `PlatformAdmin` não tem `tenantId` nem relação com `Tenant`/`User` (`apps/api/prisma/schema.prisma:838-880`). A
  única relação é `CodigoRecuperacaoAdmin`, que o plano não toca.
- As cinco rotas não recebem `tenantId`: o path é `:adminId`, e o corpo é `motivo`/`codigoTotp`/`nome`/`email`
  (`packages/contracts/src/core/admin.ts`, `GerirAdminInput`/`CriarAdminInput`, ambos `.strict()`).
- O ator vem de `req.admin` (`ensureAdmin.ts:90`), e nunca de corpo ou header.
- O `GET /admins` passa pelo `registrarLeituraAdmin` com `tenantId: null` (`registrarLeituraAdmin.ts:60`). Isso é
  inofensivo.

### Tentativas de violação
- **Cenário 1a — importar uma leitura cross-tenant a partir de `contas/`.** O plano trava imports por **denylist**
  (`core/billing`, `infra/stripe`, `modules/`, `core/tenants`, `plan.md:157`). O que escapa:
  - um `import { DetalharTenantService } from "../leitura/DetalharTenantService"` usado num serviço de contas passa,
    porque nenhum termo da denylist aparece no caminho;
  - pior: os imports da casa para `core/tenants` são **relativos e não contêm `core/`**. Exemplo real:
    `"../../../tenants/RevogarSessoesPublicasDoTenant"`, citado em `routes.gate.spec.ts:230`. Um regex por
    `core/tenants` não casa com isso.

  Resultado: uma rota G devolveria dado de tenant, e nenhum teste quebraria. → **G1**.
- **Cenário 1b — acessar um modelo de tenant com outro nome de receptor.** O regex herdado é
  `\b(?:prisma|tx|this\.prisma)\.<modelo>` (`routes.gate.spec.ts:146,159`). Nenhum destes casa com ele:
  - `await prisma.$transaction(async (t) => t.tenant.findMany())`;
  - `const db = this.prisma; db.user.findMany()`;
  - `this.prisma["tenant"]`;
  - `const { tenant } = prisma`.

  A allowlist "só `platformAdmin`" herda o mesmo ponto cego. → **G2**.
- **Cenário 1c — SQL cru que "toca" `platform_admins` e mais alguma coisa.** A regra é "o único SQL cru é o `FOR
  UPDATE` em `platform_admins`" (`plan.md:155`). Se a asserção for "contém `platform_admins`", passa um
  `SELECT … FROM platform_admins JOIN tenants …`. Passam também um `$queryRawUnsafe` e um segundo `$queryRaw` em outro
  arquivo. A regra existente só olha `auditoria_admin` (`routes.gate.spec.ts:376-386`). → **G3**.
- **Cenário 1d — a L4 muda sem a lista dizer.** `AuditoriaItem` ganha `alvoAdminEmail` (contrato já alterado). A
  asserção de chaves da L4 (`routes.gate.spec.ts:332-348`) **vai quebrar**. A A8 diz "listas cross-tenant
  **inalteradas**", e a A2 só cita o `admin.http.spec.ts`. O próprio gate diz que "cada campo novo é uma decisão de spec
  sobre a exceção" (`:288-291`). O campo não é dado de tenant, mas a decisão tem que estar escrita. → **G4**.
- **Cenário 1e — a exceção cresce em principais, não em leituras.** A própria 0043 tirou o item com estas palavras:
  "gerar novas credenciais que veem todos os tenants" (`0043-polish-do-admin/spec.md:107-108`). Antes desta feature,
  criar um principal da exceção exigia a `DATABASE_URL`. Agora basta um bearer e um código TOTP. Some-se a isso a conta
  nascida **sem** TOTP, cujo cadastro do segundo fator só exige a senha (`AutenticarAdminService.ts`, ramo
  `totp_cadastro`). Com as duas coisas, um atacante pode produzir uma **credencial persistente**, que sobrevive à
  revogação do bearer roubado. A spec (§Invariantes) diz "não alargam a exceção cross-tenant", o que é verdade para a
  lista de leituras e falso para o conjunto de quem as faz. → **G5**.

## 2. Entitlement — GO
- Não há rota de módulo. `ensureEntitlement`/`withTenant`/`portao*` continuam proibidos no router
  (`routes.gate.spec.ts:237-245`).
- `contas/` fica sob `RAIZ_ADMIN`, varrido por recursão (`:89-101`). Por isso a proibição de escrever em
  `Subscription` (`:155-166`) e a lista fechada de imports de billing/stripe (`:168-187`) cobrem a pasta nova sem
  mudança nenhuma.
- Criar, desativar ou reativar um admin não muda `Tenant.status`, `Subscription` nem nada que um `portao*` leia.

## 3. Superfície (privada de plataforma)

### O que se sustenta (evidência)
- **Ordem das camadas.** As rotas novas ficam depois de `ensureAdmin`, travado por `routes.gate.spec.ts:257-272`. A
  lista `ROTAS_AUTENTICADAS` vai a 12 e o total a 16. Um token de desafio não abre as rotas (`ensureAdmin.ts:65`), e o
  token do painel morre no `verify` (segredo próprio, `tokenAdmin.ts`).
- **Não é oráculo de TOTP.** A reautenticação usa `reservarTentativaSegundoFator` (`contaDoDesafio.ts:176-192`), um
  `UPDATE … WHERE falhasTotp < 5` serializado pelo banco. O contador é **o mesmo** do login, então o teto por janela é 5
  somando login e step-up. O bloqueio é conferido antes de decifrar o segredo. 401 e 429 distintos não vazam nada a
  quem já tem a sessão.
- **`CODIGO_INVALIDO` não derruba o app.** Ele fica fora do allowlist `CODIGOS_SESSAO_MORTA`
  (`apps/admin/src/lib/sessao401.ts:31`).
- **D5 (último admin) é sólido.** O lock é `SELECT … ORDER BY id FOR UPDATE` (`travarContas.ts:34-36`). No Postgres, o
  nó `LockRows` fica acima do `Sort`, então as linhas são travadas na ordem do id e não há deadlock entre A→B e B→A. Em
  READ COMMITTED, depois de esperar a trava, o `FOR UPDATE` devolve a versão confirmada da linha, e a segunda transação
  vê o ator já desativado. Com "ator ativo ≠ alvo, sob trava" e com o ator travado durante toda a transação, sempre
  sobra pelo menos um ativo. A recusa de desativar a si mesmo (D3) vem antes do TOTP.
- **D4 vale para conta com TOTP ativo.** Redefinir a senha não toca `totpSecretCifrado`/`totpAtivadoEm`. Quem conhece
  a senha nova recebe o desafio `totp` e não tem o aparelho. Nenhuma rota da UI zera o TOTP de ninguém.
- **A senha em claro fica fora do banco.** O hash é feito fora da transação, e o Prisma recebe só `senhaHash`. Por isso
  o `console.error(err)` do 500 genérico (`errorHandler.ts:66-67`) e o `console.error` do `registrar`
  (`RegistrarAuditoriaService.ts:343`) não têm como imprimir a senha. Não existe logger de corpo (`app.ts:94-98`), o
  `registrarLeituraAdmin` só registra GET e sem corpo, e nenhuma rota manda `Set-Cookie` (`routes.gate.spec.ts:402-413`).

### Tentativas de violação
- **Cenário 3a — um código, várias escritas (replay).** `conferirCodigoTotp` aceita ±1 passo
  (`shared/infra/totp/totp.spec.ts:17-23`), então um código vale cerca de 90 s, e o plano não marca o código como usado.
  Um XSS no app administrativo tem o bearer e lê o código que a pessoa digita no `GestaoAdminModal` (ou no login). Com
  esse **único** código, o atacante dispara em paralelo:
  1. `POST /admins`, que cria uma conta-backdoor X com a senha na resposta;
  2. `POST /admins/:B/desativar` e `POST /admins/:C/desativar`, para todo admin que não é o ator;
  3. `POST /admins/:D/senha`.

  Depois, X faz login e cadastra o próprio TOTP. A D5 garante que sobra um ativo: o ator, sob controle do atacante. A
  D2 diz proteger contra "XSS no app administrativo", mas sem anti-replay ela só protege contra o bearer **sozinho**,
  vazado em log. A R2 trata o caso como "repetir a ação", quando na verdade são **quaisquer ações, em qualquer
  número**. → **G6**.
- **Cenário 3b — inundar a trilha.** A recusa por desativar a si mesmo é **auditada antes de qualquer freio**
  (`plan.md:185-186`), e as rotas autenticadas do admin não têm rate-limit (só o login tem, `routes.ts:85-118`). Um
  loop de `POST /admins/<próprio id>/desativar` grava linhas sem limite numa tabela **que nem o app consegue apagar**
  (triggers da core/0034). Isso também enterra o `admin.criado` do cenário 3a sob milhares de linhas. → **G7**.
- **Cenário 3c — bloquear a vítima só com o bearer.** Cinco códigos errados no step-up bloqueiam a conta do ator por
  15 min, **inclusive o login dela** (é o mesmo contador). E isso se repete enquanto o bearer valer. Antes, travar a
  conta exigia a senha, para obter o desafio. Compartilhar o contador é a escolha certa (é o que impede o oráculo),
  então o custo deve ser declarado, não removido. → **G8**.
- **Cenário 3d — a senha fica no navegador.** O `useMutation` do TanStack Query guarda `state.data` no
  `MutationCache` até o `gcTime`, que por padrão é 5 min **depois** de o componente desmontar
  (`apps/admin/src/main.tsx:13`, sem override). Nesse intervalo, `queryClient.getMutationCache().getAll()` devolve a
  senha. O critério 8 ("nem cache do TanStack Query") e a M2 olham só o cache de **query**. Além disso, as três
  respostas com senha saem sem `Cache-Control: no-store`, porque o helmet não o define. A casa já usa `no-store` em
  `core/tenants/routes.ts:74` e em `agendamento/http/semCache.ts`. → **G9**.
- **Cenário 3e — redefinir a própria senha tranca a pessoa fora.** O `onSuccess` invalida `["admin","admins"]`
  (`plan.md:222`) e dispara o refetch com o token antigo. Com `TOLERANCIA_REVOGACAO_S = 2`, o `ensureAdmin.ts:86`
  responde `401 SESSAO_REVOGADA`. O interceptor (`apps/admin/src/lib/api.ts:76`) encerra a sessão e o app volta ao
  login. O `SenhaGeradaModal` desmonta **antes** de a pessoa copiar a senha. A senha se perde e a conta só volta pelo
  CLI. Se for o único admin ativo, a plataforma fica sem admin pela UI, que é justamente o "tranquei a mim mesmo" que a
  D3 quer evitar. → **G10**.
- **Cenário 3f — tomar uma conta com TOTP pendente.** É o complemento do 1e e já está descrito em **G5**.

---

## Achados e ajustes

**G1 — os imports de `contas/` têm que ser uma allowlist fechada, não uma denylist (isolamento).** A denylist do
`plan.md:157` não pega `../leitura/*`, `../escrita/*` nem `../../../tenants/*`, porque o import relativo não contém
`core/`.
- **Ajuste:** no gate, listar os especificadores exatos permitidos a partir de `services/contas/**`:
  - `@prisma/client`, `tsyringe`, `@aurea/contracts`, `node:crypto`;
  - `./*`, `../RegistrarAuditoriaService`, `../auth/contaDoDesafio`, `../../http/exigeConfiguracaoAdmin`;
  - `shared/errors/AppError`, `shared/infra/cripto/*`, `shared/infra/totp/totp`.

  Qualquer outro import quebra o teste. Também proibir `import(` dinâmico e `require(` na pasta.

**G2 — a trava de modelo não pode depender do nome do receptor (isolamento).**
- **Ajuste:** casar qualquer `\.(\w+)\.(findMany|findFirst|findUnique|findUniqueOrThrow|findFirstOrThrow|create|createMany|update|updateMany|upsert|delete|deleteMany|count|aggregate|groupBy)\(`
  nos fontes de `contas/` e exigir que o modelo pertença a `{platformAdmin}`.
- Proibir `prisma[`/`tx[`/`this.prisma[` e a desestruturação `= (this.)?prisma\b` com `{`.
- Incluir no gate uma **fixture negativa**, como a `guardas.gate.spec.ts` faz com `semComentarios`, que mostre o regex
  pegando `t.tenant.findMany(`.

**G3 — o SQL cru de `contas/` precisa ser travado pelo texto exato, não por menção à tabela (isolamento).**
- **Ajuste:** exigir **exatamente uma** ocorrência de `$queryRaw` em `contas/`, em `travarContas.ts`, com o template
  igual a `SELECT id, email, ativo FROM platform_admins WHERE id IN (${…}) ORDER BY id FOR UPDATE`.
- Proibir em `contas/` `$queryRawUnsafe`, `$executeRaw`, `$executeRawUnsafe` e `Prisma.raw`.

**G4 — a mudança na projeção da L4 tem que estar declarada (isolamento).** `AuditoriaItem` ganha `alvoAdminEmail`, e
`routes.gate.spec.ts:332-348` precisa receber a chave.
- **Ajuste:**
  - corrigir a A8, que diz "inalteradas", para "a lista **de serviços/rotas** cross-tenant fica inalterada, e a
    projeção da L4 ganha `alvoAdminEmail` (e-mail de conta de plataforma, não dado de tenant)";
  - registrar a mesma frase em §Invariantes da spec;
  - adicionar ao gate: nenhum fonte de `contas/` passa a chave `tenantId:` ao `registrarNa`/`registrar`, para que a
    trilha nova nasça com `tenantId: null` por construção.

**G5 — declarar o alargamento "em principais" e fechar a tomada de conta com TOTP pendente (isolamento, em
efeito).**
- **(a) Reescrever a frase.** Em vez de "não alargam a exceção", a spec e o `invariantes.md` devem dizer: "não
  acrescentam leitura nem escrita cross-tenant, **mas** abrem um caminho online para criar principais das leituras
  L1–L4/E1/E2, protegido por D2".
- **(b) A D4 afirma algo falso para contas pendentes.** "O admin que redefine conhece a senha nova, mas não entra na
  conta" não vale para conta com `totpAtivadoEm = null`. Cenário: A cria B, e B ainda não fez o primeiro acesso. **Qualquer**
  admin C (ou o atacante do 3a) chama `POST /admins/:B/senha` ou `…/reativar`, recebe a senha, faz login como B, cai em
  `totp_cadastro` e cadastra o **próprio** aparelho. A partir daí, tudo o que fizer na trilha aparece como B. A R1 só
  reconhece esse risco para "o criador".
- **Ajuste mínimo:**
  1. estender a R1 a "qualquer admin, via G2/G3/G5, em conta com TOTP pendente";
  2. na UI, mostrar o selo "primeiro acesso pendente" e um aviso no modal de redefinir/reativar;
  3. teste de serviço afirmando que G3 em conta pendente grava `alvoAdminEmail`.
- **Ajuste recomendado, que limita R1 e R5 juntas:** a conta pendente **expira**. No ramo `totp_cadastro` do
  `AutenticarAdminService`, recusar com a mesma resposta genérica quando `senhaAlteradaEm` tiver mais de N horas (por
  exemplo 72). O caminho para renovar passa a ser um G3, que fica na trilha. Opcional, na mesma linha: o
  `contaDoDesafio` recusa um desafio cujo `iat` seja anterior a `senhaAlteradaEm`. Hoje um desafio emitido com a senha
  antiga sobrevive por 5 min a uma redefinição, o que importa justamente para a conta pendente.

**G6 — "um código, uma escrita": trazer o anti-replay para o step-up (superfície; prioridade alta).** Sem ele, o
cenário 3a converte **um** código interceptado em backdoor, desativação de todos os outros admins e redefinições.
- **Ajuste:**
  - criar a coluna `totpUltimoPasso Int?` em `PlatformAdmin`;
  - fazer o `conferirCodigoTotp` (ou uma variante) devolver o passo que casou;
  - no `reautenticarAdmin`, consumir o passo com
    `updateMany({ where: { id, OR: [{ totpUltimoPasso: null }, { totpUltimoPasso: { lt: passo } }] }, data: { totpUltimoPasso: passo, falhasTotp: 0 } })`.
    `count === 0` responde `401 CODIGO_INVALIDO` e conta como falha.

  Com isso, o atacante que usa o código primeiro faz falhar a ação legítima, um sinal visível em vez de silencioso.
  O login pode ganhar o mesmo depois, como item de roadmap. Se a decisão for manter de fora, a D2 precisa dizer que
  **não** protege contra XSS no app administrativo e a R2 tem que dizer "qualquer número de escritas dentro de ~90 s".

**G7 — rate-limit nas escritas de gestão, para a trilha não ser inundada (superfície).**
- **Ajuste:** um limitador **por conta** (chave `req.admin.id`, por exemplo 20 por 15 min) nas rotas G2–G5, montado
  na rota e afirmado pelo gate (o nome entra em `portoesDa`).
- Alternativa: não auditar a recusa da auto-desativação, porque a UI nunca a envia. O 409 basta.

**G8 — declarar o bloqueio da conta da vítima feito só com o bearer (superfície).** Com o bearer, cinco códigos
errados bloqueiam login e step-up da vítima por 15 min, de forma repetível.
- **Ajuste:** registrar como **R5** aceito (é o preço de compartilhar o contador, que é a decisão certa) e cobrir com
  teste: o step-up errado conta no mesmo contador do login, e o 429 do step-up também bloqueia `/login/totp`.

**G9 — a senha não pode ficar no MutationCache nem em cache HTTP (superfície).**
- **Ajuste:**
  - a mutação de gestão usa `gcTime: 0` e chama `reset()` ao fechar o `SenhaGeradaModal`;
  - um teste do hook mostra que, depois de fechar, `queryClient.getMutationCache().getAll()` não contém `senha`;
  - as três rotas com senha respondem com `Cache-Control: no-store`, e o `contas.http.spec.ts` afirma o header ao lado
    do "sem `Set-Cookie`".

**G10 — operação na própria conta: nada de invalidar antes de a pessoa copiar a senha (superfície / espírito da D3).**
- **Ajuste:**
  - quando `alvoId === sessao.admin.id`, o `onSuccess` **não** invalida nem refaz query nenhuma, e o logout acontece só
    no fechamento do modal;
  - um teste do hook ou da página: na própria conta, nenhuma requisição sai entre o 200 e o fechamento.
- Sugestão: na própria conta, o botão de fechar só habilita depois de "copiar" ou de marcar "guardei a senha".

**G11 — a contagem de rotas no app admin está incoerente.** O plano usa "uma chave `admins`, dois call-sites" e põe
`TOTAL_ROTAS_ADMIN = 15` (`plan.md:218-219`). Isso quebra `apps/admin/src/guardas.gate.spec.ts:169-175`, que exige
**número de call-sites == `TOTAL_ROTAS_ADMIN`** (seriam 16 contra 15). A referência "ver G-admin abaixo" aponta para uma
seção que não existe.
- **Ajuste:** duas chaves (`admins` e `criarAdmin`, ambas apontando para `/admin/admins`). Assim, chaves = call-sites =
  rotas da api = 16, e as três contagens continuam iguais.

**G12 — as referências de evidência do plano estão erradas.** `routes.gate.spec.ts:552-568`, `:667-675` e
`:687-714`, e `routes.ts:345`, não existem: os arquivos têm 414 e 208 linhas.
- **Ajuste:** corrigir para `routes.gate.spec.ts:44-55` (listas), `:237-245` (withTenant/portao), `:257-272` (ordem)
  e `routes.ts:123` (`ensureAdmin`).

**G13 — TOCTOU do ator revogado (baixo).** O `travarContas` devolve só `ativo`. Se B redefine a senha de A para cortar
uma sessão comprometida, e isso confirma enquanto a escrita de A espera a trava, a escrita de A ainda passa.
- **Ajuste opcional:** o `travarContas` também devolve `senhaAlteradaEm`, e o serviço aplica sob a trava a mesma regra
  do `ensureAdmin.ts:85-88`, com o `iat` em `req.admin`.

## O que não precisa mudar
- A hierarquia plana (D1), dado o tamanho da equipe e a trilha com o ator.
- Proibir a auto-desativação pela UI (D3) e o lock ordenado (D5).
- Gerar a senha no servidor (D7) e gerar senha nova ao reativar (D6).
- Manter o CLI como quebra-vidro sem a proteção D5 (R3).
- A separação "gestão de contas" × "lista cross-tenant" como **pasta + gate próprios**, desde que G1–G4 entrem.
