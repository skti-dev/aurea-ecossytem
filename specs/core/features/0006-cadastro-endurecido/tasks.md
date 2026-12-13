# Tarefas — [0006] Cadastro endurecido

> **Branch:** `feat/0006-cadastro-endurecido` criada a partir de **`feat/0005-stripe-billing`**
> (não da sprint). Commits pequenos, Conventional Commits em PT-BR.

> ⚠️ **Emenda de 2026-08-18 — o item 4 (escolha de plano no cadastro) saiu.** As tarefas dele
> ficam listadas e **riscadas**, não apagadas: várias são citadas por identificador no
> `critique.md` e no `invariantes-guard.md`, e um leitor que chegar por lá precisa achar o
> desfecho. O trabalho de remoção está no bloco **"Emenda"**, no fim do arquivo.
>
> Com o item fora, a única dependência que resta da 0005 é a base da branch — `PlanoKey` e
> `plano_catalog` deixaram de ser consumidos por esta feature.

> ⚠️ **Ordem:** as tarefas **a-1 / a-1b / a-1c** (movimentação pura + `tetoPorDestino`) rodam
> **antes** das de contracts — ajuste **C2**. O critério delas é "a suíte segue em 303 verde",
> e mexer em `OnboardingInput` primeiro destruiria essa referência.

## contracts (@aurea/contracts)

- [x] **c-1** `src/core/senha.ts`: `SENHA_MIN=10`, `SENHA_MAX=72`, `NivelSenha`,
      `avaliarForcaSenha`, `problemasDaSenha`, `SenhaForte` — todas **puras**, sem `Date` nem
      I/O. — *aceite:* `SENHA_MAX` continua 72 e nenhum outro arquivo o redefine.
- [x] **c-2** Lista de bloqueio (~200 senhas comuns PT/EN, normalizadas) dentro de `senha.ts`.
      — *aceite:* `problemasDaSenha("12345678910")` recusa; a lista não é exportada.
- [x] **c-3** Regra de contexto: senha que contém (ou está contida em) e-mail/nome/nome do
      estabelecimento é recusada. — *aceite:* `problemasDaSenha("barbeariadoze", ["Barbearia do
      Zé"])` recusa; `problemasDaSenha("barbeariadoze")` sem contexto também recusa **se** cair
      na lista, senão aceita — os dois casos testados.
- [x] **c-4** `src/core/cadastro.ts`: `HORAS_VALIDADE_CONFIRMACAO=24`,
      `MAX_ENVIOS_CONFIRMACAO=5`, `SEGUNDOS_ENTRE_ENVIOS=60`, `ConfirmarCadastroInput`,
      `ReenviarConfirmacaoInput` (com honeypot `website`), `CadastroPendenteResponse`.
- [x] **c-5** `OnboardingInput`: `senha: SenhaForte`, `+ confirmacaoSenha`,
      `+ superRefine(senha === confirmacaoSenha)`. — *aceite:* par divergente é recusado
      **pelo schema**, não pela tela. *(O `+ planoKey: PlanoKey` saiu na emenda — **r-1**.)*
- [x] ~~**c-6** `AssinaturaPainel + planoPretendido: PlanoKey.nullable()` (aditivo).~~
      **REMOVIDA na emenda** (**r-2**): `AssinaturaPainel` volta a ser exatamente o da 0005.
- [x] **c-7** Reexportar `senha.js`/`cadastro.js` em `src/core/index.ts`.
- [x] **c-8** Testes (Vitest): força/piso/contexto/bloqueio, refine da confirmação, teto 72
      preservado. *(O teste de obrigatoriedade do plano saiu na emenda — **r-1**.)*

## api

### Movimentação (comportamento inalterado — commit isolado)

