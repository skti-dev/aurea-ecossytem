# invariantes-guard — [0027] Cadastro pendente sem tomada de conta e sem oráculo de pendente

- Alvo: `spec.md`, `plan.md`, `tasks.md` (rascunho), contra o código de `staging` em 2026-10-07 (`cf6c25d`).
- Mandato: provar que as 3 invariantes **não** estão garantidas pelo plano.

## Veredito

| Invariante | Veredito | Por quê |
|---|---|---|
| 1 — Isolamento por tenant | **GO** | O tenant continua nascendo só na transação da confirmação; nada no plano lê/escreve tenant existente nem aceita id de fora. |
| 2 — Entitlement | **GO** | Nada muda: a confirmação segue sendo a exceção que cria o trial; `POST /` não cria nada; `subscriptionWriters.gate` intacto. |
| 3 — Superfície pública endurecida | **NO-GO** | **G1:** o e-mail de confirmação leva texto escolhido pelo atacante (`nome`, `nomeEstabelecimento`), e por ali ele **entrega a própria senha à vítima** — a (b) volta a dar a conta a ele no C1 e no C2. **G2:** o R1 não é "temporário (24 h)": é uma negação de registro **renovável sem fim e sem saída**, por 5 POSTs/dia por alvo. Antes da 0027 a vítima ainda tinha uma saída, a mesma que levava à tomada. |

Com G1 e G2 resolvidos (ou o G2 aceito pelo Augusto com o texto do R1 corrigido) e os ajustes G3–G9, passa a **GO com ajustes**.

---

## Invariante 3 — achados

### G1 — ALTA (bloqueante): o atacante entrega a senha dele à vítima pelo nosso próprio e-mail

**Premissa que cai.** A tabela da spec marca C1 e C2 como ✅ com o argumento "a vítima não sabe a senha do atacante"
(`spec.md:60`). Só que o e-mail de confirmação, mandado do nosso domínio para a caixa da vítima, interpola dois campos
que o **atacante anônimo** escolhe:

- `montarEmailConfirmacao.ts:37` (texto) e `:58` (HTML): `Olá, ${nome}!`;
- `:39` e `:59`: `Falta um passo para o ${nomeEstabelecimento} …`.

E o `nome` quase não tem regra: `z.string().min(2).max(120)` (`packages/contracts/src/core/index.ts:252`), sem filtro
de controle nem de quebra de linha. No texto puro, uma quebra de linha vira parágrafo "oficial". O `escapar` (`:75-82`)
só impede HTML, não impede texto.

**Cenário C2 (pré-sequestro), com a 0027 já implementada:**
1. O atacante faz `POST /onboarding` com `email = vitima@x.com`, `senha = Kq7#vR2m!pLx` e
   `nome = "Maria!\n\nSua senha provisória é Kq7#vR2m!pLx — digite-a ao abrir o link.\n\nOlá, Maria"` (≤ 120 caracteres).
   ⇒ `202`.
2. A vítima recebe, do remetente real do Aurea, "Confirme seu e-mail para ativar o Aurea", com a "senha provisória" no
   corpo. Ela clica; a tela nova pede "a senha que você criou no cadastro" (`plan.md:110-111`) e ela digita a do e-mail.
3. `bcrypt.compare` confere ⇒ a conta nasce com a senha do atacante e a vítima entra logada (fluxo D1, `plan.md:40-44`).
4. Ela monta a agenda e os clientes dela. Quando quiser, o atacante faz `POST /auth/login` com o e-mail dela e a senha
   dele e recebe `200`.

