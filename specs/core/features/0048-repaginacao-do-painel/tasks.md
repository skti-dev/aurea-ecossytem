# Tarefas — [0048] Repaginação do painel e fundos novos da página pública

> **Primeira tarefa:** criar a branch `feat/0048-repaginacao-do-painel`.
> - Não existe `sprint-NN`: as `feat/*` saem de `staging`.
> - Esta branch sai da `feat/0047-fundacao-visual-do-agendar`, que ainda não foi mergeada (R1).
>
> **Regras dos blocos:** cada bloco termina com o typecheck e os testes do pacote verdes. Commits pequenos, em
> Conventional Commits PT-BR.
>
> **Sem tarefa de api:** nenhuma rota muda. As invariantes valem pelas leituras que já existem (tabela do plano).

## contracts (@aurea/contracts)
- [x] T1 — Criar `agoraNoFuso(timezone, agora?)` no `modules/agendamento/index.ts`, ao lado do `fusoValido`, e
  exportar.
  - Aceite: os casos novos entram no `fuso.spec.ts` que já existe e cobrem:
    - `America/Sao_Paulo` e `Asia/Tokyo` num instante fixo;
    - a virada de dia entre fusos;
    - 00:05 e 23:59;
    - `"Lua/Base"`, `""`, `undefined` e `123` ⇒ `null`;
    - `minutos` sempre em `[0, 1439]`.
- [x] T2 — Rebuild do `@aurea/contracts`.

## ui (@aurea/ui)
- [x] T3 — `SeletorDia`: campo `hoje?` e prop `visual`.
  - Antes de editar, congelar em `seletor-dia.spec.tsx` as strings de hoje (`cn(<literais de :131-161>)`).
  - Aceite, sem a prop:
    - o `className` de escolhido, marcado e comum é **idêntico** ao congelado;
    - o `hoje` é ignorado.
  - Aceite, com `visual="novo"`:
    - o escolhido tem `bg-gray-900`;
    - o hoje tem `border-primaria-300` e o texto "hoje";
    - o hoje escolhido tem o rótulo `text-white/80`;
    - o marcado tem o ponto `bg-primaria-500`, e o marcado escolhido tem o ponto `bg-white`;
    - a transição inclui `transform`.
  - Aceite, nos dois visuais: o `aria-selected` está presente.
- [x] T4 — `SeletorHorario` repassa `visualDia`.
  - Aceite: com o padrão, o `SeletorDia` recebe `"atual"`.
- [x] T5 — `fundo.ts`: Malha com grão, Arcos, Capa, `fundoPreset(preset, { semCapa })`, `ALTURA_CAPA` e
  `fundoEhCapa`.
  - Aceite: `fundo.spec.ts` cobre:
    - as três chaves desenham, e `aurea` ou uma string arbitrária ⇒ `{}`;
    - `fundoEhCapa` é `true` só para `"ondas"` e `false` para string arbitrária, `undefined` e número;
    - `ondas` tem `backgroundRepeat: "no-repeat"`, a `backgroundSize` com `196px` e nenhum `color-mix`;
    - `ondas` com `semCapa` ⇒ só a `backgroundColor`;
    - o único `url(` é `data:image/svg+xml,`, sem `"` nem `#` cru depois da vírgula;
    - nenhuma posição de gradiente usa `%` no eixo vertical.
- [x] T6 — `ProgressoPassos` com `sobreCor`.
  - Aceite (em `fundacao-visual.spec.tsx`):
    - sem a prop, as classes são idênticas às de hoje (congeladas antes);
    - com a prop, o rótulo e o contador ficam em `text-sobre-primaria-600`, e não há `text-gray-*`;
    - com a prop, a trilha e o preenchimento têm `style.backgroundColor` igual a
      `var(--cor-texto-primaria-600, #ffffff)`, e a trilha tem `opacity-30`;
    - nenhum `bg-sobre-primaria` no fonte: essa classe não gera CSS.
- [x] T7 — Rebuild do `@aurea/ui`; `pnpm --filter @aurea/ui test` e o typecheck verdes.

## painel — base e casca
- [x] T8 — Fontes: os dois `@fontsource-variable` 5.3.0, os imports no `main.tsx` e a `sans` no `tailwind.config.ts`.
  - Aceite:
    - `sessao.gate.spec.ts` verde;
    - o build tem os `woff2` na própria origem.
