# [0038] Sessão encerrada explicada e logout que falha, no painel

- Status: concluída — testada no browser pelo Augusto e mergeada em `staging` em 2026-11-10 (GO com ajustes da crítica e GO do guard)
- Tipo: correção
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui
- Roadmap: fatia **1e** da Trilha 1 — itens **#65** e **#75** (a última fatia da Trilha 1)

## Problema / motivação

**#65 — o painel não tem fluxo de sessão para o `401`.** A api já distingue o `401` de sessão
revogada (`SESSAO_REVOGADA`, core/0007) do `401` de sessão ausente ou vencida (`UNAUTHENTICATED`),
com o propósito escrito em `apps/api/src/shared/http/middlewares/ensureAuthenticated.ts:86-88`:
deixar o painel explicar. O painel nunca explicou.

O que a core/0017 já fechou: o `401` **do `me`** vira sessão `null` em `buscarSessao`
(`apps/painel/src/lib/sessao.ts`), e o `me` é revalidado a cada foco. Uma sessão morta leva ao
`/login` quando a aba volta a ficar visível, **mas em silêncio**.

O que continua aberto:
1. **A explicação.** Quem trocou a senha no celular (core/0021 derruba os outros aparelhos com
   `SESSAO_REVOGADA`) volta ao computador e cai no login sem saber por quê.
2. **O `401` das outras rotas.** Com a aba em foco, uma mutação ou query que recebe `401` vira um
   toast com o texto cru do servidor (`"Token inválido ou expirado."`), e a tela continua de pé,
   como se houvesse sessão, até o próximo foco. Cada clique falha de novo.

**#75 — o logout que falha deixa o cookie de A no navegador, sem aviso.** `sair()`
(`apps/painel/src/contexts/AuthContext.tsx`) faz `try { await logout() } finally { aplicarSessao(null) }`.
Se o `POST /auth/logout` cai (rede, túnel fora, `5xx`), o painel limpa tudo, avisa as outras abas e
manda para o login, e a pessoa acha que saiu. O cookie `httpOnly` continua válido: o próximo F5
abre o painel inteiro de A. O cliente não consegue expirar um cookie `httpOnly`.

## Decisões de produto (Augusto, 2026-11-10)

- **D-P1 — texto do aviso no login.** Sessão revogada: *"Sua senha foi alterada em outro aparelho.
  Entre de novo com a senha nova."* Sessão vencida de quem estava logado: *"Sua sessão expirou.
  Entre de novo."* O destino é o `/login` de sempre, com o aviso acima do formulário.
- **D-P2 — o logout que falha bloqueia e avisa.** A pessoa fica no painel, logada de verdade, com o
  toast *"Não foi possível sair agora. Confira sua conexão e toque em Sair de novo."* A tela nunca
  mente sobre a sessão.

## Resultado esperado (critérios de aceite)

- **CA1** — Com a aba em foco, uma query ou mutação de rota privada que volta `401` com code
  `UNAUTHENTICATED` ou `SESSAO_REVOGADA` faz a aba **revalidar o `me`** (a porta de sempre,
  `buscarSessao`). Se o `me` também voltar `401`, a aba vai para o `/login` (cache limpo, árvore
  remontada, pela troca de sessão de sempre).
- **CA2** — O `/login` mostra o aviso de D-P1 conforme o **code do `401` do próprio `me`**:
  `SESSAO_REVOGADA` → texto de senha alterada; `UNAUTHENTICATED` → texto de sessão expirada,
  **só se havia um usuário na tela** (quem abre o painel pela primeira vez, sem cookie, não vê
  "sua sessão expirou").
- **CA3** — O aviso some quando a sessão muda por ação local ou de outra aba (entrar, sair, receber
  outra sessão pelo canal) e depois de redefinir a senha pelo link (a 0007 já leva ao login com o
  toast "Senha alterada. Entre com a senha nova.").
- **CA4** — O `401` de um código **fora** da allowlist (ex.: `INVALID_CREDENTIALS` do login) **não**
  revalida nada nem mostra aviso: chega a quem chamou como qualquer erro.
- **CA5** — Um `401` que **não** é sessão morta de verdade não desloga ninguém. Ex.: a aba 1 troca a
  senha (core/0021, o cookie é regravado) com uma requisição da aba 2 em voo levando o cookie velho
  → `401 SESSAO_REVOGADA` → a aba 2 revalida o `me`, que volta o mesmo usuário com o cookie novo →
  nada muda.
- **CA6** — O `401` do próprio `me` **não** dispara a revalidação (sem laço).
- **CA7** — O toast de uma mutação que falhou com um dos dois codes diz o mesmo texto leigo de D-P1,
  não o texto cru do servidor.
- **CA8** — `Sair` com o `POST /auth/logout` falhando (sem resposta ou `5xx`): a sessão **não** muda
  (nem cache, nem `AUTH_ME`, nem aviso às outras abas), e aparece o toast de D-P2. Tocar em Sair de
  novo tenta de novo.
- **CA9** — `Sair` com sucesso: o comportamento de hoje (época, limpeza, aviso às outras abas,
  `/login`), sem aviso de motivo.
- **CA10** — `Sair` cuja resposta volta numa **época nova** (outra aba trocou a sessão no meio):
  nada é aplicado à força nesta aba (nem `null` transmitido às outras); a aba revalida o `me` pela
  reconciliação de sempre e fica com a verdade do cookie.
