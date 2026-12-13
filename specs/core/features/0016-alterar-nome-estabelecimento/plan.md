# Plano — [0016] Alterar o nome do estabelecimento

## Design técnico

### Fluxo da escrita
`PUT /estabelecimento/nome` → `ensureAuthenticated` → `withTenant` → `ensurePapel("owner")` →
`rateLimitNome` (chave = `req.tenant.id`) → `AlterarNomeEstabelecimentoInput.parse(req.body)` →
`AlterarNomeEstabelecimentoService.executar({ tenantId: req.tenant.id, userId: req.user.id, nome })`:

1. `tenant.findUnique({ where: { id: tenantId }, select: { nome, slug, stripeCustomerId } })`.
   Se não existir, `404 TENANT_NOT_FOUND`, o que só acontece numa corrida com uma deleção.
2. Se `atual.nome === nome` → devolve `{ nome, slug }` **sem** escrever nada (C6).
3. `$transaction(tx => { tx.tenant.update({ where: { id: tenantId }, data: { nome } });
   tx.historicoNomeEstabelecimento.create({ data: { tenantId, nomeAnterior: atual.nome,
   nomeNovo: nome, alteradoPor: userId } }) })`.
4. **Depois** do commit: `sincronizarNomeNoStripe(stripeCustomerId, nome)`, que é **aguardado, mas
   fail-open**. Se `!cobrancaConfigurada() || !stripeCustomerId`, retorna. Senão
   `obterStripe().customers.update(id, { name: nome })` dentro de `try`, e o `catch` só registra
   em log (`console.warn` com o `tenantId`, sem o nome). A chamada é aguardada para que os testes
   sejam determinísticos. O teto de latência é o do SDK.
5. Devolve `{ nome, slug }`.

### Leitura
`GET /estabelecimento` → `ensureAuthenticated` → `withTenant` → `ObterEstabelecimentoService`, que
faz `tenant.findUnique({ where: { id: req.tenant.id }, select: { nome, slug } })`.

### `ensurePapel(...papeis)` (`shared/http/middlewares/ensurePapel.ts`)
Devolve um middleware que exige `req.user` e `papeis.includes(req.user.role)`. Senão responde
`AppError("Só o dono da conta pode fazer isto.", 403, "PAPEL_INSUFICIENTE")`. Sem `req.user`
responde `401 UNAUTHENTICATED`, como defesa: nunca vem antes do `ensureAuthenticated`. É montado
**depois** de `withTenant`, para um tenant suspenso continuar respondendo 404 igual às outras
rotas.

### `rateLimitNome` (`core/tenants/http/rateLimitNome.ts`)
`express-rate-limit`, com **10 por 24 horas**, `keyGenerator: req.tenant?.id ?? req.ip`, no padrão
de `rateLimitAssinatura.ts:37-57` e montado depois de `withTenant`. A mensagem vai com
`code: "RATE_LIMITED"`.

## Mudanças no contrato (@aurea/contracts) — `packages/contracts/src/core/index.ts`

```ts
/** Controles C0/C1 (inclui \r \n \t) e controles bidirecionais de disfarce (D5). */
const CONTROLE_OU_BIDI = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

/** Nome do estabelecimento — fonte ÚNICA da regra (cadastro e alteração). */
export const NomeEstabelecimento = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .refine((v) => !CONTROLE_OU_BIDI.test(v), {
    message: "O nome não pode ter quebras de linha nem caracteres de controle."
  });

export const AlterarNomeEstabelecimentoInput = z.object({ nome: NomeEstabelecimento }).strict();
export const Estabelecimento = z.object({ nome: z.string(), slug: z.string() });
```

