# [0017] Sessão do painel sincronizada entre abas

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#74** do roadmap. Levantado pelo `invariantes-guard` da `core/0014` (achado A4), que o
> aceitou fora de escopo com a condição de nascer com a severidade certa: **é invariante 1**.

## Problema / motivação

A `core/0014` isolou o cache do painel **por aba**: a época de sessão e a limpeza do cache vivem na
memória de uma aba (`lib/sessao.ts:60`). O cookie de sessão, por outro lado, é **do navegador**, e
todas as abas o usam.

Cenário, com duas abas do painel abertas:

1. A aba 1 está logada como **A**.
2. Na aba 2, A clica em Sair e **B** entra.
3. A aba 1 não fica sabendo de nada. O `me` tem `staleTime: Infinity` (`AuthContext.tsx:49`) e
   nunca é revalidado, então a tela continua dizendo que é A.
4. Toda busca **nova** da aba 1 (foco, remontagem, navegação) sai com o cookie de B e volta com
   dados de B. A tela passa a misturar o que ficou em cache de A com dados de B.
5. Há ainda duas consequências concretas:
   - as **mutações** da aba 1 gravam no tenant de B. A decisão foi tomada olhando a tela de A;
   - as mensagens de WhatsApp da aba 1 podem sair para os clientes de B **com o nome do
     estabelecimento de A**. O nome vem de `useEstabelecimento` (`ReservaDetalheSheet.tsx:30`),
     que é query em cache (core/0016), e os clientes vêm da agenda, que é refeita com o cookie
     de B.

### Duas lacunas da 0014 que este cenário expõe

- **Porta pronta, ninguém bate.** `buscarSessao` (`lib/sessao.ts:113-124`) já trata um `me` que
  volta com outro `id` como troca de sessão e limpa o cache. O que falta é **alguém refazer o
  `me`** quando a sessão muda em outra aba.
- **Quando a porta abre, a árvore não remonta.** Os únicos lugares que remontam a árvore são
  `estabelecerSessao` e `sair` (`AuthContext.tsx:62,77`). Se `buscarSessao` detectar a troca, a
  época sobe e o cache é limpo, mas a `geracao` não muda: um `confirm` de A que ficou pendente,
  com o nome de um cliente de A, sobrevive e executaria a ação com o cookie de B. Esse é
  exatamente o defeito que a D7 da 0014 fechou para a troca na mesma aba.

## Resultado esperado (critérios de aceite)

1. **C1 — sair em outra aba desloga aqui.** Com as abas 1 e 2 logadas como A, sair na aba 2 leva
   a aba 1 ao `/login` sem precisar de F5 nem de foco. A época sobe, o cache (menos a sessão) é
   descartado e a árvore remonta.
2. **C2 — entrar como outro usuário em outra aba troca aqui.** Se a aba 2 entra como B (pelo login
   ou pela confirmação de cadastro), a aba 1 passa a ser B: a época sobe, o cache de A é
   descartado, a árvore remonta e o cabeçalho mostra B. Nenhum dado de A continua na tela, e
   nenhuma resposta que ainda estava em voo na sessão de A chega à sessão de B. Isso vale **com
   um operador só**. Duas pessoas agindo ao mesmo tempo em abas diferentes caem nos R4/R5.
3. **C3 — o mesmo usuário não apaga nada.** Se a aba 2 entra de novo como **A**, a aba 1 não
   descarta o cache nem remonta (o que ela mostra continua certo).
4. **C4 — sem pingue-pongue.** A aba que **recebe** a notícia aplica a troca só localmente e não a
   retransmite. Só uma ação local (login, confirmação de cadastro, sair) avisa as outras abas.
5. **C5 — mensagem inválida é ignorada.** Qualquer coisa no canal que não tenha a forma esperada
   (validada por zod contra `UserPublic`) não muda nada.
6. **C6 — toda subida de época remonta a árvore,** venha ela de uma ação local, de outra aba ou de
   `buscarSessao`. Isso fecha a segunda lacuna acima. A passagem de deslogado para logado pelo
   foco não sobe a época, porque não há cache de ninguém a descartar (T13c da 0014), e por isso
   não remonta.
7. **C7 — rede de segurança no foco.** Quando a aba volta a ficar visível, o `me` é revalidado
   (`refetchOnWindowFocus: "always"`), sempre por `buscarSessao`. Isso cobre o aviso perdido:
   aba congelada no celular, navegador sem `BroadcastChannel`. Um `me` que volta `401` é tratado
   como "não há sessão": a aba vai ao `/login` (em vez de continuar com a tela de A, que é o
   que o react-query faria mantendo o dado anterior em erro).
8. **C8 — travado por teste estrutural.** `BroadcastChannel` só aparece em `lib/sessao.ts`, o
   `AuthProvider` assina o canal e os ouvintes, e o `meQuery` mantém `queryFn: buscarSessao` e
   `refetchOnWindowFocus: "always"`.

## Escopo

- **Dentro:** `apps/painel` — `lib/sessao.ts`, `contexts/AuthContext.tsx`, testes de
  comportamento e o gate estrutural.
