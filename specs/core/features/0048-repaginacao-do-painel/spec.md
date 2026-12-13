# [0048] Repaginação do painel e fundos novos da página pública

- Status: concluída (aprovada em 2026-11-16 com D1–D4 como recomendados; validada no browser pelo Augusto e mergeada em `staging` em 2026-11-17)
- Tipo: melhoria. É a rodada 2 da repaginação de UX/UI do Aurea (#224) e fecha também o #226.
- Eixo: core. Abrange o design system em `packages/ui`, a casca do `apps/painel` e um utilitário de fuso em
  `@aurea/contracts`. Muda também o desenho dos fundos da Personalização do módulo agendamento, só no visual: as chaves
  do contrato continuam as mesmas.
- Apps afetados: [ ] api  [x] painel  [x] agendar (fundos, cabeçalho na Capa, faixa de dias)  [x] contracts (só um
  utilitário puro, sem schema)  [x] ui  [ ] config

- Origem: o #224 do `specs/system/roadmap.md`, seção BH. Os wireframes, o movimento e as decisões foram validados
  **antes** no [Laboratório do Painel](https://claude.ai/artifact/LBEwEUffDsTFMGHMSLznVy). A cópia está em
  [`referencia/laboratorio.html`](./referencia/laboratorio.html). O Augusto aprovou o laboratório com **todas** as
  recomendações em 2026-11-16 ("Aprovado, rode o kickoff").
- Base: a `core/0047` (tokens, `Esqueleto`, `NumeroRolante`, `BottomSheet.arrastavel`), que ainda não foi mergeada em
  `staging`.
- Revisada depois da `critique.md` (rodada 1: NO-GO). Os achados estão incorporados e marcados "(crítica n)".

## Problema / motivação

| O que acontece hoje | Onde |
|---|---|
| O painel não carrega fonte nenhuma. O preset declara Inter, mas a tela sai na fonte do sistema. Só o agendar carrega Inter e Inter Tight (D1 da 0047). | `apps/painel/index.html`, `src/main.tsx:10`, `src/index.css` |
| O cabeçalho diz "Aurea · Painel" em índigo fixo, mesmo com a cor do estabelecimento tingindo o resto do painel. No celular, "Ajuda", o nome e "Sair" disputam a largura. | `AppLayout.tsx:135-169` |
| Na barra de baixo, a aba ativa é marcada só por um traço de 2 px. No computador, o sublinhado pula de uma aba para outra. | `AppLayout.tsx:186-200,266-283` |
| No celular, o toast aparece por cima da barra de navegação. | `ToastContext.tsx:93`, `AppLayout.tsx:210` |
| Os carregamentos mostram o texto "Carregando…" em cerca de 25 lugares, inclusive na agenda e nos clientes. | ver o plano |
| A agenda não mostra onde está o "agora". No meio do dia, a pessoa procura a hora na régua. Os blocos são cartões brancos iguais. | `AgendaCalendario.tsx:170-216` |
| A faixa de dias ainda tem o visual de antes da 0047 e não marca o dia de hoje (#226). | `packages/ui/src/seletor-dia.tsx:131-161` |
| Na Personalização, no celular, a prévia fica no fim da página e o Salvar fica no fim de um formulário comprido. Fundo e Forma são botões só com texto. | `PersonalizacaoPage.tsx:239-566` |
| Os fundos da página pública feitos na 0047 ficaram discretos demais. | `packages/ui/src/fundo.ts:25-66` |

## Resultado esperado (critérios de aceite)

**Base do painel**

1. **C1 — Fonte.** O painel carrega Inter e Inter Tight da própria origem, com os mesmos pacotes
   `@fontsource-variable` e as mesmas versões do agendar, e `font-display: swap`. A `sans` do painel põe
   `"Inter Variable"` na frente. Usam `font-titulo`: os títulos de tela, a hora do detalhe da reserva e os contadores.
2. **C2 — Forma fixa (decisão 1).**
   - O `:root` do painel define os raios de **Suave** (10/14/20 px) e o botão em **12 px**.
   - O painel nunca aplica a forma do estabelecimento.
   - A prévia da Personalização continua aplicando a forma escolhida, só no contêiner dela.
3. **C3 — Movimento.**
   - Com `prefers-reduced-motion: reduce`, nada se desloca, escala ou pulsa. Ficam só opacidade e cor.
   - Um movimento por transição, e só CSS (regras da 0047).
   - Toda animação de entrada termina em `transform: none`.

**Casca**

4. **C4 — Cabeçalho.**
   - Mostra o logo do estabelecimento e o nome, no lugar de "Aurea · Painel". Sem logo, mostra um quadrado com as
     iniciais na cor da loja. Sem nome ainda, o texto é "Painel".
   - O nome vem do `useEstabelecimento`, que serve todos os papéis, inclusive fora do paywall.
   - O logo vem da query da Personalização que a casca já faz hoje pelo `TemaPainel`. Sem dado dela, ficam as iniciais.
     **Não há requisição nova** (crítica 4 do painel).
   - No celular, Ajuda, Conta e Sair viram botões de ícone de 40 px, com área de toque de 44 px, `aria-label` e `title`.
     A partir de `sm`, Conta mostra o nome do usuário e Sair mostra o texto, como hoje.
   - O selo do teste continua antes dos botões. O que cada botão faz não muda. Enquanto sai, o Sair fica desabilitado
     com `aria-busy`.
5. **C5 — Barra de baixo.**
   - A aba ativa ganha uma pílula `primaria-100` atrás do ícone, centrada nele, e o rótulo em `primaria-700`.
   - A pílula é **um** elemento que desliza até a coluna ativa. A regra de qual aba está ativa é a mesma do `NavLink`,
     por prefixo, e o "Mais" acende pelas abas dele.
   - Sem aba ativa (Conta; Pagamentos no celular), a pílula some onde está, sem voltar à primeira coluna.
   - As colunas e o `dividirAbasMobile` continuam os mesmos.
6. **C6 — Abas de cima.**
   - Um traço só desliza e muda de largura até a aba ativa. É remedido quando a lista de abas muda, porque
     "Pagamentos" entra depois que o usuário carrega, e também quando a janela muda de tamanho e quando as fontes
     terminam de carregar.
   - A lista e a ordem das abas não mudam.
7. **C7 — Troca de tela.** O conteúdo da rota entra com um esmaecer de 160 ms, sem deslocamento: as abas são irmãs.
8. **C8 — Toast (decisão 6).**
   - No celular, na área logada, o toast fica **acima** da barra de baixo, a 12 px dela, na largura da tela com 12 px de
     margem. Quando a barra de salvar (C20) está visível, fica acima dela também.
   - Fora da área logada, fica a 16 px do fundo. A partir de `sm`, fica no canto de baixo à direita, como hoje.
   - Entra subindo e sai esmaecendo. Uma linha embaixo mostra o tempo que falta.
   - Não mudam: 3,8 s, o toque fecha, `role="status"`, as três cores.

**Agenda**

9. **C9 — Cabeçalho da agenda.**
   - Título em `font-titulo`.
   - Texto de apoio: "Toque num atendimento para reagendar, cancelar ou ver o cliente."
   - O "Pagamentos" do dono no celular, o `Combobox` de profissional e o "Hoje" continuam.
10. **C10 — Faixa de dias (#226).**
    - O `SeletorDia` ganha a prop opcional `visual="novo"` e o campo opcional `DiaSelecionavel.hoje`. **Sem a prop,
      a marcação e as classes são as de hoje, e o `hoje` é ignorado.**
    - Com `visual="novo"`:
      - o dia escolhido fica em tinta escura;
      - os dias marcados ganham um ponto na cor da loja (branco no escolhido);
      - o dia de hoje ganha borda `primaria-300` e o rótulo "hoje" no lugar do dia da semana (branco translúcido quando
        é o escolhido);
      - o raio é `rounded-forma-md`;
      - a altura mínima é fixa, e o dia que mostra o mês não estoura;
      - o toque escala para 0,97 com transição.
    - Quem diz qual é o hoje é o consumidor; o componente nunca calcula data.
    - Usam o visual novo: a agenda, o `ReagendarPicker` (via `SeletorHorario`) e o agendar.
11. **C11 — Atendimentos.**
    - Cada bloco ganha o fundo claro da cor da coluna (o tom 50 da paleta do traço; com uma coluna só,
      `primaria-50`), o raio `rounded-forma-sm` e o toque com escala.
    - Os selos, a regra de qual selo aparece e o `title` não mudam.
12. **C12 — "Agora" (decisão 4; muda o que a tela mostra).**
    - No dia de **hoje no fuso do estabelecimento** (o `timezone` da config), a grade mostra uma linha vermelha na hora
      atual em cada coluna, com a hora na régua, e atualiza a cada minuto. Os atendimentos que já terminaram ficam um
      pouco apagados.
    - A grade ganha um `aria-label` com o dia e, nesse dia, "agora 14:20".
    - Fora do eixo de horas, sem config ou com fuso inválido, não há linha nem apagado.
    - Na faixa de dias, o "hoje" e o botão **Hoje** passam a usar o mesmo dia do estabelecimento (crítica 11 da ui).
      Sem fuso conhecido, o botão continua usando a data do aparelho, como hoje.
13. **C13 — Carregando e troca de dia.**
    - Enquanto a agenda carrega (na primeira carga ou ao trocar de profissional), um `Esqueleto` com a altura da grade
      substitui "Carregando…" e "Carregando agenda…".
    - Ao trocar de dia, a moldura da grade inteira (régua junto) entra pelo lado do dia escolhido, em 240 ms. A
      **posição da rolagem horizontal das colunas é mantida** (crítica 6 do painel).

**Detalhe da reserva**

14. **C14 — Detalhe da reserva.**
    - A folha passa a ser arrastável.
    - Abaixo do nome entra um subtítulo com o dia e o intervalo da reserva, do **menor início ao maior fim** entre os
      itens. Exemplo: "seg., 16 de nov. · 10:20–11:30", no formato que o `rotuloDiaCivil` já gera.
    - Não mudam: a ordem dos blocos, os textos, as regras de Cancelar, Marcar falta, Devolver ao cliente e Ver cliente,
      e as linhas travadas pelo `estabelecimento.gate.spec.ts`.
    - Cada item vira um cartão.
    - "Reagendar" abre o seletor do item com a altura animada. O seletor só monta enquanto o item está aberto.
    - Enquanto o reagendamento grava, a grade de horários fica esmaecida, e não tracejada como "indisponível" (crítica 8
      do painel). Escolher um horário continua abrindo a confirmação, como hoje.

**Clientes**

15. **C15 — Lista.**
    - Cada linha ganha um círculo com as iniciais. Os contadores viram pílulas curtas, com as próximas em destaque. A
      linha "quando" continua.
    - A busca tem 44 px e o ícone dentro.
    - Na **primeira** carga, a lista mostra um `Esqueleto` e entra em cascata: 40 ms por item, até 6. Trocar de página
      ou buscar só esmaece a lista atual, como hoje, sem cascata nova.
    - Não mudam: Anterior/Próxima, os textos e as regras.
16. **C16 — Detalhe do cliente.**
    - A folha passa a ser arrastável.
    - Os quatro contadores mostram o valor desde o primeiro quadro, como hoje. A cada abertura, eles rolam até ele com
      `NumeroRolante`: começam com zeros do mesmo tamanho por um quadro (crítica 2 do painel).
    - As anotações ganham um traço âmbar.
    - Cada reserva é um cartão, com o selo e o valor à direita e as ações embaixo à direita.
    - As cargas de reservas e de anotações mostram `Esqueleto`.
    - As ações de dono e as regras não mudam.

**Personalização**

17. **C17 — Prévia primeiro (decisão 8).**
    - No celular, uma prévia compacta vem antes do formulário.
    - A partir de `lg`, a prévia fica ao lado e **gruda** ao rolar. Para isso, a casca troca `overflow-x-hidden` por
      `overflow-x-clip` (crítica 1 do painel).
    - A prévia mostra o cabeçalho do agendar como ele é hoje (nome em `text-gray-900`) e, na Capa, como o C23.
18. **C18 — Miniaturas.**
    - Fundo e Forma viram botões com a miniatura do resultado e `aria-pressed`, com os nomes novos (C22).
    - A miniatura do fundo é a página desenhada em tamanho real, reduzida por escala (crítica 14 do painel).
19. **C19 — Alterações não salvas.** O selo chega com uma mola curta e o cartão do formulário ganha a borda âmbar, como
    hoje.
20. **C20 — Barra de salvar (decisão 5; muda comportamento).**
    - Só no celular e só nesta tela.
    - Com alteração, aparece uma barra fixa acima da barra de navegação, com "Alterações não salvas" e um **Salvar**.
      Esse Salvar faz exatamente o que o do formulário faz: abre o `ConfirmarAlteracoesModal` com o diff, ou, sem diff,
      mostra o toast "Nenhuma alteração para salvar.".
    - O botão do fim do formulário continua.
    - A barra some com o modal aberto e com o teclado aberto. Fica abaixo das folhas e dos diálogos, e o conteúdo
      reserva espaço para ela.
21. **C21 — Confirmar alterações.**
    - As linhas do "de → para" entram em cascata.
    - "Confirmar e salvar" mostra o progresso lento enquanto salva, com o texto "Salvando…" mantido.
    - Props e textos não mudam.

**Fundos da página pública (decisão 2)**

22. **C22 — Fundos novos, mesmas chaves.**
    - O `fundoPreset` muda o desenho e mantém o `IconePreset` e o padrão `aurea` (Limpo):
      - `bolhas` ⇒ **Malha com grão**: três tons da rampa misturados no topo, dissolvendo até ~470 px, e uma textura de
        grão bem fraca por cima da página inteira (SVG `feTurbulence` embutido como `data:`, codificado com
        `encodeURIComponent`);
      - `grade` ⇒ **Arcos**: círculos concêntricos de traço fino, com o centro ancorado **em px** fora do canto de cima
        à direita, sumindo até ~460 px;
      - `ondas` ⇒ **Capa**: uma faixa **sólida** em `primaria-600`, com 196 px, sem repetição, sem `color-mix` e sem
        brilho.
    - Na Capa, o texto sobre a faixa usa a cor de texto calculada para o 600 (`--cor-texto-primaria-600`). Isso garante
      AA para qualquer cor, inclusive o índigo padrão (crítica 4 da ui).
    - Continua só CSS, ancorado no topo em px, sem animação.
    - Os nomes na Personalização (botões, prévia e diff) passam a ser "Limpo (padrão)", "Malha com grão", "Arcos" e
      "Capa".
23. **C23 — A Capa só no fluxo.**
    - A faixa existe **só na página do fluxo**. As outras páginas públicas (Minhas reservas, a reserva, o retorno do
      pagamento, indisponível) põem texto direto sobre o fundo; com `ondas`, elas recebem a base lisa (crítica 1 da ui).
    - No fluxo, o cabeçalho deixa o cartão branco e fica sobre a faixa só com logo (sobre um fundo branco), olho, nome,
      Entrar e o progresso, tudo na cor de texto do 600.
    - Os cartões começam sobre a borda da faixa.
    - O bloco da sessão ("Você entrou como", Sair, Minhas reservas) vira um cartão próprio logo abaixo da faixa
      (crítica 2 da ui). O gate `minhasReservas.gate.spec.ts` continua valendo.
    - O cabeçalho sobre a faixa cabe nos 196 px.
    - Sem Capa, o cabeçalho é o de hoje.

**Demais telas (decisão 9)**

24. **C24 — Herdam a base, sem redesenho.**
    - Serviços, Profissionais, Disponibilidade, Configurações, Promoções, Pagamentos, Recebimentos, Assinatura, Conta,
      login, cadastro e onboarding recebem só: fontes, forma fixa, casca, toast e o `Esqueleto` nas cargas de tela
      inteira (lista no plano).
    - Textos, ordem e regras não mudam.
25. **C25 — Acessibilidade.**
    - Alvos de toque de 44 px ou mais.
    - Foco visível.
    - Contraste AA: o texto ativo em `primaria-700` e o texto da Capa pela cor calculada.
    - A linha do agora tem `aria-hidden`, e a hora atual entra no `aria-label` da grade.
    - Nenhuma animação é necessária para entender a tela.

## Escopo

- **Dentro:**
  - a casca do painel, as fontes, a forma fixa e o toast;
  - Agenda, detalhe da reserva, Clientes, detalhe do cliente, Personalização e `ConfirmarAlteracoesModal`;
  - `SeletorDia.visual` (#226);
  - `agoraNoFuso` em `@aurea/contracts`;
  - os três fundos novos e o cabeçalho do fluxo na Capa;
  - o `Esqueleto` nas cargas de tela inteira.
- **Fora:**
  - painel lateral no computador;
  - chips de profissional;
  - rolagem infinita;
  - tema escuro;
  - redesenho das demais telas;
  - a forma da loja no painel;
  - o admin (#225);
  - mudar o `IconePreset`;
  - a forma nos e-mails (#228);
  - qualquer regra de agenda, reserva, cliente ou pagamento;
  - o redirecionamento ao paywall que o `TemaPainel` já provoca em `/conta` e `/recebimentos` com o módulo bloqueado
    (R6; já existe e vira item do roadmap).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma consulta nem dado novo. Todas as leituras já existem no painel e resolvem o tenant
  pela sessão:
  - o cabeçalho lê `GET /estabelecimento` e reaproveita a query de `GET /agendamento/personalizacao`;
  - o "agora" lê o `timezone` de `GET /agendamento/config`, a mesma leitura que o `ReagendarPicker` já faz para todos
    os papéis.
- **Entitlement:** nenhuma rota nova. A `personalizacao` e a `config` seguem atrás do
  `ensureEntitlement("agendamento")` do router. O `/estabelecimento` é de conta.
- **Superfície:** privada (painel) e pública (agendar).
  - Na pública, só muda o CSS desenhado a partir de uma chave de enum que a api já devolve. Nenhum valor da api é
    interpolado em CSS, e uma chave desconhecida cai no Limpo.
  - As cores vêm das CSS vars da rampa já validada.
  - O grão é um `data:` fixo no código, e as fontes vêm da própria origem.
  - Rate-limit, anti-abuso e as respostas das rotas públicas não mudam.

## Impacto por app

- **contracts:** `agoraNoFuso` (puro, ao lado do `fusoValido`).
- **ui:**
  - `SeletorDia` (`visual`, `hoje`) e `SeletorHorario` (`visualDia`);
  - `fundo.ts` (três desenhos, `fundoPreset(preset, { semCapa })`, `fundoEhCapa`, `ALTURA_CAPA`);
  - `ProgressoPassos.sobreCor`.
- **painel:** fontes, `index.css`, `tailwind.config`, a casca, o toast, as telas da lista e os helpers.
- **agendar:**
  - `TemaTenant` (a Capa só no fluxo);
  - o cabeçalho do fluxo extraído para `CabecalhoMarca`;
  - `slotsParaCalendario(resp, hoje?)`;
  - `visualDia`.
- **api, config:** nada.

## Contratos de API envolvidos

Nenhum muda.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Decisões para o gate

- **D1 — O que muda comportamento.** A linha do agora (C12, com o botão Hoje no fuso da loja) e a barra de salvar no
  celular (C20) vêm do laboratório aprovado. *Confirmar.*
- **D2 — A Capa só no fluxo.** Nas outras páginas públicas, a escolha "Capa" vira a base lisa (C23). *Recomendado.*
  A alternativa é tratar o cabeçalho de cada página sobre a faixa, que custa mais e mexe em marcação travada por gates.
- **D3 — Faixa sólida no 600.** É um ajuste do laboratório, que tinha o gradiente 500→700 com brilho. A faixa sólida
  garante contraste AA com a cor de texto calculada para qualquer cor de loja. *Recomendado.*
- **D4 — Agora pelo fuso do estabelecimento.** Os blocos são posicionados na hora do estabelecimento. *Recomendado.*

## Riscos / questões em aberto

- **R1 — Branch empilhada.** Esta branch sai da `feat/0047-fundacao-visual-do-agendar`. A 0048 só pode ser mergeada
  depois da 0047.
- **R2 — Botões no painel inteiro.** O `Button` usa `rounded-forma-botao`, então todos os botões do painel vão de 6 px
  para 12 px. A mudança é pretendida. Vale olhar as telas densas no teste funcional.
- **R3 — `transform` e `fixed`.** As entradas terminam em `transform: none`, com `fill-mode: backwards`. A troca de tela
  é só opacidade. Mesmo assim, por 160 ms, uma folha aberta nesse intervalo fica abaixo da barra de baixo, por causa do
  contexto de empilhamento. Isso é aceito, porque nenhuma folha abre sozinha ao trocar de tela.
- **R4 — Teclado no iOS.** A barra de salvar some com o teclado aberto, pela mesma regra da barra do carrinho da 0047.
- **R5 — Relógio.** A linha usa o relógio do aparelho convertido para o fuso da loja. Um relógio errado só desloca o
  desenho.
- **R6 — Já existe, fora do escopo.** Com o módulo bloqueado, a query da Personalização feita pela casca responde 402, e
  o interceptor redireciona para `/assinatura`, mesmo estando em `/conta` ou `/recebimentos`
  (`apps/painel/src/lib/api.ts:126-132`, `TemaPainel.tsx:13`). O cabeçalho não piora isso, porque reaproveita a mesma
  query. Vai como item novo do roadmap.
- **R7 — Capa ao carregar.** Hoje a página não espera a personalização (`TemaTenant.tsx:58`). Para o cabeçalho não
  nascer em cartão e pular para a faixa, o lugar dele mostra um esqueleto de altura fixa até a personalização chegar. O
  resto da página não espera, e não há requisição nova: é a mesma query, lida pelo cache.
- **R8 — CSP do hosting.** O repositório não tem CSP no agendar. Antes do deploy, conferir que nenhum `img-src` do
  hosting recusa `data:`, porque o grão sumiria em silêncio.
