# Plano — [0048] Repaginação do painel e fundos novos da página pública

Referência visual e de movimento: [`referencia/laboratorio.html`](./referencia/laboratorio.html), a mesma página do
artefato aprovado. Onde o laboratório e a spec divergem, vale a spec. A Capa, por exemplo, ficou sólida no 600 (D3).
Os nomes de classe do laboratório são de protótipo e não valem como código.

O plano foi revisado depois da `critique.md` (rodada 1: NO-GO). Os achados estão incorporados e marcados
"(crítica painel n)" ou "(crítica ui n)".

## Design técnico

### 0. `@aurea/contracts` — `agoraNoFuso`

- `agoraNoFuso(timezone: unknown, agora = new Date()): { dia: string; minutos: number } | null` fica em
  `src/modules/agendamento/index.ts`, ao lado do `fusoValido` (`:281`), e é exportada. É pura. Os casos entram no
  `fuso.spec.ts` que já existe. Um arquivo novo que importasse do `index.ts` criaria um import circular (crítica rodada
  2, N1).
  Fica em contracts porque `@aurea/ui` se declara "sem fuso" (`seletor-dia.tsx:23`) e porque a lógica de `Intl` com
  `timeZone` já mora em contracts (crítica ui 8).
- Funcionamento:
  - devolve `null` se `typeof timezone !== "string"` ou se `!fusoValido(timezone)`;
  - usa `Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23" }).formatToParts(agora)`;
  - monta `dia = YYYY-MM-DD` a partir das partes, sem depender da ordem do locale;
  - calcula `minutos = (hora % 24) * 60 + min`. O `% 24` cobre o "24" de ICUs antigos;
  - um `try/catch` devolve `null`.

### 1. `@aurea/ui`

- **`SeletorDia`** (crítica ui 9 e 10):
  - `DiaSelecionavel.hoje?: boolean`.
  - Prop `visual?: "atual" | "novo"`, com padrão `"atual"`.
  - **Antes de editar**, o spec congela as strings de `cn(...)` de hoje (`:131-161`) como `cn(<literais de hoje>)`. No
    ramo `"atual"`, o `hoje` é ignorado.
  - Ramo `"novo"`:
    - base: `flex w-[3.25rem] min-h-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-forma-md border
      px-1 py-1.5 text-center transition-[color,background-color,border-color,transform] duration-rapida ease-saida
      motion-safe:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40`;
    - escolhido: `border-gray-900 bg-gray-900 text-white`;
    - comum: `border-gray-200 bg-white text-gray-800 hover:border-primaria-300`;
    - hoje, não escolhido: `border-primaria-300`;
    - rótulo do hoje: "hoje", em `text-primaria-700`, ou `text-white/80` quando é o escolhido;
    - o `mes` continua (10 px);
    - o ponto de 5 px fica sempre presente: `bg-primaria-500` no marcado, `bg-white` no marcado escolhido e
      `bg-transparent` sem marca;
    - `role`, `aria-selected`, setas, "+" e o auto-centro não mudam. Eles não dependem da largura (crítica ui 10).
- **`SeletorHorario`:** recebe `visualDia?` e repassa ao `SeletorDia`. Padrão `"atual"`.
- **`fundo.ts`:**
  - Assinatura `fundoPreset(preset: string, opcoes?: { semCapa?: boolean })`.
  - Os helpers `tinta()` e `BASE` continuam.
  - O grão é `GRAO = \`url("data:image/svg+xml,${encodeURIComponent(SVG_GRAO)}")\``. O `SVG_GRAO` usa só aspas
    simples e define um `<svg>` de 160×160 com `feTurbulence fractalNoise .85` e uma `feColorMatrix` de alfa `.07`
    (crítica ui 12).
  - **`bolhas`** (Malha com grão):
    - camadas: `GRAO`; `linear-gradient(to bottom, transparent 0, transparent 220px, ${BASE} 470px)`;
      `radial-gradient(380px 320px at 0px 0px, ${tinta(400, 60)}, transparent 70%)`;
      `radial-gradient(360px 340px at 100% 40px, ${tinta(300, 70)}, transparent 70%)`;
      `radial-gradient(320px 260px at 55% 200px, ${tinta(200, 85)}, transparent 70%)`;
    - `backgroundRepeat: "repeat, no-repeat, no-repeat, no-repeat, no-repeat"`;
    - `backgroundSize: "160px 160px, 100% 100%, 100% 100%, 100% 100%, 100% 100%"`.

    A coordenada `x` em % é aceitável: ela segue a largura (≤ 448 px), não a altura.
  - **`grade`** (Arcos):
    - `backgroundColor: BASE` continua, como hoje (crítica rodada 2, N6);
    - camadas: `linear-gradient(to bottom, transparent 0, transparent 150px, ${BASE} 460px)`;
      `repeating-radial-gradient(circle at calc(100% + 30px) -30px, transparent 0 26px, ${tinta(400, 34)} 26px 28px)`;
      `radial-gradient(340px 300px at 100% 0px, ${tinta(200, 55)}, transparent 70%)`;
    - `backgroundRepeat: "no-repeat"`. O centro fica em px, independente da altura (crítica ui 6).
  - **`ondas`** (Capa):
    - `backgroundColor: BASE`;
    - `backgroundImage: "linear-gradient(var(--cor-primaria-600, #4f46e5), var(--cor-primaria-600, #4f46e5))"`, sem
      `color-mix` (crítica ui 5);
    - `backgroundSize: "100% 196px"`;
    - `backgroundRepeat: "no-repeat"`.

    Com `semCapa`, devolve `{ backgroundColor: BASE }`.
  - `default` devolve `{}`, como hoje.
  - Exporta `ALTURA_CAPA = 196` e `fundoEhCapa(preset: unknown): boolean`, que é `preset === "ondas"`.
