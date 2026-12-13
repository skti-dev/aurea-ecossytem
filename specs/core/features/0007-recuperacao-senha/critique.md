# Veredito adversarial — [0007] Recuperação de senha

> `/spec-critique` sobre spec+plan+tasks **já com A1–A3 aplicados** (`invariantes-guard.md`).
> Plano não implementado. Mandato: falsificar produto, direção cross-app, escopo, padrões,
> tasks↔plano e riscos — sem repetir o trabalho do guard.
> Data: 2026-08-18 · Confiança: **alta** (achados verificados no código e nas migrations, não
> no texto).

## Veredito

| Dimensão | Veredito |
|---|---|
| Produto | **GO com ressalva** — o fluxo tem um beco sem saída para quem abandonou o cadastro (C3) |
| Direção cross-app | **GO com ajuste** (C4) |
| Escopo | **GO com decisão do humano** (C5) |
| Padrões da casa | **GO** — uma nota de convenção |
| Tasks ↔ plano | **NO-GO → GO com ajustes** (C1, C2) |
| Riscos / rollback | **GO com ajuste** (nota em C1 e no a-5) |

**Classificação: NO-GO → GO com ajustes.** O **C1** é um defeito de correção que, do jeito que
está escrito, **quebra todo cadastro novo em produção** — e ele passou pelo `invariantes-guard`
porque não é uma questão de invariante, é aritmética de relógio. Precisa estar corrigido antes
de qualquer linha. O **C2** é uma subestimativa de trabalho grande o bastante para mudar a
conversa do gate.

---

## 🔴 C1 — `senhaAlteradaEm` e `iat` vêm de **relógios diferentes**

O `plan.md` §3 identifica corretamente a armadilha do truncamento de segundo e a resolve
truncando os dois lados. Mas resolve o problema errado — ou melhor, só metade dele. **Os dois
lados da comparação não vêm da mesma máquina.**

- **`iat`** é gravado por `jwt.sign` (`emitirTokenSessao.ts:22-28`) — relógio do **Node**.
- **`senhaAlteradaEm`** nasce de `@default(now())` (`plan.md` §2, tarefa a-3). E `@default(now())`
  do Prisma vira **`DEFAULT CURRENT_TIMESTAMP`** no PostgreSQL — verificado na migration da
  0006, `20260818185714_.../migration.sql:15-16`. Relógio do **banco**.

O cenário quebra é o **cadastro novo**, e ele não é exótico:

1. `ConfirmarCadastroService` cria o `User` na transação. O Postgres grava
   `senhaAlteradaEm = 10:00:01.100` (seu relógio, mais a latência da transação).
2. Logo em seguida, o mesmo serviço chama `emitirTokenSessao` (`ConfirmarCadastroService.ts:118`)
   — o Node grava `iat = 10:00:00` (relógio dele, truncado ao segundo).
3. Na primeira requisição privada: `floor(10:00:01.100 / 1000) = 10:00:01 > 10:00:00` ⇒ **401
   `SESSAO_REVOGADA`**.

A pessoa confirma o e-mail, vê "Estabelecimento criado! Bem-vindo(a) ao painel", e é expulsa na
requisição seguinte — **sem nunca ter trocado senha nenhuma**.

⚠️ **E note quão pouca skew basta.** Não é preciso relógio errado: o truncamento ao segundo faz
com que qualquer atraso que atravesse uma fronteira de segundo já vire uma inversão. Um token
emitido em `.900` e uma linha gravada `200ms` depois já caem em segundos diferentes. Com api e
banco em containers no mesmo host o problema é intermitente; com um banco gerenciado, é
sistemático.

O mesmo vale, em menor grau, para o login logo após o reset — ali `senhaAlteradaEm` foi escrito
antes, então só morde se a skew for maior que a distância entre a troca e o login.

