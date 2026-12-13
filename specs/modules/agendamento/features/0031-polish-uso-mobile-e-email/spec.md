# [0031] Polish de uso: ajuda e menu no celular, cabeçalho da reserva e botão do e-mail

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [x] ui (só import)

> Itens **#149, #150, #153 e #154** do roadmap (seção AJ), o "bloco 1" da ordem de ataque de
> 2026-10-05. Quatro correções pequenas e independentes, numa spec só porque nenhuma justifica uma
> sozinha e nenhuma toca dado, rota ou invariante nova. Precedente: `agendamento/0010` (UX e layout).

## Problema / motivação

1. **#154 — O botão do e-mail some com a cor branca.** O botão "Ver, remarcar ou cancelar"
   (`RenderizarNotificacaoService.ts:272-278`) usa a cor do estabelecimento como fundo. Com
   `#FFFFFF`, `corTextoSobre` dá texto escuro e o botão vira **branco sobre o corpo branco**: sobra
   um texto solto, que não parece botão. Na web a `core/0015` resolveu o mesmo caso com o tema
   **monocromático** (branco ⇒ botão preto, `RAMPA_BRANCO.c500 = #000000`), mas deixou o e-mail de
   fora (spec 0015, L63-65). Além disso, o link só existe atrás do botão: quem quer copiar o
   endereço (ou usa um cliente de e-mail que corta estilos) não tem como.
2. **#153 — A tela "Sua reserva" não tem cabeçalho.** `ReservaTokenPage.tsx` abre direto no cartão
   "Sua reserva": sem logo, sem nome do estabelecimento e sem caminho para agendar de novo ou ver as
   outras reservas. Quem chega pelo e-mail fica num beco. (O "‹ Minhas reservas" só aparece quando a
   tela foi aberta pela lista, `ReservaTokenPage.tsx:111-115`.)
3. **#149 — A ajuda (`InfoTooltip`) estoura a largura no celular.** O balão é `absolute left-0 w-56`
   (`InfoTooltip.tsx:15-20`), ancorado na borda esquerda do "?": com o ícone perto da direita da tela
   ele vaza (o `overflow-x-hidden` do `AppLayout.tsx:93-96` só esconde o vazamento, cortando o
   texto). E ele abre só por hover/foco: no toque, abre e fecha de forma imprevisível e não há como
   fechar de propósito.
4. **#150 — O menu inferior do celular tem abas demais.** A barra (`AppLayout.tsx:172-203`) divide a
   largura em colunas iguais para **8 abas** com o acesso liberado (6 do módulo + Recebimentos +
   Assinatura); os rótulos de `10px` ficam truncados e o alvo de toque estreito.

## Resultado esperado (critérios de aceite)