- **`ProgressoPassos`:** recebe `sobreCor?: boolean`, com padrão `false` (crítica ui 3).
  - Sem a prop, as classes são idênticas às de hoje.
  - Com ela, o rótulo e o contador ficam em `text-sobre-primaria-600`.
  - A trilha e o preenchimento usam **estilo inline** `backgroundColor: "var(--cor-texto-primaria-600, #ffffff)"`. A
    trilha leva também `opacity-30`. Os dois ficam em elementos separados, para a opacidade não somar.
  - O motivo do estilo inline: o preset só define `sobre-primaria-*` em `textColor` (`preset.js:50-53`), então um
    `bg-sobre-primaria-600` não geraria CSS nenhum (crítica rodada 2, B1). O preset não muda.

### 2. Painel — base

- `package.json`: `@fontsource-variable/inter` e `@fontsource-variable/inter-tight` na versão **5.3.0**.
- `main.tsx`: os imports entram antes do `./index.css`. A ordem dos providers não muda.
- `tailwind.config.ts`: `extend.fontFamily.sans = ["Inter Variable", "Inter", "system-ui", "sans-serif"]`.
- `index.css`:
  - `:root { --raio-sm:10px; --raio-md:14px; --raio-lg:20px; --raio-botao:12px; }`;
  - o bloco de movimento reduzido zera `--deslocamento` e `--deslocamento-y`;
  - o bloco de movimento reduzido e os raios no `:root` são **novos**: o `index.css` de hoje só tem as três diretivas
    (crítica rodada 2, N3);
  - keyframes **locais**, porque o Tailwind só emite um keyframe quando acha a utilidade `animate-*` correspondente.
    Isso vale para `aparece` (crítica painel 12) e para `sobe` (crítica rodada 2, A3):
    - `painel-esmaece` (opacidade 0→1);
    - `painel-sobe` (`translateY(var(--deslocamento-y, 8px))` e opacidade 0 → nada);
    - `painel-toast-entra` (`translateY(16px)` e opacidade 0 → nada);
    - `painel-tempo` (`scaleX(1)` → `scaleX(0)`);
  - utilidades:
    - `.entra-tela { animation: painel-esmaece 160ms ease-out backwards }`;
    - `.cascata-item { animation: painel-sobe 300ms cubic-bezier(.22,1,.36,1) backwards; animation-delay:
      calc(min(var(--i, 0), 6) * 40ms) }`, que lê o `--i` de verdade (crítica painel 3). O `--i` vem por
      `style={{ "--i": n } as CSSProperties}`;
  - o bloco `@media (prefers-reduced-motion: reduce)` zera o deslocamento do `painel-toast-entra` e do `painel-sobe`;
  - `animate-entra-frente`, `animate-entra-tras`, `animate-pulso` e `animate-progresso-lento` aparecem como literais
    completos no fonte. É isso que faz o Tailwind emitir os keyframes deles: nada de montar o nome da classe por
    concatenação.
