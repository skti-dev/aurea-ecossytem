# Veredito adversarial — [0007] Recuperação de senha

> `/invariantes-guard` sobre spec+plan+tasks (**não** implementado). Mandato: falsificar.
> Data: 2026-08-18. Foco: as duas rotas anônimas novas, o modelo `TokenRedefinicaoSenha`, a
> coluna `User.senhaAlteradaEm` e a mudança no `ensureAuthenticated`.

## Resumo

| Invariante | Veredito |
|---|---|
| 1 — Isolamento por tenant | **GO com ajuste** (A1, oportunidade que a feature abre) |
| 2 — Entitlement | **GO** — não falsifiquei, e a superfície nova não toca o portão |
| 3 — Superfície pública endurecida | **NO-GO → GO com ajustes** — 1 cenário **construído e confirmado** (A3), + A2 |

O achado que justifica esta rodada é o **A3**, e ele tem exatamente o formato do A1 da 0006 e
do A1 da 0005: **a defesa está escrita, o raciocínio está certo, e o mecanismo escolhido não a
implementa.** A decisão 1 da spec — 202 idêntico para conta existente e inexistente — é
integralmente desfeita pelo tempo de resposta, porque o caminho "tem conta" espera um envio SMTP
e o caminho "não tem conta" volta depois de uma consulta indexada. A diferença é de duas a três
ordens de grandeza e não exige instrumentação nenhuma para medir.

⚠️ Vale notar **por que este achado não aparece na 0006**: lá o critério E28 (igualação de
tempo) foi explicitamente esvaziado quando o Augusto manteve o `409 EMAIL_IN_USE` — com a
resposta declaradamente diferente, não havia timing a esconder. A 0007 tomou a decisão
**oposta** na mesma pergunta e herdou o desenho de envio da 0006 sem reintroduzir a defesa que
a decisão oposta exige.

---

## Invariante 1 — Isolamento por tenant: **GO com ajuste**

### Ataque (a) — trocar a senha de usuário de outro tenant por `POST /auth/senha/redefinir` ⇒ **FALHOU**

É a rota mais parecida com o webhook da 0005 e com a confirmação da 0006: anônima, carregando
um identificador. Fecham o caso, em cascata:

1. **O identificador não escolhe o alvo.** O corpo carrega `token`; o alvo é resolvido por
   `tokenHash → linha → userId` (`plan.md` §6). Não existe campo por onde um segundo usuário
   entraria — nem `email`, nem `userId`, nem `tenantId`.
2. **O `userId` da linha é amarrado na criação**, a partir de `user.findUnique({ email })` no
   servidor (`plan.md` §5, tarefa a-11). Quem pede o reset não escolhe para quem o token vale.
3. **A única escrita é `user.update`** no dono daquele token (`plan.md` §6, passo 5). Não há
   `updateMany`, `upsert` nem `deleteMany` sobre `User` em caminho nenhum da rota.

Para escrever no usuário de outro tenant seria preciso uma rota que aceitasse um usuário como
entrada. Ela não existe aqui.

### Ataque (b) — `TokenRedefinicaoSenha.tenantId` é decorativo ⇒ **PARCIAL, não bloqueia**

A coluna existe, tem índice (tarefa a-1) e a spec faz questão de dizer que aqui **não** há
exceção a declarar, diferente de `CadastroPendente` e `StripeWebhookEvent`. Verdade. Mas
nenhuma consulta do plano filtra por ela: as duas leituras são por `tokenHash` e por `userId`.
É uma coluna que satisfaz a letra da invariante sem fazer trabalho, e uma coluna que ninguém lê
é uma coluna que pode estar errada sem que nada acuse.

Não é violação — não há dado de outro tenant alcançável por ela, e a invariante manda modelos
novos carregarem `tenantId`, o que está cumprido. A tarefa **a-12** já pede o teste de que
nenhum campo do corpo influencia o valor gravado; **basta que ele afirme também a igualdade
`token.tenantId === user.tenantId`**, transformando a coluna em algo verificado em vez de
apenas presente. Registro como observação, não como ajuste.

### 🟡 Ataque (c) — o `tenantId` da sessão continua vindo do portador ⇒ **PROCEDENTE como oportunidade**

Este não é um furo novo que a 0007 abre; é um furo antigo que a 0007 **passa a poder fechar de
graça**, e deixar passar seria desperdiçar a única chance barata que vai aparecer.

