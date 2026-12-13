# spec-critique — [0037] (plano, antes de implementar)

**Veredito: NO-GO** · confiança alta (~0,85). Li de forma adversarial a api (os dois serviços de aviso e quem os
chama, `EnviarEmailService`, `AlertarOperacaoService`, `conexaoRedis`, `workerBullMq`, a fila e o worker das
notificações, o worker da reconciliação, o canal de e-mail, o renderizador do consumidor, `env.ts`, `schema.prisma`,
`seed.ts`), os **27** `*.gate.spec.ts`, o `bullmq@6.1.0` e o `ioredis@5.11.1` instalados, e os `.env*.example`. As
invariantes estão garantidas. Duas decisões da D1, porém, **não se sustentam**: CR1 foi comprovado rodando o código e
CR2 foi lido no código-fonte. As duas têm ajuste pequeno e local. Com CR1 a CR5 aplicados, o veredito vira **GO**. Os
achados baixos (CR6 em diante) vão para "Riscos aceitos" pela **regra do congelamento**, **sem** item novo no roadmap.

## Premissas conferidas (tentativas de falsificar que falharam)

- **O `failed` do BullMQ vem com `attemptsMade` já contado.** `Job.moveToFailed` incrementa `attemptsMade` no fim
  (`bullmq/dist/cjs/classes/job.js:513`), e o `Worker.handleFailed` emite `failed` **depois** dele
  (`worker.js:637-638`), em toda tentativa, inclusive nas que voltam para `delayed`. `attemptsMade >= 6` é a última
  tentativa. O worker da reconciliação já usa essa forma (`reconciliacao/worker.ts:115-129`). A espera exponencial é
  `2^(n-1) × 30 s` (`backoffs.js:36-39`): 30 s, 1, 2, 4 e 8 min, ~15,5 min no total. ✅
- **G1/G2 do `senhaAlterada.gate.spec.ts`.** G1 só exige `this.aviso.execute(` e o nome da classe nos dois que trocam
  a senha (`:81-85`). G2 só exige que `montarEmailSenhaAlterada` seja importado por um arquivo só (`:89-94`), e o
  `enviar` novo mora no mesmo serviço. Nenhum arquivo novo menciona `senhaHash`. ✅
- **`posResposta.gate`, `senhaSemOraculo.gate`, `travas.gate`, `commandTimeout.gate` e `core/admin/routes.gate`
  ficam intocados.** O `posResposta` trava o `SolicitarRedefinicaoSenhaService` (o pedido do link), e não o
  `RedefinirSenhaService` (`posResposta.gate.spec.ts:28-41`). O design não chama `tentarSegurar`. A conexão nova não
  leva `commandTimeout`/`socketTimeout` (`commandTimeout.gate.spec.ts:274,284`). O admin continua com um serviço de
  escrita (`routes.gate.spec.ts:50`), e o aviso mora em `core/tenants`. ✅
- **Oráculo de tempo da rota anônima (core/0029).** A troca de `{email, nome}` por `{tenantId, userId}` não muda nada
  observável. A rota de redefinição exige o token de 256 bits. O `execute()` continua síncrono e devolve `void`, e o
  `container.resolve(RedefinirSenhaService)` constrói a fila em **todo** ramo (token válido ou não), uma vez por
  processo. A rota sensível a enumeração (`/auth/senha/esquecida`) não resolve o aviso. ✅
- **Aviso de senha com o tenant suspenso.** A redefinição recusa antes de trocar (`RedefinirSenhaService.ts:97-103`).
  O `enviar` da senha, como está desenhado, **não** confere o status, e é o certo: uma suspensão entre a troca e o
  envio não pode calar o aviso. ✅
- **Troca de e-mail.** Não existe fluxo que altere `User.email` (só `RedefinirSenhaService.ts:147` e
  `TrocarSenhaService` escrevem em `user`). Reler o destino no worker hoje é equivalente a levá-lo no job. (Ver CR12
  para o dia em que existir.) ✅