- **`Esqueleto` nas cargas de tela inteira (C24):**
  - trocam: `AgendaPage.tsx:361,367`, `ClientesPage.tsx:93`, `ConfigPage.tsx:255`, `DisponibilidadePage.tsx:293`,
    `PagamentosPage.tsx:84`, `PersonalizacaoPage.tsx:220`, `ProfissionaisPage.tsx:134`, `PromocoesPage.tsx:172`,
    `ServicosPage.tsx:258`, `AssinaturaPage.tsx:255`, `RecebimentosPage.tsx:114`, `routes.tsx:28-29`,
    `ExigeAssinatura.tsx:25`, `ClienteDetalheSheet.tsx:227` e `AnotacoesCliente.tsx:72,238`;
  - continuam como texto: `ClienteDetalheSheet.tsx:244` (botão), `ReagendarPicker.tsx:192` (`slotVazio`),
    `ConfigPage.tsx:366` (vazio), `HistoricoNome.tsx:21`, `SeletorPlanos.tsx:40`, `TiposSecao.tsx:281`,
    `DisponibilidadePage.tsx:783`, `PromocoesPage.tsx:363`, `PagamentosPage.tsx:180` e `RedefinirSenhaPage.tsx:103`.

  Nenhum spec do painel trava "Carregando" (crítica painel 15).

### 3. Casca

- **`AppLayout`, raiz:** `overflow-x-hidden` passa a `overflow-x-clip`. É o que deixa o `sticky` da Personalização
  funcionar, e o corte horizontal que o comentário pede continua (crítica painel 1).
- **`components/CabecalhoPainel.tsx`:**
  - `const { data: est } = useEstabelecimento(); const { data: perso } = usePersonalizacao();`. A query é a mesma que o
    `TemaPainel` já dispara, então não há requisição nova.
  - Logo: `perso?.logoUrl`, num `<img>` de 34 px com `rounded-forma-sm object-contain`. Sem logo, um quadrado
    `bg-primaria-500 text-sobre-primaria` com `iniciaisDe(est?.nome ?? "")`, sempre preenchido com "P" se ficar vazio.
  - Nome: `est?.nome ?? "Painel"`.
  - Botões: `CircleHelp`, `UserRound` e `LogOut` do lucide em botões `h-10 min-w-10 rounded-full`, com o rótulo
    `hidden sm:inline`.
  - `SeloAssinatura` antes dos botões.
- **`lib/iniciais.ts`:** `iniciaisDe(nome)` tira as iniciais das duas primeiras palavras, em maiúsculas e com acentos
  preservados. O spec cobre os casos.
- **Barra de baixo** (crítica painel 11):
  - O índice ativo segue a mesma regra de prefixo do `algumaAtiva`: a aba fixa cuja `to` casa por prefixo; senão, o
    "Mais", se `maisAtivo`; senão, `null`.
  - Um `useRef` guarda o último índice. Com `null`, a pílula fica `opacity-0` no último índice.
  - O elemento é um `<span aria-hidden className="pointer-events-none absolute left-0 top-2 h-6 flex justify-center
    transition-transform duration-base ease-saida">`, com `style={{ width: \`calc(100% / ${colunas})\`, transform:
    \`translateX(${indice * 100}%)\` }}`. Dentro dele vai a pílula `h-8 w-14 -mt-1 rounded-full bg-primaria-100`.
  - O traço de 2 px sai, e o ativo fica em `text-primaria-700`.
- **Abas de cima** (crítica painel 10): o `nav` ganha `relative`.
  - Os `NavLink` registram `ref` num `Map` por `to`.
  - Um `useLayoutEffect([pathname, abasDesktop.map(a => a.to).join()])` mede `offsetLeft` e `offsetWidth` da aba
    ativa e posiciona o `<span className="absolute bottom-0 left-0 h-0.5 bg-primaria-500 transition-[transform,width]
    duration-base ease-saida">`.
  - Remede em `resize` e em `document.fonts.ready`. Sem aba ativa, o traço fica `opacity-0`.
- **Troca de tela:** `<main key={pathname} className="entra-tela …">`, só com o `pathname`. A limpeza de
  `?dia=&reserva=` não muda o `pathname`, então não remonta (crítica painel 12).
- **Altura para o toast e a barra de salvar** (crítica painel 7):
  - O `AppLayout` mede o `nav` com `getBoundingClientRect().height`. Essa medida já inclui o
    `pb-[env(safe-area-inset-bottom)]`, então nada soma `env` de novo.
  - A medida vai para `--altura-barra-inferior` no root, por `ResizeObserver`, só enquanto o `nav` está visível. Fica
    `0px` a partir de `sm`, e a variável sai no desmonte.
  - A `BarraSalvar` define `--altura-barra-salvar` enquanto está visível.
