# Plano — [0012] Combobox — o select digitável de `@aurea/ui`

> Spec aprovada. Este plano **corrige a D2 e a D3** da spec: a investigação por app refutou a
> premissa de que o `BottomSheet` de `@aurea/ui` serve como base do caminho mobile. Ver
> §Verificação de premissas (P4, P5) e §Correção da D2/D3.

## Design técnico

### A forma, e por que ela é exatamente esta

Um componente (`combobox.tsx`) + um módulo de lógica pura (`combobox-nav.ts`). A divisão não é
estética: é a única maneira de a decisão de navegação ser exercitável sem montar árvore React, e é
o precedente literal da casa — `scroll-lock.ts:2-4` inventa a interface estrutural `AlvoTravavel`
(`{ style: { overflow: string } }`) só para o teste poder passar um objeto literal
(`scroll-lock.spec.ts:10`) em vez de um `document.body`.

```
packages/ui/src/combobox-nav.ts    ← puro: semAcento, filtrarOpcoes, proximoIndice
packages/ui/src/combobox.tsx       ← React: foco, ARIA, teclado, apresentação
```

### A árvore — **uma só**, e o mobile sai por classe, não por ramo

🔴 Esta é a mudança central em relação à spec. A investigação achou **zero precedente de
bifurcação por tamanho de tela** — nenhum `matchMedia`, `innerWidth` ou `useMedia` em
`packages/ui/src` **nem em `apps/**`**. A casa adapta por medição em runtime
(`seletor-dia.tsx:53-58`, `const rolavel = !(noInicio && noFim)`) ou por **prop do consumidor**
(`grade-horarios.tsx:33`, `colunas?: 3 | 4`).

Então o componente renderiza **uma única árvore** e a apresentação muda por variante Tailwind:

```
<div>                                  ← container; onKeyDown com stopPropagation no Esc
  <button>  rótulo do selecionado      ← o GATILHO, recebe o className do consumidor
  <backdrop>                           ← só < sm:, fecha ao tocar
  <div role="presentation">            ← O PAINEL
    <input role="combobox">            ← a busca, SEMPRE no topo do painel
    <ul role="listbox">
      <li role="option" id=...>        ← alvo do aria-activedescendant
```

🔴 **A geometria é escolhida pelo CONSUMIDOR, por prop — a D3 está de volta** (ver §Correção da
D2/D3 e `critique.md` C1-C5):

```ts
variante?: "ancorado" | "telaCheia"   // default "ancorado"
```

| | `variante="telaCheia"` (telefone) | `variante="ancorado"` (default) |
|---|---|---|
| Painel | `fixed inset-0` — tela cheia | `absolute` ancorado sob o gatilho, `max-h-64`, **`w-full`** |
| Busca | topo da tela | primeira linha do popover |
| Teclado virtual | sobe por baixo da lista; a busca fica **acima** dele | não se aplica |
| `travarScroll` | **sim** | 🔴 **não** — ver abaixo |
| `z-index` | **`z-50`** (acima da barra de abas `z-40`) | `z-30` |

Os consumidores mobile-first (painel, agendar) passam `telaCheia` **por variante Tailwind no
próprio consumidor**, não por `matchMedia` — e o `apps/admin`, se um dia consumir, fica no default
`ancorado`, que é o que a **regra 4** do `CLAUDE.md` de lá exige.

🔴 **`w-full` no painel ancorado não é detalhe de estilo, é requisito.** `AppLayout.tsx:63-66` é
`min-h-screen overflow-x-hidden`, e o comentário diz que a classe existe **exatamente para recortar
elemento fora de fluxo**. É ancestral dos quatro sites do painel. O `FusoSelect` sobrevive hoje por
acidente — o `<ul>` dele é `w-full` (`:73`), então nunca excede a caixa do gatilho. Um popover que
se alargue para caber o `detalhe` é **recortado em silêncio**.

🔴 **`z-index` explícito.** A escala real: `z-[100]` toast · `z-50` bottom sheet · **`z-40` barra de
abas (`AppLayout.tsx:129`, `sm:hidden`)** · `z-30` FusoSelect · `z-20` tooltip. A barra de abas
existe **na mesma faixa** em que o painel é tela cheia: herdar o `z-30` do `FusoSelect` põe o
combobox **por baixo dela**.

⚠️ **Dentro de um `BottomSheet` NÃO é suportado nesta spec.** `bottom-sheet.tsx:76-78` tem
`translate-y-0` — `transform` não-`none` **cria containing block para `position: fixed`**, então o
`telaCheia` resolveria contra a caixa do sheet; e `:96` é `overflow-y-auto`, que **clipa** o
`ancorado`. Resolver exigiria `createPortal`, reabrindo z-index, foco e propagação de Esc.
✅ **Custo real: zero** — verificado que nenhum dos 5 sites está dentro de um sheet
(`ConflitosExpedienteSheet` e `ReservaDetalheSheet` têm **zero** selects). Vira item de roadmap.

