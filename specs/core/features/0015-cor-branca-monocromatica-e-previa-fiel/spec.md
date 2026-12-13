# [0015] Cor branca vira tema monocromático e a prévia fica fiel à tela do cliente

- Status: concluída
- Tipo: melhoria
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [x] ui

> Pedido do Augusto (2026-09-24), duas melhorias num mesmo tema: como a cor do estabelecimento
> aparece. O `agendar` não muda uma linha: ele consome a rampa de `@aurea/ui` e herda o item 1.

## Problema / motivação

### 1. Branco como cor principal deixa a interface cinza e invisível

`derivarRampa` (`packages/ui/src/cor.ts:153-176`) trata toda cor do mesmo jeito: o shade 500 **é**
a cor escolhida, e os outros shades saem dela por luminosidade. Com `#FFFFFF`:

- o **botão principal** (`button.tsx:20-21`) fica `bg-primaria-500` = **branco sobre fundo
  branco**, sem borda;
- o **botão de contorno** e as seleções (`border-primaria-500`: `grade-horarios.tsx:56`,
  `seletor-dia.tsx:133`, abas do painel) ficam com **borda branca**, invisível;
- todo `text-primaria-600` (31 usos) sai **cinza**: o `c600Legivel` escurece o branco só até
  passar em AA, e o branco não tem matiz para preservar;
- o dia selecionado e a marcação de "tem horário" no `SeletorDia` somem.

O que se espera de "cor branca" é o que o iPhone faz: tema **monocromático**, com preenchimento
**preto**, contorno **preto** e texto **preto**.

### 2. A prévia da personalização mostra uma faixa colorida que a tela real não tem

A prévia (`PersonalizacaoPage.tsx:442-453`) desenha o cabeçalho como uma **faixa
`bg-primaria-500`**, com o logo numa caixinha `bg-white/90`. Na tela do cliente
(`apps/agendar/src/pages/AgendarPage.tsx:195-212`), o cabeçalho é um **cartão branco**: o logo
aparece solto (`rounded-lg object-contain`, sem fundo) e o nome fica em `text-primaria-600`. Há
**uma cor ao redor do logo que o cliente nunca vê**, e com o item 1 ela ficaria preta.

## Resultado esperado (critérios de aceite)

1. **C1:** com a cor principal **branca**, a rampa sai monocromática:
   - `500 = #000000`, preenchimento e contorno pretos, texto branco sobre ele;
   - `600 = #1F1F1F`, que é o hover e o texto de destaque;
   - `400 = #1F1F1F`, para o anel de foco e as bordas de horário disponível e de plano em
     destaque. Na 1ª versão da spec ele era `#404040`, que a crítica mostrou ficar visivelmente
     cinza nas bordas (achado 6). O pedido é preto, não cinza;
   - `100 = #E5E5E5` e `50 = #F5F5F5`, os tints neutros de hover e de selecionado.
2. **C2:** "branco" é **branco neutro**: todo canal `≥ 0xF0` e diferença entre canais `≤ 0x0A`
   (de `#F0F0F0` a `#FFFFFF`, sem matiz). Um creme (`#FFF8E7`), um amarelo-claro ou um
   cinza-claro com matiz **não** entram (D2).
3. **C3:** **nenhuma outra cor muda**. Para toda cor fora do C2, a rampa é idêntica à de hoje, e
   um teste trava isso com as amostras da suíte atual.
4. **C4:** o painel e o `agendar` herdam o C1 sem código próprio: os dois já aplicam
   `varsDaRampa`, que chama `derivarRampa`.
5. **C5:** o cabeçalho da prévia espelha o da tela real: um **cartão** arredondado **dentro** da
   área com o fundo decorativo (como o `CARTAO` em `AgendarPage.tsx:36,194-195`), com o logo sem
   fundo nem faixa e o rótulo e o nome em `text-primaria-600`.
6. **C6:** com o item 1, a prévia de um estabelecimento branco mostra o tema preto, igual à tela
   real.

## Escopo
- **Dentro:** `derivarRampa` (`packages/ui/src/cor.ts`) + `cor.spec.ts`; o cabeçalho da prévia em
  `PersonalizacaoPage.tsx`.
- **Fora:**
  - **E-mails** (spec `module:agendamento/0015`). O template usa a cor crua do tenant numa faixa
    `bgcolor` com `corTextoSobre`: branco vira faixa branca com texto escuro, legível, e ela não
    passa pela rampa. Mexer ali é outra superfície e ninguém pediu.
  - **Preto como cor principal** e outras cores extremas. Hoje o preto já sai preto, e não houve
    queixa.
  - **O seletor de cor** continua mostrando `#FFFFFF`. O que se grava é a escolha do lojista; o
    tema monocromático é só como ela é **renderizada**.

