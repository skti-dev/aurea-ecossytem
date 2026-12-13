# Tarefas — [0007] Recuperação de senha

> Branch `feat/0007-recuperacao-senha` a partir de **`staging`** (`9c18130`) — a base já está
> mergeada, diferente da 0005/0006.
> Baseline a não regredir: **api 326 · contracts 134 · ui 30**, typecheck/lint/build limpos.

## passo 0 — movimentação pura (ANTES de contracts)

> Lição do achado **C2** da 0006: "suíte verde antes e depois" só é verificável enquanto a
> referência ainda existe. Nada aqui depende de contracts — são caminhos de import.

- [x] **m-1** Mover `core/onboarding/services/tokenConfirmacao.ts` → `shared/infra/tokens/tokenOpaco.ts` — critério: arquivo antigo removido, nenhuma edição de corpo de função no diff
- [x] **m-2** Reescrever o docstring para descrever a propriedade (**token opaco portador**) e citar os dois usos (confirmação de cadastro · redefinição de senha) — critério: nenhuma frase amarra o arquivo só ao cadastro
- [x] **m-3** Ajustar os imports em `IniciarCadastroService`, `ReenviarConfirmacaoService`, `ConfirmarCadastroService` — critério: `grep -rn "tokenConfirmacao" apps/api/src` não retorna nada
- [x] **m-4** `pnpm --filter @aurea/api test` — critério: **326 verdes**, mesmo número de antes. Commit isolado (`chore(0007): promove o token opaco para shared/infra`)

## contracts (@aurea/contracts)

- [x] **c-1** Criar `src/core/redefinicaoSenha.ts` com `HORAS_VALIDADE_REDEFINICAO = 1` e `MAX_ENVIOS_REDEFINICAO = 3` — critério: o docstring de `MAX_ENVIOS_REDEFINICAO` explica **por que 3 e não 5** (tem que ficar abaixo de `NOTIF_DESTINO_LIMITE` para o atacante não esgotar o orçamento da vítima)
- [x] **c-2** `EsqueciSenhaInput` — `email` (email, max 160) + honeypot `website` (`max(0).optional()`) — critério: `{ email, website: "bot" }` é recusado
- [x] **c-3** 🟡 **Achado C4** — exportar **dois** schemas: `RedefinirSenhaCampos` (`{ senha: SenhaForte, confirmacaoSenha }` + `superRefine` da divergência), usado pelo **formulário**, e `RedefinirSenhaInput` (campos + `token`, min 20 / max 200), usado pela **API** — critério: par divergente recusado com "As senhas não conferem."; `SenhaForte` **reusada**, nenhuma regra reescrita. ⚠️ Um schema só não serve: `token` vem da URL, não do formulário, então `zodResolver(RedefinirSenhaInput)` reprovaria todo submit — e o desfecho provável seria alguém afrouxar o `token` para `optional()`, que é o **contrato da API**. E `.omit()` não é saída: o `superRefine` faz dele um `ZodEffects`, exatamente o que `OnboardingInput` já avisa em `packages/contracts/src/core/index.ts:200-204`
- [x] **c-4** Docstring de `RedefinirSenhaInput` avisando que a **regra de contexto NÃO cabe aqui** (requisição anônima não carrega nome/e-mail/estabelecimento) e que ela roda no `RedefinirSenhaService` — critério: quem ler o schema não conclui que a validação está completa
- [x] **c-5** `export * from "./redefinicaoSenha.js"` em `src/core/index.ts` — critério: `import { RedefinirSenhaInput } from "@aurea/contracts"` compila
- [x] **c-6** Atualizar o docstring de `SEGUNDOS_ENTRE_ENVIOS` em `cadastro.ts` para dizer que vale para os dois fluxos — critério: nenhuma constante nova para a mesma pergunta
- [x] **c-7** `src/core/redefinicaoSenha.spec.ts` — critério: cobre honeypot, divergência de senha, piso de 10 herdado da `SenhaForte`, limites do token, e **trava os números** (`HORAS_VALIDADE_REDEFINICAO === 1`, `MAX_ENVIOS_REDEFINICAO === 3`) com um teste que afirma `MAX_ENVIOS_REDEFINICAO < 5`
- [x] **c-8** `pnpm --filter @aurea/contracts test && pnpm --filter @aurea/contracts build` — critério: verde, e o build precede a api

