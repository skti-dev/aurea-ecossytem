# [0012] Combobox — o select digitável de `@aurea/ui`

- Status: concluída
- Tipo: feature
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [x] agendar  [ ] contracts  [x] ui

> Fecha o **#19** (seção H, levantado em 2026-08-14) e o **#62** (seção N, redescoberto no teste
> funcional da 0010) do `specs/system/roadmap.md`. **São o mesmo pedido** — ver §Reconciliação.

## Por que o eixo é `core` e não `ui`

O roadmap escreve "Eixo: ui + painel/agendar", mas **`ui` não é um eixo de spec**: `specs/` tem
`core` e `modules/<key>`, e a numeração é sequencial por eixo (`CLAUDE.md` da raiz). Abrir um
terceiro eixo para um componente forkaria a numeração e deixaria `specs/ui/features/0001`
convivendo com `core/0012` sem que nada mais fosse morar lá. `core` é **plataforma** — e um
componente que os três apps consomem é plataforma pela mesma definição que faz de
`@aurea/contracts` plataforma. `packages/ui` entra como **app afetado**, que é o campo que o
template tem para isso.

---

## Reconciliação — o #19 e o #62 são o mesmo item

| | #19 (seção H) | #62 (seção N) |
|---|---|---|
| Quando | 2026-08-14, backlog inicial | 2026-08-19, teste funcional da 0010 |
| Pedido | "todo `<select>` vira seletor com busca, acessível e mobile-first" | "selects digitáveis em todo o ecossistema" |
| Entrega | "**um** componente em `@aurea/ui`" + migrar consumidores | "atender o pedido é **criar o componente**" |

Mesmo pedido, mesma entrega. O #62 acrescentou três coisas que o #19 não tinha e que esta spec
herda: a contagem por app, o `admin` como terceiro consumidor (ele não existia em 2026-08-14) e o
aviso de que **não é "todos" de forma automática**.

**Encaminhamento:** o **#19** continua sendo o item canônico — é o número original, mora na seção
temática (H. UX transversal) e o **#20 aponta para ele**. O **#62** é marcado como duplicata
fechada pela mesma spec. O roadmap não fica com dois itens abertos para um trabalho só.

### 🔧 Três correções de rumo que esta spec faz nos dois itens

**(a) São 7 `<select>` nativos, não 8 — e o próprio #62 já dizia 7.**
O item escreve "**8** `<select>` nativos" e, na mesma frase, "2 em `apps/admin`, 4 em
`apps/painel`, 1 em `apps/agendar`" — que soma **7**. O erro é o total, não a quebra por app; o
`grep` confirma a quebra:

```
apps/admin/src/pages/AuditoriaPage.tsx:58
apps/admin/src/pages/TenantsPage.tsx:64
apps/agendar/src/components/TelefoneInput.tsx:95
apps/painel/src/pages/agendamento/AgendaPage.tsx:212
apps/painel/src/pages/agendamento/ConfigPage.tsx:338
apps/painel/src/pages/agendamento/DisponibilidadePage.tsx:75
apps/painel/src/pages/agendamento/DisponibilidadePage.tsx:717
```

A oitava linha que um `grep -rn "<select"` devolve é `AuditoriaPage.tsx:17` — o **comentário** que
explica por que ali *não* existe um seletor de estabelecimento. Provavelmente é a origem do 8.

⚠️ Mas **8 é o número certo de seletores de lista em jogo** — a oitava não é um `<select>`:

**(b) 🔴 Já existe um combobox, e ele não está em `packages/ui`.**
`apps/painel/src/components/FusoSelect.tsx` é, nas palavras do próprio docstring (linha 11),
"Select digitável (combobox) de fuso horário". E funciona: filtra por cidade/região/offset
(linhas 29-34), ignora acento (linhas 5-6), tem estado sem resultado (linhas 74-76), fecha no Esc
e devolve o identificador IANA. O #62 afirma "**nenhum** combobox em `packages/ui`" — literalmente
verdade, e por isso enganoso: o trabalho não é **criar do zero**, é **extrair e endurecer** um
componente que já passou por teste funcional e está em uso numa tela de configuração.

Isso muda o risco da spec inteira: o ponto de partida não é uma folha em branco, é um componente
com comportamento já aprovado — e com lacunas conhecidas (§O que falta no FusoSelect).