⚠️ **Por que tela cheia com a busca no topo, e não uma folha colada na base:** com o teclado
aberto, `bottom: 0` é o rodapé do *layout viewport*. No Android o viewport encolhe e funciona; no
**iOS não encolhe**, e a folha fica **debaixo** do teclado. Busca no topo é a única geometria que
sobrevive nos dois. É também por isso que a busca mora **dentro** do painel, e não no lugar do
gatilho — sem isso não haveria uma árvore só.

### Foco, `travarScroll` e Esc — o que o `BottomSheet` não dá

- **Ao abrir:** `.focus()` no `<input>` de busca. **Ao fechar:** foco de volta ao gatilho.
  Nenhuma das duas coisas existe hoje em `packages/ui` — não há um `.focus()`, `tabIndex` ou
  `autoFocus` no pacote inteiro. O Combobox é o primeiro componente com gestão de foco.
- 🔴 **`travarScroll(document.body)` SÓ em `variante="telaCheia"`.** A redação anterior mandava
  travar nos dois tamanhos, justificando que "no desktop impede o popover de descolar da âncora,
  que é um bug de verdade". **Era falso duas vezes** (`critique.md` C1):
  - Um elemento `position: absolute` tem como containing block o ancestral posicionado — o próprio
    container do Combobox. Rolar a página move os dois no mesmo sistema de coordenadas. **`absolute`
    é imune a scroll por construção.** O bug que eu alegava prevenir **não pode acontecer** sem
    portal, e não há portal (P6).
  - E o custo é um defeito que a casa **já documentou**: `scroll-lock.ts:20-25` seta
    `overflow: hidden` **sem compensar a largura da barra de rolagem** — e compensar é
    estruturalmente impossível, porque `AlvoTravavel` (`:2-4`) modela só
    `{ style: { overflow: string } }`. `apps/admin/CLAUDE.md:62` nomeia o efeito palavra por
    palavra: *"o `travarScroll` **desloca a página no desktop**"*. Eu importei o defeito e o vendi
    como benefício.
  - ⚠️ E um combobox **não é modal**. Travar o scroll da página a cada abertura de dropdown num app
    de desktop é mudança de comportamento que ninguém pediu.
  Em `telaCheia` a trava tem função (impede a página de rolar atrás) e usa o **contador
  compartilhado** de `scroll-lock.ts:20-34`, idempotente por closure.
- 🔴 **`Escape` chama `stopPropagation()` — mas SOMENTE enquanto a lista está aberta.** O ESC do
  `BottomSheet` é um listener global no `document` (`bottom-sheet.tsx:51-54`) que não para
  propagação. ⚠️ Se o container engolir o ESC **incondicionalmente**, um Combobox apenas focado e
  **fechado** passa a comer o ESC de qualquer diálogo que o contenha — e o usuário perde a única
  saída de teclado. A condicional é uma linha e a ausência dela é regressão (`critique.md` F8).

### `combobox-nav.ts` — a superfície pura

```ts
export const semAcento: (s: string) => string
export function filtrarOpcoes(opcoes: OpcaoCombobox[], busca: string): OpcaoCombobox[]
export function proximoIndice(atual: number, total: number, tecla: string): number
```

- `semAcento` é a normalização NFD que o `FusoSelect.tsx:5-6` já faz — **movida, não reescrita**.
- `filtrarOpcoes` casa contra `busca ?? rotulo` de cada opção (o `FusoSelect` casa contra
  `cidade + região + offset + tz`, `:33`; o campo `busca` da opção preserva isso).
- `proximoIndice` trata `ArrowDown`/`ArrowUp` (com volta ao início/fim), `Home`, `End`, e devolve
  `atual` para qualquer outra tecla. É a função que hoje **não existe** e cuja ausência faz o
  `Enter` escolher sempre `filtrados[0]` (`FusoSelect.tsx:66-68`).

### A assinatura — e o conflito de convenção que ela resolve

🔴 **`@aurea/ui` usa props em PT-BR; o `FusoSelect` usa `value`/`onChange`.** São incompatíveis e
o plano decide pelo pacote de destino: `SeletorDia` é `selecionado`/`onSelecionar`
(`seletor-dia.tsx:39-40`), `GradeHorarios` é `selecionado`/`onEscolher` (`grade-horarios.tsx:31-32`),
`BottomSheet` é `aberto`/`onFechar`. O `FusoSelect` é o forasteiro, e ele é o que está mudando de
casa.

```ts
export interface OpcaoCombobox {
  /** Valor estável — é o que volta em `onSelecionar`. NUNCA derivar do rótulo. */
  chave: string;
  /** Rótulo já formatado pelo consumidor (PT-BR mora no app). */
  rotulo: string;
  /** Texto extra para o filtro casar. Sem isto, filtra pelo `rotulo`. */
  busca?: string;
  /** Texto secundário, alinhado à direita (ex.: o "GMT-3" do fuso). */
  detalhe?: string;
}

Combobox({
  opcoes, selecionado, onSelecionar,
  id, className, placeholder, desabilitado, carregando,
  variante,                          // "ancorado" (default) | "telaCheia"  — D3 ressuscitada
  rotuloAcessivel,
  textoVazio, textoSemResultado
})
```