- [x] **a-1** Mover `CanalNotificacao.ts`, `LogCanal.ts`, `EmailCanal.ts`, `transporteEmail.ts`
      de `modules/agendamento/services/notificacoes/` para `shared/infra/email/`, ajustando só
      caminhos de import (`container.ts`, `ProcessarNotificacaoService.ts`, `worker.ts`, specs
      do módulo). — *aceite:* o diff **não** contém edição de corpo de função; `pnpm --filter
      @aurea/api test` segue com **303** testes verdes; `RenderizarNotificacaoService.ts` **não**
      se move. — *invariante:* nenhuma (é pré-requisito de direção de dependência).
- [x] **a-1b** Mover `HoldStore.ts`, `RedisHoldStore.ts`, `HoldStoreMemoria.ts` de
      `modules/agendamento/services/reservas/` para `shared/infra/contadores/` (ajuste
      **A1(ii)**: é contador INCR+TTL genérico e o core precisa dele; deixá-lo em `modules`
      faria o teto por destino reintroduzir a aresta proibida). — *aceite:* mesma regra do
      a-1 — só caminhos de import mudam; suíte verde.
- [x] **a-1c** `shared/infra/email/tetoPorDestino.ts`: embrulha o contador com a política de
      e-mail (`NOTIF_DESTINO_JANELA_MS`/`NOTIF_DESTINO_LIMITE`, reusadas — é o mesmo teto e a
      mesma vítima) e vira o **único** ponto de envio do core. — *aceite:* teste afirma que
      estourar o teto **não** envia; nenhum serviço do core chama `canal.enviar` direto.
      — *invariante:* superfície (**ajuste A1**).
- [x] **a-2** Verificação de que o **código de produção** de `core/**` não importa de
      `modules/**`. — *aceite:*
      `grep -rn "modules/" apps/api/src/core/ --include=*.ts | grep import | grep -v "\.spec\.ts"`
      não retorna nada. — *nota:* a exclusão de `*.spec.ts` **não é conveniência** — os testes
      HTTP do core (`webhook.http.spec.ts:52`, `assinatura.http.spec.ts:28`,
      `cobranca.http.spec.ts:60`) montam o app inteiro e por isso precisam do
      `FilaNotificacoesMemoria` do módulo. A invariante é sobre a direção de dependência do
      **produto**, não da bancada de teste. O critério original ("não retorna import algum")
      estava errado e falharia aqui. — *nota 2:* esta verificação **falharia de verdade** sem
      o a-1b; ela é a trava que prova o ajuste A1(ii).

### Schema

- [x] **a-3** `schema.prisma`: model `CadastroPendente` (`@@map("cadastros_pendentes")`) com
      `email @unique`, `tokenHash @unique`, `expiraEm`, `envios`, `ultimoEnvioEm`,
      `@@index([expiraEm])` e o comentário `///` declarando a exceção de `tenantId`. —
      *invariante:* isolamento (exceção **declarada**, formato da 0005).
- [x] ~~**a-4** `Subscription.planoPretendido String?` + comentário `///` dizendo que é intenção
      e nunca vira `planoKey`.~~ **REMOVIDA na emenda** (**r-3**, **r-5**): a coluna é
      derrubada por `DROP COLUMN` declarado, aqui e em `cadastros_pendentes`.
- [x] **a-5** Migration aditiva + `prisma generate` (parar o dev server antes — Windows trava a
      engine). — *aceite:* nenhuma coluna existente alterada, nenhum `DROP`.

### Serviços

- [x] **a-6** `core/onboarding/services/tokenConfirmacao.ts`: `gerarToken()` (32 bytes
      `base64url`) e `hashToken()` (SHA-256 hex). — *aceite:* teste afirma 256 bits de entropia
      na origem e que `hashToken` é determinístico; o token em claro não é logado.
      — *invariante:* superfície.
- [x] **a-6b** O link do e-mail é montado sobre `env.APP_PAINEL_URL` (`env.ts:75`, já
      existente — a 0005 a criou). Nenhuma env nova. — *aceite:* teste afirma que o link
      começa pela env, e o `.env.example` avisa que no dev ela é o **túnel**, não localhost
      (link com `localhost` chega no e-mail e não abre). — **ajuste C3**.
