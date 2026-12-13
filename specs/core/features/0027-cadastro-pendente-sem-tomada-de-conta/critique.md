# Crítica adversarial — [0027] Cadastro pendente sem tomada de conta e sem oráculo de pendente

- Data: 2026-10-07 · Validador: `spec-critique` (leitura direta do código de `apps/api`, `apps/painel`,
  `packages/contracts`; o `agendar` não é tocado).
- Artefatos: `spec.md`, `plan.md`, `tasks.md` (rascunho).
- **Veredito: GO com ajustes** · confiança **média-alta**.

A escolha da (b) se sustenta: tentei montar uma conta nascendo com credencial do atacante e não consegui. O motivo
é estrutural. Todo escritor do pendente grava `senhaHash`, `nome`, `nomeEstabelecimento` e `tokenHash` **juntos**:
o `upsert` (`IniciarCadastroService.ts:103-122`) e o desfazer do D5, que devolve os campos juntos. O reenvio só troca
o token (`ReenviarConfirmacaoService.ts:92-100`). O token só existe em claro no e-mail. E a confirmação passa a exigir
a senha da mesma linha. Então quem confirma tem a caixa **e** digitou a senha gravada, e a senha da conta é sempre uma
que o dono da caixa conhece.

O #188 também fecha em status e corpo, com o Redis fora ou pendurado: o limitador do `/onboarding` é em memória
(`onboardingRateLimiter.ts:33-49`), e o único Redis do caminho é o teto por destino, que sai da resposta
(`EnviarEmailService.ts:105`).

Nenhuma invariante fica sem garantia e nenhuma premissa de **substância** é falsa, por isso não é NO-GO. Sobram três
problemas a corrigir antes de implementar:
- uma resposta 500 que só acontece no caminho que grava (A1);
- uma chave de teto que tranca quem segue a própria mensagem da tela (A2);
- a narrativa do R1/C3, que promete uma saída que não existe contra um atacante insistente ou no teto de envios (A3, A4).

---

## Premissas conferidas

| Premissa (spec/plan) | Evidência real | Resultado |
|---|---|---|
| Re-POST sobrescreve senha, nome, estabelecimento e token | `IniciarCadastroService.ts:103-122` | ✅ |
| Hoje os 429 do pendente são oráculo | `IniciarCadastroService.ts:76-94` | ✅ |
| Confirmação cria `User` com `pendente.senhaHash` e devolve cookie | `ConfirmarCadastroService.ts:101-107`; `routes.ts:70-79` | ✅ na substância, **❌ na citação** (spec e plan citam `ConfirmarCadastroService.ts:198-248`/`242-248` e `routes.ts:545-554`; os arquivos têm 194 e 96 linhas) — A7 |
| Reenvio só rotaciona o token | `ReenviarConfirmacaoService.ts:92-100` | ✅ na substância, **❌ na citação** (`:427-435`; o arquivo tem 140 linhas) — A7 |
| Só o `IniciarCadastro` escreve `senhaHash` no pendente | grep: escritores só em `IniciarCadastroService.ts:69,103`, `ReenviarConfirmacaoService.ts:92,135`, `ConfirmarCadastroService.ts:88` | ✅ |
| `ConfirmarCadastroInput` não é `strict` | `packages/contracts/src/core/cadastro.ts:45-47` | ✅ |
| `senha.ts` não importa `cadastro.ts` (sem ciclo) | `senha.ts` só importa `zod`; `SENHA_MAX` em `senha.ts:32` | ✅ — o "verificar" do plano §1 pode sair |
| `HoldStore.incrementarPorIp` + `devolver` | `HoldStore.ts:35,41` | ✅ |
| Redis fora ⇒ `503` | `RedisHoldStore.ts:90-97` (`rodar` → `RedisIndisponivel`), `errorHandler.ts:53-59` (`503 SERVICO_INDISPONIVEL`); pendurado ⇒ `commandTimeout` 1 s (`RedisHoldStore.ts:6,32`) ⇒ também `503` | ✅ (o docstring do `TrocarSenhaService.ts:110-111` ainda diz "500" — está desatualizado, não a spec) |
| Hoje `POST /onboarding` com o Redis fora dá `503` só no caminho que envia | `IniciarCadastroService.ts:130` (await) → `EnviarEmailService.ts:105` | ✅ |
| Painel não trata `AGUARDE_PARA_REENVIAR`/`LIMITE_DE_ENVIOS` | grep vazio em `apps/painel/src` | ✅ |
| Nenhuma branch aberta fora de `staging` | `git branch -a --no-merged staging` vazio | ✅ |
| Roadmap: AV termina no #189; AW/#190 livres | `roadmap.md:1487-1520` | ✅ |
| Infra de teste comporta E1/E4/E7 | `onboarding.http.spec.ts:19-43` (mock de módulo do Prisma, `HoldStoreMemoria`, canal fake, `esperarEnvio` `:105-107`); `vi.spyOn(bcrypt, "compare")` já usado em `trocaSenha.http.spec.ts:207`; login só lê `user.findUnique({ include: { tenant } })` e exige `tenant.status === "ativo"` (`AutenticarAssinanteService.ts:35-48`) | ✅ factível (ver N4) |

