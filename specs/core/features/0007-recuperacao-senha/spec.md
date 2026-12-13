# [0007] Recuperação de senha

- Status: em implementação
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Item **#37** do roadmap. Depende da **0006 (cadastro endurecido)**, que é o molde desta
> spec: é ela que trouxe e-mail transacional para `core` e o token opaco com hash em repouso.
> A branch nasce de `staging` — diferente da 0005/0006, a base já está mergeada (`9c18130`).

## Problema / motivação

Não existe recuperação de senha. `core/auth/` tem três rotas — login, logout, me
(`core/auth/routes.ts`) — e o `LoginPage` do painel não tem link de "esqueci minha senha".
Quem erra ou esquece a senha depende de atendimento humano.

A conta em questão não é uma conta qualquer: é a do **`owner` do tenant**. Ela abre a agenda,
os dados de consumidor final, a personalização da marca e — desde a 0005 — o portal de
cobrança do Stripe. Hoje o desfecho de um typo na senha é perder tudo isso.

A 0006 tornou o problema **mais provável e mais consertável ao mesmo tempo**, e as duas metades
importam:

- **Mais provável.** O piso de senha subiu para 10 caracteres sem regra de composição
  (`packages/contracts/src/core/senha.ts:26`), decisão deliberada que empurra para frases
  longas — que são mais fortes e mais fáceis de lembrar, mas também mais fáceis de digitar
  errado duas vezes igual. A própria 0006 escreveu isso no contrato: a confirmação de senha
  existe porque "um typo aqui custaria uma conta que o próprio dono não abre (**não há
  recuperação de senha no sistema**)" (`packages/contracts/src/core/index.ts:216-220`). Este
  arquivo é a resposta àquele comentário.
- **Mais consertável.** O cadastro passou a exigir e-mail confirmado, então para toda conta
  nascida depois da 0006 existe um **canal provado** por onde mandar o link. Sem isso, uma
  recuperação de senha seria um mecanismo de tomada de conta com etapas.

## Decisões travadas antes de escrever esta spec (2026-08-18)

Quatro perguntas foram levadas ao Augusto **antes** da spec, porque nenhuma delas se decide a
partir do código. As respostas estão abaixo com o argumento, e não devem ser reabertas na
implementação — foi assim que a 0006 evitou construir e desconstruir o item 4.

| # | Pergunta | Decisão |
|---|----------|---------|
| 1 | A resposta revela se o e-mail tem conta? | **Não** — 202 sempre, mesmo corpo |
| 2 | O link do e-mail autentica? | **Não** — link → senha nova → tela de login |
| 3 | A troca derruba sessões abertas? | **Sim** — `User.senhaAlteradaEm` conferido no `ensureAuthenticated` |
| 4 | Prazo do token | **1 hora** |

### 1. Enumeração: 202 sempre, e a assimetria com o cadastro é deliberada

`POST /auth/senha/esquecida` responde **sempre** `202` com o mesmo corpo, exista ou não conta
para aquele endereço. A tela diz *"se existir uma conta com esse e-mail, enviamos o link"*.

