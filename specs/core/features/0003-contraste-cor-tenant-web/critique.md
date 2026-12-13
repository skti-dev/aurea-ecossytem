# Critique — [0003] Contraste da cor do tenant na web

- Veredito: **GO com ajustes**
- Confiança: **alta** (as premissas de build e de CSS foram **executadas**, não inferidas)
- Data: 2026-08-17

## Método

Cada premissa e cada decisão foi atacada com a pergunta "como isto falha?", e as duas mais
arriscadas foram **testadas de verdade**, não argumentadas:

- **P6 (bundle)** — inspeção do `dist` já buildado do `@aurea/ui`.
- **P9 (opacidade sobre `var()`)** — compilação real do Tailwind 3.4.19 **com o preset do
  monorepo** (`packages/config/tailwind/preset.js`), lendo o CSS emitido.

## Ajustes exigidos (bloqueiam a implementação como está escrita)

### A1 — O clamp do `c600` está medido contra o fundo errado *(material; muda a UI-5)*

O plano (D6) clampa `c600` até 4.5:1 **contra o branco**. Mas `text-primaria-600` não é
desenhado só sobre branco — é desenhado sobre os **tints da própria rampa**, que são mais
escuros que o branco e portanto **mais exigentes**:

- `grade-horarios.tsx:56` — `bg-primaria-50 text-primaria-600`
- `GuiaAgendamento.tsx:94` — `bg-primaria-100 text-primaria-600`

Com o clamp contra o branco, esses combos **continuam reprovando** o critério 3:

| Cor | `c600` (clamp vs branco) | vs branco | vs `c100` | `c600` (clamp vs `c100`) | vs `c100` |
|---|---|---|---|---|---|
| `#FFD700` | `#8B7500` | 4.52 ✅ | **4.11 ❌** | `#836F00` | 4.51 ✅ |
| `#22C55E` | `#188841` | 4.53 ✅ | **3.90 ❌** | `#157C3B` | 4.55 ✅ |
| `#F97316` | `#C55405` | 4.52 ✅ | **3.64 ❌** | `#AD4904` | 4.53 ✅ |
| `#00FF00` | `#008A00` | 4.53 ✅ | **3.99 ❌** | `#008000` | 4.52 ✅ |
| `#6366F1` | `#1215C5` | 10.83 ✅ | 7.44 ✅ | **inalterado** | 7.44 ✅ |
| `#111827` | `#030407` | 20.50 ✅ | 15.78 ✅ | **inalterado** | 15.78 ✅ |

**Ajuste:** a referência do clamp passa a ser `c100` (o fundo mais escuro sobre o qual
`c600` é usado como texto). Como `c100` é mais escuro que o branco, satisfazer `c100`
satisfaz o branco por construção — uma condição, as duas garantidas. O custo é
desprezível (`#FFD700`: `#8B7500` → `#836F00`) e o padrão aurea segue **inalterado**.
Ordem de cálculo em `derivarRampa`: `c100` antes de `c600`.

### A2 — P6 está provada; a UI-1 vira confirmação, não descoberta *(rebaixa risco)*

O `dist` atual do `@aurea/ui` mantém as duas dependências como import **externo**:

```
packages/ui/dist/index.js:2-3
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
```

Ou seja, o `tsup` **já** externaliza `dependencies` neste pacote, apesar de o script só
declarar `--external react,react-dom` (`packages/ui/package.json:15`). `@aurea/contracts`
seguirá o mesmo caminho e `zod` não entra no bundle.
**Ajuste:** P6 passa de ⚠️ para ✅ no `plan.md`; a UI-1 permanece como verificação
(barata, e o custo de estar errado é alto).

### A3 — P9 confirmada, e a falha é **silenciosa** — mais grave que o plano supõe

Compilando o preset real, `text-sobre-primaria/80` **não gera regra CSS nenhuma** (a
utility é descartada, não emitida errada). O elemento herdaria a cor do pai — ninguém vê
um erro, só uma cor errada:

```
/* emitido */   .text-sobre-primaria { color: var(--cor-texto-primaria-500, #ffffff) }
/* emitido */   .text-white\/80      { color: rgb(255 255 255 / 0.8) }
/* NÃO emitido */ .text-sobre-primaria\/80 , .bg-primaria-100\/50 , .ring-primaria-400\/50
```