`OnboardingInput.nomeEstabelecimento: NomeEstabelecimento`. O `superRefine` de senha lê
`valor.nomeEstabelecimento`, que agora chega **com trim**, e isso é neutro para a regra.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | O tenant sai de `withTenant` ← `req.user.tenantId` (da linha do banco). O body é `.strict()` só com `nome`. `update`/`findUnique` por `where: { id: req.tenant.id }`, e o histórico grava `tenantId: req.tenant.id` | `withTenant.ts:18-31`, `ensureAuthenticated.ts:112-116`; testes H3/H4 |
| Entitlement | Não se aplica (dado de conta, core), como `/assinatura`. Suspenso → 404 pelo `withTenant` | `core/subscriptions/routes.ts:19-31`; teste H7 |
| Superfície pública endurecida | As rotas são privadas, mas o dado é **exibido** no público: validação endurecida (C4), rate-limit na escrita (C8), e o HTML do e-mail já é escapado | `RenderizarNotificacaoService.ts:205-209`; testes Z1–Z6, H8 |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| P1: `req.user.role` vem do banco, não do token | ✅ | `ensureAuthenticated.ts:67-72,112-116` |
| P2: `withTenant` popula `req.tenant.id` e barra suspenso | ✅ | `withTenant.ts:18-31` |
| P3: `agendar`, e-mails e WhatsApp leem o nome do banco a cada chamada, sem cache no servidor | ✅ | `ObterPersonalizacaoPublicaService.ts:19-31`, `RenderizarNotificacaoService.ts:70-74` |
| P4: `obterStripe()` e `cobrancaConfigurada()` permitem um best-effort sem 503 | ✅ | `StripeClient.ts:32-48`; precedente `ObterAssinaturaService.ts:113-130` |
| P5: não existe `customers.update` hoje (nada a conciliar) | ✅ | busca na api |
| P6: não existe `ensureRole` do lado do lojista, e o código 403 de papel é novo | ✅ | `ensureAdmin.ts:10-13`; `errorHandler`/códigos |
| P7: os testes HTTP controlam o papel por `usuarioDaSessao({ role })` | ✅ | `shared/testing/sessao.ts:52-60` |
| P8: `OnboardingInput` é `ZodEffects` e troca de campo não quebra consumidores | ✅ | `contracts/core/index.ts:231-245`; `zodResolver` no `OnboardingPage.tsx:51` e `.parse` na api |
| P9: no painel, só `lib/sessao.ts` escreve a sessão; a query nova tem chave própria e é limpa na troca de sessão pela 0014 | ✅ | `sessao.gate.spec.ts` G1/G2; `limparDadosDaSessao` remove tudo exceto `AUTH_ME` |

## Arquivos por app (criar/alterar)
### contracts
- `src/core/index.ts`: `NomeEstabelecimento`, `AlterarNomeEstabelecimentoInput`, `Estabelecimento`;
  `OnboardingInput` usa o novo.
- Testes (onde a suíte de contracts mora): Z1 trim; Z2 limites 1/2/120/121 **depois** do trim;
  Z3 `\n`, `\r`, `\t`, `\u0000`, `\u007F` recusados; Z4 `\u202E`, `\u2066` recusados; Z5 acentos,
  emoji com ZWJ (`👨‍👩‍👧`), `&`, `'` e aspas aceitos; Z6 `.strict()` recusa `{ nome, tenantId }`.
### api
- `prisma/schema.prisma`: `model HistoricoNomeEstabelecimento { id uuid, tenantId, nomeAnterior,
  nomeNovo, alteradoPor (userId), criadoEm @default(now()), @@index([tenantId, criadoEm]),
  @@map("historico_nome_estabelecimento") }` + a relação com `Tenant`. Migration
  `<ts>_0016_historico_nome_estabelecimento`.
- `src/shared/http/middlewares/ensurePapel.ts` + `ensurePapel.spec.ts`.
- `src/core/tenants/routes.ts`, montada em `shared/http/routes.ts` como `/estabelecimento`.
- `src/core/tenants/http/rateLimitNome.ts`.
- `src/core/tenants/services/ObterEstabelecimentoService.ts`,
  `AlterarNomeEstabelecimentoService.ts`.
