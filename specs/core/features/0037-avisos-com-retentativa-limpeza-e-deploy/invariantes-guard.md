# invariantes-guard — [0037] Avisos com retentativa, limpeza, deploy e remetente

- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta, contra o código de `apps/api/src` em `staging` (b4762f3) e
  `specs/system/invariantes.md`.
- Data: 2026-10-12.
- Regra do congelamento: achado abaixo de **média** vai para "Riscos aceitos" e não vira item de roadmap.

## Vereditos

| Invariante | Veredito | Motivo |
|-----------|----------|--------|
| 1. Isolamento por tenant | **GO** | Job só com ids gravados no servidor; o worker relê por `{ id, tenantId }` (e `role: "owner"`); a limpeza só apaga por prazo e não devolve nada |
| 2. Entitlement | **GO** | Nada novo serve recurso de módulo; a carve-out da 0004 não é tocada |
| 3. Superfície pública endurecida | **GO com ajustes** | G1 (média): a neutralização do nome no "De:" é contornável pelo corte em 60 caracteres |
| Transversal (dado pessoal) | **GO com ajustes** | G2 (média): o erro do canal leva o e-mail para o Redis (`failedReason`), para o log e para o alerta. G3 (média, confiabilidade): a última tentativa vira `throttle` e o aviso some sem alerta |

Nenhum NO-GO: não consegui montar um cenário que alcance dado de outro tenant ou recurso sem portão.

---

## 1. Isolamento por tenant — cenários tentados

**1a. Um job alcança usuário de outro tenant?** Não.
- O par vem do servidor nos dois chamadores: `TrocarSenhaService.ts:70-74` (`{ userId, tenantId }` da sessão,
  `findFirst` composto) e `RedefinirSenhaService.ts:56-65` (`tokenHash → linha → user`, com `user.tenantId` da linha).
  A requisição não tem campo que entre no job.
- `User.tenantId` é `String` obrigatório (`schema.prisma`, `model User`), então `user.tenantId` nunca chega vazio ao
  job.
- Plano A: `enviar` relê por `findFirst({ where: { id: userId, tenantId } })`. Mesmo um job forjado no Redis (exige
  acesso ao Redis, fora do modelo de ameaça) com par trocado não casa a linha e termina em `"ausente"`.

**1b. Aviso de status chega a quem não é dono do tenant-alvo?** Não.
- `execute` lê os donos por `{ tenantId, role: "owner" }` (hoje `AvisarStatusTenantService.ts:121-127`), e `enviar`
  relê por `{ id: userId, tenantId, role: "owner" }` (plano A, C4). Rebaixar o dono entre enfileirar e enviar resulta em
  `"ausente"`. O `tenantId` vem do path da alavanca do admin, que é a exceção já sancionada (`invariantes.md` §1,
  "alavanca do admin").

**1c. O destino muda entre enfileirar e enviar?** Hoje não há troca de e-mail de conta no código (procurei
`AlterarEmail`, `TrocarEmail`, `novoEmail` e `emailAlterado` em `apps/api/src`: nada). Então o "relê na hora do envio"
não abre desvio. Ver G5 para o dia em que existir.

**1d. A limpeza é uma varredura aceitável?** Sim.
- `deleteMany({ expiraEm: { lt: agora } })` nas duas tabelas, sem `select` e sem devolver linha. A saída é só a
  contagem agregada no log.
- `cadastros_pendentes` não tem `tenantId` (`schema.prisma`, `model CadastroPendente`). O tenant ainda não existe, e a
  oportunista de hoje já faz a mesma deleção sem tenant.
- `tokens_redefinicao_senha` tem `@@index([expiraEm])`. Uma linha vencida já é recusada pelo passo 2
  (`RedefinirSenhaService.ts:61`), então apagá-la não muda nenhum desfecho visível. A corrida com o consumo
  (`deleteMany` por `{ id, tokenHash }`, `:140-145`) só troca um `TOKEN_INVALIDO` por outro `TOKEN_INVALIDO`.
- A redação atual do §1 descreve as varreduras como "selecionam só `{ id, tenantId }` e relêem". A limpeza não lê.
  O T8 já prevê a entrada nova no §1, e ela deve dizer exatamente isto: apaga por prazo, não lê, não devolve, sem
  `tenantId` porque o pendente não tem tenant.