A mitigação do plano (`opacity-80`/`opacity-90`) está **correta**: `seletor-dia.tsx:141,150`
são `<span>` que contêm **apenas texto** (verificado, linhas 137-152) ⇒ opacidade de
elemento é equivalente à opacidade de cor.
**Ajuste:** a UI-4 ganha um critério de aceite negativo — `grep -rn "sobre-primaria/" packages/ui/src apps/` deve dar **zero**.

### A4 — Achado colateral: **3 pontos já quebrados hoje** pelo mesmo mecanismo *(fora do escopo)*

O mesmo teste mostra que o modificador de opacidade sobre a rampa já falha em código
vivo, e ninguém percebeu porque falha em silêncio:

- `apps/painel/src/components/AgendaCalendario.tsx:147,227` — `bg-primaria-100/50`
- `apps/painel/src/components/PreviaCalendario.tsx:189,205` — `ring-primaria-400/50`

Não é regressão desta spec nem deve entrar nela (é outra causa: a rampa guarda hex
fechado, não canais `R G B`). **Ajuste:** registrar item novo no roadmap — "rampa em canais
para o modificador de opacidade voltar a funcionar" — referenciando esta seção.

### A5 — Precisão de citações e de contagem *(cosmético, mas o plano é o contrato)*

- `CorHex` está em `packages/contracts/src/modules/agendamento/index.ts:406` (o `.regex()`
  na 408), não 407; `razaoContraste` na **442**, não 441; o script de build do ui na
  `packages/ui/package.json:15`, não 19.
- O critério 2 fala em "8 pontos": `seletor-dia.tsx:160` e `AppLayout.tsx:99` são
  `bg-primaria-500` **sem texto por cima** (um ponto marcador e um sublinhado de 0.5px) ⇒
  são **7** pontos de texto. Não muda nenhuma tarefa; muda o número no aceite.
- O snippet do preset (D2) precisa dizer `theme.extend.textColor` — o preset inteiro vive
  sob `extend` (`packages/config/tailwind/preset.js:8-9`).

## Dimensões — o que **não** falhou

### Produto ✅
Resolve o problema declarado e o resolve na origem. O bug é real e foi reproduzido em
números: `#FFD700` com texto branco dá **1.40:1** no repouso e **2.12:1** no hover
(mínimo AA: 4.5:1). Tentei falsificar "com `#6366F1` nada muda": procede — `TemaPainel.tsx:26`
e `TemaTenant.tsx:38` só setam var quando a cor difere do padrão, e os tokens novos têm
fallback `#ffffff`, que compila para o mesmo pixel de `text-white`.

### Direção cross-app ✅
A aresta `ui → contracts` não inverte nada: `contracts` não importa `ui` (verificado), e o
context-map põe `contracts` na nascente. Não há import profundo de `@aurea/contracts/...`
em lugar nenhum do monorepo (verificado) ⇒ a realocação da CT-1 é de fato invisível, como
o plano afirma. Turborepo constrói na ordem certa via `build.dependsOn: ["^build"]`.

Tentei falsificar "a correção no `@aurea/ui` chega ao `agendar`": chega —
`AgendarPage.tsx:3` importa `Button` e `SeletorHorario`, e as duas apps incluem
`../../packages/ui/src/**/*.{ts,tsx}` no `content` do Tailwind
(`apps/agendar/tailwind.config.ts:9`, `apps/painel/tailwind.config.ts:9`) ⇒ as classes
novas declaradas dentro do `ui` **são** geradas no CSS das apps. Este era o falsificador
mais provável do plano inteiro, e não pegou.

### As 3 invariantes ✅ (garantidas, não só afirmadas)