A invariante 1 diz, com todas as letras, que rota privada resolve o tenant do **usuário
autenticado**, "nunca de header/param". Hoje o `ensureAuthenticated` monta
`req.user = { id: payload.sub, tenantId: payload.tenantId, role: payload.role }`
(`ensureAuthenticated.ts:41-45`) — ou seja, **o tenant vem do próprio token**, que é um
artefato portador, mais perto de "param" do que de "usuário autenticado". Nada no sistema
confere se aquele `tenantId` bate com o do usuário no banco. O `withTenant` herda essa
premissa, e o resto da API inteira herda dele.

Isso nunca foi explorável (forjar o payload exige o `JWT_SECRET`, e quem o tem forja qualquer
coisa), e por isso nunca custou nada. **O que muda com a 0007 é o preço da correção:** a
consulta ao banco passa a acontecer de qualquer forma, em toda requisição privada, por causa do
`senhaAlteradaEm`. Ler uma segunda coluna na mesma linha custa zero.

> **Ajuste A1 (aplicar).** No `ensureAuthenticated`, `select: { senhaAlteradaEm: true,
> tenantId: true, role: true }`, e montar `req.user` com o `tenantId` **da linha do banco**, não
> do payload. Divergência entre o payload e o banco ⇒ **401** (fail-closed): significa token
> forjado ou estado inconsistente, e nenhum dos dois deve seguir. Um teste afirmando que um JWT
> com `tenantId` divergente é recusado trava a garantia.
>
> Com isto a invariante 1 passa a ser verdadeira **por construção** na superfície privada
> inteira, e não por confiança no segredo do JWT. Custo: zero consulta a mais.

### Ataque (d) — a limpeza oportunista varrendo linhas de outros tenants ⇒ **sustenta**

`deleteMany({ expiraEm: { lt: agora } })` (tarefa a-11) é global: um pedido de reset do tenant A
apaga linhas vencidas do tenant B. Não é vazamento — nada é lido, nada atravessa a borda, e as
linhas removidas são tokens mortos que não pertencem a fluxo ativo de ninguém. É exatamente o
precedente do `IniciarCadastroService.ts:70`, aceito na 0006. Sustenta.

---

## Invariante 2 — Entitlement: **GO**

### Ataque (a) — recuperar senha como caminho lateral para recurso de módulo ⇒ **FALHOU**

As duas rotas não vivem sob `/modules/*`, não consultam `Subscription`, não escrevem campo de
plano e não servem recurso de módulo nenhum. São rotas de **conta**, mesma natureza do
`POST /auth/login` (0001), que também está fora do portão desde sempre. Não há exceção nova, e
nenhuma exceção existente é usada.

Quem redefine a senha de um tenant com assinatura vencida entra e encontra o paywall:
`derivarEstadoAssinatura` continua sendo a única fonte de `liberado`. Recuperar senha não é
recuperar entitlement, e não existe ponto no desenho onde os dois pudessem ser confundidos —
diferente do que acontecia com `planoPretendido` na 0006, que a emenda removeu.

### Ataque (b) — reset em tenant não-`ativo` como armadilha ⇒ **FALHOU hoje, com acoplamento latente**

A spec decide **não** conferir `Tenant.status` no pedido de reset (§Invariantes 2), e o
`AutenticarAssinanteService.ts:44-46` recusa login de tenant não-`ativo` com o mesmo 401
genérico de credencial errada. No papel isso é uma armadilha: a pessoa redefine com sucesso e
depois ouve "Credenciais inválidas".

**Só que ela não dispara**, e a evidência é forte: `Tenant.status` nasce `ativo`
(`schema.prisma:38`) e **nenhum código de produção o escreve** — a busca por escrita de status
de tenant só retorna mocks de teste e leituras (`TenantAtivoService.ts:23`). Quem suspende é a
`Subscription`, que é outra coluna e outro caminho. Logo não existe hoje um tenant que
sobreviva ao reset e morra no login.

⚠️ **Fica registrado como acoplamento latente**, não como ajuste: no dia em que alguma feature
começar a escrever `Tenant.status` (suspensão por inadimplência é o candidato óbvio, e a 0005
já trouxe o dunning), esta rota vira exatamente a armadilha descrita. É item de roadmap, não
escopo desta spec.

### Ataque (c) — testes grátis ilimitados ⇒ **fora de alcance**

Nada aqui cria assinatura. É o **#39**, herdado da 0002 e inalterado.

---

## Invariante 3 — Superfície pública endurecida: **cenário de violação CONSTRUÍDO**

### 🔴 Ataque (a) — enumeração por tempo em `POST /auth/senha/esquecida` ⇒ **PROCEDENTE**

Cenário concreto, sem nenhum passo hipotético:

1. A rota responde `202` idêntico nos dois casos (critério **A2** da spec, tarefas a-22 e
   a-31). O corpo e o status não distinguem nada — está correto.