🔴 **`id` pousa no GATILHO, nunca no campo de busca.** O campo de busca só existe com o painel
aberto; um `<label htmlFor>` apontando para ele ficaria órfão na maior parte do tempo. E `<button>`
é elemento rotulável, então o `htmlFor` sobrevive. Isso não é preferência: `TelefoneInput.tsx:92-94`
tem `<label className="sr-only" htmlFor={id-pais}>` e é **um dos dois únicos `htmlFor` de todo o
monorepo** — o outro é `MotivoModal.tsx:113`. A P8 só olhou os três sites do painel antes de
concluir "não há o que preservar"; no `agendar` **há**, e é a única coisa do gênero que o app tem
(`critique.md` C9).

🔴 **`carregando` entra por achado do `invariantes-guard` (G5)**, não por simetria: `useProfissionais().data`
é `Profissional[] | undefined` (P16), então durante a carga `opcoes` é `[]` — e sem distinguir os
dois estados o `textoVazio` diria "nenhum profissional cadastrado" a quem **tem** profissionais.
Precedente da casa: `SeletorDia` já tem `carregando` (`seletor-dia.tsx`).

- `selecionado: string | null` + `onSelecionar: (chave: string) => void` — casa com `SeletorDia`.
- **`className` no gatilho é obrigatório para o critério 12** (sem regressão visual): os três sites
  do painel têm classes **diferentes entre si**, e o consumidor passa a sua. Ver §P7.
- `textoVazio` e `textoSemResultado` são **props sem default** — D6. É o que dissolve o
  `"Nenhum fuso encontrado."` fixo de `FusoSelect.tsx:75`.
- `rotuloAcessivel` (→ `aria-label`) existe porque **nenhum dos três sites tem nome acessível
  hoje**: dois estão em `Campo`, cujo `<label>` não tem `htmlFor` (`campos.tsx:23`), e o terceiro
  tem um `<label>` cru igualmente órfão (`AgendaPage.tsx:211`). Ver §P8.

### Estilo