- **`ToastContext`:**
  - Contêiner: `pointer-events-none fixed inset-x-3 z-[100] flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-full
    sm:max-w-xs`. Cada item mantém o `pointer-events-auto`, para o contêiner largo não bloquear toques na barra de baixo
    (crítica rodada 2, A4). O contêiner leva
    `style={{ bottom: "calc(max(var(--altura-barra-inferior, 0px) + var(--altura-barra-salvar, 0px), 4px) + 0.75rem)"
    }}` e `sm:!bottom-4`. Isso dá 16 px fora da área logada, acima da barra quando logado e acima da barra de salvar.
  - Item: `rounded-xl` e `[animation:painel-toast-entra_360ms_cubic-bezier(.22,1,.36,1)_backwards]`.
  - Saída: o estado `saindo` por id troca o item para `opacity-0 transition-opacity duration-rapida`, e o `filter`
    roda 160 ms depois.
  - Linha de tempo: `<i aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-white/45
    motion-safe:[animation:painel-tempo_3800ms_linear_forwards]">`. O `forwards` aqui é de `scaleX`, num elemento sem
    filhos `fixed`. O item ganha `relative overflow-hidden`.

### 4. Agenda

- **`coresProfissional.ts`:** acrescenta `fundo` (`bg-rose-50` e o resto da paleta, sempre o 50 da mesma cor).
- **`AgendaCalendario.tsx`** (crítica painel 5 e 6):
  - Props novas: `agora?: number | null` (minutos) e `rotuloDia: string`.
  - Moldura: `rounded-forma-lg`, com `role="group"` e `aria-label={\`Agenda de ${rotuloDia}${agora != null ? \`, agora
    ${hm(agora)}\` : ""}\`}`. O `hm(minutos)` é um helper novo (`HH:MM`), no arquivo, ao lado do `rotuloHora` (crítica
    rodada 2, N4).
  - A linha do agora é um componente `LinhaAgora`. Ela é renderizada **dentro de cada trilho `relative` de coluna**
    (`:148`) e da `ColunaVazia` (`:251`), com `top: pct(agora)%`, e só se `inicio <= agora <= fim`. Leva `aria-hidden`.
  - Na régua, a hora atual fica em `text-red-600 font-semibold bg-white`, no mesmo `pct`.
  - Blocos:
    - `bg` do acento (coluna única ⇒ `bg-primaria-50`);
    - `rounded-forma-sm`;
    - `transition-transform duration-instante motion-safe:active:scale-[0.97]`;
    - `passou = agora != null && a.fimMin <= agora`, que leva `saturate-50 opacity-80`, sem sobrepor a Falta
      (`opacity-60`).
  - A animação de troca de dia fica na **moldura externa** (`:97`), fora do scroller.
    - O componente recebe `direcao: 1 | -1 | 0` e `chaveDia`.
    - Um `useLayoutEffect([chaveDia])` tira e põe a classe `animate-entra-frente` ou `animate-entra-tras`, com um
      `void el.offsetWidth` entre as duas.
    - O scroller **não remonta**, então o `scrollLeft` se mantém.
    - A animação da 0047 termina em `transform: none` (`backwards`).
- **`hooks/useAgora.ts`:** `useAgora(timezone)` devolve `agoraNoFuso(timezone)`.
  - Atualiza com um `setTimeout` até o próximo minuto e depois `setInterval` de 60 s, os dois limpos no desmonte.
  - Também atualiza em `visibilitychange`.
- **`AgendaPage.tsx`:**
  - `const { data: config } = useAgendamentoConfig(); const agora = useAgora(config?.timezone);`.
  - Passa `agora={agora?.dia === diaCivil ? agora.minutos : null}`.
  - A direção vem de comparar o `diaCivil` novo com o anterior (`useRef`), por string ISO.
  - Na `diasFaixa`, `hoje: chave === agora?.dia`.
  - O botão Hoje vai para `agora?.dia`, se houver; senão, para o `new Date()` de hoje.
  - `SeletorDia visual="novo"`.
  - Textos do C9.
  - `Esqueleto` com `linhas={1}` e `altura={420}` enquanto `profissionais.isLoading || reservas.isLoading`.

### 5. Detalhe da reserva e reagendar

