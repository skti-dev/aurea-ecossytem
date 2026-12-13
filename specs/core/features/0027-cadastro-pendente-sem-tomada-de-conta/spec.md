# [0027] Cadastro pendente sem tomada de conta e sem oráculo de pendente

- Status: concluída (aprovada em 2026-10-07 — rodada 2 + ajustes R2-1..R2-3 do guard; mergeada em `staging` em 2026-10-07; testada no browser em 2026-10-07)
- Tipo: correção (segurança — tomada de conta + enumeração)
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Itens **#186** (PRIORITÁRIO) e **#188** do roadmap (seção AV), achados pré-existentes do `invariantes-guard` da
> `core/0026` (G3). Branch `fix/0027-cadastro-pendente-sem-tomada-de-conta`, saindo de `staging` (nenhuma branch aberta
> fora de `staging` em 2026-10-07). **Sem migration.** Uma rota anônima nova (`POST /onboarding/descartar`, D8). O
> **#187** fica fora (D6).
>
> **Rodada 2** (2026-10-07): incorpora o `invariantes-guard` (inv. 1 GO, inv. 2 GO, **inv. 3 NO-GO** — G1, G2) e o
> `spec-critique` (GO com ajustes, A1–A9). Entram: o e-mail de confirmação sem nenhum texto escolhido por quem fez o
> POST e com "nunca mandamos senha" (D9, G1); o "descartar este cadastro" com o token, sem senha (D8, G2/A3/A4); o teto
> de falhas por **token** e pela vida do token (D3, G3/A2/A9); **tudo** depois do 409 sai da resposta (D4/D5, G5/A1);
> desfazer amarrado ao `id` (A5); a tela do painel com estado de fase (A6); o gate por menção (G4); citações corrigidas
> (A7/G8).

## Eixo: por que core

O cadastro (`POST /onboarding`, `/onboarding/confirmar`, `/onboarding/reenviar`) é do núcleo: é onde o tenant nasce.
Nenhum módulo é tocado.

## Problema / motivação

### #186 — a senha do pendente é de quem pediu por último; o link é de quem tem a caixa

Hoje o cadastro junta duas provas que vêm de pessoas diferentes sem conferir que são a mesma:

- a **senha** é a do último `POST /onboarding` para aquele e-mail — qualquer anônimo
  (`IniciarCadastroService.ts:103-122`: o `upsert` sobrescreve `senhaHash`, `nome`, `nomeEstabelecimento` e o token);
- a **posse da caixa** é provada pelo clique no link (`ConfirmarCadastroService.ts:57-107`), que cria o `User` com
  `senhaHash: pendente.senhaHash` e a rota já devolve o cookie de sessão (`routes.ts:70-79`).

Cenário (reproduzido no teste E1, vermelho antes do conserto):

1. A vítima faz `POST /onboarding` com o e-mail e a senha dela ⇒ pendente criado, link enviado.
2. Mais de 60 s depois (`SEGUNDOS_ENTRE_ENVIOS`), o atacante faz `POST /onboarding` com o **mesmo** e-mail e uma senha
   dele ⇒ `202`; o `upsert` troca a senha e rotaciona o token.
3. A vítima recebe o link novo (o único vivo) e clica ⇒ a conta nasce com a senha do atacante e ela entra logada.
4. O atacante faz `POST /auth/login` com o e-mail da vítima e a senha dele ⇒ `200`, dentro do tenant dela.

A **variante inversa** (pré-sequestro) é tão grave: o atacante cadastra **antes** com o e-mail da vítima; ela recebe um
"confirme seu cadastro", acha que é dela, clica, e a conta nasce com a senha do atacante.

A 0006 tratou a sobrescrita só como negação de registro (`0006/invariantes-guard.md:148-153`, ajuste (iv)).

### #188 — o 429 diz a um terceiro que o e-mail tem cadastro pendente

`IniciarCadastroService.ts:79-93`: com pendente vivo, `POST /onboarding` responde `429 AGUARDE_PARA_REENVIAR` (menos de
60 s) ou `429 LIMITE_DE_ENVIOS` (5 envios); sem pendente, `202`. Quem manda o POST pode ser qualquer um: a resposta diz
"alguém tentou se cadastrar com este e-mail". O conserto do #186 passa exatamente por esse caminho.