## Achados

### Bloqueantes

Nenhum.

### Ajustes

**A1 — Ainda sobra um `500` só no caminho que grava, e a spec promete `202` "em todo desfecho".**
O plano §2.3 (linhas 72-74) deixa o `upsert` propagar: um P2002 numa corrida de dois *creates*, ou um banco que falha
entre o `findUnique` e o `upsert`, viram `500`. Isso só acontece **sem** pendente, ou no caminho que grava. É a
partição do #188 voltando por outra porta, e contradiz a spec §"O #188" e o E5. Para ser justo: com Prisma 5
(`apps/api/package.json:36`) e um único `@unique` no `where`, o `upsert` tende a sair como `INSERT … ON CONFLICT`
nativo, e aí o P2002 da corrida nem acontece. Mas o plano não verificou isso, e a falha parcial do banco continua
possível.
*Ajuste:* envolver o `upsert` em `try/catch` como o reenvio já faz (`ReenviarConfirmacaoService.ts:91-104`):
`console.warn` com `semDestino` e `return { email }`, sem envio. Somar um caso ao E5: `upsert` rejeitando ⇒ `202 { email }`
igual. Tirar do plano a frase "continua propagando como hoje (500)".

**A2 — A chave do teto D3 por `pendente.id` tranca quem segue a própria saída que a tela oferece.**
O `upsert` mantém o `id` no recadastro (o `update` de `IniciarCadastroService.ts:113-121` não o troca). Então "Muitas
tentativas… ou faça o cadastro de novo" (spec, linhas 84-85) **não** zera o contador: depois de refazer, a pessoa
recebe `429` com a senha certa por até 15 min. Pior, no C5 quem tem o token vazado queima as 5 falhas e tranca o dono
legítimo, e a saída indicada (refazer) não destranca.
*Ajuste:* chavear por token: `cadastro:confirmar:falhas:<tokenHash>` (ou `<id>:<tokenHash>`). Isso não enfraquece o
C5: quem tem o token vazado não consegue obter outro, porque o reenvio e o recadastro mandam o token novo para a caixa.
E o recadastro mata o token vazado junto com o contador dele. O desfazer do D5 devolve o token antigo e, com ele, o
contador antigo, o que está certo. Atualizar o D3, o plano §2.1.3 e o E4, com um caso novo: 5 erradas ⇒ refaz ⇒ link
novo com a senha certa ⇒ `200`.