- **`ReservaDetalheSheet.tsx`:**
  - `arrastavel`.
  - Subtítulo: com `reserva`, `${rotuloDiaCivil(diaCivilDoISO(menorInicio))} · ${horaDoISO(menorInicio)}–
    ${horaDoISO(maiorFim)}`, com o menor e o maior calculados por `Date.parse` sobre os itens (crítica painel 9). Com
    `reserva` nula, o subtítulo é `undefined`.
  - Itens em `rounded-forma-md`.
  - O `ReagendarPicker` fica dentro de `<div className={\`grid transition-[grid-template-rows] duration-base ease-saida
    ${aberto ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}\`}><div className="min-h-0 overflow-hidden">…</div></div>`.
    - O picker monta quando o item abre.
    - Ao fechar, um estado `fechandoItemId` o mantém por 240 ms e depois desmonta. O estado é por item, porque
      `reagendandoItemId` já é um só.
  - As linhas travadas pelo gate (`useEstabelecimento()` e `mensagensDaReserva(reserva, estabelecimento?.nome)`)
    ficam literais.
- **`ReagendarPicker.tsx`** (crítica painel 8):
  - `SeletorHorario visualDia="novo"`, **sem** `agruparPorPeriodo`. O tracejado do ramo novo marcaria a grade inteira
    como indisponível durante o `isPending`, e o pulso nunca apareceria, porque escolher abre a confirmação.
  - Durante o `isPending`, o contêiner do seletor fica com `opacity-60 pointer-events-none`. Os horários continuam
    desabilitados, como hoje.
  - Os `dias` recebem `hoje` de `slotsParaCalendario(resp, agoraNoFuso(resp.timezone)?.dia)`.
- **`lib/slotsParaCalendario.ts`** (painel): recebe o parâmetro opcional `hoje?: string` e marca o `hoje` no dia
  igual. Sem o parâmetro, a saída é a de hoje. A função continua pura (crítica ui 7).
  - Esse arquivo não tem spec hoje (crítica rodada 2, N2). O spec novo cobre a saída com e sem `hoje`.

### 6. Clientes

- **`lib/clientes.ts`:** `pilulasCliente(c): { texto: string; destaque: boolean }[]`.
  - Próximas (destaque) só se > 0. Realizadas sempre. Faltas e anotações só se > 0.
  - O plural segue as regras que o arquivo já tem. O spec cobre os casos.
- **`ClientesPage.tsx`:**
  - Linha com círculo de 42 px (`bg-primaria-100 text-primaria-700`) e as pílulas.
  - Busca `h-11` com o ícone.
  - Esqueleto: `<Esqueleto linhas={5} altura={86} />`.
  - Cascata só na primeira carga: um `useRef(false)` vira `true` depois que a primeira lista aparece, e os `<li>` só
    levam `cascata-item` com `--i` enquanto ele é `false` (crítica painel 3).
- **`ClienteDetalheSheet.tsx`:**
  - `arrastavel`.
  - `Contador` com `<NumeroRolante valor={mostrar ? String(valor) : String(valor).replace(/\d/g, "0")} />`. O `mostrar`
    é por abertura: vira `false` quando `aberto` vira `true` e, num `requestAnimationFrame`, `true`. Assim, mesmo
    formato e animação a cada abertura, e o valor do resumo aparece desde o início (crítica painel 2).
  - As reservas viram cartões `rounded-forma-md`.
  - "Carregando reservas…" vira `Esqueleto`.
- **`AnotacoesCliente.tsx`:** as notas ganham `border-l-[3px] border-amber-300 pl-2.5`, e as cargas viram
  `Esqueleto`.

### 7. Personalização e confirmar

- **`PersonalizacaoPage.tsx`:**
  - Grid `grid-cols-1 lg:grid-cols-[minmax(0,1fr)_20rem]`. A prévia vem primeiro no DOM, com `lg:order-2 lg:sticky
    lg:top-4 lg:self-start` (crítica painel 1).
  - A prévia tem altura `h-60 lg:h-[28rem]`, `overflow-hidden`, e leva `varsDaCor(cor, formaSel)` como hoje.
  - O cabeçalho da prévia é corrigido para o real: nome em `text-gray-900`, e o comentário aponta para o
    `CabecalhoMarca` do agendar (crítica ui 15). Com `fundoEhCapa(presetSel)`, a prévia usa a mesma marcação sobre a
    faixa.
  - Miniaturas de fundo (crítica painel 14): botões de `aspect-[3/4]` com `overflow-hidden`. Dentro, uma caixa de 360×480
    px com `fundoPreset(p)` e um esboço de cabeçalho e de dois cartões, com `transform: scale(<largura>/360)` e
    `origin-top-left`, sob as vars da cor do formulário.
  - Miniaturas de forma: um canto desenhado com `varsDaForma(f)`, como hoje, em botões maiores. Os dois tipos de botão
    têm `aria-pressed`.
  - `PRESET_NOME` passa a `aurea "Limpo (padrão)"`, `bolhas "Malha com grão"`, `grade "Arcos"` e `ondas "Capa"`.
  - O selo leva `motion-safe:animate-pulso`.
  - `const salvarPeloAtalho = handleSubmit(onSubmit)` serve ao formulário e à barra (crítica painel 13).