- **D3 × consumidores das linhas.** Os dois consumos são `deleteMany` condicionais na transação
  (`RedefinirSenhaService.ts:140-145`; `ConfirmarCadastroService.ts:160`). A corrida com o job só acontece com uma linha
  que venceu durante a requisição, e aí a resposta "link inválido" é a correta. O desfazer (core/0031/0032) só toca
  linha recém-rotacionada, que tem `expiraEm` no futuro. A oportunista já apaga as vencidas antes de qualquer escrita
  (`SolicitarRedefinicaoSenhaService.ts:89`; `IniciarCadastroService.ts:142`), então o contador `envios` de linha
  vencida já não sobrevivia hoje. Os índices existem (`schema.prisma`: `@@index([expiraEm])` nos dois modelos). ✅
- **D5: o renderizador tem o nome, e o reembolso usa o mesmo `conteudo`.** O tenant é lido por id
  (`RenderizarNotificacaoService.ts:157-161`), e o retorno único monta `conteudo` para os dois destinos
  (`:228-230`). O envio ao consumidor passa o `conteudo` intacto ao canal (`ProcessarNotificacaoService.ts:155-186`).
  `pareceEndereco` é exportado (`RenderizarAvisoEstabelecimentoService.ts:57`). Os outros e-mails ao consumidor: só o
  código de acesso (`SolicitarCodigoConsumidorService.ts:103`), que fica fora de propósito. O SES vai pelo
  transporte do nodemailer (`transporteEmail.ts:24-31`), que monta o MIME bruto: `from: { name, address }` é codificado
  pelo nodemailer. ✅
- **D4: o `.env.prod.example` está mesmo divergente.** Comparei as chaves do `env.ts` com as do exemplo. Faltam
  exatamente `REDIS_URL`, `ADMIN_JWT_SECRET`, `ADMIN_TOTP_KEY`, `DESLIGAMENTO_PRAZO_MS`, `NOTIF_AVISO_TENANT_LIMITE` e
  `NOTIF_AVISO_GLOBAL_LIMITE` (mais `ADMIN_JWT_EXPIRES_IN`, que tem padrão). `APP_PAINEL_URL` é `localhost`
  (`.env.prod.example:181`), e os eventos do Billing não têm `charge.dispute.created` (`:80-82`). O `.env.example` da
  raiz cita `WHATSAPP_*`, `MAIL_FROM` e `RESEND_API_KEY` (`.env.example:17-23`). Não existe `migrate:deploy` no
  `package.json`. ✅

## Achados

### CR1 — `lazyConnect: true` mata a fila de avisos até o restart se o Redis estiver fora na primeira resolução · **ALTA** (premissa da D1 ❌)

A D1 afirma (spec `:75-78`): "a conexão da fila espera o Redis voltar (`maxRetriesPerRequest: null`), e o job entra
quando ele volta". O plano manda criar a conexão com `{ maxRetriesPerRequest: null, lazyConnect: true }`
(plan `:18-19`, "mesma forma da `BullMqFilaNotificacoes`").

**Com `lazyConnect: true` isso é falso.** O status da conexão é `wait`, e a `waitUntilReady` do BullMQ chama
`client.connect()` (`bullmq/.../redis-connection.js:191-193`). Esse `connect()` do ioredis **rejeita** no primeiro
`close` (`ioredis/built/Redis.js:218-221`). O `init()` rejeita, o `initializing` fica rejeitado para sempre, e o
`get client()` devolve essa promessa (`redis-connection.js:153,236-238`). Todo `fila.add()` dali em diante falha com
`Connection is closed.`, **mesmo depois de o ioredis voltar a `ready`**.

**Comprovado aqui:** um `Queue` sobre uma porta que só passa a encaminhar para o Redis do dev 1 s depois.