- [x] T9 — `index.css`, criando do zero:
  - os raios de Suave, com o botão de 12 px;
  - o bloco de movimento reduzido;
  - os keyframes locais `painel-esmaece`, `painel-sobe`, `painel-toast-entra` e `painel-tempo`;
  - as utilidades `.entra-tela` e `.cascata-item`.
  - Aceite:
    - C2 e C3;
    - a `.cascata-item` usa o `painel-sobe` e aplica o `animation-delay` pelo `--i`;
    - nenhum keyframe do preset é referenciado só pelo CSS local.
- [x] T10 — `lib/iniciais.ts`.
  - Aceite: o spec cobre:
    - nome composto;
    - uma palavra;
    - espaços extras;
    - vazio ⇒ `""`;
    - acentos.
- [x] T11 — `CabecalhoPainel` no `AppLayout` e a raiz com `overflow-x-clip`.
  - Aceite:
    - C4;
    - nenhuma requisição nova (a mesma query key `["agendamento","personalizacao"]`);
    - `estabelecimento.gate.spec.ts` verde.
  - Invariante: isolamento, porque a leitura é pela sessão.
- [x] T12 — A pílula da barra de baixo, com a regra de prefixo e o último índice guardado, e o traço das abas de cima,
  com o `nav` `relative` e remedição quando a lista muda.
  - Aceite:
    - C5 e C6;
    - `abasMobile.spec.ts` verde;
    - em `/conta`, a pílula some sem pular.
- [x] T13 — A troca de tela com `.entra-tela` e `key={pathname}`.
  - Aceite:
    - C7;
    - o link do e-mail (`?dia=&reserva=`) abre o detalhe uma vez só.
- [x] T14 — `--altura-barra-inferior` medida por `getBoundingClientRect` e o `ToastContext` novo.
  - Aceite:
    - C8;
    - no login, o toast fica a 16 px do fundo;
    - no celular logado, fica 12 px acima da barra, sem somar `env` duas vezes;
    - com a barra de salvar visível, fica acima dela;
    - o contêiner tem `pointer-events-none`, e cada item tem `pointer-events-auto`;
    - continuam: 3,8 s, o clique, `role="status"` e as cores.

## painel — agenda e reserva
- [x] T15 — `coresProfissional` ganha `fundo`. `AgendaCalendario` ganha:
  - a linha dentro de cada trilho e da `ColunaVazia`;
  - a hora na régua;
  - o `aria-label`;
  - o `passou`;
  - a animação na moldura sem remontar o scroller.

  Aceite:
  - C11–C13 e C25;
  - sem `agora`, nem linha nem apagado;
  - `agora` fora do eixo ⇒ sem linha;
  - o `scrollLeft` das colunas é mantido na troca de dia;
  - o `title` e os selos não mudam.
- [x] T16 — `hooks/useAgora` e a `AgendaPage` (fuso da config, `hoje` na faixa, botão Hoje no fuso, `visual="novo"`,
  textos e `Esqueleto`).
  - Aceite:
    - C9, C10, C12 e C13;
    - os timers são limpos no desmonte;
    - sem config, o botão Hoje continua indo para o dia do aparelho.
  - Invariante: entitlement, porque a config está atrás do router do módulo.
- [x] T17 — `ReservaDetalheSheet` com:
  - `arrastavel`;
  - o subtítulo do menor início ao maior fim;
  - os cartões;
  - o picker em `grid-rows`, montado só enquanto o item está aberto, mais 240 ms.

  Também: `ReagendarPicker` com `visualDia="novo"`, sem `agruparPorPeriodo` e com a grade esmaecida no `isPending`; e
  `slotsParaCalendario(resp, hoje?)` no painel.

  Aceite:
  - C14;
  - `estabelecimento.gate.spec.ts:44-51` verde;
  - criar o spec do `slotsParaCalendario` do painel, que hoje não existe: a saída sem `hoje` (a de hoje) e com `hoje`.

## painel — clientes
- [x] T18 — `pilulasCliente` (com spec de plural), a linha com o círculo e as pílulas, a busca com 44 px, o `Esqueleto`
  e a cascata só na primeira carga.
  - Aceite:
    - C15;
    - os textos de vazio, de erro e da paginação não mudam.
- [x] T19 — `ClienteDetalheSheet`: `arrastavel`, o `NumeroRolante` com zeros do mesmo tamanho a cada abertura, os
  cartões e o `Esqueleto`. `AnotacoesCliente`: o traço âmbar e o `Esqueleto`.
  - Aceite:
    - C16;
    - o valor do resumo aparece desde o primeiro quadro;
    - as ações de dono não mudam.

