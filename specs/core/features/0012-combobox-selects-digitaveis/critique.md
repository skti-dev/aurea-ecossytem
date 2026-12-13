# critique — [0012] Combobox

> Quatro leitores adversariais independentes (dois no `invariantes-guard`, dois aqui), com mandato
> de **falsificar**. Toda afirmação de terceiro foi reverificada na fonte antes de entrar neste
> documento.

## Veredito: 🔴 **NO-GO** · confiança **alta**

| Dimensão | Veredito |
|---|---|
| Produto — o critério de migração | 🔴 **NO-GO** — o **C2 não é satisfeito por nenhum dos 8 sites**, e a spec o invoca em dois |
| Direção cross-app | ✅ **GO** — sem ressalva (ver §O que sustentou) |
| As 3 invariantes | 🔴 **NO-GO** na invariante 3 → ver `invariantes-guard.md`; ajustes já aplicados |
| Padrões (CLAUDE.md por app) | 🔴 **NO-GO** — a D3 foi apagada com premissa falsa e o motivo mais estrutural sobreviveu |
| Escopo | 🔴 **NO-GO** — a `a-1` destrói o único nome acessível do `agendar` |
| Tasks ↔ plano | ⚠️ **GO com ajustes** — `u-8` órfã, granularidade de commit contraditória, uma evidência falsa |
| Riscos / rollback | 🔴 **NO-GO** — "por etapas e barato" pressupõe granularidade que nenhum artefato exige |

---

## A espinha: uma decisão errada, cinco consequências

Ao demolir a **D2** (o `BottomSheet`), o `plan.md` demoliu junto a **D3** (o opt-out por prop),
alegando que *"o motivo da D3 deixa de existir junto"*. **Não deixou.**

`apps/admin/CLAUDE.md:61-63` dá **três** motivos para o `BottomSheet` ser errado lá: "448px fixos
colados na borda inferior, alça de arrastar, e o **`travarScroll` desloca a página no desktop**".
O plano eliminou os dois primeiros e **manteve o terceiro** — e ainda o estendeu ao desktop, onde
ele não tem função. Com a válvula de escape removida, sobrou o motivo mais estrutural dos três.

### 🔴 C1 · `travarScroll` no desktop previne um bug impossível e importa um defeito documentado

`plan.md` justificava: *"no desktop impede o popover de descolar da âncora, que é um bug de
verdade"*. **Não é bug — não pode acontecer.** Um elemento `position: absolute` tem como containing
block o ancestral posicionado (o próprio container do Combobox); rolar a página move os dois no
mesmo sistema de coordenadas. `absolute` é **imune a scroll por construção**. Só um popover
portalado ou `fixed` descolaria, e não há portal (P6).

Em troca, o custo é real: `scroll-lock.ts:20-25` seta `overflow: hidden` **sem nenhuma compensação
de largura de barra de rolagem** — e a compensação é estruturalmente impossível, porque
`AlvoTravavel` (`:2-4`) modela só `{ style: { overflow: string } }`. Numa tela longa, o documento
reflui a cada abertura de dropdown. É o efeito que `apps/admin/CLAUDE.md:62` nomeia palavra por
palavra como defeito — e o plano o vendia como benefício.

⚠️ E um combobox **não é modal**: travar o scroll da página a cada abertura de dropdown num app de
desktop é mudança de comportamento que nenhum critério cobre e que ninguém pediu.

### 🔴 C2 · O Combobox quebra dentro do `BottomSheet` da própria casa — nas duas geometrias

O plano nomeia esse cenário como real **duas vezes** (`plan.md` §Foco, `tasks.md` `u-4`), citando
`ConflitosExpedienteSheet` e `ReservaDetalheSheet`. Verificado em `bottom-sheet.tsx`:

1. **`:76-78`** — o painel é `transition-transform` com `translate-y-0`/`translate-y-full`. Um
   `transform` não-`none` **cria containing block para `position: fixed`**. O `fixed inset-0` do
   Combobox resolveria contra a caixa do sheet (`max-w-md`, `max-h-[90vh]`), não contra o viewport
   — e durante os 300ms de saída iria junto para fora da tela.