```
lazyConnect=true  | add com Redis fora: rejeitou: Connection is closed. | add depois que voltou: rejeitou: Connection is closed. | ioredis: ready
lazyConnect=false | add com Redis fora: ok                              | add depois que voltou: ok                              | ioredis: ready
```

Consequência: se a primeira troca ou redefinição de senha (ou a primeira suspensão) do processo cair numa queda do
Redis, **todo** aviso de conta até o próximo restart vira só a linha `[senha:aviso]`/`[aviso-conta]`. É pior que hoje:
hoje cada envio tenta de novo. É o oposto do que o #146 pede.

**Ajuste:** criar a conexão da `BullMqFilaAvisosConta` **sem** `lazyConnect` (o comentário CR-A10 da própria
`BullMqFilaNotificacoes.ts:17-20` já diz que ele não adia nada). Corrigir a frase da D1 e acrescentar um teste com a
classe real, no espírito do `conexaoRedis.spec.ts`: fila construída com o Redis fora, depois um `add` que completa
quando o servidor aparece. ⚠️ **Fora do escopo, mas é o mesmo defeito:** a `BullMqFilaNotificacoes.ts:23-26`
(agendamento/0006) tem exatamente essas opções. Uma reserva feita com o Redis fora como primeira resolução cala todas as
notificações até o restart. Sugiro uma tarefa separada (eixo agendamento).

### CR2 — Com o teto padrão, a 6ª tentativa sempre vira `throttle`, e o alerta da C6 não dispara no cenário principal · **ALTA**

O `EnviarEmailService` faz o `INCR` do destino **antes** do canal (`EnviarEmailService.ts:126-133`), e uma falha do
canal não devolve o contador. Os dois orçamentos dos avisos usam `NOTIF_DESTINO_LIMITE` (`:42-57`), que tem padrão
**5** por hora (`env.ts:126,128`). A D1 fixa **6** tentativas em ~15 min e diz que "`throttle` não é falha: o job
termina sem enviar" (spec `:71-72`; C5).

Com o SES fora (a causa mais provável de 6 falhas seguidas), as tentativas 1 a 5 contam 1..5 e lançam. A 6ª conta 6,
devolve `"throttle"`, e o job **completa**. O `failed` final não acontece, o `AlertarOperacaoService` nunca é chamado,
e o log diz `[email:aviso-senha:throttle] envios=6 limite=5`, que aponta para abuso e não para entrega perdida. Se a
pessoa já recebeu outro aviso na janela, o throttle chega antes. O R-3 (spec `:232-234`) fala do orçamento gasto, mas
não de que ele **desliga o próprio alerta**. No agendamento isso não aparece porque `NOTIF_MAX_TENTATIVAS=3` < 5.

**Ajuste (um dos dois, a decidir no plano):**
- (a) Nos dois orçamentos de aviso, devolver o contador quando o **canal** falha. O `HoldStore.devolver` existe e o
  `AlertarOperacaoService.ts:93-99` já faz isso. O argumento do `ORCAMENTO_AVISO_*` é "só uma troca real consome", e
  uma retentativa da mesma troca não é consumo novo. O `EnviarEmailService` ganha um parâmetro opcional; o core/0031/0032
  continua igual para os links.
- (b) No worker, `throttle` com `attemptsMade > 0` vira erro, para seguir tentando e alertar no fim.

Em qualquer caso, um teste: canal falhando 6 vezes com o teto padrão ⇒ o alerta sai.

### CR3 — Dedupe por uma chave fixa (`aviso-conta`) cala o alerta de todos os outros tenants por 24 h · **MÉDIA**