**Isto contraria o que a 0006 decidiu para o cadastro, e de propósito.** Lá o Augusto manteve o
`409 EMAIL_IN_USE` claro (critério **E27** da 0006, item **#40** do roadmap), e o argumento foi:
quem esqueceu que já tinha conta é o caso comum, quem pesca endereços é o raro. **Esse
argumento não transfere para cá**, e é importante enxergar por quê antes de alguém "unificar"
as duas rotas em nome da coerência:

- No **cadastro**, a pessoa acredita que **não** tem conta. Uma resposta ambígua a deixa
  parada sem entender nada — o custo de usabilidade é alto e recai sobre o caso comum.
- No **reset**, a pessoa já acredita que **tem** conta. A mensagem "se existir, enviamos" não
  a confunde: ela vai olhar a caixa de entrada de qualquer jeito, que é exatamente o que faria
  com uma mensagem afirmativa. O custo de usabilidade é quase zero.

Ou seja, é a mesma troca (sigilo × clareza) avaliada em dois pontos onde os preços são
diferentes. **A assimetria fica escrita** — no contrato, no serviço e aqui — porque uma
inconsistência não explicada vira, na primeira refatoração, uma "correção".

O que a decisão fecha: `POST /auth/senha/esquecida` **não** é oráculo de "este endereço tem
conta no Aurea". O `POST /onboarding` continua sendo, com o custo registrado no #40.

**Recusado:** mandar e-mail explicativo ("alguém pediu recuperação, mas não há conta aqui")
para endereços sem conta. Fecharia a enumeração *e* socorreria quem digitou o endereço errado,
mas manda e-mail para caixas que nunca pediram nada — custo de reputação de remetente num
domínio que ainda não tem SPF/DKIM próprio (**#24**, aberto).

### 2. O link não autentica

O fluxo é **link → definir senha nova → tela de login**. `POST /auth/senha/redefinir` troca a
senha e responde **sem `Set-Cookie`**.

O precedente é direto e está escrito **em código**, não só em spec: o ajuste **A2** do
`invariantes-guard` da 0006 proibiu a confirmação de cadastro de emitir sessão para conta
pré-existente, e o `ConfirmarCadastroService.ts:154-166` carrega o raciocínio no comentário —
seria "um login sem senha por rota anônima, fora do `AutenticarAssinanteService` e fora do
`authRateLimiter`".

**Aqui o argumento é mais forte que lá**, e vale dizer em quanto: na 0006 a sessão nasceria
junto com uma conta **recém-criada**, que não tem nada dentro. Aqui ela daria acesso imediato a
uma conta **existente** — agenda, dados de consumidor final, personalização, portal de cobrança
— a partir de um token que trafegou por e-mail e query string. Se há um lugar onde o atalho não
cabe, é este.

**O custo é um passo a mais**, e ele não é só custo: digitar a senha nova na tela de login
**prova que ela funciona**, no minuto seguinte a tê-la escolhido. Uma sessão automática esconde
justamente o erro que a pessoa mais teme cometer ali.

### 3. Sessões abertas são derrubadas

A sessão é um JWT de 7 dias (`emitirTokenSessao.ts`, `JWT_EXPIRES_IN` default `"7d"`) e o
`ensureAuthenticated` hoje faz **só** `jwt.verify` — nenhuma consulta ao banco
(`shared/http/middlewares/ensureAuthenticated.ts:37-50`). Consequência: **hoje trocar a senha
não derruba sessão nenhuma**, inclusive a de quem eventualmente tenha roubado a conta — que é
precisamente o cenário em que a pessoa está trocando a senha.

Uma recuperação de senha que deixa o invasor dentro por mais 7 dias não recupera a conta;
troca a fechadura e deixa a outra chave funcionando. Por isso entra no escopo:

- coluna nova `User.senhaAlteradaEm`;
- o `ensureAuthenticated` compara o `iat` do JWT com ela e recusa o token anterior à troca.

**O custo, escrito por extenso porque é real:** o `ensureAuthenticated` deixa de ser zero-DB e
passa a fazer **uma consulta por requisição privada**. É `findUnique` por chave primária, com
`select` de uma coluna — barato, mas é uma ida ao banco em *toda* rota autenticada da API, e
transforma um middleware síncrono em assíncrono. Não há como pagar menos e ter a garantia: a
lista de revogação tem que morar em algum lugar que o portador do token não controla.

**Recusado: marca de revogação no Redis.** Leitura mais barata e o Redis já é dependência
(`RedisHoldStore`). Mas põe uma decisão feia no caminho de autenticação — Redis fora do ar vira
*fail-open* (revogação esquecida em silêncio, e o `HoldStoreMemoria` já faz esse fallback hoje)
ou *fail-closed* (ninguém entra na API). O Postgres não tem essa ambiguidade: ele já é
condição de funcionamento de toda rota autenticada, então "banco fora" não é um estado novo a
projetar.

**Efeito colateral bem-vindo, e ele é uma correção:** com a consulta no meio, o JWT de um
usuário **apagado** também para de valer. Hoje ele vale os 7 dias inteiros.

### 4. Prazo do token: 1 hora

A 0006 usa 24h para confirmação de cadastro (`HORAS_VALIDADE_CONFIRMACAO`). Aqui é **1h**, e a
diferença não é gosto — é que a janela de risco é outra:

- o token de **cadastro** cria uma conta nova. Um token vazado não abre nada que já existisse;
- o token de **reset** abre uma conta **existente**, com tudo dentro.

Encurtar reduz o tempo em que um e-mail já entregue continua sendo uma credencial viva: caixa
aberta num computador compartilhado, mensagem encaminhada por engano, aparelho perdido com a
caixa sincronizada. 1h é o padrão de mercado e cobre com folga "abri o e-mail e cliquei".

**Recusado: 15 minutos.** Defensável, mas empurra boa parte das pessoas para um segundo pedido
de link — e cada pedido consome o **teto por destino** do `EnviarEmailService`, que é
compartilhado com o e-mail de confirmação (ver §Invariantes 3). Apertar demais aqui faria a
pessoa esbarrar no anti-bombing **tentando se recuperar**, que é o pior lugar possível para um
limite disparar.

## Resultado esperado (critérios de aceite)

### A) Pedir o link

1. O `LoginPage` tem link **"Esqueci minha senha"**, visível sem precisar errar a senha antes.
2. `POST /auth/senha/esquecida` responde **`202` com o mesmo corpo em todo desfecho**: conta
   inexistente, conta existente, limite estourado, envio recusado pelo teto por destino. Nenhum
   `AppError` sai dessa rota — um `429` já seria a diferença que ela existe para não ter.
2b. **E o relógio também não conta.** A resposta não espera o envio do e-mail, e a limpeza
   oportunista roda **antes** do desvio "tem conta / não tem conta". Sem isto o critério 2 é
   decorativo: esperar o SMTP faria o caminho positivo demorar centenas de milissegundos contra
   ~1ms do negativo — duas a três ordens de grandeza, mensuráveis sem estatística nenhuma.
   *(Ajuste **A3** do `invariantes-guard.md` — cenário construído e confirmado.)*
   O que fica verdadeiro, e é o que se afirma: o delta dominante está fechado; o resíduo é um
   `upsert` no caminho positivo, trabalho de banco na casa do milissegundo.
3. Existindo conta, sai um e-mail com link de uso único válido por **1 hora**.
4. Não existindo conta, **nada é enviado** — nem e-mail explicativo. Nenhum efeito colateral,
   nenhuma linha gravada.
5. A tela de confirmação diz *"se existir uma conta com esse e-mail, enviamos o link"* — nunca
   "enviamos", que afirmaria mais do que a resposta permite saber. Mesma honestidade que a
   `VerifiqueEmailPage` já pratica no reenvio da 0006.
5b. **A mesma tela nomeia o segundo estado em que a pessoa pode estar:** *"se você começou um
   cadastro e não confirmou o e-mail, a conta ainda não existe — refaça o cadastro"*, com link
   para o cadastro. A frase é **igual para todo mundo**, então não enumera nada.

   ⚠️ Sem ela existe um beco sem saída, e ele atinge exatamente a população que a 0006 nomeou
   como seu risco nº 1 (abandono no passo do e-mail): quem tem `CadastroPendente` e nenhum
   `User` ouve *"Credenciais inválidas"* no login e *"se existir uma conta"* no reset, e **nada
   em lugar nenhum diz a verdade**. Ficaria dependendo de atendimento humano, que é o que esta
   spec existe para eliminar. *(Achado **C3** do `critique.md`.)*

   Não confundir com a lição do **C4 da 0006** ("quando a tela precisa de um parágrafo para
   desdizer o formulário, o defeito é do formulário"): esta frase não desfaz uma impressão que
   a tela criou — ela **nomeia um estado real**. Copy que desambigua é solução; copy que se
   desculpa é sintoma.
6. A tela oferece **reenviar**, com trava local espelhando `SEGUNDOS_ENTRE_ENVIOS` (60s).

### B) Redefinir

7. O link leva a `/redefinir-senha`, com campos **senha nova + confirmação** e o **indicador de
   força** — os mesmos componentes e a mesma função pura do cadastro (`avaliarForcaSenha`).
8. A senha nova passa pela **mesma política da 0006**: piso 10, teto 72, lista de bloqueio,
   recusa de repetição/sequência. Uma implementação só, nos dois lados.
9. A **regra de contexto** (não usar nome, e-mail ou nome do estabelecimento na senha) também
   vale — e ela é aplicada **no servidor**, porque a requisição anônima não carrega esses dados
   para o schema conferir. Sem isto, `barbeariadoze1` seria recusada no cadastro e aceita no
   reset, o que é uma porta de rebaixamento de política.
9b. **Consequência aceita:** nesta tela o indicador de força roda sem contexto, então ele pode
   dizer "Forte" para uma senha que o servidor recusa pela regra 9. O erro do servidor diz o
   motivo por extenso. A saída alternativa — mandar nome/e-mail da conta para a tela — faria o
   token virar um leitor de dados da conta antes de a senha ser trocada, e é pior que o
   problema. ⚠️ O que **não** se pode fazer é o inverso: afrouxar a regra 9 no servidor para
   casar com o indicador.
10. `POST /auth/senha/redefinir` **não emite sessão** — nenhum `Set-Cookie` sai dela, em
    desfecho nenhum. A pessoa termina na tela de login.
11. O token é de **uso único**: consumi-lo e gravar a senha nova são a **mesma transação**, com
    deleção condicional — não existe desfecho em que o token foi gasto e a senha não mudou.
12. Token inválido, expirado ou já usado produzem a **mesma** resposta, com a mesma mensagem.
13. A tela distingue **dois** desfechos ruins, porque a ação certa é diferente em cada um:
    - **token ausente na URL** (a pessoa deu F5, ou abriu o endereço direto — e depois do
      critério 18 a URL está limpa, então nem o "voltar" o traz de volta) ⇒ *"abra novamente o
      link do e-mail"*. O link **continua válido**, não foi consumido;
    - **token recusado pelo servidor** (inválido, expirado ou já usado) ⇒ **pedir outro link**
      em um clique, sem redigitar nada.

    ⚠️ Juntar os dois num só faria a pessoa pedir um link de que não precisava e **queimar um
    dos 3 envios** do teto por conta — o mesmo teto dimensionado para sobrar folga a ela.
    *(Ajuste **A2** do `invariantes-guard.md`.)*
14. Trocar a senha **invalida todas as sessões emitidas antes da troca**, em qualquer navegador
    ou aparelho. A pessoa refaz o login com a senha nova.
14b. **De carona, o `tenantId` da sessão passa a vir do banco, não do JWT.** A consulta que o
    critério 14 obriga já traz a linha do usuário; ler mais uma coluna dela custa zero e faz a
    invariante 1 valer **por construção** na superfície privada inteira, em vez de depender do
    segredo do JWT. Divergência entre o token e o banco ⇒ 401. *(Ajuste **A1** do
    `invariantes-guard.md` — não é furo que esta spec abre, é furo antigo que ela pode fechar
    de graça, e a chance não volta.)*
15. Contas antigas **não** são deslogadas pelo deploy: a migration preenche `senhaAlteradaEm`
    com o `createdAt` da conta, que é anterior a qualquer sessão viva. Mesmo princípio que
    manteve `LoginInput.senha` em `min(1)` na 0006 — ninguém é trancado para fora por um deploy.

### C) O token

16. 256 bits de `randomBytes`, guardado **hasheado** (SHA-256). Um dump do banco não permite
    redefinir a senha de ninguém. É o mesmo mecanismo da 0006, **promovido** para
    `shared/infra/tokens/` — não uma segunda implementação.
17. O token **nunca** aparece em log, métrica, mensagem de erro ou corpo de resposta.
18. **O token não fica na URL depois de lido.** A tela o remove do endereço com
    `history.replaceState`, declara `Referrer-Policy: no-referrer` e não carrega recurso de
    terceiro. Ajuste **A3** da 0006, aplicado aqui pela mesma razão — e aqui o portador abre
    conta existente, não cria conta nova.

### D) A superfície pública não afrouxa

19. As duas rotas são anônimas e têm **rate-limit por IP**, validação zod forte, honeypot
    `website` no pedido e resposta de exposição mínima.
20. **Nenhum endereço pode ser bombardeado.** O e-mail de reset passa pelo `EnviarEmailService`
    — ponto único de envio do core — e portanto pelo **teto por destino** em Redis. Nenhum
    envio por fora dele.
21. O teto por **conta** (envios do mesmo pedido de reset) é estritamente **menor** que o teto
    por destino, para que um atacante não consiga esgotar o orçamento de e-mail da vítima. Ver
    §Invariantes 3.
22. `POST /auth/senha/redefinir` **não** é rota de login: ela não consulta senha, não compara
    hash e não emite token de sessão. O `AutenticarAssinanteService` continua sendo o único
    caminho de autenticação do sistema.

## Escopo

- **Dentro:** modelo `TokenRedefinicaoSenha` + coluna `User.senhaAlteradaEm` + migration ·
  promoção de `gerarToken`/`hashToken` para `shared/infra/tokens/` (movimentação pura) ·
  `SolicitarRedefinicaoSenhaService` e `RedefinirSenhaService` · duas rotas anônimas com
  rate-limiter próprio · render do e-mail de redefinição em `core/auth/emails/` · checagem de
  `senhaAlteradaEm` no `ensureAuthenticated` · contratos (`EsqueciSenhaInput`,
  `RedefinirSenhaInput`, constantes) · link no `LoginPage` + duas telas no painel · testes
  (unitários + HTTP das duas rotas + invariantes + anti-abuso).

- **Fora:**
  - **Trocar a senha estando logado** ("senha atual → senha nova", no painel). É outro fluxo,
    em superfície privada, sem token e sem e-mail. Herda o `senhaAlteradaEm` que esta spec
    cria — vira item de roadmap.
  - **Segundo fator / MFA.** Fundação inteira, e nenhuma parte desta spec a pressupõe.
  - **Exigir e-mail confirmado para redefinir.** Não é possível hoje: a 0006 prova a posse do
    e-mail **por construção** (o tenant só nasce depois da confirmação) e não gravou nenhuma
    coluna `emailConfirmadoEm` para consultar depois. Contas anteriores à 0006 têm e-mail
    nunca verificado e são indistinguíveis das outras. Ver §Riscos 2 — declarado, medido e
    virando item de roadmap, não resolvido aqui.
  - **Bloquear a conta após N tentativas.** Não é o modelo de ameaça: o token tem 256 bits,
    então não há adivinhação a conter. Bloqueio por tentativa aqui seria uma alavanca de
    negação de serviço contra o dono da conta.
  - **Notificar por e-mail que a senha foi alterada** ("não foi você?"). É a defesa certa para
    o caso "invasor troca a senha do dono" — e ela precisa de uma decisão de produto que esta
    spec não tem (o que a mensagem oferece como ação, já que não há reversão). Roadmap.
  - **Remetente por tenant / SPF-DKIM** — é o **#24**, e este e-mail não seria coberto por ele
    de qualquer forma sem uma decisão nova (existe tenant, mas a personalização mora em
    `modules/agendamento`).
  - **Job de limpeza dos tokens expirados** — a limpeza é oportunista, mesmo raciocínio do
    **#38** para `cadastros_pendentes`.

## Invariantes (obrigatório — ver system/invariantes.md)

### 1. Isolamento por tenant

Esta é a primeira tabela nova desde a 0005 que **não precisa de exceção declarada**, e vale
registrar o contraste, porque ele mostra que a regra tem conteúdo:

- `StripeWebhookEvent` (0005) *poderia* carregar `tenantId` e carrega, opcionalmente;
- `CadastroPendente` (0006) **não pode** — ele existe justamente porque o tenant ainda não
  existe;
- `TokenRedefinicaoSenha` (0007) **pode e deve**: ele aponta para um `User`, e todo `User` tem
  tenant. A coluna é preenchida a partir de `user.tenantId` no momento da criação, com índice.

As duas rotas são anônimas e **nenhuma delas aceita tenant como entrada**. O caminho é sempre
`e-mail → User → tenantId` ou `tokenHash → linha → userId`, e a escrita é uma só: o `senhaHash`
e o `senhaAlteradaEm` do **usuário dono daquele token**. Não existe caminho, nem teórico, para
escrever no usuário de outro tenant — não há parâmetro por onde um segundo usuário entraria.

**A revogação fecha, de carona, uma frouxidão antiga da invariante 1.** Ela manda a rota
privada resolver o tenant do "usuário autenticado, nunca de header/param" — mas hoje
`req.user.tenantId` é copiado do **payload do JWT** (`ensureAuthenticated.ts:41-45`), que é um
artefato portador, e nada confere se ele bate com o banco. Nunca foi explorável (forjar o
payload exige o `JWT_SECRET`), e nunca houve motivo para pagar por uma consulta só para fechar
isso. Com o critério 14 a consulta passa a existir de qualquer forma — então o tenant passa a
sair da linha do banco, e a invariante deixa de depender do segredo do JWT. Ver critério 14b.

⚠️ **A rota de redefinição carrega um identificador e é anônima** — mesma forma do webhook da
0005 e da confirmação da 0006, e por isso o mesmo cuidado. O que a segura é o token: 256 bits,
hasheado em repouso, uso único e com 1h de prazo. E o identificador **não é escolhido por quem
chama**: ele resolve uma linha, e a linha diz em qual usuário escrever.

### 2. Entitlement

**Nenhuma exceção nova, e nenhuma exceção usada.** As duas rotas não leem nem escrevem recurso
de módulo, não consultam `Subscription` e não passam por `ensureEntitlement` porque não há
recurso de módulo em jogo — são rotas de **conta**, não de produto. É a mesma natureza do
`POST /auth/login`, que também vive fora do portão desde a 0001.

⚠️ Consequência que precisa ficar dita: recuperar a senha **não** dá acesso a nada que a
assinatura não desse. Quem redefine a senha de um tenant com assinatura vencida entra e
encontra o paywall, exatamente como antes — `derivarEstadoAssinatura` continua sendo a única
fonte de `liberado`. Recuperar senha não é recuperar entitlement, e o desenho não cria nenhum
ponto onde os dois pudessem ser confundidos.

Nota relacionada: o pedido de reset **não** verifica se o tenant está ativo. Verificar seria
inútil (o `AutenticarAssinanteService` já recusa login de tenant não-ativo, e é lá que a regra
mora) e invisível de fora (a resposta é 202 em todo caso). Mais importante: a senha nova fica
valendo, então no dia em que o tenant voltar a ficar ativo o login simplesmente funciona.

### 3. Superfície pública endurecida

Duas rotas anônimas, uma delas mandando e-mail e a outra trocando uma credencial. Tratamento:

- **Rate-limit por IP nas duas**, modelado no `onboardingRateLimiter` (5/h no pedido, mais
  folgado na redefinição — a pessoa legítima pode reabrir o link, voltar no histórico ou trocar
  de navegador, e adivinhar 256 bits não é ameaça a conter).
- **Teto por destino, em contador não-recriável** — o e-mail sai pelo `EnviarEmailService`, que
  faz `INCR`+TTL em Redis sobre `email:core:destino:<endereço>`
  (`EnviarEmailService.ts:47-56`). É a defesa que o ajuste **A1** da 0006 construiu, e ela vale
  aqui sem uma linha nova.

  ⚠️ **O reset divide o mesmo orçamento com a confirmação de cadastro**, porque a chave é o
  endereço. Isso está **certo** — é a mesma vítima, e dois orçamentos separados dobrariam o que
  um endereço pode receber, desfazendo metade do A1. Mas tem duas consequências que precisam
  estar escritas:
  1. quem acabou de se cadastrar e pede reset em seguida pode esbarrar no teto, e vai ver a
     tela dizer "enviamos" sem nada chegar (a resposta é 202 mesmo quando o envio é recusado —
     ver o item seguinte);
  2. o pedido de reset é a **primeira** forma de fazer um endereço **com conta** receber e-mail
     do Aurea. Hoje ele não recebe nenhum: `POST /onboarding` devolve 409 sem enviar, e o
     `/reenviar` só age havendo cadastro pendente. Ou seja, esta spec abre uma superfície de
     consumo do orçamento alheio que não existia.
- **Teto por conta menor que o teto por destino** — é a resposta ao item 2 acima, e é o único
  ponto em que o desenho vai além de copiar a 0006. `MAX_ENVIOS_REDEFINICAO = 3` contra os 5 do
  `NOTIF_DESTINO_LIMITE`: um atacante que martele o reset de uma vítima conhecida queima no
  máximo 3 dos 5 envios dela na janela, deixando 2 para o que ela realmente precise receber.
  E — diferente do contador da 0006 que o A1 derrubou — **esta linha não é recriável por quem
  ataca**: ela é única por `userId` e o upsert **incrementa**, nunca recria.

  Limite honesto do mecanismo, declarado: expirado o token (1h) a limpeza oportunista remove a
  linha e o contador recomeça. Na prática o teto é "3 por hora por conta", que é o que se
  pretende.
- **Resposta de exposição mínima.** `POST /auth/senha/esquecida` responde 202 com corpo vazio
  em **todo** desfecho — inclusive quando o envio foi recusado pelo teto por destino, e isso é
  deliberado: esse teto pode ter sido consumido por um **terceiro** atacando o endereço, e
  responder diferente contaria a quem ataca que ele acertou o alvo. Mesma lógica que o
  `IniciarCadastroService` já aplica (`IniciarCadastroService.ts:112-115`).
  `POST /auth/senha/redefinir` devolve `200 {}` — nem e-mail, nem nome, nem nada da conta.
- **Exposição mínima também no tempo de resposta.** O envio sai do caminho da requisição e a
  limpeza oportunista roda antes do desvio (critério 2b). ⚠️ Esta é a defesa que a **0006 não
  precisou ter**: lá o critério E28 (igualação de tempo) foi esvaziado quando o Augusto manteve
  o `409 EMAIL_IN_USE`, porque com a resposta declaradamente diferente não havia timing a
  esconder. A 0007 tomou a decisão **oposta** na mesma pergunta, e herdar o desenho de envio da
  0006 sem reintroduzir esta defesa deixava a decisão 1 inteira apenas no papel.
- **Validação forte com zod** nas duas entradas, com honeypot `website` no pedido.
- **Segredos:** senha só como hash bcrypt; token só como SHA-256 no banco; token fora de
  log/erro/resposta; e o token **fora da URL** assim que lido (A3).
- **Nada de dado de outro tenant** atravessa essas rotas — elas não têm como consultar um.
- **Negação de registro residual, declarada:** pedir reset de novo invalida o link anterior.
  Um atacante que conheça o endereço pode, dentro dos tetos, manter quebrado o link de quem
  está tentando se recuperar. É temporário (1h), limitado a 3/h por conta, e é da mesma família
  da negação que a 0006 declarou no re-POST do cadastro — por isso fica escrito aqui em vez de
  descoberto depois.

## Impacto por app

- **api:** migration (`tokens_redefinicao_senha` + `users.senhaAlteradaEm`) · promoção de
  `gerarToken`/`hashToken` para `shared/infra/tokens/tokenOpaco.ts` (movimentação pura, sem
  mudança de comportamento) · `montarEmailRedefinicaoSenha` em `core/auth/emails/` ·
  `SolicitarRedefinicaoSenhaService` · `RedefinirSenhaService` · duas rotas em
  `core/auth/routes.ts` + rate-limiters · `ensureAuthenticated` passa a ser assíncrono e a
  conferir `senhaAlteradaEm` · `ConfirmarCadastroService` grava `senhaAlteradaEm` na criação ·
  testes.
- **painel:** link "Esqueci minha senha" no `LoginPage` · `EsqueciSenhaPage` (`/esqueci-senha`,
  com os dois estados: formulário e "olhe sua caixa") · `RedefinirSenhaPage`
  (`/redefinir-senha`, consumindo o token do link com o tratamento A3) · `lib/api/senha.ts`.
- **agendar:** **nenhuma mudança.** O consumidor-final não tem conta.
- **contracts (@aurea/contracts):** `packages/contracts/src/core/redefinicaoSenha.ts` com
  `HORAS_VALIDADE_REDEFINICAO`, `MAX_ENVIOS_REDEFINICAO`, `EsqueciSenhaInput` e
  `RedefinirSenhaInput`. `SenhaForte` e `problemasDaSenha` são **reusadas**, não redefinidas.

## Contratos de API envolvidos

- **Novo:** `POST /auth/senha/esquecida` → `202 {}` — pública, anônima, não-enumerante.
- **Novo:** `POST /auth/senha/redefinir` → `200 {}` — pública, anônima, **sem `Set-Cookie`**.
- **Nenhum contrato existente muda.** `LoginInput` (incluindo o `senha: min(1)`),
  `LoginResponse`, `OnboardingInput` e `OnboardingResponse` ficam exatamente como estão. Esta
  spec só acrescenta.

## Notificações (WhatsApp / e-mail)

**Um** e-mail: **redefinição de senha** — link único, 1h, uso único. Transacional e disparado
por ação explícita de alguém que digitou aquele endereço.

O render fica em `core/auth/emails/`, seguindo o argumento da 0006: transporte e canal são
infraestrutura (e já estão em `shared/infra/email/`), **render é domínio**.

⚠️ **Aqui existe tenant** — diferente do e-mail de confirmação, que a 0006 usou como prova do
argumento. Mesmo assim o e-mail usa a identidade padrão do Aurea, e o motivo é a direção de
dependência, não a ausência do dado: a personalização por tenant vive em
`modules/agendamento` (`ObterPersonalizacaoService`), e `core` não importa de `modules`. Pintar
este e-mail com a cor do estabelecimento exigiria promover a personalização para o núcleo, que
é uma spec inteira e não tem nada a ver com recuperar senha.

O e-mail **não** repete o endereço de destino no corpo nem nomeia o estabelecimento na linha de
assunto: quem o recebe já sabe as duas coisas, e o assunto é a parte que aparece em notificação
de tela bloqueada.

## Riscos / questões em aberto

1. **O custo do `senhaAlteradaEm` no caminho quente.** Toda requisição privada ganha um
   `findUnique` por PK. É o preço da decisão 3, assumido de olhos abertos. Mitigação disponível
   se doer: a consulta é a candidata natural a um cache curto por `userId` — mas cache de
   revogação tem semântica desagradável (uma janela em que o token revogado ainda passa), então
   não entra sem medição. Sem instrumentação no projeto, a medição é a mesma grosseira do
   **#36**.
2. **Contas anteriores à 0006 têm e-mail nunca verificado — e esta spec manda link para elas.**
   Medido no dev em 2026-08-18: **4 contas, 3 delas anteriores** à migration
   `20260818185714_0006_cadastro_pendente_e_plano_pretendido`. Para essas, o e-mail é a
   identidade de login mas ninguém provou controlá-lo; se uma delas foi cadastrada com o
   endereço errado ou de outra pessoa, o reset entrega a conta a quem tem aquela caixa.
   **Não é resolvível nesta spec** sem uma coluna `emailConfirmadoEm` que a 0006 não criou (ela
   prova a posse por construção, não por registro) e sem uma decisão sobre o que fazer com as
   contas legadas — que seria trancá-las para fora, exatamente o que a 0006 se recusou a fazer.
   Fica declarado, é uma população pequena e conhecida, e vira item de roadmap. ⚠️ Note que o
   risco **já existe hoje** de outra forma: essas contas já têm um e-mail não verificado como
   identidade; esta spec o torna acionável.
3. **O reset consome o orçamento anti-bombing da vítima.** Descrito em §Invariantes 3 e
   mitigado com `MAX_ENVIOS_REDEFINICAO` (3) abaixo do `NOTIF_DESTINO_LIMITE` (5). O resíduo
   aceito: um atacante ainda degrada a experiência de recuperação de alguém cujo endereço ele
   conhece. Não há como eliminar sem introduzir um oráculo (responder diferente) ou um
   bloqueio por conta (alavanca de negação de serviço).
4. **A pessoa só descobre que o link expirou depois de digitar a senha nova.** Consequência do
   desenho de uma requisição só, e ela pesa mais com 1h de prazo do que pesaria com 24h. A
   alternativa — validar o token antes de mostrar o formulário — exigiria uma terceira rota
   anônima cujo único trabalho é dizer se um token existe. Preferido o custo de usabilidade,
   mitigado pelo critério 13 (pedir outro link em um clique).
5. **`EMAIL_TRANSPORTE=log` em produção deixa a recuperação muda.** Mesmo fail-open que a 0006
   assumiu (risco 3 de lá) e mesmo aviso de boot já implementado — esta spec não piora nem
   melhora o quadro, só acrescenta um segundo e-mail que depende dele.
6. **Movimentação de `gerarToken`/`hashToken` para `shared`.** É código vivo do cadastro. Risco
   baixo (duas funções puras, sem estado, sem I/O) e mitigado do jeito que o achado **C2** da
   0006 ensinou: commit isolado, **antes** de qualquer mudança de contrato, com a suíte de
   **326** testes verde antes e depois — enquanto a referência ainda existe.
7. **Não há aviso ao dono quando a senha muda.** Se um invasor com acesso à caixa de entrada
   redefinir a senha, o dono legítimo descobre ao não conseguir entrar. O aviso "sua senha foi
   alterada" está fora do escopo por falta de decisão de produto sobre o que ele oferece como
   ação. Roadmap.