**A3 — O R1 não é "temporário (24 h)", e a frase "a sobrescrita dela vence a dele" (spec, linhas 81-82) é falsa contra
um atacante insistente.**
Cada `POST` incrementa `envios`. Quem escreve o 5º envio vence, porque daí em diante todo `POST` e todo reenvio ficam
em silêncio (D4; `ReenviarConfirmacaoService.ts:77`). O atacante automatiza a 61 s e garante o 5º. Ao vencer o pendente,
ele recomeça. O guard da própria 0006 já dizia "mantém **indefinidamente**" (`0006/invariantes-guard.md:148-150`).
Com a (b), isso deixa de dar conta a alguém, o que é um ganho real, mas a vítima fica sem cadastrar enquanto o atacante
quiser, e agora sem nem um `429` que explique.
*Ajuste (escolher um):*
- **(i) Recomendado: "Não reconhece este cadastro? Descartar".** Na tela de confirmação, com token válido, um
  `POST /onboarding/confirmar` com `descartar: true` (ou uma rota irmã) apaga o pendente por `{ id, tokenHash }`. Isso
  exige a posse da caixa e não exige a senha. A vítima usa o token que **o próprio atacante** fez chegar à caixa dela,
  zera `envios` e se cadastra na hora. Um token vazado só permite apagar (negação de serviço), nunca criar. A rota
  continua anônima e cabe no `confirmacaoRateLimiter`.
- **(ii) Mínimo:** corrigir o R1 para "renovável indefinidamente por quem insistir", tirar a frase da linha 81-82 e
  registrar no roadmap (seção AW) a saída (i) como item.

**A4 — Pessoa legítima presa e sem aviso: esqueceu a senha com `envios ≥ MAX_ENVIOS_CONFIRMACAO`.**
Quem clicou "reenviar" algumas vezes e esqueceu a senha segue o "Esqueceu a senha? Faça o cadastro de novo". O
recadastro cai no silêncio do D4: nada grava, nada chega, e a tela diz "verifique seu e-mail". Ela fica presa até o
pendente vencer (24 h depois da última escrita). Hoje o `LIMITE_DE_ENVIOS` ao menos diz o que houve
(`IniciarCadastroService.ts:87-93`). É o custo do #188, mas a spec não o lista. O R2 cobre só o caso dos 60 s.
*Ajuste:* incluir como **R5** e na seção "O que a pessoa legítima perde". A copy da tela de senha errada e a da
"verifique seu e-mail" devem dizer "se o e-mail novo não chegar em alguns minutos, tente de novo amanhã". O descartar
do A3 (i) também resolve este caso: ela tem o token, descarta e refaz.

**A5 — Desfazer da sobrescrita (D5 (ii)) sem o `id`.**
O `updateMany { email, tokenHash: novo }` age sobre a linha que **este** `POST` criou quando a linha `existente` sumiu
entre o `findUnique` e o `upsert`, por exemplo por uma confirmação concorrente. Nesse caso o `upsert` cai no `create`,
e o desfazer "restaura" ali o `tokenHash`/`senhaHash` do pendente que acabou de ser consumido: um token já usado volta a
casar com uma linha. Ninguém ganha conta (a confirmação esbarra no P2002 de e-mail ⇒ `409`), mas é um estado que não
deveria existir, e o gate E9 não o pega.
*Ajuste:* `updateMany { where: { id: existente.id, tokenHash: tokenHashNovo } }`, como o reenvio faz
(`ReenviarConfirmacaoService.ts:135-137`). Somar ao E6: "existente sumiu antes do upsert ⇒ o desfazer não restaura".
Opcional: quando há `existente`, trocar o `upsert` por um `updateMany` condicional ao `existente.tokenHash`, o mesmo
molde da rotação do reenvio. Assim dois `POST` simultâneos não se atropelam e o retrato do desfazer é exato (ver N6).

**A6 — Painel: o plano se contradiz no `useRef` e erra sobre o StrictMode.**
- O plano §3 manda guardar o token "sem `useState`, para não re-renderizar à toa", e o T7 exige "o token sai da URL
  antes de qualquer render do formulário". As duas coisas não convivem. O `useEffect` roda **depois** do primeiro render,
  então sem um estado de fase (`"lendo" | "formulario" | "erro"`) ou o formulário aparece no primeiro render, ou a tela
  nunca re-renderiza para mostrá-lo.
- "O segundo `useEffect` não acha token na URL" só vale para `window.location`. O `params` de `useSearchParams` não vê
  o `window.history.replaceState` (`ConfirmarCadastroPage.tsx:36-40`). Se a implementação misturar as duas fontes, a
  segunda montagem do StrictMode mostra "Link inválido" no dev.