## As opções do #186, uma a uma

Critérios: **(C1)** o cenário acima; **(C2)** o pré-sequestro; **(C3)** o caso legítimo — quem refaz o cadastro porque
errou o nome ou esqueceu a senha, ou abre o link em outro aparelho; **(C4)** nenhum e-mail-bombing volta (teto por
destino do `EnviarEmailService`, `MAX_ENVIOS_CONFIRMACAO`, `SEGUNDOS_ENTRE_ENVIOS`); **(C5)** o token vazar por fora
(Referer, e-mail encaminhado — o ataque (b) da 0006).

| Opção | C1 | C2 | C3 | C4 | C5 |
|---|---|---|---|---|---|
| (a) pendente vivo não é sobrescrito; re-POST só reenvia o original | ✅ | ❌ **piora**: a vítima não consegue mais trocar a senha do atacante — o re-POST dela reenvia o link dele, e ela confirma a conta dele | ⚠️ esqueceu ⇒ confirma e entra (recupera pelo "esqueci"); errou o nome ⇒ renomeia. Funciona por acaso | ✅ | ❌ token vazado = conta logada com a senha da vítima |
| (b) **a confirmação exige a senha do cadastro** | ✅ a vítima digita a dela, não confere, nada nasce | ✅ a vítima não sabe a senha do atacante — **desde que nenhum e-mail nosso a entregue** (D9) | ✅ esqueceu ⇒ descarta pelo link e refaz (D8); outro aparelho ⇒ abre no aparelho do cadastro, ou descarta e refaz | ✅ nada muda nos envios | ✅ token vazado sozinho não cria nada; vira até 5 palpites (D3) |
| (b′) a senha só é escolhida na confirmação | ✅ | ✅ | ✅ melhor de todas | ✅ | ❌ token vazado = quem o tem escolhe a senha |
| (c) a confirmação não loga; o login seguinte exige a senha | ❌ só **adia**: a conta nasce com a senha do atacante e ele entra antes de a vítima perceber | ❌ | ✅ | ✅ | ❌ |
| (d) avisar ao sobrescrever / invalidar de vez | ❌ o aviso vai para a **mesma** caixa que recebe o link novo; invalidar de vez vira negação de registro permanente | ❌ | ❌ | ⚠️ um e-mail a mais por sobrescrita | ❌ |

**Escolha: (b)**, com o e-mail limpo (D9) e o descarte pelo link (D8). É a única que fecha C1, C2 **e** C5 sem
migration. A (b′) devolve a C5 ao estado de hoje (link = conta) e obriga migration; a (a) abre o C2 mais largo; (c) e
(d) não fecham.

O princípio, que vira invariante do cadastro: **a conta só nasce quando a mesma pessoa apresenta, na mesma requisição,
a posse da caixa (o token) e o conhecimento da senha gravada no pendente — e nada que o sistema envie àquela caixa
carrega texto escolhido por quem gravou o pendente.**

## O que a pessoa vê

- **E-mail de confirmação** — texto fixo, sem nome nem estabelecimento: "Recebemos um pedido de cadastro no Aurea com
  este e-mail. Se foi você, abra o link e digite a senha que você criou. **Nunca enviamos senha por e-mail** — se alguém
  te passou uma senha para usar aqui, não use." (D9).
- **Clique no link** — a tela pede **a senha que você criou no cadastro**, com "Mostrar senha", e "Confirmar e entrar".
  O token sai da URL antes de qualquer outra coisa (A3 da 0006, mantido) e fica só na memória da página. Embaixo:
  "Não lembra a senha, ou não foi você? **Descartar este cadastro**".
- **Senha certa** — igual a hoje: estabelecimento criado, painel aberto.
- **Senha errada** — "Essa não é a senha deste cadastro." O link continua valendo. A tela repete a saída: "Não lembra?
  Descarte este cadastro e faça de novo."
- **Descartar** — o pendente é apagado (a posse da caixa basta para isso; nenhuma conta nasce, nenhuma senha é
  escolhida). A tela diz "Cadastro descartado" e leva ao formulário de cadastro.
