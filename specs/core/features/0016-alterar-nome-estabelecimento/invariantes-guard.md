# invariantes-guard — [0016] Alterar o nome do estabelecimento

- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta (planejamento, antes do código)
- Data: 2026-09-24
- Método: tentar construir cenários concretos de violação contra o código atual de `staging`
  (citado por arquivo:linha) e contra o que o plano promete.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** (exceção de core justificada) |
| 3. Superfície pública endurecida | **GO com ajustes** (A1–A3) |
| Histórico append-only (propriedade da spec, não é invariante) | **GO com ajustes** (A4–A6) |

**Veredito geral: GO com ajustes.** Nenhum cenário atravessa tenant, papel ou entitlement. Os
furos achados são de endurecimento do dado exibido no público (a regra C4 deixa passar quebras de
linha Unicode, contrariando o objetivo que ela mesma declara) e da garantia do histórico, que o
plano deixa aberta pelo lado do esquema. Todos se fecham no plano, sem mudar o desenho.

---

## 1. Isolamento por tenant — GO

### Cenários tentados

| # | Ataque | Resultado | Evidência |
|---|---|---|---|
| I1 | `tenantId` no body do `PUT` | Recusado (400) pelo `.strict()`. E mesmo sem o `.strict()` o service não lê tenant do body: recebe `req.tenant.id`. | plan.md:55,60; teste H4 |
| I2 | `x-tenant-slug` ou `:tenantSlug` numa rota privada | `withTenant` só usa slug quando **não** há `req.user`. Com sessão, o ramo é `findUnique({ id: req.user.tenantId })`. | `withTenant.ts:18-20` |
| I3 | Token com `tenantId` do tenant B e `sub` de um usuário de A | 401: a linha do banco manda, e a divergência é fail-closed. | `ensureAuthenticated.ts:67-72,108-110` |
| I4 | Usuário "movido" de tenant com o cookie antigo | Mesmo caminho de I3: `user.tenantId` (banco) ≠ `payload.tenantId` ⇒ 401 até entrar de novo. Não há janela em que o cookie antigo escreva no tenant novo nem no antigo. | `ensureAuthenticated.ts:108-116` |
| I5 | Corrida de sessão no painel (sai de A, entra em B, a resposta do `PUT` de A chega depois) | A chave `["estabelecimento"]` é limpa em `limparDadosDaSessao` (tudo menos `AUTH_ME`) e a época descarta a resposta atrasada. O plano exige `onSuccess` síncrono. | `apps/painel/src/lib/sessao.ts:24-27,87-102`; plan.md:122-123 |
| I6 | Ler o nome de outro tenant pelo `GET` | `findUnique({ id: req.tenant.id })`; não há parâmetro. | plan.md:25-26; teste H1 |
| I7 | Histórico gravado com `tenantId` errado | O `tenantId` do insert é o mesmo `req.tenant.id` do `update`, dentro da mesma transação. | plan.md:14-16; teste H3 |
| I8 | Atualizar o customer do Stripe de **outro** tenant | O `stripeCustomerId` é lido da linha do próprio tenant (`findUnique({ id: tenantId })`, passo 1), e a coluna é `@unique`, então dois tenants não compartilham customer. O `customers.update` só manda `name`: não toca `metadata.tenantId`, que o webhook usa como conferência. | `schema.prisma:46`; plan.md:11,17-19; `CriarCheckoutSessionService.ts:73-89,176-186`; `ProcessarEventoStripeService.ts:196-212` |
| I9 | `alteradoPor` forjado | Vem de `req.user.id`, que é o `sub` de um token cuja linha acabou de ser conferida no banco. | `ensureAuthenticated.ts:67,112-113` |

### Observação (não bloqueia)

- **O1.** A tabela nova tem `tenantId` + `@@index([tenantId, criadoEm])` (plan.md:91-93). Atende ao
  "modelo novo sempre carrega `tenantId` e índice".

## 2. Papel (C2) — sem furo

| # | Ataque | Resultado | Evidência |
|---|---|---|---|
| P1 | Token dizendo `role: owner` para um `operador` | O papel vem da linha do banco, não do payload. O teste H5 monta exatamente esse caso. | `ensureAuthenticated.ts:71,115`; plan.md:107-109 |
| P2 | Operador rebaixado com cookie antigo | O papel é relido do banco em **toda** requisição, então o rebaixamento vale na próxima chamada. Não há cache de papel. | `ensureAuthenticated.ts:67-72` |
| P3 | Ordem dos middlewares | `ensureAuthenticated → withTenant → ensurePapel → rateLimitNome → parse`. `ensurePapel` sem `req.user` responde 401 (defesa). Ele vem depois do `withTenant`, então suspenso continua 404 e o papel nunca decide sozinho. O limiter vem depois do papel, então operador não gasta a cota do dono. | plan.md:7-8,28-33 |
| P4 | Contornar pelo painel (campo desabilitado) | Só UX. A decisão é da api (403). | spec.md:37-39 |