**(c) 🔴 O #20 NÃO está esperando por este componente.**
O #19 diz que a lista de fusos "fica inviável num `<select>` nativo" e o #20 diz que "casa com o
#19 (a lista fica grande → precisa de combobox)". Mas o seletor de fuso **nunca foi um
`<select>`**: é o `FusoSelect` desde que existe, e ele já filtra por digitação. O que trava o #20 é
`apps/painel/src/lib/fusos.ts` — **14 fusos, todos do Brasil, curados à mão**. É problema de
**fonte da lista**, não de componente, e o próprio #20 já dizia isso ("o trabalho é a fonte da
lista + UI") antes de se pendurar no #19.

Consequência prática: **o #20 pode ser feito sem esperar esta spec.** O que esta spec deve à dele
é uma garantia de capacidade, não uma dependência — ver §O #20 pousa aqui?

---

## Problema / motivação

Três apps vivos, sete `<select>` nativos e um combobox que mora dentro de um deles. O custo real
não é estético:

1. **A lista curada é uma dívida escondida.** Quando a lista completa não cabe num `<select>`,
   alguém corta a lista — e o corte fica no código sem prazo. Aconteceu duas vezes:
   `lib/fusos.ts` tem 14 dos **418** fusos que o runtime conhece
   (`Intl.supportedValuesOf("timeZone").length` = 418 no Node 22 desta máquina), e
   `TelefoneInput.tsx:19` tem 12 países numa "lista curada dos países mais comuns". Nos dois casos
   a curadoria foi imposta pelo controle, não pelo produto.
2. **O `FusoSelect` resolveu isso uma vez, sozinho, e a solução não saiu do painel.** O próximo que
   precisar vai reescrever — pior, porque não vai herdar nem as decisões que ele acertou.
3. **Nenhum dos dois é acessível por teclado.** Nem o `<select>` (que é, de fábrica) nem o
   `FusoSelect` — que perdeu a navegação por seta ao virar campo de texto. Ver a seguir.

### O que falta no `FusoSelect` — e é exatamente o conteúdo desta spec

| Lacuna | Evidência | Por que importa |
|---|---|---|
| 🔴 **Não há navegação por seta.** `onKeyDown` trata `Escape` e `Enter`, e só | `FusoSelect.tsx:63-69` | Não existe "opção ativa". `Enter` escolhe **sempre** `filtrados[0]` (linha 66) — quem quer o segundo item tem de digitar até ele virar o primeiro, ou usar o mouse |
| 🔴 **Sem `aria-activedescendant`** | `FusoSelect.tsx:52-53` tem `role="combobox"` e `aria-expanded`, e nada mais | É consequência da lacuna acima: sem opção ativa não há o que apontar |
| 🔴 **A lista não é uma lista, para o leitor de tela** | `<ul>` na linha 71 sem `role="listbox"`; `<li>`/`<button>` sem `role="option"` nem `aria-selected` | Um `role="combobox"` sem `aria-controls` apontando um `listbox` anuncia "expandido" e não diz **para quê**. É pior que o `<select>` nativo, que acerta isso de graça |
| **Fecha por `blur`, não por clique fora** | `onBlur` com `setTimeout(…, 120)` (linhas 59-62); opções com `onMouseDown` + `preventDefault` (linha 82) para sobreviver ao blur | O docstring (linha 13) promete "Fecha ao clicar fora ou com Esc". `containerRef` (linha 23) é criado, atado ao `div` e **nunca lido** — código morto que documenta a intenção não implementada. O timeout de 120ms é uma corrida contra o clique |
| **Não tem estado vazio** | Só o sem-resultado, linhas 74-76 | "Nenhum fuso encontrado" para uma lista que chegou vazia mente sobre a causa. Nos consumidores novos (profissionais) a lista vazia é o estado do dia 1 do lojista |
| **Texto fixo dentro do componente** | `"Nenhum fuso encontrado."`, linha 75 | Contraria o precedente da casa: em `@aurea/ui` o texto de estado vem do consumidor (`seletor-horario.tsx:5` — "o texto de cada estado fica no consumidor") |
| **Sem `id`, sem `disabled`** | assinatura nas linhas 15-21 | O `<select>` que ele substituiria em `AgendaPage.tsx:215` usa `disabled` |
| **Não é mobile-first** | lista absoluta `max-h-64` (linha 71) | No telefone, com o teclado virtual aberto, sobra pouco mais que três linhas visíveis. O `agendar` é usado no telefone |

