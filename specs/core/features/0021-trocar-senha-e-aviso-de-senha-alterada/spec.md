# [0021] Trocar a senha estando logado e aviso "sua senha foi alterada"

- Status: concluída (aprovada em 2026-10-05, #42 = opção (a); testada no browser pelo Augusto e mergeada em `staging` em 2026-10-05)
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Itens **#41** e **#42** do roadmap (seção K). Fecha a dívida de gestão de conta que a **0006**
> abriu e a **0007** pagou pela metade. Herda sem reabrir as quatro decisões da 0007 (202 sempre no
> pedido de reset, link que não autentica, revogação por `User.senhaAlteradaEm`, token de 1 h).
> Branch `feat/0021-trocar-senha-e-aviso-de-senha-alterada`, saindo de `staging`.

## Problema / motivação

A 0007 entregou o caminho para quem **perdeu** a senha. Quem só quer **trocá-la** — desconfiou de
alguém, emprestou o celular, usou a mesma senha em outro site que vazou — não tem caminho nenhum
dentro do painel. O único jeito hoje é sair, pedir um link de redefinição e voltar pelo e-mail: um
fluxo de recuperação usado como fluxo de troca, que gasta um dos 3 envios do teto por conta e
depende da caixa de entrada para algo que a pessoa logada, sabendo a senha atual, poderia fazer em
um passo.

E nenhum dos dois caminhos **avisa** o dono. Se alguém com acesso à caixa de entrada redefinir a
senha (0007), ou alguém que descobriu a senha a trocar logado (#41), o dono só descobre ao não
conseguir entrar. A 0007 deixou o aviso de fora por falta de uma decisão de produto: o que o e-mail
oferece, se a senha antiga não volta? Esta spec toma essa decisão.

**Por que agora.** Desde a `agendamento/0029`/`0030` o painel mexe com dinheiro: modo de cobrança,
prazo de devolução, reembolso manual, conta de recebimento (0020). Uma conta tomada deixou de custar
"a agenda e a cor da marca" e passou a custar **o dinheiro dos clientes do lojista**. As duas
defesas desta spec — trocar a senha sem depender do e-mail, e saber quando ela mudou — ficaram mais
baratas do que o risco que cobrem.

## Decisões

| # | Pergunta | Decisão |
|---|----------|---------|
| D1 | A sessão de quem troca continua? | **Sim**, com o cookie **reemitido** na mesma resposta. As **outras** caem pelo `senhaAlteradaEm` |
| D2 | Onde fica a tela? | **Tela nova "Conta"** (`/conta`), fora do paywall, aberta pelo cabeçalho — não um card na Personalização |
| D3 | Quem pode trocar? | **Qualquer papel**, e sempre **a própria** senha. O alvo é `req.user.id`; não existe campo de usuário |
| D4 | Anti-força-bruta na senha atual | Recusas da senha nova **antes** do `bcrypt`; teto de **falhas** por usuário (Redis) reservado antes do `bcrypt`; teto de **requisições** por usuário |
| D5 | O que o aviso oferece (#42) | **(a)** só informa + "não foi você? redefina a senha agora" (link **simples** para `/esqueci-senha`, sem token) — **recomendada, ⚠️ pergunta do gate** |
| D6 | Por onde o aviso sai | `EnviarEmailService`, com **orçamento próprio** (não o do core), disparado **sem `await`** depois da transação |

### D1. A sessão atual continua, as outras caem

Forçar novo login de quem acabou de provar a senha atual e escolher uma nova é custo sem ganho: a
prova já aconteceu na mesma requisição. Então a rota grava `senhaAlteradaEm = agora` (relógio da
**aplicação**, regra C1 da 0007) e, na mesma resposta, emite um JWT novo pelo `emitirTokenSessao` e
o grava no cookie. O `iat` dele é ≥ `agora` truncado, e a comparação do `ensureAuthenticated` deixa
passar. Toda sessão emitida antes cai na próxima requisição com `401 SESSAO_REVOGADA` — em outro
navegador, em outro aparelho, e as integrações por `Bearer`.

Outras abas **do mesmo navegador** continuam: o cookie é do navegador, e ele acabou de ser
reemitido. O usuário é o mesmo, então a sessão do painel **não troca** — nada de `aplicarSessao`,
de época nova nem de limpar o cache (core/0014). A troca de senha não é troca de sessão.

⚠️ **Resíduo declarado:** a `TOLERANCIA_REVOGACAO_S` (2 s, 0007) deixa viva uma sessão emitida até
2 s antes da troca. Mesmo raciocínio da 0007: a sessão que se quer derrubar tem horas ou dias.

⚠️ **Esta rota compara senha e emite sessão**, e o comentário de `core/auth/routes.ts` diz que o
`AutenticarAssinanteService` é o único emissor de sessão a partir de credencial. A diferença, e ela
precisa ficar escrita no mesmo lugar: aqui **já existe** uma sessão válida do **mesmo** usuário, e
o token novo não dá a ninguém um acesso que não tinha — só o mantém depois da revogação que a
própria rota causou. O que ela **abre** é um oráculo da senha atual para quem tem uma sessão (cookie
roubado, computador destrancado). É isso que a D4 fecha.

### D2. Uma tela "Conta"

O roadmap já apontou o lugar (#78, da 0016): o nome do estabelecimento ficou num card da
Personalização, atrás do paywall, e "quando surgir um segundo dado de conta (… trocar a senha
logado, o #41), o lugar certo é uma tela 'Conta' fora do paywall". É este o momento.

- **Fora do paywall:** quem está com a assinatura vencida e desconfia de uma invasão precisa trocar
  a senha. Mesmo motivo de `/assinatura` e `/recebimentos`.
- **Entrada pelo cabeçalho**, não por aba: a barra de baixo do celular já está no limite de colunas
  (0030). O nome do usuário no cabeçalho (hoje um texto, escondido no celular) vira um botão
  "Conta", visível também no celular.
- **Todos os papéis** veem a tela (D3).
- Conteúdo nesta spec: os dados de quem está logado (nome e e-mail, só leitura) e o card **Senha**.
  Mover o card do nome do estabelecimento para cá fica **fora** (é o resto do #78, e mexe na
  0016) — a tela nasce pronta para recebê-lo.

### D3. A própria senha, qualquer papel

Trocar a própria senha é direito de quem tem a conta, não poder de dono. O `operador` que desconfia
de alguém precisa poder trocar a dele. E **nunca** a de outro usuário: o serviço recebe o `userId`
de `req.user` e o `tenantId` de `req.tenant`, o corpo é `.strict()` (um `userId` nele é recusado,
não ignorado) e o `update` filtra pelos dois. "Trocar a senha de um funcionário" é outra feature
(gestão de usuários), que não existe e não nasce aqui.

### D4. Força bruta na senha atual

O modelo de ameaça é concreto: alguém com um cookie válido (computador destrancado, sessão roubada)
usa esta rota para descobrir a senha — que vale também fora do Aurea se for repetida — e, achando,
tranca o dono para fora. O `authRateLimiter` do login não protege esta rota.

- **Por usuário, contando só as falhas da senha atual**, num contador do `HoldStore` (Redis, janela
  fixa, `INCR`+TTL atômico — o mesmo de 0023): **5 falhas a cada 15 min**. Conferido **antes** do
  `bcrypt.compare`: estourado, a rota responde `429` sem comparar nada. Em Redis e não no
  `express-rate-limit` em memória porque o teto por usuário é a defesa principal e não pode
  zerar a cada deploy.
- **Nenhuma resposta pode distinguir "senha atual certa" sem trocar a senha** (ajuste **A2** do
  guard / **CR1** da crítica). As recusas que dependem só do que foi digitado — senha nova igual à
  atual digitada, regra de contexto — são conferidas **antes** do teto e do `bcrypt`. Feitas depois,
  quem tem o cookie mandaria `senhaAtual = palpite` e `senha = palpite` e leria `IGUAL` (acertou) ×
  `INCORRETA` (errou), sem trocar nada, sem aviso e com o teto devolvido. Com a ordem certa, **todo
  acerto troca a senha e dispara o aviso**.
- **Por requisições, chaveado pelo USUÁRIO** (`express-rate-limit`, `keyGenerator` por `req.user.id`
  com fallback de IP), **10 a cada 15 min**: custo de CPU do `bcrypt`. **Não** por IP (ajuste **A1**
  do guard): com `TRUST_PROXY` desligado, `req.ip` é o do túnel para todo mundo, e um balde por IP
  viraria um balde **global** — um lojista travaria a troca de todos. É a armadilha já documentada em
  `rateLimitAssinatura.ts:14-31`.
- **Recusado: derrubar a sessão depois de N falhas.** Seria mais duro com o invasor, mas o mesmo
  gesto desloga o dono que esqueceu a senha e o manda para a recuperação por e-mail. O teto já torna
  a adivinhação inviável (5 tentativas a cada 15 min ≈ 480/dia, contra o piso de 10 caracteres com
  lista de bloqueio da 0006).

### D5. O que o aviso oferece (#42) — ⚠️ pergunta do gate

O e-mail precisa servir aos dois cenários de ataque, e eles são diferentes:

- **Troca logado (#41) por um invasor.** Ele sabe a senha (a rota exige a atual), **não** controla
  a caixa de entrada. O aviso chega ao dono, e o dono **já tem** a ação que resolve: redefinir a
  senha pela 0007 — o e-mail é dele —, o que grava `senhaAlteradaEm` e derruba o invasor.
- **Redefinição (0007) por um invasor.** Ele controla a caixa de entrada, então o aviso chega
  **a ele** também e pode ser apagado. O aviso ajuda o dono que vê a notificação antes (celular,
  tela bloqueada); a ação certa é **proteger o e-mail primeiro** e só depois redefinir.

As três opções, avaliadas contra isso:

| | O que oferece | Avaliação |
|---|---|---|
| **(a)** | Informa como e quando, e "não foi você? redefina a senha agora" com link **simples** para `/esqueci-senha` | **Recomendada.** Cobre os dois cenários com a ação que já existe e que **resolve** (senha nova + sessões derrubadas). O link não carrega token, não autentica, não identifica a conta e não é oráculo: é o mesmo endereço que qualquer pessoa abre na tela de login. Custo: um e-mail |
| (b) | Link de uso único "não fui eu" que derruba **todas** as sessões e exige redefinição | **Não resolve sozinho.** Derrubar sessões não adianta contra quem **sabe a senha nova** (ele a escolheu): ele entra de novo. Para valer, o link teria de **invalidar a senha** — e aí, no cenário da redefinição, quem controla a caixa recebe o link também e o usa para trancar o dono para fora. Acrescenta uma rota pública com token (superfície nova), um segundo token portador numa caixa possivelmente comprometida, e no fim manda a pessoa para o mesmo reset de (a) |
| (c) | Avisar também a SeabraTech | **Fora, por ora.** A `AuditoriaAdmin` (0008) é a trilha do **super-admin** (append-only, quem/o quê/por quê de quem opera); misturar eventos do lojista muda o que ela é e o que a área administrativa lê cruzando tenants (lista fechada da 0008). Não existe processo de atendimento que agiria sobre o evento. Vira item de roadmap (#145) |

**Mais dois limites de (a), declarados:**

- o aviso **não** carrega token de redefinição pronto. Um link de reset no aviso seria uma credencial
  viva parada na caixa de entrada — e, no cenário da 0007, entregue a quem a controla;
- o aviso **não** leva IP, cidade nem navegador. Não temos geolocalização, e IP é dado pessoal que
  o e-mail espalharia. Diz **o caminho** da troca ("pela tela Conta do painel" ou "por um link de
  redefinição enviado a este e-mail"), que é o que separa os dois cenários para quem lê, e **sem
  horário no corpo**: o e-mail sai na hora, e o cliente de e-mail já mostra o recebimento no fuso de
  quem lê (0028 ensinou o custo de escrever horário sem fuso).

### D6. Por onde o aviso sai

- Pelo `EnviarEmailService` (ponto único de envio do core; ninguém chama o canal direto).
- **Com orçamento próprio** (`email:aviso-senha:destino:`), e não o `ORCAMENTO_CORE`. O aviso só
  existe depois de uma troca **real** — exige a senha atual ou um token de redefinição —, então só
  quem controla a conta o dispara. ⚠️ Isso inclui, no caso do **#43**, quem cadastrou uma conta
  antiga com o e-mail de **outra** pessoa: trocando a senha em laço, faz aquele endereço receber
  avisos — limitado ao teto do orçamento por janela (ajuste **A4** do guard). O pior caso por
  endereço passa a ser a **soma dos três** orçamentos do `EnviarEmailService`. Já no orçamento do core ele dividiria a caixa com o pedido
  de redefinição, que **qualquer um** dispara para um endereço conhecido: o invasor que sabe a
  senha poderia queimar o orçamento da vítima antes de trocá-la e calar o aviso. Hoje a aritmética
  (3 do reset < 5 do teto) ainda deixaria passar, mas é uma garantia por acaso; separado, é por
  construção. Mesmo raciocínio do S2 da 0023.
- **Depois da transação e sem `await`** (`void … .catch(log)`), nos dois caminhos: a senha já mudou e
  a resposta não pode virar erro por uma falha de SMTP. Na rota pública da 0007 isto mantém o
  desenho de lá (o relógio não conta nada).
- **Perda declarada:** se o processo cair entre o commit e o envio, o aviso se perde. Não há fila
  com retentativa no core (mesmo quadro da 0006/0007).

## Resultado esperado (critérios de aceite)

### A) Trocar a senha logado (#41)

1. O cabeçalho do painel tem um botão **"Conta"** (ícone + nome no desktop, só ícone no celular)
   que leva a `/conta`, para **qualquer papel**, com ou sem assinatura valendo.
2. `/conta` mostra nome e e-mail de quem está logado (só leitura) e um card **Senha** com o botão
   **"Trocar senha"** à direita.
3. O formulário tem **senha atual**, **senha nova** e **confirmação**, com o `MedidorSenha` — e aqui
   **com contexto** (nome, e-mail e nome do estabelecimento), porque logado a tela tem esses dados.
   A assimetria 9b da 0007 não existe nesta tela. Ações à direita: Cancelar, "Trocar senha".
4. `POST /auth/senha/trocar` é **privada**: `ensureAuthenticated → withTenant → limite por usuário
   → handler`. Sem sessão ⇒ `401`; tenant suspenso ⇒ `404 TENANT_NOT_FOUND`; sessão divergente ⇒
   `409 SESSAO_DIVERGENTE` (core/0018), antes de qualquer outra coisa.
5. A senha nova passa pela **mesma política da 0006** (`SenhaForte`) **mais a regra de contexto no
   servidor** (`problemasDaSenha` com e-mail, nome e nome do estabelecimento), como na 0007.
6. Senha atual errada ⇒ `400 SENHA_ATUAL_INCORRETA`, mensagem leiga ("A senha atual não confere."),
   no campo da senha atual. **Não** é `401`: a sessão está viva, e um `401` seria lido pelo painel
   como fim de sessão.
7. Senha nova **igual à atual digitada** ⇒ `400 SENHA_IGUAL_A_ATUAL`, e a regra de contexto ⇒ `400
   SENHA_FRACA` — as duas conferidas **antes** do teto e do `bcrypt`, sem comparar nada. Assim
   nenhuma resposta diz "a senha atual está certa" sem a troca acontecer (A2/CR1). Teste: com a
   senha atual certa **e** com ela errada, a nova igual à digitada responde o mesmo `400
   SENHA_IGUAL_A_ATUAL`, e o `bcrypt.compare` não é chamado em nenhum dos dois.
8. **Teto por usuário:** a 6ª senha atual errada em 15 min ⇒ `429` **sem** chamar o `bcrypt` — também
   quando a 6ª tentativa traz a senha **certa** —, e o teto continua valendo depois de um reinício da
   api (Redis). Acerto não consome o teto. A mensagem do `429` diz a saída: "Muitas tentativas com a
   senha atual. Espere alguns minutos ou saia e use **Esqueci minha senha**." (CR3).
9. **Teto de requisições por usuário:** 10 a cada 15 min ⇒ `429` (chave `req.user.id`, não IP — A1).
10. Sucesso ⇒ `senhaHash` e `senhaAlteradaEm` gravados **só** na linha `{ id: req.user.id, tenantId:
    req.tenant.id }`, e a resposta `200 {}` traz **`Set-Cookie`** com uma sessão nova do mesmo
    usuário.
11. A sessão que trocou **continua** (a próxima requisição com o cookie novo passa); uma sessão
    emitida antes da troca, em qualquer outro lugar, recebe `401 SESSAO_REVOGADA`.
12. **Corrida:** duas trocas simultâneas com a mesma senha atual não podem as duas vencer — a escrita
    é condicional ao `senhaAlteradaEm` lido (`updateMany` com a data antiga no `where`); a perdedora
    recebe `409 SENHA_ALTERADA_AGORA` ("A senha acabou de ser alterada. Entre de novo se precisar.").
13. O corpo é `.strict()`: `userId`, `tenantId` ou qualquer campo extra ⇒ `400`.
14. No painel: sucesso ⇒ toast "Senha alterada. Os outros aparelhos conectados foram
    desconectados." e o formulário fecha; **nenhuma troca de sessão** (sem `aplicarSessao`, sem
    limpar o cache). Erro de senha atual ⇒ mensagem no campo; `429` ⇒ toast com a mensagem da api.
    Nenhum `ConfirmarAlteracoesModal` — não há diff a mostrar de uma senha.
15. A senha nunca vai para log, nem a atual nem a nova.

### B) Aviso "sua senha foi alterada" (#42)

16. Toda troca de senha de um `User` dispara o aviso para o e-mail da conta: a **redefinição** (0007,
    `RedefinirSenhaService`) e a **troca logado** (#41). Um teste estrutural trava isso: todo
    arquivo de `src/` que grava `senhaHash` num `User` existente chama o aviso. (Criar conta — 0006 —
    não é troca e fica de fora.)
17. O e-mail diz **o caminho** da troca (tela Conta × link de redefinição), que as outras sessões
    foram desconectadas, e **"Não foi você? Redefina a senha agora"** com link para
    `${APP_PAINEL_URL}/esqueci-senha` — **sem token, sem e-mail na URL, sem parâmetro nenhum**.
18. No caminho da redefinição, o e-mail diz também: "se não foi você, alguém tem acesso a este
    e-mail — troque a senha do seu e-mail antes".
19. O aviso não leva IP, local, navegador, horário, nem o nome do estabelecimento no assunto (que
    aparece em tela bloqueada). Assunto: "Sua senha do Aurea foi alterada".
20. Sai pelo `EnviarEmailService` com **orçamento próprio**, **depois** da transação e **sem
    `await`**. Falha de envio não muda a resposta (a 0007 continua `200 {}`; o #41 continua `200`
    com o cookie).
21. Escapa o `nome` no HTML (o nome veio de um cadastro público), como os outros e-mails do core.

## Escopo

- **Dentro:** contrato `TrocarSenhaInput` (+ campos do formulário) e códigos de erro · rota privada
  `POST /auth/senha/trocar` com os dois tetos · `TrocarSenhaService` · `AvisarSenhaAlteradaService` +
  `montarEmailSenhaAlterada` · aviso no `RedefinirSenhaService` · orçamento `ORCAMENTO_AVISO_SENHA` ·
  tela `/conta` + botão no cabeçalho + card Senha · testes (unitários, HTTP da rota nova, HTTP do
  aviso na rota da 0007, gates estruturais) · roadmap (#41/#42 ✅, itens novos a partir do #145).
- **Fora:**
  - **#43** (contas anteriores à 0006 sem e-mail verificado) — decisão própria. Note que o aviso vai
    para esse e-mail também; é o mesmo endereço que a 0007 já usa.
  - **#44** (limpeza dos tokens expirados).
  - **Trocar o e-mail da conta**, **2FA para o lojista**, **gestão de usuários** (trocar a senha de
    outro).
  - **#65** (explicar o `SESSAO_REVOGADA` no painel). O aparelho derrubado vai para o login no
    próximo foco (0017) e, até lá, vê toasts genéricos — já é assim depois de uma redefinição da
    0007. Esta spec torna o caso mais frequente, e por isso o #65 sobe de prioridade (registrado),
    mas é do painel inteiro e não desta tela.
  - **Mover o nome do estabelecimento para `/conta`** (resto do #78).
  - Opções **(b)** e **(c)** do #42 (ver D5).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** a rota nova é privada: `ensureAuthenticated` (que já resolve `tenantId`
  da **linha do banco**, 0007/A1, e confere a sessão esperada, 0018) → `withTenant`. O alvo é
  `req.user.id` e `req.tenant.id` — nenhum vem do corpo (`.strict()`), e a escrita filtra pelos
  dois. Não existe caminho para escrever na senha de outro usuário, do mesmo ou de outro tenant.
  Nenhuma tabela nova (o contador por usuário é Redis, chave pelo `userId`, que é global e único).
  O aviso sai para o `email` da linha resolvida no servidor, nunca de um campo da requisição.
- **Entitlement:** **nenhum `ensureEntitlement`, de propósito, e nenhuma exceção nova.** Gestão de
  conta não é recurso de módulo, e precisa funcionar com a assinatura vencida — como `/assinatura`,
  `/estabelecimento` e `/recebimentos`. Trocar a senha não concede nada que a assinatura não desse.
- **Superfície:** a rota nova é **privada**. Nenhuma rota pública nova (a opção (b), que criaria uma,
  foi recusada). A rota pública que muda é a `POST /auth/senha/redefinir` da 0007, e só depois do
  commit: um envio destacado a mais, sem mudar resposta, tempo, status nem limites. O link do aviso
  aponta para uma **página** já pública (`/esqueci-senha`) sem parâmetro. Endurecimento da rota
  privada mesmo assim (D4): teto de falhas por usuário em Redis antes do `bcrypt`, teto de requisições por usuário, zod
  `.strict()`, senha fora de log.

## Impacto por app

- **contracts:** `TrocarSenhaCampos` (formulário) e `TrocarSenhaInput` (rota), reusando `SenhaForte`;
  códigos `SENHA_ATUAL_INCORRETA`, `SENHA_IGUAL_A_ATUAL`, `SENHA_ALTERADA_AGORA`; constantes do teto
  por usuário.
- **api:** rota em `core/auth/routes.ts` + limiter por usuário · `TrocarSenhaService` ·
  `AvisarSenhaAlteradaService` + `core/auth/emails/montarEmailSenhaAlterada.ts` ·
  `ORCAMENTO_AVISO_SENHA` em `EnviarEmailService.ts` · chamada do aviso no `RedefinirSenhaService` ·
  testes.
- **painel:** `ContaPage` (`/conta`, dentro do `Protegida`/`AppLayout`, fora do `ExigeAssinatura`) ·
  botão "Conta" no `AppLayout` · `CardSenha` · `lib/api/senha.ts` (`trocarSenha`) · teste do
  mapeamento de erro.
- **agendar:** nenhuma mudança.

## Contratos de API envolvidos

- **Novo:** `POST /auth/senha/trocar` — privada, corpo `TrocarSenhaInput`, `200 {}` + `Set-Cookie`.
  Erros: `400` (validação, `SENHA_FRACA`, `SENHA_ATUAL_INCORRETA`, `SENHA_IGUAL_A_ATUAL`), `401`,
  `404 TENANT_NOT_FOUND`, `409 SESSAO_DIVERGENTE`, `409 SENHA_ALTERADA_AGORA`, `429 RATE_LIMITED`.
- **Inalterado na forma:** `POST /auth/senha/redefinir` (0007) — mesma entrada, mesma resposta; só
  passa a disparar o aviso depois do commit.

## Notificações (WhatsApp / e-mail)

**Um** e-mail novo: **"Sua senha do Aurea foi alterada"**, nos dois caminhos, com a identidade
padrão do Aurea (mesmo argumento da 0007: a personalização mora em `modules/agendamento`). Corpo
por caminho (D5, critérios 17–19). Sem WhatsApp.

## Riscos / questões em aberto

1. **⚠️ Gate: a opção do #42.** Os artefatos seguem a (a). Se a escolha for (b), muda o escopo:
   rota pública nova com token, modelo novo, e a pergunta "o link invalida a senha?" (ver D5).
2. **O aviso pode chegar ao invasor** (redefinição pela 0007 com a caixa comprometida). Não há
   como evitar sem um segundo canal (telefone, 2FA), que não existe. O texto manda proteger o
   e-mail primeiro (critério 18).
3. **Oráculo da senha atual para quem tem uma sessão.** Contido pelos tetos da D4, não eliminado.
   O resíduo: 5 tentativas a cada 15 min por usuário.
4. **Aviso perdido se o processo cair** entre o commit e o envio (D6).
5. **O aparelho derrubado não explica por quê** até o #65 (Fora).
6. **`EMAIL_TRANSPORTE=log` em produção** deixa o aviso mudo — mesmo fail-open da 0006/0007, com o
   aviso de boot que já existe.
7. **A aba de quem trocou pode cair** (CR2). Uma requisição que sai com o cookie antigo entre o
   commit e a chegada do `Set-Cookie` (o `me` de um foco, uma query em voo) recebe `401
   SESSAO_REVOGADA`; se for o `me`, a aba vai para o login. Janela de uma ida e volta, e o desfecho
   é entrar de novo com a senha que a pessoa acabou de escolher. Aceito.
8. **Quem tem o cookie roubado pode manter o dono em `429` na tela Conta** (CR3/A5), errando a senha
   atual de propósito. A saída do dono é o reset da 0007 — que derruba o invasor —, e a mensagem do
   `429` a nomeia.
9. **Sessão emitida em laço sobrevive à tolerância** (A6). Um invasor que reemite sessão sem parar
   (login ou troca) sempre tem um token com menos de 2 s, e ele escapa da revogação do reset do dono
   até o `exp` de 7 dias. Pré-existente com o `/login` desde a 0007; registrado como item de roadmap
   (revogação estrita).
10. **Troca feita com `Authorization: Bearer`** revoga o próprio Bearer e devolve só `Set-Cookie`
    (A7). Integrações por Bearer não são o caso de uso da rota; declarado.