> **Ajuste C1 (aplicar), nas duas metades — uma sozinha não fecha:**
>
> **(i) Um relógio só.** `senhaAlteradaEm` é escrito **explicitamente pela aplicação** (o mesmo
> `new Date()` do serviço) em **todos** os escritores — `RedefinirSenhaService` (já faz, via
> `agora`) e `ConfirmarCadastroService.user.create`. O `@default(now())` fica no schema apenas
> como rede de segurança para escrita fora dos serviços, e o comentário `///` precisa dizer que
> **não é** para ser o caminho normal, senão a rede vira o caminho.
> ⚠️ Isto reclassifica a tarefa **a-20**, que hoje parece redundante (a coluna tem default) e
> é, na verdade, o que impede o bug.
>
> **(ii) Tolerância explícita de 1–2s** na comparação: `floor(senhaAlteradaEm/1000) > iat +
> TOLERANCIA_SEGUNDOS`. Absorve a skew residual e o custo é ridículo no modelo de ameaça — a
> sessão que se quer derrubar foi emitida **horas ou dias** antes, não um segundo antes. A
> constante precisa de nome e de comentário dizendo por que existe; um `+ 2` mágico seria
> apagado na primeira limpeza.
>
> **(iii) Teste do cenário do cadastro**, não só o da troca: criar conta → emitir sessão →
> primeira requisição privada **passa**. É o teste que teria pego isto, e ele não existe em
> tarefa nenhuma hoje (a **a-26** cobre só a fronteira da troca de senha).

---

## 🔴 C2 — "a mudança é num arquivo só" é falso: ~60 testes existentes quebram em 6 arquivos

O `plan.md` §Riscos avalia o `ensureAuthenticated` assíncrono como baixo risco porque "os 22
usos passam pelo mesmo middleware, então a mudança é num arquivo só". Isso é verdade sobre o
**código de produção** e falso sobre o **custo da mudança**, que é onde a estimativa importa.

O middleware passa a chamar `prisma.user.findUnique`. Os testes HTTP das rotas privadas mockam
o Prisma inteiro por `vi.hoisted`, e **os mocks não têm a chave `user`**:

| Arquivo | `prismaMock.user` | Testes em risco |
|---|---|---|
| `core/subscriptions/cobranca.http.spec.ts:37` | só `findFirst` — sem `findUnique` | ~30 |
| `core/subscriptions/assinatura.http.spec.ts` | **ausente** (`tenant`, `subscription`, `planoCatalog`) | ~9 |
| `modules/agendamento/reservasPainel.http.spec.ts` | **ausente** | ~8 |
| `modules/agendamento/impacto.http.spec.ts` | **ausente** | ~8 |
| `modules/agendamento/personalizacao.http.spec.ts` | **ausente** | parte dos 5 |
| `modules/agendamento/slots.http.spec.ts` | **ausente** | parte dos 4 |

O desfecho não é nem um 401 legível: é `Cannot read properties of undefined (reading
'findUnique')` dentro do middleware, ou seja, **500 em toda rota privada testada**. Cada arquivo
precisa ganhar `user: { findUnique: vi.fn() }` no mock e um `mockResolvedValue` com
`senhaAlteradaEm` e `tenantId` coerentes com o JWT que o teste assina.

Não é difícil — é **mecânico e espalhado**, e é exatamente o tipo de trabalho que, não estando
em tasks.md, aparece no meio da implementação como "ah, e ainda tem isso".

> **Ajuste C2 (aplicar):** tarefa explícita para atualizar os mocks dos 6 arquivos, com critério
> "nenhum teste privado existente muda de semântica — só ganha o mock que o middleware novo
> exige". E o `plan.md` §Riscos deve dizer o tamanho real em vez de "um arquivo só".
>
> **Sugestão de forma**, porque 6 cópias do mesmo mock divergem: um helper de teste
> (`shared/http/middlewares/__fixtures__` ou similar) que devolve o par `{ jwt, mockDeUsuario }`
> coerente. Assim o próximo `.http.spec.ts` privado não nasce quebrado.

---

## 🟠 C3 — Produto: quem abandonou o cadastro entra num beco sem saída

O problema que a spec diz resolver é *"quem erra ou esquece a senha depende de atendimento
humano"*. Ela resolve para quem **tem** conta. Existe uma segunda população, criada pela 0006,
que continua dependendo de atendimento humano — e o desenho novo a deixa **sem nenhum sinal**:

Alguém se cadastra, não confirma o e-mail e volta dias depois. Existe um `CadastroPendente`; não
existe `User`. Então:

