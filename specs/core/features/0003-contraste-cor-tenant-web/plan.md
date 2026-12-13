# Plano — [0003] Contraste da cor do tenant na web (e cor como fonte única)

## Design técnico

### D1 — A cor do texto nasce em `@aurea/contracts` (não se reimplementa no front)

`corTextoSobre()` já existe, é WCAG, é testado e é o que o e-mail usa
(`packages/contracts/src/modules/agendamento/index.ts:455`; testes em `contraste.spec.ts`).
A web passa a chamar **o mesmo** helper. É isto que amarra o #22 ao #23: sem a aresta
`ui → contracts` do #23, o #22 só poderia copiar a matemática — criando a **terceira**
cópia, exatamente o que o #23 quer matar.

### D2 — Chega no CSS como **CSS var**, não como classe Tailwind fixa

Descartado passar a cor por prop: `@aurea/ui` não conhece o tenant, e os componentes são
usados dentro de árvores que já recebem a marca por var. A rampa já viaja assim
(`--cor-primaria-*`); a cor do texto viaja junto, no **mesmo** helper, no **mesmo**
momento — impossível setar uma sem a outra.

```
--cor-texto-primaria-500  → cor legível sobre bg-primaria-500 (repouso)
--cor-texto-primaria-600  → cor legível sobre bg-primaria-600 (hover)
```

Token no preset compartilhado, com **fallback branco** — logo, tenant no padrão aurea
(que não seta var nenhuma) continua com texto branco, pixel a pixel igual:

```js
// packages/config/tailwind/preset.js — dentro de theme.extend (o preset inteiro vive
// sob `extend`, preset.js:8-9), ao lado de `colors`
textColor: {
  "sobre-primaria":     "var(--cor-texto-primaria-500, #ffffff)",
  "sobre-primaria-600": "var(--cor-texto-primaria-600, #ffffff)"
}
```

Verificado por compilação real (Tailwind 3.4.19 + preset do monorepo): `text-sobre-primaria`
emite `color: var(--cor-texto-primaria-500, #ffffff)`, que sem var setada é o mesmo pixel
de `text-white`.

Descartado `color-mix()` / `contrast-color()` do CSS: suporte irregular nos browsers-alvo
e sem controle sobre o critério WCAG.

### D3 — São **duas** vars, não uma (o hover precisa da sua)

O clamp `L ≤ 0.42` de `c600` é luminosidade HSL, não luminância percebida. Medido:

| Cor | `c600` | Branco sobre `c600` | `#111` sobre `c600` |
|---|---|---|---|
| `#6366F1` | `#1215C5` | 10.83:1 ✅ | 1.74:1 ❌ |
| `#FFD700` | `#D1B000` | 2.12:1 ❌ | 8.92:1 ✅ |

As duas colunas se invertem conforme a cor ⇒ uma var só erraria metade dos casos.

### D4 — Um helper único monta as vars (hoje são três cópias, e uma já divergiu)

`TemaTenant.tsx:39-45`, `TemaPainel.tsx:27-33` e `varsDaCor`
(`PersonalizacaoPage.tsx:141-149`) montam a mesma coisa. A terceira **já esqueceu**
`--cor-primaria-100`. Acrescentar duas vars em três lugares repetiria o erro por
construção. Vai um helper para `@aurea/ui`, consumido pelos três:

```ts
export const VARS_RAMPA: readonly string[]           // p/ o cleanup dos useEffect
export function varsDaRampa(cor: string): Record<string, string>
```

### D5 — Escopo do #23: valida com o contrato, deriva no design system

`ui/cor.ts` apaga `HEX` (linha 20) e `BASE_PADRAO` (linha 23) e importa `CorHex` e
`COR_PRIMARIA_PADRAO`. `derivarRampa` **fica** em `@aurea/ui` — é saída de design system
(os shades da rampa Tailwind), não contrato de dados. O que sobe para contracts é só o
que é verdade compartilhada: o formato da cor, o padrão e a matemática de contraste.

`contracts` ganha `contrasteEntre(a, b)` **exportado** (hoje `razaoContraste` é privada,
`index.ts:442`), para o D6 clampar por luminância sem recopiar a fórmula — a mesma
doutrina do #23.

