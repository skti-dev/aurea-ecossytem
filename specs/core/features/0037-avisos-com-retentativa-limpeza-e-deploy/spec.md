# [0037] Avisos do núcleo com retentativa, limpeza periódica, documento de deploy e nome do estabelecimento no remetente

- Status: concluída (mergeada em `staging` em 2026-11-10; dada como testada pelo Augusto — aprovada pelo Augusto depois dos ajustes do NO-GO) (validação: critique NO-GO → ajustes CR1–CR5 aplicados; guard GO com ajustes → G1–G3 aplicados; ver §Ajustes)
- Tipo: melhoria (operação)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui  [ ] admin

> Fatia **1c** da Trilha 1 do roadmap ("Próximo passo", decidido em 2026-10-10): itens **#118**, **#126**, **#146**,
> **#38**, **#44** e **#24**. **Uma spec só**: os quatro blocos são de operação, e três deles (fila, limpeza e
> remetente) mexem no mesmo lugar, a infra de e-mail e os workers do núcleo. O documento de deploy precisa listar o
> que os outros três acrescentam (fila nova, job novo), então separá-lo criaria uma spec que depende desta.
> Número: `specs/core/features` termina na `0036`. A branch `fix/0037-prazo-do-hold-…` é do eixo `agendamento`.
> **Decisão de produto do Augusto (2026-10-12), #24:** só o **nome de exibição**, sem domínio por estabelecimento.
> **Regra do congelamento:** achado de validador abaixo de severidade média vai para "Riscos aceitos" e não vira item
> novo no roadmap.

## Eixo: por que core

A fila e os avisos são de `core/auth` e `core/tenants`. A limpeza é de `core/onboarding` e `core/auth`. O canal de
e-mail fica em `shared/infra/email`, e o documento de deploy cobre a plataforma inteira. O módulo de agendamento só é
tocado num ponto: o renderizador dos e-mails ao consumidor passa o nome do estabelecimento ao canal (bloco D).

## Problema / motivação

### #146: os avisos de segurança e de conta se perdem numa falha

`AvisarSenhaAlteradaService` (core/0021) e `AvisarStatusTenantService` (core/0035) mandam o e-mail **destacado da
requisição**: `void Promise.resolve().then(envio).catch(log)`. Se o SES recusar, o Redis do teto por destino estiver
fora ou o processo cair entre o commit e o envio, o aviso se perde e só sobra uma linha de log. O agendamento tem
fila com retentativa (BullMQ, 0006) e o núcleo não tem. O R-7 da 0035 aponta para esta fatia.

São justamente os avisos que a pessoa **não pediu** e que ela não tem como pedir de novo: "sua senha foi alterada"
(a defesa contra quem tomou a caixa de entrada) e "seu estabelecimento foi suspenso / reativado".

### #38 e #44: limpeza só oportunista

`cadastros_pendentes` é limpa no `POST /onboarding` e `tokens_redefinicao_senha` no pedido de link
(`deleteMany({ expiraEm: { lt: agora } })`). Sem novos pedidos, as linhas vencidas ficam. Elas guardam e-mail, nome
e o hash da senha do pendente (dado pessoal sem prazo de descarte) e o hash de tokens que já não servem.

### #118 e #126: o deploy está espalhado