| Invariante | Verificação independente |
|---|---|
| Isolamento por tenant | Nenhum arquivo de `apps/api`, `prisma/` ou rota no diff previsto. Nenhuma tarefa cria query, modelo ou endpoint. A cor do texto é derivada **no cliente** a partir da cor que a app já tem em mãos ⇒ nenhum caminho de dado novo para vazar entre tenants. Confirmado que as duas origens seguem intactas: `usePersonalizacao(tenantSlug)` na pública, `usePersonalizacao()` (sessão) na privada. |
| Entitlement | Nenhum `ensureEntitlement` é adicionado, removido ou reordenado — nenhum middleware está no escopo. A spec não cria recurso de módulo; pinta o que já é servido por rotas que já checam entitlement. |
| Superfície pública endurecida | O ponto sensível é real e o plano o identificou: a cor da API vira CSS por `root.style.setProperty` (`TemaTenant.tsx:40-44`). Confirmei que os dois regex são **literalmente idênticos** — `packages/ui/src/cor.ts:20` e `contracts:408`, ambos `/^#[0-9a-fA-F]{6}$/` ⇒ a troca é 1:1 e **não afrouxa** a barreira anti-injeção. A CT-4 transforma isso em teste que quebra se alguém afrouxar o regex — a spec sai com a barreira **mais** protegida do que entrou. Exposição mínima preservada: a cor do texto é derivada, não vira campo novo de `PersonalizacaoPublica`. |

### Padrões ✅
`apps/painel/CLAUDE.md:16` manda componente reutilizável vir de `@aurea/ui` — a spec conserta
na origem (`ui`) em vez de remendar app a app. Coerente com a convenção de usar
`primaria-*` (rampa por CSS var) e nunca `aurea-*` fixo: o token novo segue exatamente o
mesmo formato `var(--x, fallback-aurea)` dos que já existem.

### Escopo ✅
O critério 3 é a única expansão além do texto literal dos itens #22/#23, está **declarado**
como destacável, e a UI-5 é a única tarefa que o implementa — cortá-la no gate não move
mais nada. Verifiquei essa alegação de independência: nenhuma outra tarefa depende de UI-5.

### tasks ↔ plano ✅
Cada arquivo listado no plano tem tarefa, e cada tarefa tem aceite verificável por comando.
Cobertura conferida contra a varredura de `text-white`: os 7 pontos de texto sobre a cor do
tenant estão endereçados, e os `text-white` **legítimos** (fixos sobre cinza/verde/vermelho —
`InfoTooltip.tsx:17`, `ToastContext.tsx:28-30`) estão explicitamente preservados na PN-3,
com o `grep` do DoD escrito de modo a não pegá-los.

### Riscos / rollback ✅
Sem migration, sem contrato de API, sem dado gravado — reverter a branch basta. A tabela de
riscos previu os dois problemas que a execução confirmou (P6 e P9); nenhum risco novo além
do A1 e do achado colateral A4.

## Premissa ❌ remanescente?

Nenhuma. P9 já estava marcada ❌ no plano **com** mitigação embutida nas tarefas — é
limitação conhecida do Tailwind v3, não premissa falsa sobre o próprio plano. P6 sobe para
✅. As demais foram confirmadas.

## Conclusão

**GO com ajustes.** O planejamento está correto na estrutura e na doutrina; o único defeito
material é o **A1** — o clamp mede contra o fundo errado e, sem o ajuste, o critério 3
entregaria uma falsa sensação de conformidade em dois combos vivos. Aplicados A1-A5, é
seguro implementar.

## Estado dos ajustes (2026-08-17, mesmo dia)

Todos aplicados **antes** do gate, como manda a Fase 3 do `/kickoff` (só vai ao gate um
plano que passou):

- **A1** → `plan.md` D6 reescrito (clamp vs `c100`, tabela remedida) + tarefa **UI-5**.
- **A2** → premissa **P6** promovida a ✅ com a evidência do `dist`.
- **A3** → **P9** anotada como falha silenciosa; **UI-4** ganhou o aceite negativo
  (`grep -rn "sobre-primaria/"` = 0).
- **A4** → linha nova na tabela de riscos do plano + tarefa **RM-1** (item de roadmap).
- **A5** → citações corrigidas (406/408, 442, `package.json:15`); critério 2 passou de
  "8 pontos" para **7 pontos de texto**; snippet do preset agora diz `theme.extend.textColor`.
- **Guard** → o aceite anti-injeção do `derivarRampa` entrou na **UI-2**.