- [x] **a-7** `core/onboarding/emails/montarEmailConfirmacao.ts` (pura, devolve
      `ConteudoNotificacao`). — *aceite:* teste afirma que o link aparece no `texto` **e** no
      `html`, e que a função não recebe `tenantId`/personalização.
- [x] **a-8** `IniciarCadastroService`: e-mail já cadastrado ⇒ **`409 EMAIL_IN_USE`**, sem
      gravar e sem enviar (mantém `CriarEstabelecimentoService.ts:52-61`); senão limpa
      expirados → `bcrypt.hash` → teto por destino → grava pendente → envia. — *aceite:* teste
      do 409 sem efeito colateral algum. — *invariante:* superfície.
      *(A validação do plano contra o catálogo ficava entre a limpeza e o hash; saiu na
      emenda — **r-3**.)*
- [x] **a-9** `IniciarCadastroService`: recadastro do mesmo e-mail **sobrescreve** o pendente
      (upsert por `email`) e gera token novo, invalidando o anterior — mas com
      `envios: { increment: 1 }`, **nunca** recriando o contador, e respeitando
      `SEGUNDOS_ENTRE_ENVIOS` **também nesta rota**. — *aceite:* teste afirma que o token antigo
      deixa de funcionar **e** que N re-POSTs não zeram `envios`. — *invariante:* superfície
      (**ajuste A1(iii)**).
- [x] **a-9b** Todo envio do core passa por `tetoPorDestino`. — *aceite:* teste em laço de
      `POST /onboarding` contra o mesmo endereço para de enviar ao estourar o teto, **mesmo
      trocando de IP** e **mesmo recriando o cadastro pendente a cada volta**. — *invariante:*
      superfície (**ajuste A1**, o cenário construído).
- [x] **a-10** `ConfirmarCadastroService`: transação com `deleteMany({ id, tokenHash })`
      **primeiro**; `count === 0` ⇒ `400 TOKEN_INVALIDO`; senão executa a transação da 0002
      (tenant + owner + trial) e emite o cookie. — *aceite:* teste de corrida (duas confirmações
      do mesmo token) produz **um** tenant e um 400. — *invariante:* isolamento.
- [x] **a-11** `ConfirmarCadastroService`: grava `planoKey: PLANO_TRIAL`. — *aceite:* teste
      afirma que a assinatura nasce em `basico`, e que a rota anônima não escreve nenhum outro
      campo de plano. *(A gravação do `planoPretendido` saiu na emenda — **r-3**; o teste que
      travava `premium ⇒ basico` perdeu o objeto junto com o campo, e o que sobra é a asserção
      direta sobre `PLANO_TRIAL`.)*
      — *invariante:* **entitlement** (trava a separação intenção × direito).
- [x] **a-12** `ConfirmarCadastroService`: token expirado ⇒ mesmo `400 TOKEN_INVALIDO` de token
      inexistente e de token já usado, **mesma mensagem**. — *aceite:* teste compara os três
      corpos de resposta e afirma igualdade. — *invariante:* superfície.
- [x] **a-13** `ConfirmarCadastroService`: preserva o retry de slug (P2002) e o erro de e-mail
      tomado no intervalo — aqui a mensagem **pode** ser específica (quem tem token provou
      controlar a caixa). — *aceite:* os testes de slug/corrida da 0002 continuam valendo,
      migrados para o serviço novo.
- [x] **a-13b** Nesse caminho (corrida: e-mail registrado ENTRE o pendente e o clique),
      **nenhuma sessão é emitida** — erro com
      orientação de login, jamais cookie. — *aceite:* teste HTTP afirma que a resposta **não**
      traz `Set-Cookie`. — *invariante:* isolamento (**ajuste A2** — impede que a rota anônima
      vire login sem senha fora do `authRateLimiter`).