## api

### schema + migration

- [x] **a-1** `TokenRedefinicaoSenha` no `schema.prisma` — critério: `tenantId` **presente** com `@@index`, `userId @unique`, `tokenHash @unique`, `@@index([expiraEm])`, relação com `onDelete: Cascade` — invariante: **isolamento**
- [x] **a-2** Comentários `///` no modelo: (i) por que aqui **não** há exceção de `tenantId` a declarar, ao contrário de `CadastroPendente` e `StripeWebhookEvent`; (ii) por que `envios` é `increment` e nunca linha recriada (achado **A1** da 0006) — critério: os dois estão escritos — invariante: **isolamento** + **superfície**
- [x] **a-3** `User.senhaAlteradaEm DateTime @default(now())` com `///` explicando a comparação com o `iat` — critério: **não-nula**, e o `///` diz que o default é **rede de segurança**, não o caminho normal: quem escreve é o serviço, com o relógio da aplicação (ver a-20) — invariante: **superfície**
- [x] **a-4** Migration `<ts>_0007_recuperacao_senha` — critério: a coluna é adicionada com **backfill `= "createdAt"`**, nunca `now()`; a migration é aditiva (nenhum `DROP`). ⚠️ Derrubar o dev server da api antes (Windows trava a engine) — ele já está parado
- [x] **a-5** Teste da **comparação** com o valor que o backfill produz: `senhaAlteradaEm = createdAt` e um `iat` posterior ⇒ sessão **válida** — critério: falha se alguém trocar o backfill por `now()`. ⚠️ Reescrita pelo `critique.md`: não se testa SQL de migration por unitário, e a redação anterior era cumprida por um teste que não provava nada

### e-mail

- [x] **a-6** `core/auth/emails/montarEmailRedefinicaoSenha.ts` — função **pura**, sem DI/IO/`Date`, com versão texto **e** HTML (`<table>`+`bgcolor`, padrão da casa) e escape do que veio de fora — critério: nome do usuário com `<script>` sai escapado
- [x] **a-7** O docstring explica por que a identidade é a padrão do Aurea **mesmo existindo tenant**: a personalização mora em `modules/agendamento` e `core` não importa de `modules` — critério: o motivo é a direção de dependência, não "não tem o dado"
- [x] **a-8** O corpo diz o prazo (1 hora), diz que é de uso único e orienta a ignorar se não foi a pessoa; **não** repete o endereço de destino nem nomeia o estabelecimento no assunto — critério: `assunto` não contém dado do tenant
- [x] **a-9** `montarEmailRedefinicaoSenha.spec.ts` — critério: **afirma que o link aparece no texto e no HTML** e que nenhum outro dado da conta vaza no corpo

### serviços

