# [0047] Fundação visual e repaginação do agendar

- Status: concluída (aprovada em 2026-11-16 com D1–D5 como recomendados; validada no browser pelo Augusto e mergeada em `staging` em 2026-11-17)
- Tipo: melhoria (rodada 1 da repaginação de UX/UI do Aurea)
- Eixo: core (design system: `packages/config`, `packages/ui`), com um campo novo na Personalização do módulo
  agendamento (como a `core/0003` e a `core/0015` fizeram com a cor)
- Apps afetados: [x] api  [x] painel (só a Personalização)  [x] agendar  [x] contracts  [x] ui  [x] config

- Origem: pedido do Augusto em 2026-11-16 ("repaginação nos estilos da aplicação como um todo… parametrizações de
  estilos próprios mais elegantes"), com wireframes e animações validados **antes** no
  [Laboratório do Agendar](https://claude.ai/artifact/XssyULKdRGPjUS7HCCskPn) (cópia em
  [`referencia/laboratorio.html`](./referencia/laboratorio.html)). Ordem combinada: **agendar primeiro**; painel e
  admin são as rodadas seguintes, com specs próprias.

## Problema / motivação

| O que acontece hoje | Onde |
|---|---|
| O preset declara **Inter**, mas nenhuma app carrega a fonte: tudo sai na fonte do sistema (Segoe no Windows, Roboto no Android). | `packages/config/tailwind/preset.js:45-47`, `apps/*/index.html` |
| Não há tokens de forma nem de movimento: raio, sombra e duração são os padrões do Tailwind, escolhidos tela a tela (`rounded-2xl`, `rounded-lg`, `duration-300`). O mesmo `CARTAO` está copiado em quatro páginas do agendar. | `AgendarPage.tsx:84`, `MinhasReservasPage.tsx:22`, `ReservaTokenPage.tsx:32`, `RetornoPagamentoPage.tsx:25` |
| Nenhuma animação além de `transition-colors`/`opacity`, e nenhum tratamento de `prefers-reduced-motion`. A troca de passo do agendar é um corte seco; o carregamento é o texto "Carregando…". | `AgendarPage.tsx:1405` |
| A rampa `primaria` tem 5 tons (50/100/400/500/600). Faltam os tons intermediários e escuros para hierarquia (fundos sutis, bordas, texto forte). | `preset.js:23-29`, `packages/ui/src/cor.ts` |
| A personalização do estabelecimento só muda a cor e o fundo. Todo estabelecimento tem o mesmo "jeito" de cartão e botão. | `PersonalizacaoInput` (`packages/contracts/src/modules/agendamento/index.ts:964`) |
| No agendar, o botão principal (Finalizar, Confirmar) fica no fim da rolagem, longe do polegar; o que já está no carrinho é um cartão no topo que empurra a escolha para baixo. | `AgendarPage.tsx` (`JaNoCarrinho`, `:1368`) |
| O hold de 5 minutos existe e a api devolve `expiraEm`, mas a tela só diz "Confirme em alguns minutos". A pessoa não sabe quanto tempo tem. | `HoldCriado.expiraEm` (`index.ts:661`), `AgendarPage.tsx:961` |

## Resultado esperado (critérios de aceite)

**Tokens (`packages/config`, `packages/ui`)**

1. **C1 — Rampa 50–950.** O preset passa a ter `primaria-50…950` (11 tons), cada um `var(--cor-primaria-N, <fallback>)`
   com fallback no índigo atual (os 5 que já existem mantêm o fallback **exato** de hoje). `derivarRampa`/`varsDaRampa`/
   `VARS_RAMPA` passam a emitir os 11 tons. Continuam valendo: 500 = cor-base; 600 escurecido até AA (4,5:1) contra o
   100; as duas cores de texto por contraste; a rampa monocromática do branco (core/0015) com os tons novos constantes;
   a validação por `CorHex` antes de qualquer saída. Sem var setada (painel e admin de hoje), toda classe existente
   renderiza pixel a pixel igual. Os 5 tons de hoje não mudam de valor para nenhuma cor. A luminosidade cai de 50 a 950
   em ordem **não estrita** (cores quase pretas colapsam do 500 em diante; a rampa do branco segue a exceção da
   core/0015, com 700–950 em `#000000`).
2. **C2 — Forma.** Três raios por CSS var — `--raio-sm`, `--raio-md`, `--raio-lg` — e o raio do botão, `--raio-botao`,
   expostos no preset como `rounded-forma-sm|md|lg|botao`. A função `varsDaForma(forma)` (em `@aurea/ui`) devolve os
   valores **fixos** de cada forma: reta 4/6/10 px (botão 6), suave 10/14/20 (botão 14), redonda 14/20/28 (botão
   999px). Entrada fora do enum ⇒ suave. Nenhum valor vindo da api chega ao CSS sem passar por esse mapa.
3. **C3 — Movimento.** Tokens no preset: durações `instante` 100ms, `rapida` 160ms, `base` 240ms, `lenta` 360ms,
   `rola` 420ms; curvas `saida` `cubic-bezier(.22,1,.36,1)`, `entrada` `cubic-bezier(.55,0,1,.45)`, `mola`
   `cubic-bezier(.34,1.56,.64,1)`; keyframes e classes `animate-*` para entrar/sair de tela (direcional), subir em
   cascata (40 ms por item, até 6), pulso, tremor, brilho do esqueleto, traço do check e progresso lento.
4. **C4 — Movimento reduzido.** Com `prefers-reduced-motion: reduce`, nada se desloca, escala ou treme: ficam só
   mudanças de opacidade e cor (as animações usam `motion-safe:` ou zeram o deslocamento por var). O brilho do esqueleto
   para.
5. **C5 — Fonte.** O agendar carrega **Inter** (texto) e **Inter Tight** (títulos e valores) **da própria origem**
   (pacotes `@fontsource-variable`, sem chamada a terceiros), com `font-display: swap`. O preset ganha só a família
   `titulo`; a `sans` do preset não muda (o agendar põe a Inter Variable na frente no próprio `tailwind.config`).
   Painel e admin continuam como hoje nesta rodada (D1), sem nenhuma regra de CSS alterada.

**Personalização (contracts, api, painel)**

6. **C6 — Campo `forma`.** `Forma = z.enum(["reta","suave","redonda"])`, `FORMA_PADRAO = "suave"`.
   `PersonalizacaoInput.forma` **opcional** (o `.strict()` continua): ausente ⇒ a api não mexe na forma gravada (um
   painel antigo em cache que salva a cor não volta a forma para suave); na criação da linha, vale o default da coluna.
   `Personalizacao.forma` (e, por extensão, `PersonalizacaoPublica.forma`) é obrigatório na saída. A api grava e lê a
   coluna nova; valor desconhecido no banco sai como `"suave"`. `PUT` com `forma` fora do enum ⇒ `400`.
7. **C7 — Painel.** A Personalização ganha a seção **Forma** (três botões, como o Fundo da página), entra no
   "Alterações não salvas" e no modal de confirmação ("Forma: Suave → Redonda"), e a prévia aplica a forma escolhida.
   O tema do painel logado **não** aplica a forma nesta rodada.

**Agendar (o fluxo público)**

8. **C8 — Tema.** O `TemaTenant` aplica a forma do estabelecimento no root junto com a rampa (e limpa as duas no
   desmonte e no `TENANT_NOT_FOUND`, como já faz com a cor).
9. **C9 — Cabeçalho e progresso.** Cabeçalho compacto (logo, "Agende seu horário", nome; Entrar à direita como link) e
   progresso em 4 segmentos (Serviço, Profissional, Horário, Seus dados) com o nome do passo e "N de 4". O passo de
   opções conta como Serviço; a revisão conta como Seus dados.
10. **C10 — Listas.** Serviço e profissional viram cartões em que o cartão inteiro é o alvo (≥ 56 px de altura), com
    preço à direita em números tabulares e o selo de promoção atual. O profissional ganha um círculo com as iniciais
    (não há foto no cadastro).
11. **C11 — Carregando.** As listas de serviço, profissional e horários mostram um **esqueleto** com a forma do conteúdo
    no lugar de "Carregando…", e o conteúdo entra em cascata.
12. **C12 — Troca de passo.** Avançar desliza a tela nova da direita; voltar, da esquerda (sai em 140 ms com a curva de
    entrada, entra em 240 ms com a de saída). Sem cortes secos entre passos.
13. **C13 — Horários.** A grade agrupa por período — **Manhã** (antes de 12h), **Tarde** (12h–18h), **Noite** (18h em
    diante) —, só os períodos com horário. O horário que coincide com o carrinho (o "apagado" de hoje) fica com borda
    tracejada e a mesma explicação. O horário tocado se preenche com a cor e um pulso de mola antes de avançar.
14. **C14 — Barra do carrinho (muda comportamento, D5).** Com algo no carrinho, uma barra fixa embaixo mostra "N
    serviço(s) · X min", o total e a ação do passo: nos passos de escolha, **Ver** (vai à revisão); na revisão,
    **Finalizar**. No passo de dados a barra mostra **só** o resumo e o total, sem botão: o confirmar/pagar continua
    **um único** `type="submit"` no fim do formulário, como hoje (Enter, `noValidate`, `FormData` e o erro junto do
    botão intactos; achados 2, 3 e 6 da crítica). O cartão "Já no carrinho" do topo sai. O total rola dígito a dígito
    quando muda. A barra respeita a área segura do iPhone e não cobre o último item da lista (a rolagem reserva o
    espaço dela).
15. **C15 — Revisão.** Cada item mostra nome, dia e hora e preço; tocar abre os detalhes (profissional, duração, opções,
    preço cheio riscado) e a ação **Remover**, com a altura animada. O aviso de item que mudou (`Refazer`, 0052) fica
    sempre visível, nunca escondido no recolhido.
16. **C16 — Tempo reservado (muda comportamento, D4).** No passo de dados, um anel e `m:ss` mostram o tempo até o
    `expiraEm` do hold. Chegando a zero, o texto passa a "O tempo para confirmar acabou." e nada mais muda: confirmar
    continua possível, e quem decide é a api (que já responde `HOLD_EXPIRADO` com a mensagem de hoje). `expiraEm`
    inválido ou ausente ⇒ o anel não aparece e a frase de hoje fica. Depois da primeira ida ao pagamento o anel some:
    a api estende o hold ao iniciar o pagamento (`IniciarPagamentoService.ts:308-311`) e o `expiraEm` local fica velho.
17. **C17 — Erro e confirmação.** O erro de campo aparece no próprio campo (como hoje) e o campo treme uma vez.
    Confirmar mostra uma barra fina no botão que avança devagar até ~70% e completa quando a resposta chega; o texto
    continua "Confirmando…"/"Abrindo o pagamento…".
18. **C18 — Sucesso.** Ao chegar na página da reserva **logo depois** de confirmar (estado de navegação), o check é
    desenhado (círculo, depois o traço), uma vez: o estado é limpo depois, e recarregar a página não anima de novo.
    Abrir a mesma reserva por link ou por Minhas reservas não anima.
19. **C19 — Entrar.** A folha "Entrar" (e só ela nesta rodada) fecha também ao arrastar para baixo mais de 90 px
    (`BottomSheet` com a prop opcional `arrastavel`; o painel não muda).
20. **C20 — Demais telas.** Minhas reservas, a página da reserva, o retorno do pagamento e as telas de indisponível
    usam o mesmo cartão, a mesma tipografia e o esqueleto no carregamento. Nenhum texto, estado ou ordem de retorno
    travado pelos gates do agendar muda.
21. **C21 — Acessibilidade.** Alvos de toque ≥ 44 px; foco visível em tudo que é tocável; contraste AA para texto (o
    600 continua sendo o tom de texto/link); o anel do tempo tem `role="timer"` e texto legível; a barra do carrinho não
    rouba o foco.

## Escopo

- **Dentro:** tokens de cor, forma, movimento e tipo no preset e em `@aurea/ui`; componentes novos reutilizáveis em
  `@aurea/ui` (`Esqueleto`, `NumeroRolante`, `CheckDesenhado`, `ProgressoPassos`, `AnelTempo`); props opcionais em
  componentes compartilhados (`GradeHorarios.agruparPorPeriodo`, `BottomSheet.arrastavel`) sem mudar o padrão; o campo
  `forma` de ponta a ponta; a repaginação das telas do `apps/agendar`.
- **Fora:** repaginar o painel e o admin (rodadas seguintes); aplicar a forma no painel logado; carregar Inter no painel
  e no admin (D1); tema escuro; fonte por estabelecimento; foto de profissional; biblioteca de animação (decisão do
  laboratório: CSS puro); qualquer mudança de regra de agenda, preço, hold ou pagamento.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o único dado novo é `forma`, uma coluna de `PersonalizacaoAgendamento` (PK `tenantId`).
  Escrita pelo `AtualizarPersonalizacaoService` existente, com o tenant da sessão (`withTenant`); leitura pelo
  `personalizacaoSelect` existente, por `tenantId`, nas duas superfícies. Nenhuma consulta nova.
- **Entitlement:** nenhuma rota nova. `GET/PUT /personalizacao` seguem atrás do `ensureEntitlement("agendamento")` do
  router privado; a rota pública segue com o `comEntitlement`. A Personalização continua sem `ensurePapel` (qualquer
  papel da equipe edita, como hoje — D3).
- **Superfície:** pública (o agendar lê `forma` na `PersonalizacaoPublica`) e privada (o painel grava).
  - A resposta pública ganha só um enum de 3 valores, sem dado sensível.
  - **CSS não vem da api:** o agendar e o painel traduzem `forma` por `varsDaForma`, um mapa fixo com fallback; o
    valor recebido nunca é interpolado em CSS (mesma barreira que `derivarRampa` é para a cor).
  - A entrada é `z.enum` dentro do `PersonalizacaoInput.strict()`; a saída da api normaliza valor desconhecido.
  - O contador lê `expiraEm` que a api já devolve; não há chamada nova, e a decisão de expirar continua no servidor.
  - As fontes são servidas pela própria origem: nenhuma requisição a terceiros entra no link público.
  - Rate-limit e anti-abuso das rotas públicas não mudam.

## Impacto por app

- **contracts:** `Forma`, `FORMA_PADRAO`, campo em `PersonalizacaoInput`/`Personalizacao`.
- **config:** preset (rampa 50–950, `rounded-forma-*`, durações, curvas, keyframes, `font-titulo`).
- **ui:** `cor.ts` (rampa 11 tons), `forma.ts` (`varsDaForma`, `VARS_FORMA`), componentes novos, props opcionais.
- **api:** coluna + migração, serviço de escrita, select e mapeamento; testes das chaves.
- **painel:** seção Forma na Personalização, diff e prévia.
- **agendar:** fontes, CSS base, tema, todas as páginas do fluxo.

## Contratos de API envolvidos

- `GET/PUT /modules/agendamento/personalizacao` (privadas) e
  `GET /modules/agendamento/public/:slug/personalizacao`: ganham `forma`. Nada mais muda.
- `POST …/public/:slug/holds` (já devolve `expiraEm`): só passa a ser lido pelo agendar.

## Notificações (WhatsApp / e-mail)

Nenhuma. (A identidade visual dos e-mails, `agendamento/0015`, não usa a forma nesta rodada.)

## Decisões para o gate

- **D1 — Fonte só no agendar nesta rodada.** Carregar Inter no painel e no admin muda a renderização de todas as telas
  deles; isso fica para as rodadas deles. *Recomendado.*
- **D2 — Componentes compartilhados mudam só por opção.** `Button`, `BottomSheet`, `GradeHorarios` e `SeletorHorario`
  são usados pelo painel (35, 10, 1 e 1 arquivos). Tudo que é novo entra por prop opcional ou por CSS var com fallback
  igual ao visual de hoje, para o painel não mudar sem querer. *Recomendado.*
- **D3 — Quem edita a forma.** Qualquer papel, como o resto da Personalização (não há `ensurePapel` lá hoje).
  *Recomendado: manter.*
- **D4 — Contador chegando a zero.** Só informa ("O tempo para confirmar acabou."); não bloqueia o botão nem recomeça
  sozinho. A api decide, como hoje. *Recomendado.*
- **D5 — Mudanças de comportamento.** A barra fixa (C14) e o contador (C16) foram propostos no laboratório como "precisa
  de spec". O Augusto aprovou o laboratório ("tá ótimo, pode seguir"); confirmar aqui que vale para os dois.

## Riscos / questões em aberto

- **R1 — Gates do agendar casam texto do fonte.** `minhasReservas`, `pagamento`, `reservaToken` e `submissoes` leem o
  código das páginas (ordem de retornos, textos, quem escreve). A repaginação mexe nesses arquivos; cada tarefa roda os
  gates. Mover marcação para componentes não pode mudar a ordem dos `return` nem as strings travadas.
- **R2 — `AgendarPage.tsx` tem 1444 linhas.** Extrair os componentes visuais para `src/components/fluxo/` antes de
  restilizar reduz o risco; a lógica (estado, mutations, `finalizar`, `enviarDados`) fica onde está.
- **R3 — Relógio do aparelho.** O contador usa o relógio do celular contra o `expiraEm` do servidor. Um relógio adiantado
  mostra menos tempo do que há (inofensivo); atrasado, mais. O texto nunca promete reserva: quem decide é a api.
- **R4 — Barra fixa e teclado.** No iOS, com o teclado aberto no passo de dados, uma barra `fixed` pode subir junto ou
  cobrir o campo. Por isso, no passo de dados a barra não tem ação (C14) e some enquanto o teclado está aberto
  (`visualViewport` menor que a janela), sem depender de foco, que no iOS não chega ao botão tocado.
- **R6 — `transform` quebra `fixed`.** A animação de troca de passo usa `transform`; um ancestral com `transform` vira o
  bloco de contenção de filhos `fixed` (o seletor de país do telefone em tela cheia, `combobox.tsx:32-33,236`). As
  animações terminam em `transform: none`, sem `fill-mode: forwards`, e a classe sai no `animationend`; a barra do
  carrinho é renderizada fora do contêiner animado.
- **R5 — Peso das fontes.** Inter + Inter Tight variáveis somam algumas dezenas de KB (subconjunto latin). Aceitável;
  medir no build.