⚠️ **Achado colateral, fora do escopo:** o `Campo` do painel (`components/campos.tsx:23`) renderiza
`<label>` **sem `htmlFor`** e sem envolver o campo — nenhum campo do painel tem nome acessível
programático hoje, `<select>` ou combobox. Não é regressão desta spec e não será consertado por
ela, mas é por isso que o componente **precisa aceitar `id`**: sem isso, consertar depois exigiria
mexer no componente de novo. Vai para o roadmap.

---

## Decisões

| | Decisão | Por quê |
|---|---|---|
| **D1** | O componente **nasce da extração do `FusoSelect`**, não de uma folha em branco | Comportamento já aprovado em teste funcional. O que muda é o que a tabela acima lista |
| **D2** | ~~**Abaixo de `sm:`, abre em `BottomSheet`**; no desktop, dropdown ancorado~~ → **corrigida no `plan.md`** | ~~O `BottomSheet` já é a base dos diálogos da casa~~ 🔧 **Ver §Correção pós-aprovação.** A decisão de produto (no telefone a lista não disputa espaço com o teclado) permanece; o mecanismo mudou |
| **D3** | ~~O caminho `BottomSheet` é **opt-out por prop**~~ → **removida** | 🔧 Sem `BottomSheet` e sem ramo de render, não há o que desligar — e o motivo da D3 (o admin proíbe `BottomSheet`) desaparece junto. Ver §Correção pós-aprovação |
| **D4** | A lógica pura sai do componente: **normalizar, filtrar e reduzir o índice ativo** viram funções puras testadas | Precedente da casa, e o que a 0011 acabou de provar: decisão enterrada dentro de árvore React não dá para exercitar sem montar componente (`retry.ts` + `retry.spec.ts`; também `cor.ts`, `scroll-lock.ts`) |
| **D5** | **`packages/ui` ganha `jsdom` + `@testing-library/react`** e um `vitest.config.ts` | Setas, `aria-activedescendant`, Home/End e Esc **não são função pura** — são o conteúdo da spec e ficariam sem prova. Hoje não há infra de DOM em lugar nenhum do monorepo: só vitest em ambiente `node` (`apps/api`, `apps/admin`) e specs de função pura. Ver §Riscos 3 |
| **D6** | Os textos de estado (vazio, sem resultado, placeholder) são **props do consumidor** | `seletor-horario.tsx:5`. PT-BR mora no app; o componente é presentacional |
| **D7** | Componente **controlado** e presentacional: sem rede, sem tenant, sem fuso | Precedente `SeletorHorario`/`SeletorDia`/`GradeHorarios`. É o que permite que ele não conheça nenhuma das 3 invariantes — ver §Invariantes |
| **D8** | **A lista completa de países do `TelefoneInput` fica FORA** | É problema de fonte de dados **na superfície pública**, gêmeo do #20: os 200+ DDIs vêm com a validação de comprimento nacional por país (`TelefoneInput.tsx:15,73`), que hoje é o que mantém o E.164 de pé. Errar ali recusa telefone válido ou aceita lixo — invariante 3. Vira item de roadmap |

---

### 🔧 Correção pós-aprovação — a D2 e a D3

A investigação por app do `plan.md` **refutou as duas premissas** em que a D2/D3 se apoiavam:

- 🔴 **O `BottomSheet` não serve de base.** Ele não tem focus trap, **não dá foco a nada** ao
  abrir, **não devolve o foco** ao fechar (não há um `.focus()`, `tabIndex` ou `autoFocus` em
  `packages/ui/src` inteiro), e o ESC dele é um listener **global** no `document`
  (`bottom-sheet.tsx:51-54`) **sem `stopPropagation`** — um ESC fecharia a lista **e** o sheet que
  a contém. Reusá-lo entregaria exatamente a história de teclado quebrada que esta spec existe
  para consertar.
- 🔴 **Não existe precedente de bifurcar render por tamanho de tela.** Zero `matchMedia`,
  `innerWidth` ou `useMedia` em `packages/ui/src` **e** em `apps/**`.

