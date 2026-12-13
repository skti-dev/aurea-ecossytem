# invariantes-guard — [0042] Pacote de polish do painel

- Data: 2026-11-13 · Alvo: `spec.md`, `plan.md`, `tasks.md` e o código em que se apoiam.
- **Veredito: GO com ajustes.** Nenhuma das três invariantes fura. Nenhum achado de severidade média ou maior. Os
  ajustes abaixo são de baixo custo e corrigem **afirmações do próprio planejamento** que o código não sustenta (a lista
  de proibidos do C7 e a premissa do zod no C4). O que não for feito vai para os riscos aceitos — nenhum item novo de
  roadmap (regra do roadmap: abaixo de média não vira item).

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | GO |
| 2. Entitlement | GO |
| 3. Superfície pública endurecida | GO |

## Cenários tentados

### C7 — volta ao destino depois do login

- **Redirecionamento aberto:** não fura. O destino nasce no `Protegida` a partir da `location` corrente (que o
  navegador já normalizou: `..`, `%2e%2e`) e viaja no `history.state`, que só o próprio documento escreve; nenhum link
  de terceiro injeta `state`. Nenhuma tela do painel navega para `/login` com `state` hoje (`OnboardingPage.tsx:69` leva
  `{ email }` a `/verifique-email`, não a `/login`). Mesmo com um valor ruim, o `navigate` do React Router faz
  `pushState`, que nunca sai da origem. O `LoginPage` não navega depois do login (só o `SomenteDeslogado`,
  `routes.tsx:52-53`); a `ConfirmarCadastroPage.tsx:100` vai a `/` sem destino.
- **Troca de sessão/tenant (core/0017/0018/0038):** não fura. O `AuthProvider` remonta a árvore por `geracao`
  (`AuthContext.tsx:150`), o `BrowserRouter` remonta e relê o `history.state` — o destino de A sobrevive e B cai no
  caminho de A, mas toda leitura sai pelo cookie de B, com o `x-aurea-sessao` de B, e a api isola por `req.user`
  (`routes.ts:134-137` do módulo). Um `?reserva=` de A dá 404. É o R3 da spec. O mesmo vale para o "sair" explícito,
  que agora também grava o destino (o `Protegida` dispara em qualquer `user = null`) — coberto pelo R3.
- **Bypass do paywall:** não fura. O destino é navegado pela árvore de rotas; `agendamento/*` continua dentro do
  `ExigeAssinatura` (`routes.tsx:152-165`) e a api continua com `ensureEntitlement("agendamento")`. `/assinatura`,
  `/recebimentos`, `/conta` já eram fora do paywall.
- **Reabrir `/recebimentos/vinculo` (core/0041) — a garantia escrita na spec fura (baixa, A1).** O plano compara o
  caminho com `"/recebimentos/vinculo"` de forma exata e sensível a caixa, mas o roteador casa a rota
  `recebimentos/vinculo` (`routes.tsx:145`) **sem caixa** (`caseSensitive = false`,
  `@remix-run/router@1.23.3/dist/router.js:819`, regex com flag `"i"` em `:847`), **ignorando barras finais**
  (`"\\/*$"`, `:844`) e **depois de decodificar** cada segmento (`decodePath`, `:858-860`). Logo
  `/recebimentos/Vinculo?code=…&state=…`, `/recebimentos/vinculo/?…` e `/recebimentos/%76inculo?…` passam pelo
  `destinoSeguro` (prefixo `/recebimentos` com fronteira, não começa pelo proibido) e montam a
  `RecebimentosVinculoPage`, que lê `window.location.search` e manda o `POST /vinculo/confirmar`
  (`RecebimentosVinculoPage.tsx:48-49`). **Por que é baixa:** a origem dessas variantes é um link de terceiro, que já
  hoje abre a mesma página com o usuário logado; o servidor prende o `state` a `tenantId`+`userId` e o consome antes do
  Stripe (0041), então `code`/`state` de outra pessoa dão `400` sem efeito. Não há vazamento nem troca de conta — só a
  promessa "não deve ser reaberta" deixa de ser verdade para essas grafias.
- **O `code` do OAuth no `history.state` (baixa, A2).** Se a sessão caiu enquanto o dono estava no Stripe, a volta
  `/recebimentos/vinculo?code=…&state=…` cai no `Protegida` antes de a página montar (ela está dentro do `AppLayout`
  protegido), e o plano copia `pathname + search` — com o `code` — para o `state` da entrada `/login`. O `destinoSeguro`
  recusa, mas o código de uso único fica guardado no histórico da aba, contra o cuidado da 0041 de tirá-lo da URL antes
  de tudo (`replaceState`, `no-referrer`). Mesma origem, mesma aba: baixa.

### C4 — `superRefine` no contrato da config