*Ajuste:* estado de fase em `useState`, o token num `useRef` gravado só quando ainda estiver vazio, e o guard explícito
(o atual `jaTentou`, `:30-34`, pode ficar com esse papel). Também validar `max(SENHA_MAX)` no cliente: sem isso, uma
senha colada longa vira o genérico "Dados inválidos." (`errorHandler.ts:17-23`).

**A7 — Corrigir as citações quebradas.**
Na spec, linhas 25-26 e 156, e no plano §5: `ConfirmarCadastroService.ts:198-248`/`242-248` → `:101-107`
(transação `:82-142`); `routes.ts:545-554` → `:70-79`; `ReenviarConfirmacaoService.ts:427-435` → `:92-100`. A premissa
está certa, mas a evidência citada não existe, e o próximo leitor perde a âncora.

**A8 — Teste do painel e copy.**
- O T7 só pede typecheck/lint/build. O padrão da casa para mapear código de erro em campo é a função pura com spec
  (`apps/painel/src/lib/trocaSenha.ts` + `trocaSenha.spec.ts`). Criar um `lib/confirmacaoCadastro.ts` com o mapeamento
  `SENHA_CADASTRO_INCORRETA` → campo, `RATE_LIMITED` → toast, resto → tela de erro, e o spec dele. Isso é coerente com a
  memória "Rigor de testes".
- O e-mail (`montarEmailConfirmacao.ts`) não muda no plano. Ele deveria dizer "ao abrir, vamos pedir a senha que você
  criou", porque é ali que a pessoa decide em que aparelho abre (ver N3).
- A linha nova da "verifique seu e-mail", "O e-mail anterior continua valendo", precisa completar com "**com a senha que
  você usou naquele cadastro**". Sem isso ela contradiz o R2, porque quem refez em menos de 60 s com outra senha vai
  digitar a nova no link antigo.

**A9 — Janela do D3 curta para o caso que ela existe para cobrir (C5).**
5 falhas a cada 15 min, durante as 24 h do token, dão até ~480 palpites por token vazado. O `confirmacaoRateLimiter`
(10/h por /64, `onboardingRateLimiter.ts:56-72`) não segura quem roda várias redes.
*Ajuste:* janela = vida do token (`HORAS_VALIDADE_CONFIRMACAO`). Com a chave por token do A2, isso dá 5 palpites por
token **no total**. A pessoa legítima que esgota refaz o cadastro e ganha token e contador novos. Se a janela de 15 min
ficar, registrar o número na spec como decisão.

### Notas

- **N1 — Varredura: caminhos que faltam na tabela.** Conferi e nenhum abre credencial de terceiro, mas eles devem
  constar: (a) não existe troca de e-mail de `User`, porque o único `user.update` é o da redefinição
  (`RedefinirSenhaService.ts:150`), e o único `user.create` é a confirmação (`ConfirmarCadastroService.ts:101`); (b)
  `scripts/admin.ts` grava a senha do `platformAdmin`, outro modelo, por CLI; (c) `prisma/seed.ts` cria contas de demo,
  que não passam por pendente. Somar as três linhas.
- **N2 — Reuso de senha vazada.** O atacante que pré-cadastra com a senha que a vítima usa em outro serviço (dado de
  vazamento) vê a conta nascer com essa senha quando ela confirma. Não é vetor novo, porque ele entraria do mesmo jeito
  depois de um cadastro normal. Fica de fora; vale uma linha no R-list.
- **N3 — Outro aparelho.** "Vi no celular, confirmo no computador" (`cadastro.ts:17-20`) agora exige lembrar a senha.
  Quem deixou o gerenciador gerar a senha no aparelho 1 e abre o link no 2 não confirma ali. O C3 deveria mencionar
  isso. Sem campo de usuário, o `autoComplete="current-password"` também preenche pior; a tela não sabe o e-mail, e é
  certo que não saiba.
- **N4 — Testes.** (a) No E3 (ii), a ordem importa: S1 no link novo ⇒ `400 SENHA_CADASTRO_INCORRETA` **antes** de
  confirmar com S2. Depois da confirmação, S1 daria `TOKEN_INVALIDO`. (b) O fake com estado precisa aplicar
  `status: "ativo"` no `tenant.create`, senão o login do E2 dá `401` pelo motivo errado (`AutenticarAssinanteService.ts:44`).
  (c) O arquivo novo da tomada precisa do `esperarEnvio()` depois de cada `POST /onboarding`, já que o link só aparece
  no canal depois do `setImmediate`. (d) No E4 simultâneo, o `confirmacaoRateLimiter` corta em 10, o que ainda está
  acima de 5, então o teste segue válido.