1. tenta entrar → `AutenticarAssinanteService.ts:36-40` não acha o usuário → **"Credenciais
   inválidas."** A pessoa conclui que errou a senha;
2. clica em "Esqueci minha senha" → **202, "se existir uma conta com esse e-mail, enviamos o
   link"**;
3. nada chega (não há `User`, tarefa a-11);
4. ela espera, tenta de novo, e o laço não tem saída. **Nada em lugar nenhum diz a verdade:
   "você começou um cadastro e nunca confirmou; a conta ainda não existe".**

E esta não é uma população pequena por acidente — é exatamente o risco **nº 1 da 0006**
(abandono do funil no passo do e-mail), que a própria 0006 declarou como o único risco que não
se resolve com código. A 0007 é a primeira tela que essas pessoas encontram ao voltar.

⚠️ **A decisão do 202 não está sendo reaberta** — ela é do Augusto e está certa. O buraco não é
a ambiguidade da resposta; é não haver **nenhum** caminho, em nenhuma tela, que nomeie o estado
"cadastro pendente".

Duas saídas, e a barata resolve bem:

- **Barata (recomendada) — uma frase na copy.** O estado de sucesso da `EsqueciSenhaPage`
  acrescenta: *"Se você começou um cadastro e não confirmou o e-mail, a conta ainda não existe —
  refaça o cadastro."* com link para `/onboarding`. Zero backend, zero enumeração (a frase é
  igual para todo mundo), e fecha o laço para quem está lendo.
- **Cara — reaproveitar o pedido.** Havendo `CadastroPendente` vivo e nenhum `User`, o serviço
  reenviaria o e-mail de confirmação em vez do de reset. Resolve sem a pessoa precisar entender
  nada, mas acopla `core/auth` a `core/onboarding`, cria um segundo emissor do e-mail de
  cadastro e exige repensar de qual teto ele sai. **Não recomendo nesta spec.**

> ⚠️ **Nota para não aplicar a lição da 0006 ao contrário.** O achado **C4** de lá dizia: quando
> a tela precisa de um parágrafo para **desdizer** o que o formulário sugeriu, o defeito é do
> formulário. Aqui é diferente, e a diferença é o ponto: esta frase não desfaz uma impressão que
> a tela criou — ela **nomeia um segundo estado real** em que a pessoa pode estar. Copy que
> desambigua é solução; copy que se desculpa é sintoma.

---

## 🟡 C4 — `RedefinirSenhaInput` mistura um campo que vem da URL com campos de formulário

`RedefinirSenhaInput` = `{ token, senha, confirmacaoSenha }` (tarefa c-3) e a
`RedefinirSenhaPage` usa react-hook-form com `zodResolver` (padrão da casa,
`apps/painel/CLAUDE.md`). Mas **`token` não é campo de formulário** — ele vem da query string e
é apagado dela no `useEffect` (tarefa p-6).

Resultado previsível: o resolver valida um objeto sem `token`, a validação falha antes de o
submit acontecer, e o desfecho provável na hora do aperto é alguém **afrouxar o schema**
(`token: z.string().optional()`), que é o contrato da API — e aí a rota passa a aceitar
requisição sem token, com a recusa dependendo só do serviço.

Piora com um detalhe que a 0006 já documentou: por causa do `superRefine`, `RedefinirSenhaInput`
é um **`ZodEffects`**, então **não** dá para `.omit({ token: true })` no painel. É literalmente o
aviso que `OnboardingInput` carrega hoje (`packages/contracts/src/core/index.ts:200-204`:
*"Quem for estender: exporte o objeto base separado e refine de novo"*) — e a 0007 recria a
mesma situação sem seguir o conselho.

> **Ajuste C4 (aplicar):** exportar o objeto base separado — `RedefinirSenhaCampos`
> (`{ senha, confirmacaoSenha }` + o `superRefine` da divergência) — e compor
> `RedefinirSenhaInput = RedefinirSenhaCampos + { token }` para a API. O painel valida o
> formulário com `RedefinirSenhaCampos` e acrescenta o token no submit. Tarefa no painel
> apontando que o token **nunca** entra em `defaultValues` (ele iria parar no DOM).

---

