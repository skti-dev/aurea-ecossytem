# Veredito adversarial — [0006] Cadastro endurecido

> `/spec-critique` sobre spec+plan+tasks **já com A1–A5 aplicados** (`invariantes-guard.md`).
> Plano não implementado. Mandato: falsificar produto, direção cross-app, escopo, padrões,
> tasks↔plano e riscos — sem repetir o trabalho do guard.
> Data: 2026-08-18 · Confiança: **alta** (achados verificados no código, não no texto).

## Veredito

| Dimensão | Veredito |
|---|---|
| Produto | **GO com ressalva** — o item 4 entrega menos do que aparenta (C4) |
| Direção cross-app | **GO com ajuste** (C2) |
| Escopo | **GO com decisão do humano** (C5) |
| Padrões da casa | **GO** |
| Tasks ↔ plano | **GO com ajustes** (C1, C3) |
| Riscos / rollback | **GO** |

**Classificação: NO-GO → GO com ajustes.** Um achado (**C1**) é uma contradição interna
confirmada no código que **quebraria o cadastro no ambiente de dev atual**, e ele precisa
estar corrigido antes de qualquer linha. Os demais são ajustes baratos ou decisão de escopo.

---

## 📌 Desfecho — 2026-08-18, depois da implementação

O item 4 (escolha de plano no cadastro) foi **implementado** com os ajustes C1 e C3 aplicados
e, em seguida, **removido inteiro** por decisão do Augusto. Ver `spec.md` §Mudança de escopo.

Três achados deste veredito são liquidados por essa remoção, e vale dizer **como** cada um,
porque nem todo achado que some foi resolvido:

| Achado | Desfecho |
|---|---|
| **C1** (🔴 seletor obrigatório nasce vazio sem Stripe) | **Deixa de existir.** Foi corrigido primeiro, via `PlanosService.paraCadastro`, e depois o objeto inteiro saiu. A correção sai junto. |
| **C4** (🟠 o item 4 entrega menos do que aparenta) | **Confirmado e acatado, na segunda volta.** Foi o achado que motivou a remoção. |
| **C5** (🟠 escopo cresceu duas vezes) | **O corte que ele desenhou foi executado**, exatamente na costura que ele apontou. |

⚠️ **Nota para leituras futuras deste arquivo.** O **C4** foi classificado aqui como
*"não é NO-GO — é decisão de produto, e o Augusto já a tomou de olhos abertos"*, e essa
classificação estava **certa quanto à alçada e errada quanto ao custo**. Estava certa porque o
achado é mesmo de produto, e a chamada é do humano. Estava errada porque o veredito parou na
constatação de que o item entregava pouco, sem cobrar a pergunta seguinte — *se ele entrega
pouco, por que ele está no formulário?* O sinal de que a pergunta cabia estava no próprio
planejamento: o **critério C20 existia só para a tela não mentir**. Uma tela que precisa de um
parágrafo para desdizer o que o formulário sugere é um defeito de desenho, não de copy — e um
critério de aceite inteiro dedicado a desfazer uma impressão é evidência forte o bastante para
escalar de "ressalva" para "reabrir o item". O custo do erro foi o item ser construído e
desconstruído; barato aqui só porque a branch não tinha sido mergeada.

---

## 🔴 C1 — O seletor de plano obrigatório nasce **vazio** sem Stripe configurado

**A spec se contradiz, e o código prova qual lado perde.**

- Critério **C16**: a escolha de plano é **obrigatória** — "não há envio sem escolha".
- Critério **C22**: "o cadastro **não depende do Stripe estar configurado**… Configuração de
  dashboard não pode trancar a porta de entrada do produto."
- Tarefa **a-19**: a rota nova serve `PlanosService.disponiveis("agendamento")`.

Só que `disponiveis` **descarta** todo plano que não é vendável hoje:

- `PlanosService.ts:88-92` — plano sem ponteiro (`stripePriceId` nulo e sem env de bootstrap)
  ⇒ `null`, "some do paywall em vez de aparecer e falhar no clique";
- `PlanosService.ts:94-97` — ponteiro que **não resolve no Stripe** (sem credencial, sem
  rede, id errado) ⇒ `null` também.