**E-mail (#154)**
- **C1.** Com a cor **branca neutra** (a mesma regra da `core/0015`: todo canal `≥ 0xF0`, sem matiz),
  o botão sai **preto com texto branco**, como o botão primário da web para esse estabelecimento.
- **C2.** Com outra cor **quase branca** — contraste contra o fundo branco do e-mail **abaixo de
  1,6:1** (ex.: `#FFD700` 1,40, `#FACC15` 1,53, cremes e pastéis) —, o botão mantém a cor da marca e
  ganha uma **borda de 1 px na cor do texto** sobre ele. Cores de marca médias continuam **sem borda**
  (ex.: `#0EA5E9` 2,77, `#22C55E` 2,28, `#F97316` 2,80, o padrão `#6366F1` 4,47): o preenchimento já
  se distingue do fundo, e o texto já tem contraste pelo `corTextoSobre`. *(Ajuste da crítica: o
  limiar de 3:1 da WCAG 1.4.11 contornaria de preto metade das marcas — a 1.4.11 não exige contorno
  num botão identificado pelo próprio rótulo.)*
- **C3.** Logo abaixo do botão, a linha **"Ou copie e cole este endereço no navegador:"** com **o
  link em texto** num parágrafo próprio, quebrando em qualquer ponto para não alargar o e-mail — o
  mesmo texto e a marcação dos e-mails do core (`core/onboarding/emails/montarEmailConfirmacao.ts:61-62`,
  `core/auth/emails/montarEmailRedefinicaoSenha.ts:68-69`), mais os fallbacks de quebra do Outlook. Vale para os três tipos que já têm o link: confirmação,
  lembrete e reagendamento. Cancelamento e reembolso continuam sem link.
- **C4.** A faixa de identidade e a versão em texto puro não mudam (o texto puro já leva o link).

**Tela da reserva (#153)**
- **C5.** A tela "Sua reserva" ganha, no topo, a **identidade** do estabelecimento (logo, se houver,
  e nome), no mesmo desenho do cabeçalho da página de agendamento. Sem logo e sem nome (personalização
  ainda não carregada ou indisponível), a identidade não aparece — nada de cabeçalho vazio. O logo ao
  lado do nome tem `alt=""` (o nome já está escrito; leitor de tela não repete).
- **C6.** Abaixo da reserva, duas ações de texto no padrão iOS do `agendar`: **"Agendar outro
  horário"** (vai para `/:slug`) e **"Minhas reservas"** (vai para `/:slug/minhas-reservas`). A
  segunda some quando a tela foi aberta pela lista (o "‹ Minhas reservas" do topo já faz isso). A
  primeira some com a reserva em `hold` (pagamento em andamento): oferecer "outro horário" ali sugere
  que a reserva atual não vale.
- **C7.** Com a **assinatura vencida** (a rota do token segue viva pela carve-out de 90 dias, mas a
  personalização responde `402`), as duas ações **não aparecem**: as duas telas de destino mostrariam
  "agendamento indisponível". A tela continua permitindo ver e cancelar, como hoje.
- **C8.** A tela **não** passa a ler a sessão do consumidor (`useSessaoConsumidor`): o
  `minhasReservas.gate.spec.ts` continua verde. Sem sessão, "Minhas reservas" leva à tela que já
  existe ("Entre para ver suas reservas").

**Ajuda do painel (#149)**
- **C9.** O balão de ajuda **cabe na tela**, com 8 px de folga das bordas, em qualquer posição do
  "?" e em telas a partir de 320 px. Ele se desloca na horizontal; a largura é a menor entre 14rem e
  a da tela menos as folgas.
- **C10.** Tocar no "?" **abre** o balão, e tocar de novo **fecha** — sem piscar: os eventos que o
  toque emula (`mouseenter`, `focus`) não podem cancelar o clique do mesmo gesto. Ele fecha também
  com Esc, tocando fora ou tirando o foco. No desktop, o hover do **mouse** abre e a saída fecha;
  clicar fixa o balão aberto até um segundo clique. No teclado, o foco abre e Enter fixa/fecha.
- **C11.** O "?" aponta para o texto por `aria-describedby`, e o balão segue `role="tooltip"`.

**Menu inferior do celular (#150)**
- **C12.** Com até **5** abas, a barra mostra todas, como hoje (é o caso do acesso bloqueado: 2).
- **C13.** Com mais de 5, a barra mostra **4 abas fixas** — Agenda, Serviços, Profissionais e
  Disponibilidade — e uma quinta, **"Mais"**, que abre um `BottomSheet` com as demais
  (Personalização, Configurações, Recebimentos, Assinatura), cada uma com ícone e rótulo, numa lista
  de alvos de 44 px. Tocar numa delas navega e fecha a folha.
- **C14.** "Mais" fica **ativo** (mesmo indicador das outras abas) quando a rota atual é uma das
  abas escondidas nele.
- **C15.** As regras de hoje continuam: as abas do módulo somem no bloqueio e as de conta ficam; a
  navegação do desktop não muda; "Pagamentos" segue só no desktop.

## Escopo
- Dentro: os quatro itens acima.
- Fora:
  - **Faixa de identidade do e-mail com cor branca** — continua branca com texto escuro (decisão da
    `core/0015`: legível, e ninguém pediu). Se o Augusto quiser a faixa preta também, é uma linha
    a mais no mesmo ponto; fica como pergunta no gate.
  - Botão "à prova de Outlook" (VML) — fora desde a `agendamento/0015`.
  - Lacunas de acessibilidade do `BottomSheet` (sem *focus trap*, sem botão de fechar) — são de
    todas as folhas; ver Riscos.
  - Infra de teste de componente no painel/agendar (#58).
  - Os outros itens da seção AJ (#151, #152, #155).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** nenhuma consulta nova. O e-mail continua lendo a personalização por
  `{ tenantId }` (`obterPersonalizacao`, já testado). A tela da reserva reaproveita a
  `GET /personalizacao` do slug que o `TemaTenant` já busca (mesma query, mesmo cache). Painel: só
  front, sem chamada nova.
- **Entitlement:** nenhuma rota nova nem mudança de portão. A tela da reserva **respeita** o portão
  existente: esconde as ações quando a personalização devolve `402 ENTITLEMENT_REQUIRED` (C7), em vez
  de levar o cliente a duas telas fechadas. A rota do token segue na carve-out, sem mudança.
- **Superfície:** pública (agendar) e privada (painel), sem endpoint novo. No e-mail, a cor continua
  passando por `CorHex` antes de virar CSS (`corSegura`), a borda e o fundo novos saem de constantes
  ou da mesma cor validada, e o link continua passando por `escapar()` nos dois lugares em que
  aparece (o `href` e o texto). Nada digitado pelo consumidor entra no e-mail (0021).

## Impacto por app
- api: `RenderizarNotificacaoService` — cor do botão, borda condicional e o link em texto. Testes.
- painel: `InfoTooltip` (posição + toque + Esc + aria) e `AppLayout` (barra inferior com "Mais").
  Lógica pura em `src/lib/` com testes.
- agendar: `ReservaTokenPage` — identidade no topo e as duas ações, escondidas no `402`.
- contracts (@aurea/contracts): `ehBrancoNeutro` sobe de `@aurea/ui` para `core/cor.ts`, ao lado de
  `corTextoSobre` — a api precisa da MESMA regra da web e não pode importar `@aurea/ui`.
- ui: `cor.ts` passa a importar `ehBrancoNeutro` de `@aurea/contracts` e o reexporta (API pública
  inalterada).

## Contratos de API envolvidos
Nenhum novo. Só a função pura `ehBrancoNeutro` muda de pacote.

## Notificações (WhatsApp / e-mail)
E-mails de confirmação, lembrete e reagendamento: botão com contraste garantido e link em texto.
WhatsApp não muda.

## Riscos / questões em aberto
- **R1 (decisão do gate) — quais 4 abas ficam fixas no celular.** Proposta: Agenda, Serviços,
  Profissionais e Disponibilidade (uso diário); Personalização e Configurações (mexidas uma vez) vão
  para o "Mais" com as de conta.
- **R2 (decisão do gate) — faixa do e-mail com cor branca** (ver "Fora").
- **R3.** O balão de ajuda dentro de um `BottomSheet` (o `transform` da folha e o `overflow-y-auto`)
  pode ser cortado na vertical. Hoje os `Campo dica=` estão em páginas, não em folhas; o
  deslocamento horizontal é calculado contra a viewport, o que vale nos dois casos.
- **R4.** O `BottomSheet` não tem *focus trap* nem devolve o foco ao fechar, nem folga para a área
  segura do iPhone. O "Mais" herda isso, como as outras cinco folhas do painel. Não piora; fica
  registrado.
- **R5.** "Minhas reservas" aparece também para quem nunca entrou: a tela da reserva não pode ler a
  sessão (carve-out). Sem sessão, o destino diz "Entre para ver suas reservas" e leva à página de
  agendamento, onde está o "Entrar" — dois toques. Aceito: é o caminho que o pedido descreve.
- **R6.** Com a personalização ainda em cache (5 min) e a assinatura vencida nesse meio-tempo, as ações
  aparecem e o destino mostra "agendamento indisponível". Não bloqueia nada; aceito.
- **R7.** Com 5 colunas em 320 px, "Disponibilidade" ainda trunca. Melhora muito sobre 8 colunas;
  não some.
- **R8.** O balão é posicionado na abertura e só na horizontal; rolar com ele aberto não o
  reposiciona, e um "?" colado no topo da tela pode ter o balão cortado em cima. Os "?" estão em
  rótulos de formulário, longe do topo.