## Decisões

- **D1: resolver na rampa, não em cada componente.** Um `if (branco)` em cada botão ou seletor
  seria espalhar a regra por 60 usos de `primaria-*`. A rampa é o ponto único que painel,
  `agendar` e prévia já consomem (fonte única, item #23).
- **D2: faixa estreita e neutra, e não "qualquer cor muito clara".** O pedido é "branco", e
  "não deve alterar as demais cores". Estender a regra a qualquer cor clara (um amarelo-claro,
  por exemplo) trocaria a marca de outro lojista por preto sem ele pedir. A tolerância
  (`#F0F0F0` para cima, sem matiz) existe porque o seletor de cor do sistema produz valores
  como `#FEFEFE`, e o lojista que "escolheu branco" não deve cair num tema cinza por isso.
- **D3: a exceção a `c500 = base`.** Desde a 0008 o 500 **é** a cor do lojista. Aqui ele deixa
  de ser, e só neste caso, porque o branco como *preenchimento* é justamente o defeito. Isso fica
  escrito no código e travado por teste.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** não se aplica. É derivação pura de cor, sem dado nem consulta. A
  prévia já mostra só a personalização do tenant logado.
- **Entitlement:** não se aplica. Nenhuma rota nova nem alterada.
- **Superfície:** a barreira da invariante 3 **se mantém**: `derivarRampa` continua validando
  com `CorHex` antes de qualquer conta (`cor.ts:158-159`), e o ramo novo só devolve **constantes**
  `#RRGGBB`. O teste "todo valor é `#RRGGBB`, mesmo para entrada hostil" (`cor.spec.ts:35`)
  continua cobrindo, e passa a incluir `#FEFEFE`.

## Impacto por app
- api: nenhum.
- painel: `PersonalizacaoPage.tsx` (cabeçalho da prévia). Herda o C1 pelo `TemaPainel`.
- agendar: nenhum código. Herda o C1 pelo `TemaTenant`.
- contracts: nenhum.
- ui: `cor.ts`, `cor.spec.ts`.

## Contratos de API envolvidos
Nenhum.

## Notificações (WhatsApp / e-mail)
Nenhuma. O e-mail está fora, ver Escopo.

## Riscos / questões em aberto
- **R1: o fundo decorativo segue a rampa, e passa a ficar cinza neutro.** ~~O fundo não vem da
  cor principal~~. Isso era **falso** e foi o NO-GO da crítica: `fundoPreset`
  (`packages/ui/src/fundo.ts:8-11,18`) mistura o 500 e o 400 da rampa no fundo e no padrão.
  - **Hoje, com branco:** os padrões `grade`, `bolhas` e `ondas` saem brancos sobre branco, ou
    seja, **invisíveis**. O lojista escolhe um padrão e não vê nada.
  - **Com a rampa preta:** o fundo base vira `#EDEDED` (7% de preto sobre branco) e o padrão sai
    em cinza. Continua sendo tema monocromático, e o padrão escolhido **passa a aparecer**. O
    preset `aurea` (limpo) não muda.
  - **Decisão (D4):** aceitar, porque é a consequência coerente do tema monocromático e conserta
    um padrão hoje invisível. Manter o fundo branco só no caso do branco exigiria um segundo ramo
    em `fundo.ts` e deixaria o padrão invisível de novo. Entra no teste manual.
- **R3: `#EFEFEF` e cinzas-claros abaixo da faixa** continuam com o tema quase invisível de hoje.
  A faixa é estreita de propósito (D2), e fica registrado.
- **R4: o seletor mostra branco e a prévia mostra preto.** A dica "A cor que pinta os botões"
  engana nesse caso. A prévia, agora fiel, é o que mostra a verdade. Uma linha de aviso sob o
  seletor fica como melhoria futura, não pedida.
- **R5 (pré-existente, vai para o roadmap):** `primaria-200/800/900` não existem no preset
  (`packages/config/tailwind/preset.js`), então as classes que os usam não geram CSS. É o mesmo
  tipo de falha silenciosa do #27. Não tem relação com o branco.
- **R2: o rebuild de `@aurea/ui`.** Os apps leem o `dist` (`vite.config.ts:9`), então o pacote
  precisa ser buildado antes do teste funcional.