**O que passa a valer** (detalhe em `plan.md` §Correção da D2/D3): **uma única árvore**, com a
apresentação mudando por variante Tailwind. Abaixo de `sm:` o painel é **tela cheia com a busca no
topo** — geometria que sobrevive ao teclado virtual **no iOS também**, coisa que uma folha colada
na base não faz; acima, popover ancorado. O `travarScroll` (`scroll-lock.ts:20-34`) **é** reusado;
o `BottomSheet`, não. A gestão de foco e o `Escape` com `stopPropagation()` passam a ser
responsabilidade do próprio componente — e viram critério de aceite.

**A decisão de produto não mudou:** no telefone, a lista não disputa espaço com o teclado virtual.
Mudou o mecanismo, porque o mecanismo escolhido não tinha foco nem teclado.

---

## O critério de migração (escrito, e aplicado sem exceção)

> **"Todos" não é automático.** O `<select>` nativo não é o pior componente da tela: no telefone
> ele abre a roda do sistema operacional, custa **zero** JS e é acessível de fábrica — teclado,
> leitor de tela, autofill e busca por digitação do próprio SO. Trocá-lo por duzentas linhas de
> ARIA escrita à mão só se paga quando ele perde alguma coisa.

**Migra** quando ao menos um for verdadeiro:

- **C1 — o comprimento é dado, não constante.** A lista vem do servidor e cresce com o uso do
  lojista; no build não dá para saber se são 3 ou 60.
- **C2 — a lista foi curada por limitação.** Foi cortada *porque* o `<select>` não aguentaria a
  completa, e a completa é a que se quer.
- **C3 — o rótulo não é escaneável.** Achar a opção certa exige reconhecer símbolo, não ler texto.

**Fica nativo** quando a lista é um enum fixo, curto e escaneável. Nesse caso migrar é
**regressão**: perde-se a roda do SO e a acessibilidade de fábrica, e não se ganha nada.

### Lista de migração

| # | Consumidor | A lista | Critério | Veredito |
|---|---|---|---|---|
| 1 | painel `AgendaPage.tsx:212` | "Todos" + profissionais do tenant | **C1** | ✅ migra |
| 2 | painel `DisponibilidadePage.tsx:75` | "Geral" + profissionais | **C1** | ✅ migra |
| 3 | painel `DisponibilidadePage.tsx:717` | "Todos" + profissionais | **C1** | ✅ migra |
| 4 | painel `FusoSelect.tsx` (não é `<select>`) | 14 fusos, curados | ~~C2~~ → **D1** | ✅ **vira** o componente |
| 5 | agendar `TelefoneInput.tsx:95` | 12 países, curados | ~~C2 +~~ **C3** | ✅ migra — **decisão do Augusto**, ver abaixo |
| 6 | painel `ConfigPage.tsx:338` | `horas` \| `minutos` | — | ❌ fica nativo |
| 7 | admin `AuditoriaPage.tsx:58` | 10 ações fixas (`AcaoAuditoria`) | — | ❌ fica nativo |
| 8 | admin `TenantsPage.tsx:64` | Todos \| Ativos \| Suspensos | — | ❌ fica nativo |

**Resultado: 5 migram, 3 ficam. O `apps/admin` não muda em nada** — o que dissolve, de graça, a
tensão da D3: a única superfície que proíbe `BottomSheet` é a única que não consome o componente.

O #62 já tinha nomeado o `AuditoriaPage` ("10 opções já funciona bem — custo sem ganho"). O
critério confirma e estende: `ConfigPage.tsx:338` tem **duas** opções e `TenantsPage.tsx:64` tem
três. Um combobox de duas opções é uma piada de mau gosto com quem usa leitor de tela.

⚠️ **Sobre o filtro de estabelecimento da trilha** (`AuditoriaPage.tsx:12-30`): o comentário de lá
explica que ele **não** virou um `<select>` alimentado por `GET /admin/tenants` porque a rota é
paginada com teto de 100 e o seletor **truncaria em silêncio** ao passar de 100 clientes. Essa
razão **não é sobre o componente** e não é desfeita por ele: um combobox alimentado pela mesma
rota truncaria exatamente igual — só que com uma caixa de busca, que é pior, porque busca sugere
que o que não aparece não existe. O caminho continua sendo o da aba **Trilha** dentro do
estabelecimento. **Nada muda naquele arquivo.**

