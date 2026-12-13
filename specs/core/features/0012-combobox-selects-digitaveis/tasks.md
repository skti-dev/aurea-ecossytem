# Tarefas — [0012] Combobox — o select digitável de `@aurea/ui`

> Primeira tarefa: criar a branch `feat/0012-combobox-selects-digitaveis` a partir da **`staging`**
> (não existe `sprint-NN` neste repo — as `feat/*` saem da `staging`).

> 🔴 **Ordem é obrigatória, não preferencial.** `plan.md` P13: os apps excluem `@aurea/ui` do
> `optimizeDeps` e leem o `dist` direto (`vite.config.ts:8-10` dos três). Nada nos consumidores
> funciona antes de `u-7`.

## contracts (@aurea/contracts)

Nada. A feature não atravessa a fronteira cliente/servidor (`plan.md` §Mudanças no contrato).
`OpcaoCombobox` é tipo de **apresentação** e mora em `@aurea/ui`, como `DiaSelecionavel`
(`seletor-dia.tsx:5-18`) e `HorarioSelecionavel` (`grade-horarios.tsx:5-16`).

## api

Nada. Nenhum arquivo de `apps/api` é tocado.
⚠️ Se aparecer um no diff, alguém saiu do escopo.

---

## ui (`packages/ui`) — o componente

### `u-1` — a infra de teste de DOM passa a existir
- [ ] `pnpm --filter @aurea/ui add -D jsdom@^30 @testing-library/react@^16 @testing-library/dom@^10 @testing-library/user-event@^14`.
      ⚠️ **Exige rede** (`plan.md` P11: o `jsdom` do lockfile é só a peer **opcional** do vitest,
      não está instalado). Registry verificado: `jsdom@30.0.1`, `@testing-library/react@16.3.2`.
- [ ] Criar `packages/ui/vitest.config.ts` com `environment: "node"` — o **default da casa**.
      🔴 O `jsdom` entra **por arquivo**, via docblock `// @vitest-environment jsdom`, e **não**
      globalmente: as três suítes existentes (`cor`, `scroll-lock`, `whatsapp`) são puras e não
      devem passar a pagar DOM. O `scroll-lock.spec.ts:10` finge o DOM de propósito
      (`{ style: { overflow: "" } }`) — ligar jsdom global apagaria o sentido daquele desenho.
- [ ] Comentário no arquivo explicando **por que este pacote pode ter `vitest.config.ts`** quando
      a regra da casa é "herda o `vite.config.ts`": `packages/ui` é pacote tsup e **não tem** vite
      para herdar — mesma situação do `apps/api`, a exceção já declarada (`plan.md` P12).
- **Aceite:** `pnpm --filter @aurea/ui test` continua verde com as 3 suítes existentes, e nenhuma
  delas passa a rodar em jsdom.
- 🔴 **Não** tocar `apps/painel/CLAUDE.md:28` ("sem vitest.config.ts") — aquela frase é sobre o
  painel, e o painel continua sem.
- ⚠️ **Não** adicionar biblioteca de runtime** (ex.: `@floating-ui/react`): o tsup só externaliza
  `react`/`react-dom`, então qualquer outra seria **embutida** no bundle (`plan.md` P6). O
  posicionamento é CSS, como o `FusoSelect` já faz.

### `u-2` — `combobox-nav.ts`, a lógica pura
- [ ] Criar `packages/ui/src/combobox-nav.ts` exportando:
      `semAcento(s)`, `filtrarOpcoes(opcoes, busca)`, `proximoIndice(atual, total, tecla)`.
- [ ] `semAcento` é a normalização NFD **movida** de `FusoSelect.tsx:5-6`, não reescrita.
- [ ] `filtrarOpcoes` casa contra `opcao.busca ?? opcao.rotulo`, sem acento e sem caixa.
- [ ] `proximoIndice` trata `ArrowDown`/`ArrowUp` **com volta** (do último ao primeiro e
      vice-versa), `Home`, `End`, e devolve `atual` para qualquer outra tecla.
- [ ] Docstring no padrão da casa: o que é, e a fronteira negativa ("puro: sem DOM, sem React").
- **Aceite:** o módulo não importa `react` nem toca `document` — é `import`ável num teste `node`.

### `u-3` — a suíte pura
- [ ] Criar `packages/ui/src/combobox-nav.spec.ts` (ambiente `node`, **sem** docblock).
- [ ] Cobrir: filtro ignora acento e caixa; filtro casa contra `busca` quando ela existe e contra
      `rotulo` quando não; `proximoIndice` dá a volta nas duas pontas; `Home`/`End`; tecla
      desconhecida não move; lista vazia (`total === 0`) não estoura.