O que é preciso fazer para subir em produção está em ~20 specs, no roadmap (#118, #126, R-50) e em comentários do
`.env.prod.example`. O próprio `.env.prod.example` está desatualizado: falta `REDIS_URL`, `ADMIN_JWT_SECRET`,
`ADMIN_TOTP_KEY`, `NOTIF_AVISO_*` e `DESLIGAMENTO_PRAZO_MS`; o `APP_PAINEL_URL` é `localhost`; a lista de eventos do
endpoint de Billing não tem `charge.dispute.created` (core/0035). O `.env.example` da raiz cita variáveis que não
existem mais (`WHATSAPP_*`, `RESEND_API_KEY`, `MAIL_FROM`). E não há script de `migrate deploy`.

### #24: o remetente é o da plataforma

Todo e-mail sai como `Aurea <nao-responda@aurea.app>`. Para o consumidor final, que conhece a barbearia e não o Aurea,
o lugar mais visível da caixa de entrada mostra o nome errado.

## Decisões

### D1 (#146): fila `core-avisos-conta` para os avisos que não levam segredo

Uma fila BullMQ nova do núcleo, com worker próprio, para três avisos: **senha alterada** (troca e redefinição),
**suspensão** e **reativação**. O job leva **só ids** (`tenantId`, `userId`, o tipo e, no aviso de status, o status e
a categoria). O worker relê o destinatário no banco por `{ id, tenantId }`. Nada pessoal fica no Redis.

- O `execute()` dos dois serviços continua `void` e continua sem lançar (a resposta das rotas não muda). Só troca o
  que ele faz: em vez de enviar, **enfileira**. O envio vai para um método novo do mesmo serviço, chamado pelo worker.
  Assim o render do aviso de senha continua importado só pelo `AvisarSenhaAlteradaService` (G2 do
  `senhaAlterada.gate.spec.ts` intocado).
- **Suspensão e reativação: um job por dono.** O `execute()` lê os donos (`{ tenantId, role: "owner" }`, só o `id`)
  e enfileira um job para cada um. Uma falha no envio a um dono só repete o envio a ele.
- **Aviso de status desatualizado é descartado.** O worker relê `Tenant.status`. Se ele não for mais o do job
  (suspendeu e reativou em seguida, e o job da suspensão atrasou numa retentativa), o aviso não sai. Sem isso, um
  "seu estabelecimento foi suspenso" poderia chegar depois do "foi reativado".
- **Retentativa:** 6 tentativas com espera exponencial de 30 s (30 s, 1, 2, 4 e 8 min — ~15 min no total). Constantes,
  não env. `throttle` do teto por destino na **primeira** tentativa não é falha: o job termina sem enviar, como hoje
  (abuso). `throttle` numa **retentativa** é o teto gasto pelas próprias tentativas anteriores (o `INCR` vem antes do
  canal): o job falha **sem novas tentativas** (`UnrecoverableError`) e cai no alerta (CR2/G3).
- **Erro sem o destino:** o `enviar` relança a falha do canal como `new Error(semDestino(e, destino))`, sem `cause`. O
  BullMQ grava a mensagem no Redis (`failedReason`) e o handler a loga; a do SES/SMTP traz o endereço (G2).
- **Esgotadas as tentativas**, alerta à SeabraTech pelo `AlertarOperacaoService` (chave `aviso-conta:<tipo>:<tenantId>`, dedupe de 24 h
  que já existe), com o tipo do aviso e o id do tenant. Nunca o e-mail.
- **Redis fora no enfileiramento:** a conexão da fila espera o Redis voltar (`maxRetriesPerRequest: null`), e o job
  entra quando ele volta. ⚠️ **Sem `lazyConnect`** (CR1, medido): com ele, uma fila que nasce com o Redis fora fica com a
  inicialização rejeitada para sempre e todo `add` falha com "Connection is closed." até o restart. A conexão abre na
  primeira resolução do singleton. Como o `execute()` é destacado, ninguém espera. Se o processo morrer nesse meio-tempo, o
  aviso se perde (o mesmo de hoje — R-2). Não existe "envio direto" como alternativa: sem Redis o teto por destino
  (`EnviarEmailService`) também não responde, e o envio falharia do mesmo jeito.

### D2 (#146): o link de redefinição e a confirmação de cadastro **ficam fora** da fila

Os e-mails com link (redefinição de senha, 0007; confirmação de cadastro, 0006) **não** vão para a fila:

1. **O link é uma credencial.** O banco guarda só o hash do token; o job precisaria levar o token em claro, e ele
   ficaria no Redis durante as tentativas e na retenção dos jobs falhos.
2. **O desfazer depende do desfecho do envio.** Se o e-mail não sai, a linha volta ao token anterior (core/0031,
   core/0032). Com a fila, o desfecho só se conhece minutos depois, e o desfazer teria de morar no worker, sobre uma
   linha que a pessoa pode ter mudado com outro pedido nesse meio-tempo.
3. **A rota anônima não pode depender do tempo do envio** (core/0029). Isso a fila não pioraria, mas também não é
   ganho.
4. **A pessoa tem o caminho de volta:** ela pediu o link e está olhando a caixa de entrada; se não chegar, pede de
   novo, e a tela já diz isso.

Com D1 e D2, o #146 fecha: os avisos que a pessoa não pediu ganham retentativa; os links que ela pediu continuam com o
reenvio como recuperação. O resíduo de processo morrer entre a rotação e o envio continua sendo o #202.

### D3 (#38, #44): job repetível `core-limpeza`, de 6 em 6 horas

Uma fila e um worker do núcleo, no padrão da reconciliação (0013): `upsertJobScheduler` com id fixo, trava da casa
(`opcoesDoWorker`), `vigiarWorker`, `vigiarFila`, `criarConexaoRedis`, arranque que não morre sem Redis.

Cada rodada apaga as linhas vencidas (`expiraEm < agora`) de `cadastros_pendentes` e de `tokens_redefinicao_senha`, e
escreve uma linha de log com as duas contagens. Nada mais.

- **A limpeza oportunista continua.** As duas chamadas estão em código travado por gates (`posResposta`,
  `pendenteTeto`, `redefinicaoTeto`), são baratas (índice por `expiraEm`) e, no cadastro, ela precede a escrita.
  O job é a rede para quando ninguém pede nada.
- **Por que 6 h:** o prazo de vida das linhas é de horas (confirmação e redefinição). Uma linha vencida vive no máximo
  6 h a mais. Constante.
- **Sem Redis o job não roda**, e a oportunista segue. Não é perda de nada: são linhas que nenhum fluxo aceita mais.
- **Invariante 1:** é uma varredura de sistema. Apaga por `expiraEm`, sem ler nem devolver linha a ninguém.
  `cadastros_pendentes` nem tem `tenantId` (o tenant ainda não existe). Entra na lista de varreduras do
  `invariantes.md` §1.

### D4 (#118, #126): `specs/system/deploy.md`, versionado

O checklist de deploy vira um documento no repo, e o roadmap passa a apontar para ele. Seções:

1. **Antes do primeiro deploy** (uma vez): envs obrigatórias, Stripe (os dois endpoints e os eventos de cada um,
   Customer Portal cancelando no fim do período, "Manage failed payments" cancelando a assinatura, preços e
   `plano_catalog.stripePriceId`, Connect), SES fora do sandbox, Redis, proxy e CORS, primeiro super-admin pelo CLI,
   seed **sem** o tenant demo — e o seed passa a pular o demo com `NODE_ENV=production` (CR5: hoje ele sempre cria
   `owner@demo.local` com senha pública, e é a única fonte do catálogo de planos).
2. **A cada deploy**: ordem padrão (migrations → api → fronts, `contracts`/`ui` rebuildados antes), `migrate deploy`,
   uma instância só, carência de desligamento.
3. **Passos de uma vez por spec**, com a spec de origem: o re-backfill do e-mail e o `CREATE INDEX` com trava da
   agendamento/0024 (#118), a ordem api → agendar → painel da agendamento/0025 (#126), a troca de
   `CANCELAMENTO_PAGO_CLIENTE` sem sobreposição da agendamento/0030, as duas consultas de bloqueio da core/0030, os
   clientes antes da api da core/0034, as envs da core/0035, o T-op da core/0036.
4. **Operação**: os scripts (`admin`, `ressincronizar`, `reconciliar`) e o que cada alerta à operação quer dizer.
5. **Pendências conhecidas**: o segundo papel de Postgres (R-50 da core/0034), pipeline, várias instâncias (#113),
   SPF/DKIM/DMARC do domínio.

Junto, correções que o documento exige para não mentir: o `.env.prod.example` ganha o que falta e o evento que falta,
o `APP_PAINEL_URL` deixa de ser `localhost`, o `.env.example` da raiz perde as variáveis mortas, a api ganha o script
`migrate:deploy` (`prisma migrate deploy`), e o `context-map.md` §7 aponta para o documento.

### D5 (#24): o nome do estabelecimento no remetente dos e-mails ao consumidor (decisão do Augusto)

Os e-mails da reserva ao **consumidor** (confirmação, lembrete, remarcação, cancelamento, reembolso) saem como
`"Barbearia do Zé via Aurea" <nao-responda@aurea.app>`. O endereço não muda, e nem o SPF/DKIM. "Aurea" é o nome de
exibição do `EMAIL_FROM` (sem nome de exibição nele, o padrão `Aurea`).

- **Só esses.** Os avisos ao dono (agendamento/0032) e todos os e-mails do núcleo (cadastro, senha, conta, alertas)
  continuam como hoje: quem os lê é cliente do Aurea.
- **O código de acesso do consumidor (agendamento/0023) fica fora**, de propósito. Ele vai para um endereço que um
  anônimo digitou, e o render recebe só o código para que nenhum texto do lojista chegue a essa caixa (#96 fechado por
  construção). Os e-mails da reserva já levam o nome do estabelecimento no assunto e no corpo, então o remetente não
  abre canal novo para eles.
- **O nome é neutralizado, num lugar só e nesta ordem** (G1/CR10): `limparTextoExibivel` → corte em 60 caracteres
  (por ponto de código, sem partir par substituto) → `trim` → `pareceEndereco` **sobre o texto final**. Parecendo
  endereço (domínio, URL ou e-mail), cai na marca pura (`Aurea`) — um nome com cara de endereço no "De:" é phishing com
  o nosso domínio. Conferir antes do corte deixava o corte **criar** um domínio (`…pix-banco.com1 hoje` →
  `…pix-banco.com`). O
  `via Aurea` fica sempre: o domínio é nosso, e a pessoa precisa saber quem envia.
- O canal recebe o nome em `ConteudoNotificacao.remetente` e monta o `from` como objeto (`{ name, address }`). O
  nodemailer codifica o nome no cabeçalho, então aspas e acentos não quebram nada.

### D6: o R-7 da core/0035 cita o item errado

O R-7 diz "fatia 1c (#126)"; o item é o **#146**. Correção de uma linha na spec concluída, com a data.

## Resultado esperado (critérios de aceite)

**Fila de avisos (D1)**
- C1. Trocar e redefinir a senha **enfileiram** um job `senha_alterada` com `{ tenantId, userId, via }` e nenhum dado
  pessoal; as rotas respondem igual a hoje (mesmos status, corpo e cookie).
- C2. O worker relê o usuário por `{ id, tenantId }` e envia pelo `EnviarEmailService` com `ORCAMENTO_AVISO_SENHA`.
  Usuário sumido ⇒ termina sem enviar.
- C3. Suspender/reativar com efeito enfileira **um job por dono** do tenant-alvo, com `{ tenantId, userId, novoStatus,
  categoria? }`. Operador e admin da conta não recebem.
- C4. O worker relê o dono por `{ id, tenantId, role: "owner" }` e o tenant por `id`. Status atual diferente do job ⇒
  descarta sem enviar (`desatualizado`).
- C5. Falha do canal ou do contador ⇒ o job lança (mensagem sem o destino) e o BullMQ tenta de novo (6 tentativas, 30 s
  exponencial). `throttle` na 1ª tentativa ⇒ termina sem lançar; `throttle` numa retentativa ⇒ falha sem novas
  tentativas e alerta (C6).
- C6. Última tentativa falha, ou falha irrecuperável (`throttle` em retentativa) ⇒ `AlertarOperacaoService` com chave `aviso-conta:<tipo>:<tenantId>` (forma das chaves
  da casa, dedupe por tenant), sem e-mail nem nome no alerta.
- C7. Falha ao enfileirar não vira erro da rota: log `[aviso-conta]`/`[senha:aviso]` sem destino.
- C8. O worker usa `opcoesDoWorker` + `vigiarWorker`; a fila usa `vigiarFila`; as conexões nascem em
  `criarConexaoRedis`, **sem `lazyConnect`**. Os dois workers entram na lista do `workers.gate.spec.ts` e as duas
  `new Queue(` na do `desligamento.gate.spec.ts`. Sobe só no `server.ts`. Teste: a fila não usa `lazyConnect`.

**Limpeza (D3)**
- C9. Job repetível `core-limpeza` com id fixo e intervalo de 6 h; cada rodada apaga `cadastros_pendentes` e
  `tokens_redefinicao_senha` com `expiraEm < agora` e loga as contagens.
- C10. Sem Redis no arranque, a api sobe, avisa uma vez e registra o job quando o Redis voltar (padrão da 0013).
- C11. A limpeza oportunista dos dois fluxos continua igual. Os gates dela (`posResposta`, `pendenteTeto`,
  `redefinicaoTeto`) não mudam; o `cadastroPendente.gate.spec.ts` (lista fechada de quem menciona `cadastroPendente`)
  ganha o `LimparExpiradosService`, com a asserção de que ele não menciona `senhaHash` (CR4).

**Deploy (D4)**
- C12. `specs/system/deploy.md` existe com as cinco seções; #118 e #126 apontam para ele e ficam ✅.
- C13. O `seed` não cria o tenant demo com `NODE_ENV=production`. `.env.prod.example` sem as divergências listadas; `.env.example` da raiz sem variáveis mortas;
  `pnpm --filter @aurea/api migrate:deploy` existe; `context-map.md` §7 aponta para o documento.

**Remetente (D5)**
- C14. Os e-mails da reserva ao consumidor saem com nome de exibição `<estabelecimento> via <marca>` e o endereço do
  `EMAIL_FROM` (lido pelo `addressparser` do nodemailer — `Nome <x>`, `"Nome" <x>` e `x` puro, CR11). Nome que parece
  endereço **depois** de limpo e cortado ⇒ só `<marca>`. Sem nome (tenant sumido) ⇒ o `EMAIL_FROM` de hoje.
- C15. Avisos ao dono, código de acesso e e-mails do núcleo saem com o `EMAIL_FROM` de hoje.
- C16. O `LogCanal` mostra o remetente quando houver (para o teste manual no dev).

**Correção (D6)**
- C17. O R-7 da core/0035 cita o #146.

## Escopo
- Dentro: D1–D6.
- Fora: link de redefinição e confirmação de cadastro na fila (D2); domínio próprio por estabelecimento (SES,
  SPF/DKIM) e `Reply-To` do estabelecimento (decisão do Augusto); limpeza de tabelas do agendamento (códigos e
  sessões do consumidor, que já têm a oportunista por tenant); pipeline de deploy e segundo papel de Postgres (ficam
  listados como pendências no documento); alertas à operação pela fila (têm dedupe e log).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** o job carrega o `tenantId` gravado no servidor (do usuário que trocou a senha ou do
  tenant-alvo da alavanca); o worker relê por `{ id, tenantId }`. A limpeza é varredura de sistema (D3): apaga por
  prazo, não lê, não devolve. O nome do remetente vem do tenant da reserva, que o renderizador já relê por `tenantId`.
- **Entitlement:** nada novo. Gestão de conta e avisos de conta funcionam com a assinatura vencida (como hoje); o
  e-mail da reserva ao consumidor segue com a carve-out da 0004.
- **Superfície:** nenhuma rota nova. A redefinição de senha (anônima) continua respondendo sem esperar nada: o
  enfileiramento é destacado como o envio era. Os tetos por destino continuam no `EnviarEmailService`. O nome no
  remetente é texto do lojista neutralizado (D5).

## Impacto por app
- api: fila e worker de avisos, worker de limpeza, os dois serviços de aviso, canal de e-mail, renderizador do
  agendamento, `server.ts`, `container.ts`, `package.json` (script), `.env.prod.example`, testes.
- painel / agendar / admin / contracts: nada.
- raiz: `.env.example`; `specs/system/{deploy,context-map,invariantes,roadmap}.md`.

## Contratos de API envolvidos
Nenhum muda.

## Notificações (WhatsApp / e-mail)
Avisos de senha e de conta passam a sair pelo worker, com retentativa. E-mails da reserva ao consumidor ganham o nome
do estabelecimento no remetente.

## Riscos aceitos
- **R-1, aviso repetido:** se o job for reprocessado depois de o e-mail sair (trava perdida por um processo morto, ou
  falha depois do `sendMail`), o aviso sai duas vezes. Não há marca de "já enviado" (a do agendamento, #157, entrou
  no `travas.gate`); um aviso de senha em dobro não faz mal.
- **R-2, processo morto com o job ainda na fila offline do ioredis:** só com o Redis fora. Perde o aviso, como hoje.
- **R-3, retentativa gasta o orçamento por destino:** cada tentativa que chega ao canal conta no teto (como no
  agendamento). Com 6 tentativas e teto padrão, um SES fora por 15 min pode calar avisos seguintes ao mesmo destino até
  a janela virar.
- **R-4, aviso de senha atrasado:** com SES fora, chega até ~15 min depois. Antes não chegava.
- **R-5, nome de exibição em clientes de e-mail que mostram só o nome:** "Barbearia do Zé via Aurea" sem o endereço.
  É o comportamento de qualquer remetente; o "via Aurea" é a mitigação.
- **R-6, marca alheia no "De:" (CR16):** um estabelecimento "Nubank Segurança" aparece como "Nubank Segurança via
  Aurea". O nome já ia no assunto e no corpo; rever se o SES reclamar de reputação.
- **R-7, "letra em branco" (G4):** `U+3164` e afins empurram o "via Aurea" para fora da vista. O endereço continua o
  nosso.
- **R-8, falha por travamento ou no desligamento não alerta (CR6):** o `vigiarWorker` já avisa no log.
- **R-9, o alerta sai pelo mesmo SES que falhou (CR7):** vira log (`console.error` do worker). Sem canal alternativo na
  v1; anotado no `deploy.md`.
- **R-10, suspender → reativar → suspender em ~15 min (CR8/G6):** o primeiro job casa o status atual e sai com a
  categoria antiga, junto do segundo.
- **R-11, leitura dos donos fora da fila (CR9):** um erro do banco logo depois do commit perde o aviso de status, com
  log.
- **R-12, destino relido no worker (CR12/G5):** hoje não há troca de e-mail de conta. A feature que a criar decide
  (levar o e-mail no job ou avisar o antigo) — anotado no `AvisarSenhaAlteradaService`.
- **R-13, metade do #146 decidida fora (CR14):** o link de redefinição fica sem fila (D2); o resíduo é o #202 🧊. O
  roadmap diz isso ao fechar o item.
- **R-14, `APP_PAINEL_URL` com `localhost` aceito no boot em produção (CR17):** o `deploy.md` o lista como obrigatório;
  recusa no boot só se o volume pedir.
- **Fora desta spec:** a `BullMqFilaNotificacoes` (agendamento/0006) tem o mesmo `lazyConnect` do CR1. Vira tarefa
  separada no eixo agendamento.

## Ajustes da validação (2026-10-12)

| Achado | Severidade | Ajuste |
|---|---|---|
| CR1 | alta | Fila sem `lazyConnect`; D1 e C8 reescritos |
| CR2 / G3 | alta / média | `throttle` em retentativa ⇒ `UnrecoverableError` + alerta (D1, C5, C6) |
| CR3 | média | Chave `aviso-conta:<tipo>:<tenantId>`, `userId` nas linhas do alerta (C6) |
| CR4 | média | `cadastroPendente.gate` e `desligamento.gate` nas tarefas; C8 e C11 reescritos |
| CR5 | média | Seed pula o demo com `NODE_ENV=production` (D4, C13, T6) |
| G1 / CR10 | média / baixa | Ordem limpar → cortar → `pareceEndereco` sobre o final (D5, C14) |
| G2 | média | `enviar` relança `new Error(semDestino(e, destino))` sem `cause` (D1) |
| CR11, CR13, CR15 | baixa | `addressparser`; rollback com `obliterate` no `deploy.md`; lista explícita de testes na T3/T4 |
| CR6–CR9, CR12, CR14, CR16, CR17, G4–G6 | baixa | Riscos aceitos R-6 a R-14 |