## 🟠 C5 — Escopo: o ajuste A1 mexe na autenticação de **toda** a superfície privada

O `invariantes-guard` justificou o **A1** (tenant vindo do banco, não do payload) como "sai de
graça, a consulta já vai acontecer". O argumento de **custo** está certo. O argumento de **risco**
não foi feito, e é outro:

O A1 muda o significado de `req.user.tenantId`, que é a base de `withTenant` e, por ele, do
isolamento de **toda rota privada da API** — 22 pontos de uso, os módulos inteiros. Isso entra
num gate que já traz uma migration, uma tabela nova, uma coluna em `users`, duas rotas anônimas,
um middleware reescrito e três telas. **Se algo der errado no A1, o raio é a API privada
inteira**, não a recuperação de senha.

Vale notar o contraste honesto: ele é de fato quase grátis em *tokens de CPU*, e fora desta spec
ele provavelmente nunca aconteceria (ninguém aprova uma ida ao banco por requisição só para
fechar uma frouxidão não-explorável). Os dois lados são verdadeiros.

**O corte limpo, se o Augusto quiser um:** o A1 sai do escopo e vira item de roadmap. A 0007
entrega a recuperação de senha e a revogação de sessão; o `ensureAuthenticated` passa a consultar
o banco de qualquer jeito, então o item futuro fica **trivial** — é acrescentar duas colunas ao
`select` que já existe. Nada se perde além da oportunidade de fazer junto.

**O meio-termo, se ficar:** o A1 é um **commit isolado** dentro da branch, o último da etapa de
api, com os testes das rotas privadas verdes antes dele. Assim ele é revertível sozinho sem
desfazer a feature.

> **Isto é decisão do humano, não do validador.** Registro as três opções com o custo de cada
> uma; o gate pergunta.

---

## ✅ C6 — Direção cross-app: **sustenta**

- Ordem `contracts → api → painel` respeitada nas tarefas (`c-*` antes de `a-*` antes de `p-*`),
  com `pnpm --filter @aurea/contracts build` explícito antes da api (tarefa c-8).
- **Nenhum contrato existente muda** — só acréscimo. Diferente da 0006, que quebrou
  `POST /onboarding`, aqui não há consumidor a migrar.
- `SEGUNDOS_ENTRE_ENVIOS` reusada em vez de duplicada (tarefa c-6): o número responde à mesma
  pergunta nos dois fluxos, e duas constantes divergiriam.
- `agendar` intocado — correto, o consumidor-final não tem conta.
- **O passo 0 respeita a lição do C2 da 0006**: a movimentação pura vem antes de contracts, com
  os 326 verdes como referência enquanto ela ainda existe. Verificado que
  `tokenConfirmacao.ts` não tem `.spec.ts` irmão a mover junto.

## ✅ C7 — Padrões da casa: **sustenta**, com uma nota de convenção

- Um serviço por ação com `execute()` único e `@injectable` — bate com `apps/api/CLAUDE.md`
  §"Padrão de slice". Prisma direto no core, como o `EntitlementsService` já faz.
- `AppError` com PT-BR, contratos nascendo em `@aurea/contracts`, migration versionada, testes
  que **travam decisões** (a-31 trava a não-enumeração, a-32 trava o não-autentica, a-35 trava a
  relação entre os dois tetos): tudo conforme, e no espírito da 0005/0006.
- Painel: `@aurea/contracts` como fonte dos tipos, chamadas em `lib/api/`, `MedidorSenha`
  reusado em vez de reimplementado.
- ⚠️ **Nota de convenção, para não ser "corrigida" errado.** As telas novas são **pré-sessão**,
  então não há tenant e não há cor de tenant: elas usam `aurea-*`, como `LoginPage`,
  `OnboardingPage` e `VerifiqueEmailPage.tsx:57` já fazem. A regra de usar `primaria-*` (rampa
  de CSS var do white-label) vale para o **painel logado**, e aplicá-la aqui pintaria a tela com
  a cor de um tenant que ainda não foi resolvido. Vale uma linha na tarefa.

## ✅ C8 — Riscos e rollback: **sustenta**, com um ajuste de redação