- [x] **a-10** `SolicitarRedefinicaoSenhaService` — `Promise<void>`, **nenhum `AppError`**, todos os desvios saindo pelo mesmo `return` silencioso — critério: um teste percorre os quatro desvios (sem conta · cedo demais · teto por conta · envio recusado) e afirma que nenhum lança — invariante: **superfície**
- [x] **a-11** Ordem do `execute` (**já com o ajuste A3**): normalizar e-mail → **limpeza oportunista dos vencidos** → `user.findUnique` → tetos por conta → `upsert` por `userId` com `envios: { increment: 1 }` → **disparar** `EnviarEmailService` **sem `await`** — critério: **sem conta ⇒ nenhuma linha gravada e nenhum e-mail** — invariante: **superfície**
- [x] **a-11b** ⚠️ A limpeza é o passo **2**, antes do desvio, não depois — critério: o comentário diz que é para não ser trabalho que só acontece para quem tem conta, e cita que é o ajuste **A5** da 0006 voltando a ter objeto porque a decisão sobre enumeração foi a oposta — invariante: **superfície**
- [x] **a-11c** ⚠️ O disparo é `void promessa.catch(...)`, **nunca** promessa solta — critério: rejeição não tratada derrubaria o processo no Node; o `.catch` loga sem o destino (dado pessoal) — invariante: **superfície**
- [x] **a-12** O `tenantId` da linha vem de `user.tenantId` lido no servidor — critério: teste afirma (i) que nenhum campo do corpo influencia o `tenantId` gravado **e** (ii) `token.tenantId === user.tenantId`, para a coluna ser verificada e não apenas presente — invariante: **isolamento**
- [x] **a-13** Envio pelo `EnviarEmailService`, **nunca** `CanalNotificacao.enviar` direto — critério: `grep -n "CanalNotificacao" core/auth/` não retorna chamada de envio — invariante: **superfície**
- [x] **a-14** Falha de envio **não propaga** — o `.catch` da a-11c é o desfecho — critério: teste com canal que lança afirma que o serviço resolve normalmente e que nada escapa. ⚠️ Propagar seria a mesma enumeração por outra porta: o 500 só aconteceria para endereços **com** conta — invariante: **superfície**
- [x] **a-14b** Comentário no serviço registrando que o teto por conta é conferido **antes** do envio de propósito — critério: escrito. ⚠️ Invertida, a ordem faria requisições barradas consumirem o orçamento de destino da vítima, e a inversão é uma refatoração plausível — invariante: **superfície**
- [x] **a-15** `RedefinirSenhaService` — `hashToken` → `findUnique({ tokenHash })` com `user` e `user.tenant`; linha ausente **ou** vencida ⇒ a **mesma** `AppError` — critério: as três mensagens (inválido/expirado/já usado) são idênticas caractere a caractere — invariante: **superfície**
- [x] **a-16** Regra de **contexto** aplicada no serviço: `problemasDaSenha(senha, [user.email, user.nome, tenant.nome])` — critério: teste afirma que uma senha com o nome do estabelecimento é recusada **no reset**, provando que a política não é rebaixada em relação ao cadastro — invariante: **superfície**
- [x] **a-17** Transação única: `deleteMany({ id, tokenHash })` **primeiro** (`count === 0` ⇒ token inválido) e depois `user.update({ senhaHash, senhaAlteradaEm })` — critério: teste de uso único afirma que o **segundo** uso do mesmo token falha e que não existe desfecho com token gasto e senha intacta — invariante: **superfície**
- [x] **a-18** `RedefinirSenhaService` retorna `void` e **não** chama `emitirTokenSessao` — critério: `grep -n "emitirTokenSessao\|setSessionCookie" core/auth/services/RedefinirSenhaService.ts` vazio — invariante: **superfície**
- [x] **a-19** Comentário no serviço justificando contra o precedente **A2** da 0006, e registrando que aqui é mais forte (conta **existente**, com agenda, dados de consumidor final e portal Stripe) — critério: escrito
- [x] **a-20** 🔴 **Achado C1** — `ConfirmarCadastroService` grava `senhaAlteradaEm` **explicitamente**, com o mesmo `new Date()` da aplicação, no `user.create` — critério: o valor **não** vem do `@default(now())`. ⚠️ Não é redundância com o default: `@default(now())` vira `DEFAULT CURRENT_TIMESTAMP` e é carimbado pelo **Postgres**, enquanto o `iat` é carimbado pelo **Node** — dois relógios, e a comparação truncada ao segundo inverte com qualquer atraso que cruze a fronteira do segundo. Sem esta tarefa, **toda conta nova é expulsa na primeira requisição privada**
- [x] **a-20b** `RedefinirSenhaService` idem — o `senhaAlteradaEm` gravado é o `agora` do serviço, nunca `now()` do banco — critério: mesmo relógio dos dois lados da comparação

### rotas + rate-limit

