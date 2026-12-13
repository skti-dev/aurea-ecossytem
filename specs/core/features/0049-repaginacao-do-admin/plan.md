# Plano — [0049] Repaginação da área administrativa

Referência visual e de movimento: [`referencia/laboratorio.html`](./referencia/laboratorio.html), a página do artefato
aprovado. Onde o laboratório e a spec divergem, vale a spec (o caso conhecido é o destaque da cobrança, C14/D2). Os
nomes de classe do laboratório são de protótipo e não valem como código.

## Design técnico

### 0. `@aurea/contracts` — a duração do desafio

- Em `src/core/admin.ts`, ao lado do `AdminDesafio` (`:135`):
  `export const MINUTOS_DESAFIO_ADMIN = 5;`, com o docstring dizendo que a api emite o desafio com ela e que o admin
  mostra o tempo a partir dela. Sai pelo barril que já exporta o `AdminDesafio`.
- Nenhum schema muda.

### 1. api — usar a constante

- `apps/api/src/core/admin/services/auth/tokenAdmin.ts:29`: o `const MINUTOS_DESAFIO = 5` sai; o `expiresIn`
  (`:52`) passa a ser `` `${MINUTOS_DESAFIO_ADMIN}m` ``, importado de `@aurea/contracts`. O comentário do `:13` ("Vale
  5 minutos") passa a citar a constante.
- Comportamento idêntico: mesmo valor, mesmo formato de `expiresIn`. O comentário de `contaDoDesafio.ts:14` passa a
  citar a constante.
- **Teste novo** `tokenAdmin.spec.ts` (invariantes-guard; crítica api 5): emite um desafio com `emitirDesafioAdmin`,
  faz `jwt.decode` e afirma `exp - iat === 300`, com o **número literal**, para que mudar a constante quebre a suíte da
  api e não só a do contracts. Pega também o `dist` velho do contracts (com a constante `undefined`, o `jwt.sign`
  lança e todo login do admin daria 500).

### 2. Admin — base

- `package.json`: `@fontsource-variable/inter` e `@fontsource-variable/inter-tight` na versão **5.3.0** (as do painel e
  do agendar).
- `main.tsx`: `import "@fontsource-variable/inter";` e `import "@fontsource-variable/inter-tight";` antes do
  `./index.css`. A ordem dos providers e o `QueryClient` não mudam.
- `tailwind.config.ts`: `theme.extend.fontFamily.sans = ["Inter Variable", "Inter", "system-ui", "sans-serif"]`, como
  o painel (`apps/painel/tailwind.config.ts`). O `titulo` vem do preset.
- `index.css` (espelho do painel, `apps/painel/src/index.css`):
  - `@layer base { :root { --raio-sm: 10px; --raio-md: 14px; --raio-lg: 20px; --raio-botao: 12px; } body { @apply
    font-sans antialiased; } }`;
  - keyframes locais com prefixo `admin-`, **fora** de `@layer` (crítica 10): `admin-cresce` (`scaleX(0)` → nada, para a
    barra do Resumo), `admin-esmaece` (opacidade), `admin-toast-entra` (opacidade +
    `translateY(var(--deslocamento-toast, 16px))`), `admin-tempo` (`scaleX(1)` → `scaleX(0)`), `admin-dialogo`
    (opacidade + `translateY(var(--deslocamento-y, 8px)) scale(var(--escala-dialogo, 0.97))`);
  - utilidades `.entra-tela` (160 ms, `ease-out`, `backwards`), `.toast-entra` (360 ms, curva de saída, `backwards`),
    `.toast-tempo` (3800 ms linear, `forwards`), `.dialogo-entra` (240 ms, curva de saída, `backwards`),
    `.veu-entra` (160 ms de opacidade, `backwards`);
  - `@media (prefers-reduced-motion: reduce)`: zera `--deslocamento-y`, `--deslocamento-toast`, põe `--escala-dialogo:
    1` e `animation: none` na `.toast-tempo`.
- `campos.tsx`: `inputClass` troca `rounded-md` por `rounded-forma-sm`; `Card` troca `rounded-xl` por
  `rounded-forma-md`. O resto do arquivo não muda.
- `Selos.tsx`: o `base` ganha o ponto: `gap-1.5` e um `<span aria-hidden className="h-1.5 w-1.5 rounded-full
  bg-current opacity-80" />` antes do rótulo, num helper exportado `Selo({ cores, ponto = true, children })`, usado
  pelos quatro selos de estado e, sem ponto, pelo `SeloSemAssinatura` (não é estado). Os selos locais do
  `AdminsPage.tsx` passam a usar o mesmo `Selo` (crítica 13). Cores e rótulos não mudam.

### 3. Helpers puros — `src/lib/visual.ts` (teste em `src/lib/visual.spec.ts`, ambiente `node`)

Todos sem DOM, para caberem na suíte `node` do app.

- `iniciais(nome: string): string` — a primeira letra das duas primeiras palavras que **não** estão na lista de
  ligação (`de`, `da`, `do`, `das`, `dos`, `e`, sem caixa), em maiúscula; uma palavra só ⇒ as duas primeiras letras;
  vazio ⇒ `"?"` (crítica 7: "Zé" tem duas letras e conta). Passa por `limparTextoExibivel`
  antes, como a trilha já faz com o nome.
- `zerosDoMesmoFormato(valor: string): string` — `valor.replace(/\d/g, "0")`, para o primeiro quadro do
  `NumeroRolante` (o mesmo truque da 0048, C16).
- `fatiasDistribuicao(porEstado: Record<EstadoAssinatura, number>): { estado; quantidade; fracao }[]` — na ordem
  ativa, em_teste, em_graca, vencida, encerrada; só as com quantidade > 0; `fracao = quantidade / total`; total 0 ⇒
  `[]`.
- `cobrancaForaDoStatus(detalhe: Pick<TenantAdminDetalhe, "status" | "assinatura" | "cobranca">): boolean` —
  `cobranca !== null && assinatura?.estado === "ativa" && (status === "suspenso") !== cobranca.cobrancaPausada` (D2).
- `deveFocarBusca(e: { key; ctrlKey; altKey; metaKey; defaultPrevented; alvo: { tagName?: string; isContentEditable?:
  boolean } | null }): boolean` — `key === "/"`, sem modificador, sem `defaultPrevented`, e o alvo não é `INPUT`,
  `TEXTAREA`, `SELECT` nem editável.
- `agruparPorDia<T extends { criadoEm: Date }>(itens: T[], agora: Date): { chave: string; rotulo: string; itens: T[]
  }[]` — preserva a ordem de chegada (a api já manda do mais novo ao mais velho); agrupa por dia **local**
  (`getFullYear/getMonth/getDate`); rótulos: `Hoje · dd/mm`, `Ontem · dd/mm`, senão `toLocaleDateString("pt-BR", {
  weekday: "short", day: "2-digit", month: "2-digit" })` e, de outro ano, `dd/mm/aaaa`. "Ontem" vem da data local de
  `agora` menos um dia de calendário (não de 24 h), para não errar na virada do horário de verão.
- `horaLocal(d: Date): string` — `HH:mm` em pt-BR.
- `prazoDoDesafio(recebidoEmMs: number): { expiraEm: string; totalMs: number }` — `totalMs =
  MINUTOS_DESAFIO_ADMIN * 60_000 - 10_000`; `expiraEm = new Date(recebidoEmMs + totalMs).toISOString()`. O
  `AnelTempo` já limita o restante a `[0, totalMs]` (`anel-tempo.tsx`, `restanteAte`).
- O valor das seis caixas é uma string de **6 posições** em que a vazia é um espaço (`"12 456"`). Helpers:
  - `CODIGO_VAZIO` (seis espaços); `codigoCompleto(v)` = seis dígitos; `codigoParaEnvio(v)` = `v` sem espaços.
  - `aplicarDigitos(atual: string, indice: number, entrada: string): { valor: string; foco: number }` (crítica 2):
    - mantém só dígitos da `entrada`;
    - sem dígito ⇒ esvazia a posição `indice`, foco fica (não desloca as outras);
    - **troca:** a caixa já tinha um dígito `d` e a entrada tem 2 dígitos com um deles igual a `d` ⇒ grava o outro
      (é a digitação numa caixa cheia, com o cursor antes ou depois do antigo); foco em `min(indice + 1, 5)`;
    - um dígito ⇒ grava em `indice`, foco em `min(indice + 1, 5)`;
    - vários (colar, preenchimento automático) ⇒ grava a partir de `indice` até a 6ª e corta o resto; foco na próxima
      posição depois do último gravado (ou 5).
  - `apagarParaTras(atual, indice): { valor; foco }` — Backspace: caixa cheia ⇒ esvazia ela e o foco fica; vazia e
    `indice > 0` ⇒ esvazia a anterior e foca nela.

### 4. Componentes locais do admin (`src/components/`)

- **`useMarcadorDeslizante(container: RefObject<HTMLElement>, seletorAtivo: string, deps: unknown[])`**
  (`src/hooks/useMarcadorDeslizante.ts`) — devolve `{ x, y, largura, altura, visivel }` do elemento que casa com
  `seletorAtivo` dentro do contêiner (`offsetLeft/Top/Width/Height`). Remede em `useLayoutEffect` sobre `deps`, num
  `ResizeObserver` do contêiner (com guarda de `typeof ResizeObserver`) e em `document.fonts.ready`. Sem ativo ⇒
  `visivel: false` (o marcador some com opacidade onde está). As guardas de `ResizeObserver` seguem o painel da 0048 (`AppLayout.tsx:176`, que mede outra coisa). Usado pela
  pílula da navegação, pelo filtro de status e pelo traço das abas. O elemento marcador recebe `transform:
  translate(x, y)`, `width` e `height` inline, com `transition-[transform,width,height,opacity] duration-base
  ease-saida`; a primeira medição sai sem transição (classe ligada só depois do primeiro quadro), para a pílula não
  "voar" do canto ao abrir a tela. **Todo contêiner de marcador é `relative`** e o marcador é filho direto dele (os
  dois `nav`, o `fieldset` do filtro, a lista de abas), para o `offsetParent` ser o próprio contêiner; o `nav` que rola
  de lado é o contêiner, então a pílula acompanha a rolagem (crítica 6). Na barra do topo, o item ativo faz
  `scrollIntoView({ inline: "nearest", block: "nearest" })` ao mudar de rota. O `nav` escondido por `display:none` sai
  da árvore de acessibilidade, então os dois podem ter o mesmo `aria-label` "Áreas".
- **`Dialogo({ rotulo, aoFechar?, fecharDesabilitado?, largura?, children })`** — a moldura comum (C8):
  - `div role="dialog" aria-modal="true" aria-label={rotulo}` com `fixed inset-0 z-50 flex items-center
    justify-center bg-black/40 p-4 veu-entra`;
  - o painel: `w-full max-w-lg rounded-forma-lg bg-white p-6 shadow-xl dialogo-entra` (`max-w-md` com `largura="estreita"`);
  - com `aoFechar`: Escape e o `mousedown` no véu fecham, os dois respeitando `fecharDesabilitado`. O
    `GestaoAdminModal` já passava o `carregando`; o `MotivoModal` passa a passar também (mudança declarada no C8,
    crítica 8). Sem `aoFechar` (o `SenhaGeradaModal`), nada fecha por fora, como hoje;
  - sem saída animada (desmonta na hora, como hoje).
  `MotivoModal`, `GestaoAdminModal` e `SenhaGeradaModal` trocam o próprio `div` de véu por ele; o `<form>` e o conteúdo
  ficam iguais. As três `useEffect` de Escape saem dos modais e passam a morar no `Dialogo` (uma só).
- **`CodigoEmCaixas({ valor, aoMudar, desabilitado?, autoFoco?, idBase, focarPrimeiraEm? })`** — seis `<input>`
  `inputMode="numeric"`; `maxLength={6}` **só na primeira** (para o preenchimento automático caber) e `maxLength={2}`
  nas outras (para a troca caber); `onFocus` seleciona o conteúdo; `onChange` passa por `aplicarDigitos`; `onPaste`
  faz `preventDefault()` e passa o texto colado por `aplicarDigitos`; `onKeyDown` Backspace usa `apagarParaTras` (com
  `preventDefault`), setas esquerda/direita movem o foco. Tamanho: `h-12 min-w-0 flex-1 max-w-11` com `gap-1.5` — cabe
  nos 293 px úteis do cartão a 375 px (crítica 3). Texto `font-titulo text-xl` centralizado. A caixa que recebe dígito
  ganha `motion-safe:animate-pulso` (o keyframe do preset, escala com mola; crítica 10). `focarPrimeiraEm` (um número
  que muda) devolve o foco à primeira caixa: o `GestaoAdminModal` o incrementa quando o `erroApi` limpa o código. `role="group"` + `aria-label="Código de 6 dígitos"`; cada caixa
  `aria-label="Dígito n de 6"`.
- **`BotaoCopiar({ valor, rotulo, alvo: RefObject<HTMLElement> })`** — `button type="button"` de 28 px com o ícone
  `Copy` (lucide); no clique, `navigator.clipboard.writeText(valor)` **dentro do handler**; sucesso ⇒ o ícone vira
  `<CheckDesenhado animar tamanho={16} />` por 1,6 s e o `<span className="sr-only" aria-live="polite">` diz
  "Copiado."; recusa ou ausência da API ⇒ seleciona o conteúdo do `alvo` (`Range` + `getSelection`). O `setTimeout` é
  limpo no unmount.
- **`FiltroStatus({ valor, aoMudar })`** — `fieldset` com `legend className="sr-only"` "Status" e três `label` com
  `input type="radio" name="status-estabelecimento" className="sr-only peer"`; o foco visível vai no `label`
  (`has-[:focus-visible]:ring-2`). O fundo branco que desliza usa o `useMarcadorDeslizante` sobre `label:has(input:checked)`.
- **`Avatar({ nome, apagado?, tamanho?: "normal" | "grande" })`** — o quadrado (32 px, ou 52 px no `grande`) `rounded-forma-sm bg-gray-100 text-gray-600 font-titulo` com
  `iniciais(nome)`, `aria-hidden` (o nome está ao lado).

### 5. Casca — `AdminLayout.tsx`

- Estrutura: `div.min-h-screen.bg-gray-50.lg:grid.lg:grid-cols-[232px_minmax(0,1fr)]`.
- `aside` (`hidden lg:flex`): `sticky top-0 h-screen flex-col gap-5 overflow-y-auto border-r bg-white px-3 py-5`
  (crítica 15). Marca (quadrado `bg-primaria-600 text-white` com "A", "Aurea" em `font-titulo`,
  "Administração" em `text-xs text-gray-500`); `nav` vertical com `NavLink` (ícones lucide: `LayoutDashboard`,
  `Store`, `History`, `ShieldCheck`), classes `relative z-10 flex items-center gap-2.5 rounded-forma-sm px-2.5 py-2
  text-sm font-medium`, ativo `text-primaria-700`, inativo `text-gray-600 hover:text-gray-900`; a pílula
  `absolute left-0 top-0 rounded-forma-sm bg-primaria-100`; o pé com o nome (`admin.nome`) e o e-mail, o Sair em
  ícone (`LogOut`, `aria-label="Sair"`, `title="Sair"`) e o lembrete com `Lock`.
- `header` (`lg:hidden`): marca compacta, `nav` horizontal com `overflow-x-auto` e `whitespace-nowrap` (sem barra de
  rolagem visível), a mesma pílula na horizontal, e à direita o e-mail (`hidden sm:inline`) e o `Button` Sair como hoje.
- O ativo é marcado pelo `aria-current="page"` que o `NavLink` já põe; o marcador procura `[aria-current="page"]`. Os
  dois `nav` existem no DOM, cada um com o seu marcador; o escondido (`display:none`) mede zero e fica `visivel:
  false`.
- `main key={pathname} className="entra-tela mx-auto max-w-6xl px-4 py-6 lg:px-8"` (o `pathname` do `useLocation`).

### 6. Toast — `ToastContext.tsx`

Espelho do painel (`apps/painel/src/contexts/ToastContext.tsx`), sem a parte do celular com barra de baixo:

- estado `saindo` por toast: aos 3800 ms marca `saindo` e remove 160 ms depois; o clique faz o mesmo;
- contêiner `pointer-events-none fixed inset-x-3 bottom-3 z-[100] flex flex-col gap-2 sm:inset-x-auto sm:bottom-4
  sm:right-4 sm:w-full sm:max-w-xs`;
- cada toast `toast-entra pointer-events-auto relative cursor-pointer overflow-hidden rounded-xl px-4 py-3 text-sm
  font-medium shadow-lg transition-opacity duration-rapida` com `opacity-0` quando sai, e a linha `toast-tempo
  absolute inset-x-0 bottom-0 h-0.5 origin-left bg-white/45` (`aria-hidden`; `white/45` é cor fixa, não a rampa);
- `role="status"`, cores, `ToastAPI` e a duração não mudam.

### 7. Telas

- **`ResumoPage`:**
  - carregando ⇒ título real + `Esqueleto linhas={3} altura={92} colunas={3}` e um segundo `Esqueleto linhas={1}
    altura={120}` dentro de `div aria-hidden` (crítica 12);
  - `Numero` passa a usar `NumeroRolante` com o valor formatado (`toLocaleString("pt-BR")`), começando em
    `zerosDoMesmoFormato` no primeiro quadro (`useState` + `requestAnimationFrame` num `useEffect`, cancelado no
    unmount); `font-titulo text-3xl`;
  - cartão "Assinaturas": a barra `div role="img" aria-label="Assinaturas: 3 ativas, 1 em teste, …"` com
    `flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-gray-100`, um `span` por fatia com `style={{ flexGrow:
    fracao }}` e a cor do estado (`bg-green-500`, `bg-blue-500`, `bg-amber-500`, `bg-red-500`, `bg-gray-400`), e a
    entrada `motion-safe:animate-[admin-cresce_360ms_cubic-bezier(.22,1,.36,1)_backwards]` (`scaleX(0)` com
    `origin-left`, keyframe local); abaixo, os cinco números como legenda (quadradinho da cor + rótulo + número);
    total zero ⇒ "Nenhuma assinatura ainda.".
- **`TenantsPage`:**
  - cabeçalho igual; ferramentas: a busca com `Search` dentro (`pl-9`), o indicador "buscando" (um `span` girando,
    `motion-safe:animate-spin`, `aria-hidden`, mais um `sr-only` "Buscando…") quando `busca.trim() !== buscaAplicada
    || isFetching`, e o `kbd` "/" (`hidden md:inline`) quando a busca está vazia e sem foco; o `FiltroStatus` no lugar
    do `select` (o comentário da core/0012 vira o motivo da troca: são três opções fixas, agora visíveis);
  - `useEffect` com `keydown` na `window` chamando `deveFocarBusca` e `inputRef.current?.focus()` +
    `preventDefault()`, com `removeEventListener` no cleanup (invariantes-guard);
  - **nenhum** `useQuery` novo nem `prefetchQuery` (por exemplo, pré-carregar o detalhe no hover da linha): seria
    leitura cross-tenant sem intenção, e uma linha a mais no log (invariantes-guard);
  - carregando ⇒ `Esqueleto linhas={8} altura={52}` dentro do `Card` (e 5 cartões no celular);
  - tabela: `Card` com `overflow-x-auto md:overflow-visible` (a tabela cabe a partir de `md`; sem isso o `sticky` não
    fixa); `thead` com `sticky top-0 z-10 bg-white` (abaixo de `lg` o topo é o `header` da casca, que **não** é
    `sticky`, então `top-0` vale nos dois). O `sticky` vai nos `th` (não no `thead`, mais seguro no Safari), com
    `bg-white` e os cantos de cima arredondados no primeiro e no último `th` (o `Card` não pode ter `overflow-hidden`,
    que quebraria o `sticky`). Cada `tr`: `group cursor-pointer hover:bg-gray-50 has-[a:focus-visible]:bg-gray-50`,
    com o anel de foco desenhado nas células por sombra interna (sem opacidade sobre a rampa), **sem** `tabIndex`;
    `onClick` ignora o evento quando nasce dentro de um `a` ou quando há texto selecionado, e senão `navigate()` para
    o detalhe. A última célula tem `ChevronRight` com `opacity-0 group-hover:opacity-100
    group-has-[a:focus-visible]:opacity-100`. O `Link` do nome é o único alvo de teclado (crítica 5);
  - nome com `Avatar`; vazio com o texto da spec;
  - `porPagina`, debounce e `query` não mudam.
- **`TenantDetalhePage`:**
  - carregando ⇒ a migalha sem nome + `Esqueleto linhas={1} altura={88}` (o único com `role="status"`) + dois
    `Esqueleto linhas={4} altura={20}` lado a lado dentro de um `div aria-hidden` (crítica 12);
  - migalha `Link` "Estabelecimentos" › nome;
  - cartão de cabeçalho: `Avatar tamanho="grande"`, nome `font-titulo text-2xl`, `/slug` e os dois selos; ações à
    direita (o Ressincronizar ganha o ícone `RefreshCw`); as regras e os dois `MotivoModal` não mudam;
  - abas no padrão completo (crítica 14): `div role="tablist" aria-label="Seções do estabelecimento"`; cada botão
    `role="tab"` com `id="aba-dados"`/`"aba-trilha"`, `aria-selected`, `aria-controls="painel-<aba>"`, `tabIndex` 0 só
    no selecionado; `onKeyDown` com setas esquerda/direita trocando e focando; o conteúdo em `div role="tabpanel"
    id="painel-<aba>" aria-labelledby="aba-<aba>"`. O traço vem do marcador;
  - "Assinatura e cobrança": com `cobranca`, o bloco `grid grid-cols-2 lg:grid-cols-4 gap-2` das quatro caixas
    (`rounded-forma-sm border px-3 py-2.5`; âmbar = `border-amber-300 bg-amber-50 text-amber-900`), cada uma com o
    rótulo de hoje e "Sim"/"Não" (as quatro linhas de hoje saem do `dl` porque viraram caixas); a da cobrança pausada
    usa `cobrancaForaDoStatus` e, quando `true`, a frase da spec;
    depois o `dl` com Situação (selo), **Plano** (a linha de hoje, crítica 9), Fim do teste, Pago até (com o comentário de hoje), Atualizada…,
    Última conferência e Cliente no Stripe. Sem `cobranca`, as quatro caixas não aparecem e o `dl` mostra "—" como hoje;
  - `BotaoCopiar` ao lado do id, do e-mail, do `stripeCustomerId` e do `stripeContaId`, cada valor num `span` com
    `ref`; sem valor, sem botão;
  - aba Trilha: `Esqueleto` no carregando; `ListaAuditoria` como hoje.
- **`ListaAuditoria`:**
  - os `th` de colunas ganham altura fixa `h-9` e `sticky top-0 z-20 bg-white`; por grupo de `agruparPorDia(itens,
    new Date())`, um `tbody` cuja primeira linha é `<tr><th colSpan scope="colgroup" className="sticky top-9 z-10 h-8
    bg-gray-50 …">rótulo</th></tr>`. O `top-9` casa com o `h-9` do cabeçalho, sem medir (crítica 11). O empilhamento
    dos cabeçalhos de dia em `tbody` diferentes é conferido no navegador;
  - o contêiner: `overflow-x-auto xl:overflow-visible` (D4); `min-w-[52rem]` continua;
  - "Quando" ⇒ "Hora" com `horaLocal`; o dia completo vai no `title` da célula;
  - motivo (crítica 4): componente local `CelulaMotivo`. A categoria fica como hoje; o texto vai num `div` interno
    (nunca o `td`, que deixaria de ser `table-cell`) com `truncate` e `title={motivo}`; um `useLayoutEffect` com
    `ResizeObserver` (com guarda) mede `scrollWidth > clientWidth` e só então mostra o botão "ver tudo"; aberto, o
    `div` troca `truncate` por `whitespace-pre-wrap break-words` e o botão vira "ver menos", com `aria-expanded`. O
    `max-w-xs` da célula continua;
  - o resto (Quem, "conta inexistente", "conta:", o link, Resultado, IP) igual.
- **`AuditoriaPage`:** `Esqueleto linhas={7} altura={36}` no carregando; o chip ganha o ícone `X` do lucide no lugar
  do "×" textual (mesmo `aria-label`). O comentário da L4 continua.
- **`AdminsPage`:** `Avatar` (apagado na desativada) na célula do nome e no cartão; `Esqueleto linhas={4} altura={52}`;
  os selos locais passam a usar o `Selo` do `Selos.tsx` (crítica 13).
- **`Paginacao`:** ícones `ChevronLeft`/`ChevronRight` nos botões; textos iguais.
- **`MotivoModal`, `GestaoAdminModal`, `SenhaGeradaModal`:** passam a usar o `Dialogo`; o `GestaoAdminModal` troca o
  input do código pelo `CodigoEmCaixas` (estado inicial `CODIGO_VAZIO`; o `codigoTotp` enviado continua sem espaços,
  o que agora tira também as posições vazias, e um código incompleto cai no mesmo erro "Digite os 6 dígitos" do
  schema); o "limpa o código quando a api recusa" vira `setCodigo(CODIGO_VAZIO)` + foco na primeira caixa. Nos três, os botões já estão à direita.

### 8. Login

- **`LoginPage`:** o tipo `Passo` ganha `recebidoEm: number` nos passos `totp`, `cadastro` e `recuperacao`
  (preenchido com `Date.now()` no `receberDesafio`, e **repassado** — não renovado — ao ir de `totp` para
  `recuperacao` e de volta, porque o desafio é o mesmo). Fica no mesmo `useState` do `desafioToken`, nunca em
  storage. A moldura ganha a marca e o `ProgressoPassos`:
  `passos = cadastro|codigos ? ["Senha", "Autenticador", "Códigos de recuperação"] : ["Senha", "Código"]`,
  `atual` = 0 na senha, 1 no totp/cadastro/recuperação, 2 nos códigos. O aviso "ele vale 5 minutos" (`:96`) passa a
  interpolar `MINUTOS_DESAFIO_ADMIN` (crítica api 4). Para saber se é o ramo de cadastro no passo
  `codigos`, o passo `codigos` só existe nesse ramo (`LoginPage.tsx:62`).
- **`PassoTotp`:** o `input` vira `CodigoEmCaixas` (estado `CODIGO_VAZIO`; o botão fica desabilitado com
  `!codigoCompleto(codigo)` no lugar do `codigo.length < 6`, que agora seria sempre 6; envia `codigoParaEnvio`);
  recebe `recebidoEm` e mostra o `AnelTempo` com `prazoDoDesafio(recebidoEm)`, `texto={(t) => <>Este passo vale por
  mais <b>{t}</b></>}` e `textoEsgotado="O tempo deste
  passo acabou. Entre de novo com a senha."`. O `AnelTempo` usa `bg-primaria-50` e o anel `primaria-*`, que no admin
  caem no índigo. O envio, a trava e os avisos não mudam.
- **`PassoRecuperacao`:** recebe `recebidoEm` e mostra o mesmo `AnelTempo`. O campo continua um só.
- **`PassoSenha`, `PassoCodigos`:** só herdam (fontes, `Card`, `inputClass`).

## Mudanças no contrato (@aurea/contracts)

Só `MINUTOS_DESAFIO_ADMIN = 5` (constante). Nenhum schema, nenhum tipo.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant (exceção do admin) | Nenhuma leitura nova e nenhum campo novo. As telas desenham só o que L1–L4 e G1 já devolvem; os helpers recebem esses objetos já parseados. | `lib/rotasAdmin.ts` (16 rotas, inalteradas); `guardas.gate.spec.ts:108-183`; `services/leitura/DetalharTenantService.ts:108-135` (a projeção usada pelo C14 já tem `status`, `assinatura.estado`, `cobranca.cobrancaPausada`) |
| Isolamento — log de leitura | O atalho, o indicador de busca, o `NumeroRolante` e a trilha agrupada não disparam requisição. O atraso de 350 ms e o `refetchOnWindowFocus: false` ficam. | `TenantsPage.tsx` (debounce), `main.tsx` (`QueryClient`) |
| Entitlement | Não se aplica: nenhuma rota de módulo; nenhuma rota nova. | — |
| Superfície pública endurecida | O `POST /admin/login` e as rotas de desafio não mudam; a duração do desafio continua 5 min, agora de uma constante. Rate-limit igual. | `tokenAdmin.ts:29,52`; `adminRateLimiter.ts:78` |
| Regras do admin (D1, CR4, N4) | Prazo do desafio só em `useState`; nada de storage/cookie; nenhum `--cor-primaria-*`; nenhum `BottomSheet`. Guardas novas no `guardas.gate.spec.ts` (T13), endurecidas pelo invariantes-guard: os tokens `--cor-primaria`, `--cor-texto-primaria`, `varsDaRampa`, `VARS_RAMPA` e `derivarRampa` proibidos em código sem comentários, em `.ts`, `.tsx` **e `.css`**; o identificador `BottomSheet` (e `LIMITE_ARRASTO`) proibido em código; casos-controle positivos provando que o detector acusa cada forma (aspas duplas, simples, crase, chave computada, CSS, `UI.BottomSheet`). | `guardas.gate.spec.ts:74-106`; `CLAUDE.md` do admin, regras 1, 3 e 4 |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|----------|--------|-----------|
| P1 | O `TenantAdminDetalhe` já traz `status`, `assinatura.estado` e `cobranca.cobrancaPausada`. | ✅ | `DetalharTenantService.ts:108-135` |
| P2 | `assinatura.estado === "ativa"` só sai de `status === "ativa"` da linha (o Stripe), dentro do período. "Em carência" e "Vencida" também saem do teste local. | ✅ | `assinatura.ts:217,258,286-291` |
| P3 | A sessão tem `nome` e `email` do admin para o pé da coluna. | ✅ | `contracts/src/core/admin.ts:164-168` (`AdminPublic`); `SessaoAdminContext.tsx:62,96` |
| P4 | `NavLink` põe `aria-current="page"` no ativo. | ✅ | comportamento padrão do react-router-dom 6 |
| P5 | `@aurea/ui` exporta `Esqueleto`, `NumeroRolante`, `ProgressoPassos`, `CheckDesenhado` e `AnelTempo`, sem `--cor-primaria-*` próprio. | ✅ | `packages/ui/src/index.ts:12-16` |
| P6 | O `AnelTempo` limita o restante a `[0, totalMs]` e não renderiza com data inválida. | ✅ | `anel-tempo.tsx` (`restanteAte`) |
| P7 | O preset já define `font-titulo` e os tokens `duration-*`/`ease-*`; `rounded-forma-*` lê `--raio-*`. | ✅ | `packages/config/tailwind/preset.js:54-84` |
| P8 | `lucide-react` já é dependência do admin. | ✅ | `apps/admin/package.json` |
| P9 | O desafio vale 5 min e é o mesmo token do TOTP à recuperação. | ✅ | `tokenAdmin.ts:29,52`; `LoginPage.tsx` (`recuperacao` recebe o mesmo `desafioToken`) |
| P10 | A suíte do admin roda em `node`: componente não tem teste de render; a lógica vai para `lib/visual.ts`. | ✅ | `CLAUDE.md` do admin ("Vitest em ambiente `node`") |

## Arquivos por app (criar/alterar)

### contracts
- `src/core/admin.ts` (+ teste de valor em `admin.spec.ts`).

### api
- `src/core/admin/services/auth/tokenAdmin.ts`.

### admin
- Alterar: `package.json`, `src/main.tsx`, `tailwind.config.ts`, `src/index.css`, `src/components/{AdminLayout,campos,
  Selos,Paginacao,ListaAuditoria,MotivoModal,GestaoAdminModal,SenhaGeradaModal}.tsx`, `src/contexts/ToastContext.tsx`,
  `src/pages/{ResumoPage,TenantsPage,TenantDetalhePage,AuditoriaPage,AdminsPage,LoginPage}.tsx`,
  `src/pages/login/{PassoTotp,PassoRecuperacao}.tsx`, `src/guardas.gate.spec.ts`.
- Criar: `src/lib/visual.ts`, `src/lib/visual.spec.ts`, `src/hooks/useMarcadorDeslizante.ts`,
  `src/components/{Dialogo,CodigoEmCaixas,BotaoCopiar,FiltroStatus,Avatar}.tsx`.

### painel, agendar, ui, config
- Nada.

## Ordem de execução

contracts (constante + rebuild) → api (import) → admin: base → helpers + testes → componentes locais → casca e toast →
telas → login → guardas → docs.

## Riscos / rollback

- Tudo é visual no admin, salvo a constante (mesmo valor). Rollback = reverter a branch.
- **R-a — Tabela `sticky` e rolagem lateral.** Só fixa quando o contêiner não rola de lado (`md:` na lista, `xl:` na
  trilha). Abaixo disso, rola com a tabela (D4).
- **R-b — Medição do marcador.** Elemento escondido (`display:none`) mede zero; o hook trata como `visivel: false`.
- **R-c — Preenchimento automático no Safari/iOS.** O código chega inteiro na primeira caixa pelo `onChange`; o
  `maxLength={6}` nela é o que deixa caber.