- **`components/BarraSalvar.tsx`:**
  - Props: `visivel`, `onSalvar` e `desabilitado`.
  - Classes: `fixed inset-x-3 z-30 sm:hidden`, com `style={{ bottom: "calc(var(--altura-barra-inferior, 0px) +
    0.75rem)" }}`. Fica abaixo das folhas e diálogos (`z-50`) e da barra de baixo (`z-40`), mas acima do conteúdo.
  - Animação: `translate-y-[150%] opacity-0` ↔ `translate-y-0 opacity-100`, com `transition duration-lenta ease-saida`.
    Quando invisível, leva `inert`.
  - Esconde com `useTecladoAberto()` (`hooks/`), que copia a regra do `BarraCarrinho` do agendar.
  - Enquanto visível, define `--altura-barra-salvar` (a altura dela mais 8 px) no root e remove ao esconder.
  - Visível quando `isDirty && !pendente && !teclado`. A página ganha `pb-24 sm:pb-0` nesse estado.
- **`ConfirmarAlteracoesModal.tsx`:** as linhas levam `cascata-item` com `--i`. O "Confirmar e salvar" ganha um
  `<i className="absolute inset-x-0 bottom-0 h-0.5 … animate-progresso-lento">` enquanto `salvando`, e o botão fica
  `relative overflow-hidden`.

### 8. Agendar

- **`TemaTenant`** recebe a prop `fluxo?: boolean` e usa `fundoPreset(perso.iconePreset, { semCapa: !fluxo })`. O
  `App.tsx` passa `fluxo` só na rota `/:tenantSlug`.
  - O `pagamento.gate.spec.ts:22-27` continua valendo: a rota segue dentro de `<TemaTenant>`.
  - O `fluxo.gate.spec.ts:44-49` também: `varsDaForma(forma)` intacto.
- **`components/fluxo/CabecalhoMarca.tsx`** (novo; extraído de `AgendarPage.tsx:656-688`):
  - Props: `capa`, `logoUrl`, `nome`, `olho`, `entrar` (nó), `progresso` (nó) e `children` (o bloco da sessão, só sem
    Capa; crítica rodada 2, A1). É só apresentação.
  - Sem `capa`, a marcação é a de hoje: o `<header>` com `${CARTAO}` e os `children` dentro, no fim.
  - Com `capa`:
    - o `<header>` fica sem fundo (`px-1 pt-1 pb-3 flex flex-col gap-3`) e não recebe `children`;
    - o logo vai num `bg-white p-1 rounded-forma-md`;
    - o olho e o nome usam `text-sobre-primaria-600`, sem acrescentar classes por cima de outras (crítica ui 16);
    - o progresso vai com `sobreCor`.
  - O "Entrar" vem pronto do consumidor. Na Capa, ele usa a constante nova `BOTAO_TEXTO_IOS_CAPA` (em `VoltarIOS.tsx`),
    com as mesmas classes de `BOTAO_TEXTO_IOS` e a cor trocada por `text-sobre-primaria-600`. Assim nunca há duas cores
    na mesma classe (crítica rodada 2, A5).
  - O spec jsdom cobre:
    - sem `capa`: a marcação congelada de hoje, com os `children` dentro do header;
    - com `capa`: sem `bg-white` no header, com as classes sobre a cor e sem os `children`;
    - a `BOTAO_TEXTO_IOS_CAPA` sem `text-primaria-`.
- **`AgendarPage.tsx`:**
  - `const capa = fundoEhCapa(perso.iconePreset)`.
  - O bloco da sessão (`:689-716`) vira **uma** constante JSX local (`blocoSessao`), escrita **uma vez** no
    `AgendarPage.tsx`:
    - sem Capa, vai como `children` do `CabecalhoMarca`, com as classes de hoje;
    - na Capa, vai dentro de `<section className={CARTAO}>`, logo depois do cabeçalho.
  - As classes do bloco que só fazem sentido no fim do cartão do cabeçalho (`border-t border-gray-100 pt-3` no
    contêiner; `-mx-4 -mb-4 rounded-b-forma-lg border-t` no link) mudam por condicional.
  - Com isso, o `/minhas-reservas` aparece uma vez só (`minhasReservas.gate.spec.ts:41`), e as expressões travadas em
    `:34-37,45` continuam literais no `AgendarPage.tsx`.
  - Altura: o cabeçalho na Capa tem logo de 44, mais 12, mais o progresso (~30), mais os paddings. Fica em ~110–130 px,
    abaixo dos 196. O teste manual confere com nome de duas linhas.