A D1/C6 usa a chave `aviso-conta` (spec `:73-74`), e o dedupe é por chave, um e-mail a cada 24 h
(`AlertarOperacaoService.ts:71-82`). O primeiro aviso esgotado do dia alerta. Os seguintes, de **outros**
estabelecimentos e de outro tipo (senha × suspensão), viram só `console.error`. O alerta existe para a SeabraTech saber
**quem** não foi avisado e avisar à mão (um "sua senha foi alterada" perdido é exatamente o caso de conta tomada). As
outras chaves da casa trazem o fato na própria chave (`convergencia:<tenantId>`, `contestacao:<dp_…>`, comentário
`:11-15`).

**Ajuste:** chave `aviso-conta:<tipo>:<tenantId>`, com `userId` nas `linhas` (é id, não dado pessoal, e o aviso de
senha pode ser de um operador, não do dono). Ou manter a chave fixa e dizer no corpo "outros podem ter falhado nas
próximas 24 h: `grep [aviso-conta]` no log".

### CR4 — O `cadastroPendente.gate.spec.ts` quebra, e a C11 diz "gates verdes sem mudança" · **MÉDIA**

O G1 desse gate é uma lista **fechada** de quem menciona `cadastroPendente` ou `cadastros_pendentes` em `src/`,
`scripts/` e `seed.ts` (`core/onboarding/cadastroPendente.gate.spec.ts:28-38,62-75`). O `LimparExpiradosService`
novo menciona. O gate existe para obrigar a decisão "ele pode trocar a senha de um pendente vivo?" (`:14-16`), e nem o
plano nem a T5 o citam. A C11 promete gates verdes **sem mudança** (spec `:181`). O mesmo vale, em grau menor, para o
`desligamento.gate.spec.ts`: as duas `new Queue(` novas (`BullMqFilaAvisosConta.ts` e `core/limpeza/worker.ts`) têm de
entrar na lista `FILAS` (`:23-30`). A C8 o cita, mas a lista de arquivos (plan `:140`) e as T2/T5 só falam do
`workers.gate`.

**Ajuste:** na T5, acrescentar o serviço ao `MENCIONAM`, com a razão "apaga só vencidos por `expiraEm`, sem ler", e
uma asserção no estilo do G3: o arquivo não menciona `senhaHash`, e a única chamada é
`cadastroPendente.deleteMany({ where: { expiraEm: { lt: … } } })`. Na T2/T5 e na lista de arquivos, o
`desligamento.gate.spec.ts`. Reescrever a C11 como "a oportunista não muda; os gates de lista fechada ganham as
entradas novas".

### CR5 — "Seed **sem** o tenant demo" não tem mecanismo: o seed sempre cria `owner@demo.local` / `demo1234` · **MÉDIA**

A D4 manda o `deploy.md` dizer "seed **sem** o tenant demo" (spec `:121-122`). O `prisma/seed.ts` não tem flag nem
condição: cria sempre o tenant `demo` e o dono `owner@demo.local` com a senha `demo1234` (`seed.ts:66-78,102`). Ele é
também a única fonte do catálogo e dos planos. Ou seja, o operador precisa rodá-lo em produção, e com isso nasce uma
**conta com senha pública** na base de produção, pronta para login. O documento estaria mentindo, e a mentira é de
segurança.

**Ajuste:** acrescentar à T6 uma mudança mínima no seed. Pular o demo quando `NODE_ENV=production`, ou exigir
`--com-demo`. Com teste, ou ao menos a frase exata do comando no `deploy.md`. A alternativa sem código é o documento
dar o SQL/CLI do catálogo e proibir o seed, o que é pior.

### CR6 — Falha por travamento (stall) e falha durante o desligamento não alertam · baixa → risco aceito

Um job que estoura `maxStalledCount` (processo morto 3 vezes, `workerBullMq.ts:29`) falha pelo caminho do stall, com
`attemptsMade` abaixo de 6. O `handleFailed` também não emite nada com o worker fechando (`worker.js:612`). Nenhum dos
dois passa pelo `attemptsMade >= 6`. O `vigiarWorker` já avisa "vai falhar: estourou o limite de travamentos"
(`workerBullMq.ts:131-135`). Aceito, com uma linha nos riscos.