- **N5 — Comando estourado no D3.** Com o Redis lento, o `incrementarPorIp` pode estourar o prazo e ser aplicado depois
  (`RedisHoldStore.ts:22-23`). A pessoa recebe `503` e ganha uma falha fantasma. É resíduo aceitável, e o A2/A9 o
  limita a um token.
- **N6 — Dois `POST` simultâneos do mesmo e-mail.** Os dois leem o mesmo `existente`. Se o envio do segundo for
  segurado, o desfazer restaura o retrato **anterior aos dois**, e o link do primeiro, que saiu, morre. Não dá conta a
  ninguém, porque o par token+senha restaurado é coerente. O A5 (opcional) fecha isso.
- **N7 — Ordem de deploy.** "Api nova com painel velho: a confirmação responde `400`" é, concretamente,
  `400 VALIDATION_ERROR "Dados inválidos."` na tela "Não deu para confirmar", com o botão "Fazer o cadastro de novo". O
  token não é consumido, então a pessoa pode reabrir o link depois do deploy do painel. Abas abertas com o bundle
  antigo também caem aqui. Painel antes continua sendo a ordem certa. Registrar o sintoma exato nas notas de deploy.
- **N8 — Gate E9.** A regex `cadastroPendente\.(…)` não pega `prisma["cadastroPendente"]` nem desestruturação. É
  aceitável, no mesmo nível dos outros gates de escritores. O `senhaAlterada.gate` continua verde: o desfazer novo fica
  no `IniciarCadastroService`, que já está em `NAO_TROCAM` (`senhaAlterada.gate.spec.ts:40-45`), e o filtro ignora
  `*.spec.*` (`:58`). Mas um helper extraído que cite `senhaHash` quebra o gate de propósito.
- **N9 — Docstring desatualizado fora do escopo.** `TrocarSenhaService.ts:110-111` diz "Redis fora ⇒ 500"; desde a
  0036 é `503`. Corrigir de passagem ou deixar.

## Dimensões

- **Produto.** Resolve o #186 (C1, C2, C5) e o #188. Os custos de experiência estão quase todos declarados; faltam o A4
  e o N3.
- **Direção cross-app.** `contracts` (T1) → `api` (T2-T6) → `painel` (T7-T8) está coerente, e a ordem de deploy está
  declarada (N7).
- **Invariante 1.** O tenant continua nascendo só na transação (`ConfirmarCadastroService.ts:82-142`), e nenhuma rota
  lê tenant existente. ✅
- **Invariante 2.** Inalterada; `subscription.create` só na confirmação. ✅
- **Invariante 3.** O teto novo (D3) existe, os limitadores ficam iguais e a validação de `senha` (`min(1).max(72)`) está
  na borda. O oráculo de pendente fecha em status, corpo e Redis. O A1 é a única fresta de resposta, e o A2/A9 calibram
  o teto. ✅ com ajustes.
- **Padrões.** O serviço segue o molde do `TrocarSenhaService` (reserva → compare → devolve) e do reenvio (envio pós-resposta
  + desfazer). PT-BR. No painel faltam a função pura e o spec (A8).
- **Tasks × plano.** Os E1-E11 estão cobertos por T1-T9. Faltam: o caso do A1 no E5, o caso do A5 no E6, o spec do
  painel (A8) e o e-mail (A8). O plano não contradiz a spec, salvo a frase do "500" (A1) e o `useRef` × T7 (A6).
- **Riscos e rollback.** Sem migration, então o rollback é reverter o código. Os pendentes vivos no deploy passam a
  exigir senha, o que é retroativo e desejado.

## Para virar GO

Aplicar A1, A2, A5, A6 e A7. Decidir o A3 (i) ou (ii), o A4 (R5 + copy) e o A9. A8 e as notas podem entrar na
implementação.