- `src/core/tenants/estabelecimento.http.spec.ts` (supertest, `prismaMock`, `$transaction` com `tx`):
  - H1: `GET` como `operador` → 200 `{ nome, slug }`, e o `findUnique` usou `id: "t1"`.
  - H2: `PUT` sem sessão → 401.
  - H3: `PUT` como `owner` → 200. `tx.tenant.update` teve `where: { id: "t1" }`, e
    `tx.historicoNomeEstabelecimento.create` teve `tenantId: "t1"`, `nomeAnterior`, `nomeNovo`
    e `alteradoPor: "u1"`.
  - H4: um `tenantId` no body é recusado (400) e nada é escrito.
  - H5: `PUT` como `admin` e como `operador` → 403 `PAPEL_INSUFICIENTE`, sem escrita. O papel vem
    do `usuarioDaSessao({ role })`, **com o token dizendo `owner`**, o que prova que a decisão é
    do banco.
  - H6: mesmo nome depois do trim → 200 e **zero** escrita.
  - H7: tenant suspenso → 404 `TENANT_NOT_FOUND`, sem escrita.
  - H8: o 11º `PUT` do mesmo tenant na janela → 429.
  - H9: `\n` no nome → 400, sem escrita.
  - H10: Stripe configurado com `stripeCustomerId` → `customers.update(id, { name })` chamado
    **depois** da transação. Se o Stripe lança → mesmo assim 200, e o nome gravado.
  - H11: sem `stripeCustomerId`, ou cobrança não configurada → `customers.update` não é chamado.
- `src/core/tenants/historico.gate.spec.ts`: nenhum
  `historicoNomeEstabelecimento.(update|updateMany|delete|deleteMany|upsert)` nem SQL cru sobre a
  tabela em `src/` e `scripts/` (padrão de `core/admin/routes.gate.spec.ts:213-234`).
### painel
- `src/lib/api/estabelecimento.ts`: `obterEstabelecimento`, `alterarNomeEstabelecimento`.
- `src/hooks/useEstabelecimento.ts`: `KEY = ["estabelecimento"]`; a mutação faz
  `onSuccess: (data) => qc.setQueryData(KEY, data)` **síncrono** (premissa da época, 0014).
- `src/pages/agendamento/PersonalizacaoPage.tsx`: card "Estabelecimento" **antes** do form de
  personalização, com form próprio. Campo nome e link público só leitura. Salvar com o
  `ConfirmarAlteracoesModal` (de → para), badge de não salvo e toast. Para quem não é `owner`,
  o campo fica desabilitado com a dica (C2). A prévia troca "Seu estabelecimento" pelo nome real.
- `src/components/ReservaDetalheSheet.tsx`: `useEstabelecimento().data?.nome` no lugar de
  `useAuth().tenant?.nome`.
### agendar
Nenhum.

## Ordem de execução
contracts (+ testes, build) → api (migration → `ensurePapel` → services → rotas → testes) →
painel → typecheck/lint/test/build de tudo → roadmap (histórico visível na admin/lojista = item
novo).

## Riscos / rollback
- **A migration só cria tabela.** Não mexe em `tenants`, e o rollback é um `DROP TABLE`.
- **Endurecer `OnboardingInput`** recusa no cadastro o que antes passava (quebra de linha no nome).
  É o objetivo, e nenhum usuário legítimo digita `\n` num input de linha única.

## Revisão pós-validadores (critique GO com ajustes + invariantes-guard GO com ajustes)

Nenhum NO-GO. Pela regra de gates do Augusto, os ajustes entram direto e a implementação segue.
**Prevalece sobre o texto acima** onde divergir.