- **Superfície/entitlement:** não muda. O `PUT /modules/agendamento/config` continua atrás de
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` (`apps/api/src/modules/agendamento/routes.ts:134-137`,
  montado em `shared/http/routes.ts:63`), com o tenant de `req.tenant` (`:346-351`). O refine só **recusa mais**; não
  abre campo nem rota. A leitura (`AgendamentoConfig`, `index.ts:385`) fica sem o refine, e nenhuma rota pública parseia
  a config pelo contrato de entrada — o único outro uso de produção é `AgendamentoConfigInput.parse({})` no
  `DefinirPagamentoOnlineService.ts:58` (padrões 0 < 1440, passa). O horizonte do motor é recortado por
  `MAX_ANTECEDENCIA_DIAS` (`CalcularSlotsService.ts:165`), mas o contrato já limita `antecedenciaMaxDias ≤ 365`
  (`index.ts:303-307`), então o refine sobre o valor cru é a mesma conta do motor.
- **Premissa errada no plano (nota, A4):** "o zod só chama o refine de objeto se os campos passaram" não vale no zod 3
  (`^3.23.8`). Um `.max()` que falha deixa o objeto *dirty*, não *aborted*, e o refine roda mesmo assim: `{ min: 800,
  max: 2 }` sai com **duas** issues em `antecedenciaMinHoras` (a do teto e a nova). Só tipo errado (`"abc"`) aborta e
  pula o refine. Sem efeito nas invariantes; o teste do T1/T5 e o `mensagemErroConfig` do painel devem esperar a issue
  de faixa **primeiro** (ou o refine pular quando `min > MAX_ANTECEDENCIA_MIN_HORAS`).

### C5/C6 — nome do consumidor anônimo no painel e no `wa.me`

- **Ameaça de base:** o anônimo escolhe nome **e** telefone no mesmo `POST` público; com o telefone de uma vítima, o
  texto sai do número do lojista para ela. O React já escapa o nome (sem XSS); o C5 tira bidi, controles e invisíveis
  (`texto.ts:36-47`); o C6 tira a saudação quando a primeira palavra parece endereço.
- **O que ainda passa no `PARECE_ENDERECO` (baixa, A3):**
  - pontos que não são `U+002E` mas que o IDNA mapeia para ponto num hostname: `U+3002` (`。`), `U+FF0E` (`．`),
    `U+FF61` (`｡`) — `golpe．example`;
  - ZWJ/ZWNJ (`U+200D`/`U+200C`) colado ao ponto — `golpe‍.example`: o `nomeExibivel` aceita os dois de propósito
    e o `limparTextoExibivel` não os limpa (`texto.ts:36-37` não os inclui), e `[\p{L}\p{N}]\.` não casa porque o
    caractere antes do ponto é `\p{Cf}`;
  - marca combinante depois do ponto (`golpe.́example`, `\p{M}` não é `\p{L}`);
  - homóglifos (cirílico/fullwidth) **não** passam: são `\p{L}`/`\p{N}`; `@` com domínio (`a@golpe.example`) casa pelo
    ponto; URL sem ponto (`localhost`, IP decimal sem esquema) não vira link no WhatsApp.
  **Por que é baixa:** não há garantia de que o WhatsApp torne esses textos clicáveis; o texto é pré-preenchido e o
  lojista o lê antes de enviar; e o nome inteiro (com o resto das palavras) já nunca entra na mensagem. Fica nos riscos
  aceitos; o ajuste opcional custa uma linha.
- **Homóglifo no painel (fora do wa.me):** um nome que imita outro cliente continua visível como está. Juntar/eliminar
  cliente é por chave (e-mail/telefone, `agendamento/0042/0048`), mostrada ao lado; impersonação de nome não muda a
  qual dado o lojista chega. Baixa, já era assim.

### Alguma garantia existente quebra?

- **0041 (`/recebimentos/vinculo`):** a página continua com `replaceState` antes de qualquer chamada, guarda de módulo e
  uso único no servidor; o C7 não a reabre para a grafia exata (a do `redirect_uri`). As variantes do A1 já eram
  alcançáveis por link direto. Não quebra.
- **0017/0018/0038 (sessão):** o C7 não mexe em `lib/sessao.ts` nem no header `x-aurea-sessao`; só lê `location`. Não
  quebra.
- **0020 (escrita do nome):** a escrita continua recusando; o C5 só limpa na exibição (D2). Não quebra.
- **C2/C3/C1/C8/C9:** sem efeito em tenant, entitlement ou superfície.

## Ajustes (baixo custo; se não feitos, viram riscos aceitos)

1. **A1 — proibido do C7 com a semântica do roteador.** No `destinoSeguro`, comparar o *pathname* normalizado como o
   React Router casa (decodificar por segmento, minúsculas, sem barras finais) — ou usar
   `matchPath({ path: "/recebimentos/vinculo", end: false }, pathname)` do próprio `react-router-dom`. Acrescentar ao
   `destinoLogin.spec.ts`: `/recebimentos/Vinculo?code=x`, `/recebimentos/vinculo/?code=x`,
   `/recebimentos/%76inculo?code=x` ⇒ `/`.
2. **A2 — não copiar o proibido para o `state`.** No `Protegida`, quando o caminho corrente é proibido pela mesma
   função, não gravar destino (ou gravar só o `pathname`, sem `search`). Assim o `code` do OAuth não vai para o
   `history.state`.
3. **A4 — premissa do zod.** Corrigir o texto do plano (C4) e fazer os testes do T1/T5/T8 esperarem a issue de faixa
   antes da nova quando os dois valem (ou pular o refine fora da faixa).
4. **A3 (opcional) — `PARECE_ENDERECO` mais largo:** ponto como `[.。．｡]` e remover `‌‍` e
   `\p{M}` da palavra antes de testar. Caracteres escritos como escape no fonte.

## Riscos aceitos (se os ajustes não entrarem)

- **A1/A2:** variantes de grafia reabrem a volta do OAuth com `code`/`state` de terceiro (o servidor recusa, 0041);
  o `code` de uso único pode ficar no `history.state` da aba depois de uma sessão que caiu no meio do Stripe.
- **A3:** primeira palavra com ponto ideográfico/fullwidth, ZWJ/ZWNJ ou marca combinante colada ao ponto ainda vira
  saudação; clicabilidade no WhatsApp incerta, lojista revisa antes de enviar.
- **R3 da spec** (troca de pessoa no mesmo navegador, incluindo o "sair" explícito): mantido.