- [x] **a-14** `ReenviarConfirmacaoService`: sempre 202; respeita `SEGUNDOS_ENTRE_ENVIOS` e
      `MAX_ENVIOS_CONFIRMACAO` por registro; gera token novo a cada envio. — *aceite:* teste
      afirma resposta idêntica para e-mail com pendente, sem pendente e já cadastrado; e que o
      6º envio não manda e-mail. — *invariante:* superfície (anti-abuso + exposição mínima).
      *Nota: aqui o 202-sempre É mantido — diferente do `POST /onboarding`, esta rota não tem
      nada de útil a dizer a quem não tem cadastro pendente, então não diz.*
- [x] **a-15** Limpeza oportunista de expirados em `IniciarCadastroService`. — *aceite:* teste
      afirma que um pendente vencido é removido e não bloqueia o `email @unique`.
- [x] ~~**a-16** `EntitlementsService` + `ObterAssinaturaService`: selecionar e devolver
      `planoPretendido`.~~ **REMOVIDA na emenda** (**r-4**): os dois serviços voltam ao estado
      da 0005. O **ajuste A4** existia para impedir que o campo fosse confundido com direito;
      sem o campo, não há confusão possível — a defesa some porque o alvo sumiu, e isso está
      registrado no `plan.md` §Verificação das invariantes.

### Rotas

- [x] **a-17** Reescrever `core/onboarding/routes.ts`: `POST /` (202 · 409 EMAIL_IN_USE),
      `POST /confirmar`, `POST /reenviar`; comentário de cabeçalho atualizado dizendo que a
      exceção de entitlement **migrou** para `/confirmar`. — *invariante:* entitlement.
- [x] **a-18** `http/rateLimitConfirmacao.ts`: 10/h para confirmar, 5/h para reenviar, modelados
      no `onboardingRateLimiter`. — *invariante:* superfície.
- [x] ~~**a-18b** `PlanosService.paraCadastro(moduleKey)` — segunda projeção do catálogo, sem
      filtrar por preço (**ajuste C1**).~~ **REMOVIDA na emenda** (**r-4**): o `PlanosService`
      volta a ter uma projeção só (`disponiveis`, do paywall). O **C1** era o único 🔴 do
      `critique.md` e deixa de existir com o item 4 — não havia como o formulário ficar
      insubmissível por lista vazia se não há formulário de plano.
- [x] ~~**a-19** `GET /onboarding/planos` (pública, anônima, rate-limit próprio) — decisão P4.~~
      **REMOVIDA na emenda** (**r-4**): sai a rota **e** o `planosPublicosRateLimiter`. Com ela
      fora, a 0006 não acrescenta nenhuma superfície pública de **leitura** — as três rotas que
      ela adiciona são de escrita. — *invariante:* superfície (a menor superfície é a remoção).
- [x] **a-20** `server.ts`: aviso alto no boot se `NODE_ENV=production` e
      `EMAIL_TRANSPORTE=log`. — *aceite:* não derruba a API.
- [x] **a-21** Atualizar o comentário de `shared/http/routes.ts:19` (o `/onboarding` não cria
      mais tenant) e `.env.example` (o que `EMAIL_TRANSPORTE` significa agora).

### Testes

- [x] **a-22** `onboarding.http.spec.ts` reescrito, cobrindo as três rotas de ponta a ponta.
- [x] **a-23** Teste HTTP do **409 mantido**: `POST /onboarding` com e-mail já cadastrado
      devolve `409 EMAIL_IN_USE` **e não deixa rastro** — nenhum `cadastros_pendentes` gravado,
      nenhum e-mail enviado. Trava a decisão do critério E27 nos dois sentidos: a mensagem
      clara é intencional, e o efeito colateral zero é obrigatório.
- [x] **a-24** Teste HTTP de **anti-abuso**: rate-limit dispara nas três rotas; o teto por
      registro corta o reenvio mesmo com IP novo.
- [x] **a-25** Teste de que a **senha em claro** não aparece em `cadastros_pendentes` e o
      **token em claro** não aparece no banco nem em resposta alguma.