**1e. O nome no remetente vem do tenant certo?** Sim. `RenderizarNotificacaoService.ts:151-161` relê a reserva por
`{ id: reservaId, tenantId }` e o tenant por `id: tenantId`, com o `tenantId` do job da fila de notificações
(servidor). No reembolso, o destino vem do pagamento por `{ reservaId, tenantId }`. O `remetente` usa o mesmo
`tenant?.nome` que o assunto já usa.

## 2. Entitlement — cenários tentados

- **Nada novo serve recurso de módulo.** Fila de avisos e limpeza são do núcleo. Os avisos de conta funcionam com a
  assinatura vencida, como hoje (G3 do `senhaAlterada.gate`).
- **A carve-out da 0004 continua igual.** O plano não toca `ProcessarNotificacaoService` (portões e marca) e só muda o
  *conteúdo* do render (`remetente`). Um tenant vencido ou suspenso continua mandando ao consumidor só o que já
  mandava, agora com o próprio nome no "De:".
- **O código de acesso (agendamento/0023) fica fora**, e o plano C o lista em "não mexe". O #96 continua fechado por
  construção.

## 3. Superfície pública — cenários tentados

**3a. Oráculo de tempo ou de desfecho no passo 2 da redefinição?** Não há oráculo novo.
- Chegar ao `this.aviso.execute` exige portar o token de 256 bits. Não há enumeração a proteger (é o mesmo argumento
  do comentário em `RedefinirSenhaService.ts:85-87`).
- `execute()` continua `void` e destacado. Num microtask, a parte síncrona do `Queue.add` (serializar ids) custa menos
  que a parte síncrona do `EnviarEmailService` que roda hoje. A rota não está na lista do `posResposta.gate`
  (`posResposta.gate.spec.ts:28-41`), e não precisa estar.

**3b. Redis fora pendura a resposta?** Não. Com `maxRetriesPerRequest: null`, o `add` espera na fila offline do
ioredis, e ninguém o espera. O crescimento da fila offline não é amplificável por um anônimo: cada redefinição gasta
um token válido (teto 3 por conta), e a troca autenticada já falha fechada sem Redis (o teto de falhas em
`TrocarSenhaService` lança e responde 503). O `new Queue` com `lazyConnect` roda no `container.resolve`, antes do
`$transaction`. Se ele lançasse, seria um 500 *sem* a senha trocada, nunca depois do commit.

**3c. O nome no "De:" abre phishing ou injeção de cabeçalho?**
- **Injeção de cabeçalho:** não. `NomeEstabelecimento` recusa `\p{Cc}` (CR/LF), bidi e invisíveis na escrita
  (`texto.ts:36-37`, `estabelecimento.ts:16`). `limparTextoExibivel` limpa de novo na leitura (`texto.ts:47-49`). O
  nodemailer codifica `{ name, address }` (RFC 2047/aspas). O endereço é sempre o do `EMAIL_FROM`.
- **Nome com cara de endereço:** **contornável. Ver G1.**
- **"via Aurea" empurrado para fora da vista:** baixa. Ver G4.
- **Personificar a plataforma** ("Suporte Aurea via Aurea"): baixa. O nome do tenant já vai, sem filtro nenhum, no
  assunto (`RenderizarNotificacaoService.ts:181`) e no corpo dos mesmos e-mails. O "De:" não abre canal novo e, com
  G1 corrigido, é o campo mais filtrado dos três. Fica em "Riscos aceitos".

**3d. Retentativas multiplicam o e-mail-bombing?** Não. Cada tentativa que chega ao canal incrementa o contador por
destino *antes* do envio (`EnviarEmailService.ts:123-131`), e os avisos têm orçamentos próprios
(`ORCAMENTO_AVISO_SENHA` e `ORCAMENTO_AVISO_CONTA`, `:42-56`), separados do `email:core:` que o anônimo gasta com
pedidos de link. O teto da janela continua sendo o máximo que sai para um endereço, com ou sem retentativa. O que a
contagem por tentativa *causa* é o oposto: ela cala o aviso (G3).

**3e. Um atacante força avisos repetidos além do que já existia?** Não.
- **Senha alterada:** exige sessão + senha atual (com teto de falhas) ou um token de redefinição. É o mesmo gatilho de
  hoje, e o próprio comentário do orçamento já aceita a troca em laço até o teto (`EnviarEmailService.ts:96-99`).
