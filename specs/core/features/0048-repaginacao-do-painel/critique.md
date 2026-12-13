# Crítica — [0048] Repaginação do painel e fundos novos

**Veredito final: GO com ajustes (já incorporados). Confiança: média-alta.**

Foram duas rodadas, com leitores adversariais independentes: um no painel e outro no `@aurea/ui` e no agendar. Os dois
tinham o mandato de falsificar o plano. As 3 invariantes estão no `invariantes-guard.md`, com GO.

## Rodada 1 — NO-GO

### Bloqueantes

| # | Achado | Evidência | Correção no plano |
|---|---|---|---|
| ui 1 | A Capa vazaria para as páginas com texto direto sobre o fundo. Em Minhas reservas e na página da reserva, `VoltarIOS` e o `h1` ficariam invisíveis sobre a faixa. | `TemaTenant.tsx:98`; `MinhasReservasPage.tsx:128-144`; `ReservaTokenPage.tsx:145-161` | `TemaTenant` com a prop `fluxo` e `fundoPreset(preset, { semCapa })`. A Capa existe só no fluxo (C23, D2). |
| ui 2 | Com sessão, o cabeçalho (com "Você entrou como", Sair e Minhas reservas) passaria dos 196 px da faixa. Além disso, as margens negativas do link vazariam. | `AgendarPage.tsx:690-716` | Na Capa, o bloco da sessão vai para um cartão próprio, abaixo da faixa. |
| painel 1 | O `sticky` da prévia não funcionaria: o `overflow-x-hidden` da raiz vira contêiner de rolagem. | `AppLayout.tsx:133` | `overflow-x-clip` e `lg:self-start` (C17). |

### Ajustes incorporados

- **Capa:**
  - faixa sólida no 600 com a cor de texto calculada para o 600 (AA), sem o brilho e sem `color-mix`
    (ui 4, ui 5; D3);
  - `no-repeat` (ui 5).
- **Arcos:** o centro passa a ser ancorado em px (ui 6).
- **`ProgressoPassos.sobreCor`:** pinta também o rótulo e o contador (ui 3).
- **`slotsParaCalendario(resp, hoje?)`:** continua puro (ui 7).
- **`agoraNoFuso`:** vai para contracts, com o `% 24` e os casos de meia-noite (ui 8).
- **`SeletorDia` novo:**
  - `min-h` no lugar da altura fixa;
  - o hoje escolhido legível;
  - transição com `transform` (ui 9).
- **Hoje coerente:** o hoje da faixa e o botão Hoje usam o mesmo fuso (ui 11).
- **`fundo.spec`:** confere a forma do `data:` e trata string arbitrária (ui 12, ui 13).
- **Prévia:** corrigida (o nome em `text-gray-900`, o comentário) (ui 15).
- **Classes:** escolhidas por condicional, sem empilhar cores (ui 16).
- **`NumeroRolante`:** começa com zeros do mesmo tamanho, sem esconder o resumo (painel 2).
- **Cascata:**
  - utilidade local que lê o `--i`;
  - só na primeira carga (painel 3).
- **R6:** o redirecionamento ao paywall que o `TemaPainel` já provoca vira um risco registrado (painel 4).
- **Linha do agora:**
  - fica em cada trilho;
  - some fora do eixo;
  - a grade ganha `aria-label` (painel 5).
- **Troca de dia:**
  - a animação vai na moldura;
  - o `scrollLeft` se mantém (painel 6).
- **Toast:**
  - a altura da barra é medida por `getBoundingClientRect`, sem somar `env` duas vezes;
  - fica a 16 px fora da área logada (painel 7).
- **Reagendar:**
  - sem `agruparPorPeriodo`;
  - a grade esmaece no `isPending` (painel 8).
- **Subtítulo:**
  - vai do menor início ao maior fim;
  - usa o formato do `rotuloDiaCivil` (painel 9).
- **Abas de cima:**
  - o `nav` fica `relative`;
  - o traço é remedido quando a lista muda (painel 10).