2. **`:96`** — o corpo é `min-h-0 flex-1 overflow-y-auto`, que **clipa** o popover `absolute`.

🔴 O agravante: **eu enumerei esse `overflow-y-auto` na premissa P4** e depois esqueci dele ao
desenhar a geometria própria. `tasks.md` menciona "não há portal", mas só como argumento a favor do
`type="button"`, nunca como risco de posicionamento.

✅ **Mas é barato de resolver:** verificado que **nenhum dos 5 sites de migração está dentro de um
sheet** — `ConflitosExpedienteSheet` e `ReservaDetalheSheet` têm **zero** selects. O cenário é
hipotético nesta spec. A saída honesta é declarar não-suportado e abrir item de roadmap, em vez de
importar `createPortal` e reabrir z-index, foco e propagação de Esc.

### 🔴 C3 · A casca do painel clipa fora-de-fluxo — e o comentário dela diz que é para isso

`AppLayout.tsx:63-66`:

```
// overflow-x-hidden: impede que algum elemento fora de fluxo (ex.: tooltip w-56 de
// um Campo perto da borda) crie rolagem horizontal [...]
<div className="min-h-screen overflow-x-hidden bg-gray-50">
```

É ancestral dos **quatro** sites do painel. `overflow-x: hidden` com `overflow-y: visible` faz o
`overflow-y` computar como `auto` (CSS Overflow §3): a casca é scroll container nos dois eixos.

O `FusoSelect` sobrevive hoje **por acidente**: seu `<ul>` é `w-full` (`:73`), então nunca excede a
caixa do gatilho horizontalmente. **O plano nunca escreve que o popover é `w-full`** — só constrange
`max-h-64`. Um popover que se alargue para caber o `detalhe` à direita é recortado em silêncio.

⚠️ A auditoria de ancestrais parou no pai imediato: o `grid grid-cols-2` de
`DisponibilidadePage.tsx:715` foi corretamente conferido, e o `Card` (`campos.tsx:41`) de fato **não**
clipa. **A casca do app é que ficou de fora.**

### 🔴 C4 · z-index não existe em nenhum dos três artefatos, e a colisão é exata

`grep` por `z-`/`zIndex` nos três: **zero**. A escala real do ecossistema:

| valor | onde |
|---|---|
| `z-[100]` | `ToastContext.tsx:64` |
| `z-50` | `bottom-sheet.tsx:65` |
| **`z-40`** | **`AppLayout.tsx:129` — barra de abas, `fixed inset-x-0 bottom-0 … sm:hidden`** |
| `z-30` | `FusoSelect.tsx:73` |
| `z-20` | `InfoTooltip.tsx:17` |

A barra de abas é `z-40` **e `sm:hidden`** — existe exatamente na faixa em que o painel seria
tela-cheia. Herdando o `z-30` do `FusoSelect` (o precedente que estamos movendo), o combobox
"tela cheia" no telefone renderiza **por baixo da barra de abas**.

### ⚠️ C5 · A P5 chega à conclusão certa por um argumento errado

A P5 refutava "existe precedente de bifurcar por viewport" com "zero `matchMedia`". Mas os dois
precedentes que ela oferece não são análogos: `seletor-dia.tsx:53-58` mede **overflow do próprio
elemento**, não o viewport; `grade-horarios.tsx:33` recebe `colunas` do consumidor, não da tela. O
precedente real de adaptação a viewport na casa é **variante Tailwind**, usada por toda parte
(`AppLayout.tsx:110,123,129`; admin `sm:max-w-xs`).

A leitura honesta é *"a casa não usa `matchMedia` porque usa `sm:`"*, não *"a casa se recusa a
bifurcar por viewport"*. Importa porque essa premissa era o **único suporte escrito** para apagar a
D3 — e C1/C2 mostram que a D3 era necessária.

### 🔴 A saída que costura C1–C5

**Ressuscitar a D3 como prop de geometria do consumidor** — `variante?: "ancorado" | "telaCheia"`,
default `"ancorado"`. É literalmente o precedente que o próprio plano cita (`grade-horarios.tsx:33`,
`colunas?: 3 | 4`), e resolve os cinco de uma vez: o admin recupera o direito de consumir o
componente; `travarScroll` passa a valer **só** em `"telaCheia"`, onde tem função; e nada disso
precisa de `matchMedia`.

