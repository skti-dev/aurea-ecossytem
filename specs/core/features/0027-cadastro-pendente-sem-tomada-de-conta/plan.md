# Plano — [0027] Cadastro pendente sem tomada de conta e sem oráculo de pendente

- Spec: `spec.md` (rascunho, rodada 2). Branch `fix/0027-cadastro-pendente-sem-tomada-de-conta` a partir de `staging`.
- Ordem: contracts → api → painel. Sem migration, sem env nova. Uma rota anônima nova (`POST /onboarding/descartar`).

## 1. Contrato primeiro (`packages/contracts/src/core/`)

`cadastro.ts` (sem ciclo com `senha.ts` — conferido no critique):

```ts
import { SENHA_MAX } from "./senha.js";

/** Teto de falhas da senha na confirmação, por TOKEN, pela vida do token (0027, D3). */
export const MAX_FALHAS_CONFIRMACAO = 5;
/** A senha digitada não é a do cadastro pendente. `400`; o token NÃO é consumido. */
export const CODIGO_SENHA_CADASTRO_INCORRETA = "SENHA_CADASTRO_INCORRETA";

export const ConfirmarCadastroInput = z.object({
  token: z.string().min(20).max(200),
  /** Sem `SenhaForte`: quem decide é o bcrypt contra o hash gravado (D1). */
  senha: z.string().min(1).max(SENHA_MAX)
});

/** Descartar o pendente pelo link (D8): só o token — não há senha a provar nem nada a escolher. */
export const DescartarCadastroInput = z.object({ token: z.string().min(20).max(200) });
```

- `index.ts`: `OnboardingInput.nome` passa a `nomeExibivel(2, 120)` (D9; mesma faixa de hoje).
- Docstrings: cabeçalho de `cadastro.ts` (o princípio da spec), `MAX_ENVIOS_CONFIRMACAO`/`SEGUNDOS_ENTRE_ENVIOS` (limites
  silenciosos no `POST /onboarding`).
- `cadastro.spec.ts`: `ConfirmarCadastroInput` sem `senha` ⇒ falha; 73 caracteres ⇒ falha; `"a"` ⇒ passa;
  `DescartarCadastroInput` com token curto ⇒ falha; `OnboardingInput` com `nome` contendo `\n` ou U+202E ⇒ falha.

## 2. api

### 2.1 `emails/montarEmailConfirmacao.ts` (D9)

Assinatura `({ link })`. Texto fixo (texto e HTML): "Recebemos um pedido de cadastro no Aurea com este e-mail. Se foi
você, abra o link e digite a senha que você criou no cadastro." + link + validade + "**Nunca enviamos senha por
e-mail.** Se alguém te passou uma senha para usar aqui, não use — e descarte o cadastro pelo link." + "Se não foi você,
pode ignorar: nenhuma conta é criada sem a senha de quem fez o cadastro." Docstring: por que não há nome nem
estabelecimento (G1). Chamadores: `IniciarCadastroService` e `ReenviarConfirmacaoService`.

### 2.2 `ConfirmarCadastroService` (D1–D3)

