# [0049] Repaginação da área administrativa

- Status: concluída (laboratório aprovado em 2026-11-17; validadores GO com ajustes, incorporados e marcados
  "(crítica n)", "(crítica api n)" e "(invariantes-guard)"; validada no browser pelo Augusto e mergeada em `staging` em
  2026-11-17)
- Tipo: melhoria. É a rodada 3 da repaginação de UX/UI do Aurea (#225).
- Eixo: core. Abrange o `apps/admin` e uma constante em `@aurea/contracts` que a api passa a importar.
- Apps afetados: [x] api (só importa a constante, sem mudar comportamento)  [ ] painel  [ ] agendar  [x] contracts (só
  uma constante, sem schema)  [ ] ui  [ ] config  [x] admin

- Origem: o #225 do `specs/system/roadmap.md`, seção BH. Os wireframes, o movimento e as decisões foram validados
  **antes** no [Laboratório do Admin](https://claude.ai/artifact/PAF855Q9w7UeafshdwxkMo). A cópia está em
  [`referencia/laboratorio.html`](./referencia/laboratorio.html). O Augusto aprovou o laboratório com **todas** as
  recomendações em 2026-11-17 ("Aprovado, rode o kickoff").
- **Uma decisão do laboratório mudou depois da aprovação.** A 8 ("aviso de cobrança fora do lugar, oferecendo
  ressincronizar") partia de uma premissa errada: o Ressincronizar responde `tenant_suspenso` sem falar com o Stripe
  (`RessincronizarAssinaturaTenantService.ts:135`), então não conserta o caso. Perguntado, o Augusto escolheu **só
  destacar** (C14). Onde o laboratório e esta spec divergem, vale a spec.
- Base: a `core/0047` e a `core/0048`, já em `staging` (tokens, `Esqueleto`, `NumeroRolante`, `ProgressoPassos`,
  `CheckDesenhado`, `AnelTempo`, as fontes do painel).

## Problema / motivação

| O que acontece hoje | Onde |
|---|---|
| O admin não carrega fonte nenhuma: o preset declara Inter, mas a tela sai na fonte do sistema. | `apps/admin/index.html`, `src/main.tsx` |
| As quatro abas ficam numa barra no topo, ao lado do nome, que quebra em linhas abaixo de 640 px. O computador é o caso otimizado e a largura vai toda para a barra. | `AdminLayout.tsx:28-63` |
| Cinco telas mostram o texto "Carregando…" enquanto leem. | `ResumoPage.tsx:44`, `TenantsPage.tsx:84`, `TenantDetalhePage.tsx:105,338`, `AuditoriaPage.tsx:102`, `AdminsPage.tsx:88` |
| O Resumo é uma grade de oito números iguais: nada diz quanto cada estado pesa no todo. | `ResumoPage.tsx:58-80` |
| O filtro de status é um `select`: para saber qual está ligado é preciso ler o campo. | `TenantsPage.tsx:67-78` |
| No detalhe, os quatro "Sim/Não" da cobrança são linhas iguais às datas. Um suspenso com a cobrança correndo só aparece para quem lê com atenção. | `TenantDetalhePage.tsx:255-305` |
| Os ids (estabelecimento, cliente e conta no Stripe) e o e-mail do responsável são copiados à mão para o terminal e o painel do Stripe. | `TenantDetalhePage.tsx:233,244,302,324` |
| A trilha repete a data inteira em cada linha, e um motivo de 500 caracteres estica a linha. | `ListaAuditoria.tsx:22,81,122` |
| No login, o código do autenticador é um campo só, e o desafio de 5 minutos só se revela quando dá erro. | `PassoTotp.tsx:114-125`, `LoginPage.tsx` |
| O toast nasce sem movimento nem indicação de tempo. Os diálogos aparecem sem transição. | `ToastContext.tsx:64`, `MotivoModal.tsx:132-138` |

## Resultado esperado (critérios de aceite)

**Base**

1. **C1 — Fonte.** O admin carrega Inter e Inter Tight da própria origem, com os mesmos pacotes
   `@fontsource-variable` e as mesmas versões do painel e do agendar (5.3.0). A `sans` do admin põe `"Inter Variable"`
   na frente. Usam `font-titulo`: os títulos de tela, os números do Resumo e o nome do estabelecimento no detalhe.
2. **C2 — Forma fixa.** O `:root` do admin define os raios de **Suave** (10/14/20 px) e o botão em **12 px**, como o
   painel. Cartões usam `rounded-forma-md`; campos, `rounded-forma-sm`.
3. **C3 — Cor fixa.** O admin continua **sem** setar `--cor-primaria-*` (CR4). Tudo o que é marca vem da rampa no
   fallback Aurea. Nenhuma classe nova usa modificador de opacidade sobre `primaria-*` (#27).
4. **C4 — Movimento.**
   - Com `prefers-reduced-motion: reduce`, nada se desloca, escala ou pulsa. Ficam só opacidade e cor.
   - Um movimento por transição, só CSS, com os tokens da 0047.
   - Toda animação de entrada termina sem `transform` (`fill-mode: backwards`).

**Casca**

5. **C5 — Navegação lateral (decisão 1).**
   - A partir de `lg` (1024 px), as quatro áreas ficam numa coluna fixa de 232 px à esquerda, com ícone e rótulo, que
     acompanha a altura da janela e não rola com a página.
   - No topo da coluna, a marca "Aurea" com "Administração". Embaixo, o nome e o e-mail de quem está logado, o botão
     Sair (ícone, com `aria-label` e `title`) e o lembrete "Recarregar a página pede um novo login.".
   - A área ativa ganha uma **pílula** `primaria-100` atrás e o texto em `primaria-700`. A pílula é **um** elemento
     que desliza até o item ativo. A regra de ativo é a do `NavLink` de hoje (Resumo exato; as outras por prefixo):
     dentro de um estabelecimento, "Estabelecimentos" continua aceso.
   - Abaixo de `lg`, volta a barra no topo: marca, as quatro abas numa linha que rola de lado (sem quebrar) com a mesma
     pílula deslizando na horizontal, e o Sair. O e-mail aparece a partir de `sm`.
   - A pílula é remedida quando a janela muda de tamanho e quando as fontes terminam de carregar.
   - A lista e a ordem das áreas não mudam, e o que o Sair faz não muda.
6. **C6 — Troca de tela.** O conteúdo da rota entra com um esmaecer de 160 ms, sem deslocamento.
7. **C7 — Toast.**
   - No canto de baixo à direita, como hoje, a 16 px das bordas. Abaixo de `sm`, ocupa a largura com 12 px de margem.
   - Entra subindo e sai esmaecendo. Uma linha embaixo mostra o tempo que falta.
   - Não mudam: 3,8 s, o clique fecha, `role="status"`, as três cores e as frases.
8. **C8 — Diálogos.** Os três diálogos (`MotivoModal`, `GestaoAdminModal` e `SenhaGeradaModal`) passam a usar uma
   moldura comum, local do admin: véu que esmaece, painel que entra com esmaecer e escala de
   0,97 a 1 em 240 ms, `rounded-forma-lg`, botões à direita com o Cancelar antes. Escape e o clique fora continuam
   fechando onde fecham hoje, com **uma mudança declarada**: o `MotivoModal` deixa de fechar enquanto grava, como o
   `GestaoAdminModal` já faz (hoje ele fecha por Escape e por fora mesmo carregando, `MotivoModal.tsx:93-95,138-139`;
   crítica 8). O `SenhaGeradaModal` continua sem fechar por fora. Textos, validação e regras não mudam.
9. **C9 — Carregando.** As cinco telas e a aba Trilha do detalhe trocam "Carregando…" por um `Esqueleto` com a forma
   do conteúdo (oito linhas na lista, quatro em Administradores, os números no Resumo, os cartões no detalhe). O rótulo
   lido pelo leitor de tela continua "Carregando…", **uma vez por tela**: quando a forma pede mais de um bloco, só um
   tem `role="status"` e os outros ficam `aria-hidden` (crítica 12).

**Resumo**

10. **C10 — Números e distribuição (decisão 5).**
    - Os três números de cima e os cinco de assinatura usam `font-titulo` e o `NumeroRolante`: ao abrir a tela, os
      números rolam a partir de zeros do mesmo tamanho.
    - "Estabelecimentos suspensos" continua vermelho só quando passa de zero.
    - Acima dos cinco números, uma barra dividida mostra o peso de cada estado, nas cores dos selos. Estado zerado não
      aparece na barra, mas aparece na legenda com "0". Com total zero, a barra fica vazia e a legenda diz "Nenhuma
      assinatura ainda.". A barra é `role="img"` com `aria-label` que diz os cinco números.
    - Nenhum dado novo: os mesmos campos da L3.

**Estabelecimentos**

11. **C11 — Lista.**
    - Cada linha ganha um quadrado com as iniciais do nome, os selos ganham um ponto na cor do estado e o clique em
      qualquer ponto da linha abre o estabelecimento, com uma seta que aparece no hover e no foco. O teclado continua
      com **uma** parada por linha, a do `Link` do nome (a linha não ganha `tabIndex`); com o foco no link, a linha
      inteira mostra o anel de foco. O clique na linha é ignorado quando há texto selecionado (para copiar um nome) e
      quando nasce no próprio link (crítica 5).
    - O cabeçalho da tabela fica fixo ao rolar a página.
    - A busca ganha o ícone dentro e, enquanto os 350 ms do atraso correm ou a lista relê, um indicador de "buscando".
    - Abaixo de `md`, continuam os cartões, com as iniciais.
    - Lista vazia: "Nenhum estabelecimento encontrado" e "Confira a busca ou troque o filtro de status.".
    - Não mudam: 20 por página e fixo, o atraso de 350 ms, os textos e a paginação (que ganha ícones nos botões).
12. **C12 — Filtro de status em botões (decisão 3).** "Todos · Ativos · Suspensos" lado a lado, feitos com
    `input type="radio"` nativo dentro de um `fieldset` com `legend` escondida "Status". O escolhido ganha um fundo
    branco que desliza até ele. Trocar volta à página 1, como hoje. O filtro de ação da Trilha continua `select`.
13. **C13 — Atalho "/" (decisão 4; muda comportamento).** Na lista de estabelecimentos, apertar "/" põe o cursor na
    busca. Não dispara com Ctrl, Alt ou Meta, nem quando o foco está num campo de texto, `select` ou área editável, nem
    se outro tratador já usou a tecla. A partir de `md`, enquanto a busca está vazia e sem foco, uma marca "/" no fim do
    campo lembra o atalho.

**Um estabelecimento**

14. **C14 — Cabeçalho e sinais (decisão 8, revisada).**
    - Um cartão de cabeçalho junta as iniciais, o nome em `font-titulo`, o endereço do link e os dois selos (status e
      assinatura). As ações ficam à direita: Ressincronizar com o Stripe (contorno, com ícone) e Suspender (vermelho) ou
      Reativar. Acima dele, a migalha "Estabelecimentos › nome".
    - As abas Dados e Trilha ganham o padrão completo de abas (`tablist`, `tab` com `aria-selected` e
      `aria-controls`, `tabpanel` com `aria-labelledby`, setas esquerda/direita trocando a aba) e um traço que desliza
      (crítica 14).
    - Em "Assinatura e cobrança", os quatro Sim/Não viram quatro caixas no topo do cartão: Acesso liberado, Pagamento
      pendente, Cancela no fim do período e Cobrança pausada. Fica âmbar a caixa que pede atenção: acesso **não**
      liberado, pagamento pendente **sim**, cancela **sim**, e a cobrança pausada quando **não acompanha o status** —
      estabelecimento suspenso com a cobrança não pausada, ou ativo com ela pausada — e só quando a assinatura está
      **Ativa**. Nesse caso, a caixa traz a linha "Não acompanha o status. A conferência automática, de hora em hora,
      tenta acertar; se não conseguir, a SeabraTech é avisada." (crítica api 2: a convergência pode falhar, e a falha
      vira alerta à operação, `ReconciliarAssinaturasService.ts:~290-300`). Sem botão e sem aviso à parte.
    - As datas, os carimbos de sincronização e os ids continuam embaixo, em pares rótulo/valor, com **os mesmos rótulos
      de hoje, inclusive a linha "Plano"** (crítica 9).
15. **C15 — Copiar (decisão 7; muda comportamento).**
    - Um botão de ícone ao lado do identificador do estabelecimento, do e-mail do responsável, do cliente no Stripe e
      da conta no Stripe. Cada um tem `aria-label` "Copiar <o quê>".
    - Copia o valor que a tela já mostra, inteiro. O ícone vira um check desenhado por 1,6 s e uma região
      `aria-live="polite"` escondida diz "Copiado.". Sem toast.
    - Se o navegador recusar a área de transferência, o texto ao lado fica selecionado, para Ctrl+C.
    - Valor ausente ("—") não tem botão.

**Trilha**

16. **C16 — Por dia (decisão 6).**
    - A trilha (a tela e a aba do detalhe) agrupa os registros pelo dia local do navegador: "Hoje · 17/11",
      "Ontem · 16/11" e, antes, "sex., 14/11" (com o ano quando não é o ano corrente). O cabeçalho do dia é uma linha da
      tabela que fica fixa ao rolar abaixo do cabeçalho das colunas, quando a tabela cabe na largura (sem rolagem
      lateral). A coluna "Quando" vira "Hora".
    - O motivo ocupa uma linha. Quando o texto **não cabe** nela (medido no navegador, não por contagem de
      caracteres), um botão "ver tudo" abre o texto inteiro naquela linha e vira "ver menos". O texto inteiro vai
      também no `title` (crítica 4).
    - Mesma paginação de 20. Um dia que continua na página seguinte repete o cabeçalho lá.
    - Não mudam: as colunas, a marca "conta inexistente", o "conta:" da ação sobre administradores, o link para o
      estabelecimento, o chip do filtro e os textos.

**Administradores**

17. **C17 — Lista.** Cada conta ganha um quadrado com as iniciais (apagado na desativada). Os selos locais da tela
    (`AdminsPage.tsx`, Ativo/Desativado/Autenticador pendente/Bloqueado) ganham o mesmo ponto (crítica 13). "(você)",
    ações à direita e a regra de quais ações aparecem não mudam.

**Login**

18. **C18 — Passos e moldura.** O login ganha a marca no topo e o `ProgressoPassos` com "Senha" e "Código" (no primeiro
    acesso: "Senha", "Autenticador" e "Códigos de recuperação"). Os textos, os avisos, a máquina de estados e a linha
    sobre recarregar não mudam.
19. **C19 — Código em seis caixas (decisão 9).**
    - No passo do autenticador e no diálogo de gestão de administradores, o código vira seis caixas de um dígito, num
      `role="group"` com `aria-label` "Código de 6 dígitos", cada uma com `aria-label` "Dígito n de 6".
    - Digitar avança; digitar numa caixa já preenchida **troca** o dígito dela (não grava dois); Backspace numa caixa
      cheia a esvazia sem deslocar as outras, e numa caixa vazia volta e apaga a anterior; colar (ou o preenchimento
      automático, que entra inteiro na primeira caixa) distribui os dígitos a partir da caixa e descarta o que não é
      número (crítica 2).
    - A primeira caixa mantém `autocomplete="one-time-code"` e `inputMode="numeric"`. O valor enviado é o mesmo de
      hoje: seis dígitos. Entrar/confirmar só fica liberado com as seis caixas cheias.
    - As seis caixas cabem a 375 px dentro do cartão do login (crítica 3).
    - No diálogo de gestão, quando a api recusa o código e ele é limpo, o foco volta à primeira caixa.
    - O código de recuperação continua um campo só.
20. **C20 — Tempo do desafio (decisão 10; muda o que a tela mostra).**
    - Nos passos do autenticador, do primeiro acesso e do código de recuperação, um `AnelTempo` mostra quanto falta do
      desafio: "Este passo vale por mais <m:ss>". Ao esgotar: "O tempo deste passo acabou. Entre de novo com a senha.".
    - O prazo é contado a partir do momento em que a resposta da senha chegou e termina **10 s antes** do prazo do
      servidor, para nunca prometer tempo que o servidor não dá.
    - A duração vem de uma constante única, `MINUTOS_DESAFIO_ADMIN`, em `@aurea/contracts`, que a api passa a usar ao
      emitir o desafio. O aviso de hoje "ele vale 5 minutos" (`LoginPage.tsx:96`) passa a interpolar a mesma constante
      (mesmo texto). O prazo é só informação: quem decide se expirou continua sendo o servidor, e o caminho de hoje
      (voltar ao passo 1 com o aviso) não muda.
    - Um teste da api fixa a validade do desafio em 300 s, **com o número literal**: a constante mora num pacote que o
      front também usa, e um "ajuste do anel" não pode alargar em silêncio a janela entre a senha e o segundo fator
      (invariantes-guard, superfície).

**Demais**

21. **C21 — Herdam a base, sem redesenho (decisão 11).** `SenhaGeradaModal`, `PassoCodigos`, `PassoSenha` e
    `PassoRecuperacao` recebem só fontes, forma, a moldura do diálogo e o anel (C20). Textos, ordem e regras não mudam.
22. **C22 — Acessibilidade.** Foco visível em tudo o que é clicável, inclusive a linha da tabela. Contraste AA (texto
    ativo em `primaria-700`, selos como hoje). As animações são decorativas: nenhuma é necessária para entender a tela.

## Escopo

- **Dentro:** a casca, as fontes, a forma, o toast e os diálogos do admin; Resumo, Estabelecimentos, o detalhe,
  Trilha, Administradores e o login; `MINUTOS_DESAFIO_ADMIN` em contracts e o import dele na api.
- **Fora:**
  - tema escuro;
  - ordenar a tabela pela coluna e escolher quantos por página (mudam a L1 e soltam a trava do `porPagina`);
  - seletor de estabelecimento na Trilha (a decisão da L4 continua);
  - gráficos com histórico no Resumo (pediriam dado que a L3 não traz);
  - busca global ou paleta de comandos;
  - um botão para repetir a alavanca quando a cobrança não acompanha o status (C14);
  - mudar o `@aurea/ui`: o admin só consome o que existe.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant (a exceção do admin):** a lista fechada continua a mesma — L1–L4, E1, E2 e G1–G5 — e nenhuma
  projeção ganha campo. Nenhuma rota nova, nenhuma chamada a mais. As telas desenham o que já recebem:
  - a distribuição do Resumo usa os cinco números da L3;
  - as iniciais vêm do nome que a L1, a L2 e a G1 já trazem;
  - os sinais e o destaque da cobrança usam `status`, `assinatura.estado` e `cobranca.cobrancaPausada` da L2;
  - copiar põe na área de transferência só o que a tela já mostra;
  - agrupar a trilha por dia usa o `criadoEm` da L4.
  O `guardas.gate.spec.ts` continua com 16 rotas. O atalho "/" e o indicador de busca não mudam o atraso de 350 ms
  nem o `refetchOnWindowFocus: false`, então o log de leitura não ganha linha.
- **Entitlement:** não se aplica (o admin não consome recurso de módulo). Nenhuma rota nova.
- **Superfície pública:** nenhuma muda. O `POST /admin/login` e as rotas de desafio continuam iguais, com os mesmos
  limites: a api só passa a ler a duração do desafio de uma constante compartilhada, com o mesmo valor (5).
- **Regras próprias do admin:** a sessão continua só em memória (o prazo do desafio fica no estado do `LoginPage`, ao
  lado do `desafioToken`, e nunca em storage); nada usa `credentials: "include"`; nenhum `--cor-primaria-*` é setado;
  nenhum `BottomSheet`; nenhuma `VITE_*` nova.

## Impacto por app

- **contracts:** `MINUTOS_DESAFIO_ADMIN = 5` em `core/admin.ts`, exportada.
- **api:** `tokenAdmin.ts` importa a constante no lugar do `MINUTOS_DESAFIO` local. Mesmo valor, mesmo `expiresIn`.
- **admin:** fontes, `index.css`, `tailwind.config`, a casca, o toast, a moldura de diálogo, as seis telas, o login e
  helpers puros com teste.
- **ui, painel, agendar, config:** nada.

## Contratos de API envolvidos

Nenhum muda. `@aurea/contracts` ganha só uma constante.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Decisões para o gate

- **D1 — O que muda comportamento.** O atalho "/" (C13), copiar (C15), o destaque da cobrança (C14) e o tempo do
  desafio (C20) vêm do laboratório aprovado. *Confirmado no laboratório.*
- **D2 — Destaque da cobrança só com assinatura Ativa.** O Augusto escolheu "só destacar" com Ativa ou Em carência.
  Esta spec restringe a **Ativa**: a projeção não traz o `status` cru da assinatura nem o id dela no Stripe, e "Em
  carência" também sai de um teste local sem cobrança (`assinatura.ts:258,289`), onde a cobrança nunca é pausada e o
  destaque seria falso. "Ativa" só sai de `status === "ativa"` dentro do período, que só o Stripe produz. O custo é não
  destacar o pagante em carência (falso negativo, aceito: a reconciliação cobre). *Recomendado.*
  **No ambiente de dev**, o `apps/api/scripts/assinatura.ts` grava `status: "ativa"` sem `stripeSubscriptionId`
  (`:107-113`): um suspenso nesse estado mostra o destaque e nunca converge (a varredura exige o id,
  `ReconciliarAssinaturasService.ts:274`). Em produção o `status` só nasce do Stripe junto do id
  (`AplicarAssinaturaStripeService.ts:126`). Antes do teste funcional, conferir o estado do `barbearia-do-ze` (crítica
  api 1).
- **D3 — A duração do desafio numa constante compartilhada.** Copiar o 5 no admin criaria duas cópias da regra; a
  constante em contracts mantém uma só. *Recomendado.*
- **D4 — Cabeçalho do dia fixo só quando a tabela cabe.** Uma linha `sticky` não fixa dentro de um contêiner que rola
  de lado. A partir de `xl` a tabela cabe e o contêiner deixa de rolar; abaixo disso, os cabeçalhos do dia rolam com a
  tabela. *Recomendado.*

## Riscos / questões em aberto

- **R1 — Botões no admin inteiro.** O `Button` usa `rounded-forma-botao`, então todos os botões vão de 6 px para 12 px.
  A mudança é pretendida, como no painel.
- **R2 — `transform` e `fixed`.** As entradas terminam sem `transform` (`backwards`), e a troca de tela é só
  opacidade, então nenhum ancestral vira bloco de contenção dos diálogos `fixed`. Durante os 160 ms do esmaecer, o
  `main` forma um contexto de empilhamento: um diálogo aberto nesse intervalo ficaria abaixo da coluna lateral. É
  aceito, porque nenhum diálogo abre sozinho ao trocar de tela.
- **R3 — Relógio do aparelho no anel.** O prazo é contado pelo relógio do aparelho a partir da resposta, não por data
  do servidor, então um relógio errado não desloca nada; uma aba suspensa pelo navegador pode atrasar o desenho, nunca
  o servidor.
- **R4 — Área de transferência.** O `navigator.clipboard` exige contexto seguro (o túnel e `localhost` são). Fora dele,
  vale o fallback de selecionar o texto.
- **R6 — Conflito com as branches abertas 0045 e 0046.** As duas mexem no `TenantDetalhePage.tsx` (frase
  `nao_vigente` em `FRASE_RESSINCRONIZACAO`) e no `contracts/src/core/admin.ts` (o enum `ResultadoRessincronizacaoAdmin`).
  Quem mergear por último preserva o mapa `FRASE_RESSINCRONIZACAO` completo e a constante nova (crítica api 9).
- **R7 — Margem do anel.** O `jwt.verify` não tem tolerância de relógio e o `iat` é arredondado para baixo: a margem
  real fica em 10 s menos a ida e volta e até 1 s. Basta fora de rede muito lenta, e o servidor continua decidindo
  (crítica api 6).
- **R5 — "Hoje" pelo navegador.** O dia da trilha é o do fuso do navegador de quem opera, como já são as horas que a
  tela mostra hoje (`toLocaleString`).