### 🔧 Correção do `spec-critique` — o **C2 não é satisfeito por nenhum dos 8 sites**

O C2 exige que a lista tenha sido cortada **porque o `<select>` não aguentaria a completa**. Nos
dois sites em que a spec o invocava, isso é falso:

- **`TelefoneInput`.** Eu sustentava o C2 com "a limitação declarada no comentário da linha 18". O
  comentário real é *"Lista curada dos países mais comuns **para o público brasileiro**. Brasil em
  primeiro (default)."* — **curadoria de produto**, nenhuma palavra sobre `<select>`. E a própria
  **D8** diz qual é o bloqueio verdadeiro: a tabela `digitos: number[]` (`:15`) que sustenta o
  E.164. Um `<select>` com 200 `<option>` funciona.
- **`FusoSelect`.** A §Correção (c) desta mesma spec diz que ele **nunca foi um `<select>`** e que o
  que trava o #20 é a fonte da lista. O critério existe para decidir *nativo × combobox* e não se
  aplica a um site que já é combobox: a linha 4 é decidida pela **D1** (extração), e estava mal
  rotulada.

**O critério anda com uma perna e meia:** dos 5 "migra", **3 se apoiam só em C1**, 1 é extração, e 1
fica com **C3 sozinho**.

### ⚠️ E o C1 é verdadeiro mas **não medido** — declaro como aposta

Não há teto: `schema.prisma:177-192` (`model Profissional`, só `@@index([tenantId])`),
`ListarProfissionaisService.ts:12-16` (`findMany` **sem `take`/`skip`**), zero `MAX_PROFISSIONA|quota`
no repo. Mas há três sinais de escala pequena que eu não tinha olhado:

1. `coresProfissional.ts:22-32` — paleta **fixa de 8 cores** com `PALETA[hash(id) % 8]`. Acima de 8
   a distinção visual da agenda colide por construção. É o único número do repo que fala de escala.
2. `ProfissionaisPage.tsx:135-160` — a tela que **gerencia** a lista não tem busca nem paginação, e
   a 0012 não a toca.
3. `AgendarPage.tsx:299-312` — a lista **pública** de profissionais também não tem busca. Mesma
   lista, mesma propriedade C1, e o critério nunca foi aplicado ali.

⚠️ Ou N é pequeno, e as três migrações C1 são cosmética cara; ou N cresce, e a 0012 conserta o
**filtro** e deixa o **browse** quebrado nos dois lugares onde a lista é realmente percorrida.

### 🔍 Medido — e o resultado é "não dá para medir ainda"

`/db-query` read-only, agregado (`groupBy tenantId`, sem ler dado de negócio de tenant nenhum):

```
tenants (total): 4
tenants com ao menos 1 profissional: 1
profissionais (total): 2      ·  max: 2  ·  mediana: 2
acima de 8 (onde a paleta de cores colide): 0
```

🔴 **Isto não confirma nem refuta o C1** — é o banco de **desenvolvimento**, com dados de seed, e o
produto não tem produção. A tentativa não foi inútil: ela troca *"não sabemos"* por *"não há como
saber ainda, e este é o motivo"*.

**Conclusão registrada:** o **C1 fica declarado como aposta**, e a aposta é defensável pelo
argumento que **não depende de N**: sem teto no schema, o mesmo componente atende 3 e 40, e só o
combobox é aceitável na faixa inteira — enquanto um `<select>` nativo é bom em 3 e ruim em 40.
⚠️ **O que a medição deixa em aberto e vale revisitar quando houver produção:** se N ficar
persistentemente ≤ 8, as três migrações C1 são cosmética cara, e os dois lugares onde a lista é
realmente **percorrida** (`ProfissionaisPage.tsx:135-160` e `AgendarPage.tsx:299-312`) continuam
sem busca depois desta feature.

### ⚠️ A ressalva do `TelefoneInput` — o "caso que mais ganha" ganha por outro motivo