`execute({ token, senha })`, injeta `@inject("HoldStore")`:
1. `findUnique({ tokenHash })`; ausente/vencido ⇒ `TOKEN_INVALIDO` (antes do Redis e do bcrypt).
2. nome revalidado (`NOME_INVALIDO`, como hoje).
3. `const chave = "cadastro:confirmar:falhas:" + tokenHash`; `incrementarPorIp(chave, HORAS_VALIDADE_CONFIRMACAO*3600e3)`;
   `> MAX_FALHAS_CONFIRMACAO` ⇒ `429 RATE_LIMITED` ("Muitas tentativas com este link. Descarte este cadastro e faça de
   novo."). Redis fora ⇒ propaga (503).
4. `const senhaConferida = pendente.senhaHash;` `bcrypt.compare(senha, senhaConferida)`; falso ⇒ `400
   SENHA_CADASTRO_INCORRETA` ("Essa não é a senha deste cadastro."), reserva fica.
5. acerto ⇒ `devolver(chave)` em `try/catch` + `console.warn` (sem destino).
6. transação: `deleteMany({ where: { id: pendente.id, tokenHash, senhaHash: senhaConferida } })` primeiro; `user.create`
   com `senhaHash: senhaConferida`.

Docstring: o princípio, por que não a (b′), D2 e D3 (por token, pela vida do token). De passagem, o N9
(`TrocarSenhaService.ts:110-111` "Redis fora ⇒ 500" → 503).

### 2.3 `DescartarCadastroService` (D8, novo)

`execute(token)`: `deleteMany({ where: { tokenHash: hashToken(token), expiraEm: { gt: new Date() } } })` (R2-1); `count === 0` ⇒ o mesmo
`AppError(TOKEN_INVALIDO, 400, "TOKEN_INVALIDO")` — exportar a constante da mensagem do `ConfirmarCadastroService` para
um `onboarding/tokenInvalido.ts` compartilhado, para as duas rotas não divergirem. Não apaga a chave do D3 (morre com
o token). Docstring: por que é seguro e por que é necessário (spec D8).

### 2.4 `routes.ts`

- `/confirmar`: `const { token: tokenConfirmacao, senha } = ConfirmarCadastroInput.parse(req.body)`.
- `/descartar` (novo): `confirmacaoRateLimiter, confirmacaoRateLimiterAgregado` na rota; `DescartarCadastroInput.parse`;
  `res.status(204).end()`.
- Comentários de exposição das quatro rotas e do cabeçalho (agora quatro rotas de escrita; nenhuma leitura).

### 2.5 `IniciarCadastroService` (D4, D5)

```
execute(entrada):
  emailNormalizado
  409 se User existe (inalterado; ÚNICA coisa antes da resposta)
  if (emAndamento >= MAX_CADASTROS_EM_ANDAMENTO) { console.warn("[cadastro:inicio] freio cheio"); return { email } }   // R2-2, contador de módulo
  emAndamento++  (decrementa no finally da cadeia)
  setImmediate(() => void Promise.resolve().then(() => this.processar(emailNormalizado, entrada))
                      .catch(e => console.warn("[cadastro:inicio] falha", semDestino(e, emailNormalizado))))
  return { email: emailNormalizado }

processar:
  agora; deleteMany vencidos
  senhaHash = bcrypt.hash
  existente = findUnique({ email }) com select completo
  if (existente && (intervalo || teto)) return            // silêncio (D4)
  token, tokenHashNovo, expiraEm
  if (!existente) { linha = create(...) } catch P2002 ⇒ return (log)
  else { count = updateMany({ where: { id, tokenHash: existente.tokenHash }, data: {..., envios: {increment:1}, ultimoEnvioEm: agora} }); if 0 return }
  resultado = await email.execute(destino, montarEmailConfirmacao({ link }))   // try/catch ⇒ desfazer
  if (resultado === "throttle") desfazer
desfazer: criada ⇒ deleteMany({ id: linha.id, tokenHash: tokenHashNovo });
          sobrescrita ⇒ updateMany({ where: { id: existente.id, tokenHash: tokenHashNovo }, data: { senhaHash, nome, nomeEstabelecimento, tokenHash, expiraEm de antes, envios: { decrement: 1 } } })
```

- O `upsert` sai (troca por `create` / `updateMany` condicional — A5/N6). O "retorna o pendente" do `create` dá o `id`
  para o desfazer.
- Docstring reescrito: o "429 honesto" sai com o porquê (#188); aviso "quem puser o `await` de volta reabre o oráculo —
  e o caminho feliz continua verde"; os testes que pegam (E5/E6). O controller não muda (já faz `res.status(202)`).
- O comentário do E27 (409) fica.

### 2.6 Testes api

- **`onboarding/cadastroPendente.tomada.http.spec.ts` (novo)** — fake do Prisma **com estado**: `cadastroPendente`
  (`findUnique` por `email`/`tokenHash`, `create` com `P2002` em `email`/`tokenHash` repetidos, `updateMany`/`deleteMany`
  por igualdade de **todos** os campos do `where`, `{ increment }`/`{ decrement }`, `lt` em `expiraEm`), `user`
  (`findUnique` com `include.tenant`, `create` com P2002 em `email`), `tenant.create` com `status: "ativo"`,
  `subscription.create`, `$transaction` sequencial. **Lança** se algum valor do `where` for `undefined` (G4). Relógio:
  `vi.useFakeTimers({ toFake: ["Date"] })` + `vi.setSystemTime` para os +61 s (o `setImmediate` segue real).
  `esperarEnvio()` depois de cada `POST /onboarding`. Casos E1, E2, E2b, E3 e um D5 de ponta a ponta (sobrescrita do
  atacante com o teto por destino estourado ⇒ o pendente volta à senha da vítima e o link antigo dela confirma com V).
  **Ordem:** escrever E1 primeiro e rodar contra o código atual, mandando `senha` (ignorada hoje) — tem de falhar com a
  conta criada e o login do atacante `200`. Saída em `notas-implementacao.md`.
- **`onboarding.http.spec.ts`** — os dois `429` viram E5; E5 completo (incluindo Redis fora, banco falhando, P2002);
  E6 (espiões: antes do `202` só `user.findUnique`); os casos que olham `upsert` passam a olhar `create`/`updateMany`;
  E4, E7, E8; casos da confirmação mandam `senha` (o `PENDENTE.senhaHash` vira um hash real de `CADASTRO.senha`, gerado
  no `beforeAll`). O "limpa vencidos" passa a esperar o `setImmediate`.
- **`emails/montarEmailConfirmacao.spec.ts`** (novo ou o existente, se houver) — E10.
- **`onboarding/cadastroPendente.gate.spec.ts` (novo)** — E9 (i)–(iv), forma do `senhaAlterada.gate.spec.ts` G1
  (`semComentarios`, `fontes`, caminhos com `/`), varrendo `src/`, `scripts/`, `prisma/seed.ts`. (ii) extrai o
  identificador do segundo argumento de `bcrypt.compare(…, X)` e exige `senhaHash: X` no `deleteMany` e no
  `user.create`, e o índice do `compare` < índice do `$transaction(`.
- **Freio (R2-2)** — em `onboarding.http.spec.ts`: com 32 tarefas penduradas (envio que nunca termina), o 33º POST dá
  `202 { email }` igual e nenhuma escrita; ao liberar, o contador volta. `reiniciarFreioParaTestes()` exportado.
- **`limitadoresAnonimos.gate.spec.ts`** — acrescentar `"post /onboarding/descartar": "confirmacaoRateLimiter"` na lista
  fechada (`:141`) e o que o gate exigir do agregado; título de `:185` de "11" para "12" rotas (R2-3); `limitadoresAnonimos.http.spec.ts` — a rota nova no laço das rotas
  reais e o caso do contador compartilhado (10 no `/confirmar` ⇒ `429` no `/descartar`). Só **acréscimo**.
- `senhaAlterada.gate.spec.ts` — `NAO_TROCAM` já lista os serviços do cadastro; o novo `DescartarCadastroService` não
  menciona `senhaHash`; nada muda.

## 3. painel

- `lib/api/onboarding.ts`: `confirmarCadastro(token, senha)`; `descartarCadastro(token)`.
- `lib/confirmarCadastro.ts` (novo) + `.spec.ts`: função pura `destinoDoErro(e) → "campo" | "toast" | "tela"` com a
  mensagem, molde de `lib/trocaSenha.ts` (`SENHA_CADASTRO_INCORRETA` ⇒ campo; `RATE_LIMITED` ⇒ tela com o botão de
  descartar em destaque; `TOKEN_INVALIDO`/`NOME_INVALIDO`/`EMAIL_IN_USE`/`VALIDATION_ERROR` ⇒ tela).
- `pages/ConfirmarCadastroPage.tsx`: `fase: "lendo" | "formulario" | "erro" | "descartado"` em `useState`, começando
  em `"lendo"` (render: "Abrindo seu link…"); o token num `useRef` (nunca em storage). O efeito: se o `useRef` já tem
  token, só `setFase("formulario")` (StrictMode — o `useSearchParams` não enxerga o `replaceState`, então a segunda
  montagem ainda leria o token; a guarda é o `useRef`, A6); senão lê `params.get("token")`, `replaceState`, guarda,
  e `setFase(token ? "formulario" : "erro")`. Formulário (react-hook-form, molde de `RedefinirSenhaPage`): "Senha que
  você criou no cadastro", `type` alternável, `autoComplete="current-password"`, `autoFocus`; "Confirmar e entrar"; link
  "Não lembra a senha, ou não foi você? Descartar este cadastro" ⇒ `descartarCadastro` ⇒ fase `"descartado"` ("Cadastro
  descartado. Você pode fazer o cadastro de novo." + botão para `/onboarding`). Mantém a `<meta name="referrer"
  content="no-referrer">` e nenhum recurso externo.
- `pages/VerifiqueEmailPage.tsx`: "Ao abrir o link, vamos pedir a senha que você acabou de criar." e "Não chegou e-mail
  novo? O link do e-mail anterior continua valendo — e por ele você também pode descartar o cadastro e começar de novo."
- Linguagem leiga; as telas de auth usam `aurea-*` (sem tenant) — manter o padrão do arquivo.

## 4. Verificação das invariantes

| Invariante | Como fica | Evidência |
|---|---|---|
| 1 — tenant | o tenant continua nascendo **só** na transação da confirmação; o descarte só apaga pendente (sem tenant); nenhuma rota lê/escreve tenant existente | `ConfirmarCadastroService` só faz `create`; E1/E2 |
| 2 — entitlement | inalterado: a confirmação segue sendo a exceção que **cria** o trial | `subscriptionWriters.gate` verde sem mudança |
| 3 — superfície | nenhum teto afrouxa (pares /64+/56, teto por destino, `MAX_ENVIOS`, `SEGUNDOS_ENTRE_ENVIOS`); teto **novo** de 5 falhas por token; rota nova com o par existente; resposta do `POST /onboarding` depende só do 409; e-mail sem texto do requerente | E4–E7, E9, E10; `limitadoresAnonimos.gate/http` só com acréscimo |

## 5. Verificação de premissas

| Premissa | Fonte | ✅/❌ |
|---|---|---|
| Re-POST sobrescreve `senhaHash` e rotaciona token | `IniciarCadastroService.ts:103-122` | ✅ |
| Confirmação cria `User` com `pendente.senhaHash` e devolve cookie | `ConfirmarCadastroService.ts:101-107`, `routes.ts:70-79` | ✅ |
| O e-mail leva `nome` e `nomeEstabelecimento` do requerente | `montarEmailConfirmacao.ts:37,39,58,59` | ✅ (G1) |
| `nome` é `z.string().min(2).max(120)` sem filtro | `contracts/core/index.ts:252` | ✅ |
| O `upsert` mantém o `id` e renova `expiraEm` | `IniciarCadastroService.ts:113-121` | ✅ (G2/G3) |
| O reenvio só rotaciona o token | `ReenviarConfirmacaoService.ts:92-100` | ✅ |
| `ConfirmarCadastroInput` não é `strict` | `cadastro.ts:45-47` | ✅ |
| `HoldStore` tem `incrementarPorIp` + `devolver`; Redis fora ⇒ `RedisIndisponivel` ⇒ 503 | `HoldStore.ts:35,41`; `RedisHoldStore.ts:90-97`; `errorHandler.ts:53-59` | ✅ |
| Limitador do `/onboarding` é em memória (não toca Redis antes da resposta) | `onboardingRateLimiter.ts:33-49` | ✅ |
| Nenhuma branch aberta fora de `staging`; #190 e seção AW livres | `git branch --no-merged staging`; roadmap | ✅ |
| Painel não trata `AGUARDE_PARA_REENVIAR`/`LIMITE_DE_ENVIOS` por código | `grep` em `apps/painel/src` vazio | ✅ |
| Não existe troca de e-mail de `User` | único `user.update` em `RedefinirSenhaService.ts:150` | ✅ |

## 6. Riscos

- **Deploy fora de ordem** — painel antes, ou juntos (sintomas na spec).
- **Fake com estado** divergir do Prisma — só igualdade de campos, `lt`, `increment`/`decrement`, e recusa de
  `undefined`; os `where` usados são todos desses.
- **Trabalho depois da resposta** perde o erro para o usuário — aceito (D4), igual ao reenvio; tudo logado sem destino.