- [x] **a-21** `esqueciSenhaRateLimiter` (5/h) e `redefinirSenhaRateLimiter` (10/h) em `core/auth/http/authRateLimiter.ts` — critério: o comentário diz que **nenhum deles** fecha e-mail-bombing (rotacionar IP é barato) e aponta para o teto por destino — invariante: **superfície**
- [x] **a-22** `POST /auth/senha/esquecida` em `core/auth/routes.ts` — critério: responde **`202 {}`** em todo desfecho; zod antes do serviço; honeypot ativo — invariante: **superfície**
- [x] **a-23** `POST /auth/senha/redefinir` — critério: responde **`200 {}`**; **nenhum** `Set-Cookie` sai; zod antes do serviço — invariante: **superfície**
- [x] **a-24** Comentário de invariantes no topo do `authRoutes`, no formato do `onboardingRoutes` — critério: diz que as duas rotas novas são **anônimas**, nascem fora de qualquer portão, e que redefinir senha **não é** autenticar

### `ensureAuthenticated`

- [x] **a-25** Tornar assíncrono e conferir `senhaAlteradaEm` — critério: `findUnique` por PK; usuário inexistente ⇒ 401 — invariante: **isolamento**
- [x] **a-25b** **Ajuste A1** — `select: { senhaAlteradaEm, tenantId, role }` e `req.user` montado a partir da **linha do banco**, não do payload; `tenantId` divergente ⇒ **401** (fail-closed) — critério: teste com JWT de `tenantId` divergente é recusado. ⚠️ A consulta já vai acontecer pela a-25: a garantia sai de graça, e a invariante 1 deixa de depender do segredo do JWT na superfície privada inteira — invariante: **isolamento**
- [x] **a-25c** Comentário no middleware explicando por que o `tenantId` não vem mais do payload — critério: escrito, citando que payload de token portador é mais perto de "param" do que de "usuário autenticado"
- [x] **a-26** Comparação truncando **os dois lados** para segundos, **com `TOLERANCIA_REVOGACAO_S = 2`** nomeada e comentada (`Math.floor(senhaAlteradaEm/1000) > payload.iat + TOLERANCIA_REVOGACAO_S`) — critério: a constante tem nome e comentário dizendo por que existe. ⚠️ Um `+ 2` solto é apagado na primeira limpeza e o bug do C1 volta sem ninguém entender por quê. Custo no modelo de ameaça: nenhum — a sessão a derrubar foi emitida horas ou dias antes, não 2 segundos antes
- [x] **a-26b** 🔴 **Teste do cenário do CADASTRO NOVO**, não só o da troca: criar conta → emitir sessão → primeira requisição privada **passa** — critério: é o teste que pegaria o C1; a fronteira da troca de senha sozinha (a-26) **não** pega
- [x] **a-27** `payload.iat` ausente ⇒ 401 (**fail-closed**) — critério: teste com token assinado com `noTimestamp` é recusado
- [x] **a-28** Código `SESSAO_REVOGADA`, distinto de `UNAUTHENTICATED` — critério: o painel consegue distinguir e dizer "sua senha foi alterada"
- [x] **a-29** Atualizar `ensureAuthenticated.spec.ts` para `await` e acrescentar os casos novos (revogação · usuário apagado · `tenantId` divergente · `iat` ausente) — critério: os 3 testes existentes seguem verdes com a semântica de antes
- [x] **a-29b** 🔴 **Achado C2** — atualizar os mocks de Prisma dos `.http.spec.ts` de rota **privada**, que hoje não têm a chave `user`: `core/subscriptions/cobranca` (~30 testes, só tem `user.findFirst`), `core/subscriptions/assinatura` (~9), `modules/agendamento/reservasPainel` (~8), `modules/agendamento/impacto` (~8), `modules/agendamento/personalizacao` e `modules/agendamento/slots` — critério: cada mock ganha `user.findUnique` devolvendo `senhaAlteradaEm` + `tenantId` **coerentes com o JWT que o teste assina**, e **nenhum teste existente muda de semântica**. ⚠️ Sem isto o desfecho não é 401 legível: é `Cannot read properties of undefined (reading 'findUnique')` ⇒ 500 em toda rota privada testada
- [x] **a-29c** Extrair o par `{ jwt, mock de usuário }` para um helper de teste compartilhado — critério: o próximo `.http.spec.ts` privado não nasce quebrado, e as 6 cópias não divergem