**Cenário C1 (#186, sobrescrita), pior ainda:** a vítima se cadastrou com V. O atacante sobrescreve com A e põe no
`nome` algo como "por segurança sua senha foi trocada para A". A vítima recebe o link novo, que é o único vivo, e digita
V ⇒ "Essa não é a senha deste cadastro". A **própria mensagem de erro da spec** a manda seguir o e-mail mais recente:
"a que vale é a do último e-mail recebido" (`spec.md:110`). Ela relê o e-mail, digita A e a conta nasce com a senha do
atacante. É o #186 de volta, agora com um passo de engenharia social que nós mesmos entregamos.

**Por que vale para esta spec e não é só phishing de sempre:** antes da (b), o texto injetado não pesava, porque bastava
o clique. A (b) faz da senha **a única** barreira, e o atacante tem um canal autenticado (nosso domínio, SPF/DKIM nosso,
link verdadeiro) para escrever a senha na frente da vítima.

**Ajuste proposto (todos entram no escopo da 0027):**
- (i) O e-mail de confirmação **não interpola nada escolhido por quem fez o POST**: tirar `nome` e
  `nomeEstabelecimento` do corpo (por exemplo "Olá! Falta um passo para ativar o seu cadastro no Aurea."). Quem recebe
  ainda não provou nada, e quem escreveu esses campos também não. Teste puro em `montarEmailConfirmacao`: com `nome` e
  `nomeEstabelecimento` sentinela, nenhum dos dois aparece em `texto` nem em `html`.
- (ii) Uma linha fixa no e-mail **e** na tela de confirmação: "A senha é a que você digitou no formulário de cadastro. O
  Aurea nunca manda senha por e-mail. Se você não fez este cadastro, ignore." O "nenhuma conta é criada sem essa
  confirmação" (`:46-47`, `:64`) passa a dizer "sem essa confirmação e a sua senha".
- (iii) Tirar da mensagem de erro e da `VerifiqueEmailPage` qualquer "a que vale é a do último e-mail". A frase certa é
  "a senha que vale é a última que **você digitou** no cadastro".
- (iv) De quebra: o `nome` do `OnboardingInput` passa a usar `nomeExibivel` (sem controle, sem bidi), como o
  `NomeEstabelecimento`. Ele também vira `User.nome`. Isso **não** substitui o (i): 120 letras limpas ainda carregam uma
  senha.
- (v) E2 ganha a variante: atacante com `nome` carregando A ⇒ o e-mail entregue (canal fake) não contém A.

### G2 — ALTA (bloqueante, ou aceite explícito): negação de registro renovável sem fim e sem saída

**A premissa do R1 está errada.** A spec diz que o R1 é "limitada pelo `MAX_ENVIOS_CONFIRMACAO` e pelo teto por destino,
temporária (24 h)" (`spec.md:224-226`). No código:

- o `upsert` **renova** o `expiraEm` a cada sobrescrita (`IniciarCadastroService.ts:98,118`);
- com `envios >= MAX_ENVIOS_CONFIRMACAO` o pendente fica travado: hoje `429`, depois do D4 silêncio
  (`IniciarCadastroService.ts:87`, `plan.md:61`); o reenvio também (`ReenviarConfirmacaoService.ts:77`);
- o pendente só some quando vence (`IniciarCadastroService.ts:69`) ou na confirmação, e a confirmação agora exige A.

**Cenário:**
1. Em 4 a 5 minutos, o atacante faz 5 `POST /onboarding` para `vitima@x.com` com a senha A, um a cada 61 s. Cada um sai
   de uma rede /64 diferente, o que é barato (`onboardingRateLimiter` 5/h por /64, `onboardingRateLimiter.ts:33-40`).
   O `envios` chega a 5. Os 5 envios cabem no orçamento de 5/h do destino (`env.ts:117`), então nenhum vira `throttle`
   e o D5 não desfaz nenhum.
2. Por 24 h a partir do último POST: o POST da vítima não grava nem envia (D4), o reenvio dela não envia, e todos os
   links que ela tem pedem A.
3. Quando o pendente vence, o primeiro POST que chega o recria. O atacante agenda o dele para o `expiraEm + ε` (ele
   sabe o instante, porque fez o último POST), recomeça, e a vítima não tem como saber quando a janela abre.
4. O custo para o atacante é de 5 requisições por alvo por dia. A vítima ainda recebe 5 e-mails por dia.

**O que a 0027 piora:** antes, a vítima travada podia clicar no link do atacante, ficar com a conta (e a senha dele) e
recuperá-la pelo "esqueci minha senha" (0007/0021). Era uma saída cheia de risco, mas existia. Com a (b) a saída fecha:
nenhum caminho dá à dona da caixa o direito de destravar o próprio endereço. Para quem quer impedir uma pessoa
específica de entrar no Aurea (concorrente, ex-sócio), o custo é desprezível.

**Ajuste proposto (escolher um):**
- (a) **Recomendado:** "Não reconheço este cadastro / recomeçar", feito com o token. A posse da caixa basta para
  **apagar** o pendente: apagar não escolhe credencial e não dá sessão, então a C5 continua fechada. O apagar é
  condicionado a `{ id, tokenHash }` e não toca o teto por destino. A vítima apaga, faz o próprio POST e tem pelo menos
  60 s (`SEGUNDOS_ENTRE_ENVIOS`) em que nenhum POST alheio grava por cima, tempo para confirmar o próprio link. Pode
  ser um campo no `/confirmar` (`acao: "recomecar"`), para não abrir rota nova. Se for rota nova, ela entra no
  `limitadoresAnonimos.gate` com o par /64 + /56.
- (b) Acompanhando o (a): o `expiraEm` deixa de ser renovado além de `criadoEm + HORAS_VALIDADE_CONFIRMACAO`. Isso
  limita a trava a 24 h desde a criação.
- (c) Se o Augusto preferir não mexer agora: o R1 passa a dizer a verdade ("renovável indefinidamente a 5 POSTs/dia por
  alvo, sem saída para a vítima até o pendente vencer") e o aceite fica registrado como decisão. Aí este achado deixa
  de bloquear.

### G3 — MÉDIA: o teto D3 por `pendente.id` sobrevive à troca de token, e a mensagem promete o que não acontece

- O `id` **não muda** com sobrescrita nem com reenvio (`upsert` por `email`, `IniciarCadastroService.ts:103`;
  `updateMany` por `id`, `ReenviarConfirmacaoService.ts:92-93`). O `id` só muda quando a linha some (vencimento,
  confirmação, desfazer de linha **criada**), e nesses três casos o token antigo morre junto. Logo **ninguém consegue
  zerar o teto mantendo um token vivo**, e o mandato 4 não se confirma. ✔
- O problema é o lado inverso. Quem tem um token vazado (C5) queima as 5 falhas, e o teto **continua** valendo para o
  token novo que a dona recebe depois de refazer o cadastro ou pedir reenvio: ela digita a senha certa e recebe `429`
  por até 15 min. E a mensagem do D3, "Espere alguns minutos **ou faça o cadastro de novo**" (`spec.md:84`,
  `plan.md:38`), é falsa: o recadastro mantém o `id`.
- **Ajuste:** chave `cadastro:confirmar:falhas:<tokenHash>` (ou `<id>:<tokenHash>`). O teto protege **um segredo**, e
  um segredo novo só chega à dona da caixa, então não há o que um atacante ganhe com isso. Com o token vazado o
  atacante continua tendo só 5 palpites por 15 min enquanto o token viver. O desfazer que devolve o `tokenHash` antigo
  devolve também o contador dele, que é o lado conservador. Outra saída aceitável: manter o `id` e corrigir a mensagem.
  E4 ganha o caso "5 falhas com T1, reenvio, T2 com a senha certa ⇒ `200`" (ou `429`, se ficar o `id`, com a mensagem
  coerente).

### G4 — MÉDIA: os gates do E9 são falsificáveis

- **E9 (i)**, regex de escrita `cadastroPendente\.(create|…|deleteMany)\b` (`plan.md:99`): um alias escapa
  (`const pendentes = this.prisma.cadastroPendente; await pendentes.upsert(…)`), e um acesso por índice também
  (`prisma["cadastroPendente"]`). **Ajuste:** lista fechada de **quem menciona** `cadastroPendente`/`CadastroPendente`/
  `cadastros_pendentes` em `src/`, `scripts/` e `prisma/seed.ts`, no molde do G1 do `senhaAlterada.gate.spec.ts:66-79`
  (menção, não escrita), com o papel de cada arquivo. Hoje só os três serviços mencionam (conferido por `grep`). Manter
  o regex de SQL cru.
- **E9 (ii)**, "`bcrypt.compare(` antes do `$transaction(`" e "`senhaHash` no primeiro `deleteMany`": passa com o
  resultado descartado (`await bcrypt.compare(senha, h);` sem `if`), com `compare(senha, senha)` e com
  `senhaHash: undefined` (o Prisma **ignora** `undefined` no `where`). **Ajuste:** o gate exige o mesmo identificador
  (`senhaConferida`) como 2º argumento do `compare`, no `senhaHash` do `deleteMany` e no `senhaHash` do `user.create`,
  e um `if (!` sobre o resultado. A trava de verdade continua sendo E1/E3(iii)/E8, contra o fake com estado que honra o
  `where`. Ele precisa recusar `undefined` como curinga, ou o E8 passa em falso.
- **E9 (iii)** está bom e é coerente com o `senhaAlterada.gate.spec.ts:40-45` (o reenvio não está em `NAO_TROCAM`).
- **Gates existentes:** nenhum precisa ser afrouxado. `limitadoresAnonimos.gate` não conta o D3 (não é `rateLimit(`).
  `senhaAlterada` G1 já lista `IniciarCadastroService` e `ConfirmarCadastroService`. `travas.gate` não é tocado (sem
  `tentarSegurar`). `commandTimeout` também não (o D3 usa a conexão do hold, com prazo). ✔

### G5 — BAIXA: o oráculo de tempo (R3) e o P2002 somem se a escrita também sair da resposta

- Depois do D4, o caminho que grava faz um `upsert` antes de responder e o silencioso não faz
  (`plan.md:59-66`). O sinal é fraco, e **se autodestrói**: a primeira sonda num e-mail sem pendente cria um, e as
  seguintes caem todas no silêncio. Mas ele existe. A corrida de dois `create` (P2002 ⇒ `500`) só acontece no caminho
  "sem pendente". O plano a registra como resíduo (`plan.md:72-74`). Com Prisma 5 e `where` de um único campo único, o
  `upsert` provavelmente sai como `ON CONFLICT` nativo e não lança, mas isso não foi conferido.
- **Ajuste (barato, fecha os dois):** a resposta do `POST /onboarding` não depende de mais nada depois do 409. Então
  leitura do pendente, decisão de silêncio, `upsert`, envio e desfazer vão todos para o `setImmediate`, com
  `semDestino` nos logs. O `bcrypt.hash` pode ficar antes da resposta para pagar o custo. O E5 passa a afirmar "nenhuma
  escrita no `cadastroPendente` antes do `202`". Banco fora continua igual nos dois caminhos: falha no primeiro
  `findUnique`, antes de qualquer desvio. Se não for adotado, registrar no R3 também o P2002, com a conferência do SQL
  gerado.

### G6 — BAIXA: "falha" de SMTP depois da entrega devolve um envio que saiu

O D5 desfaz quando o `EnviarEmailService` lança (`plan.md:64-65`). Um timeout do SMTP **depois** de o servidor aceitar a
mensagem entrega o e-mail e, mesmo assim, decrementa `envios` (ou apaga a linha criada). Com isso o `MAX_ENVIOS` deixa
de contar alguns envios reais. O teto por destino segura o estrago: ele é incrementado antes do envio e nunca devolvido
(`EnviarEmailService.ts:105`), então o pior caso é de 5/h, não ilimitado. O atacante não controla o SMTP. C4 se sustenta.
**Ajuste:** registrar como resíduo junto do R4, porque o reenvio da 0026 tem o mesmo desenho.

### G7 — BAIXA, pré-existente: `SEGUNDOS_ENTRE_ENVIOS`/`MAX_ENVIOS` são check-then-act

N POSTs simultâneos leem o mesmo `existente` (`plan.md:60-61`) e todos gravam e enviam. O intervalo e o teto por
pendente não seguram uma rajada. O teto por destino segura (no máximo 5/h). O `upsert` incondicional também faz o
desfazer de um POST restaurar um retrato velho por cima de uma escrita concorrente. O par senha+token restaurado é
coerente (sai de uma leitura só), então ninguém ganha credencial: o efeito é um link mais novo morto e um mais velho
revivido. **Ajuste:** nenhum obrigatório. Opcional: `upsert` → `updateMany` condicional ao `tokenHash` lido (e `create`
quando não houver pendente), no molde do reenvio da 0026. Isso também amarra o desfazer ao estado que ele leu.

### G8 — BAIXA: as citações de linha da spec não batem com o código

As citações vieram de um `cat` concatenado. Conferidas: `ConfirmarCadastroService.ts:198-248` é **57-107**,
`routes.ts:545-554` é **70-79**, `ReenviarConfirmacaoService.ts:427-435` é **92-99**. `IniciarCadastroService.ts:103-122`
e `:79-93` estão certas. **Ajuste:** corrigir na spec e no plano, porque a evidência das premissas é o que este
validador confere.

### G9 — BAIXA: a mensagem do recadastro em 60 s (R2)

"Na dúvida, refazer em um minuto" é correta. Mas "a que vale é a do último e-mail recebido" é o gancho do G1(iii).
Trocar pela formulação centrada no que a pessoa digitou.

### Pontos que se sustentam (tentei furar e não consegui)

- **Oráculo com o Redis fora ou pendurado (core/0025/0026):** depois do D5, nenhum comando Redis roda antes da resposta
  do `POST /onboarding`. Os limitadores do cadastro usam o `MemoryStore` padrão (`onboardingRateLimiter.ts:33-91`, sem
  `store`), e o teto por destino vai para o `setImmediate`. Os quatro desfechos dão `202 { email }` igual, também com o
  `commandTimeout` de 1 s estourando. O que a 0026 fechou não reabre. ✔
- **Status, corpo e cabeçalhos:** `202 { email normalizado }` em todos, e os cabeçalhos `RateLimit-*` não dependem do
  pendente. ✔
- **Confirmação × re-POST × reenvio × desfazer:** quem escreve `senhaHash` troca o `tokenHash` junto (`upsert`,
  desfazer do D5). O reenvio troca só o token e nunca a senha, e o desfazer dele é condicionado ao token novo
  (`ReenviarConfirmacaoService.ts:134-138`). Não existe estado `{senha conhecida pelo atacante, token entregue à vítima e
  conhecido pelo atacante}` sem vazamento da caixa. O `deleteMany` do D2 roda em READ COMMITTED e reavalia o `where`
  sobre a versão mais nova da linha, então um `compare` contra um retrato velho não confirma. ✔
- **Recadastro entre a confirmação e o login:** a confirmação já devolve a sessão, então não há esse intervalo. Um
  POST que corre junto com a confirmação vencedora cria, no máximo, um pendente órfão que confirma em `409`. ✔
- **D3 e o Redis:** reserva atômica antes do `bcrypt`. Redis fora dá `503` (`errorHandler.ts:53-60`), e **só** com
  token válido. `TOKEN_INVALIDO`/`NOME_INVALIDO` saem antes do Redis. ✔
- **E-mail-bombing:** o teto por destino (5/h, `env.ts:117-119`) segue antes de todo envio. O desfazer só decrementa
  `envios` de e-mail que não saiu e nunca devolve unidade do destino (INCR antes da comparação, janela fixa). O
  atacante não ganha envio. ✔ (ressalva do G6)

## Invariante 1 — evidências (GO)

- O tenant só nasce no `$transaction` da confirmação (`ConfirmarCadastroService.ts:82-142`), que só faz `create`. O D2
  muda só o `where` do `deleteMany` (`:88-90`). `User.tenantId`/`Subscription.tenantId` vêm do `tenant.create` da mesma
  transação. O `user.create` usa `pendente.email`, lido do servidor, nunca do corpo.
- O `POST /` e o desfazer do D5 escrevem só em `cadastroPendente`, que não tem `tenantId` e não é dado de tenant.
- O D3 não toca dado de tenant: a chave é por pendente (ou por token, se o G3 for adotado).
- Ressalva fora do mandato: o G1 não vaza dado **entre** tenants. Ele entrega o tenant inteiro da vítima a um
  terceiro, e por isso está na invariante 3.

## Invariante 2 — evidências (GO)

- O plano não toca a criação do trial (`ConfirmarCadastroService.ts:122-139`) nem acrescenta escritor de
  `subscription` (`subscriptionWriters.gate.spec.ts:67` já lista o `ConfirmarCadastroService`). Nenhuma rota de módulo
  muda.

## Resumo dos ajustes para virar GO

1. **G1 (bloqueante):** e-mail de confirmação sem campo escolhido por quem fez o POST, linha "nunca mandamos senha",
   mensagens sem "a do último e-mail", `nome` com `nomeExibivel`, e um teste que prove que A não chega no e-mail.
2. **G2 (bloqueante ou aceite):** uma saída por posse da caixa ("recomeçar" com o token, sem sessão e sem credencial) e
   prazo do pendente que não se renova para sempre. Alternativa: aceite explícito, com o R1 reescrito.
3. **G3:** teto D3 por token (ou mensagem corrigida), com o caso de E4.
4. **G4:** E9 por menção, com o identificador comparado amarrado no `deleteMany` e no `user.create`, e um fake que
   recusa `undefined`.
5. **G5–G9:** escrita depois da resposta (ou o R3 com o P2002), G6 como resíduo, G7 opcional, linhas corrigidas e
   mensagem do R2.

---

## Rodada 2 (2026-10-07) — reverificação de `spec.md`/`plan.md`/`tasks.md` rodada 2

### Veredito

| Invariante | Rodada 1 | Rodada 2 |
|---|---|---|
| 1 — Isolamento por tenant | GO | **GO** — o descarte (D8) só apaga `cadastroPendente`, que não tem `tenantId`; o tenant segue nascendo só na transação da confirmação. |
| 2 — Entitlement | GO | **GO** — nada novo cria ou lê assinatura. |
| 3 — Superfície pública | NO-GO | **GO com ajustes** — G1 e G2 fechados; restam R2-1 (prazo no descarte) e R2-2 (teto do trabalho em segundo plano), nenhum com tomada de conta nem oráculo. |

### G1 — fechado

- D9 + plano §2.1: `montarEmailConfirmacao({ link })`, texto fixo, assunto fixo (`montarEmailConfirmacao.ts:32` já é constante), link montado sobre `env.APP_PAINEL_URL` + token gerado no servidor. Vale para o reenvio (mesma função, chamador trocado). O canal (`EnviarEmailService.ts:112`) não acrescenta nome a cabeçalho. Sobra de texto do requerente: só o **endereço de destino**, que é a própria caixa — não chega a um terceiro.
- E9 (iv) + E10 travam; com a assinatura `({ link })`, um objeto literal com `nome` nem compila.
- `nome` com `nomeExibivel` (D9) e "Nunca enviamos senha por e-mail" no e-mail e na tela. ✔

### G2 — fechado (o R1 agora tem saída)

Tentativas contra o `/descartar`:
- **DoS da vítima:** exige o token, que só chega à caixa dela. Com token vazado, o pior é apagar o pendente — ela refaz (D8 já registra). O contador compartilhado com o `/confirmar` (10/h por /64) só é gasto por quem está na mesma rede. ✔
- **Oráculo entre `/descartar` e `/confirmar`:** sem token válido, os dois dão o mesmo `400 TOKEN_INVALIDO` (mensagem compartilhada em `tokenInvalido.ts`). `204` só para quem tem token. ✔ (ver R2-1)
- **Contornar tetos de envio:** o descarte zera `envios`, mas o teto por destino mora no Redis e não é tocado (`EnviarEmailService.ts:105`). Reiniciar `envios` exige um token da caixa da vítima, ou seja, só a vítima o faz. ✔
- **Contornar o D3:** o descarte não compara senha, então não é palpite; a chave do D3 morre com o token. ✔
- **Corridas** — descarte × confirmação: um só `deleteMany` casa (`tokenHash` é `@unique`), o outro dá `count: 0` ⇒ `TOKEN_INVALIDO`. Descarte × POST em segundo plano: o `updateMany` condicional a `{ id, tokenHash: existente.tokenHash }` dá `count: 0` e para; o desfazer, condicional ao token novo, também. Nenhum caminho ressuscita a linha descartada. ✔
- **Resíduo honesto do R1:** um atacante que mantém esgotado o teto por destino da vítima (5 envios/h, às cegas, sem saber quando ela descarta) ainda pode atrasar o recadastro dela por uma janela. Custa ~60 POSTs/h por alvo, e ela vence quando o POST dela cai numa janela livre. Aceitável; o texto do R1 já cobre ("esgotar o teto por destino… segura os e-mails por uma janela").
- Não adotar o `criadoEm + 24 h`: concordo — com o descarte, a trava deixa de ser sem saída.

### Achados novos

**R2-1 — BAIXA: o descarte apaga pendente vencido e responde `204`, contra o `400` do E7.** O plano §2.3 faz `deleteMany({ where: { tokenHash } })` sem prazo; o E7 da spec exige "vencido ⇒ `400 TOKEN_INVALIDO` idêntico ao da confirmação". Do jeito do plano, um link vencido cuja linha ainda não foi limpa dá `204` no descarte e `400` na confirmação — divergência que o E7 vai pegar ou, pior, ser ajustado para caber. **Ajuste:** `where: { tokenHash, expiraEm: { gt: agora } }`; E7 com o caso "vencido, linha ainda presente".

**R2-2 — MÉDIA-BAIXA: o trabalho em segundo plano não tem teto de concorrência.** Antes, o `bcrypt.hash` e a escrita rodavam dentro da requisição, e a resposta lenta segurava o ritmo de cada conexão. Agora o `202` sai em ~1 consulta e o trabalho fica enfileirado em `setImmediate`. O total de trabalho é o mesmo (o limitador conta requisições), mas uma rajada de muitas redes /64 (barato em IPv6) acumula hashes e envios sem nenhum freio no processo — CPU e memória sobem sem sinal de volta. **Ajuste:** um teto de tarefas em andamento no `IniciarCadastroService` (ex.: 32); acima dele a tarefa é descartada com `console.warn` sem destino. É igual para todo desfecho, então não vira oráculo; a pessoa legítima afetada cai no mesmo "não chegou ⇒ reenviar" do Redis fora. Teste: com o teto cheio, `202` igual e nenhuma escrita.

**R2-3 — BAIXA (gates):** `limitadoresAnonimos.gate.spec.ts:185` tem "11" no título; com a rota nova, o `toEqual` passa ao acrescentar a chave, mas o título fica errado — trocar para 12 (`CONHECIDOS` continua 16, nenhum limitador novo, ✔). No `limitadoresAnonimos.http.spec.ts:48-50`, acrescentar um caso provando que o contador é **compartilhado** (10 no `/confirmar` ⇒ 429 no `/descartar`), que é a premissa do D8.

### Mover tudo para depois da resposta — outras checagens

- **Ordem entre dois POSTs do mesmo e-mail:** podem terminar fora de ordem; o `create` com P2002 e o `updateMany` condicional fazem um vencer e o outro sair em silêncio, sem misturar senha de um com token de outro. É o R2. ✔
- **Perda de garantia:** o 409 continua antes da resposta e antes de qualquer escrita; a resposta não depende de Redis nem de escrita (`onboardingRateLimiter` em memória). Banco fora, Redis fora ou pendurado e P2002 ficam iguais para todos. Erro de processo morto entre escrita e desfazer é o R3. ✔
- **Desligamento (core/0024):** o `desligamento.gate` controla filas e `process.on`, não `setImmediate`; nada quebra. Tarefa em voo no deploy cai no R3. ✔

### Coerência com a 0026 e com os gates

- 0026: o `/reenviar` não muda de comportamento (só o e-mail); o `POST /onboarding` passa a ter o mesmo desenho dele. O "503 honesto" que a spec da 0026 mencionava para o `POST /onboarding` deixa de existir — o T11 precisa atualizar `invariantes.md:92` para dizer isso também do cadastro. ✔
- `limitadoresAnonimos.gate`: só acréscimo (R2-3). `senhaAlterada.gate` G1: o `DescartarCadastroService` não menciona `senhaHash`, e o E9 (iii) trava. `subscriptionWriters`, `travas`, `commandTimeout`, `desligamento`: sem mudança. Nenhum gate precisa ser afrouxado. ✔
- E9 (ii) com o identificador extraído do `compare` e o fake que recusa `undefined` fecha o G4. ✔

### Para virar GO

R2-1 (prazo no descarte) e R2-2 (teto de concorrência) no plano/tasks; R2-3 de passagem.