Mais três correções pontuais: popover **`w-full`** (C3), **z-index explícito acima de 40** (C4), e
**declarar "dentro de `BottomSheet` não é suportado"** (C2).

---

## Produto — o critério de migração não anda com três pernas

### 🔴 C6 · O **C2 é falso nos dois sites em que a spec o invoca**

O C2 diz: *"a lista foi curada por limitação. Foi cortada **porque** o `<select>` não aguentaria a
completa"*.

**`TelefoneInput`.** A spec sustenta o C2 com *"a limitação declarada no comentário da linha 18"*.
O comentário real (`TelefoneInput.tsx:18`) é:

> `// Lista curada dos países mais comuns para o público brasileiro. Brasil em primeiro (default).`

Isso é **curadoria de produto**, não limitação de controle — nenhuma palavra sobre `<select>`. E a
própria **D8** diz qual é o bloqueio verdadeiro: a tabela `digitos: number[]` (`:15`) que sustenta
o E.164. Um `<select>` com 200 `<option>` funciona, e no telefone a roda do SO tem busca por
digitação nativa.

**`FusoSelect`.** A §Correção (c) da própria spec diz que o seletor **nunca foi um `<select>`** e
que o que trava o #20 é a fonte da lista. Se o corte não foi imposto pelo controle, C2 é falso — e,
de todo modo, o site **já é um combobox**: a linha 4 da tabela é decidida pela **D1** (extração),
não pelo critério. Estava mal rotulada.

**Consequência.** Dos 5 "migra": **3 se apoiam só em C1**, 1 é extração, e **1 fica com C3 sozinho**
— e a spec escreve o argumento contra si mesma: *"se o único ganho fosse o rótulo, a correção
honesta seria uma linha e não um componente"*.

### ⚠️ C7 · O C1 é literalmente verdadeiro e materialmente **não medido**

Não há teto: `schema.prisma:177-192` (`model Profissional`, só `@@index([tenantId])`),
`ListarProfissionaisService.ts:12-16` (`findMany` **sem `take`/`skip`**), zero ocorrências de
`MAX_PROFISSIONA|quota` no repo. C1 não é vazio.

**Mas o repo tem três sinais de escala pequena, e nenhum está na spec:**

1. `coresProfissional.ts:22-32` — paleta **fixa de 8 cores** com `PALETA[hash(id) % 8]`. Acima de 8
   a distinção visual da agenda colide **por construção**. É o único número do repo que fala de
   escala esperada, e ele diz ~8.
2. `ProfissionaisPage.tsx:135-160` — a tela que **gerencia** a lista renderiza tudo, sem busca e sem
   paginação. A 0012 não a toca.
3. `AgendarPage.tsx:299-312` — a lista **pública** de profissionais é um `<ul>` de botões, sem
   busca. Mesma lista, mesma propriedade C1, superfície anônima — e o critério nunca é aplicado ali.

Ou N é pequeno, e as três migrações C1 são cosmética cara; ou N cresce, e a 0012 conserta o
**filtro** e deixa o **browse** quebrado nos dois lugares onde se percorre a lista de verdade.
⚠️ **O repo não sabe. O banco sabe** — a skill `db-query` responde
`SELECT "tenantId", count(*) … GROUP BY 1 ORDER BY 2 DESC` num comando. Enquanto não for medido, a
spec deve declarar C1 como **aposta**, não como dado.

### 🔴 C8 · Decisão de produto pendente: a `a-1` deveria sair da 0012

Com o C2 refutado (C6), o `TelefoneInput` fica de pé **só pelo C3**, que a própria spec diz valer
uma linha. E:

- O roadmap **já diz o que basta**: o #67 *"depende do **combobox** (a 0012 destrava)"* — depende do
  componente **existir**, não da migração ter acontecido.
- O custo é pago na única superfície **anônima**, onde não há zod no cliente, e o ganho C2 fica
  represado por decisão da própria spec (D8).