### D6 — `c600` clampado por luminância WCAG *(critério 3 — destacável)*

Hoje `c600` também é usado como **texto**, e não só sobre branco (`text-primaria-600` das
variantes `outline`/`ghost`, `button.tsx:17-18`): é usado sobre os **tints da própria
rampa** — `bg-primaria-50` (`grade-horarios.tsx:56`) e `bg-primaria-100`
(`GuiaAgendamento.tsx:94`). Falha para cores claras nos três fundos.

**A referência do clamp é o `c100`, não o branco** (ajuste **A1** do `critique.md`). O
`c100` é o fundo mais escuro sobre o qual `c600` é desenhado ⇒ satisfazê-lo satisfaz o
branco e o `c50` por construção — uma condição cobre os três. Clampar contra o branco
**não** bastaria: deixaria `#FFD700` em 4.11 e `#F97316` em 3.64 sobre o `c100`.

Regra: escurece até `contrasteEntre(c600, c100) >= 4.5`, partindo do valor atual (busca
binária em L, 24 iterações, puro). Em `derivarRampa`, calcular `c100` **antes** de `c600`.
Medido:

| Cor | `c600` hoje | vs branco / vs `c100` | `c600` novo | vs branco / vs `c100` |
|---|---|---|---|---|
| `#6366F1` | `#1215C5` | 10.83 ✅ / 7.44 ✅ | **inalterado** | 10.83 / 7.44 |
| `#111827` | `#030407` | 20.50 ✅ / 15.78 ✅ | **inalterado** | 20.50 / 15.78 |
| `#F97316` | `#D15905` | 4.08 ❌ / 3.28 ❌ | `#AD4904` | 5.63 / 4.53 |
| `#22C55E` | `#1B9E4B` | 3.48 ❌ / 3.00 ❌ | `#157C3B` | 5.28 / 4.55 |
| `#FFD700` | `#D1B000` | 2.12 ❌ / 1.93 ❌ | `#836F00` | 4.95 / 4.51 |

Só cores que **já estão erradas** mudam. Se o gate cortar o critério 3, remove-se a tarefa
UI-5 e nada mais no plano se move.

## Mudanças no contrato (@aurea/contracts)

Nenhum schema muda — nenhuma rota, payload ou tipo de API é tocado. As mudanças são de
**organização e superfície do pacote**:

1. **Realocar** `CorHex`, `COR_PRIMARIA_PADRAO`, `COR_TEXTO_CLARO`, `COR_TEXTO_ESCURO`,
   `corTextoSobre` e a matemática privada de `modules/agendamento/index.ts` para
   `core/cor.ts`. Motivo: deixaram de ser de agendamento quando ganharam um segundo
   consumidor de plataforma (`@aurea/ui`). `src/index.ts` faz `export *` dos dois eixos
   (`index.ts:8-9`) ⇒ **nenhum import de nenhum app muda**.
2. **Exportar** `contrasteEntre(corA, corB): number` (razão WCAG), hoje privada.
3. Mover `contraste.spec.ts` junto e **acrescentar** os casos novos (D6 + guarda
   anti-injeção).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma rota/query/modelo é criada ou alterada — zero arquivos em `apps/api`. A cor já chega por caminhos isolados e inalterados: pública pelo slug do link (`apps/agendar/src/components/TemaTenant.tsx:32-34`, `usePersonalizacao(tenantSlug)`) e privada pela sessão (`apps/painel/src/components/TemaPainel.tsx:21-22`, `usePersonalizacao()` sem argumento). A cor do texto é **derivada da cor já em mãos, no cliente** — não nasce dado novo, não trafega nada, nada cruza tenant. | `TemaTenant.tsx:32-34`; `TemaPainel.tsx:21-22`; diff previsto não inclui `apps/api/**` nem `prisma/**` |