- **Aceite:** verde, e **antes** de `u-4` existir. Se `proximoIndice` estiver errado, o erro
  aparece aqui e não numa tela.

### `u-4` — `combobox.tsx`
- [ ] Criar `packages/ui/src/combobox.tsx` com a assinatura do `plan.md` §A assinatura:
      `opcoes`, `selecionado`, `onSelecionar`, `id`, `className`, `placeholder`, `desabilitado`,
      `carregando`, `rotuloAcessivel`, `textoVazio`, `textoSemResultado`.
      ⚠️ `carregando` existe para separar "lista vazia" de "resposta ainda não chegou" — sem ela o
      `textoVazio` mente durante a carga (G5). Precedente: `seletor-dia.tsx`.
      🔴 Props em **PT-BR** — `selecionado`/`onSelecionar`, como `SeletorDia`
      (`seletor-dia.tsx:39-40`). **Não** herdar o `value`/`onChange` do `FusoSelect`: ele é o
      forasteiro e é ele que está mudando de casa (`plan.md` §conflito de convenção).
- [ ] 🔴 **Geometria por prop do consumidor: `variante?: "ancorado" | "telaCheia"`, default
      `"ancorado"`** — a **D3 ressuscitada** (`critique.md` C1-C5). `telaCheia` é `fixed inset-0`
      com a busca no topo; `ancorado` é `absolute` sob o gatilho, `max-h-64`. **Nenhum
      `matchMedia`/`innerWidth`** — quem decide é o consumidor, como `grade-horarios.tsx:33`
      (`colunas?: 3 | 4`).
- [ ] 🔴 **O popover `ancorado` é `w-full`.** Não é estilo: `AppLayout.tsx:63-66` é
      `min-h-screen overflow-x-hidden` e o comentário de `:63-65` diz que a classe existe **para
      recortar elemento fora de fluxo**. É ancestral dos quatro sites do painel. O `FusoSelect`
      sobrevive hoje por acidente — o `<ul>` dele é `w-full` (`:73`). Um popover que se alargue
      para caber o `detalhe` é **recortado em silêncio**.
- [ ] 🔴 **z-index explícito: `z-50` em `telaCheia`, `z-30` em `ancorado`.** A barra de abas do
      painel é `fixed … z-40 … sm:hidden` (`AppLayout.tsx:129`) — ela existe **exatamente** na faixa
      em que o painel é tela cheia. Herdar o `z-30` do `FusoSelect` põe o combobox **por baixo
      dela**. Escala da casa: `z-[100]` toast · `z-50` sheet · `z-40` abas · `z-30` · `z-20` tooltip.
- [ ] ⚠️ **Docstring: "dentro de um `BottomSheet` não é suportado."** `bottom-sheet.tsx:76-78` tem
      `translate-y-0` (um `transform` não-`none` **cria containing block para `fixed`**) e `:96` é
      `overflow-y-auto` (**clipa** o `absolute`). Resolver exigiria `createPortal`. ✅ Custo zero
      hoje: nenhum dos 5 sites está dentro de um sheet — os dois sheets do painel têm **zero**
      selects. Vira item de roadmap.
- [ ] ARIA completa: gatilho + `<input role="combobox">` com `aria-expanded`, `aria-controls`,
      `aria-autocomplete="list"` e **`aria-activedescendant`** apontando o `id` da opção ativa;
      `<ul role="listbox">`; cada `<li role="option">` com `aria-selected` e `id` estável.
- [ ] 🔴 **`type="button"` no gatilho e em TODO `<button>` interno do componente.** Sem atributo
      `type`, a spec HTML manda `submit`, e o React não injeta default. O gatilho renderiza
      **dentro** de dois formulários reais — `AgendarPage.tsx:429-466` (o `TelefoneInput` em
      `:442`) e `ConfigPage.tsx:207-379` (o seletor de fuso em `:212`) — e **não há portal**.
      **Cenário que isto fecha:** no `agendar`, com nome/telefone/e-mail já preenchidos, *um
      clique para abrir a lista de países* submete o form, passa por `if (!telefone)` (`:154`),
      dispara `confirmar.mutateAsync` (`:169`) e navega (`:177`) — reserva confirmada com o DDI
      errado, para um **anônimo**, sem login para desfazer. Achado do `invariantes-guard`
      (invariante 3, cenário A).
      Precedente da casa em 7 lugares: `seletor-dia.tsx:95,125,175,200`, `grade-horarios.tsx:49`,
      `botao-whatsapp.tsx:73,115`.