2. Mas o serviço **espera o envio** antes de devolver: a ordem do `plan.md` §5 termina em
   `await EnviarEmailService.execute(...)`, e a rota só responde depois que o `execute` do
   serviço resolve (tarefa a-22, mesmo formato do `IniciarCadastroService`).
3. **Caminho "não tem conta"** (`plan.md` §5, passo 2): um `user.findUnique` por índice único e
   `return`. Ordem de **1 ms**.
4. **Caminho "tem conta"**: `findUnique` + `deleteMany` + `upsert` + `INCR` no Redis + **um
   round-trip SMTP**. Ordem de **centenas de milissegundos** (ethereal/SES no dev; qualquer
   provedor real em produção).
5. O atacante manda um POST por endereço e cronometra a resposta. Duas a três ordens de
   grandeza de diferença atravessam qualquer ruído de rede sem exigir estatística.

**A decisão 1 da spec é integralmente desfeita.** A rota volta a ser o oráculo de "este
endereço tem conta no Aurea" que ela existe para não ser — e ela é um oráculo **melhor** que o
`POST /onboarding` do #40, porque não custa bcrypt, não grava nada no caminho negativo e tem
limite por IP mais folgado em relação ao trabalho que faz.

Consequência lateral do mesmo mecanismo: quando o teto por destino está estourado, o
`EnviarEmailService` devolve `"throttle"` **sem enviar** (`EnviarEmailService.ts:50-54`), ou
seja, rápido. O tempo também denuncia se o envio de fato saiu — informação que a spec decide,
no mesmo critério, não dar.

> **Ajuste A3 (aplicar) — o envio sai do caminho da resposta.**
>
> **(i) Não esperar o envio.** A rota responde `202` assim que a linha está gravada; o
> `EnviarEmailService` é disparado e **não** é aguardado. Isto não perde nada: a tarefa
> **a-14** já decidiu que falha de envio **não propaga** — não esperar é apenas levar essa
> decisão até o fim. O disparo tem que ser `void promessa.catch(...)`, nunca uma promessa solta
> (rejeição não tratada derruba o processo no Node).
>
> **(ii) Mover a limpeza oportunista para ANTES do desvio.** Hoje o `deleteMany(vencidos)` roda
> só no caminho "tem conta" (`plan.md` §5, passo 3, depois do passo 2). Ela precisa rodar de
> qualquer jeito, e rodando antes do desvio ela deixa de ser trabalho assimétrico. É
> literalmente o ajuste **A5** da 0006 — que lá perdeu o objeto quando o `409` foi mantido, e
> aqui volta a ter objeto porque a decisão foi a oposta.
>
> **(iii) Rebaixar a afirmação ao que passa a ser verdade.** Depois de (i) e (ii) o resíduo é o
> `upsert` no caminho positivo — trabalho de banco na casa do milissegundo, contra um caminho
> negativo que faz uma consulta. A spec deve dizer isso, e não "o tempo não denuncia": o delta
> dominante está fechado; o resíduo é pequeno e local.
>
> **(iv) Consequência de teste que o plano não previu.** Com o envio destacado, o canal fake do
> teste HTTP pode ainda não ter registrado a mensagem quando a resposta chega — as tarefas
> **a-30/a-33** passariam a ser instáveis. O serviço precisa expor a promessa do envio (ou o
> teste aguardar um tick explicitamente), e isso é decisão de desenho, não detalhe: descoberto
> na implementação, o desfecho provável é alguém "consertar" com `await` e reabrir o buraco.

### 🟡 Ataque (b) — o token perdido no F5 empurrando a pessoa a queimar um envio ⇒ **PROCEDENTE**

O ajuste **A3 da 0006** foi corretamente transplantado (tarefa p-6): `replaceState` apaga o
token da URL, `Referrer-Policy: no-referrer`, nenhum recurso de terceiro. Mas o transplante
ignora uma diferença real entre as duas telas:

- na `ConfirmarCadastroPage` o token é **consumido na montagem** — a janela entre lê e gasta é
  de milissegundos;
- na `RedefinirSenhaPage` o token fica **guardado em memória enquanto a pessoa digita a senha
  nova**. Segundos a minutos, e no meio disso ela pode dar F5, girar o aparelho, ser
  interrompida.

Depois do `replaceState` a URL é `/redefinir-senha` limpa. **Um reload perde o token e o botão
"voltar" não o traz de volta** — foi exatamente isso que o A3 pediu. O link do e-mail continua
válido (não foi consumido), então o caminho certo é reabrir o e-mail.

