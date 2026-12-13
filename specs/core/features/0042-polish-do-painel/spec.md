# [0042] Pacote de polish do painel

- Status: concluída (aprovada pelo Augusto em 2026-11-13, com D1 e D2; testada no browser e mergeada em `staging` em 2026-11-13)
- Tipo: melhoria (com três correções pequenas: #76, #80, #86)
- Eixo: core (o pacote é do painel inteiro; os itens #63, #80, #86 e #100 encostam no `module:agendamento`, sem rota
  nem modelo novo)
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [x] contracts  [x] ui

- Origem: o pacote "polish do painel" da **Trilha 2** do `specs/system/roadmap.md` — itens **#63, #68, #76, #80, #86,
  #100, #159, #191, #195** —, escolhido pelo Augusto em 2026-11-13. Uma spec para o pacote, como a Trilha 2 prevê.

## Problema / motivação

Nove arestas pequenas do painel, todas de custo trivial ou baixo, levantadas por validadores ou testes de specs
anteriores e nunca atacadas porque nenhuma justificava uma spec sozinha:

| # | O que acontece hoje | Onde |
|---|---|---|
| **#63** | A alça nativa do `<textarea>` arrasta o rodapé do cartão/sheet para fora da janela. O admin já corrigiu (`resize-none` no `MotivoModal`); faltam dois. | `ServicosPage.tsx:193`, `packages/ui/src/botao-whatsapp.tsx:129` |
| **#68** | Nenhum `Campo` do painel tem nome acessível programático: o `<label>` não tem `htmlFor` nem envolve o campo. Leitor de tela anuncia "caixa de texto" sem dizer qual; clicar no rótulo não foca o campo. | `components/campos.tsx:23` (36 usos) + `<label>` crus em `LoginPage`, `CardSenha`, `ConfirmarCadastroPage`, `EsqueciSenhaPage`, `AgendaPage:310` |
| **#76** | `border-primaria-200`, `text-primaria-800` e `text-primaria-900` não existem no preset (a rampa só tem 50/100/400/500/600). O Tailwind não gera regra: a borda cai no cinza padrão e o texto herda a cor do pai. Falha em silêncio. | `FaixaAssinatura`, `SeloAssinatura`, `SeloPlano`, `AssinaturaPage` (2×), `RecebimentosPage` |
| **#80** | Com `antecedenciaMinHoras ≥ antecedenciaMaxDias × 24`, nenhum horário cabe na janela (`gerarSlots.ts:55-56`) e o link público mostra a agenda vazia. O contrato não cruza os campos e o painel salva sem avisar. | `AgendamentoConfigInput`, `lib/validarConfig.ts` |
| **#86** | Um nome de cliente gravado antes da `agendamento/0020` pode ter caractere bidi (`U+202E`) e inverter o texto no painel e na mensagem de WhatsApp. A escrita já recusa; a leitura não limpa. | telas que exibem o nome do cliente; `mensagensWhatsApp.ts` |
| **#100** | O texto pré-preenchido do WhatsApp usa a primeira palavra do nome — que pode ser uma URL ("Olá, https://golpe.example!"), saindo do número do lojista. | `mensagensWhatsApp.ts:19-21` |
| **#159** | O link "Ver no painel" do e-mail de aviso (0032) abre a reserva quando há sessão; sem sessão, o `Protegida` manda ao `/login` sem guardar o destino e, depois de entrar, o dono cai na agenda de hoje. | `routes.tsx:32-55` |
| **#191** | Quem refaz o cadastro dentro de 60 s (ou com o teto de envios atingido) não tem os dados novos gravados (R2 da `core/0027`). Na confirmação, a senha nova recebe só "Essa não é a senha deste cadastro." — sem dizer por quê nem o que fazer. | `ConfirmarCadastroPage.tsx:105` |
| **#195** | Quem deixou o gerenciador de senhas gerar a senha no aparelho do cadastro e abre o link noutro aparelho não sabe que precisa voltar ao primeiro (R6 da `core/0027`). A tela não fala disso. | `ConfirmarCadastroPage.tsx`, `VerifiqueEmailPage.tsx` |

## Resultado esperado (critérios de aceite)

1. **C1 (#63):** nenhum `<textarea>` do painel nem do `@aurea/ui` tem a alça de redimensionar (`resize-none`), com
   altura que caiba o conteúdo esperado (descrição do serviço: 3 linhas; mensagem do WhatsApp: as 6 de hoje). Um gate
   de teste reprova `<textarea` sem `resize-none` em `apps/painel/src` e `packages/ui/src`.
2. **C2 (#68):** todo `Campo` do painel liga o rótulo ao controle:
   - quando o conteúdo tem **exatamente um controle** (`input`, `select`, `textarea` ou o `Combobox` de `@aurea/ui`),
     procurado na árvore — inclusive dentro de `div`/`span` de layout, como o input com o sufixo "horas" e o texto de
     ajuda da Configuração —, esse controle recebe um `id` (o dele, se já tiver; senão um `useId()`), e o `<label>`
     ganha `htmlFor`;
   - quando há erro, o controle ganha `aria-invalid` e `aria-describedby` apontando para o texto do erro;
   - conteúdo com zero ou vários controles (grupo de botões, lista de checkboxes) vira `role="group"` com
     `aria-labelledby` no rótulo (e `aria-describedby` no erro, se houver);
   - os `<label>` crus listados na tabela acima, e os de `OnboardingPage` e `RedefinirSenhaPage`, ganham `htmlFor`/`id`.
   Clicar no rótulo foca o campo, e o nome acessível do campo é o texto do rótulo.
3. **C3 (#76):** nenhum shade inexistente da rampa `primaria-*` é usado. Os usos (seis linhas) passam a shades que existem e são
   tematizados pela cor do tenant: borda `primaria-100`, texto `primaria-600` (o shade com contraste AA garantido sobre
   o 50 e o 100 — `c600Legivel` em `packages/ui/src/cor.ts`). Um gate de teste reprova `primaria-(200|300|700|800|900)`
   em `apps/*/src` e `packages/ui/src`.
4. **C4 (#80):** quando os dois campos estão dentro das próprias faixas, o contrato recusa `antecedenciaMinHoras ≥ antecedenciaMaxDias × 24` com a mensagem "A antecedência
   mínima precisa ser menor que a máxima — do jeito que está, nenhum horário fica disponível.", apontando o campo
   `antecedenciaMinHoras`. O painel mostra a mesma mensagem antes de salvar (`erroDaConfig`). A **leitura** continua
   tolerante: uma config já gravada nessa condição carrega normalmente na tela, e só o salvar pede o ajuste.
5. **C5 (#86):** todo nome de cliente exibido pelo painel (agenda, detalhe da reserva, área de clientes, juntar
   e eliminar clientes, pagamentos, conflitos de expediente, mensagem de WhatsApp) passa por `limparTextoExibivel` (`@aurea/contracts`):
   bidi, controles e invisíveis viram espaço. Um nome com `U+202E` aparece na ordem em que foi gravado.
6. **C6 (#100):** se a primeira palavra do nome parece endereço (tem `://`, começa com `www.`, ou tem um ponto entre
   letras/dígitos, como `golpe.example` ou `bit.ly`), a saudação vira "Olá!" sem nome. O resto da mensagem não muda.
7. **C7 (#159):** sem sessão, abrir uma rota privada leva ao `/login` guardando o destino (caminho + query), e o login
   bem-sucedido leva de volta a ele. O destino só é aceito se passar por uma **lista de destinos permitidos**: começa
   com uma `/` só (sem `//`, sem `\`, sem esquema, sem caractere de controle, até 512 caracteres) **e** o caminho é
   exatamente `/` ou começa por um dos prefixos privados conhecidos — comparado **depois de decodificar e em
   minúsculas**, como o React Router casa as rotas — (`/agendamento/`, `/assinatura`, `/conta`,
   `/recebimentos`). Fica **de fora** de propósito o `/recebimentos/vinculo` (a volta do OAuth do Stripe, `core/0041`,
   que carrega um `code`/`state` de uso único e não deve ser reaberta). Qualquer outro valor cai em `/`. O destino
   viaja no `state` do roteador, nunca na URL. Um caminho proibido nem chega a ser gravado no `state` (o `code` do
   Stripe não é copiado para lugar nenhum).
8. **C8 (#191):** quando a confirmação recusa a senha, o erro do campo explica: "Essa não é a senha deste cadastro. Se
   você refez o cadastro há pouco (ou pediu vários e-mails seguidos), pode valer a senha do cadastro anterior — ou
   descarte este cadastro e faça de novo."
9. **C9 (#195):** em linguagem leiga, um texto para cada tela:
   - **confirmação:** "Deixou o navegador ou o gerenciador de senhas criar a senha? Abra este link no mesmo aparelho em
     que fez o cadastro — ou descarte este cadastro aqui embaixo e faça de novo.";
   - **"Confirme seu e-mail":** "Se o navegador ou o gerenciador de senhas criou a senha para você, abra o link do
     e-mail neste mesmo aparelho."

## Escopo

- **Dentro:** os nove itens acima, com os gates de teste dos C1 e C3 e testes unitários das regras novas (C2, C4, C5,
  C6, C7).
- **Fora:**
  - estender a rampa com 200/800/900 (alternativa ao C3 — ver D1);
  - o #27 (opacidade `/50` sobre a rampa), que segue 🧊;
  - limpar o nome na **api** (as projeções do painel) — ver D2;
  - recusar URL no nome do consumidor na escrita (mudaria a superfície pública; não é polish);
  - qualquer mudança no fluxo do cadastro pendente da api (R2 e R6 da 0027 seguem como consequências aceitas; aqui só a
    tela explica);
  - o `apps/admin` (pacote próprio de polish) e o `apps/agendar`, exceto o que o gate do C3 apenas verifica.

## Decisões a confirmar no gate

- **D1 (#76) — trocar os usos por shades existentes, em vez de estender a rampa.** Estender pediria derivar 200/800/900
  no `derivarRampa` (com garantia de contraste para 800/900 como texto, como o `c600Legivel`), constantes novas na
  `RAMPA_BRANCO`, e três vars a mais em `VARS_RAMPA` e no preset — para seis linhas. O 600 já é o shade de texto com
  contraste AA garantido sobre os fundos 50/100, e o 100 já é a borda clara usada no resto do painel. **Recomendado:
  trocar.** Efeito visível: hoje o texto dessas faixas e selos herda o cinza do pai e a borda é cinza; passam a ter a
  cor do estabelecimento, como sempre foi a intenção.
- **D2 (#86) — limpar no painel, na exibição, e não na api.** O dado gravado é registro do estabelecimento e a leitura
  tolerante é decisão da 0020; o defeito é de apresentação. Um helper só (`nomeDoCliente`) aplicado nos pontos de
  exibição, com teste. **Recomendado.**

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma consulta nova nem rota nova. O destino do C7 é só um caminho do próprio painel; a
  tela que ele abre busca dados pela sessão de quem acabou de entrar, e a api isola por `req.user` como sempre (um
  `?reserva=<id>` de outro tenant responde 404). O C4 muda só a validação do `PUT /config`, que já é tenant-scoped.
- **Entitlement:** nada muda. O `PUT /config` segue atrás do `ensureEntitlement("agendamento")`; as telas seguem atrás
  do `ExigeAssinatura`. O C7 não pula o paywall: o destino guardado passa pelos mesmos portões de rota.
- **Superfície:** só privada (painel) e o contrato. Nenhuma rota pública muda. O C7 é o único ponto sensível —
  redirecionamento aberto —, fechado por construção: o destino viaja no `state` do roteador (não na URL, então um
  link de terceiro não o injeta), é validado por uma lista de regras e, mesmo válido, o `navigate` do React Router só
  navega dentro da origem. O C5/C6 reduzem o que um nome escrito por um anônimo consegue fazer no painel e na mensagem
  que o lojista envia.

## Impacto por app

- **api:** nenhum código de produção. O C4 chega pela validação do contrato no `PUT /config`
  (`routes.ts:347`); um teste do `contracts.spec.ts`/HTTP confere o `400`.
- **painel:** `Campo` e os `<label>` crus (C2); seis linhas (C3); `validarConfig.ts` (C4); helper do nome e os pontos
  de exibição (C5); `mensagensWhatsApp.ts` (C6); `routes.tsx` + `LoginPage` (C7); `ConfirmarCadastroPage` e
  `VerifiqueEmailPage` (C8, C9); `ServicosPage` (C1). Gates de teste.
- **agendar:** nenhum.
- **contracts:** o `superRefine` da antecedência no `AgendamentoConfigInput` (C4), sem quebrar o
  `AgendamentoConfig.extend(...)`.
- **ui:** `botao-whatsapp.tsx` (C1).

## Contratos de API envolvidos

- `PUT /modules/agendamento/config` — passa a responder `400 VALIDATION_ERROR` com a issue em `antecedenciaMinHoras`
  quando a mínima engole a máxima. Nenhum outro contrato muda.

## Notificações (WhatsApp / e-mail)

- Só o texto pré-preenchido do `wa.me` (C5, C6), que não passa pela nossa infra. E-mails não mudam.

## Riscos / questões em aberto

- **R1 (C4) — config antiga já engolida.** Quem tem hoje `min ≥ max × 24` só descobre ao salvar outra coisa na
  Configuração: o salvar recusa até ajustar. É o comportamento desejado (a agenda dele já está vazia); a mensagem diz o
  porquê. Medido com `/db-query` em 2026-11-13 (banco de dev): **0 de 1** config nessa condição.
- **R2 (C2) — componentes que não repassam `id`.** O `Campo` só injeta `id` em componentes que o aceitam; um componente
  novo que não aceite cai no modo grupo (`aria-labelledby`), que é correto mas menos útil. Fica documentado no
  docstring.
- **R3 (C7) — troca de pessoa no mesmo navegador.** Se a sessão de A cai e B entra, B vai para o caminho em que A
  estava. Os dados são os do tenant de B (a api isola); no pior caso, um `?reserva=` de A dá "não encontrada". Aceito.
- **R5 (C4) — janela quase vazia.** A regra só recusa a janela vazia; 47 h de mínima com 2 dias de máxima deixa uma
  hora de agenda e passa. Aceito (B7 da crítica).
- **R6 (C6) — endereço disfarçado no primeiro nome.** A detecção cobre `://`, `www.`, o ponto ASCII e os pontos que o
  IDNA trata como ponto (`U+3002`, `U+FF0E`, `U+FF61`), depois de tirar ZWJ/ZWNJ e marcas combinantes. Um disfarce
  fora disso ainda passa; o lojista lê o texto antes de enviar, e nada passa pela nossa infra. Aceito (A3 do guard).
- **R4 (C3) — mudança visual.** As faixas e selos passam a ter a cor do estabelecimento no texto e na borda. É a
  intenção original, mas muda o que o lojista vê hoje.