- [ ] Teclado: `↓`/`↑`/`Home`/`End` via `proximoIndice`; `Enter` escolhe **a opção ativa** (não
      `filtrados[0]`); `Esc` fecha sem escolher; `Tab` fecha e **mantém** o selecionado.
      🔴 O índice ativo volta ao topo ao mudar o filtro **ou a identidade de `opcoes`**. O
      `invariantes-guard` (G5) mostrou que amarrá-lo só ao filtro deixa o caso que importa de fora:
      quem muda embaixo de um painel aberto é `opcoes` (refetch chegando, `staleTime: 0`), e aí o
      índice aponta para uma opção que já não é a que está sob ele.
- [ ] 🔴 **`e.preventDefault()` INCONDICIONAL no `Enter` enquanto a lista está aberta** — inclusive
      quando o filtro não achou nada. O campo de busca é um campo de texto dentro do form, logo
      `Enter` dispara submissão implícita. ⚠️ **O precedente que estamos movendo tem esse furo:**
      `FusoSelect.tsx:66-68` só previne quando `aberto && filtrados[0]`, então **hoje já** dá para
      abrir o seletor de fuso, digitar algo sem resultado, apertar `Enter` e submeter o form de
      configurações. Copiar o `FusoSelect` sem corrigir carrega o bug para os cinco sites.
- [ ] Foco: `.focus()` no campo de busca ao abrir; foco de volta ao **gatilho** ao fechar.
      É o primeiro componente do pacote com gestão de foco — não há nada para copiar.
- [ ] 🔴 `Escape` chama `stopPropagation()` — **somente enquanto a lista está aberta**. O ESC do
      `BottomSheet` é listener **global** no `document` sem parar propagação
      (`bottom-sheet.tsx:51-54`). ⚠️ Sem a condicional, um Combobox apenas **focado e fechado**
      dentro de um diálogo come o ESC dele e o usuário perde a única saída de teclado
      (`critique.md` F8).
- [ ] 🔴 **`travarScroll(document.body)` SÓ em `variante="telaCheia"`.** A redação anterior mandava
      travar nos dois tamanhos, alegando que no desktop "impede o popover de descolar da âncora".
      **Isso é impossível:** `position: absolute` tem como containing block o container do próprio
      Combobox, então rolar move os dois juntos — `absolute` é imune a scroll por construção, e não
      há portal. Em troca, `scroll-lock.ts:20-25` seta `overflow: hidden` **sem compensar a barra de
      rolagem** (impossível compensar: `AlvoTravavel` é só `{ style: { overflow } }`), o que é o
      defeito que `apps/admin/CLAUDE.md:62` nomeia — *"o `travarScroll` desloca a página no
      desktop"*. ⚠️ E um combobox **não é modal**. Achado `critique.md` C1.
- [ ] Fechar por **clique fora de verdade** (listener no documento com a ref do container), **não**
      por `blur` com `setTimeout`. É o defeito literal do `FusoSelect`, cujo `containerRef` (`:23`)
      é declarado, atado e **nunca lido**, enquanto o docstring (`:13`) promete clique-fora.
- [ ] Dois estados **distintos**: `textoVazio` (não há opção nenhuma) e `textoSemResultado` (há
      opções, o filtro não achou). Sem default — os textos vêm do consumidor (D6,
      `seletor-horario.tsx:5`).