Classes `primaria-*` **literais**, nunca interpoladas, e **nenhum modificador de opacidade** sobre
elas (achado #27 — falha silenciosa). Opção ativa/selecionada segue o precedente de
`grade-horarios.tsx:56`: `bg-primaria-50 text-primaria-600`. Nada de `text-white` sobre a primária;
o token é `text-sobre-primaria` (`button.tsx:13-18`).

## Mudanças no contrato (@aurea/contracts)

**Nenhuma.** A feature não atravessa a fronteira cliente/servidor: nenhuma rota, nenhum schema,
nenhuma migration, nenhum campo novo em request ou response. `OpcaoCombobox` é tipo de
**apresentação**, não de domínio — mora em `@aurea/ui` pelo mesmo motivo que `DiaSelecionavel`
(`seletor-dia.tsx:5-18`) e `HorarioSelecionavel` (`grade-horarios.tsx:5-16`) moram lá.

A direção `contracts → api → painel/agendar` não é violada porque a feature inteira mora na ponta.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| **Isolamento por tenant** | O componente é controlado e presentacional (D7) — não busca dado, não conhece `tenantId`, não altera `queryKey` nenhuma. As listas chegam prontas de quem já as buscava. **A invariante é mantida onde ela mora: na api.** | `routes.ts:83-85` (`ensureAuthenticated → withTenant → ensureEntitlement`), serviços com `where: { tenantId, … }`, travado por `isolamento.spec.ts`. Um id de outro tenant submetido daqui devolve vazio/404. |
| | 🔴 **Correção do `invariantes-guard` — eu estava citando o defeito como prova.** A redação anterior oferecia `useProfissionais.ts:10` (`["agendamento","profissionais"]`, **inalterada**) como evidência favorável. **`roadmap.md` §N #66 cita essa mesma linha, no mesmo formato, como a definição de um defeito aberto**: nenhuma `queryKey` do painel é escopada por tenant, e `sair()` (`AuthContext.tsx:58-64`) não limpa o cache. "Inalterada" não é "logo intocada" — é "**e é essa a questão**". | `AuthContext.tsx:58-64` (só `setQueryData(AUTH_ME, null)` + `setTenant(null)`); `useProfissionais.ts:10`; `useServicos.ts:10`; `useAssinatura.ts:5`. Achado **G5**. |
| | ⚠️ **E a 0012 AGRAVA marginalmente o #66** — por ergonomia, não por dado. A janela temporal é a mesma (`gcTime` 5 min) e nenhum dado novo é retido; mas (a) o dado alheio passa de *listável* a **pesquisável** (filtro sem acento, sem caixa), e (b) abaixo de `sm:` ele passa a ocupar a **tela inteira** em vez da roda do SO. ⚠️ O argumento "o painel só abre por interação" **não** vale como defesa: o `<select>` nativo também é colapsado, e os três sentinelas partem de valor não-profissional — colapsados, nenhum dos dois vaza. | `plan.md` §A árvore (painel `fixed inset-0`); sentinelas em `AgendaPage.tsx:40`, `DisponibilidadePage.tsx:57,679`. Não bloqueia: o #66 é spec própria e **pré-existente**. |
| | 🔴 **Regra negativa, e é a que importa:** o `Combobox` **não pode** ganhar prop de busca no servidor ("digite para buscar"). É aí que um seletor vira consulta, e consulta precisa de dono. | 🔴 **Correção do `invariantes-guard` (G7): dizer "travado pela assinatura" era circular** — a assinatura é justamente o que se quer proteger, e acrescentar `onBuscar?` a uma interface TS opcional é **uma linha** que não quebra typecheck de consumidor nem reprova teste. Não há lint (`eslint.config.js:1-3` é o base cru), não há CI (`.github/` não existe). Era **prosa**. Travado de verdade pela **`u-8`** — ver abaixo. |
| | ✅ Reforço colateral: as opções não passam a exibir nada que a tela já não exibisse. Nomes de profissionais são superfície **privada do próprio tenant**. | `AgendaPage.tsx:219`, `DisponibilidadePage.tsx:83-85,726-729` — mesmos dados, outra caixa. |
| **Entitlement** | Nenhuma exceção criada nem removida. Não é recurso de módulo: não tem rota, logo não há o que `ensureEntitlement` proteger **no servidor**. | `routes.ts:83-85` — `use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))` governa as 7 rotas de profissional/disponibilidade. Nenhum arquivo de `apps/api` é tocado. |
| | 🔴 **Correção do `invariantes-guard`: "não há o que proteger" era largo demais.** No **cliente** a guarda já falha aberta — `ExigeAssinatura.tsx:27-28` é `if (isError || !assinatura) return <Outlet />`, então uma falha de rede na consulta de assinatura monta as três telas. E `useAssinatura.ts:5` (`KEY = ["assinatura"]`) **não é escopada por tenant**, mesmo defeito do #66: A ativo sai, B vencido entra, e a decisão é tomada sobre a assinatura de A. | A api devolve **402** nos dois casos e nenhum dado flui — a invariante 2 é mantida onde mora (`EntitlementsService`). A 0012 **não agrava**; ela põe mais UI atrás de uma guarda de cliente que já era furada. Achado **G6**. |
| **Superfície pública endurecida** | 🔴 O `TelefoneInput` é **público e anônimo**. O contrato de saída (`+<ddi><dígitos>` **ou `null`**) tem de sair intacto da migração — é ele que mantém o E.164 de pé. | `TelefoneInput.tsx:67-70` (`emitir` é all-or-nothing por comprimento); contrato `TelefoneE164 = /^\+[1-9]\d{7,14}$/` em `packages/contracts/src/modules/agendamento/index.ts:341-343`. |
| | 🔴 **E é mais grave do que a spec sabia:** **não existe `.parse()` em lugar nenhum de `apps/agendar/src`** — `ConfirmarReservaInput` é usado só como **tipo** (`lib/api/agendamento.ts:2,74`). A única barreira de cliente é `if (!telefone)`. A disciplina do `null` **é** a validação. Ver §P2. | `AgendarPage.tsx:154-157`. Barreira real: `ConfirmarReservaInput.parse(req.body)` em `publicRoutes.ts:127`, atrás de `rateLimitPublicoCriacao` (`:123-124`). |
| | ✅ **A troca é inerte para o formulário.** O `<select>` de país não tem `required` nem `name`, nunca entrou no `FormData` e nunca participou da validação nativa. | `TelefoneInput.tsx:95-107` (sem `name`/`required`); `AgendarPage.tsx:158-171` (o `FormData` lê só `nome` e `email`; o telefone vem do state). |
| | ✅ **Zero rede nova.** O componente não faz requisição (D7) — nenhum alvo novo de rate-limit ou abuso. E não aceita entrada livre: o texto digitado é **filtro**, nunca valor. | Assinatura sem `onBuscar`; `onSelecionar` só dispara com uma `chave` da lista. |
| | ⚠️ **Lista de países congelada nesta spec** (D8). Ampliar o conjunto de DDIs sem a tabela de comprimentos nacionais quebraria o E.164 — vira o **#67**. | `TelefoneInput.tsx:14-15` (`digitos: number[]`), `:19-32`. |

## Verificação de premissas

| # | Premissa | Verificação | Veredito |
|---|---|---|---|
| P1 | Não existe combobox em `packages/ui`; existe um app-local no painel | `packages/ui/src/index.ts:1-23` não exporta nada do gênero. `apps/painel/src/components/FusoSelect.tsx:11` se autodeclara "Select digitável (combobox)". Consumidor **único**: `ConfigPage.tsx:6,212-217`. | ✅ confirmada — base da D1 |
| P2 | 🔴 O `agendar` valida o telefone com zod no cliente antes de enviar | **❌ FALSA.** `grep` por `.parse(`/`safeParse` em `apps/agendar/src` → **zero**. `ConfirmarReservaInput` é importado só como tipo (`lib/api/agendamento.ts:2,74`). A única guarda é `if (!telefone)` (`AgendarPage.tsx:154`). | ❌ **refutada** — eleva o risco da migração do `TelefoneInput`: o `null` do `emitir` é a validação de cliente inteira. Vira critério de aceite `a-2` e §Riscos 2 |
| P3 | O `<select>` de país participa da validação nativa do formulário | **❌ FALSA.** Sem `name`, sem `required` (`TelefoneInput.tsx:95-107`); o `FormData` de `AgendarPage.tsx:158` lê só `nome` e `email`. | ❌ **refutada — e é boa notícia**: trocar o `<select>` por `<button>`+listbox é inerte para o submit, desde que o `<input type="tel" required>` (`:113`) continue sendo um `<input>` real |
| P4 | 🔴 O `BottomSheet` de `@aurea/ui` serve de base para o caminho mobile (**D2 da spec**) | **❌ FALSA.** Ele **não** tem focus trap, **não** dá foco a nada ao abrir, **não** devolve o foco ao fechar (nenhum `.focus()`/`tabIndex`/`autoFocus` no pacote inteiro), e o ESC é um listener **global** no `document` sem `stopPropagation` (`bottom-sheet.tsx:51-54`) — um ESC fecharia lista **e** sheet. O corpo tem `overflow-y-auto` (`:96`) e não há portal. | ❌ **refutada** — ver §Correção da D2/D3. O que **é** reusável é o `travarScroll` (`scroll-lock.ts:20-34`), e ele é reusado |
| P5 | 🔴 Existe precedente de bifurcar render por tamanho de tela (**D2/D3 da spec**) | **❌ FALSA.** Zero `matchMedia`/`innerWidth`/`useMedia` em `packages/ui/src` **e** em `apps/**`. Nenhum prefixo responsivo Tailwind em componente do pacote. A casa resolve por medição (`seletor-dia.tsx:53-58,89`) ou por prop (`grade-horarios.tsx:33`). | ❌ **refutada** — o plano faz por **variante Tailwind sobre uma árvore só**, sem JS de viewport. A prop de opt-out da D3 deixa de ser necessária: sem ramo, não há o que desligar |
| P6 | Adicionar `src/combobox.tsx` exige mudança no tsup | **❌ FALSA.** O entry é só `src/index.ts` e o tsup inlina por imports transitivos (`dist/index.js:1` começa em `// src/cn.ts`). Basta criar o arquivo e exportá-lo. | ❌ **refutada — a favor**: nenhuma mudança de build. ⚠️ Corolário: **nenhuma lib nova** (ex.: `@floating-ui`), que seria bundlada por não estar em `--external`. Posicionamento é CSS, como o `FusoSelect` já faz |
| P7 | Os três `<select>` do painel usam `inputClass`, então "mesma classe" garante o critério 12 | **❌ PARCIALMENTE FALSA.** `DisponibilidadePage.tsx:76,718` usam `inputClass`. Mas `AgendaPage.tsx:215` tem classe **própria** (`rounded-lg`, `bg-white`, **sem os estilos de `focus:`**) — divergente do `inputClass` (`campos.tsx:5-6`). | ❌ **refutada** — por isso `className` é prop obrigatória de fato: cada site passa a sua e ninguém muda de aparência. Convergir os dois estilos está **fora de escopo** |
| P8 | Os sites a migrar têm nome acessível que o componente só precisa preservar | **❌ FALSA.** `Campo` (`campos.tsx:9-30`) renderiza `<label>` **sem `htmlFor`** e o `children` chega opaco — não há `htmlFor` em `apps/painel` inteiro. `AgendaPage.tsx:211` é `<label>` cru, também órfão. Nenhum dos três tem `aria-label`. | ❌ **refutada** — não há o que preservar: o componente **cria** o nome via `rotuloAcessivel`/`id`. O conserto do `Campo` fica fora (**#68**) |
| P9 | O sentinela de "todos" é uniforme e pode virar `null` no componente | **❌ FALSA.** São **três diferentes**: `"TODOS"` (`AgendaPage.tsx:40`), `"geral"` (`DisponibilidadePage.tsx:57`) e `""` (`:679`) — e o `""` é convertido em `null` no submit (`:699`). Trocar o de `AgendaPage` mexeria em 5 derivações (`:67-70,88-92,99-101`). | ❌ **refutada** — o `Combobox` trafega `string` opaca e **cada consumidor mantém o seu sentinela**. Nenhuma semântica de filtro é tocada |
| P10 | `packages/ui` roda vitest em ambiente `node`, sem DOM | ✅ Sem `vitest.config.ts` e sem `vite.config.ts` no pacote → defaults. As 3 suítes são puras; `scroll-lock.spec.ts:10` **finge** o DOM com `{ style: { overflow: "" } }`. | ✅ confirmada — é o que torna a D5 uma mudança de infra real, não um detalhe |
| P11 | `jsdom` já está disponível (aparece no lockfile) | **❌ FALSA.** As 2 ocorrências em `pnpm-lock.yaml:3344,3356` são a **peerDependency opcional** do `vitest@2.1.9` — não instalado. `@testing-library/*` não aparece. | ❌ **refutada** — `pnpm install` com **rede** é pré-requisito da `u-1`. Registry verificado alcançável: `jsdom@30.0.1`, `@testing-library/react@16.3.2` (peer `@testing-library/dom@^10`, React `^18` ✓) |
| P12 | Um `vitest.config.ts` em `packages/ui` contraria o precedente | **❌ FALSA.** A regra da casa (0011 §P2) é "herda o `vite.config.ts`" — e a exceção declarada é `apps/api`, que **não tem** `vite.config.ts` para herdar. `packages/ui` está na mesma situação: é um pacote tsup, sem vite. | ❌ **refutada** — criar o arquivo é seguir a regra, não quebrá-la. E o `apps/painel/CLAUDE.md:28` não é tocado, porque fala do painel |
| P13 | O componente novo aparece no painel/agendar assim que o arquivo é salvo | **❌ FALSA**, e 🔧 **a evidência que eu dei também era falsa** (`critique.md` C15). O motivo real é `packages/ui/package.json:6` — `main: ./dist/index.js`; o fonte não é resolvido. Quanto ao `optimizeDeps.exclude`: `painel` ✅ (`vite.config.ts:8-10`), `admin` ✅ — **e ele não consome o Combobox** — mas `apps/agendar/vite.config.ts` **não tem**. | ❌ **refutada** — `ui` **inteiro** antes de qualquer consumidor. ⚠️ E o erro apontava para o lado errado: o único app **consumidor** sem a exclusão é o `agendar`, a superfície pública, onde o Vite **pré-bundla** `@aurea/ui` — depois da `u-7` o dev server de lá pode servir a cópia velha. A `a-1` ganha "limpar `node_modules/.vite`" |
| P14 | `rotuloFuso` é usado só dentro do `FusoSelect` | **❌ FALSA.** É usado **fora**: `ConfigPage.tsx:17,29,30`, alimentando o diff do `ConfirmarAlteracoesModal`. ⚠️ E é a **mesma string duplicada** do `rotulo` local (`FusoSelect.tsx:8`). | ❌ **refutada** — `lib/fusos.ts` **fica no painel** mesmo que o `FusoSelect` desapareça (spec §Riscos 4). A duplicação some quando o `ConfigPage` monta as `opcoes` com `rotuloFuso` |
| P15 | Existe lint cobrindo ARIA no pacote | **❌ FALSA.** `packages/ui/eslint.config.js:1-3` reexporta o base cru: sem `eslint-plugin-jsx-a11y`, sem `react-hooks`. | ❌ **refutada** — nada automático vai cobrar `aria-*` nem deps de `useEffect`. É o que transfere o peso para a suíte `jsdom` da D5 |
| P16 | `useProfissionais().data` é sempre um array | **❌ FALSA.** É `Profissional[] \| undefined` (`useProfissionais.ts:13`, sem `initialData`/`placeholderData`). Só `AgendaPage` trata vazio (`:216,251-254`); as duas `DisponibilidadePage` **não tratam nem vazio nem carregando**. | ❌ **refutada** — é o que dá conteúdo real ao `textoVazio` (critério 5): hoje as duas telas degradam em silêncio |

⚠️ **Onze premissas de dezesseis refutadas.** Duas delas (P4, P5) derrubam decisões da spec
**aprovada**, e é por isso que esta seção existe.

## Correção da D2/D3

| | Spec (aprovada) | Plano (após P4/P5) |
|---|---|---|
| **D2** | "Abaixo de `sm:`, abre em `BottomSheet`; no desktop, dropdown ancorado" | Abaixo de `sm:` o painel é **tela cheia com a busca no topo**, próprio do Combobox; no desktop, popover ancorado. **Mesma árvore**, diferença por variante Tailwind. O `BottomSheet` **não** é usado; o `travarScroll` **é** |
| **D3** | "O caminho `BottomSheet` é opt-out por prop" | 🔴 **RESSUSCITADA** como `variante?: "ancorado" \| "telaCheia"` (default `ancorado`) — ver abaixo |

**O que não muda:** a decisão de produto que o Augusto aprovou — *no telefone a lista não disputa
espaço com o teclado virtual* — é entregue, e por uma geometria que sobrevive ao iOS, coisa que a
folha colada na base não fazia. O que mudou foi o mecanismo, porque o mecanismo escolhido não
tinha foco nem teclado, que são o conteúdo da spec.

### 🔧 Segunda correção — eu matei a D3 junto, e não devia (`critique.md` C1-C5)

A redação anterior dizia que "o motivo da D3 deixa de existir junto". **Não deixou.**
`apps/admin/CLAUDE.md:61-63` dá **três** motivos para o `BottomSheet` ser errado lá — "448px fixos
colados na borda inferior, alça de arrastar, e o **`travarScroll` desloca a página no desktop**".
Eliminei os dois primeiros e **mantive o terceiro**, ainda por cima estendendo-o ao desktop. Sobrou
o motivo mais estrutural dos três, e a válvula de escape tinha sido removida.

E a P5, que era o único suporte escrito para apagar a D3, chega à conclusão certa por argumento
errado: `seletor-dia.tsx:53-58` mede **overflow do próprio elemento**, não o viewport, e
`grade-horarios.tsx:33` recebe `colunas` do consumidor, não da tela. O precedente real de adaptação
a viewport na casa é **variante Tailwind** (`AppLayout.tsx:110,123,129`). A leitura honesta é *"a
casa não usa `matchMedia` porque usa `sm:`"*, não *"a casa se recusa a bifurcar"*.

**A D3 volta como `variante`** — que é o precedente que eu mesmo citei (`colunas?: 3 | 4`) — e ela
costura cinco achados de uma vez: devolve ao `admin` o direito de consumir o componente, permite
travar o scroll **só** onde há tela cheia, e dispensa `matchMedia`.

## Arquivos por app (criar/alterar)

### api
Nenhum. ⚠️ Se algo de `apps/api` aparecer no diff, alguém saiu do escopo.

### contracts
Nenhum. ⚠️ Idem — `OpcaoCombobox` é tipo de apresentação e mora em `@aurea/ui`.

### ui (`packages/ui`)
| arquivo | ação | o quê |
|---|---|---|
| `package.json` | alterar | devDeps: `jsdom@^30`, `@testing-library/react@^16`, `@testing-library/dom@^10`, `@testing-library/user-event@^14`. O script `test` **já existe** (`:18`) |
| `vitest.config.ts` | **criar** | `environment: "node"` (default da casa) — o `jsdom` entra **por arquivo**, via docblock, para não cobrar DOM das 3 suítes puras existentes. Ver `u-1` |
| `src/combobox-nav.ts` | **criar** | `semAcento`, `filtrarOpcoes`, `proximoIndice` |
| `src/combobox-nav.spec.ts` | **criar** | suíte pura, ambiente `node` |
| `src/combobox.tsx` | **criar** | o componente |
| `src/combobox.spec.tsx` | **criar** | suíte `jsdom` (`// @vitest-environment jsdom`) |
| `src/combobox.gate.spec.ts` | **criar** | 🔴 **`u-8`** — o gate estrutural que trava a regra negativa (sem rede + lista congelada de props). Estava só na `tasks.md`; o plano não o listava aqui nem na ordem de execução (`critique.md` C16) |
| `src/index.ts` | alterar | `export { Combobox, type OpcaoCombobox } from "./combobox.js";` |

### painel
| arquivo | ação | o quê |
|---|---|---|
| `src/pages/agendamento/AgendaPage.tsx` | alterar | `<select>` (`:212`) → `Combobox`. **Mantém** o sentinela `TODOS` e a classe própria de `:215` |
| `src/pages/agendamento/DisponibilidadePage.tsx` | alterar | dois sites (`:75`, `:717`). Mantém `"geral"` e `""`; passa `inputClass` |
| `src/components/FusoSelect.tsx` | **remover** | vira casca de 2 props; a casca não ganha nada (spec §Riscos 4) |
| `src/pages/agendamento/ConfigPage.tsx` | alterar | consome o `Combobox` direto, montando `opcoes` de `FUSOS` com `rotuloFuso` (mata a duplicação da P14). **+ comentário** no `<select>` de `:338` dizendo por que ele fica nativo |
| `src/lib/fusos.ts` | manter | ⚠️ **não some** — `rotuloFuso` é usado em `ConfigPage.tsx:29-30` (P14) |

### agendar
| arquivo | ação | o quê |
|---|---|---|
| `src/components/TelefoneInput.tsx` | alterar | `<select>` (`:95`) → `Combobox`. 🔴 `emitir`/`aoTrocarPais` (`:67-85`) **intocados**. Rótulo passa a incluir `p.nome` (o C3 da spec). `min-w-0`/`shrink` preservados para 360px |

### admin
| arquivo | ação | o quê |
|---|---|---|
| `src/pages/AuditoriaPage.tsx` | alterar | **só comentário** no `<select>` de `:58` |
| `src/pages/TenantsPage.tsx` | alterar | **só comentário** no `<select>` de `:64` |

⚠️ **Isto reconcilia uma inconsistência da spec**: §Escopo diz "qualquer mudança no `apps/admin`"
fora, e o critério 10 pede comentário nos três que ficam. Resolução: **comentário é documentação,
não comportamento** — zero mudança funcional, zero classe, zero JSX. Se o diff do admin tiver
qualquer outra coisa, é violação de escopo.

### specs
| arquivo | ação |
|---|---|
| `specs/system/roadmap.md` | marcar **#19** como feito (e o #62 já aponta para cá) |

## Ordem de execução

Não há `contracts` nem `api`, então a ordem canônica degenera em `ui → painel/agendar → admin`.
🔴 **A P13 torna isso obrigatório, não preferencial**: os apps leem o `dist` do `@aurea/ui`.

1. **`u-1`** — `pnpm add -D` das quatro devDeps + `vitest.config.ts`. **Primeiro**, senão `u-3` e
   `u-5` seriam escritos às cegas. ⚠️ Exige rede (P11).
2. **`u-2`** — `combobox-nav.ts` (lógica pura).
3. **`u-3`** — `combobox-nav.spec.ts`. **Antes** do componente: se `proximoIndice` estiver errado,
   o erro aparece no teste, não numa tela.
4. **`u-4`** — `combobox.tsx` + `u-5` `combobox.spec.tsx` + `u-6` export no `index.ts` +
   **`u-8`** `combobox.gate.spec.ts` (lê o fonte da `u-4`, então vem depois dela).
   ⚠️ **`u-1`…`u-6` e `u-8` no mesmo commit** — entre o `vitest.config.ts` existir e as suítes
   existirem, o `turbo run test` da raiz pode reprovar. 🔧 A `u-7` **fica de fora da regra de
   commit**: é um `build` cujo produto está no `.gitignore`, então não há o que commitar nela
   (`critique.md` C17 — as duas redações anteriores discordavam e ambas englobavam a `u-7`).
5. **`u-7`** — `pnpm --filter @aurea/ui build`. **Portão**: nada nos apps funciona antes disto.
6. **`p-1`…`p-4`** — painel. 🔴 **`p-1` é DOIS commits** (`critique.md` C22): (a) o `ConfigPage`
   passa a consumir o `Combobox` com o `FusoSelect` ainda no disco, morto; (b) delete puro do
   `FusoSelect`. Sem isso a `p-1` não é reversível como as outras — revertê-la ressuscitaria um
   arquivo deletado **e a duplicação da P14 junto**.
   O `ConfigPage` **primeiro**: é o único site com comportamento já aprovado em teste funcional,
   então serve de calibragem para os outros três.
7. 🔴 **Um commit por consumidor**, daqui em diante. O rollback "por etapas" que o §Riscos promete
   **só existe se a granularidade existir** — sem isso, "reverter um consumidor" é edição manual,
   não `git revert` (`critique.md` C20).
7. **`a-1`** — agendar: `TelefoneInput`. **Depois** do painel, porque é superfície pública e é o
   único onde um erro de migração chega a um anônimo.
8. **`d-1`** — os dois comentários no admin.
9. **`s-1`** — o roadmap.

## Riscos / rollback

1. 🔴 **Regressão visual em cinco telas, e o teste funcional não é meu.** Mitigação: `className`
   por consumidor (P7) — cada site passa exatamente a classe que já tinha, então o gatilho
   renderiza igual ao `<select>` que substituiu. O que **muda de propósito** é o painel aberto.
   O `admin` fica intocado.
2. 🔴 **O `TelefoneInput` é o único site onde um erro chega a um anônimo, e não há rede de zod no
   cliente (P2).** Mitigação: `emitir`/`aoTrocarPais` (`:67-85`) são **intocados** — a migração
   troca só o `<select>` pelo gatilho, e o `onChange` do combobox chama o mesmo `aoTrocarPais(iso)`.
   Critério de aceite: o valor emitido continua sendo `+<ddi><dígitos>` ou `null`, e a troca de
   país continua truncando (`:82`) exatamente como hoje.
3. ⚠️ **A árvore única pode não sobreviver ao teclado do iOS.** É o motivo da geometria (busca no
   topo). Se o teste funcional do Augusto mostrar que não basta, o fallback nomeado é um listener
   de `visualViewport` no painel — **não** voltar ao `BottomSheet`, que continua sem foco.
4. ⚠️ **`jsx` nas suítes `.tsx` sem `vite.config.ts`.** O vitest transforma TSX por esbuild lendo o
   `jsx` do tsconfig (`react-jsx`). Se não resolver o runtime automático, o conserto é
   `esbuild: { jsx: "automatic" }` no `vitest.config.ts` que a `u-1` já cria. Risco de config, não
   de design.
5. ⚠️ **418 opções sem virtualização** (spec §O #20 pousa aqui?). Medido na `u-5`, decidido no #20.
6. **Rollback — corrigido, porque a redação anterior prometia mais do que entregava**
   (`critique.md` C20-C22):
   - ✅ **Por consumidor:** `git revert` do commit daquele site devolve o `<select>` sem tocar nos
     outros — **e isso exige um commit por consumidor**, que agora está na §Ordem de execução. Sem
     a granularidade, a promessa era falsa.
   - ⚠️ **Reverter o `index.ts` NÃO é rollback global depois da `p-1`.** Antes dela, sim: deixa
     `combobox*` órfãos e inertes. Depois, os consumidores importam `Combobox`, e remover o export
     **quebra `typecheck` e `build`** de `painel` e `agendar` (`turbo.json`, `dependsOn: ["^build"]`).
     É rollback de **pré-integração**, e o plano o apresentava como global.
   - 🔴 **A `p-1` é de categoria diferente** — migra, **deleta** o `FusoSelect` (100 linhas) e desfaz
     a duplicação da P14. Por isso vira dois commits; reverter só o (a) volta a tela ao estado
     testado sem ressuscitar nada.
   - ✅ **A `a-1` é genuinamente atômica:** um arquivo, `emitir` intocado, e a guarda de chave
     desconhecida fica **inerte** se o `<select>` voltar (com `<select>` o `iso` só vem de uma
     `<option>` própria).
   - As devDeps de teste podem ficar: não têm efeito em runtime.