- **Contrato em arquivo próprio:** `packages/contracts/src/core/estabelecimento.ts` +
  `estabelecimento.spec.ts` (convenção de um arquivo por tema). A regra do nome fica **mais
  estrita** que a do rascunho (guard A1/A3, critique 7):
  - recusa `\p{Cc}`, os bidi `U+202A–U+202E` e `U+2066–U+2069`, as marcas `U+200E`, `U+200F` e
    `U+061C`, os separadores de linha/parágrafo `U+2028` e `U+2029`, e os invisíveis `U+200B`,
    `U+2060` e `U+FEFF`. **Mantém** o ZWJ `U+200D` (emoji) e o ZWNJ `U+200C` (escritas como o persa);
  - exige **ao menos uma letra ou dígito** (`\p{L}|\p{N}`), então um nome só de invisíveis ou só
    de pontuação é recusado;
  - mensagens em PT-BR para `min`/`max`/controle;
  - ⚠️ **o regex é escrito com escapes `\uXXXX` no fonte**, nunca com o caractere literal (critique
    5 / Trojan Source). Conferir com `grep -P` por bytes invisíveis depois de escrever. Um teste
    estrutural lê o próprio fonte do contrato e reprova caracteres invisíveis literais.
- **Corrida entre duas abas (guard A6, critique 9):** a leitura do nome anterior vai **para dentro**
  da transação, e o update vira **condicional**:
  `tx.tenant.updateMany({ where: { id, nome: anterior }, data: { nome } })`. Com `count === 0`,
  responde `409 NOME_ALTERADO_EM_PARALELO`, e o histórico fica sempre encadeado (A→B, B→C).
- **Histórico sem relação Prisma com `Tenant`** (guard A4/A5): como a `AuditoriaAdmin`, só
  `tenantId` e `alteradoPor` como colunas, sem FK e sem `onDelete`. Sem relação, não há escrita
  aninhada `tenant.update({ historico: { deleteMany } })` nem cascata que apague a trilha. O gate
  append-only varre `historicoNomeEstabelecimento.(update|updateMany|delete|deleteMany|upsert)`
  e SQL cru sobre `historico_nome_estabelecimento`, com o helper `fontes` copiado para o próprio
  arquivo.
- **Stripe (critique 1/11, guard):** `customers.update(id, { name }, { timeout: 5000,
  maxNetworkRetries: 0 })`, com o `try` envolvendo **também** o `obterStripe()`. O H10 lança um
  `Stripe.errors.StripeError` de verdade e espera 200.
- **Rate-limit:** `skipFailedRequests: true`, para que erros de digitação (400) não queimem a cota
  do dono. Nos testes, `resetKey("t1")` no `beforeEach`, e o H8 também confirma que o `t2` segue
  com 200.
- **H1 forte:** asserta a chamada do **service**, com `select: { nome: true, slug: true }`.
- **`ensurePapel(...papeis: UserRole[])`** com mensagem genérica ("Seu papel nesta conta não permite
  esta ação.").
- **Services usam `execute`** (convenção do repo).
- **Cadastro pendente antigo (critique 8):** `ConfirmarCadastroService` revalida
  `pendente.nomeEstabelecimento` com `NomeEstabelecimento` antes de criar o tenant. Se reprovar,
  `400 NOME_INVALIDO` pedindo para refazer o cadastro. O caso é estreito (links de 24h), e travar
  é melhor que gravar o nome ruim.
- **Onboarding:** a mensagem de erro do nome passa a vir do zod (`errors.nomeEstabelecimento.message`)
  em vez do texto fixo "ao menos 2 letras".
- **Painel:** os hooks novos ficam antes do `return` antecipado da página. O card tem form, badge e
  anel próprios. O link público usa o mesmo `VITE_AGENDAR_URL` do onboarding. Um gate estático
  garante que `ReservaDetalheSheet` não lê mais `tenant?.nome`, e o comentário de
  `mensagensWhatsApp.ts:33` é atualizado.
- **DoD manual:** colar um **TAB** ou um caractere bidi (o input de uma linha já descarta o `\n`).
- **Nomenclatura:** "core/0016" nos commits e no roadmap (o `module:agendamento/0016` já existe).