- **Pílula:**
  - a regra de prefixo vem do `algumaAtiva`;
  - o último índice é guardado (painel 11).
- **Keyframes:** são locais (painel 12).
- **Barra de salvar e toast:**
  - empilhados;
  - a barra fica em `z-30` (painel 13).
- **Miniaturas:** são a página em tamanho real, reduzida por escala (painel 14).

## Rodada 2 — GO com ajustes

As correções da rodada 1 foram conferidas no código:

- **`fluxo`/`semCapa`:** nenhum gate lê a marcação da rota (`fluxo.gate.spec.ts:45-48`; `pagamento.gate.spec.ts:22-27`).
- **Contraste:**
  - branco sobre o `#4f46e5` de fallback dá 6,3:1;
  - na rampa do branco, o 600 é `#1F1F1F`, com texto branco.
- **`overflow-x-clip`:** existe no Tailwind 3.4.13.
- **`sm:!bottom-4`:** vence o `bottom` inline.
- **`lib ES2022`:** existe no contracts.

Achados novos:

| # | Gravidade | Achado | Correção |
|---|---|---|---|
| B1 | bloqueante | `bg-sobre-primaria-600` não existe: o preset só define `textColor`. A barra de progresso ficaria invisível na Capa. | Estilo inline com `var(--cor-texto-primaria-600, #ffffff)`. O T6 testa o estilo e a ausência da classe. O preset não muda. |
| A1 | ajuste | O `CabecalhoMarca` não tinha lugar para o bloco da sessão. Escrever o bloco duas vezes quebraria o `minhasReservas.gate.spec.ts:41` (uma ocorrência de `/minhas-reservas`). | Prop `children` e **uma** constante JSX no `AgendarPage.tsx`, posta em lugares diferentes conforme a Capa. |
| A2 | ajuste | A mitigação do R7 não fazia nada: nada espera a personalização. | Esqueleto de altura fixa no lugar do cabeçalho enquanto a mesma query está `isPending`. |
| A3 | ajuste | A `.cascata-item` dependia de o Tailwind emitir `@keyframes sobe`, que nada usa. | Keyframe local `painel-sobe`. Os `animate-*` aparecem como literais completos. |
| A4 | ajuste | O contêiner do toast perderia o `pointer-events-none`. | Mantido. |
| A5 | ajuste | O "Entrar" com `text-primaria-600` ficaria invisível sobre a faixa no 600. | Constante `BOTAO_TEXTO_IOS_CAPA`, testada. |
| N1–N7 | nota | `agoraNoFuso` no `index.ts` (sem import circular); o spec do `slotsParaCalendario` do painel é novo; o `index.css` nasce do zero; o helper `hm()`; o `AgendamentoIndisponivel` com cache; o `backgroundColor` do Arcos; a prévia com Capa no celular. | Registradas no plano e nas tarefas. |

## Dimensões

- **Produto:** resolve o que a spec lista e o que o laboratório aprovou. Nada é inventado. As duas mudanças de
  comportamento (C12 e C20) estão marcadas para o gate (D1).
- **Direção cross-app:** fica `contracts` (utilitário puro) → `ui` → `painel`/`agendar`. Não há api.
- **Invariantes:** GO nas três (`invariantes-guard.md`).
- **Padrões:**
  - ações à direita, toasts e o modal de diff continuam;
  - a linguagem é leiga;
  - os componentes compartilhados mudam só por prop opcional com padrão igual ao de hoje (D2 da 0047), e os testes
    congelam as classes de hoje.
- **Tarefas ↔ plano:** a cobertura é completa (T1–T28). Toda tarefa tem aceite.
- **Riscos e rollback:** é só front, sem migração. Os riscos que ficam são R1 (branch empilhada sobre a 0047), R2
  (botões de 12 px no painel inteiro), R6 (já existe), R7 (esqueleto do cabeçalho) e R8 (CSP do hosting).