**Recomendação leve (não é invariante):** um teste que afirme a **ordem** do stack da rota `PUT`
(padrão do `rateLimitAssinatura`, que tem teste de ordem, `rateLimitAssinatura.ts:46-49`).
Hoje o plano testa o comportamento (H5, H7, H8), mas uma troca de `ensurePapel` por
`rateLimitNome` passaria nos testes e faria operador debitar a cota do dono.

## 3. Entitlement — GO

- A rota é de **core** (dado de conta), montada fora de `/modules/*`, no mesmo enquadramento de
  `/assinatura` (`shared/http/routes.ts:183-186`, `core/subscriptions/routes.ts:19-35`). Não
  serve recurso de módulo: devolve `{ nome, slug }` e grava o nome.
- **Suspenso:** `withTenant` barra com 404 antes de tudo (`withTenant.ts:22-28`); teste H7.
- **Vencido:** a rota aceita (D1/R3). Não é consumo de módulo, e a página pública do tenant já está
  fechada pelo entitlement das rotas públicas. Renomear vencido não libera nada.
- Tentativa de falsificar: existe algo que o nome "desbloqueia"? Não. Ele não entra em
  `EntitlementsService`, em slot nem em reserva.
- A `GET /estabelecimento` passa a ser lida por uma tela de módulo (`ReservaDetalheSheet`). É
  leitura de dado de conta a partir do painel, e não abre recurso de módulo sem assinatura.

## 4. Superfície pública — GO com ajustes

As rotas são privadas, mas o valor escrito sai para o público: tela do `agendar`
(`AgendarPage.tsx:200,210`), assunto, texto e HTML dos e-mails para o consumidor
(`RenderizarNotificacaoService.ts:74,91,101,120,180-182`), WhatsApp (`mensagensWhatsApp.ts:52-53`)
e o `name` do customer do Stripe.

### O que já está coberto (tentado e não furou)

| Vetor | Por que não fura |
|---|---|
| HTML no e-mail | `escapar` cobre `& < > " '` em toda interpolação do nome (`RenderizarNotificacaoService.ts:180-182,203-210`). |
| Injeção de header de e-mail (`\r\n` no assunto) | C4 recusa `\p{Cc}`. E, em camada inferior, o nodemailer normaliza quebras de linha nos valores de header. O `from` é fixo (`EmailCanal.ts:25`). |
| HTML/JS no `agendar`/painel | React escapa. Não há `dangerouslySetInnerHTML` nem `innerHTML` em `apps/agendar`, `apps/painel` ou `apps/admin`. |
| `wa.me` | O texto é codificado em `montarLinkWhatsApp` (`packages/ui/src/whatsapp.spec.ts:65`). |
| Tamanho | 120 no contrato; o Stripe aceita 256 em `name`. |
| DoS de e-mail | Renomear **não** dispara e-mail (spec.md:130-132). |
| DoS de Stripe | 10 renomeações por tenant por dia ⇒ no máximo 10 `customers.update` por tenant por dia, e só o `owner` chega lá. |
| Anônimo gastando cota | O limiter é por `req.tenant.id` e vem depois de auth, tenant e papel. |

### Furos

**A1 — `U+2028`/`U+2029` passam, e são quebras de linha (contradiz o C4).**
A regra é `/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u` (plan.md:43). `U+2028 LINE SEPARATOR` e
`U+2029 PARAGRAPH SEPARATOR` são `\p{Zl}`/`\p{Zp}`, **não** `\p{Cc}`. O `.trim()` só os remove
das pontas.

*Cenário:* um tenant (o cadastro é self-service, então qualquer pessoa vira tenant) grava
`Barbearia X\u2028\u2028Sinal obrigatório: PIX chave 11999…` e faz reservas na própria página
pública com e-mails de terceiros. O texto do e-mail (`RenderizarNotificacaoService.ts:98-107`),
enviado pelo domínio da Aurea, mostra linhas que parecem do sistema, quebradas **dentro** da
frase de abertura. A mensagem de erro do plano promete "não pode ter quebras de linha"
(plan.md:52), e a regra não entrega isso. Também é o caractere que historicamente quebra literais
JS e alguns parsers de JSON/CSV.

