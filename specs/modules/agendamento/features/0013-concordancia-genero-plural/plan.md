# Plano — [0013] Concordância de gênero e número nos textos do `agendar`

## Design técnico

A tela pública já recebe, por tenant, `servicoGenero`/`profissionalGenero` e o dicionário
`Rotulos` (singular + plural). O artigo definido já concorda via
`artigoDefinido(genero, plural)`. Faltam os **demais determinantes** e o **plural por
quantidade**. A solução é acrescentar **helpers puros** ao mesmo módulo de contratos e
**compor** os textos do `agendar` com eles.

Princípios:

1. **A flag decide, não a grafia.** Os determinantes (`possessivo`, `outro`, `nenhum`)
   concordam pelo `GeneroTermo` explícito → acertam rótulos regulares e irregulares.
2. **Plural do rótulo é dado, não derivação.** Usa-se `servicoPlural`/`profissionalPlural`
   já configurados. A escolha singular↔plural **por quantidade** é `porQuantidade(n, …)`.
3. **Sem particípio flexionado.** O estado vazio é reescrito para depender só de
   determinante, evitando um flexionador de sufixo frágil.
4. **Gramática em contracts, ortografia em agendar.** Flexão (gênero/número) mora junto de
   `artigoDefinido`; `capitalizar()` (determinante em início de frase) fica em
   `apps/agendar/src/lib/format.ts`.

### Mapa de aplicação (`apps/agendar/src/pages/AgendarPage.tsx`)

| Linha | Hoje | Depois |
|---|---|---|
| 308 | `` `Seus ${rotulos.servicoPlural}` `` | `` `${capitalizar(possessivo(servicoGenero, true))} ${rotulos.servicoPlural}` `` |
| 310 | `` `Nenhum ${rotulos.servico} adicionado ainda.` `` | `` `Você ainda não adicionou ${nenhum(servicoGenero)} ${rotulos.servico}.` `` |
| 353 | `` `Adicionar outro ${rotulos.servico}` `` | `` `Adicionar ${outro(servicoGenero)} ${rotulos.servico}` `` |
| 427 | `` `${itens} ${rotuloCarrinho} no carrinho` `` | usar `porQuantidade(itens, rotulos.servico, rotulos.servicoPlural)` |

Sem mudança: L199/L239 (já usam `artigoDefinido`), L352 (`Limite de 5 …` sempre plural).
No L427 o componente `Passos` passa a receber **singular e plural** (hoje recebe só
`rotuloCarrinho`); ajuste local de props.

## Mudanças no contrato (@aurea/contracts)

Novas funções puras em `packages/contracts/src/modules/agendamento/index.ts`, logo após
`artigoDefinido` (mesmo estilo/JSDoc). Nenhum schema/DTO novo.

```ts
/** Possessivo de 2ª pessoa concordando em gênero e número: seu/sua/seus/suas. */
export function possessivo(genero: GeneroTermo, plural = false): string {
  if (genero === "f") return plural ? "suas" : "sua";
  return plural ? "seus" : "seu";
}

/** "outro" concordando em gênero e número: outro/outra/outros/outras. */
export function outro(genero: GeneroTermo, plural = false): string {
  if (genero === "f") return plural ? "outras" : "outra";
  return plural ? "outros" : "outro";
}

/** "nenhum" concordando em gênero: nenhum/nenhuma. */
export function nenhum(genero: GeneroTermo): string {
  return genero === "f" ? "nenhuma" : "nenhum";
}

/** Escolhe o rótulo pela quantidade: |n| === 1 → singular, senão → plural. */
export function porQuantidade(n: number, singular: string, plural: string): string {
  return Math.abs(n) === 1 ? singular : plural;
}
```

`capitalizar` em `apps/agendar/src/lib/format.ts`:

```ts
/** Primeira letra maiúscula (determinante em início de frase). */
export function capitalizar(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
```

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Helpers são funções puras; gênero/rótulos já vêm resolvidos por tenant. Nenhuma query nova, nenhum acesso a dado. | `ObterPersonalizacaoPublicaService.ts:18-31` filtra por `tenantId` (via `withTenant`/slug); `agendar` consome via `PersonalizacaoContext.tsx` → `AgendarPage.tsx:44`. |
| Entitlement | Nenhuma rota nova. Personalização/serviços públicos já passam por `ensureEntitlement("agendamento")`; feature é render no cliente sobre dados já entregues. | Rotas públicas do módulo (0003/0008) já protegidas; esta feature não toca em rotas. |
| Superfície pública endurecida | Sem nova entrada/endpoint. Renderiza campos já expostos (exposição mínima) e já validados na escrita: `GeneroTermo` enum zod fechado; rótulos `max(40)`/`.strict()`. Strings renderizadas como texto (React escapa) — sem `dangerouslySetInnerHTML`. | `contracts .../index.ts` `GeneroTermo`, `RotulosInput.strict()`; `AgendarPage.tsx` interpola em JSX/atributos de texto. |

## Verificação de premissas

| Premissa | Estado | Prova |
|---|---|---|
| `servicoGenero`/`profissionalGenero` existem e chegam ao `agendar` | ✅ | `PersonalizacaoPublica` (contracts) → `ObterPersonalizacaoPublicaService.ts:31` → `PersonalizacaoContext.tsx:10-19` → `AgendarPage.tsx:44`. |
| Rótulo tem **plural** e é configurável | ✅ | `Rotulos.servicoPlural/profissionalPlural` (contracts); painel `PersonalizacaoPage.tsx:30-39` (`CHAVES`/`ROTULO_LABEL`). |
| Não precisa migration | ✅ | `schema.prisma:205-212` já tem `servicoGenero/profissionalGenero` e `rotulos Json`. |
| `contracts` roda testes | ✅ | `packages/contracts/package.json` → `"test": "vitest run"` (vitest é devDep). Primeiro arquivo de teste do pacote. |
| `GeneroTermo` é o tipo do parâmetro dos helpers | ✅ | `contracts .../index.ts` `export type GeneroTermo`. |

Nenhuma premissa ❌.

## Arquivos por app (criar/alterar)

### api
- (nenhum)

### painel
- (nenhum)

### contracts
- **alterar** `packages/contracts/src/modules/agendamento/index.ts` — adicionar
  `possessivo`, `outro`, `nenhum`, `porQuantidade` (após `artigoDefinido`).
- **criar** `packages/contracts/src/modules/agendamento/concordancia.spec.ts` — testes
  unitários dos helpers (Vitest). O glob default do Vitest 2.x já alcança
  `src/**/*.spec.ts` (não há `vitest.config` no pacote) — o passo de ajustar include é
  **só se necessário**. **Atenção:** `tsconfig.json` usa `include:["src"]`, então este
  (1º) spec entra no `tsc --noEmit` **estrito** — o teste deve **tipar limpo** (importar
  `{ describe, it, expect } from "vitest"`, sem `any` solto), senão quebra o typecheck do
  pacote, não só o `test`.

### agendar
- **alterar** `apps/agendar/src/lib/format.ts` — adicionar `capitalizar()`.
- **alterar** `apps/agendar/src/pages/AgendarPage.tsx` — importar os helpers de
  `@aurea/contracts` + `capitalizar`; aplicar nos sites L308/L310/L353/L427; passar
  singular+plural ao componente `Passos`.

## Ordem de execução

contracts (helpers + teste, `pnpm --filter @aurea/contracts build`) → agendar (aplica e
compõe os textos) → typecheck/lint/build dos afetados.

> `@aurea/contracts` precisa ser **buildado** antes do `agendar` enxergar os novos exports.

## Riscos / rollback

- **Risco:** texto padrão (masculino) regredir. **Mitigação:** critério de aceite 5 +
  teste unitário garantem `m` idêntico ao atual (`possessivo("m", true)="seus"`,
  `nenhum("m")="nenhum"`, `outro("m")="outro"`).
- **Risco:** plural mal preenchido pelo tenant. **Fora de alcance:** usa-se o
  `servicoPlural` do tenant (default correto); não auto-pluralizamos.
- **Rollback:** mudança aditiva e isolada (helpers + 1 arquivo de UI). Reverter o commit
  do `agendar` restaura o texto anterior; os helpers em contracts são inertes se não
  usados.
