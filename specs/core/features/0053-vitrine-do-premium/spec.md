# [0053] Vitrine do Premium e Recebimentos repaginada

- Status: em implementação (aprovada pelo Augusto em 2026-11-18)
- Tipo: melhoria
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

## Problema / motivação

Quem está no teste (plano Básico, `PLANO_TRIAL`) só descobre que uma função é Premium quando abre a tela dela e dá com o
convite do `RecursoTravado` (core/0039). O menu não diz nada, e o convite só diz "Disponível no plano Premium": não
mostra para que a função serve. Quem nunca usou uma promoção ou um lembrete não tem como imaginar o ganho.

Na mesma passada, a tela de Recebimentos (core/0020) ficou para trás: título pequeno (`TituloSecao`, h2) enquanto a
Agenda já tem o cabeçalho novo (0048, C9); o estado da conta é uma caixa colorida solta; e sem conta conectada o card
de ação fica vazio à esquerda, com um botão perdido à direita. A "Como funciona" é uma lista de tópicos crua.

Pedido do Augusto (2026-11-18), itens 2, 5 e 6 da rodada de ajustes do teste. Os itens 1, 3 e 4 estão na
`agendamento/0054`.

## Decisões (do Augusto, 2026-11-18)

- **D1 — O ícone do Premium no menu só aparece para quem não tem o plano.** Quem assinou vê o menu limpo. O ícone é o
  `Sparkles` do `SeloPlano`, para o lojista ligar um ao outro.
- **D2 — O "Como funciona" usa miniaturas desenhadas, não prints.** Mini-telas feitas em componente, com dados
  fictícios e na cor do estabelecimento (`primaria-*`), em 2 a 3 passos num painel. Prints reais envelhecem a cada
  repaginação; as miniaturas acompanham o tema.

## Resultado esperado (critérios de aceite)

1. **Ícone nas abas.** Toda aba cujo conteúdo é um recurso de plano (`RECURSOS_DE_PLANO`) leva o ícone `Sparkles`
   depois do rótulo **quando o recurso não está liberado** para o estabelecimento (módulo liberado e plano abaixo do
   mínimo). Hoje é só **Promoções**. Vale nas abas de cima (desktop) e na lista do "Mais"; na barra de baixo do
   celular, se um recurso de plano um dia virar fixa, o ícone vai como um ponto sobre o ícone da aba (a coluna não tem
   espaço ao lado do rótulo). O ícone tem nome acessível ("Premium"), e o traço da aba ativa se realinha quando o ícone
   aparece depois que a assinatura carrega.
2. **Sem ícone** com o plano (liberado), enquanto a assinatura carrega (nada pisca) e com o acesso bloqueado (aí as abas
   do módulo nem aparecem).
3. **Botão "Como funciona" no convite.** O `RecursoTravado` ganha um botão secundário "Como funciona", ao lado da ação
   do convite, **para todo recurso que tiver um demo cadastrado**. Recurso sem demo segue como hoje.
4. **O demo.** Abre um painel (`BottomSheet`) com título do recurso, 2 a 3 passos (`ProgressoPassos`), cada um com uma
   miniatura desenhada e uma frase curta em linguagem leiga. "Voltar" e "Próximo"; no último passo, a ação do convite
   ("Ver planos" ou "Mudar para o Premium", a mesma do `acaoDoConvite`). No primeiro passo o botão da esquerda é
   "Fechar". Fecha também no fundo e no Esc (o `BottomSheet` não tem X, e esta spec não mexe no `@aurea/ui`). Todo
   botão do convite e do demo é `type="button"`: o convite pode estar dentro de um `<form>` (Configurações, 0054).
5. **Demo das Promoções** (3 passos): criar a promoção (um formulário em miniatura: "20% de desconto, terças das 14h às
   17h"); o cliente vê o preço riscado no link de agendamento; os horários vazios da tarde enchem.
6. **As miniaturas são ilustração**, não tela: sem campo focável, sem link, `aria-hidden` no desenho e a frase do passo
   como texto de verdade. Dados fictícios fixos (nada do estabelecimento além da cor).
7. **Recebimentos com o cabeçalho novo.** Título `h1` e subtítulo no padrão da Agenda (0048, C9), por um componente de
   cabeçalho de página que a Agenda também passa a usar (mesma aparência que ela já tem).
8. **Estado da conta num card só.** O estado (ícone e cor do tom + título + explicação), a origem da conta
   (`rotuloOrigem`), a nota de papel do não-dono (`notaPapel`), as pendências, o aviso de suspensão e as ações ficam no
   mesmo card. Sem selo de texto do tom (o tom `neutro` cobre "Conecte sua conta" e "Cadastro em análise"). Sem conta conectada não sobra área vazia: a ação principal fica embaixo da
   explicação. O "atualizado em" só aparece quando existe.
9. **"Como funciona" em três itens com ícone** (lucide), em grade no desktop e em coluna no celular, com o mesmo texto
   de hoje.
10. **Nada de comportamento muda em Recebimentos.** Os 7 estados de `apresentarConta`, os retornos do Stripe
    (`retorno`, `expirado`), o vínculo (core/0041), o papel (não-dono sem ações) e os textos continuam; só a
    disposição e o visual mudam.

## Escopo

- Dentro: `AppLayout` (ícone nas abas), `RecursoTravado` (botão + demo), um registro de demos por recurso no painel com
  o demo das Promoções, um `CabecalhoPagina` usado na Agenda e em Recebimentos, e a `RecebimentosPage`.
- Fora:
  - o demo dos **Lembretes** (o recurso nasce na `agendamento/0054`, que cadastra o demo dele neste registro);
  - repaginar Assinatura e Conta (usam o mesmo padrão velho; ficam para uma rodada própria);
  - qualquer mudança em api, contratos ou textos da regra de plano.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** sem dado novo nem consulta nova. O ícone e o demo leem a assinatura que o painel já
  carrega (`GET /assinatura`, do tenant da sessão).
- **Entitlement:** nenhum portão muda. O ícone é só sinalização: o portão de verdade continua no `ensureRecurso` da api.
  A regra do ícone é a mesma função pura `recursoLiberado` do contrato (via `useRecurso`), então painel e api não
  discordam.
- **Superfície:** só privada (painel). Nada no agendar.

## Impacto por app

- api: nenhum.
- painel: `AppLayout`, `RecursoTravado`, componentes novos (`ComoFunciona`, miniaturas, `CabecalhoPagina`),
  `AgendaPage` (troca o cabeçalho inline pelo componente), `RecebimentosPage`.
- agendar: nenhum.
- contracts: nenhum (usa `RECURSOS_DE_PLANO` como está).

## Contratos de API envolvidos

Nenhum novo. Lê `GET /assinatura` (já existente) e `GET /recebimentos` (já existente).

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **Largura das fixas do celular.** O ícone ao lado do rótulo pode cortar "Promoções"; mas Promoções está no "Mais"
  desde a 0053 do agendamento. Se um recurso de plano virar fixa, o ícone vai como um ponto sobre o ícone da aba, não
  ao lado do rótulo.
- **Demo vira propaganda enganosa se a função mudar.** A miniatura das Promoções descreve o que a 0044 entrega
  (percentual, dias e horários, preço riscado no link). Quem mexer nas Promoções revisa o demo (comentário no registro).