| Entitlement | Nenhum recurso de módulo novo. Os endpoints que servem a cor (`personalizacao` pública e privada) já passam por `ensureEntitlement("agendamento")` e **não são tocados** — a spec só muda como o front pinta o que já recebe. Nenhum `ensureEntitlement` é adicionado, removido ou reordenado. | nenhum arquivo de rota/middleware no diff; consumo via hooks existentes |
| Superfície pública endurecida | Ponto real de atenção: a cor vinda da API é escrita em CSS (`root.style.setProperty`, `TemaTenant.tsx:40-44`) — a validação estrita de hex é a barreira **anti-injeção**. A troca `HEX` → `CorHex` é 1:1 (mesmo literal `/^#[0-9a-fA-F]{6}$/` em `ui/src/cor.ts:20` e `contracts/.../index.ts:408`), portanto **não afrouxa**. Entrada inválida continua caindo no padrão aurea antes de virar CSS. Exposição mínima preservada: nada novo é exposto — a cor do texto é derivada, **não** vira campo de `PersonalizacaoPublica`. | `ui/src/cor.ts:20` ≡ `contracts/src/modules/agendamento/index.ts:408`; tarefa **CT-4** exige teste provando o descarte de `"#fff; background:url(evil)"` e afins |

## Verificação de premissas

| # | Premissa | Status | Prova |
|---|---|---|---|
| P1 | `corTextoSobre` é exportado da raiz de `@aurea/contracts` | ✅ | `modules/agendamento/index.ts:455` + `src/index.ts:9` (`export *`) |
| P2 | `@aurea/contracts` é seguro no browser (sem API de Node) | ✅ | única dep é `zod` (`packages/contracts/package.json:24-26`); já é consumido por painel e agendar |
| P3 | A aresta `ui → contracts` não inverte a direção do monorepo | ✅ | `contracts` não importa `ui`; direção do context-map é `contracts → api → painel/agendar`, e `ui` fica a jusante de `contracts` |
| P4 | Painel e agendar já dependem de **contracts e ui** | ✅ | `apps/painel/package.json:22-23`; `apps/agendar/package.json:21-22` ⇒ custo de bundle da aresta = zero |
| P5 | Turborepo constrói `contracts` antes de `ui` | ✅ | `turbo.json` `build.dependsOn: ["^build"]` + a dep nova em `package.json` cria a aresta no grafo |
| P6 | `tsup` externaliza `dependencies` ⇒ `contracts`/`zod` **não** entram no `dist` do ui | ✅ **provada** | o `dist` atual mantém as duas deps como import externo — `packages/ui/dist/index.js:2-3` (`import { clsx } from "clsx"`, `import { twMerge } from "tailwind-merge"`) — apesar de o script só declarar `--external react,react-dom` (`packages/ui/package.json:15`). A **UI-1** segue como confirmação; se algum dia falhar, `--external @aurea/contracts` |
| P7 | `@aurea/ui` **não** tem test runner | ✅ | sem script `test` e sem `vitest` em `packages/ui/package.json`; nenhum `*.spec.ts*` no pacote ⇒ todo teste desta spec vai para `@aurea/contracts` (que já tem Vitest) |
| P8 | A prévia da `PersonalizacaoPage` escopa as vars no container (não no root) | ✅ | `PersonalizacaoPage.tsx:405` (`style={varsDaCor(cor)}`) ⇒ precisa das vars novas **no mesmo objeto**, senão a prévia mente sobre a tela real |
| P9 | O modificador de opacidade do Tailwind funciona sobre `var(--x, #hex)` | ❌ **e falha em silêncio** | compilado de verdade (Tailwind 3.4.19 + preset real): `text-sobre-primaria/80` **não emite regra CSS nenhuma** — a utility é descartada, o elemento herda a cor do pai e nada acusa erro. A var guarda hex fechado, não canais `R G B`. Atinge `seletor-dia.tsx:141,150` (`text-white/80`, `/90`) ⇒ vira `text-sobre-primaria opacity-80` (**UI-4**), **nunca** `text-sobre-primaria/80` |
| P10 | Classes declaradas dentro de `@aurea/ui` são geradas no CSS das apps | ✅ | `apps/agendar/tailwind.config.ts:9` e `apps/painel/tailwind.config.ts:9` incluem `../../packages/ui/src/**/*.{ts,tsx}` no `content` — sem isso, o token novo não sairia no CSS e a correção morreria no pacote |