- **Fora:**
  - **O resto do #65 (fluxo de `401`).** Esta spec cobre só o `401` **do `me`**, que leva ao
    `/login` (C7). Continuam fora a **explicação** do `SESSAO_REVOGADA` e a reação ao `401` das
    outras queries.
  - **#75 (logout que falha).** Se o `POST /auth/logout` falhar, a aba 2 mostra `/login` e agora
    **avisa as outras**, que também vão para o `/login`, mas o cookie de A continua válido. O
    comportamento fica coerente entre as abas, e o defeito continua sendo o #75.
  - **`apps/admin`**, que usa bearer em memória, por aba, e não sofre deste problema.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** é o objetivo desta spec, do lado da UI. A api já isola por
  `req.user` (`withTenant`). O que se corrige é a tela **atribuir** a um tenant dados e ações de
  outro. Cada aba passa a conhecer a sessão que o cookie realmente carrega: na hora, pelo canal,
  e no foco, pela revalidação.
- **Entitlement:** não muda. Nenhuma rota nova. `ExigeAssinatura`/`useModuloLiberado` deixam de
  decidir com a assinatura de outro tenant, que é descartada na troca.
- **Superfície:** privada (painel). O canal é `BroadcastChannel`, **same-origin por definição**:
  só um script da própria origem do painel escreve nele, e esse script já teria o cookie e a tela
  inteira. Mesmo assim a mensagem passa por validação zod, e a forma inválida é descartada.

## Impacto por app

- api: nenhum.
- painel: `lib/sessao.ts` (canal, recebimento, ouvintes de troca), `contexts/AuthContext.tsx`
  (assinatura do canal e dos ouvintes, `refetchOnWindowFocus: "always"` no `me`) e testes.
- agendar: nenhum.
- contracts: nenhum. `UserPublic` já existe e é reusado para validar a mensagem, que não é
  contrato de API.

## Contratos de API envolvidos

`GET /auth/me`, que já existe. Passa a ser chamado a cada vez que a aba volta a ficar visível.

## Notificações (WhatsApp / e-mail)

Nenhuma nova. Corrige o nome errado nas mensagens de WhatsApp do cenário acima.

## Riscos / questões em aberto

- **R1 — janela no caminho do foco.** Quando só a rede de segurança atua (o aviso se perdeu), o
  foco dispara ao mesmo tempo o `me` e as outras queries. Durante uma ida e volta ao servidor,
  a tela ainda é a de A, e as respostas de B entram no cache de A. Uma ação que não depende de
  `id` (salvar a Configuração ou a Personalização, criar um serviço) disparada **nesse
  intervalo** gravaria valores de A no tenant de B. Isso exige, ao mesmo tempo, que o aviso tenha
  se perdido (navegador sem `BroadcastChannel`, aba congelada) e um clique em menos de uma ida e
  volta. O caminho principal, o canal, chega **antes** do foco e não tem essa janela. Fechar de
  vez exige que o servidor confira a sessão esperada (R6).
- **R2 — custo.** Um `GET /auth/me` a cada vez que a aba volta a ficar visível, por aba. Soma-se ao
  `findUnique` por requisição do `ensureAuthenticated` (#46). É barato e fica registrado.
- **R3 — confiança no conteúdo da mensagem.** A aba que recebe grava o `UserPublic` que veio no
  canal, sem perguntar ao servidor. A alternativa, refazer o `me`, falha justamente no caso de
  sair: o `me` recebe `401` e o react-query mantém A (ver "Fora", #65). Como o canal é
  same-origin, confiar nele equivale a confiar no próprio código do painel. O foco (C7) corrige
  qualquer divergência na volta.
- **R4 — a janela do próprio aviso.** Entre o cookie mudar na aba 2 (a resposta do login) e a
  mensagem chegar na aba 1, passam milissegundos. Uma mutação que a aba 1 dispare **nesse
  intervalo** sai com o cookie de B. Nenhum mecanismo do cliente fecha isso, porque o cookie é
  compartilhado e não avisa ninguém quando muda. Fechar de verdade exigiria que o servidor
  soubesse a sessão que o cliente **acredita** ter (por exemplo, um `userId` esperado em cada
  mutação, recusado quando divergir). Isso é mudança de api e fica fora. Achado 6 da crítica.
- **R5 — dois logins quase simultâneos.** A entra na aba 1 e B entra na aba 2 com poucos
  milissegundos de diferença. O cookie final é o da **última resposta**, mas as mensagens podem
  chegar em outra ordem. As abas podem acreditar num usuário diferente do cookie até o próximo
  foco. É o limite do R3 (confiar na mensagem) e exige duas pessoas no mesmo navegador ao mesmo
  tempo.
- **R6 — o fechamento de verdade é do servidor.** R1, R4 e R5 são a mesma falha: o cliente age
  com uma crença sobre a sessão, e o cookie pode ter mudado por baixo. O servidor conferir a
  sessão esperada (um header com o `userId` em que a aba acredita, com `409` quando divergir)
  fecha os três por construção. Isso é mudança de api e vai para o roadmap como invariante 1.
- **Notas da crítica, aceitas sem mudança:** com três abas ou mais, a ordem das mensagens pode não
  bater com a ordem dos cookies (7); uma aba confirmando cadastro enquanto outra entra como B
  (8); uma aba em `/suspenso` que recebe a troca (9, texto fixo, sem dado); o toast de A que
  sobrevive até 3,8 s (10, herdado da 0014); abas de versões diferentes do painel depois de um
  deploy, que podem recusar a mensagem uma da outra (12). Em todos esses casos o foco (C7)
  reconcilia.