Logo, sem Stripe configurado a lista é `[]`. Combinado com C16, o formulário fica **impossível
de enviar**: escolha obrigatória sobre um conjunto vazio. C22 é violado pelo mecanismo que a
própria spec escolheu para satisfazer C16.

**E isso não é hipotético — é o estado de hoje.** O seed do repositório cria os três planos
**sem `price_`** de propósito (`prisma/seed.ts:102`: *"catálogo + 3 planos (sem price\_ — cole
o seu)"*). Um `pnpm seed` limpo seguido da 0006 produz um cadastro que ninguém consegue
concluir — inclusive o teste funcional que o Augusto faria no browser.

> ✅ **Desfecho (2026-08-18): resolvido por remoção.** O ajuste abaixo chegou a ser aplicado
> (`PlanosService.paraCadastro` + `GET /onboarding/planos`) e saiu junto com o item 4. Não há
> mais seletor de plano no cadastro, logo não há lista que possa nascer vazia.
>
> **Ajuste C1 (aplicado e depois removido com o item):** a vitrine do **cadastro** não pode ser a mesma projeção da vitrine
> do **paywall**, porque as duas respondem a perguntas diferentes:
> - o paywall esconde o que não consegue cobrar (certo — clicar levaria a um erro);
> - o cadastro mostra o que **existe**, porque ali o plano é **declaração de intenção**, não
>   compra. Nada é cobrado nessa tela; esconder um degrau porque o dashboard não foi
>   preenchido seria deixar a configuração de um terceiro decidir o produto.
>
> Entra `PlanosService.paraCadastro(moduleKey)`: todos os planos `ativo: true` do módulo, na
> ordem, com `preco: PrecoPlano | null` **best-effort** — nunca filtrando por preço. A tela
> mostra "valor no checkout" quando `preco` é `null`, comportamento que a 0005 já
> implementou em `PlanoDisponivel.preco` anulável e que o `SeletorPlanos` já sabe renderizar.
> O comentário do método precisa dizer **por que** ele difere de `disponiveis` — senão a
> primeira refatoração "unifica" os dois e reintroduz o bug.

---

## 🟡 C2 — A ordem de execução torna a verificação do commit de movimentação **impossível**

O plano manda, nesta ordem: **(1)** contracts, **(2)** movimentação pura do quarteto de
e-mail + trio de contadores, com o critério *"suíte verde antes e depois (**303**)"*.

Mas o passo 1 altera `OnboardingInput` (tarefa c-5: `+confirmacaoSenha`, `+planoKey`, senha
forte). Isso quebra imediatamente `core/onboarding/onboarding.http.spec.ts` e
`CriarEstabelecimentoService.spec.ts`, que constroem entradas no formato antigo. Quando o
passo 2 for verificado, a suíte **já não está em 303 verde** — o critério que existe para
provar que a movimentação não mudou comportamento fica inverificável exatamente quando é
necessário.

> **Ajuste C2 (aplicar):** a movimentação pura vira o **passo 0**, antes de contracts. É a
> única etapa que exige a suíte intacta como referência, então ela tem que rodar enquanto a
> referência ainda existe. Nada nela depende de contracts (são caminhos de import).

---

## 🟡 C3 — O link de confirmação não tem origem nomeada em lugar nenhum

`plan.md` §7 escreve o link como `${PAINEL_URL}/confirmar-cadastro?token=…` e nunca diz de
onde `PAINEL_URL` sai. Nenhuma tarefa cria env, e nenhuma aponta para uma existente. O
desfecho previsível é alguém inventar uma env nova, e o ambiente passar a ter duas fontes
para a mesma URL.

Ela **já existe**: `env.APP_PAINEL_URL` (`apps/api/src/env.ts:75`), criada pela 0005 para as
URLs de retorno do checkout. É a mesma URL, para o mesmo app, no mesmo ambiente.

> **Ajuste C3 (aplicar):** nomear `env.APP_PAINEL_URL` no plano e na tarefa do render, com o
> aviso de que no dev ela aponta para o túnel Cloudflare (`https://seabratech-painel.exemplo.dev`)
> e não para localhost — um link de confirmação com `localhost` dentro chega no e-mail e não
> abre em lugar nenhum.