- Trocar 12 itens que hoje abrem a roda do SO por um painel tela-cheia é regressão de UX móvel pelo
  **parágrafo de abertura do próprio critério**.

⚠️ **Isto é decisão do Augusto, não do validador.** O que fica na 0012 se a `a-1` sair é uma linha:
`{p.bandeira} {p.nome} +{p.ddi}`.

---

## Escopo

### 🔴 C9 · A `a-1` destrói o **único nome acessível real** do `agendar`

`grep htmlFor` nos quatro apps devolve **2 ocorrências**. Uma delas é
`TelefoneInput.tsx:92-94` — `<label className="sr-only" htmlFor={id-pais}>País</label>` apontando
para o `<select id={id-pais}>` (`:96`), que ainda tem `aria-label` (`:100`).

O `<select>` que a `a-1` remove é o **único campo de `apps/agendar` com rótulo programaticamente
associado** — e a P8 do plano só olhou os três sites do painel antes de concluir "não há o que
preservar". A `a-1` não menciona `id`, nem `rotuloAcessivel`, nem o `<label>` de `:92`.

E o plano nunca diz **onde o `id` pousa**: no gatilho `<button>` ou no `<input role="combobox">`
que só existe com o painel aberto. Se pousar no input, o `htmlFor` fica órfão e a superfície pública
**regride**.

### 🔴 C10 · `textoVazio`/`textoSemResultado` são props sem default, e só 1 de 5 tasks as passa

| task | `textoVazio` | `textoSemResultado` | `rotuloAcessivel` |
|---|---|---|---|
| `p-1` ConfigPage | — | — | — |
| `p-3` Disponibilidade ×2 | ✅ | — | — |
| `p-4` AgendaPage | — | — | ✅ |
| `a-1` TelefoneInput | — | — | — |

Se obrigatórias em TS, três tasks reprovam `typecheck`. Se opcionais, o **critério 5 da spec** é
entregue em 1 site de 5.

### ⚠️ C11 · O rótulo do gatilho não está decidido, e ele briga com o layout

`OpcaoCombobox` só tem `chave`/`rotulo`/`busca`/`detalhe`, e o gatilho renderiza "o rótulo do
selecionado". A `a-1` manda o rótulo incluir `p.nome` — então o gatilho passa de `🇵🇹 +351` (~8
caracteres) para `🇵🇹 Portugal +351` (~17), num `flex gap-2` compartilhado com o `<input type="tel">`
(`TelefoneInput.tsx:91,117`), e a própria `a-1` exige não estourar em 360px. **Ou o layout estoura,
ou o C3 não chega ao gatilho** — e o C3 é a única justificativa restante do site.

### ⚠️ C12 · O `<label>` implícito do `agendar` passa a mirar o gatilho

`AgendarPage.tsx:440-442` envolve o `TelefoneInput` num `<label>` sem `htmlFor`. A associação
implícita liga ao **primeiro descendente rotulável** — que passará a ser o gatilho `<button>`.
Clicar em "Telefone (WhatsApp)" abriria a lista de países. Hoje abre o `<select>`, então é empate —
mas o desfecho passa de "roda do SO" para tomada de tela inteira.

### ℹ️ C13 · O `ConfigPage` **não** incha — mas o conhecimento vai para o lugar errado

Medido: `ConfigPage.tsx` = 392 linhas, `FusoSelect.tsx` = 100. A `p-1` acrescenta ~15 e remove 100 —
saldo ≈ **−85 linhas**. A preocupação com inchaço não se sustenta.

A crítica válida é outra: a `p-1` põe numa página de formulário o conhecimento *"como se busca um
fuso"* (`cidade + regiao + offset + tz`), que hoje mora colado ao dado. `lib/fusos.ts` **fica de
qualquer forma** (P14) e já exporta `rotuloFuso`. Exportar `OPCOES_FUSO` de lá custa o mesmo e deixa
o **#20** mexendo num arquivo de dados em vez de numa página com react-hook-form e modal de diff.

### ℹ️ C14 · O #19 nomeia três listas; a spec examina duas