O #62 diz que é o caso que mais ganha. **Hoje, por comprimento, não é**: são 12 países
(`TelefoneInput.tsx:19-32`), e 12 itens na roda do SO do telefone é uma experiência boa. O ganho
real está em outro lugar, e é o **C3**: a `<option>` renderiza `{p.bandeira} +{p.ddi}` (linha 106)
— **bandeira e número, sem o nome do país**. Quem procura Portugal precisa reconhecer 🇵🇹 ou saber
que é +351. O objeto `Pais` tem `nome` (linha 10) e a UI simplesmente não o usa.

**Decisão do Augusto (gate do `spec-critique`): a `a-1` FICA na 0012**, com os ajustes de segurança
aplicados (`type="button"`, `chave: p.iso`, guarda contra `PAISES[0]`, `id` no gatilho,
`preventDefault` incondicional). O `spec-critique` recomendava tirá-la e entregar só a linha do
rótulo, deixando a migração para o **#67**; a decisão foi manter, porque o site será reescrito no
#67 de qualquer modo e o componente ganha um consumidor real na superfície pública, que o exercita
de verdade.

Então: migra por **C3**, e vira o **C2** de verdade no dia em que a lista completa entrar (D8).
🔴 Vale registrar o desconforto: *se* o único ganho fosse o rótulo, a correção honesta seria uma
linha (`{p.bandeira} {p.nome} +{p.ddi}`) e não um componente. O que sustenta a migração é o C2
represado — a lista curada existe por limitação declarada no comentário da linha 18, e o
componente é o que a destrava.

---

## Resultado esperado (critérios de aceite)

### O componente (`packages/ui`)

1. Exporta `Combobox` (e os tipos) em `packages/ui/src/index.ts`, no padrão da casa: controlado,
   presentacional, props em PT-BR.
2. **Filtro por digitação** que ignora acento e caixa, sobre um texto de busca que o consumidor
   define por opção (o `FusoSelect` casa contra `cidade + região + offset + tz`).
3. **Navegação por teclado completa:** `↓`/`↑` andam na lista filtrada, `Home`/`End` vão às pontas,
   `Enter` escolhe **a opção ativa** (não `filtrados[0]`), `Esc` fecha sem escolher, `Tab` fecha e
   mantém o que já estava selecionado. A opção ativa acompanha o filtro: quando a lista muda, o
   índice ativo volta ao topo em vez de apontar para fora.
4. **ARIA correta e completa:** `role="combobox"` com `aria-expanded`, `aria-controls`,
   `aria-autocomplete="list"` e **`aria-activedescendant`** apontando o `id` da opção ativa; a
   lista com `role="listbox"`; cada opção com `role="option"` e `aria-selected`.
5. **Dois estados distintos, com textos do consumidor:** *vazio* (não há opção nenhuma) e *sem
   resultado* (há opções, o filtro não achou). Não podem compartilhar mensagem.
6. **Mobile-first:** abaixo de `sm:` abre em `BottomSheet` com a busca no topo; no desktop,
   dropdown ancorado. Prop para desligar o caminho `BottomSheet` (D3).
7. Aceita `id` e `disabled`.
8. Fecha por **clique fora de verdade** (listener no documento, usando a ref que o `FusoSelect` já
   declara e não usa), não por `blur` com timeout.
9. ⚠️ **Nada de modificador de opacidade sobre `primaria-*`** (`bg-primaria-500/5` e afins): a
   rampa guarda hex fechado, então a regra CSS **não é emitida** e a falha é silenciosa — achado
   **#27**, documentado em `packages/config/tailwind/preset.js:38-40`. O destaque da opção ativa
   usa degrau de rampa (`bg-primaria-50`, como o `FusoSelect` já faz) ou `bg-gray-*`.

### Os consumidores

10. Os 5 da lista migram; os 3 restantes **permanecem `<select>` nativo** e ganham um comentário de
    uma linha dizendo por quê, para o próximo leitor não "consertar" isso.
11. `FusoSelect` deixa de ter lógica própria: vira uma casca fina sobre o `Combobox` com os dados
    de `lib/fusos.ts` — ou some, se a casca não estiver ganhando nada (§Riscos 4).
12. **Sem regressão visual** nas telas tocadas: mesmo `inputClass`, mesma altura de campo, mesmo
    espaçamento. São três apps vivos.

### A prova

13. Funções puras (D4) com suíte própria em `packages/ui`.
14. Suíte de componente com `jsdom` (D5) cobrindo: setas movem o `aria-activedescendant`; `Enter`
    escolhe a ativa e **não** a primeira; `Esc` fecha sem escolher; filtro sem resultado anuncia o
    estado certo; lista vazia anuncia o **outro** estado.