Só que a tarefa **p-10** manda a tela de erro oferecer "pedir outro link". Aplicada ao estado
"token ausente na URL", ela dá o conselho errado: a pessoa pede um link novo que não precisava,
**queima um dos 3 envios do teto por conta** (tarefa c-1) e consome um dos 5 do teto por
destino — os mesmos tetos que a spec dimensionou com cuidado para sobrar folga à vítima.

> **Ajuste A2 (aplicar):** a tela distingue **dois** estados de falha, com copy diferente:
> (i) **token ausente na URL** (acesso direto ou reload) ⇒ *"abra novamente o link do e-mail"*,
> com "pedir outro link" apenas como saída secundária;
> (ii) **token recusado pelo servidor** (inválido/expirado/já usado) ⇒ o texto atual, com
> "pedir outro link" em primeiro plano.
> Sem isto, o próprio desenho empurra o caminho legítimo contra o teto anti-abuso.

### Ataque (c) — e-mail-bombing pela rota nova ⇒ **FALHOU** (e a defesa é melhor que a da 0006)

Foi onde tentei mais, porque é onde a 0006 caiu. Não consegui construir o cenário:

1. **O contador por conta não é recriável.** A linha é `userId @unique` e o upsert faz
   `envios: { increment: 1 }` (tarefas a-1, a-11). Diferente do `CadastroPendente`, cujo
   `@default(1)` o atacante zerava a cada `POST /onboarding` — o achado A1 da 0006 —, aqui não
   há como fazer a linha desaparecer: o usuário sempre existe, então o upsert sempre acha o
   registro.
2. **O teto por conta é menor que o teto por destino, e isso é o desenho, não sorte.**
   `MAX_ENVIOS_REDEFINICAO = 3` contra `NOTIF_DESTINO_LIMITE = 5` (`env.ts:59`). Um atacante que
   martele o reset de uma vítima conhecida queima no máximo **3 dos 5** envios dela na janela,
   deixando 2 para o que ela precise receber.
3. **Não há segunda porta para queimar os 2 restantes.** Verifiquei os outros caminhos de e-mail
   do core para um endereço **que já tem conta**: `POST /onboarding` devolve 409 sem enviar
   (`IniciarCadastroService.ts:60-64`) e `/onboarding/reenviar` só age havendo cadastro pendente
   (`ReenviarConfirmacaoService.ts:44-52`), que não existe para conta criada. O atacante fica
   travado em 3.
4. **A ordem dos tetos está certa.** O teto por conta é conferido **antes** do `upsert` e antes
   do `EnviarEmailService` (`plan.md` §5, passos 4→5→6), então uma requisição barrada por conta
   **não** consome o contador de destino no Redis. Invertida, a ordem faria o atacante gastar o
   orçamento da vítima com requisições que nem enviam — e essa inversão é uma refatoração
   plausível, então vale um comentário no serviço.

Limite honesto do mecanismo, e a spec já o declara: expirado o token (1h), a limpeza remove a
linha e o contador recomeça — o teto real é "3 por hora por conta". É o pretendido.

### Ataque (d) — token previsível, comparável por prefixo, ou reutilizável ⇒ **FALHOU**

256 bits de `randomBytes` e busca por `findUnique({ tokenHash })`: ou o hash inteiro casa, ou
não há linha — sem oráculo de prefixo, então tempo constante seria cerimônia. SHA-256 em
repouso, então um dump não redefine a senha de ninguém. Uso único fechado por `deleteMany`
condicional **dentro** da transação que grava a senha (tarefa a-17), o que também elimina a
janela "token gasto e senha intacta". Mesmo mecanismo da 0006, promovido em vez de reescrito
(tarefas m-1..m-4) — então não há segunda implementação a divergir.

### Ataque (e) — a rota de redefinição virando um segundo caminho de autenticação ⇒ **FALHOU**

É o precedente **A2** da 0006, e ele foi aplicado com margem: a tarefa **a-18** exige que
`grep -n "emitirTokenSessao\|setSessionCookie"` no serviço volte vazio, e a **a-32** afirma
sobre o header `set-cookie` em sucesso **e** em erro. O serviço devolve `void`, então não há
sequer um valor de retorno que alguém pudesse pendurar num cookie por descuido — mesma técnica
que o `ReenviarConfirmacaoService` usa para não ter o que vazar.

O `AutenticarAssinanteService` segue sendo o único emissor de sessão a partir de credencial, e
o `authRateLimiter` o único limitador de tentativa de entrada.

### Ataque (f) — a política de senha rebaixada no reset ⇒ **FALHOU, por pouco**