### CR7 — O alerta sai pelo mesmo SES que acabou de falhar · baixa → risco aceito

Seis falhas do canal em 15 min quase sempre são o SES fora, e o `AlertarOperacaoService` usa o mesmo
`EnviarEmailService`/canal (`:92`). O alerta também falha, devolve a chave e vira log. Não há canal alternativo na v1.
Registrar nos riscos (a mitigação é o `console.error` do worker) e no `deploy.md` ("alerta de aviso perdido depende do
SES").

### CR8 — Descarte por status sozinho não pega suspender → reativar → suspender · baixa → risco aceito

Se o job da 1ª suspensão estiver em retentativa quando o tenant for suspenso de novo, ele **casa** o status atual e
sai com a categoria **antiga**, junto com o da 2ª suspensão. O da reativação no meio é descartado. Resultado: dois
"suspenso", um possivelmente com a categoria errada. Raro (três alavancas em ~15 min). Aceito. Se incomodar, comparar
também um carimbo da mudança.

### CR9 — Leitura dos donos no `execute()` sem retentativa · baixa → risco aceito

O fan-out lê os donos fora da fila (plan `:43-45`). Um erro do Postgres logo depois do commit perde o aviso, só com
log. Aceito (o commit acabou de passar pelo mesmo banco). A alternativa é um job por tenant que faz o fan-out no
worker.

### CR10 — `pareceEndereco` antes do corte em 60 · baixa → risco aceito / ajuste de texto

O plano confere `pareceEndereco` no nome cru (renderizador, plan `:78-80`) e só depois limpa e corta em 60
(`remetente.ts`, plan `:75`). O nome do estabelecimento vai até **120** (`contracts/src/core/estabelecimento.ts:14`).
O corte pode **criar** um domínio que o texto inteiro não tinha: `…x.co1` não casa (o TLD precisa terminar fora de
letra ou dígito, `RenderizarAvisoEstabelecimentoService.ts:50`), mas `…x.co` cortado casa. **Ajuste barato:** limpar,
cortar e só **então** conferir `pareceEndereco`, num lugar só (`montarRemetente` ou `nomeParaRemetente`), com teste.

### CR11 — Parsing do `EMAIL_FROM` · baixa → risco aceito

O plano lê `Nome <endereco>` à mão (plan `:73`). O valor real é `"Aurea <nao-responda@SEU-DOMINIO>"`
(`.env.prod.example:49`), e alguém pode escrever `"\"Aurea\" <…>"`. Usar o `addressparser` do próprio nodemailer (ou
testar os dois formatos e o endereço puro) evita uma marca `"Aurea"` com aspas no nome de exibição.

### CR12 — Destino relido no worker × uma futura troca de e-mail · baixa → risco aceito

Hoje não existe troca de e-mail (ver premissas). No dia em que existir, o aviso de senha relido no worker iria para o
endereço **novo**, possivelmente o do invasor que trocou a senha e depois o e-mail durante as retentativas. Anotar no
`AvisarSenhaAlteradaService` que uma feature de troca de e-mail precisa decidir isso (levar o e-mail no job, ou avisar
o antigo).

### CR13 — O rollback diz que os jobs "somem pela retenção" · baixa → ajuste de texto

`removeOnComplete`/`removeOnFail` só valem para jobs concluídos ou falhos (plan `:20-21`). Jobs `waiting`/`delayed`
sem worker ficam no Redis indefinidamente, e os avisos se perdem (plan `:153-154`). Corrigir a frase e pôr no
`deploy.md` o `obliterate` ou o `drain` da fila no rollback.

### CR14 — O #146 nomeia o link de redefinição, e a D2 fecha o item sem ele · baixa → risco aceito

O texto do roadmap inclui "(e o link de redefinição da 0007)" (`roadmap.md:1329-1331`). A D2 é tecnicamente correta:
token em claro no Redis, desfazer que depende do desfecho, e a recuperação pelo reenvio funciona porque o teto
`MAX_ENVIOS_REDEFINICAO=3` fica abaixo do teto por destino. Ao fechar o #146, a nota no roadmap deve dizer que a
metade do link foi **decidida fora** (D2) e que o resíduo é o #202 🧊, e não que foi entregue.

### CR15 — "Os testes que o vitest apontar" não acha quem esqueceu o fake · baixa → ajuste de tarefa

O `container.ts:48` registra a fila real como singleton. Um teste que resolve um dos avisos sem registrar a
`FilaAvisosContaMemoria` cria uma conexão real com `localhost:6380`. Com o Redis do dev no ar, enfileira jobs de teste
no Redis do dev, e um `pnpm dev` rodando os processa. Hoje quem resolve os avisos é o `senha.http`, o `trocaSenha.http`
(o `admin.http` mocka o serviço inteiro, `admin.http.spec.ts:68`) e o spec unitário. A lista da T3/T4 já é a certa:
trocar "e os que o vitest apontar" por essa lista explícita.

### CR16 — Nome de marca alheia no "De:" · baixa → decisão de produto (Augusto)

Cadastro é self-service. Um estabelecimento chamado "Nubank Segurança" passa a aparecer como
`"Nubank Segurança via Aurea"` no campo mais confiável da caixa de entrada, para um endereço digitado por um anônimo.
O corpo e o assunto já levavam o nome (o argumento da D5 é válido), e o "via Aurea" atenua. Fica como R-6 nos riscos
aceitos, para ser revisto se o SES reclamar de reputação.

### CR17 — `APP_PAINEL_URL` com `localhost` em produção continua aceito no boot · baixa → fora do escopo

A D4 corrige o exemplo, mas o `env.ts:158` aceita `localhost` com `NODE_ENV=production`. É esse valor que vai no link
do aviso de senha. O `deploy.md` deve listá-lo entre as envs obrigatórias com a URL pública. A recusa no boot fica
para quando o volume pedir (congelamento).

## Invariantes

- **Isolamento por tenant:** ✅ O job leva `tenantId`/`userId` lidos no servidor (`TrocarSenhaService.ts:73-75`; o
  `registro.user` em `RedefinirSenhaService.ts:56-65`; o alvo da alavanca). O worker relê por `{ id, tenantId }` e, no
  status, por `role: "owner"`. A limpeza é varredura de sistema que só apaga por prazo e entra no `invariantes.md` §1.
  O remetente vem do tenant relido por `tenantId`.
- **Entitlement:** ✅ Nada novo. Os avisos de conta não têm portão (G3 do `senhaAlterada.gate`), e a carve-out da
  0004 fica intocada.
- **Superfície pública:** ✅ Nenhuma rota nova, e a redefinição continua destacada, sem diferença de tempo entre os
  ramos. O nome no remetente é neutralizado (ver CR10 para a ordem).

## Tasks ↔ plano

T1–T8 cobrem A–D na ordem do plano. Faltam: o `desligamento.gate` e o `cadastroPendente.gate` (CR4), a mudança no
seed (CR5), o teste da fila construída com o Redis fora (CR1) e o teste do teto × retentativas (CR2).

## Para virar GO

Aplicar CR1 (sem `lazyConnect`, frase da D1 corrigida, teste), CR2 (contador devolvido na falha do canal ou throttle
em retentativa vira erro, com teste), CR3 (chave por tenant e tipo, com `userId` nas linhas), CR4 (as duas listas
fechadas na T2/T5 e a C11 reescrita) e CR5 (seed sem o demo em produção). CR6–CR17 entram em "Riscos aceitos" ou como
ajuste de texto, sem item novo no roadmap. O defeito igual ao CR1 na `BullMqFilaNotificacoes` vira uma tarefa à
parte, do eixo agendamento.