- **CA11** — O botão Sair fica desabilitado enquanto o logout está em voo (sem duplo envio).

## Escopo
- **Dentro:** `apps/painel` — função pura de decisão do `401` (`lib/sessao401.ts`), ramo do `401` no
  interceptor do `api.ts`, motivo da saída em `lib/sessao.ts`, `sair` com resultado, aviso no
  `LoginPage`, toast no `AppLayout`, texto leigo no `mensagemErro`, gates e testes unitários.
- **Fora:**
  - **api.** O `POST /auth/logout` é anônimo e sempre `204`; nada a mudar lá. Apagar no servidor o
    cookie de um `401 SESSAO_REVOGADA` (para o aviso não reaparecer) fica fora (ver R2).
  - Refresh token, renovação silenciosa da sessão.
  - O admin (`apps/admin`) já tem fluxo próprio (core/0008/0010).
  - O `agendar` (consumidor) tem a sua própria sessão (agendamento/0023).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** nenhuma query nova nem rota nova. A troca de sessão continua passando
  só por `lib/sessao.ts` (época → limpeza → remonte), então o `401` que derruba a sessão também
  descarta o cache de A antes do login. O `401` **não** escolhe a sessão: ele só pede ao `me` que
  diga quem é o dono do cookie (CA5). O `sair` que falha não limpa nada, e isso é correto: a sessão
  de A **continua** de A, com o cookie de A.
- **Entitlement:** não se aplica (fluxo de sessão do núcleo, sem recurso de módulo).
- **Superfície:** privada (painel). Nenhuma rota nova, nenhuma chamada anônima nova. A revalidação
  usa o `me` com a coalescência da core/0018 (no máximo um `me` extra por ida e volta), então uma
  tela com N queries que levam `401` não vira N chamadas ao `me`.

## Impacto por app
- api: nenhum.
- painel: `lib/sessao401.ts` (novo), `lib/sessao.ts`, `lib/api.ts`, `lib/api/auth.ts`,
  `lib/erros.ts`, `contexts/AuthContext.tsx`, `components/AppLayout.tsx`, `pages/LoginPage.tsx`,
  `pages/RedefinirSenhaPage.tsx`, gates e testes.
- agendar: nenhum.
- contracts (@aurea/contracts): nenhum. Os dois codes continuam literais, como no admin.

## Contratos de API envolvidos
- `GET /auth/me` (isento da sessão esperada, core/0018): `401 UNAUTHENTICATED | SESSAO_REVOGADA`.
- `POST /auth/logout`: anônimo, `204` sempre que chega ao servidor.
- Toda rota privada: `401` pelo `ensureAuthenticated`; `409 SESSAO_DIVERGENTE` (core/0018) segue
  com o seu ramo próprio, sem mudança.

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos aceitos (regra do congelamento)
- **R1 — o texto "em outro aparelho" pode não ser literal.** `SESSAO_REVOGADA` também vem de uma
  redefinição pelo link (0007) feita em outra aba do mesmo navegador. Escolha de produto (D-P1);
  o texto continua verdadeiro no que importa (a senha mudou).
- **R2 — o aviso de senha alterada reaparece a cada visita** enquanto o cookie revogado estiver no
  navegador (até o login seguinte ou os 7 dias do JWT): a api não apaga o cookie no `401`. É
  verdadeiro e útil; apagar no servidor fica fora. O `LoginPage` captura o motivo no mount, então um
  foco no meio do formulário não faz o aviso surgir nem sumir (A1/A2 da crítica).
- **R3 — toast e aviso juntos.** A mutação que levou o `401` mostra o toast (CA7) e, em seguida, o
  login mostra o aviso com o mesmo sentido. No caso de CA5 (o `401` era do cookie velho), o toast
  aparece sem a saída; uma tela que mostra o erro da query em linha também exibe o texto de senha
  alterada sem a pessoa ter saído (A7 da crítica). Raro e inofensivo.
- **R4 — o logout é anônimo e sempre `204`:** se o servidor recebeu o logout e só a resposta se
  perdeu, o cookie **foi** apagado e a tela continua logada. Tocar em Sair de novo resolve; o
  próximo foco também (o `me` volta `401` e a aba vai ao login, sem motivo de aviso, porque
  `UNAUTHENTICATED` de usuário na tela mostra "sessão expirou" — ver R5).
- **R5 — no caso de R4, o aviso será "Sua sessão expirou"** se o `401` vier com usuário na tela.
  Inexato e raro (perda só da resposta).
- **R6 — o logout em voo pode apagar o cookie de B** (A3 da crítica). O `POST /auth/logout` é
  anônimo e apaga o cookie sem condição; se a aba 2 entra como B com o logout da aba 1 em voo, o
  `Set-Cookie` de limpeza pode chegar depois. A aba 1 (`outra-sessao`) revalida e vai ao login com
  "sessão expirou"; a aba 2 segue com a tela de B até a próxima requisição (`401` → login) ou o
  foco. Pré-existente e fail-closed: ninguém fica com a tela de um tenant e o cookie de outro.
- **R7 — `403`/`429` no logout** viram o mesmo toast de "Confira sua conexão" (A4). Inalcançável
  na prática (a guarda da core/0034 é satisfeita pelo `api`; não há limitador no logout).