15. `pnpm build` e `pnpm typecheck` verdes no monorepo — `@aurea/ui` é buildado antes dos apps.

---

## Escopo

**Dentro:**
- `Combobox` em `packages/ui` + funções puras + as duas suítes.
- Infra de teste de DOM em `packages/ui` (D5).
- Migração dos 5 consumidores da tabela.
- Comentário de justificativa nos 3 que ficam nativos.

**Fora:**
- **A lista completa de fusos (#20)** — fonte de dados, não componente. Ver §O #20 pousa aqui?
- **A lista completa de países do `TelefoneInput`** (D8) — vira item novo de roadmap.
- **`htmlFor` no `Campo` do painel** — defeito pré-existente que afeta todos os campos; vira item
  novo de roadmap.
- **Qualquer mudança no `apps/admin`** — nenhum select de lá migra.
- Virtualização da lista. Ver §Riscos 1.
- `<select multiple>` / seleção múltipla: não existe nenhum caso no ecossistema hoje.

---

## O #20 pousa aqui?

**Sim, com uma condição verificável — e ele não precisa esperar por esta spec** (correção (c)).

A condição é de capacidade: com a lista completa, `Intl.supportedValuesOf("timeZone")` devolve
**418** zonas neste runtime, e o combobox renderiza **a lista filtrada inteira** — no primeiro
foco, sem texto digitado, isso é 418 nós. O `FusoSelect` hoje renderiza 14.

Esta spec assume o compromisso de que 418 nós renderizam sem travar o telefone e **mede** isso (o
critério 14 já monta o componente; medir com 418 opções é acrescentar um caso). Se não passar, a
saída **não** é virtualizar dentro desta spec — é o #20 decidir se corta a lista por região ou se
paga a virtualização.

O que o #20 herda daqui de graça: filtro sem acento, teclado, ARIA e o `BottomSheet` no telefone.
O que ele ainda tem de resolver sozinho: a fonte da lista e o rótulo amigável (cidade + GMT), que
`lib/fusos.ts` hoje escreve à mão para 14 e não escala para 418.

---

## Invariantes (obrigatório — ver `system/invariantes.md`)

🔴 **Esta spec não toca nenhuma superfície de dados.** Não há rota nova, nem query, nem schema, nem
migration. `apps/api` não é afetado. O que segue é a verificação de que isso é verdade, não uma
dispensa.

- **Isolamento por tenant:** o componente é **presentacional e controlado** (D7) — não busca dado,
  não conhece `tenantId`, não sabe o que é tenant. As listas que ele exibe chegam prontas de quem
  já as buscava: `useProfissionais` no painel (tenant da sessão, resolvido pela api em `req.user`),
  constantes locais no `TelefoneInput` e em `lib/fusos.ts`. **Nenhuma chamada muda**, logo nenhum
  filtro por tenant muda.
  ⚠️ A regra que a migração precisa respeitar é negativa: o `Combobox` **não pode** ganhar prop de
  busca no servidor ("digite para buscar") nesta spec — é aí que um seletor vira consulta, e
  consulta precisa de dono.
- **Entitlement:** nenhum. Não é recurso de módulo — é componente de design system, sem rota. Os
  consumidores do painel já estão atrás de `ensureEntitlement("agendamento")` nas chamadas que os
  alimentam, e isso não muda.
- **Superfície:** as duas, e **uma delas é pública**. O `TelefoneInput` vive no `apps/agendar`
  (anônimo). Riscos e endurecimento:
  - 🔴 **A validação do E.164 não pode ser afrouxada pela troca de UI.** `TelefoneInput.tsx:73`
    (`emitir`) só emite quando o comprimento nacional bate com `p.digitos`; caso contrário emite
    `null`. Esse contrato de saída (`+<ddi><dígitos>` ou `null`) é o que
    `ConfirmarReservaInput.telefone` espera e **tem de sair intacto** da migração. É a razão da D8.
  - **O componente não aceita entrada livre.** Escolher só é possível a partir da lista; o texto
    digitado é **filtro**, nunca valor. Não há caminho novo de string arbitrária para o servidor.
  - **Zero rede nova na superfície pública** — o componente não faz requisição (D7), então não abre
    alvo de rate-limit nem de abuso. A validação forte (zod) no servidor continua sendo a barreira,
    inalterada.
  - **Mínimo de exposição:** as listas migradas não passam a exibir nada que a tela já não
    exibisse. Os nomes de profissionais no painel são superfície **privada** do próprio tenant.

---

## Impacto por app

- **api:** nenhum. Sem rota, sem schema, sem migration.
- **ui (`packages/ui`):** o componente novo, as funções puras, as duas suítes e as devDependencies
  de teste de DOM (D5) + `vitest.config.ts`. Export em `index.ts`.
  ⚠️ O `content` do Tailwind dos três apps **já inclui** `../../packages/ui/src/**/*.{ts,tsx}`
  (verificado nos três `tailwind.config.ts`) — sem isso nenhuma classe do componente seria gerada,
  e o sintoma imita a rampa de cor quebrada (o `CLAUDE.md` do admin documenta a armadilha).
- **painel:** 3 `<select>` migram, o `FusoSelect` vira casca (ou some), 1 `<select>` fica e ganha
  comentário. Nenhum hook, nenhuma chamada, nenhuma `queryKey` muda.
- **agendar:** o `TelefoneInput` migra preservando o contrato de saída E.164.
- **admin:** **nada.**
- **contracts (`@aurea/contracts`):** nenhum. Não há tipo novo cruzando back e front — o `Combobox`
  é genérico sobre o que o consumidor lhe entrega.

## Contratos de API envolvidos

Nenhum.

## Notificações (WhatsApp / e-mail)

Nenhuma.

---

## Riscos / questões em aberto

1. **418 fusos sem virtualização.** É a condição do #20 (§O #20 pousa aqui?) e o único risco de
   desempenho. Fica **medido** aqui e **decidido** lá. Virtualizar dentro desta spec seria pagar
   por um consumidor que ainda não existe — o maior consumidor real hoje é uma lista de
   profissionais de um estabelecimento.
2. 🔴 **Regressão visual em três apps vivos, e o teste funcional não é meu.** Cinco telas trocam de
   componente. A mitigação é o critério 12 (mesma `inputClass`, mesma métrica) e o fato de o
   `admin` — a superfície com regra visual própria, desktop-first e tabela densa — ficar
   **intocado**. Ainda assim, é o risco que mais pede o teste funcional do Augusto.
3. **`packages/ui` nunca testou um componente.** A D5 traz `jsdom` + `@testing-library/react` para
   um monorepo que hoje só tem vitest em ambiente `node`. É dependência nova em pacote
   compartilhado e pode cobrar afinação de config (`environment: "jsdom"`, `globals`, setup do
   `@testing-library/jest-dom` se for usado). O `plan.md` precisa tratar isso como tarefa, não como
   detalhe.
4. **O `FusoSelect` pode não sobreviver à extração como casca.** Se `lib/fusos.ts` + duas props
   forem tudo o que sobra, manter o arquivo é indireção sem ganho. Decisão para o `plan.md`, com um
   porém: `rotuloFuso` (`fusos.ts:27`) é usado **fora** do seletor, em `ConfigPage.tsx:29-30` (o
   diff da confirmação de alterações). Some o componente, `lib/fusos.ts` fica.
5. **`Tab` com a lista aberta — confirmar o comportamento.** O critério 3 diz "fecha e mantém o que
   já estava selecionado" (não escolhe a opção ativa). É a leitura do padrão APG, e é
   deliberadamente diferente do `Enter`. Vale o olhar do Augusto: num formulário longo como o
   `ConfigPage`, um `Tab` que *escolhe* seria armadilha silenciosa.
6. **Nome do componente.** `Combobox` é o termo técnico e não está no glossário; a casa nomeia em
   PT-BR (`SeletorDia`, `SeletorHorario`, `GradeHorarios`). `SeletorBuscavel`? `SelecaoComBusca`?
   ⚠️ `Seletor*` já está tomado por três componentes que **não** têm busca, então o nome novo
   precisa se distinguir deles. Decisão do Augusto; se ele não tiver preferência, `Combobox` fica —
   é o que o roadmap usa nos dois itens e o que o docstring do `FusoSelect` já usa.
