# Critique — [0015] Cor branca vira tema monocromático e a prévia fica fiel à tela do cliente

- **Veredito:** **NO-GO** (os ajustes são pequenos e locais; ver "O que destrava")
- **Confiança:** alta
- **Data:** 2026-09-24
- **Escopo lido:** `spec.md`, `plan.md`, `tasks.md`; `packages/ui/src/{cor.ts,cor.spec.ts,fundo.ts,button.tsx,seletor-dia.tsx,grade-horarios.tsx,index.ts}`;
  `packages/config/tailwind/preset.js`; `apps/painel/src/pages/agendamento/PersonalizacaoPage.tsx`;
  `apps/agendar/src/pages/AgendarPage.tsx`; `TemaTenant.tsx`; `TemaPainel.tsx`; todo uso de `primaria-*` e
  `--cor-primaria-*` em `apps/painel/src`, `apps/agendar/src`, `packages/ui/src`; CSS compilado do painel
  (`apps/painel/dist/assets/index-qvlo85gw.css`); `specs/system/roadmap.md` (#27).

O que motiva o NO-GO é a **premissa R1 da spec, que é falsa** (achado 1). Pela regra do
`spec-critique`, premissa ❌ ⇒ NO-GO. O resto do desenho está certo: resolver na rampa (D1) é o
ponto único de verdade, a barreira `CorHex` se mantém e o diagnóstico da prévia bate com o código.

---

## Achados

### 1. ❌ R1 é falsa: o fundo da página **é** tingido pela cor principal e fica cinza com o tema preto (bloqueante)

A spec diz, em R1: "O fundo da página não vem da cor principal. Vem do `fundoPreset` e dos
cartões brancos […] o tema preto não tira nada que ele tivesse." Só que o próprio `fundoPreset`
**lê a rampa**:

- `packages/ui/src/fundo.ts:18`: `BASE_SUTIL = color-mix(in srgb, var(--cor-primaria-500, …) 7%, #ffffff)`
- `fundo.ts:8-11`: `tinta(nivel, pct)` mistura `--cor-primaria-400/500` nos padrões `grade`
  (`:31`), `bolhas` (`:44-47`) e `ondas` (`:55`).
- O formulário diz isso ao lojista: `PersonalizacaoPage.tsx:343`, "tingido pela sua cor".

Com `#FFFFFF` hoje: `c500 = #FFFFFF`, então a base e os padrões saem **brancos** (invisíveis) e a
página é branca. Com a rampa proposta (`c500 = #000000`, `c400 = #404040`):

- a base vira 7% de preto sobre branco, ou **`#EDEDED` (cinza-claro)**, em toda a tela pública;
- a grade vira linhas pretas a 9%, e as bolhas/ondas viram manchas **cinza** (`#404040` a 13–24%).

Isso vale para o lojista branco que escolheu `grade`, `bolhas` ou `ondas`. O `aurea` ("limpo",
`fundo.ts:57-59`) devolve `{}` e não muda. Também vale para a prévia (`PersonalizacaoPage.tsx:456`).

Pode até ficar bonito (cartões brancos sobre `#EDEDED` lembram o fundo agrupado do iOS), mas é
uma **mudança visível que a spec nega existir**, e o dono pediu "preto" e "sem cinza". Precisa de
decisão explícita. Duas saídas:

- **(a) Aceitar e documentar:** reescrever R1 dizendo que o fundo com padrão fica cinza-claro,
  e incluir isso no fluxo manual do `tasks.md`.
- **(b) Neutralizar:** manter o fundo branco no caso monocromático. Não dá para fazer isso só na
  rampa (o `fundo.ts` lê o mesmo `--cor-primaria-500`), então teria que ser uma var própria para
  o fundo ou um ramo no `fundoPreset`. Isso aumenta o escopo.

Recomendação: **(a)**, com o Augusto conferindo no teste funcional. É a menor mudança, e o cinza
de 7% é o que o preset já faz com qualquer outra cor.

### 2. ⚠️ A prévia proposta não espelha a tela real: é uma faixa, e a real é um cartão **sobre o padrão**

O diagnóstico está certo. A "cor ao redor do logo" que o usuário vê é a faixa
`bg-primaria-500` do cabeçalho da prévia (`PersonalizacaoPage.tsx:442`) somada à caixinha
`bg-white/90 p-0.5` do logo (`:447`). Na tela real o logo fica solto num cartão branco
(`AgendarPage.tsx:195-203`, `CARTAO` em `:36`). O outro logo da página, o do campo de upload
(`PersonalizacaoPage.tsx:277-282`), tem só `rounded border`: borda cinza neutra, sem cor do
tenant e fora da prévia. Não é esse.

O markup do plano, porém, é uma **faixa branca de ponta a ponta** (`border-b border-gray-100 bg-white px-4 py-3`)
**acima** da área com `fundoPreset`. Na tela real o cabeçalho é um **cartão**
(`rounded-2xl border border-gray-100 bg-white p-4 shadow-sm`) **dentro** do `<main className="… p-5">`,
que fica **sobre** o padrão (`TemaTenant.tsx:86`). Então:

- na real, o padrão aparece **em volta** do cartão do cabeçalho. Na prévia proposta, não aparece;
- o C5 promete "cartão branco", e o plano entrega uma faixa.

Ajuste: pôr o cabeçalho **dentro** do `<div className="p-4" style={fundoPreset(presetSel)}>` (`:456`)
como um cartão com as mesmas classes de `CARTAO` (em escala menor, se quiser), acima do cartão
de conteúdo que já existe. Aí o C5 fica literal. Omitir o `<Passos>` é aceitável numa amostra.

### 3. ⚠️ O T3 não trava o que o C3 promete

O C3 diz: "para toda cor fora do C2, **a rampa é idêntica** à de hoje, e um teste trava isso".
O T3 só verifica `c500 === base`. Um ramo que vazasse para o `c600`/`c400`/`c100`/`c50` ou para o
`textoSobre*` de outra cor passaria. A tabela D6 (`cor.spec.ts:132-138`) cobre só o `c600` de
cinco cores.

Ajuste: o T3 compara a **rampa inteira** (os 7 campos) com valores-ouro **capturados antes da
mudança** (rodar `derivarRampa` em `staging` e colar o resultado), para as amostras listadas.

Além disso, o critério do `tasks.md` "Conferir que o T3 falha se o ramo pegar todas as cores
claras" **não se sustenta**. Nenhuma amostra do T3 é "muito clara": `#FFD700` e `#00FF00` têm
L = 0,5, e uma regra por luminância alta não pegaria nenhuma delas. Quem trava o D2 é o **T2**
(`#FFF8E7`, `#F0FFF0`), e o critério deveria apontar para ele.

### 4. ⚠️ O T2 não exercita a fronteira da tolerância de matiz

O T2 testa a fronteira de canal (`#EFEFEF` fora, e o T1 tem `#F0F0F0` dentro). Para a diferença
entre canais, usa `#FFF8E7` (0x18) e `#F0FFF0` (0x0F), que ficam longe do limite 0x0A. Um erro de
`<` contra `≤` ou de 0x0A contra 0x10 passaria. Incluir o par exato: `#FFFFF5` (diferença 0x0A,
**dentro**) e `#FFFFF4` (0x0B, **fora**). Incluir também `ehBrancoNeutro` com entrada inválida
(`"#fff"`, `"red"`, `""`), que deve dar `false` sem lançar, porque ela é exportada e pode ser
chamada sem passar pelo `CorHex`.

### 5. ℹ️ Varredura de `primaria-*` com a rampa proposta: nada fica invisível. Três tokens não existem (defeito anterior, fora do escopo)

Conferido uso a uso contra `500 #000000 / 600 #262626 / 400 #404040 / 100 #E5E5E5 / 50 #F5F5F5`:

| Uso | Resultado com branco |
|---|---|
| `button.tsx:21` primary (`bg-500 text-sobre-primaria`, hover `600`) | preto/branco, hover `#262626`/branco ✅ |
| `button.tsx:22` outline (`border-500 text-600 hover:bg-50`) | contorno preto, texto `#262626` ✅ |
| `seletor-dia.tsx:133,141,150,160` (dia ativo, marcador) | preenchimento preto, texto branco, ponto preto ✅ |
| `grade-horarios.tsx:56` (selecionado) | borda preta, fundo `#F5F5F5`, texto `#262626` ✅ |
| `grade-horarios.tsx:58` (disponível, `border-400`) | borda `#404040`, cinza-escura (ver achado 6) |
| `AppLayout.tsx:110,150`, `PreviaCalendario.tsx:136`, `SeletorPlanos.tsx:102`, `PersonalizacaoPage.tsx:355,413` | preto/branco ✅ |
| `focus:ring-primaria-400` (vários) | anel `#404040` ✅ |
| `bg-primaria-100` (`PreviaCalendario.tsx:189,205`) | `#E5E5E5` ✅ |

Os contrastes batem: `c600`/`c100` ≈ 12:1, `c500`/branco = 21:1. As asserções atuais de
`cor.spec.ts:85,112,123` com `#FFFFFF` continuam passando (P5 ✅).

**Tokens que não existem no preset** (`preset.js` define só 50/100/400/500/600):
`border-primaria-200` (`FaixaAssinatura.tsx:82`, `SeloAssinatura.tsx:39`, `AssinaturaPage.tsx:77,310`),
`text-primaria-900` (`FaixaAssinatura.tsx:82`, `AssinaturaPage.tsx:77,310`) e `text-primaria-800`
(`SeloAssinatura.tsx:39`). O Tailwind **não gera regra** para eles: no CSS compilado do painel não
há nenhuma. A borda cai no cinza padrão do preflight e o texto herda. Por isso **não caem em
fallback aurea/índigo nem quebram com o branco**. É um defeito anterior e independente de cor:
esses elementos nunca tiveram a cor do tenant. `bg-primaria-100/50` e `ring-primaria-400/50` são
o item **#27** do roadmap, já registrado. Sugestão: registrar os 200/800/900 no roadmap junto
do #27, e **não** abrir essa frente aqui.

### 6. ℹ️ O "preto, não cinza" do dono contra `600 = #262626` e `400 = #404040`

O dono pediu "preenchimento/contorno/texto **pretos**, não cinza". Na rampa proposta:

- o texto de destaque (31 usos de `text-primaria-600`) sai `#262626`. Lê como preto (15:1 sobre
  branco), mas não é `#000`. A escolha tem motivo: o `600` também é o hover do botão primário, e
  `#000` sobre `#000` não daria feedback;
- as bordas de "horário disponível" (`grade-horarios.tsx:58`) e de plano em destaque
  (`SeletorPlanos.tsx:96`) saem `#404040`, que é **visivelmente cinza-escuro** (neutral-700).

Não bloqueia, mas vale registrar o trade-off na D3 e deixar o Augusto julgar no teste funcional.
Se ele achar cinza: `400 → #262626` e `600 → #171717` mantêm o hover distinguível e ficam mais
perto do preto.

### 7. ℹ️ C2 é razoável. Duas pontas para registrar

- **Precipício em `#EF`:** `#F0F0F0` vira tema preto, mas `#EFEFEF` e tudo até uns `#E0E0E0`
  continuam na rampa de hoje (botão quase branco sobre cartão branco, contraste ≈ 1,15:1). É
  coerente com D2 ("pedido é branco") e com "outras cores extremas" fora do escopo, mas deve
  constar nos riscos.
- **O que se grava e o seletor:** o formulário grava a cor como o lojista escolheu
  (`PersonalizacaoPage.tsx:112,322`), o `<input type="color">` (`:316-326`) mostra branco e o
  modal de confirmação mostra a amostra branca (`ConfirmarAlteracoesModal.tsx:76,81`), enquanto a
  prévia fica preta. É coerente com o Escopo ("o que se grava é a escolha"), mas a dica do campo
  (`:313`, "A cor que pinta os botões") fica enganosa para o branco. Sugestão barata e opcional:
  uma linha abaixo do seletor quando a cor for branca ("Branco vira um tema preto e branco").
  Isso exige `ehBrancoNeutro` exportada pelo `index` de `@aurea/ui`. Hoje o `index.ts:3-8`
  reexporta nomes específicos de `cor.js`, não `*`, então o plano precisa decidir.

### 8. ✅ C3: nenhuma outra superfície web muda

`grep corPrimaria` confirma a P3: na web, a cor crua só é lida para a rampa (`TemaPainel.tsx:14`,
`TemaTenant.tsx:59`), pelo formulário/modal do painel e pela prévia. O único caminho fora da
rampa é o e-mail (`RenderizarNotificacaoService.ts:112-113`), já declarado fora do escopo. O
`apps/admin` não seta vars (`AdminLayout.tsx:14`). O ramo novo fica **depois** do
`CorHex.safeParse` (`cor.ts:139-140`), então entrada inválida continua caindo no índigo e não no
preto. Para cores fora do C2, a mudança é de fato inerte, desde que o T3 seja reforçado (achado 3).

### 9. ✅ Invariantes

- **Tenant:** não se aplica. A prévia usa `usePersonalizacao` do tenant logado.
- **Entitlement:** não se aplica. Nenhuma rota.
- **Superfície pública:** mantida. O ramo devolve constantes `#RRGGBB` e `corTextoSobre`
  (constantes do contrato). O T4 estende `cor.spec.ts:35`. ✅

### 10. ℹ️ C5/C6 sem trava automática

Nenhum teste cobre o cabeçalho da prévia (o painel não tem `PersonalizacaoPage.spec`). Pela
memória "quem testa", isso fica com o Augusto no browser, o que é aceitável. O critério do
`tasks.md` ("sem `bg-primaria-500` e sem `bg-white/90` no cabeçalho") é conferível por leitura.

---

## O que destrava (para virar GO)

1. **R1 corrigida** (achado 1): decidir entre (a) e (b). Recomendado (a): documentar o fundo
   cinza-claro com padrão e pôr isso no fluxo manual.
2. **Prévia como cartão sobre o padrão** (achado 2): ajustar o markup do plano e o C5.
3. **T3 com rampa inteira contra valores-ouro** e o critério do `tasks.md` apontando para o T2
   (achado 3).
4. **T2 com a fronteira `#FFFFF5`/`#FFFFF4`** e entrada inválida para `ehBrancoNeutro` (achado 4).

Opcionais: registrar `primaria-200/800/900` no roadmap (5); registrar o trade-off do
`#262626`/`#404040` (6); o precipício do `#EF` nos riscos e a dica do seletor (7).