## Arquivos por app (criar/alterar)

### api
Nenhum.

### contracts (@aurea/contracts)
- `src/core/cor.ts` — **criar** (realocação do bloco de cor + `contrasteEntre` exportado).
- `src/core/index.ts` — `export * from "./cor.js"`.
- `src/modules/agendamento/index.ts` — **remover** o bloco realocado (linhas ~405-465).
- `src/core/cor.spec.ts` — mover `modules/agendamento/contraste.spec.ts` + casos novos.

### ui (@aurea/ui)
- `package.json` — `@aurea/contracts: workspace:*` em `dependencies`; conferir externals.
- `src/cor.ts` — apaga `HEX`/`BASE_PADRAO`; importa do contrato; `RampaCor` ganha
  `textoSobre500`/`textoSobre600`; clamp de `c600` por luminância (D6); exporta
  `varsDaRampa` e `VARS_RAMPA`.
- `src/button.tsx:16` — `text-white` → `text-sobre-primaria` + `hover:text-sobre-primaria-600`.
- `src/seletor-dia.tsx:133,141,150` — idem, com `opacity-80/90` no lugar de `/80`, `/90`.
- `src/index.ts` — exportar `varsDaRampa`, `VARS_RAMPA`.

### config (@aurea/config)
- `tailwind/preset.js` — tokens `sobre-primaria` e `sobre-primaria-600`.

### painel
- `src/components/TemaPainel.tsx` — usa `varsDaRampa`/`VARS_RAMPA`.
- `src/pages/agendamento/PersonalizacaoPage.tsx` — `varsDaCor` vira `varsDaRampa`
  (corrige de brinde o `--cor-primaria-100` esquecido); linhas 322, 408, 432.
- `src/components/PreviaCalendario.tsx:136`.

### agendar
- `src/components/TemaTenant.tsx` — usa `varsDaRampa`/`VARS_RAMPA`.

## Ordem de execução

`contracts` → `config` (preset) → `ui` → `painel` / `agendar`

Fora da ordem canônica `contracts → api → painel/agendar` **porque não há api nesta
spec**; `config` e `ui` entram entre o contrato e as apps porque as apps consomem os
tokens e o helper. Cada etapa é buildável sozinha: o preset novo com fallback branco não
quebra nada antes de o `ui` mudar, e o `ui` novo com as apps antigas ainda funciona (os
`text-white` remanescentes só continuam errados até serem trocados).

## Riscos / rollback

| Risco | Mitigação |
|---|---|
| `zod`/`contracts` embutidos no `dist` do `@aurea/ui` (P6) | UI-1 inspeciona o `dist`; se preciso, `--external @aurea/contracts` no script de build |
| Opacidade quebrada no seletor de dia (P9) | UI-4 usa `opacity-80/90`; conferência visual do dia selecionado fica no teste funcional |
| Prévia da personalização divergir da tela real (P8) | um helper só (D4) — a prévia passa a montar exatamente as mesmas 7 vars |
| Tenants com cor clara verem o hover mudar (D6) | intencional e medido; só muda o que já falhava em AA; padrão aurea e cores escuras **inalterados** |
| Realocar o bloco de cor em contracts logo após a 0015 | `export *` na raiz ⇒ nenhum import muda; commit isolado, só movimentação, revisável por `git diff -M` |
| **Achado colateral (fora do escopo):** o mesmo mecanismo da P9 já quebra código vivo — `bg-primaria-100/50` (`AgendaCalendario.tsx:147,227`) e `ring-primaria-400/50` (`PreviaCalendario.tsx:189,205`) **não emitem CSS nenhum** hoje (compilado e verificado) | não entra nesta spec (outra causa: a rampa guarda hex fechado, não canais `R G B`). Vira item novo de roadmap — tarefa **RM-1** |
| **Rollback** | tudo é front + pacote compartilhado, sem migration e sem contrato de API. Reverter a branch restaura o comportamento anterior; nenhum dado gravado depende desta spec |