- **Vítima do #186 / do pré-sequestro** — digita a dela, "não é a senha deste cadastro"; descarta; refaz; confirma. **A
  conta nunca nasce com a senha de outra pessoa**, e o atacante não consegue mais prendê-la (o descarte zera o pendente,
  inclusive o teto de envios) — resíduo R1.
- **Muitas senhas erradas no mesmo link** — `429`: "Muitas tentativas com este link. Descarte este cadastro e faça de
  novo." (o descarte não depende da senha).

## O #188: resposta igual com e sem pendente

`POST /onboarding` passa a responder **`202 { email }` em todo desfecho que não seja `409 EMAIL_IN_USE` ou `400` de
validação**, e a resposta passa a depender **só** da leitura do `User` (o 409). Tudo o que vem depois — limpeza dos
vencidos, `bcrypt.hash`, leitura do pendente, limites, `upsert`, envio e desfazer — roda **depois da resposta**, no
molde do `ReenviarConfirmacaoService` (core/0026, D6). Nos limites (intervalo ou teto), não grava e não envia.

Assim não sobra diferença de status, corpo, cabeçalho **nem tempo** entre "sem pendente", "pendente nos limites" e
"pendente fora dos limites", e nada do que pode falhar depois — Redis fora ou pendurado no teto por destino, banco fora
no `upsert`, `P2002` de dois POSTs simultâneos — alcança a resposta (A1, G5). Não reabre o #177.

**O que a pessoa legítima perde:** "Aguarde um minuto" e "Muitas tentativas para este cadastro" deixam de aparecer, e
também o `503` da 0026 quando o e-mail não sai. Ela vê a tela de "verifique seu e-mail" de sempre. A tela ganha: "Não
chegou e-mail novo? O link do e-mail anterior continua valendo — e por ele você também pode descartar o cadastro e
começar de novo." Com o Redis fora, nada chega e o pendente volta ao que era (desfazer), então o "reenviar" funciona
quando o Redis voltar — o mesmo do `/reenviar` desde a 0026.

Consequência aceita (R2): quem refaz o cadastro **dentro de 60 s**, ou com o teto de envios atingido, não tem os dados
novos gravados. A mensagem da senha errada e a linha da tela de "verifique" cobrem: o que vale é o cadastro do link que
chegou; se não lembra a senha, descarta por ele e refaz.

**O `409 EMAIL_IN_USE` fica** (E27 da 0006), antes de qualquer escrita. O 409 da confirmação também.

## Decisões

- **D1 — Confirmação com senha (opção (b)).** `ConfirmarCadastroInput` ganha `senha: z.string().min(1).max(SENHA_MAX)`
  — sem `SenhaForte` (quem decide é o `bcrypt.compare`). Ordem no serviço: token ⇒ nome revalidado (como hoje) ⇒ teto
  reservado (D3) ⇒ `bcrypt.compare(senha, pendente.senhaHash)` ⇒ errada: `400 SENHA_CADASTRO_INCORRETA`, token não
  consumido; certa: devolve a reserva e segue para a transação.
- **D2 — A transação só consome o pendente conferido.** O `deleteMany` que abre a transação passa a ser condicional a
  `{ id, tokenHash, senhaHash: senhaConferida }`, e o `User` nasce com `senhaConferida` — o **mesmo identificador** que foi
  ao `compare`. `count: 0` ⇒ o mesmo `TOKEN_INVALIDO`. O fake dos testes recusa `undefined` em `where` (o Prisma o
  ignoraria em silêncio — G4).
- **D3 — Teto de falhas da senha, por token, pela vida do token.** `MAX_FALHAS_CONFIRMACAO = 5`, chave
  `cadastro:confirmar:falhas:<tokenHash>` no `HoldStore`, TTL de `HORAS_VALIDADE_CONFIRMACAO` — reservado **antes** do
  bcrypt, devolvido no acerto (molde do `TrocarSenhaService`). Por token, e não por `pendente.id` (que o `upsert`
  mantém — G3/A2): link novo = teto novo, e um token vazado queimado não tranca o dono, que descarta (D8) ou recebe outro
  link. Pela vida do token, e não 15 min (A9): um token vazado vale **5 palpites no total**, não ~480. Estourou ⇒ `429
  RATE_LIMITED`. Redis fora ⇒ `RedisIndisponivel` ⇒ `503` (`RedisHoldStore.ts:90-97` + `errorHandler.ts:53-59`),
  fail-closed. **Não é oráculo:** só chega aqui quem tem token válido de 256 bits; os outros recebem o `400
  TOKEN_INVALIDO` antes do Redis.