O #19 diz "listas longas (**serviços**, profissionais e, sobretudo, fuso)". A spec nunca menciona
serviços. Está **certo** não migrar (não há `<select>` de serviço — são checkboxes em
`ProfissionaisPage.tsx:173+` e cards no `agendar`), mas fechar o item sem tocar numa das três
motivações citadas merece uma linha.

---

## Tasks ↔ plano

### 🔴 C15 · Uma evidência do plano é **falsa**, e erra do lado que importa

`plan.md` P13 e o cabeçalho de `tasks.md` afirmam que os apps excluem `@aurea/ui` do `optimizeDeps`
"(`vite.config.ts:8-10` **dos três**)". Verificado:

| app | `optimizeDeps.exclude` |
|---|---|
| `apps/painel/vite.config.ts:8-10` | ✅ |
| `apps/admin/vite.config.ts:8-10` | ✅ — **e o admin não consome o Combobox** |
| `apps/agendar/vite.config.ts` | ❌ **não existe** |

O único app **consumidor** sem a exclusão é justamente o `agendar`, a superfície pública — o que
torna a `a-1` **mais** frágil do que o plano supõe, não menos. A conclusão (o `u-7` é portão
obrigatório) sobrevive, mas pelo `main: ./dist/index.js` de `packages/ui/package.json:6`.

### ⚠️ C16 · `u-8` é órfã no plano

Existe em `tasks.md`, e o `plan.md` a cita **uma vez**, na tabela de invariantes. Mas §Arquivos por
app **não lista** `combobox.gate.spec.ts`, e §Ordem de execução vai de `u-1` a `u-7` e **pula a
`u-8`**. Quem executar pelo plano não cria o gate — que é exatamente o artefato que o
`invariantes-guard` exigiu para a regra negativa deixar de ser prosa.

### ⚠️ C17 · Granularidade de commit contraditória, e ela engloba um passo não-commitável

`plan.md` diz "`u-1`…`u-6` no mesmo commit"; `tasks.md` diz "`u-1` a `u-8`". Além de discordarem,
ambos abarcam a `u-7`, que é um **build** cujo produto é ignorado pelo git (`dist/`). Não há o que
commitar nela. E a `u-8` aparece **antes** da `u-7` no documento — renumerar custa zero.

### ⚠️ C18 · A DoD roda a suíte do app que não muda e não roda a dos que mudam

A DoD pede `pnpm --filter @aurea/api test` como *"rede de segurança contra escopo vazado"*. **A
justificativa não se sustenta:** rodar a suíte da api não detecta que um arquivo da api foi tocado —
se nada foi tocado ela passa por vacuidade, e o turbo a serve do cache. O que detecta escopo vazado
é `git diff --stat apps/api`.

E o inverso: `apps/painel` e `apps/agendar` **têm** script `test`, e a DoD não os roda — são os dois
apps que a feature altera. A linha certa é `pnpm test` na raiz (cobre os cinco pacotes) **mais**
`git diff --stat apps/api packages/contracts` vazio.

### ✅ C19 · As dependências declaradas estão **corretas**, uma a uma

`u-1`→`u-5`; `u-2`→`u-3`; `u-2`+`u-4`→`u-5`; `u-4`→`u-8`; `u-6`+`u-7`→`p-*`; `p-*`→`a-1`;
`a-1`→`d-1`→`s-1`. **Nada consome algo que ainda não existe.**

---

## Riscos / rollback

### 🔴 C20 · "Por etapas e barato" pressupõe granularidade que nenhum artefato exige

O plano diz *"reverter um consumidor devolve o `<select>` daquela tela"*. Isso é `git revert` **se e
somente se** cada task for um commit — e a **única** regra de commit que existe agrupa `u-1..u-8`
(C17). Sem commit por consumidor, "reverter um consumidor" é edição manual, não revert.

### 🔴 C21 · "Reverter o `index.ts` desliga o componente" só vale numa janela que fecha na `p-1`

Verdade **antes** da `p-1`. Depois, os cinco consumidores importam `Combobox`; remover o export
quebra `typecheck` e `build` de `painel` **e** `agendar` (`turbo.json`, `dependsOn: ["^build"]`). O
plano apresenta como global um rollback que é de pré-integração.

### 🔴 C22 · A `p-1` **não** é reversível como as outras quatro