- [ ] Estilo: classes `primaria-*` **literais**; opção ativa/selecionada em
      `bg-primaria-50 text-primaria-600` (`grade-horarios.tsx:56`).
      🔴 **Nenhum modificador de opacidade** sobre `primaria-*` — a rampa guarda hex fechado e a
      regra CSS **não é emitida**, falhando em silêncio (achado #27, `preset.js:38-40`).
      Nada de `text-white` sobre a primária; o token é `text-sobre-primaria` (`button.tsx:13-18`).
- **Aceite:** `pnpm --filter @aurea/ui typecheck` e `lint` limpos.
  ⚠️ O lint **não vai cobrar ARIA**: `packages/ui/eslint.config.js:1-3` reexporta o base cru, sem
  `jsx-a11y` e sem `react-hooks` (`plan.md` P15). Quem cobra é a `u-5`.

### `u-5` — a suíte de componente (jsdom)
- [ ] Criar `packages/ui/src/combobox.spec.tsx` com `// @vitest-environment jsdom` no topo.
- [ ] Cobrir, no mínimo:
      - `↓`/`↑` movem o **`aria-activedescendant`** para o `id` da opção certa;
      - `Enter` escolhe **a ativa**, e **não** a primeira da lista filtrada — é a regressão do
        `FusoSelect.tsx:66-68`, e o teste existe para travá-la;
      - `Esc` fecha **sem** chamar `onSelecionar`;
      - abrir dá foco ao campo de busca; fechar devolve o foco ao gatilho;
      - filtro sem resultado anuncia `textoSemResultado`; lista vazia anuncia `textoVazio` — e os
        dois **não** compartilham texto;
      - `<ul>` tem `role="listbox"` e as opções `role="option"` + `aria-selected`;
      - 🔴 **o gatilho e todas as opções têm `type="button"`** — asserção explícita sobre o
        atributo, não sobre comportamento. É o teste que impede a regressão do cenário A voltar
        numa refatoração futura;
      - 🔴 **`Enter` com filtro sem resultado não deixa o evento propagar**: montar o Combobox
        dentro de um `<form onSubmit>` de mentira e afirmar que o handler de submit **não** é
        chamado. Cobre os dois caminhos (clique no gatilho e `Enter` sem resultado).
- [ ] ⚠️ **Um caso com 418 opções** medindo que a lista renderiza sem virtualização — é a condição
      que a spec assume para o **#20** pousar aqui (spec §O #20 pousa aqui?).
- **Aceite:** verde. Se o TSX não transformar, o conserto é `esbuild: { jsx: "automatic" }` no
  `vitest.config.ts` da `u-1` (`plan.md` §Riscos 4) — risco de config, não de design.

### `u-6` — exportar
- [ ] `packages/ui/src/index.ts`: `export { Combobox, type OpcaoCombobox } from "./combobox.js";`
      — extensão `.js`, tipo **inline** no mesmo export, na seção dos compostos de domínio (o
      padrão exato de `seletor-dia.js` e `grade-horarios.js`).
- **Aceite:** `import { Combobox } from "@aurea/ui"` typecheca num consumidor.

### `u-8` — o gate que converte a regra negativa em invariante
- [ ] Criar `packages/ui/src/combobox.gate.spec.ts` — ambiente `node` (**não** depende do `jsdom`
      da `u-1`), na forma exata de `apps/admin/src/guardas.gate.spec.ts`: lê o **próprio
      código-fonte** de `combobox.tsx` e `combobox-nav.ts` com `node:fs`, remove comentários antes
      de casar (o `semComentarios()` de lá) e afirma:
      - **(a)** ausência de `fetch`, `XMLHttpRequest`, `useQuery`, `axios`, `async`, `await`,
        `Promise` — o componente não fala com a rede;
      - **(b)** que os nomes de prop batem com uma **lista congelada**, de modo que uma prop nova
        reprove **por adição**. 🔴 É a metade que importa: o próximo nome não vai ser `onBuscar`,
        vai ser `carregarOpcoes` — uma lista de padrões proibidos não o pegaria.
- **Por quê:** o `invariantes-guard` (G7) mostrou que a proibição de busca no servidor era só uma
  frase. Não há lint que a cobre (`eslint.config.js:1-3` é o base cru, sem `jsx-a11y` e sem
  `react-hooks`) e **não há CI** — `.github/` não existe neste repo. A frase só valia enquanto
  alguém a lesse.
  ⚠️ E a pressão **já está agendada no roadmap**: o **#67** (lista completa de países) diz "depende
  do combobox (a 0012 destrava)", e o **#20** (418 fusos) tem como saída comercialmente óbvia
  "digite para buscar" se a medição da `u-5` reprovar. Quem fizer o #20 não vai ler o `plan.md` de
  uma spec fechada meses antes.
- **Precedente e o padrão de rigor:** `routes.gate.spec.ts:8-22` — *"Sem ele, seria uma frase na
  spec que o código pode desmentir em silêncio na próxima feature."* E `guardas.gate.spec.ts:45-53`
  prova que gate estrutural em app React, lendo `.tsx`, é idiomático aqui.
- **Aceite:** acrescentar `onBuscar?: (t: string) => Promise<OpcaoCombobox[]>` ao componente
  **reprova a suíte**. Custo: ~40 linhas.

> ⚠️ **`u-1` a `u-8` no mesmo commit.** Entre o `vitest.config.ts` existir e as suítes existirem, o
> `turbo run test` da raiz pode reprovar a árvore.

### `u-7` — o portão
- [ ] `pnpm --filter @aurea/ui build`.
- **Aceite:** `packages/ui/dist/index.js` contém o Combobox. 🔴 **Nenhuma tarefa de consumidor
  começa antes disto** (`plan.md` P13).

---

## painel

### `p-1` — `ConfigPage` consome o `Combobox` e o `FusoSelect` morre
- [ ] `ConfigPage.tsx` monta `opcoes` a partir de `FUSOS`, usando `rotuloFuso` para o `rotulo` e o
      `offset` como `detalhe`, e o campo `busca` com `cidade + regiao + offset + tz` (é o que o
      `FusoSelect.tsx:33` casava).
      🔧 Isso **mata a duplicação** da `plan.md` P14: `rotuloFuso` (`fusos.ts:27-30`) e o `rotulo`
      local (`FusoSelect.tsx:8`) são hoje a mesma string escrita duas vezes.
- [ ] 🔴 Passar **`textoVazio`, `textoSemResultado`, `rotuloAcessivel` e `variante="telaCheia"`**.
      O `critique.md` C10 mostrou que os textos são props **sem default** (D6) e que só 1 das 5
      tasks os passava — se obrigatórias em TS, três reprovam `typecheck`; se opcionais, o critério
      5 da spec é entregue em 1 site de 5. **Toda task de consumidor passa as quatro.**
- [ ] ℹ️ Exportar `OPCOES_FUSO` de `lib/fusos.ts` em vez de montar as opções na página
      (`critique.md` C13): o conhecimento *"como se busca um fuso"* (`cidade + regiao + offset + tz`)
      mora colado ao dado, e o **#20** passa a mexer num arquivo de dados em vez de numa página com
      react-hook-form e modal de diff. Custo idêntico.
- [ ] 🔴 **Commit (a) termina aqui** — o `FusoSelect` continua no disco, morto. Ver `p-1b`.
- [ ] 🔴 **Manter `apps/painel/src/lib/fusos.ts`** — `rotuloFuso` é usado **fora** do seletor, em
      `ConfigPage.tsx:29-30`, alimentando o diff do `ConfirmarAlteracoesModal` (`plan.md` P14).
- [ ] O `onSelecionar` continua fazendo `setValue("timezone", tz, { shouldDirty: true })` — é o
      único ponto do painel onde um combobox conversa com react-hook-form, e o `shouldDirty`
      alimenta o badge de pendências.
- [ ] 🔴 **Conferir o `type="button"` aqui em especial.** O seletor de fuso está **dentro** do
      `<form onSubmit={handleSubmit(onSubmit)}>` de `:207-379`. Sem o atributo, clicar para abrir a
      lista dispara `onSubmit` → `setPendente(v)` (`:179`) → **o modal de confirmação de alterações
      abre por cima da lista**. Não grava em silêncio (o modal é o portão), mas é quebra visível.
      ⚠️ Este site é a razão de a `u-4` tratar `type` como bloqueante: o `invariantes-guard`
      analisou o `agendar` e concluiu que "os consumidores do painel não estão dentro de `<form>`"
      — verdade para os três `<select>`, **falsa para este**, que é o quarto site de migração.
- **Aceite:** a tela de configurações filtra fuso por digitação como antes, o diff de alterações
  continua mostrando "de → para" com rótulo amigável, e o campo continua dentro do
  `<Campo label="Fuso horário" dica=…>`.
  🔴 **E:** abrir a lista de fusos **não** abre o modal de confirmação; digitar algo sem resultado
  e apertar `Enter` **não** submete o formulário (é o bug que existe hoje, `FusoSelect.tsx:66`).
- **Primeiro de propósito:** é o único site cujo comportamento já passou por teste funcional —
  serve de calibragem para os outros três.

### `p-1b` — deletar o `FusoSelect` (commit próprio)
- [ ] `git rm apps/painel/src/components/FusoSelect.tsx`. **Nada mais neste commit.**
- **Por que separado** (`critique.md` C22): a `p-1` fazia **três coisas num pacote** — migrar,
  deletar 100 linhas e desfazer a duplicação da P14. Revertê-la ressuscitaria o arquivo **e a
  duplicação junto**, o que é operação de categoria diferente do rollback que o plano promete
  ("devolver o `<select>` daquela tela"). Com o corte, reverter só a `p-1` volta a tela ao estado
  testado sem tocar em mais nada, e a `p-1b` é um delete puro, trivialmente reversível.

### `p-2` — `ConfigPage`: o `<select>` que **fica**
- [ ] Comentário de uma linha acima do `<select>` de `:338` (unidade do lembrete): duas opções
      fixas, `<select>` nativo abre a roda do SO no telefone e já é acessível de fábrica — trocar
      seria regressão (spec §O critério de migração).
- **Aceite:** nenhuma mudança de comportamento; o `aria-label` de `:342` fica como está.

### `p-3` — `DisponibilidadePage`, os dois sites
- [ ] `:75` (escopo do expediente) → `Combobox`, dentro do `Campo` que já existe, passando
      `inputClass`. **Mantém o sentinela `"geral"`** e o rótulo composto
      (`nome + " (segue o geral)" | " (específico)"`, `:83-85`).
      🔴 **Passar `busca: p.nome` explicitamente** — sem isso o filtro casa contra o rótulo inteiro
      e digitar "geral" devolve o sentinela "Geral do estabelecimento" **mais todos** os
      profissionais que seguem o geral. Achado **G4** do `invariantes-guard`. O sufixo é
      informação de estado, não termo de busca.
- [ ] `:717` (profissional do bloqueio) → `Combobox`, passando `inputClass`.
      🔴 **Mantém o sentinela `""`**, que o submit converte em `null` (`:699`). O `Combobox`
      trafega `string` opaca; **nenhuma semântica de filtro muda** (`plan.md` P9).
- [ ] Preencher `textoVazio` nos dois — hoje **nenhuma das duas trata lista vazia nem carregando**
      (`plan.md` P16: `useProfissionais().data` é `Profissional[] | undefined`), e elas degradam em
      silêncio.
      🔴 **Mas distinguir vazio de CARREGANDO.** O `invariantes-guard` (G5) mostrou que
      `data === undefined` durante a carga produz `opcoes: []`, e o `textoVazio` então diria
      "nenhum profissional cadastrado" a um lojista **que tem profissionais**. Passar `carregando`
      (de `isLoading`) e não deixar o `textoVazio` falar antes de a resposta chegar.
      ⚠️ E não vender o `textoVazio` como rede de segurança contra o **#66**: no cenário de troca de
      sessão a lista está **populada** (com os dados do tenant anterior), então ele nunca dispara.
      Ele resolve degradação silenciosa, não vazamento.
- [ ] ⚠️ `:717` está no primeiro slot de um `grid grid-cols-2` (`:715`): conferir que o painel
      ancorado abre **sobre** a coluna vizinha ("Observação") e não é clipado.
- [ ] 🔴 Passar **`textoSemResultado`, `rotuloAcessivel` e `variante="telaCheia"`** nos dois
      (`critique.md` C10) — hoje só o `textoVazio` estava previsto aqui.
- **Aceite:** os dois filtram por digitação; escolher "Geral"/"Todos" continua produzindo
  exatamente o mesmo request de hoje.

### `p-4` — `AgendaPage`
- [ ] `:212` → `Combobox`. 🔴 **Mantém o sentinela `TODOS`** (`:40`) — trocá-lo por `null` mexeria
      em 5 derivações (`:67-70`, `:88-92`, `:99-101`) e está fora de escopo (`plan.md` P9).
- [ ] 🔴 Passar em `className` **a classe própria de `:215`** (`rounded-lg`, `bg-white`, sem
      `focus:`), **não** o `inputClass`: este site nunca usou `inputClass` (`plan.md` P7).
      Convergir os dois estilos está **fora de escopo** — o critério é *sem regressão visual*, não
      *unificar o design*.
- [ ] Preservar o `disabled={!profissionais.data?.length}` de `:216` via `desabilitado`.
- [ ] 🔴 Passar **`textoVazio`, `textoSemResultado` e `variante="telaCheia"`** (`critique.md` C10) —
      só o `rotuloAcessivel` estava previsto aqui.
- [ ] ⚠️ O gatilho precisa de foco visível **próprio**: a classe de `:215` **não tem** estilo de
      `focus:` (ao contrário do `inputClass`), e num `<select>` quem pintava o anel era o navegador.
      Num `<button>` estilizado com o preflight do Tailwind o outline some. Usar
      `focus-visible:ring-2 focus-visible:ring-primaria-400`, como o `Button` (`button.tsx:38`).
      Sem isso o critério 12 (sem regressão visual) e o objetivo de acessibilidade colidem
      (`critique.md` F14).
- [ ] ℹ️ Comentário novo nesta região escreve **`core/0012`**, nunca `0012` sozinho:
      `AgendaPage.tsx:39,56-57` já usa `(0012)` para `modules/agendamento/0012-agenda-todos-profissionais`.
- [ ] O `<label>` cru de `:211` fica; o nome acessível vem de `rotuloAcessivel`/`id` do componente
      (`plan.md` P8 — não há `htmlFor` em `apps/painel` inteiro).
- **Aceite:** filtrar por profissional continua alimentando `useReservas`/`useDisponibilidade` com
  os mesmos argumentos; a tela vazia continua dizendo "Cadastre um profissional…" (`:251-254`).

---

## agendar — superfície **pública e anônima**

### `a-1` — `TelefoneInput`
- [ ] `:95` (`<select>` de país) → `Combobox`. O `onSelecionar` chama **o mesmo `aoTrocarPais(iso)`**
      que existe hoje (`:79-85`).
- [ ] 🔴 **`emitir` fica INTOCADO** — invariante: **superfície pública**. É o `emitir`
      all-or-nothing por comprimento nacional que mantém o E.164 de pé contra
      `TelefoneE164 = /^\+[1-9]\d{7,14}$/`
      (`packages/contracts/src/modules/agendamento/index.ts:341-343`).
      ⚠️ E não há rede embaixo: **não existe `.parse()` em lugar nenhum de `apps/agendar/src`**
      (`plan.md` P2) — a disciplina do `null` **é** a validação de cliente.
- [ ] 🔴 **`chave: p.iso` — e isto é critério de aceite verificável, não estilo.**
      `aoTrocarPais` resolve o país com `PAISES.find(x => x.iso === iso) ?? PAISES[0]!` (`:81`), e
      o `useMemo` de `:62-65` faz o mesmo. Com o `<select>` o laço era fechado — o `iso` só podia
      vir de uma `<option>` que o próprio componente emitiu. Um `onSelecionar(chave: string)`
      genérico **abre** o laço.
      **Cenário que isto fecha:** o rótulo visível hoje é `+{ddi}` (`:106`), então `chave: p.ddi` é
      o erro natural de quem escreve o `.map`. Um usuário dos EUA escolhe "+1", digita 10 dígitos →
      `find(x => x.iso === "1")` é `undefined` → cai em **Brasil** → `BR.digitos` inclui 10 →
      emite `+552125550123`. Passa pelo `if (!telefone)`, não há zod no cliente, e o regex do
      servidor casa. **Telefone falso gravado sem erro em camada nenhuma.** Achado do
      `invariantes-guard` (invariante 3, cenário C).
- [ ] 🔴 **`aoTrocarPais` deixa de cair em `PAISES[0]` com chave desconhecida** (`:81`): ignora a
      troca e mantém o país atual. Mesma correção no `useMemo` de `:62-65`.
      **Segundo cenário que isto fecha (D):** com `selecionado` fora da lista, o gatilho renderiza
      o `placeholder` enquanto o valor emitido é `+55…` — **a tela mostra "nenhum país" e o payload
      leva Brasil**. Hoje isso é impossível: um `<select>` sem match exibe a primeira `<option>`,
      então tela e valor nunca divergem. A troca introduz o modo divergente, e a guarda o fecha.
      ⚠️ É a **única** alteração de lógica permitida neste arquivo — ela existe porque a migração
      cria o risco, não por gosto de refatorar.
- [ ] Rótulo da opção passa a incluir `p.nome` (ex.: `🇵🇹 Portugal +351`) — é o **C3** da spec, o
      ganho real deste site: hoje `:106` renderiza só `{bandeira} +{ddi}`, e o campo `nome` do
      objeto `Pais` (`:10`) não é usado. Filtro casa contra nome, ISO e DDI.
- [ ] 🔴 **Não** ampliar a lista de países (D8 / roadmap **#67**): os 200+ DDIs vêm com a tabela de
      comprimentos nacionais, e errá-la recusa telefone válido ou aceita lixo numa superfície
      anônima.
- [ ] ⚠️ O `<input type="tel" required>` de `:113` **continua sendo um `<input>` real** — é ele que
      participa da validação nativa do formulário. O `<select>` nunca participou: não tem `name`
      nem `required`, e o `FormData` de `AgendarPage.tsx:158` lê só `nome` e `email`
      (`plan.md` P3).
- [ ] 🔴 **O gatilho recebe `id={`${id}-pais`}`.** `TelefoneInput.tsx:92-94` tem
      `<label className="sr-only" htmlFor={`${id}-pais`}>País</label>` — e `grep htmlFor` nos quatro
      apps devolve **2 ocorrências em todo o monorepo**, sendo esta a **única de `apps/agendar`**.
      O `<select>` que esta task remove é o único campo do app com rótulo programaticamente
      associado. Se o `id` pousar no campo de busca (que só existe com o painel aberto) em vez do
      gatilho, o `htmlFor` fica órfão e a superfície pública **regride** em acessibilidade.
      ⚠️ Isso qualifica a P8: ela olhou só os três sites do painel antes de concluir "não há o que
      preservar". Aqui **há** (`critique.md` C9).
- [ ] ⚠️ Passar `rotuloAcessivel="Código do país"` (preserva o `aria-label` de `:100`),
      `textoVazio`, `textoSemResultado` e `variante="telaCheia"` (`critique.md` C10).
- [ ] ⚠️ **Decidir o rótulo do gatilho** (`critique.md` C11): o rótulo da opção passa a ser
      `🇵🇹 Portugal +351` (~17 caracteres) contra `🇵🇹 +351` (~8) de hoje, num `flex gap-2`
      compartilhado com o `<input type="tel">`. **Ou o layout estoura em 360px, ou o nome do país
      não chega ao gatilho** — e o nome no gatilho não é o ganho (o ganho é achar na lista). Decisão
      sugerida: rótulo completo **na opção**, `🇵🇹 +351` no gatilho.
- [ ] ⚠️ O `<label>` de `AgendarPage.tsx:440-442` envolve o `TelefoneInput` **sem `htmlFor`**: a
      associação implícita mira o primeiro descendente rotulável, que passará a ser o gatilho. Clicar
      em "Telefone (WhatsApp)" abriria a lista de países. Tornar o label explícito
      (`htmlFor` no `<input type="tel">`, que já tem `id={id}` em `:109`) — `critique.md` C12.
- [ ] Layout: preservar `min-w-0`/`shrink` na linha `flex gap-2` (`:91`, `:117`) para não estourar
      em 360px.
- [ ] ⚠️ **Limpar `node_modules/.vite` do `agendar` antes de testar.** `apps/agendar/vite.config.ts`
      **não tem** `optimizeDeps.exclude` (só o `painel` e o `admin` têm) — o Vite **pré-bundla**
      `@aurea/ui` ali, então depois da `u-7` o dev server pode servir a cópia velha
      (`critique.md` C15; a P13 do plano afirmava "os três" e estava errada).
- **Aceite:** o valor emitido continua sendo `+<ddi><dígitos>` **ou `null`**; trocar de país
  continua truncando os dígitos como hoje (`:82`); o submit continua barrado por
  `AgendarPage.tsx:154-157` quando o telefone é `null`.
  🔴 **E, explicitamente:** clicar no gatilho do país **não** submete o formulário; escolher
  "🇺🇸 EUA/Canadá" e digitar 10 dígitos emite `+1…`, **nunca** `+55…`.
- **Depois do painel de propósito:** é o único site onde um erro de migração chega a um anônimo.

---

## admin — **só comentário**

### `d-1` — os dois `<select>` que ficam
- [ ] `AuditoriaPage.tsx:58` (filtro de ação): comentário dizendo que são 10 opções fixas de um
      enum e que o nativo já funciona bem — custo sem ganho.
      ⚠️ **Não confundir com o comentário de `:12-30`**, que é sobre o filtro de *estabelecimento*
      e continua valendo por razão de **segurança/verdade** (o teto de 100 de `GET /admin/tenants`
      truncaria em silêncio). Um combobox truncaria igual, só que com caixa de busca — pior, porque
      busca sugere que o que não aparece não existe.
- [ ] `TenantsPage.tsx:64` (filtro de status): comentário — três opções fixas.
- **Aceite:** 🔴 o diff do `apps/admin` contém **apenas linhas de comentário**. Zero JSX, zero
  classe, zero import. Qualquer outra coisa é violação de escopo (spec §Escopo: "qualquer mudança
  no `apps/admin`" está fora; comentário é documentação, não comportamento).

---

## specs

### `s-1` — fechar o roadmap
- [ ] `specs/system/roadmap.md`: marcar o **#19** como feito, com o ponteiro para esta spec. O
      **#62** já está marcado como duplicata apontando para cá.
- [ ] Registrar as correções de rumo que a implementação confirmar (o roadmap tem o padrão 🔧).
- [ ] `spec.md`: `Status: concluída`.

---

## Validação final (Definition of Done)

- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em `@aurea/ui`, `@aurea/painel`,
      `@aurea/agendar` e `@aurea/admin`.
- [ ] 🔴 **`pnpm test` na raiz** (`turbo run test`) — cobre api, ui, painel, agendar e admin de uma
      vez. Inclui as 3 suítes antigas do `ui` **mais** `combobox-nav.spec.ts`, `combobox.spec.tsx` e
      `combobox.gate.spec.ts`.
      🔧 A redação anterior pedia só `pnpm --filter @aurea/api test`, chamando-o de "rede de
      segurança contra escopo vazado" — **a justificativa não se sustentava** (`critique.md` C18):
      rodar a suíte da api não detecta que um arquivo da api foi tocado; se nada foi tocado ela
      passa por vacuidade, e o turbo a serve do cache. E deixava de fora `painel` e `agendar`, que
      **têm** script `test` e são os dois apps que a feature altera.
- [ ] 🔴 **Escopo vazado, de verdade:** `git diff --stat apps/api packages/contracts` vem **vazio**.
- [ ] 🔴 `git diff --stat apps/admin` mostra **apenas linhas de comentário**.
- [ ] `pnpm build` verde no monorepo.
- [x] 🔴 **Fluxo manual — é do Augusto, não meu.** ✅ **Validado por ele em 2026-09-24.** As cinco telas, e o telefone importa mais que o
      desktop:
      `painel › Configurações` (fuso), `painel › Disponibilidade` (expediente **e** bloqueios),
      `painel › Agenda` (profissional), `agendar` (código do país — **num telefone real**, que é o
      caso que a geometria de busca-no-topo existe para resolver).
- [x] 🔴 **Nenhum push ou merge em `staging`/`main` sem pedido explícito do Augusto.**
      ✅ Merge na `staging` feito em 2026-09-24, **a pedido dele** (`merge(0012)`). **Sem push** —
      o remoto não faz parte deste fluxo.