*Ajuste:* incluir `\p{Zl}\p{Zp}` na classe recusada. Acrescentar `\u2028` e `\u2029` ao Z3.

**A2 — Os caracteres proibidos estão LITERAIS e invisíveis no regex do plano.**
Os bytes de plan.md:43 são `342 200 252 - 342 200 256 342 201 246 - 342 201 251`, ou seja, os
próprios `U+202A…U+202E` e `U+2066…U+2069` colados, não escapes. No código, isso é um regex que o
revisor não enxerga e que um formatador ou editor pode alterar sem aviso. Também serve para
esconder a própria mudança (o vetor "Trojan Source" é exatamente bidi em código-fonte).

*Ajuste:* escrever `/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u` com escapes `\uXXXX`.
Z4 deve construir as entradas com `String.fromCharCode`/escapes, não colar o caractere.

**A3 — Um nome feito só de invisíveis passa (`min(2)` mede code units, não texto visível).**
`"\u200B\u200B"` (ZWSP, `\p{Cf}`, aceito de propósito por D5), `"­­"` ou `"\uFEFF…"`
no meio do texto passam do `trim`/`min(2)`. O resultado é um estabelecimento **sem nome visível**
na tela pública e nos e-mails (`Confirmação — ` no assunto). A mesma técnica permite um nome
visualmente idêntico ao de outro estabelecimento (`Barbearia do Z\u200Bé`), o que agrava o R1
porque o histórico e a admin passam a mostrar dois nomes "iguais" que não são iguais.

*Ajuste:* exigir pelo menos uma letra ou dígito (`/[\p{L}\p{N}]/u`). Recusar também os invisíveis
de largura zero que não compõem emoji (`U+200B`, `U+2060`, `U+FEFF`, `U+00AD`), mantendo `U+200D`
(ZWJ) e os seletores de variação, como D5 quer. Recomendação complementar, não obrigatória:
limitar marcas combinantes seguidas (`\p{M}{4,}`), para que um nome "Zalgo" de 120 code units
não transborde o cabeçalho do `agendar` nem a faixa do e-mail. Homógrafos (cirílico por latino)
continuam aceitos. É decisão de produto já registrada em R1, e não peço mudança.

### Pontos de risco aceitos (registrados, não bloqueiam)

- **Nomes antigos:** a spec não reescreve `Tenant.nome` existentes (spec.md:75-76). As saídas
  continuam seguras contra injeção **independentemente** da regra de escrita: HTML escapado,
  header normalizado pelo nodemailer, React escapa, `wa.me` codificado. Um nome antigo com bidi
  segue disfarçando texto, mas isso já existe hoje e é visível só pela consulta ao banco
  (`/db-query`).
- **Cadastros pendentes na virada:** `CadastroPendente.nomeEstabelecimento` gravado antes do
  deploy vira `Tenant.nome` na confirmação sem nova validação (`ConfirmarCadastroService.ts:80-83`).
  A janela é o TTL da confirmação (`IniciarCadastroService.ts:98`). É aceitável. Se quiserem
  fechar, basta rodar `NomeEstabelecimento.safeParse` também na confirmação.
- **Rate-limit em `MemoryStore`:** zera no restart e multiplica por instância. É o padrão da casa
  (nenhum limiter define `store`) e, para 10/dia, é suficiente em v1.
- **O limiter conta os 400 e o no-op:** ele vem antes do `parse`, então 10 tentativas com typo
  travam o dono por 24h. Não é invariante, é UX. Sugestão: `skipFailedRequests: true`, porque o
  400 é barato e o que se quer limitar é a escrita efetiva.
- **Latência do Stripe:** "o teto é o do SDK" (plan.md:19) significa até ~80 s de espera no `PUT`
  com o Stripe degradado, e o lojista tende a clicar de novo, gastando cota. Sugestão: passar
  `{ timeout: 5000, maxNetworkRetries: 0 }` como opção de request no `customers.update`.
- **Phishing pelo domínio da Aurea via reservas públicas com e-mail de terceiros:** é
  **pré-existente** (o nome já é livre no cadastro, que é anônimo). A 0016 não o amplia, exceto
  pelo A1. Vale item de roadmap sobre a confirmação de e-mail do consumidor.

## 5. Histórico append-only — GO com ajustes

A garantia proposta é uma **varredura de fonte** por `historicoNomeEstabelecimento.(update|…)` e
por SQL cru (plan.md:118-120, no padrão de `core/admin/routes.gate.spec.ts:213-234`). Ela é
insuficiente em três pontos que o plano cria e que a `AuditoriaAdmin` não tinha:

**A4 — A relação com `Tenant` abre escrita aninhada, e a varredura não a vê.**
O plano diz "+ a relação com `Tenant`" (plan.md:94). A `AuditoriaAdmin` **não** tem relação
(`schema.prisma:643-666`, `tenantId` é `String?` solto), e é por isso que a varredura por nome de
model basta lá. Aqui, com o back-relation em `Tenant`, é possível escrever
`prisma.tenant.update({ where: { id }, data: { historicoNomes: { deleteMany: {} } } })`.
Isso apaga o histórico sem que a string `historicoNomeEstabelecimento.` apareça em lugar nenhum.

*Ajuste:* a varredura deve incluir o **nome do campo de relação** em `Tenant`, com qualquer
`delete|deleteMany|set|update|updateMany|upsert|disconnect` aninhado. A alternativa mais simples é
não declarar relação nenhuma (FK só no SQL da migration, ou `tenantId` solto + índice, como na
`AuditoriaAdmin`).

**A5 — `onDelete` não especificado: o padrão da casa é `Cascade`.**
As relações com `Tenant` usam `onDelete: Cascade` (`schema.prisma:79,400`). Copiado aqui, apagar
um tenant apaga o histórico junto. E `alteradoPor`, se virar relação com `User` no mesmo padrão
(`schema.prisma:508`), faz o histórico sumir quando o usuário é apagado. Hoje não há caminho de
produção que apague tenant, mas a propriedade append-only não pode depender disso.

*Ajuste:* `onDelete: Restrict` na relação com `Tenant` (se houver), e `alteradoPor` como `String`
**sem** relação com `User`. Um autor apagado não pode apagar a trilha nem ser impedido de sair.

**A6 — `nomeAnterior` é lido fora da transação: corrida de duas abas gera um histórico falso.**
O passo 1 (`findUnique`) e o no-op (passo 2) acontecem **antes** do `$transaction`
(plan.md:9-16). Com dois `PUT` concorrentes do mesmo dono, `A→B` e `A→C`, as duas leituras veem
`A`, e as duas transações gravam `nomeAnterior: "A"`. O banco termina com `C` e a trilha diz
`A→B` e `A→C`, sem nunca mostrar `B→C`. É uma trilha que mente, e é exatamente o que um histórico
existe para não fazer. Pelo mesmo motivo, as duas chamadas ao Stripe podem chegar fora de ordem, e
o customer fica com `B` enquanto o banco tem `C`. Isso é cosmético (C7).

*Ajuste:* ler o nome atual **dentro** da transação, com lock (`SELECT … FOR UPDATE` via
`$queryRaw` sobre `tenants`, que não é a tabela protegida) ou com um update condicional
(`tenant.updateMany({ where: { id, nome: atual } })` e contagem 1, senão reler ou devolver 409).
Acrescentar um teste H12 para a corrida, ou pelo menos para o update condicional. Para o Stripe,
mandar o nome **relido depois do commit**, ou aceitar a divergência explicitamente em C7.

**Opcional (defesa no banco):** um trigger `BEFORE UPDATE OR DELETE` que lança exceção em
`historico_nome_estabelecimento`. Fecha também o caminho da `/db-query` com credencial de escrita
e de scripts fora de `src/`/`scripts/`. Não é exigido em v1.

---

## Ajustes exigidos antes de implementar

| # | Onde | O quê |
|---|---|---|
| A1 | contracts (`NomeEstabelecimento`) + Z3 | Recusar `\p{Zl}\p{Zp}` (`U+2028`/`U+2029`) |
| A2 | contracts + Z4 | Regex com escapes `\uXXXX`, nunca caractere invisível literal |
| A3 | contracts + Z-novo | Exigir `[\p{L}\p{N}]`; recusar `U+200B`, `U+2060`, `U+FEFF`, `U+00AD` (manter ZWJ) |
| A4 | schema + `historico.gate.spec.ts` | Sem back-relation em `Tenant`, ou varredura cobrindo escrita aninhada pelo campo de relação |
| A5 | schema | `onDelete: Restrict` (se houver relação); `alteradoPor` sem FK para `User` |
| A6 | `AlterarNomeEstabelecimentoService` + teste | Ler `nomeAnterior` dentro da transação, com lock ou update condicional |

Recomendados (não bloqueiam): teste da ordem do stack do `PUT`; `skipFailedRequests` no
`rateLimitNome`; timeout curto no `customers.update`; revalidar o nome na confirmação do cadastro.