- **`lib/slotsParaCalendario.ts`** (agendar) recebe `hoje?: string`, e o `AgendarPage` passa
  `agoraNoFuso(slots.data.timezone)?.dia` no mesmo `useMemo`. Uma aba aberta depois da meia-noite fica com o `hoje`
  velho até a próxima consulta, o que é aceito. O `SeletorHorario` ganha `visualDia="novo"`.
- **R7 (salto da Capa), decidido** (crítica rodada 2, A2):
  - Hoje nada espera a personalização: `perso = data ?? PERSONALIZACAO_PADRAO` (`TemaTenant.tsx:58`), e a página
    renderiza na hora.
  - Para não nascer em cartão e pular para a faixa, o `AgendarPage` passa a ler o estado da mesma query
    (`usePersonalizacao(tenantSlug)`, a mesma chave de cache do `TemaTenant`, sem requisição nova).
  - Enquanto ela está `isPending`, o lugar do cabeçalho mostra um `Esqueleto` de altura fixa, a mesma do cabeçalho em
    cartão.
  - O resto da página não espera.
  - O spec do `CabecalhoMarca` não cobre isso. O teste manual confere, com a rede lenta.

## Mudanças no contrato (@aurea/contracts)

Nenhum schema muda. Entra só o utilitário puro `agoraNoFuso`, com spec. O `IconePreset` continua
`["aurea","ondas","grade","bolhas"]`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma consulta ou rota nova. As leituras privadas já existem e resolvem o tenant pela sessão. A Personalização reaproveita a query do `TemaPainel`. | `apps/api/src/core/tenants/routes.ts:27`; `apps/api/src/modules/agendamento/routes.ts:134-138` (router com `withTenant`), `:339` (`/config`), `:422` (`/personalizacao`); `TemaPainel.tsx:13`; `ReagendarPicker.tsx:56` (a config já é lida por todos os papéis) |
| Entitlement | Nenhum recurso novo de módulo. A `config` e a `personalizacao` seguem atrás do `ensureEntitlement("agendamento")`. A agenda só é alcançável com o módulo liberado (abas e `ExigeAssinatura`). O comportamento com o módulo bloqueado não muda (R6). | `routes.ts:134-138`; `AppLayout.tsx:120-124`; `routes.tsx:159` |
| Superfície pública endurecida | Na pública, só muda o CSS desenhado a partir de uma chave de enum. O `switch` compara com literais e o `default` devolve `{}`, então nenhum valor da api é interpolado. As cores vêm de `var(--cor-primaria-N)`, da rampa validada por `CorHex`. O grão é um `data:` constante. Rotas, rate-limit e respostas não mudam. | `packages/ui/src/fundo.ts`; `apps/api/src/modules/agendamento/services/selects.ts:184` (cast, usado só em comparação); `TemaTenant.tsx:98`; `contracts …/index.ts:871` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O nome do estabelecimento fica disponível a todos os papéis, também com o módulo bloqueado | ✅ | `core/tenants/routes.ts:27`; `contracts/src/core/estabelecimento.ts:27-30` |
| O logo fica disponível a todos os papéis com o módulo liberado, e sem requisição nova | ✅ | `routes.ts:422`, sem `ensurePapel`; a query já é feita pelo `TemaPainel.tsx:13` |
| Com o módulo bloqueado, o cabeçalho mostra as iniciais | ⚠️ parcial | A query responde 402 e o interceptor manda para `/assinatura` (`lib/api.ts:126-132`). Isso já acontece hoje e está fora do escopo (R6). Na `/assinatura`, aparecem as iniciais. |
| O fuso do estabelecimento está disponível a todos os papéis | ✅ | `routes.ts:339-344`; `useAgendamentoConfig.ts:5-7`; já usado em `ReagendarPicker.tsx:56` |
| A resposta de slots traz o fuso | ✅ | `ConsultarSlotsResponse.timezone` (`contracts …/index.ts:559-562`) |
| `Esqueleto`, `NumeroRolante`, `animate-entra-*`, `sobe`, `pulso` e `progresso-lento` existem | ✅ | `packages/ui/src/index.ts:12-14`; `preset.js:84-134` |
| O `NumeroRolante` anima de "00" para "12", mas não de "0" para "12" | ✅ (por isso os zeros do mesmo tamanho) | `numero-rolante.tsx:12,17` (`key={formato}`) |
| A animação `sobe` não lê `--i` | ✅ (por isso a `.cascata-item` local) | `preset.js` (sem atraso) |
| `BottomSheet.arrastavel` existe e é opcional | ✅ | `bottom-sheet.tsx:21,34` |
| `sticky` funciona dentro da casca | ❌ hoje → ✅ com `overflow-x-clip` | `AppLayout.tsx:133`; Tailwind 3.4 tem `overflow-x-clip` |
| `TemaTenant` envolve cada rota separadamente, e dá para passar `fluxo` só no fluxo | ✅ | `apps/agendar/src/App.tsx:20-51` |
| Os gates do painel e do agendar continuam satisfeitos | ✅ | `visual.gate.spec.ts:113` (só a rampa `primaria`); `estabelecimento.gate.spec.ts:44-51`; `minhasReservas.gate.spec.ts:34-35,45`; `reservaToken.gate.spec.ts:81` (`ReservaTokenPage`, que não muda) |
| Não há CSP no agendar dentro do repositório | ✅ (R8 para o hosting) | `apps/agendar/index.html`; só a api usa `helmet` (`apps/api/src/app.ts:41`) |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/index.ts` (`agoraNoFuso`) e os casos no `fuso.spec.ts` que já existe.

### ui
- `seletor-dia.tsx`, `seletor-horario.tsx`, `fundo.ts`, `progresso-passos.tsx`.
- Specs novos: `seletor-dia.spec.tsx` e `fundo.spec.ts`. Acrescentar o caso `sobreCor` ao `fundacao-visual.spec.tsx`.

### painel
- `package.json`, `main.tsx`, `tailwind.config.ts`, `index.css`.
- Criar:
  - `components/CabecalhoPainel.tsx`;
  - `components/BarraSalvar.tsx`;
  - `hooks/useAgora.ts`;
  - `hooks/useTecladoAberto.ts`;
  - `lib/iniciais.ts`, com spec.
- Alterar:
  - `components/AppLayout.tsx`, `contexts/ToastContext.tsx`;
  - `pages/agendamento/AgendaPage.tsx`, `components/AgendaCalendario.tsx`, `lib/coresProfissional.ts`;
  - `components/ReservaDetalheSheet.tsx`, `components/ReagendarPicker.tsx`, `lib/slotsParaCalendario.ts` (com spec);
  - `pages/agendamento/ClientesPage.tsx`, `lib/clientes.ts` (com spec);
  - `components/ClienteDetalheSheet.tsx`, `components/AnotacoesCliente.tsx`;
  - `pages/agendamento/PersonalizacaoPage.tsx`, `components/ConfirmarAlteracoesModal.tsx`;
  - as telas listadas no §2, só na carga.

### agendar
- `App.tsx` (`fluxo`), `components/TemaTenant.tsx` e `components/VoltarIOS.tsx` (`BOTAO_TEXTO_IOS_CAPA`).
- `components/fluxo/CabecalhoMarca.tsx`, com spec.
- `pages/AgendarPage.tsx`.
- `lib/slotsParaCalendario.ts`, com spec.

### api / config
- Nada.

## Ordem de execução

1. contracts (`agoraNoFuso`), depois rebuild.
2. ui (SeletorDia, SeletorHorario, fundo, ProgressoPassos, com specs), depois rebuild.
3. Painel, base: fontes, css e casca, toast.
4. Agenda.
5. Reserva e reagendar.
6. Clientes.
7. Personalização e confirmar.
8. Demais telas.
9. Agendar: TemaTenant, CabecalhoMarca e dias.

Cada bloco termina com o typecheck e os testes do pacote verdes.

## Riscos / rollback

- Tudo é front e CSS, mais um utilitário puro, sem migração e sem contrato de API. O rollback é reverter a branch.
- Gates a manter verdes:
  - painel: `visual.gate.spec.ts`, `estabelecimento.gate.spec.ts:44-51` e `sessao.gate.spec.ts:155-164`;
  - agendar: `fluxo.gate.spec.ts`, `pagamento.gate.spec.ts`, `reservaToken.gate.spec.ts`, `minhasReservas.gate.spec.ts`
    e `submissoes`.
- Um `backgroundImage` com caractere inválido descarta a declaração inteira em silêncio. O `fundo.spec` confere a forma
  do `data:` (aspas simples, nenhum `#` cru), e o teste manual confere os quatro fundos no navegador.
- Depois de mudar o ui e o contracts, rebuildar os dois e reiniciar o `pnpm dev`, por causa do `dist` velho e do cache
  do Tailwind.