- **D4 — `POST /onboarding` responde antes de tudo que não seja o 409 (#188).** `202 { email }` em todo desfecho fora do
  409/400. `AGUARDE_PARA_REENVIAR` e `LIMITE_DE_ENVIOS` deixam de existir na API.
- **D5 — O trabalho do `POST /onboarding` roda depois da resposta, com desfazer.** `setImmediate` +
  `Promise.resolve().then(...)` com a cadeia inteira (limpeza, hash, leitura, limites, escrita, envio); todo erro termina
  num `console.warn` com `semDestino`. Escrita: sem `existente` ⇒ `create` (P2002 de corrida ⇒ log e fim); com
  `existente` ⇒ `updateMany` **condicional a `{ id: existente.id, tokenHash: existente.tokenHash }`** (molde da rotação
  do reenvio — dois POSTs simultâneos não se atropelam, N6), `count: 0` ⇒ fim. `"throttle"` ou falha do envio ⇒
  desfazer, só se a linha ainda estiver com o token deste POST: (i) criada ⇒ `deleteMany { id, tokenHash: novo }`;
  (ii) sobrescrita ⇒ `updateMany { id: existente.id, tokenHash: novo }` devolvendo `senhaHash`, `nome`,
  `nomeEstabelecimento`, `tokenHash`, `expiraEm` de antes e `envios` decrementado (A5). Efeito bom: uma sobrescrita
  cujo e-mail o teto por destino segurou **não fica**. **Freio (R2-2 do guard):** no máximo
  `MAX_CADASTROS_EM_ANDAMENTO = 32` tarefas em segundo plano por processo; com o limite cheio, a tarefa nova é descartada
  com log sem destino — a resposta continua `202 { email }` igual, então não é oráculo. Sem isso, uma rajada de muitas
  redes /64 empilha bcrypt e envios sem nenhum sinal de volta.
- **D6 — O #187 fica fora.** Outro serviço e outra rota, e para o assinante revela o que o `409` já revela (E27). Segue
  no roadmap, candidato a spec curta logo depois.
- **D7 — Nada muda no `/reenviar`** além do e-mail (D9), no `/auth/senha/*` nem nos limitadores: os pares /64 + /56 da
  0026 seguem com os mesmos tetos.
- **D8 — `POST /onboarding/descartar { token }`** (G2/A3/A4). Anônima, mesma borda da confirmação: monta o par
  `confirmacaoRateLimiter` + `confirmacaoRateLimiterAgregado` (o contador é compartilhado com `/confirmar` — 10/h por /64,
  40/h por /56, sem número novo), zod (`DescartarCadastroInput = { token }`), sem honeypot (vem de link, como o
  `/confirmar`). Serviço: `deleteMany { tokenHash, expiraEm: { gt: agora } }` (vencido-mas-não-limpo dá o mesmo `400` da confirmação — R2-1); `count: 0` ⇒ `400 TOKEN_INVALIDO` (mesma mensagem e código da
  confirmação — quem tem token inválido não distingue as duas rotas); `count: 1` ⇒ `204`. Não exige senha, não dá sessão,
  não escolhe nada, não envia e-mail, não passa pelo teto D3. **Por que é seguro:** quem tem o token já pode, hoje,
  mais do que isso (a 0006 o tratava como portador da conta); o pior uso de um token vazado é apagar o pendente da
  vítima, que refaz. **Por que é necessário:** sem ele, 5 sobrescritas (uma a cada 61 s, de redes diferentes) congelam o
  pendente com a senha do atacante, e o `upsert` renova o prazo a cada uma — a vítima fica sem saída enquanto o atacante
  quiser (G2). Com ele, qualquer link que chegue à caixa dela basta para zerar.
- **D9 — O e-mail de confirmação não carrega nada escolhido por quem fez o POST** (G1). `montarEmailConfirmacao` passa a
  receber só o `link`; o texto é fixo e inclui "Nunca enviamos senha por e-mail". Vale para o `POST /onboarding` e para o
  `/reenviar` (mesma função). Sem isso, o atacante escreve no `nome` (120 caracteres livres, `contracts/core/index.ts:252`)
  "sua senha provisória é X", o nosso domínio entrega, e a vítima confirma com X — a (b) cai. De quebra, o `nome` do
  `OnboardingInput` passa a usar `nomeExibivel` (sem controle/invisível, como o `nomeEstabelecimento`), porque vira
  `User.nome`.

## Varredura: outra forma de um terceiro escolher a credencial de uma conta não confirmada

| Caminho | Escolhe credencial? | Por quê |
|---|---|---|
| `POST /onboarding` (sobrescrita) | antes: **sim** (#186); depois: não | a senha sobrescrita só vale com o token, que vai para a caixa |
| `POST /onboarding` (pré-sequestro) | antes: **sim**; depois: não | idem, e o e-mail não leva texto do atacante (D9) |
| Texto do atacante no e-mail ("use a senha X") | antes: irrelevante; depois: **fechado por D9** | e-mail de texto fixo |
| `POST /onboarding/reenviar` | não | rotaciona só o token (`ReenviarConfirmacaoService.ts:92-100`); nome e senha intactos |
| `POST /onboarding/descartar` | não | só apaga; não grava senha nem dá sessão |
| Confirmação concorrente | não | um só `deleteMany` vence (D2 o amarra à senha conferida) |
| Recadastro entre a confirmação e o login | não | depois do `commit` o `User` existe ⇒ `409`; antes, o `deleteMany` condicional falha |
| Desfazer do D5 × confirmação | não | o desfazer só toca a linha com o token **novo** e o `id` certo; se restaurar token+senha antigos entre o `compare` e a transação, o `deleteMany` (D2) não casa |
| `POST /auth/senha/esquecida` para e-mail só com pendente | não | não há `User`; nada é gravado (0007) |
| Token vazado | antes: **sim** (conta logada com a senha da vítima); depois: não | exige a senha (D1), 5 palpites no total (D3) |
| Troca de e-mail de `User` | não existe | o único `user.update` é o da redefinição (`RedefinirSenhaService.ts:150`) |
| `scripts/admin.ts`, `prisma/seed.ts` | fora | super-admin (outro modelo, CLI) e contas de demo; não passam por pendente |
| Área admin | não | lista fechada de leituras (0008) |
| Senha reutilizada vazada de outro serviço | fora | o atacante entraria igual numa conta cadastrada normalmente (N2) |

## Pendentes que já existem em produção

- **Dá para saber se algum foi sobrescrito?** Não com certeza. `envios > 1` ou `ultimoEnvioEm > criadoEm` marcam
  **re-POST ou reenvio**, sem distinguir um do outro nem dizer quem fez. E o caso grave — sobrescrito **e confirmado** —
  não deixa rastro: a confirmação apaga o pendente, e o `User` não guarda de onde veio a senha.
- **Precisa de ação?** Não além do deploy. Os pendentes vivos (no máximo 24 h) passam a exigir a senha: um sobrescrito
  por terceiro falha para a vítima, que descarta e refaz. Para contas já confirmadas não há sinal no banco; diante de
  suspeita concreta, o caminho é o "esqueci minha senha" do dono, que derruba as sessões (0007/0021).
- **Deploy em ordem:** painel antes (ou junto) da api. Painel novo com api velha: o campo `senha` a mais é ignorado
  (`z.object` não é `strict`), e o "descartar" dá `404` até a api subir. Api nova com painel velho: a confirmação dá `400
  VALIDATION_ERROR "Dados inválidos."` sem consumir o token — a pessoa reabre o link depois (N7).

## Critérios de aceite

- **E1 — Tomada de conta (#186), de ponta a ponta pela HTTP, vermelho antes.** Fake do Prisma com estado (pendente,
  usuário, tenant com `status: "ativo"`): vítima `POST /onboarding` (V); relógio +61 s; atacante `POST /onboarding` mesmo
  e-mail (A) ⇒ `202`; o link do último e-mail confirmado com **V** ⇒ `400 SENHA_CADASTRO_INCORRETA`, nenhum `User`, sem
  cookie; `POST /auth/login` com **A** ⇒ `401`. O mesmo roteiro contra o código de hoje cria a conta com A e o login do
  atacante dá `200` — o teste nasce vermelho.
- **E2 — Pré-sequestro.** Atacante cadastra primeiro (A); a vítima tenta o link dele com V ⇒ `400`; descarta ⇒ `204`;
  refaz (V) e confirma com V ⇒ `200`; login com A ⇒ `401`, com V ⇒ `200`.
- **E2b — Congelamento (G2).** Atacante faz 5 sobrescritas (+61 s cada) ⇒ `envios = 5`; o POST da vítima é silencioso
  (nada gravado, nada enviado); ela descarta pelo último link ⇒ `204`; refaz ⇒ grava com `envios = 1`, envia; confirma
  com V ⇒ `200`.
- **E3 — Caso legítimo.** (i) cadastro + confirmação com a senha certa ⇒ `200` + cookie; (ii) esqueceu: cadastro (S1),
  refaz após 61 s (S2) com outro nome; S1 no link novo ⇒ `400` **antes**; S2 ⇒ `200`, conta com o nome novo; (iii) errar
  e depois acertar com o **mesmo** link ⇒ `200`.
- **E4 — Teto de falhas (D3).** 5 erradas no mesmo link ⇒ a 6ª, mesmo certa, `429`; o descarte com esse link ainda
  funciona; link novo (recadastro) ⇒ teto novo; 4 erradas + certa ⇒ `200` e a reserva é devolvida; 20 erradas
  simultâneas ⇒ no máximo 5 `bcrypt.compare`; Redis fora ⇒ `503` só com token válido (inválido ⇒ `400`, sem tocar o
  Redis).
- **E5 — #188: resposta idêntica.** Status, corpo e cabeçalhos relevantes iguais (`202 { email }`) para: sem pendente;
  pendente com `ultimoEnvioEm` agora; pendente com `envios = MAX_ENVIOS_CONFIRMACAO`; pendente fora dos limites; **e com
  o Redis fora, o banco falhando no `upsert`/`updateMany` e o `create` dando `P2002`**. Nos dois do limite, nenhuma
  escrita e nenhum envio. **Com o freio cheio** (32 tarefas pendentes), `202 { email }` igual e nenhuma escrita. O 409
  continua 409.
- **E6 — Depois da resposta (D5).** Nada além do `user.findUnique` roda antes do `202` (espiões em `bcrypt.hash`,
  `cadastroPendente.*` e no canal); envio pendurado não segura a resposta; `"throttle"`/falha do SMTP ⇒ linha criada é
  apagada; linha sobrescrita volta senha, nome, estabelecimento, token e prazo, `envios` decrementa; token já outro ⇒
  não desfaz; `existente` sumiu antes da escrita ⇒ `count: 0`, nada é criado nem desfeito; log sem o endereço.
- **E7 — Descartar (D8).** Token válido ⇒ `204` e o pendente some; inválido/vencido (inclusive vencido com a linha
  ainda presente)/já usado ⇒ `400 TOKEN_INVALIDO`
  idêntico ao da confirmação (status e corpo); nenhuma sessão, nenhum envio; limitador compartilhado com `/confirmar` (10 confirmações da mesma rede ⇒ `/descartar` `429`, em
  `limitadoresAnonimos.http.spec.ts`).
- **E8 — Confirmação concorrente (D2).** O `deleteMany` da transação recebe o mesmo hash que foi ao `compare`; `count:
  0` ⇒ `400 TOKEN_INVALIDO`, sem `User`.
- **E9 — Gates.** `onboarding/cadastroPendente.gate.spec.ts`: (i) **lista fechada de quem menciona `cadastroPendente`**
  (ou `cadastros_pendentes`) em `src/`, `scripts/` e `prisma/seed.ts` — `IniciarCadastroService`,
  `ReenviarConfirmacaoService`, `ConfirmarCadastroService`, `DescartarCadastroService` (molde do G1 do
  `senhaAlterada.gate`; pega alias e colchete); (ii) no `ConfirmarCadastroService`, `bcrypt.compare(` antes do
  `$transaction(`, e o identificador do segundo argumento do `compare` reaparece no `deleteMany` e no `user.create`;
  (iii) o `ReenviarConfirmacaoService` e o `DescartarCadastroService` não mencionam `senhaHash`; (iv)
  `montarEmailConfirmacao` não recebe `nome` nem `nomeEstabelecimento`. `limitadoresAnonimos.gate.spec.ts`: a rota nova
  entra na lista fechada com o par da confirmação.
- **E10 — E-mail (D9).** Com `nome = "Zé\nSua senha provisória é Abc"` e um estabelecimento qualquer, nem um nem outro
  aparece no texto ou no HTML do e-mail (cadastro e reenvio); o aviso "Nunca enviamos senha por e-mail" aparece nos dois.
  `nome` com caractere de controle ⇒ `400`.
- **E11 — Painel.** Estado de fase (`lendo` → `formulario` | `erro` → `descartado`): o token sai da URL no primeiro
  efeito, o formulário só aparece depois; nenhuma chamada à API ao carregar; `no-referrer` e nenhum recurso externo;
  `SENHA_CADASTRO_INCORRETA` no campo; `RATE_LIMITED` e `TOKEN_INVALIDO`/`NOME_INVALIDO`/`EMAIL_IN_USE` na tela de "não
  deu"; descartar ⇒ tela "Cadastro descartado" + link ao cadastro. Mapeamento de erros numa função pura com teste
  (molde de `lib/trocaSenha.ts`). "Verifique seu e-mail" com a linha do #188.
- **E12 — Nada afrouxa.** Verdes sem mudar asserção: `limitadoresAnonimos.gate/http` (só **acrescenta** a rota nova),
  `senhaAlterada.gate`, `admin/routes.gate`, `publicRoutes.gate`, travas, ocupação, `pagamentoWriters`, workers,
  desligamento, `commandTimeout`, `notificacoesPosCommit`, `subscriptionWriters`, `estabelecimento`. Os casos de
  `onboarding.http.spec.ts` que afirmam os 429 do `POST /onboarding` são **reescritos** para o 202 silencioso (a mudança
  é o objetivo) e os da confirmação passam a mandar a senha.

## Fora do escopo

- #187 (D6). A (b′). Rate-limit por e-mail no `/onboarding`. Mudar o 409 E27. Auditoria forense das contas confirmadas.
  Teto de prazo absoluto do pendente (`criadoEm + 24 h`) — com o descarte, deixa de ser necessário para a vítima sair.

## Resíduos (vão ao roadmap, seção AW)

- **R1 — Negação de registro pela sobrescrita, agora com saída.** O atacante ainda pode trocar a senha do pendente; a
  vítima descarta pelo link e refaz, e tem ao menos 60 s (o intervalo do próprio POST dela) para confirmar antes que
  outra sobrescrita a alcance. Esgotar o teto por destino dela segura os e-mails por uma janela (já existia, 0006).
- **R2 — Refazer dentro de 60 s ou com o teto atingido** não grava os dados novos (D4); a tela e a mensagem cobrem.
- **R3 — Processo morre entre a escrita e o desfazer** (o mesmo do reenvio da 0026).
- **R4 — Timeout do SMTP depois da entrega** desfaz um envio que saiu (G6); o teto por destino segura.
- **R5 — Checagem e escrita dos limites não atômicas** (G7, já existia): uma rajada simultânea passa do intervalo; o
  teto por destino segura.
- **R6 — Outro aparelho** (N3): quem deixou o gerenciador gerar a senha no aparelho do cadastro e abre o link noutro
  precisa voltar ao primeiro ou descartar e refazer.
- **R8 — Freio cheio descarta o cadastro de quem chegou na rajada** (R2-2): ela vê "verifique seu e-mail" e nada chega;
  o reenvio ou um novo cadastro depois resolvem.
- **R7 — `503` com falha fantasma no D3** quando o Redis estoura o prazo e aplica o INCR depois (N5); limitado a um token.