- **Status:** só pela alavanca do admin, só com efeito real (P1), com `ORCAMENTO_AVISO_CONTA`.
- **Duplicata por reprocessamento** (R-1): ela também conta no teto e fica limitada por ele.

---

## Achados

### G1 — média — o corte em 60 caracteres desfaz o `pareceEndereco` no "De:" (invariante 3)

**Evidência.** O plano C checa o nome **cru** no renderizador (`nomeParaRemetente(n)`: `pareceEndereco(n)` ⇒
`undefined`) e só **depois**, em `montarRemetente`, aplica `limparTextoExibivel(nome).slice(0, 60).trim()`. O
`DOMINIO` (`RenderizarAvisoEstabelecimentoService.ts:49`) exige que o TLD não seja seguido de letra ou dígito, e o
`NomeEstabelecimento` aceita até 120 caracteres (`estabelecimento.ts:14`).

**Cenário (verificado no Node com a regex real):**
- Um lojista em trial cria a conta e se dá o nome `"Promocao exclusiva clientes acesse ja xxxxxxxxxpix-banco.com1 hoje"`
  (66 caracteres; passa no `nomeExibivel`).
- `pareceEndereco` no nome cru dá `false`, porque `.com1` não casa.
- O corte em 60 deixa `"…xxxxxxxxxpix-banco.com"`, e `pareceEndereco` no texto cortado daria `true`.
- Com o nome assim, o lojista faz reservas na própria página pública com e-mails de vítimas. Cada vítima recebe
  `"… pix-banco.com via Aurea" <nao-responda@aurea.app>`, com SPF/DKIM nossos. C14 ("nome com cara de endereço ⇒ só
  `<marca>`") fica falso.

Em defesa do plano, o assunto já leva o nome sem filtro. O "De:", porém, é a âncora que filtros e pessoas usam para
confiar no remetente, e a spec promete esse filtro.

**Ajuste proposto.** Centralizar num só lugar (no `montarRemetente`, ou no `nomeParaRemetente` recebendo o texto
final), nesta ordem: `limparTextoExibivel` → corte em 60 (sem partir par substituto: `Array.from(s).slice(0, 60)`) →
`trim` → `pareceEndereco` **no texto final**, e `true` ⇒ sem remetente. Testes no T1:
- o nome acima (endereço só aparece depois do corte);
- `"pix-banco.com1"` sem corte, que deve continuar como nome (falso negativo aceito, não é domínio);
- um emoji na posição 60.

### G2 — média — o erro do canal leva o e-mail do destinatário ao Redis, ao log e ao alerta (transversal: dado pessoal)

**Evidência.**
- O plano A manda o `enviar` **propagar** o erro do canal "para o worker re-tentar". A justificativa de que o worker
  não loga e-mail é: "Nem e-mail nem nome no log ou no alerta (o job não os tem)".
- O próprio projeto documenta o contrário: o nodemailer põe o destinatário na mensagem e em `rejected`/`response`, e o
  ioredis põe a chave `email:…:destino:<email>` em `err.command.args` (`shared/infra/email/semDestino.ts:1-9`). É por
  isso que hoje o `AvisarSenhaAlteradaService.ts:60` loga só `semDestino(e, email)`.
- O SES devolve o endereço na mensagem em casos comuns. Um exemplo é o sandbox: "The following identities failed the
  check…: <email>". Um 550 de SMTP também ecoa `<email>`.
- O BullMQ grava `err.message` em `failedReason` e o `stacktrace` no hash do job no Redis. Com `removeOnFail` de 24 h,
  o endereço fica no Redis.
- Se o `failed` do worker logar `err.message` (é o que o worker do agendamento faz em
  `modules/agendamento/services/notificacoes/worker.ts:38-40`) ou o puser nas `linhas` do alerta, o endereço chega ao
  log e ao e-mail de alerta.

Isso desmente D1 ("Nada pessoal fica no Redis"), C6 ("sem e-mail nem nome no alerta") e regride o D6a da core/0026.

**Ajuste proposto.**
- Em `enviar` (nos dois serviços), capturar o erro do `EnviarEmailService` e relançar
  `new Error(semDestino(e, destino))`, **sem** `cause`, para que só a mensagem sanitizada chegue ao BullMQ.
- O `failed` do worker e o alerta usam só `tipo`, `tenantId`, `attemptsMade` e essa mensagem.
- Teste no T3/T4: o canal lança um erro cuja mensagem contém o destino e tem `cause`; conferir que o erro que sai de
  `enviar` não contém o endereço e não tem `cause`.

### G3 — média — a última tentativa vira `throttle` e o aviso some sem alerta (confiabilidade; fora das 3 invariantes)

**Evidência.**
- `TENTATIVAS_AVISO = 6`, e `ORCAMENTO_AVISO_SENHA.limite` e `ORCAMENTO_AVISO_CONTA.limite` são
  `env.NOTIF_DESTINO_LIMITE` (`EnviarEmailService.ts:42-56`, 5 por padrão, conforme `schema.prisma`, comentário do
  `TokenRedefinicaoSenha`).
- O contador sobe **antes** do envio (`:126`), então cada tentativa que falha no canal gasta uma unidade.
- Com o SES fora, as tentativas 1 a 5 falham (contador 1 a 5) e a 6ª dá `n = 6 > 5`, ou seja, `"throttle"`.
- A spec manda o `throttle` terminar **sem lançar** (C5), então o job termina como concluído e o `failed` final não
  dispara. O C6 (alerta à operação) não acontece justamente no cenário que motivou o #146.
- Basta uma tentativa anterior bem-sucedida na janela para isso acontecer já na 5ª tentativa.

O R-3 descreve o efeito em avisos *seguintes*, mas não este, em que o próprio aviso se cala.

**Ajuste proposto (barato).** No processador, `throttle` com `job.attemptsMade > 0` (já houve falha de canal) conta
como desfecho final com alerta (`aviso-conta`, mesmo texto sem e-mail). Alternativa: tratar esse caso como erro para o
`failed` final. O `throttle` na 1ª tentativa continua silencioso (é o teto funcionando). Encaminhar ao
`spec-critique` se ele não o tiver.

### G4 — baixa — caracteres "letra em branco" escondem o "via Aurea" (invariante 3) → risco aceito

`U+3164` (Hangul Filler, categoria `Lo`) e similares passam no `nomeExibivel` (contam como letra) e não estão em
`PROIBIDOS` (`texto.ts:36-37`). Um nome `"Banco Seguro"` seguido de dezenas deles fica, depois do corte, com o
" via Aurea" fora da área visível da lista da caixa de entrada. O efeito é o mesmo do R-5, que já está aceito, e o
endereço continua sendo `nao-responda@aurea.app`. Se o G1 for implementado, custa uma linha remover
`\p{Default_Ignorable_Code_Point}` e os preenchedores Hangul e braille antes do corte, mas não é exigido.

### G5 — baixa — o destino é lido na hora do envio, não na hora do evento (invariante 1, futuro) → risco aceito

Hoje não há troca de e-mail de conta, e o desenho está correto. No dia em que houver, quem tomou a conta pode trocar a
senha e logo depois o e-mail, e o "sua senha foi alterada" (até ~15 min de retentativa, R-4) vai para o endereço novo,
o do atacante. Sugestão: uma linha no docstring do `AvisarSenhaAlteradaService` dizendo que o destino é o da linha
**no envio**, e que uma futura troca de e-mail precisa avisar o endereço antigo de forma síncrona com a troca ou levar
o destino no job. Não exige mudança agora.

### G6 — baixa — aviso de suspensão com categoria velha (fora das invariantes) → risco aceito

Numa sequência suspender (`termos`) → reativar → suspender (`pendencia`) dentro da janela de retentativa, o job da 1ª
suspensão encontra `status = "suspenso"` e não é descartado como `desatualizado`. O dono recebe as duas suspensões, uma
com a categoria antiga. A alavanca é só do admin e o caso é raro. Se quiser fechar: comparar também a categoria
gravada no tenant, se ela for persistida.

---

## Riscos aceitos propostos (abaixo de média)

- G4, G5, G6 acima.
- Personificação da marca no nome do tenant ("Suporte Aurea via Aurea"): o nome já vai sem filtro no assunto e no
  corpo dos mesmos e-mails, e o "De:" não abre canal novo.
- `chave: "aviso-conta"` fixa no `AlertarOperacaoService`: o dedupe de 24 h cala a 2ª falha de outro tenant no mesmo
  dia. O log `console.error` do worker continua registrando cada caso.

## Resumo

Isolamento **GO** e entitlement **GO**. Superfície **GO com ajustes** (G1). Transversais **GO com ajustes** (G2, G3).
Os três ajustes são locais (T1, T3/T4 e o worker do T2) e não mudam contrato, rota nem decisão de produto.
