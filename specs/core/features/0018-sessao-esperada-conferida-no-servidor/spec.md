# [0018] O servidor confere a sessão em que a aba acredita

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Item **#79** do roadmap (seção S), 🔴 invariante 1. É o **R6** da `core/0017`: o fechamento
> por construção dos R1, R4 e R5 daquela spec.

## Problema / motivação

A `core/0017` sincroniza as abas do painel **pelo cliente** (`BroadcastChannel` + foco), mas o
cookie de sessão é do navegador e muda **antes** de qualquer aviso chegar. Sobram três janelas,
todas com a mesma causa:

- **(a) a janela do aviso (R4 da 0017):** entre o `Set-Cookie` do login na aba 2 e a mensagem
  chegar na aba 1 passam milissegundos;
- **(b) o aviso perdido (R1):** sem canal (aba congelada, navegador sem `BroadcastChannel`), o
  foco dispara o `me` **e** as outras queries juntos, e por uma ida e volta a tela de A convive
  com o cookie de B. As respostas de B entram no cache de A;
- **(c) dois logins quase simultâneos (R5):** as mensagens chegam fora da ordem dos cookies, e
  uma aba passa a acreditar num usuário que não é o do cookie até o próximo foco.

Em todas, uma requisição decidida olhando a tela de A sai com o cookie de B. As mutações que não
dependem de `id` são as perigosas: salvar a Configuração ou a Personalização, criar um serviço
ou um profissional gravam **valores de A no tenant de B**. As leituras põem dados de B na tela
de A (a agenda de B com o nome do estabelecimento de A nas mensagens de WhatsApp, o caso que
motivou a 0017).

Nenhum mecanismo do cliente fecha isso, porque o cookie não avisa quando muda. Só o servidor
vê, na mesma requisição, a sessão real (o cookie) e a sessão em que a aba acredita.

## Resultado esperado (critérios de aceite)

1. **C1 — a aba declara em quem acredita.** Toda requisição do cliente HTTP do painel (`api.ts`)
   leva o header `x-aurea-sessao` com o `id` do usuário **da árvore que está montada na tela**,
   gravado no commit (efeito de layout), e **não** o do cache: entre uma troca gravada no cache e
   o commit da tela nova, a tela ainda é de A, e o header também (NO-GO/AJ-1 do
   `invariantes-guard`). Sem usuário na tela (deslogado, ou o primeiro `me` ainda em voo), o
   header não vai. O carimbo sempre sobrescreve, como o da época (0014).
2. **C2 — a api recusa a divergência com `409`.** Em toda rota que passa por
   `ensureAuthenticated`, **de qualquer método**, se o header vier e for diferente de
   `req.user.id`, a resposta é `409 SESSAO_DIVERGENTE`, **antes** do `withTenant`, do
   `ensureEntitlement` e do handler. Nada é lido nem gravado.
3. **C3 — sem header, tudo como hoje.** Requisição autenticada sem o header segue normalmente.
   Isso cobre as abas do painel abertas antes do deploy, integrações por bearer e a suíte de
   testes atual, que não muda de resultado.
4. **C4 — o `me` é a porta de reconciliação e não é conferido.** `GET /auth/me` responde o
   usuário do **cookie** mesmo com o header divergente. É por ele que a aba descobre a verdade.
5. **C5 — o painel trata o `409` como troca de sessão.** Ao receber `409` + `SESSAO_DIVERGENTE`,
   o painel revalida o `me` pela porta de `lib/sessao.ts` (`buscarSessao`): se o cookie é de B, a
   época sobe, o cache de A é descartado e a árvore remonta (0014/0017); se não há mais sessão,
   vai ao `/login`. O erro continua chegando a quem chamou, com uma mensagem leiga e neutra, que
   não diz nada de B.
6. **C6 — precedências.** Sem cookie válido, continua `401` (o `409` só existe para quem está
   autenticado). O `409` vem antes de `402`, `403` e `404 TENANT_NOT_FOUND`: uma requisição que
   nem é da sessão certa não recebe veredito nenhum sobre o tenant de B.
7. **C7 — só o painel é afetado.** `apps/admin` (portão próprio, `ensureAdmin`, bearer),
   `apps/agendar` (anônimo) e as rotas anônimas do núcleo (`/auth/login`, `/auth/logout`,
   recuperação de senha, `/onboarding/*`) não conferem nem mandam o header.
