# Plano — [0050] Aplicar de novo a alavanca quando a cobrança não acompanha o status

- Spec: [`spec.md`](./spec.md) (rascunho, D1–D5 recomendadas). Crítica: [`critique.md`](./critique.md); guarda:
  [`invariantes-guard.md`](./invariantes-guard.md).
- Ordem: contracts → api → admin → docs. Nenhuma migration, nenhuma rota nova.

## 1. Contrato primeiro (`packages/contracts/src/core/admin.ts`)

**L2.** Em `TenantAdminDetalhe.cobranca`, depois de `cobrancaPausada`:

```ts
/**
 * A assinatura tem cobrança viva no Stripe que a pausa alcança (core/0050, #230): id da assinatura gravado E espelho
 * `status = "ativa"` (`active`/`trialing`/`past_due`). É o MESMO filtro da varredura da reconciliação
 * (`convergirCobrancas`), e por isso decide o destaque "cobrança fora do status" no admin.
 *
 * ⚠️ Alargamento da L2 por um BOOLEANO derivado: nem o `stripeSubscriptionId` nem o `status` cru saem daqui.
 */
cobravelNoStripe: z.boolean(),
```

Obrigatório: api e admin saem juntos, e o admin faz `TenantAdminDetalhe.parse` (`lib/api/tenants.ts:45`).

**E1.** Em `AlterarStatusTenantInput` (o `SuspenderTenantInput` herda pelo `.extend`):

```ts
/**
 * A tela pede para REPETIR a ação no status atual (core/0050, C5): a api responde `409 STATUS_MUDOU`, sem escrever,
 * se o status já não é o pedido. É o que impede uma tela velha de transformar "de novo" na ação oposta.
 */
repeticao: z.literal(true).optional()
```

`.strict()` continua. Testes em `packages/contracts/src/core/admin.spec.ts`: as fixtures da L2 (`:164-185`,
`:216-233`) ganham `cobravelNoStripe`; casos novos "L2 exige `cobravelNoStripe`", "E1 aceita `repeticao: true`",
"E1 recusa `repeticao: false`/string". Build do contracts depois (memória: `dist` velho).

## 2. api

### 2.1 L2 — `apps/api/src/core/admin/services/leitura/DetalharTenantService.ts`

- `select` da `subscription` (`:73-86`): `stripeSubscriptionId: true`.
- literal da `cobranca` (`:120-133`): `cobravelNoStripe: Boolean(sub.stripeSubscriptionId) && sub.status === "ativa"`,
  comentário apontando `core/subscriptions/services/ReconciliarAssinaturasService.ts:271-279`. Sem spread.
  `Boolean(...)` e não `!== null`: num mock sem o campo, `undefined !== null` daria `true`.
- docstring do topo: item "core/0050".

### 2.2 E1 — `routes.ts` (`:174-202`) e `AlterarStatusTenantService.ts`

- As duas rotas desestruturam `repeticao` e o repassam a `execute`.
- `Entrada` ganha `repeticao?: boolean`. Logo depois do `404` e **antes** do ramo `tenant.status === novoStatus`:
  ```ts
  // core/0050 (C5): a repetição nunca vira a ação oposta. Sem escrita, sem auditoria, sem Stripe.
  if (repeticao && tenant.status !== novoStatus) {
    throw new AppError("O status deste estabelecimento mudou. Confira e tente de novo.", 409, "STATUS_MUDOU");
  }
  ```
- Docstring da classe: um parágrafo "core/0050".

### 2.3 Testes e gate

- `routes.gate.spec.ts`:
  - chave nova na lista da `cobranca` (`:341-351`), comentário "core/0050: booleano derivado";
  - trava de texto nova (invariantes-guard 4): em `DetalharTenantService.ts`, `stripeSubscriptionId` aparece só no
    `select` e em `Boolean(sub.stripeSubscriptionId)` (contar ocorrências = 2), e nenhum `...sub`, `...situacao`,
    `...conta` no arquivo.