A regra de **contexto** (nome/e-mail/estabelecimento) não cabe no schema, porque a requisição
anônima não carrega esses campos — e é exatamente o tipo de detalhe que some na implementação,
deixando `barbeariadoze1` recusada no cadastro e aceita no reset. O plano previu (§6, passo 3),
o contrato avisa no docstring (tarefa c-4) e a tarefa **a-16** trava com teste. Sustenta.

⚠️ Note que a defesa depende do **teste**, não da estrutura: nada no tipo impede alguém de
chamar `problemasDaSenha(senha)` sem o contexto. É frágil por natureza; a-16 é a trava, e ela
não pode ser cortada.

### Ataque (g) — `senhaAlteradaEm` deslogando a base no deploy ⇒ **FALHOU**

O backfill é `= "createdAt"` (tarefa a-4), nunca `now()`, e a tarefa **a-5** trava isso com um
teste que falha se alguém trocar. Nenhum `iat` vivo é anterior ao `createdAt` do próprio
usuário. E o bug de truncamento de segundo — que deslogaria quem acabou de redefinir — está
identificado com a correção e o teste dos dois lados da fronteira (tarefa a-26).

`iat` ausente ⇒ 401 (tarefa a-27) fecha *fail-closed*, que é a escolha certa: um token que não
prova ser posterior à troca não pode valer.

---

## Ajustes a aplicar antes do gate

| # | Invariante | Ajuste |
|---|---|---|
| **A3** 🔴 | 3 | **Envio fora do caminho da resposta** (`void … .catch`), limpeza oportunista **antes** do desvio, afirmação de timing rebaixada ao que é verdade, e a instabilidade de teste que o destacamento cria resolvida no desenho — não na implementação |
| **A2** 🟡 | 3 | `RedefinirSenhaPage` distingue "token ausente na URL" (⇒ reabrir o e-mail) de "token recusado" (⇒ pedir outro link). Sem isto o desenho empurra o caminho legítimo contra o próprio teto anti-abuso |
| **A1** 🟡 | 1 | `ensureAuthenticated` monta `req.user.tenantId` a partir da **linha do banco**, não do payload; divergência ⇒ 401. A consulta já vai acontecer — a garantia sai de graça |

## ✅ Desfecho — 2026-08-18

**Os três ajustes foram aplicados nos artefatos antes do gate**, ainda sem uma linha de código:

| # | Onde entrou |
|---|---|
| **A3** | `spec.md` critério **2b** e §Invariantes 3 · `plan.md` §5 (ordem nova, disparo `void … .catch`, resíduo rebaixado ao que é verdade) · tarefas **a-11**, **a-11b**, **a-11c**, **a-14**, **a-30b**, **a-31b** |
| **A2** | `spec.md` critério **13** (dividido em dois desfechos) · `plan.md` §8 com a tabela de estados · tarefas **p-10**, **p-10b** |
| **A1** | `spec.md` critérios **14b** e §Invariantes 1 · `plan.md` §4b · tarefas **a-25b**, **a-25c** |

Duas notas sobre **como** cada um foi fechado, porque a forma importa:

- **O A3 ganhou uma trava automatizável** (**a-31b**): um canal fake que só resolve por sinal
  manual prova que a rota já respondeu antes do envio. Sem ela, o ajuste seria só uma frase —
  e o `await` voltaria numa refatoração com a suíte verde, que é o pior formato de erro
  possível. A tarefa **a-30b** registra explicitamente a "correção" que **não** se pode fazer.
- **O A1 saiu de graça, e é por isso que ele entra agora.** Não é escopo novo pendurado numa
  spec de recuperação de senha: é a consulta que o critério 14 já obriga, lendo duas colunas em
  vez de uma. Fora desta spec, fechar aquela frouxidão exigiria justificar uma ida ao banco por
  requisição privada — que é exatamente o custo que ninguém aceitaria pagar sozinho.

## Observações registradas (não são ajustes)

- **`TokenRedefinicaoSenha.tenantId` é coluna não-lida.** Cumpre a invariante, mas nada a
  verifica. Basta a tarefa a-12 afirmar `token.tenantId === user.tenantId`.
- **Acoplamento latente com `Tenant.status`.** Hoje nada o escreve, então o reset não vira
  armadilha. No dia em que alguma feature suspender tenants, vira. Item de roadmap.
- **A ordem "teto por conta antes do envio" merece comentário no serviço.** Invertê-la faria
  requisições barradas consumirem o orçamento de destino da vítima, e a inversão é uma
  refatoração plausível.
- **A defesa da regra de contexto da senha é o teste a-16, não o tipo.** Não pode ser cortada.