---

## 🟠 C4 — Produto: o item 4 entrega bem menos do que o formulário sugere

A spec **admite** isso (risco 7), e a admissão é honesta. Mas vale medir o que sobrou:

- o teste roda sempre em `basico` (decisão travada da 0005), então quem escolhe Premium
  recebe, por 14 dias, **exatamente** o que receberia sem escolher nada;
- as travas por plano não existem (spec própria, ainda não escrita), então nem depois do
  checkout a escolha muda comportamento de produto — muda só o valor cobrado;
- o que o item entrega de concreto no v1 é: um checkout pré-selecionado e uma linha
  `planoPretendido` no banco.

Isso não é nada — pré-selecionar o plano no momento da conversão é real. Mas é **atrito
cobrado adiantado por um benefício que chega depois**, e é o item que a spec teve mais
trabalho para tornar honesto (critério C20 existe só para a tela não mentir).

**Não é NO-GO** — é decisão de produto, e o Augusto já a tomou de olhos abertos. Fica
registrado para que a comparação custo/benefício esteja escrita quando o abandono for medido.

> ✅ **Desfecho (2026-08-18): acatado — o item 4 foi removido.** O Augusto reavaliou depois de
> ver a copy do critério C20 na tela e cortou o item. Este achado estava certo; o que faltou
> foi ele ter sido escalado na primeira volta, ver a nota no topo do arquivo.

---

## 🟠 C5 — Escopo: a spec cresceu duas vezes durante o próprio planejamento

| Origem | O que entrou |
|---|---|
| Premissa **P4 ❌** | rota **pública nova** `GET /onboarding/planos` + política de cache/rate-limit |
| Ajuste **A1(ii)** | promoção de `HoldStore`+`RedisHoldStore`+`HoldStoreMemoria` para `shared/infra/contadores/` + `tetoPorDestino.ts` |
| Ajuste **C1** (acima) | `PlanosService.paraCadastro` |

Somando: 2 movimentações de 7 arquivos em código vivo, 1 tabela nova, 1 coluna nova, 4
serviços novos, 4 rotas (3 novas + 1 reescrita), 2 renders, 3 telas novas e ~40 tarefas — num
gate só, sobre uma branch que **ainda não foi mergeada** (a 0005).

**O corte limpo, se o Augusto quiser um:** o **item 4**. Ele sai por uma costura real, não
por uma serra: remove `GET /onboarding/planos` (a única superfície pública nova), a coluna
`planoPretendido`, as mudanças em `EntitlementsService`/`ObterAssinaturaService`/
`AssinaturaPage`/`SeletorPlanos`, `PlanosService.paraCadastro`, e com eles a premissa P4, o
ajuste A4 e o achado C1 inteiro. Os itens 1, 2 e 3 **não dependem dele** em ponto nenhum.

> ✅ **Desfecho (2026-08-18): o corte foi feito, exatamente nesta costura** — mas só depois de
> o item ser implementado, porque o Augusto pediu os quatro juntos no gate. A lista acima
> serviu de roteiro da remoção sem precisar de uma linha a mais. O motivo do corte, porém, não
> foi tamanho de escopo (o que este achado media): foi o **C4**.

Custo do corte: o cadastro continua entrando em `basico` calado, e a conversa sobre plano
segue acontecendo no bloqueio. Ganho: um gate com metade do risco, e o item 4 volta depois
com as travas por plano — quando ele finalmente significar alguma coisa.

**Isto é decisão do humano, não do validador.** Registro as duas opções com o custo de cada
uma; o gate pergunta.

---

## ✅ C6 — Direção cross-app: **sustenta**

- `contracts → api → painel` respeitado na ordem das tarefas (c-\* antes de a-\* antes de p-\*).
- `OnboardingInput` virando `ZodEffects`: verificado que **nenhum** consumidor usa
  `.extend()`/`.pick()`/`.omit()` — só `OnboardingPage.tsx:37` (`zodResolver`, que aceita
  `ZodEffects`) e `onboarding/routes.ts:23` (`.parse`). Premissa P10 confere.