- `admin.http.spec.ts`:
  - `CHAVES_COBRANCA` (`:1006`) ganha `cobravelNoStripe`;
  - teste novo "[core/0050] `cobravelNoStripe` segue o filtro da varredura", com mock `stripeSubscriptionId:
    "sub_teste_0050"`: `ativa` + id ⇒ `true`; `ativa` sem id ⇒ `false`; `trial` + id ⇒ `false`; `cancelada` + id ⇒
    `false`. Em todos: `Object.keys(res.body.cobranca)` = `CHAVES_COBRANCA`, `JSON.stringify(res.body)` sem `sub_` nem
    `stripeSubscriptionId`; no `ativa` + id, `Object.keys(res.body)` = `CHAVES_L2` (invariantes-guard 3);
  - teste novo "[core/0050] repetição": `reativar` com `repeticao: true` num suspenso ⇒ `409 STATUS_MUDOU`, e nenhum
    `tenant.update`, nenhuma auditoria, nenhuma convergência, nenhum aviso; `suspender` com `repeticao: true` num ativo
    ⇒ o mesmo; `suspender` com `repeticao: true` num suspenso ⇒ `200` `semEfeito: true`, convergência chamada, aviso
    não chamado; corpo com `repeticao: false` ⇒ `400`.

## 3. admin

### 3.1 `lib/visual.ts` (+ `visual.spec.ts`)

```ts
export function cobrancaForaDoStatus(detalhe: Pick<TenantAdminDetalhe, "status" | "cobranca">): boolean {
  if (!detalhe.cobranca?.cobravelNoStripe) return false;
  return (detalhe.status === "suspenso") !== detalhe.cobranca.cobrancaPausada;
}
```

Docstring reescrita (o critério é o da varredura; supera o D2 da 0049). `FRASE_COBRANCA` sai da página e vem para cá
(exportada, mesma forma). Nova `fraseDaRepeticao(cobranca): { tom: "sucesso" | "info"; texto }` (C4), `Record`
exaustivo, reutilizando `FRASE_COBRANCA` para `pausada`/`retomada`/`pendente`.

Testes: o bloco de `cobrancaForaDoStatus` reescrito sem `assinatura:` nos literais (crítica 2): acusa nos dois
sentidos com `cobravelNoStripe: true`; não acusa quando acompanha; não acusa com `false` (#231); `cobranca: null` ⇒
`false`. `fraseDaRepeticao`: os cinco resultados.

### 3.2 `lib/textosErro.ts` (+ spec)

`STATUS_MUDOU: "O status deste estabelecimento mudou desde que a tela foi aberta. Confira e tente de novo."`.

### 3.3 `components/MotivoModal.tsx`

- Prop `categoriaSoNaTrilha?: boolean`: troca a legenda "Categoria (o dono lê no e-mail)" (`:136`) por "Categoria
  (fica só na trilha)" e o erro (`:98`) por "Escolha a categoria." (crítica 1).
- Docstring de `aviso` (`:14`, "Usado só no suspender") corrigido.

### 3.4 `hooks/useAlterarStatus.ts`

- Entrada ganha `repeticao?: boolean`, repassado ao corpo (`suspenderTenant`/`reativarTenant` já recebem o input do
  contrato).
- `onError`: se `codigoErro(e) === "STATUS_MUDOU"`, invalida o detalhe (a tela relê e mostra o status novo).

### 3.5 `pages/TenantDetalhePage.tsx`

- Estado: `acaoAberta: { status: TenantStatus; repeticao: boolean } | null`. Os botões de cima abrem
  `{ status: oposto, repeticao: false }`; o da caixa, `{ status: tenant.status, repeticao: true }`.
- `Sinal` ganha `children?: ReactNode` (embaixo da nota). Na caixa "Cobrança pausada", com `foraDoStatus`:
  `<Button variant="outline" size="sm" className="mt-2 border-amber-400 text-amber-900 hover:bg-amber-100"
  disabled={alterarStatus.isPending}>` "Suspender de novo" / "Reativar de novo".
- `MotivoModal` na repetição: título e `textoConfirmar` = o rótulo; `perigo` falso; `pedirCategoria` e
  `categoriaSoNaTrilha` ao suspender; aviso conforme C3 (comum + suspender: sessões; reativar: cobrança de ciclo novo).
- `confirmar`: manda `repeticao` à mutação. `onSuccess`: `if (acao.repeticao && saida.semEfeito)` ⇒
  `fraseDaRepeticao(saida.cobranca)` e retorna; senão, o código de hoje intacto. (Com C5, `repeticao && !semEfeito`
  não acontece; o ramo de hoje cobre por segurança.) `onError`: `textoDoErro`.
- Comentários que deixam de ser verdade (crítica 6): `:368-371`, `:377-380`; a nota `:387` passa a terminar em "… a
  SeabraTech é avisada. Para acertar agora, aplique de novo."
- O `cobravelNoStripe` não vira linha na tela (é critério, não informação).

## 4. docs

- `specs/system/invariantes.md` (frase da L2, `:26-28`): "e, desde a 0050, o booleano `cobravelNoStripe` (derivado;
  nunca o id nem o status cru)".