- **Migration aditiva**, rollback = reverter o deploy dos dois apps. Coerente com o que a 0005 e
  a 0006 fizeram, e a nota sobre `DROP COLUMN` declarado (em vez de coluna morta) é a lição do
  `planoPretendido` bem aplicada.
- **Ausência de flag de desligamento:** correta, e com precedente duplo — a 0004 removeu o
  `ASSINATURA_ENFORCEMENT` (#16a) e a 0006 recusou uma flag pelo mesmo motivo. Aqui uma flag
  seria "não revogar sessões", ou seja, um bypass permanente da metade que protege.
- **Premissa P12 (contas pré-0006 com e-mail não verificado)** está declarada, **medida** (3 de
  4 no dev) e com a razão de não ser resolvível aqui. É o tratamento certo de uma ❌.
- ⚠️ **A tarefa a-5 promete o que não pode entregar.** "Teste afirmando que a migration não
  desloga a base" — não se testa SQL de migration por unitário. O que dá para afirmar é a
  **comparação**: com `senhaAlteradaEm = createdAt` e um `iat` posterior, a sessão vale.
  Reescrever a tarefa para isso; do jeito que está, ela é cumprida por um teste que não prova
  nada.

## ✅ Desfecho — 2026-08-18

**C1, C2, C3, C4 e a correção da a-5 foram aplicados nos artefatos antes do gate.** O **C5** é
decisão do humano e vai ao gate como pergunta — não foi aplicado nem descartado.

| # | Onde entrou |
|---|---|
| **C1** | `plan.md` §3 reescrito com as duas metades (carimbo pela aplicação + `TOLERANCIA_REVOGACAO_S` nomeada) · tarefas **a-3**, **a-20**, **a-20b**, **a-26**, **a-26b** · linha nova em §Riscos |
| **C2** | `plan.md` §Riscos com o tamanho real (6 arquivos, ~60 testes) · tarefas **a-29b**, **a-29c** (helper compartilhado) |
| **C3** | `spec.md` critério **5b** · tarefa **p-3b** |
| **C4** | `plan.md` §Mudanças no contrato (dois schemas) · tarefas **c-3**, **p-7** |
| **a-5** | Reescrita para afirmar sobre a comparação, não sobre a migration |
| **nota C7** | Tarefa **p-7b** (`aurea-*`, não `primaria-*`, em tela pré-sessão) |

Duas notas sobre o que este veredito encontrou e o `invariantes-guard` não, porque a divisão de
trabalho entre os dois validadores fica visível aqui:

- **O C1 não é questão de invariante — é aritmética de relógio.** O guard atacou "quem consegue
  acessar o que" e passou por cima de um defeito que quebra o caminho feliz de todo cadastro
  novo. Nenhuma das 3 invariantes teria sido violada por ele; a feature simplesmente não
  funcionaria. Vale como lembrete de que o guard não substitui o critique.
- **O C2 é do tipo que só aparece lendo os testes existentes**, não a spec. O `plan.md` afirmava
  "a mudança é num arquivo só" e estava certo sobre produção e errado sobre custo — e custo é o
  que o gate precisa saber para decidir sobre o **C5**.

## Ajustes a aplicar antes do gate

| # | Dimensão | Ajuste |
|---|---|---|
| **C1** 🔴 | tasks↔plano | `senhaAlteradaEm` escrito pelo **relógio da aplicação** em todos os escritores + tolerância nomeada de 1–2s + teste do cadastro novo. Sem isto, toda conta nova é expulsa na primeira requisição |
| **C2** 🔴 | tasks↔plano | Tarefa explícita para os mocks de `user.findUnique` em 6 arquivos (~60 testes), com helper compartilhado; e o `plan.md` dizendo o tamanho real |
| **C3** 🟠 | produto | Uma frase na copy da `EsqueciSenhaPage` nomeando o estado "cadastro não confirmado", com link para `/onboarding` |
| **C4** 🟡 | direção | Exportar `RedefinirSenhaCampos` (objeto base) para o formulário; `token` fora dos `defaultValues` |
| **C5** 🟠 | escopo | **Pergunta ao humano no gate:** o A1 fica (commit isolado), ou sai para o roadmap? |
| — | riscos | Reescrever a **a-5** para afirmar sobre a comparação, não sobre a migration |