8. **C8 — travado por teste.** Testes HTTP pelo app real (`409` numa leitura e numa mutação do
   núcleo e do módulo, o `me` isento, a ausência do header, as precedências, o preflight de CORS)
   e travas estruturais nos dois lados (o middleware confere; só o `/me` usa a variante isenta; o
   `api.ts` carimba e reage ao par `409` + `code`).

## Escopo

- **Dentro:** `packages/contracts` (nome do header e `code`), `apps/api`
  (`ensureAuthenticated`, `/auth/me`, testes) e `apps/painel` (`lib/sessao.ts`, `lib/api.ts`,
  `AuthContext.tsx`, testes e gate).
- **Fora:**
  - **`POST /auth/logout` numa aba que acredita em A com o cookie de B.** O logout não passa por
    `ensureAuthenticated` (precisa funcionar com o token vencido) e continua apagando o cookie
    que estiver lá, deslogando B. Não grava dado de tenant: é incômodo, não vazamento. Vai para
    o roadmap.
  - **O resto do #65** (explicar o `SESSAO_REVOGADA`, reagir ao `401` das outras queries).
  - **`apps/admin`**, com sessão por aba em memória, que não tem o problema.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** é o objetivo. O tenant continua vindo **só** de `req.user` (o
  header nunca escolhe tenant nem usuário: ele só pode **recusar**). O que muda é que uma
  requisição cuja decisão foi tomada sobre a tela de outro usuário não chega ao `withTenant`.
  Fecha por construção os R1, R4 e R5 da 0017.
- **Entitlement:** não muda. A conferência roda antes do `ensureEntitlement`, então um `409`
  não consulta assinatura de ninguém. Nenhuma rota nova.
- **Superfície:** privada. O header é uma **afirmação** do cliente, não credencial: com ele o
  cliente só consegue ser recusado, nunca ganhar acesso. Nenhuma rota pública muda. O `userId`
  só vai para a api do próprio Aurea (a instância `api`), nunca para terceiros.

## Impacto por app

- api: `ensureAuthenticated` confere o header; `/auth/me` usa a variante isenta; testes.
- painel: `lib/sessao.ts` (a sessão esperada e a reação à divergência), `lib/api.ts` (carimbo e
  ramo do `409`), `AuthContext.tsx` (vincula o `QueryClient`), testes e gate.
- agendar: nenhum.
- contracts: `HEADER_SESSAO_ESPERADA` e `CODIGO_SESSAO_DIVERGENTE`.

## Contratos de API envolvidos

- Header de requisição novo, opcional: `x-aurea-sessao: <userId>`.
- Resposta nova em toda rota privada do assinante: `409 { code: "SESSAO_DIVERGENTE" }`.
- `GET /auth/me`: inalterado, e explicitamente isento.

## Notificações (WhatsApp / e-mail)

Nenhuma. Fecha a janela em que a mensagem de WhatsApp sairia com o nome de A para clientes de B.

## Riscos / questões em aberto

- **R1 — abas antigas no deploy.** Uma aba aberta antes do deploy não manda o header e continua
  com as janelas da 0017 até o F5. É o preço da compatibilidade (C3) e some no primeiro
  recarregamento.
- **R2 — preflight a mais.** Um header próprio torna "não simples" os `GET` com credencial, que
  hoje não fazem preflight. O navegador passa a mandar um `OPTIONS` por URL distinta, cacheado
  pelo `maxAge` do CORS (o Chrome limita a 2 h). Custo de rede, sem efeito em regra nenhuma.
- **R3 — a ausência do header é aceita.** Um painel com defeito que parasse de mandar o header
  voltaria às janelas da 0017 em silêncio. Por isso o carimbo é travado por teste no painel.
- **R4 — o intervalo depois do `409`.** Entre o `409` e o `me` voltar, a tela ainda é de A. Toda
  requisição nesse intervalo também leva `409`, então nada passa. É uma ida e volta de tela
  velha, sem efeito.
- **R5 — mutação pausada offline.** Com `networkMode: "online"`, uma mutação disparada offline
  sai só na volta da rede, com o header da tela **daquele** momento. Se a tela tiver trocado nesse
  meio-tempo, a época já descarta a resposta (0014), mas a escrita sai com o header novo. Existia
  antes e não é uma das três janelas; vai para o roadmap.
- **R6 — custos laterais do `409`.** No checkout e no portal, o `rateLimitCobranca` roda antes do
  `ensureAuthenticated`, então a tentativa divergente gasta uma da cota (10/h por IP). Num upload
  grande, o `409` sai antes de o corpo ser lido e o navegador pode ver erro de rede em vez do
  `409`. As duas coisas já acontecem hoje com `401`/`402`.