### testes de superfície

- [x] **a-30** `core/auth/senha.http.spec.ts` — teste HTTP das duas rotas exercendo a cadeia **real** `rate-limit → zod → serviço`, no molde do `onboarding.http.spec.ts` (prisma mockado + canal fake + `HoldStoreMemoria`)
- [x] **a-30b** ⚠️ Com o envio destacado (a-11), o canal fake pode ainda não ter registrado a mensagem quando a resposta chega — usar `await vi.waitFor(() => expect(enviados).toHaveLength(1))` — critério: **nunca** "estabilizar" o teste pondo `await` de volta no caminho da requisição. Isso reabriria o oráculo de tempo **e o teste continuaria verde** — é o formato de erro mais perigoso desta spec
- [x] **a-31** Trava da **não-enumeração**: `POST /auth/senha/esquecida` devolve status e corpo **idênticos** para e-mail com conta e sem conta — critério: o teste compara `status` e `body` e falha se alguém introduzir um 404/429 — invariante: **superfície**
- [x] **a-31b** Trava da **não-enumeração por tempo**: teste afirmando que o serviço resolve **antes** de o canal ter enviado (ou seja, que a resposta não espera o SMTP) — critério: com um canal fake que só resolve depois de um sinal manual, a rota já respondeu 202. ⚠️ É a única trava automatizável do ajuste **A3**; sem ela, o `await` volta silenciosamente numa refatoração — invariante: **superfície**
- [x] **a-32** Trava do **não-autentica**: nenhuma resposta de `/auth/senha/redefinir` traz `set-cookie` — critério: afirma sobre o header, em sucesso **e** em erro — invariante: **superfície**
- [x] **a-33** Trava do **anti-bombing**: com o teto por destino estourado, a resposta continua `202` — critério: o teste falha se alguém "melhorar" para 429 — invariante: **superfície**
- [x] **a-34** Trava do **token fora da resposta**: o corpo de nenhuma das duas rotas contém o token, e ele não aparece em log — critério: afirma sobre o `body` serializado — invariante: **superfície**
- [x] **a-35** Trava do **teto por conta abaixo do teto por destino**: teste afirmando `MAX_ENVIOS_REDEFINICAO < NOTIF_DESTINO_LIMITE` com o motivo no comentário — critério: falha se alguém subir o teto por conta sem pensar na vítima
- [x] **a-36** `pnpm --filter @aurea/api test` — critério: **≥ 326** verdes, nenhum quebrado

## painel