## painel — Personalização
- [x] T20 — `PersonalizacaoPage`:
  - a prévia primeiro, com `lg:sticky lg:self-start`;
  - o cabeçalho da prévia corrigido e na Capa;
  - as miniaturas de fundo em escala real reduzida e as de forma;
  - os nomes novos no `PRESET_NOME` e no diff;
  - o selo com mola;
  - o `salvarPeloAtalho`.

  Aceite: C17–C19 e C22 (nomes); no computador, a prévia gruda ao rolar.
- [x] T21 — `BarraSalvar` e `useTecladoAberto`.
  - Aceite (C20):
    - mesmo `handleSubmit(onSubmit)`;
    - sem diff, o toast "Nenhuma alteração para salvar." aparece acima da barra;
    - escondida com o modal aberto, com o teclado aberto e a partir de `sm`;
    - `z-30`.
- [x] T22 — `ConfirmarAlteracoesModal` com a `.cascata-item` e o progresso no botão.
  - Aceite: C21; props e textos iguais.

## painel — demais telas
- [x] T23 — Os "Carregando…" de carga de tela inteira da lista do plano (§2) viram `Esqueleto`.
  - Aceite: C24; as exceções listadas continuam como texto.
- [x] T24 — Gates e testes do painel verdes: `visual.gate`, `estabelecimento.gate`, `sessao.gate` e
  `pnpm --filter @aurea/painel test`. Typecheck verde.

## agendar
- [x] T25 — `TemaTenant` com a prop `fluxo` e o `App.tsx` passando `fluxo` só na rota `/:tenantSlug`.
  - Aceite:
    - com `ondas`, Minhas reservas, a reserva e o retorno do pagamento ficam com a base lisa;
    - `pagamento.gate` e `fluxo.gate` verdes.
  - Invariante: superfície, porque nenhum dado da api vai para o CSS.
- [x] T26 — `CabecalhoMarca`, com a prop `children`, e a constante `BOTAO_TEXTO_IOS_CAPA` em `VoltarIOS.tsx`.
  - O spec do `CabecalhoMarca` cobre:
    - sem `capa`: a marcação congelada de hoje, com os `children` dentro do header;
    - com `capa`: as classes sobre a cor, sem `bg-white` no header e sem os `children`;
    - a constante sem `text-primaria-`.
- [x] T27 — `AgendarPage`:
  - o cabeçalho usa o `CabecalhoMarca`;
  - o bloco da sessão vira **uma** constante JSX, posta como `children` sem Capa e num `<section>` com `CARTAO` na
    Capa, com as classes do fim do cartão por condicional;
  - o esqueleto de altura fixa no lugar do cabeçalho enquanto a personalização está `isPending` (R7);
  - `visualDia="novo"`.

  Também: o `slotsParaCalendario(resp, hoje?)` do agendar, com os casos novos no spec que já existe.

  Aceite:
  - C10 e C23;
  - o `/minhas-reservas` aparece uma vez só no `AgendarPage.tsx`;
  - os gates `minhasReservas`, `reservaToken`, `pagamento`, `fluxo` e `submissoes` verdes.

## docs
- [x] T28 — `specs/system/roadmap.md`:
  - marcar o #224 e o #226;
  - abrir o item do R6 (o redirecionamento ao paywall pela query da casca com o módulo bloqueado), conferindo antes a
    numeração das branches abertas;
  - anotar o R8 (CSP do hosting) no `specs/system/deploy.md`.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, ui, painel e agendar.
- [x] Testes verdes: `@aurea/contracts`, `@aurea/ui`, `@aurea/painel`, `@aurea/agendar` e `@aurea/api` (este não muda).
- [x] Build do painel e do agendar (e do admin, que só herda o `Button`).
- [x] Fluxo manual pelo Augusto, no celular e no computador:
  - agenda hoje com atendimentos passados;
  - troca de dia com rolagem horizontal;
  - detalhe da reserva e reagendar;
  - clientes e o detalhe do cliente;
  - Personalização com a barra de salvar e o teclado;
  - a prévia grudando no computador;
  - os quatro fundos no agendar (fluxo e Minhas reservas), com uma cor clara (mostarda), o branco e o padrão;
  - a sessão aberta na Capa;
  - o movimento reduzido ligado.
- [x] Reiniciar o `pnpm dev` depois dos rebuilds.