As outras trocam um `<select>` por um `Combobox` no mesmo arquivo. A `p-1` faz **três coisas num
pacote**: migra o `ConfigPage`, **deleta** o `FusoSelect` (100 linhas) e desfaz a duplicação da P14.
Reverter a `p-1` ressuscita um arquivo deletado **e a duplicação junto**.

**Ajuste:** partir em dois commits — (a) `ConfigPage` consome o `Combobox` com o `FusoSelect` ainda
no disco (morto); (b) delete puro. Reverter só o (a) volta a tela ao estado testado sem tocar em
mais nada.

### ✅ C23 · A `a-1` **é** genuinamente atômica — aqui o plano está certo

Toca **um** arquivo; `emitir` fica intocado por instrução; e a guarda de chave desconhecida fica
**inerte** se o `<select>` voltar, porque com `<select>` o `iso` só pode vir de uma `<option>` que o
próprio componente emitiu. `git revert` de um arquivo, zero efeito colateral.

---

## O que sustentou

- ✅ **Direção cross-app, sem ressalva.** `packages/ui/package.json:28` já declara
  `@aurea/contracts` e a dependência é real e usada (`cor.ts:15`). `@aurea/ui` **já está a jusante**
  de `contracts` — pôr `OpcaoCombobox` em `ui` não cria aresta nova nem inverte nenhuma. Precedente
  do mesmo gênero: `DiaSelecionavel`/`HorarioSelecionavel` são exportados de `ui`, não de
  `contracts`.
- ✅ **A contagem de 7 `<select>`**, e os três "fica nativo": `AcaoAuditoria` tem exatamente 10
  opções (`admin.ts:315-326`), `TenantsPage.tsx:64-75` tem 3, `ConfigPage.tsx:338-345` tem 2. A
  decisão de não tocar o `apps/admin` é sólida.
- ✅ **`Combobox` em inglês com props em PT-BR está certo, e há precedente.** `index.ts` exporta
  `cn`, `Button`, `BottomSheet`, `ConfirmProvider`, `useConfirm` — todos em inglês. A regra real da
  casa é PT-BR em **UI, textos, erros, comentários e domínio**, não no nome da primitiva de design
  system. ⚠️ Mas o plano faz um overclaim: `ButtonProps` é `variant`/`size`, em inglês. A regra é
  "props de **domínio/estado** em PT-BR, props de **variação visual** herdadas do shadcn em inglês".
  A conclusão sobrevive; o argumento como escrito é refutável em uma linha. **Fecha a questão em
  aberto #6 da spec.**
- ✅ **As refutações da P4, P5 (na conclusão), P7, P10, P12 e P14** conferem na fonte.
- ✅ **O bug do `Enter` no `FusoSelect`** é real e a `u-4` está certa em exigir `preventDefault()`
  incondicional.
- ✅ **A regra 3 do admin (cores)** é respeitada: `bg-primaria-50` resolve para a rampa de fallback
  índigo (`preset.js:24-28`), que é o que a regra manda continuar acontecendo. E o aviso do
  modificador de opacidade está corretamente proibido.
- ⚠️ **Ressalva de vocabulário:** o `carregando` do `SeletorDia` significa "desabilita os botões de
  carregar mais enquanto busca" — nome igual, semântica diferente da pretendida ("resposta ainda não
  chegou"). O precedente é de **vocabulário**, não de comportamento; escrever isso no docstring.

---

## Achado adjacente, fora do escopo

ℹ️ A armadilha do **#27** já foi pisada e ninguém viu: `AgendaCalendario.tsx:161` tem
`ring-primaria-400/50`, regra que **não é emitida**. Como não há lint de estilo, a única guarda na
0012 é uma frase. Risco aceito, não achado desta spec — mas confirma que o #27 tem custo corrente.

ℹ️ **Colisão de numeração:** `AgendaPage.tsx:39,56-57` já referencia `(0012)` querendo dizer
`modules/agendamento/0012-agenda-todos-profissionais`. A `p-4` edita exatamente essa região —
qualquer comentário novo tem de escrever **`core/0012`**, senão o próximo leitor atribui a mudança
à spec errada.