- [x] **a-26** Teste de que `POST /onboarding` **não cria** `Tenant`/`User`/`Subscription`.
- [x] **a-27** Teste do piso de senha na borda HTTP (senha fraca ⇒ 400 do zod, sem gravar nada).

## painel

- [x] **p-1** `MedidorSenha.tsx` — barra + rótulo por `avaliarForcaSenha`, sem reimplementar
      regra. — *aceite:* nenhuma constante de senha duplicada no painel.
- [x] ~~**p-2** `EscolhaPlano.tsx` — três cartões com preço; escolha obrigatória.~~
      **REMOVIDA na emenda** (**r-6**): o componente é apagado.
- [x] ~~**p-3** Copy honesta no cartão do plano (critério C20).~~ **REMOVIDA na emenda**
      (**r-6**). ⚠️ Vale registrar **por que** ela some: este texto era a mitigação do achado
      **C4**, e escrevê-lo foi o que tornou o defeito visível — uma tela que precisa de um
      parágrafo para desdizer o que o formulário sugere não tem problema de copy.
- [x] **p-4** `OnboardingPage`: + confirmação de senha, + medidor; `onSubmit` deixa de chamar
      `estabelecerSessao` e navega para `/verifique-email`; cabeçalho não promete mais "na
      hora" (`OnboardingPage.tsx:66`). *(O seletor de plano saiu na emenda — **r-6**.)*
- [x] **p-5** `VerifiqueEmailPage` — mostra o endereço, avisa do spam, botão de reenvio com
      trava local de 60s.
- [x] **p-6** `ConfirmarCadastroPage` — lê `?token=`, chama a API, `estabelecerSessao` e vai
      para `/`; estado de erro com atalho para reenviar. *(O roteamento por plano saiu na
      emenda — **r-6**.)*
- [x] **p-6b** O token sai da URL: `history.replaceState` logo após a leitura,
      `Referrer-Policy: no-referrer` na rota, nenhum recurso de terceiro na tela. — *aceite:*
      depois do carregamento a barra de endereço não contém o token. — **ajuste A3**.
- [x] **p-7** `routes.tsx` — as três telas dentro de `<SomenteDeslogado>`.
- [x] **p-8** `lib/api/onboarding.ts` — novos tipos de resposta + `confirmar`/`reenviar`.
- [x] ~~**p-9** `AssinaturaPage`/`SeletorPlanos` — destacar `planoPretendido` quando houver.~~
      **REMOVIDA na emenda** (**r-6**): as duas telas voltam ao estado da 0005.

## agendar

- [x] nenhuma tarefa. O consumidor-final não participa do cadastro do lojista.

## Fecho

- [x] **f-1** Roadmap: registrar os itens **#33** (senha forte + confirmação), **#34**
      (confirmação de e-mail + motor de e-mail em core), **#35** (plano no cadastro —
      **reaberto** pela emenda, ver **r-7**), **#36**
      (medir abandono do funil), **#37** (recuperação de senha, agora possível), **#38** (job de
      limpeza de `cadastros_pendentes`, se incomodar), **#39** (trials ilimitados por e-mails
      distintos — pré-existente à 0006, que encarece o ataque ao exigir caixa real; achado do
      `invariantes-guard.md`, ataque 2(b)).
- [x] **f-2** Roadmap: **corrigir o texto do #14** — o gatilho para promover o transporte de
      e-mail não era só "o 2º módulo que notifica"; uma feature de **core** que precisa enviar
      satisfaz a mesma condição, e foi o que aconteceu aqui.

## Emenda 2026-08-18 — remoção do item 4 (escolha de plano no cadastro)

> Decisão do Augusto, registrada em `spec.md` §Mudança de escopo. Ordem: contracts → api →
> migration → painel, pelo mesmo motivo da ida — tirar o campo do contrato primeiro faz o
> `tsc` listar sozinho todos os pontos que ainda dependem dele.