- Mudança quebrando na resposta de `POST /onboarding`: consumidor único
  (`apps/painel/src/lib/api/onboarding.ts:8-10`), alterado na mesma branch. Aceitável porque
  não há cliente externo da API.
- `agendar` intocado — correto: o consumidor-final não participa do cadastro do lojista.

## ✅ C7 — Padrões da casa: **sustenta**

- Um serviço por ação com `execute()` único, `@injectable` — bate com `apps/api/CLAUDE.md`
  §"Padrão de slice".
- Prisma direto nos serviços de `core` — é o que o `EntitlementsService` já faz, e o próprio
  CLAUDE.md registra isso como aceito no núcleo.
- `AppError` com mensagens PT-BR, contratos nascendo em `@aurea/contracts`, migration
  versionada (a-5): tudo conforme.
- Padrão da 0005 preservado: exposição mínima na resposta, fail-closed onde é dinheiro,
  comentários que explicam o **porquê**, e testes que **travam decisões** (a-11 trava
  intenção × direito; a-2 trava a direção de dependência; a-23 trava a não-enumeração).
- Painel: `@aurea/contracts` como fonte dos tipos, TanStack Query via `hooks/`, chamadas em
  `lib/api/` — conforme `apps/painel/CLAUDE.md`.

## ✅ C8 — Riscos e rollback: **sustenta**

- **Entregabilidade como caminho crítico** está no risco 2, com a observação correta de que o
  **#24** não ajudaria aqui (não há tenant no momento do envio). Mitigação é de produto (tela
  manda olhar spam + reenvio), e é o que dá para fazer.
- **Fail-open `EMAIL_TRANSPORTE=log`** está no risco 3, com aviso de boot (a-20). O fail-open
  continua certo para o dev; o risco é sinalizado, não eliminado — o que é a escolha honesta.
- **Ausência de flag de desligamento:** aceitável, e há **precedente direto**. Na 0004 o
  Augusto **removeu** o kill-switch `ASSINATURA_ENFORCEMENT` que eu havia proposto, porque
  uma flag que desliga a regra faz a feature nascer inerte (roadmap #16a). Aqui seria pior: a
  flag seria literalmente "criar conta sem verificar e-mail", ou seja, um caminho de bypass
  permanente para a coisa que a spec existe para impor. Rollback é reverter o deploy dos dois
  apps juntos, e a migration é aditiva — não há perda de dado no caminho de volta.

## Ajustes a aplicar antes do gate

| # | Dimensão | Ajuste |
|---|---|---|
| **C1** | tasks↔plano | `PlanosService.paraCadastro` — vitrine do cadastro não filtra por preço; sem isso o formulário fica insubmissível no dev de hoje |
| **C2** | direção | Movimentação pura vira **passo 0**, antes de contracts, para que "303 verde antes e depois" seja verificável |
| **C3** | tasks↔plano | Nomear `env.APP_PAINEL_URL` (`env.ts:75`) como origem do link; avisar do túnel no dev |
| **C5** | escopo | **Pergunta ao humano no gate:** os 4 itens de uma vez, ou corta o item 4 para depois? |

---

## Decisões do Augusto sobre este veredito (2026-08-18)

| Achado | Decisão |
|---|---|
| **C1** (seletor vazio sem Stripe) | **Aceito** — `PlanosService.paraCadastro` entra |
| **C2** (ordem da movimentação) | **Aceito** — movimentação vira passo 0 |
| **C3** (`env.APP_PAINEL_URL`) | **Aceito** |
| **C4/C5** (escopo, cortar o item 4) | **Recusado o corte** — os 4 itens entram juntos. É uma tela só, e mexer nela duas vezes custa mais que uma. O C4 fica registrado para quando o abandono for medido |
| Proposta de resposta não-enumerante (fora dos achados, era do desenho original) | **Recusada** — o `409` fica. Registrado no critério E27 da spec com o custo escrito |
| Rota pública de planos (premissa P4) | **Aprovada** — sem ressalvas |