- `specs/system/context-map.md` §2b (`:52-53`): a mesma menção.
- `specs/system/roadmap.md`: #230 ▶ (✅ no merge); nota no #231 ("a tela resolvida pela 0050; o aviso no script
  continua"); itens novos na seção BJ a partir do número livre (conferir as branches abertas): teto de taxa nas
  escritas autenticadas do admin; desfecho da cobrança na trilha da E1.
- `apps/admin/CLAUDE.md`: nada (nenhuma regra nova do app).

## Verificação das invariantes

| Invariante | Como fica garantida | Evidência |
|---|---|---|
| 1. Isolamento | L2 continua lendo a `Subscription` por `tenantId_moduleKey`; o alargamento é um booleano no literal. Do lado da api: teste HTTP com o id no mock (chaves exatas + corpo sem `sub_`) e trava de texto contra spread. Do contrato: gate de chaves. | `DetalharTenantService.ts:73-86,120-133`; `routes.gate.spec.ts:325-357`; `admin.http.spec.ts:992-1065` |
| 1. Lista fechada | Nenhuma rota, serviço ou leitura nova: 16 rotas, seis leituras. A E1 ganha só uma recusa antecipada. | `routes.gate.spec.ts:300-303` |
| 2. Entitlement | N/A. | — |
| 3. Superfície | Só `/admin/*` com `ensureAdmin` e auditoria. ⚠️ Sem rate-limit nas escritas autenticadas (só no login, `routes.ts:98-131`); resíduo declarado. | `routes.ts` |

## Verificação de premissas

| # | Premissa | ✅/❌ | Evidência |
|---|---|---|---|
| P1 | A E1 com o status igual ao atual converge a cobrança e devolve o desfecho. | ✅ | `AlterarStatusTenantService.ts:135-152` |
| P2 | A repetição não manda e-mail ao dono. | ✅ | `avisar.execute` só em `:173`; `admin.http.spec.ts:960-962` |
| P3 | A convergência aplica o estado do Stripe ao espelho no caminho normal (`cobrancaPausada` escrito). | ✅ com R5 | `ConvergirCobrancaDoTenantService.ts:114-118`; `AplicarAssinaturaStripeService.ts:136` |
| P4 | A varredura seleciona `moduleKey ∧ stripeSubscriptionId ≠ null ∧ status = ativa ∧ divergência`. | ✅ | `core/subscriptions/services/ReconciliarAssinaturasService.ts:271-279` |
| P5 | Carência e vencido do pagante saem de `status = ativa` com o período passado. | ✅ | `assinatura.ts:213-236, 270-291` |
| P6 | O Ressincronizar não serve num suspenso. | ✅ | `RessincronizarAssinaturaTenantService.ts:134-135` |
| P7 | Suspender exige categoria; as entradas são estritas. | ✅ | `admin.ts:344-348, 361-364`; `routes.ts:175,191` |
| P8 | O script do dev grava `ativa` sem escrever o id (não o zera). | ✅ | `scripts/assinatura.ts:107-113, 235-238` |
| P9 | O admin valida a L2 pelo zod do contrato. | ✅ | `lib/api/tenants.ts:45` |
| P10 | O admin não relê ao focar a janela (tela velha é o caso comum). | ✅ | `apps/admin/src/main.tsx:41` |
| P11 | Não há rate-limit nas rotas autenticadas do admin. | ✅ (declarado) | `routes.ts:98-131`; `adminRateLimiter.ts:57-100` |

## Riscos

- R1–R5 da spec. `dist` do contracts velho ⇒ rebuildar. Rollback: reverter a branch; sem migration nem dado gravado.