- [x] **r-1** contracts: remover `planoKey` de `OnboardingInput` e o teste de obrigatoriedade
      do plano. — *aceite:* um corpo de cadastro **com** `planoKey` continua sendo aceito pelo
      zod (campo desconhecido é ignorado, não é erro) e o campo **não** chega ao serviço; teste
      afirmando isso, para que um painel desatualizado não quebre o cadastro.
- [x] **r-2** contracts: remover `planoPretendido` de `AssinaturaPainel`. — *aceite:* o schema
      volta a ser byte-a-byte o da 0005; suíte de contracts verde.
- [x] **r-3** api: remover `planoPretendido` de `IniciarCadastroService` (inclusive a validação
      contra o catálogo) e de `ConfirmarCadastroService`; remover as duas colunas do
      `schema.prisma`. — *aceite:* o `ConfirmarCadastroService` continua gravando
      `planoKey: PLANO_TRIAL`, com teste.
- [x] **r-4** api: remover `GET /onboarding/planos`, o `planosPublicosRateLimiter`,
      `PlanosService.paraCadastro` e o `planoPretendido` de `EntitlementsService` /
      `ObterAssinaturaService`. — *aceite:* `core/subscriptions/` fica idêntico ao da 0005;
      nenhuma rota pública de leitura na 0006. — *invariante:* superfície.
- [x] **r-5** api: migration de reversão com **`DROP COLUMN` explícito** em
      `subscriptions.planoPretendido` e `cadastros_pendentes.planoPretendido`, com comentário
      dizendo que a perda de dado é aceita porque a 0006 nunca foi mergeada. **Não** editar a
      migration anterior — o histórico é append-only. — *aceite:* `prisma migrate` aplica
      limpo e `migrate diff` não acusa deriva contra o schema.
- [x] **r-6** painel: apagar `EscolhaPlano.tsx` e `listarPlanosCadastro`; tirar o seletor do
      `OnboardingPage`; `ConfirmarCadastroPage` passa a ir sempre para `/`; reverter
      `AssinaturaPage` e `SeletorPlanos` ao estado da 0005. — *aceite:* `git diff` da 0005
      nesses dois arquivos fica vazio.
- [x] **r-7** specs: `spec.md` (§Mudança de escopo + critérios 16-22 + riscos), `plan.md`
      (§5, P4, A4, rollback), este arquivo e a nota de desfecho do **C4**/**C5** no
      `critique.md`. Roadmap: **#35** volta a ☐ com o motivo, e o **#36** perde a válvula de
      escape que citava o plano.
- [x] **r-8** Conferir que nenhuma referência a `planoPretendido`, `paraCadastro`,
      `EscolhaPlano` ou `/onboarding/planos` sobrou em código, teste ou spec — exceto as
      citações históricas, que são deliberadas.

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos três apps
- [x] `pnpm --filter @aurea/api test` verde — **303** antes da 0006, **327** ao fim dela,
      **326** depois da emenda. Saíram 6 testes do item 4 e entraram 5 no lugar, que travam a
      remoção pelo lado de fora: nenhum campo `plano*` além de `planoKey` na assinatura, o
      cadastro não consulta o catálogo, `GET /onboarding/planos` responde 404, e um cliente
      desatualizado que ainda mande `planoKey` não leva 400.
- [x] `pnpm --filter @aurea/contracts test` verde — **101** antes da 0006, **134** ao fim dela
      e **134** depois da emenda (3 testes de obrigatoriedade do plano deram lugar a 3 que
      travam o descarte silencioso do campo).
- [x] `pnpm --filter @aurea/ui test` verde — baseline **30**, esperado **inalterado**
- [x] `pnpm build` limpo
- [ ] Fluxo manual no browser (Augusto): cadastrar → receber e-mail (preview do ethereal) →
      confirmar → cair no painel. *(O caminho do plano pago caindo em `/assinatura` saiu com a
      emenda — o destino agora é sempre `/`.)*