- [x] **p-1** `src/lib/api/senha.ts` com `esqueciSenha(email)` e `redefinirSenha(input)` — critério: tipos vêm de `@aurea/contracts`, nada redeclarado
- [x] **p-2** `EsqueciSenhaPage` (`/esqueci-senha`) com **dois estados internos** (formulário → "olhe sua caixa") — critério: uma rota só, sem `location.state`
- [x] **p-3** A copy do estado de sucesso diz *"se existir uma conta com esse e-mail, enviamos o link"* — critério: **não** diz "enviamos", que afirmaria mais do que a resposta de 202 permite saber
- [x] **p-3b** 🟠 **Achado C3** — a mesma tela nomeia o segundo estado possível: *"Se você começou um cadastro e não confirmou o e-mail, a conta ainda não existe — refaça o cadastro."*, com link para `/onboarding` — critério: a frase é **igual para todo mundo** (não enumera nada). ⚠️ Sem ela, quem abandonou o cadastro no passo do e-mail (risco nº 1 da 0006) fica num laço sem saída: o login diz "Credenciais inválidas", o reset diz "se existir uma conta", e nada em lugar nenhum diz a verdade — que é justamente o atendimento humano que esta spec existe para eliminar
- [x] **p-4** Reenvio com trava local de `SEGUNDOS_ENTRE_ENVIOS` (60s), copiada da `VerifiqueEmailPage` — critério: botão desabilitado com contagem regressiva
- [x] **p-5** A tela avisa para olhar **spam** e a aba de **promoções** — critério: mesmo tratamento da `VerifiqueEmailPage` (remetente global, #24 aberto)
- [x] **p-6** `RedefinirSenhaPage` (`/redefinir-senha`) aplicando o **A3**: `history.replaceState` apagando o token da URL antes de qualquer outra coisa, `<meta name="referrer" content="no-referrer">`, nenhum recurso de terceiro — critério: depois do load a URL não contém `token=`
- [x] **p-7** Campos senha + confirmação reusando `MedidorSenha` (`contexto={[]}`) e validando o formulário com **`RedefinirSenhaCampos`** (não com `RedefinirSenhaInput`) — critério: nenhuma regra de senha reimplementada na tela; o `token` é acrescentado **no submit** e **nunca** entra em `defaultValues` (de lá ele iria parar no DOM, desfazendo metade do A3)
- [x] **p-7b** As telas novas usam `aurea-*`, como `LoginPage`, `OnboardingPage` e `VerifiqueEmailPage.tsx:57` — critério: nada de `primaria-*`. ⚠️ A rampa `primaria-*` do white-label vale para o **painel logado**; estas telas são **pré-sessão** e não há tenant resolvido, então pintá-las com a cor de um tenant seria usar a cor de ninguém
- [x] **p-8** Comentário no topo da `RedefinirSenhaPage` dizendo que ela **não** chama `estabelecerSessao`, e por quê — critério: escrito. ⚠️ É a diferença central em relação à `ConfirmarCadastroPage`, e sem o aviso alguém "completa" o fluxo copiando a outra tela
- [x] **p-9** Sucesso ⇒ `navigate("/login")` + toast "Senha alterada. Entre com a senha nova." — critério: a sessão não é estabelecida em caminho nenhum
- [x] **p-10** **Ajuste A2** — a tela distingue **dois** estados de falha: (i) **token ausente na URL** (reload/acesso direto) ⇒ *"abra novamente o link do e-mail"*, com "pedir outro link" só como saída secundária; (ii) **token recusado pelo servidor** ⇒ a mensagem da API, com "pedir outro link" em primeiro plano — critério: os dois textos existem e são diferentes. ⚠️ Juntar os dois faz a pessoa pedir um link de que não precisava e **queimar um dos 3 envios** do teto por conta — o link antigo continua válido, só sumiu da URL pelo A3
- [x] **p-10b** Comentário na tela explicando a diferença em relação à `ConfirmarCadastroPage`: lá o token é consumido **na montagem** (janela de ms); aqui ele fica em memória **enquanto a pessoa digita** (segundos a minutos), e é por isso que o F5 é um caso real a tratar — critério: escrito
- [x] **p-11** Link "Esqueci minha senha" no `LoginPage`, abaixo do campo de senha — critério: visível sem precisar errar a senha antes
- [x] **p-12** As duas rotas em `routes.tsx` como `SomenteDeslogado` — critério: quem já tem sessão é mandado para `/`
- [x] **p-13** `pnpm --filter @aurea/painel typecheck && pnpm --filter @aurea/painel build` — critério: limpos

## roadmap

- [x] **r-1** Marcar **#37** como mergeada/entregue na seção J, no formato dos #33/#34
- [x] **r-2** Abrir os itens que esta spec declara fora de escopo: trocar senha estando logado · e-mail "sua senha foi alterada" · contas pré-0006 com e-mail nunca verificado (premissa **P12**) · limpeza dos tokens expirados (junto do #38) — critério: cada um com o motivo de ter ficado de fora

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em api, painel e contracts
- [x] `pnpm --filter @aurea/api test` verde (**≥ 326**), `@aurea/contracts` verde (**≥ 134**), `@aurea/ui` verde (**30**)
- [x] `pnpm build` limpo nos três apps
- [x] `/invariantes-guard` rodado sobre o plano **antes** da implementação, com os ajustes aplicados
- [x] Fluxo manual pelo Augusto no browser (túneis Cloudflare, `EMAIL_TRANSPORTE=ethereal` — o link sai como URL de preview no log da api)
- [x] **Não mergear.** O merge de `feat/0007-recuperacao-senha` em `staging` é ação do Augusto
