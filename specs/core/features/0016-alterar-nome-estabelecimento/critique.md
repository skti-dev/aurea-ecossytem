# Crítica adversarial — [core/0016] Alterar o nome do estabelecimento

- Validador: `spec-critique` (leitores independentes: api, painel; contracts e invariantes lidos direto)
- Data: 2026-09-24
- **Confiança: média-alta**
- **Veredito: GO com ajustes**

## Resumo

As três invariantes se sustentam. O tenant sai de `withTenant` ← `req.user` (linha do banco), o body é
`.strict()`, não há `ensureEntitlement` a exigir (dado de conta, como `/assinatura`), e o dado que vai
para o público passa por validação endurecida e rate-limit. As premissas P1–P8 foram confirmadas no
código. A P9 se mantém, mas cita o caminho errado. Nenhuma premissa é ❌.

Os ajustes são de outra natureza: um risco operacional real (o PUT pode travar por minutos no Stripe),
dois testes que não travam o que dizem (H1 e H8), e um passo da DoD que não dá para executar como está
escrito. Todos se resolvem editando plan/tasks, sem mudar o desenho.

## Achados

### Bloqueiam a implementação como está escrita (corrigir no plan/tasks)

1. **O Stripe "best-effort" pode segurar o PUT por cerca de 4 minutos.** O cliente é criado sem
   `timeout` nem `maxNetworkRetries` (`apps/api/src/shared/infra/stripe/StripeClient.ts:41`). No
   stripe-node 22.x o padrão é 80s de timeout e 2 retries. Como o plano manda aguardar a chamada
   (plan §Fluxo da escrita, passo 4), um Stripe lento deixa o lojista num spinner longo, e o nome já
   foi gravado. "O teto de latência é o do SDK" não é um teto aceitável.
   **Ajuste:** passar opções por request (`customers.update(id, { name }, { timeout: 5000,
   maxNetworkRetries: 0 })`), ou disparar sem `await` e continuar aguardando só nos testes com um
   seam. Registre a escolha e cubra no H10.

2. **O H8 contamina o próprio arquivo de testes.** O limiter é uma instância de módulo, com chave
   `t1`. Os PUTs de H2–H7, H9 e H10 somam cerca de 8 contra um teto de 10. Conforme a ordem de
   execução, o H8 dispara antes (falso verde) ou os testes seguintes recebem 429.
   **Ajuste:** `rateLimitNome.resetKey("t1")` no `beforeEach`, ou o H8 num arquivo próprio.
   Precedentes: `apps/api/src/core/subscriptions/cobranca.http.spec.ts:137-147` e
   `core/subscriptions/oportunista.http.spec.ts:9-12`.

3. **O H1 passa sempre.** O `withTenant` já faz `tenant.findUnique({ where: { id: "t1" } })`, então
   "o `findUnique` usou `id: \"t1\"`" é satisfeito mesmo que o service leia outro tenant.
   **Ajuste:** a asserção tem de casar a chamada **do service**, incluindo
   `select: { nome: true, slug: true }`, ou conferir a chamada pelo índice e o argumento completo.
   Vale o mesmo para o `findUnique` do H3.

4. **Um passo da DoD não dá para executar.** "Nome com quebra de linha colada é recusado"
   (tasks.md:39): o `<input type="text">` remove `\r` e `\n` do valor por especificação (algoritmo de
   sanitização do HTML). A colagem vira um nome **aceito** sem a quebra, e o Augusto vai achar que o
   C4 falhou. **Ajuste:** no teste manual, usar um TAB ou um caractere bidi colado. A quebra de linha
   fica coberta por Z3 e H9, que batem na API direto.

5. **O plano tem caracteres bidi literais.** `plan.md:43` (a constante `CONTROLE_OU_BIDI`) e a linha
   do Z4 contêm `U+202A`, `U+202E`, `U+2066` e `U+2069` crus, não as sequências `\u…` (conferido
   com `od -c`). Copiados para o código, viram exatamente o padrão "Trojan Source" que o D5 quer
   barrar, e são invisíveis no review. **Ajuste:** escrever a regex e os fixtures com escapes:
   `/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u` e `"\u202E"`, `"\u2066"`.

### Ajustes de desenho e de cobertura

6. **A mensagem de erro do cadastro fica errada.** `OnboardingPage.tsx:104-106` mostra o texto fixo
   "Informe um nome com ao menos 2 letras." para **qualquer** erro de `nomeEstabelecimento`. Depois
   da 0016, um TAB ou um bidi recebe essa mensagem enganosa. **Ajuste:** exibir
   `errors.nomeEstabelecimento.message` e dar mensagens PT-BR ao `.min`/`.max` do
   `NomeEstabelecimento`. Não existe `errorMap` global (grep vazio), então o padrão do zod sai em
   inglês. O card novo precisa do mesmo cuidado.

7. **Cobertura da regex.** `\p{Cc}` não inclui `U+2028`/`U+2029` (Zl/Zp), que o WhatsApp e alguns
   clientes de e-mail renderizam como quebra de linha. Também não inclui as marcas bidi
   `U+200E`/`U+200F`/`U+061C`. A spec promete recusar "quebras de linha" (C4 e a mensagem do refine).
   **Ajuste:** incluir `\u2028\u2029` na classe e acrescentar ao Z3. Para as marcas LRM/RLM/ALM,
   decidir de forma explícita: são pouco perigosas (não invertem trechos), mas o D5 deveria
   registrar essa escolha.
   *Confirmado ok:* o alvo é ES2022 (`packages/config/tsconfig/base.json`), o tsup herda esse alvo e o
   Node é v22.16. `\p{…}` com `/u` é ES2018, então compila e roda nos três apps e nos navegadores
   suportados. `.trim()` vem antes de `.min`/`.max` no zod 3.25.76, que aplica as checagens em ordem,
   então o limite mede o texto já aparado.

8. **Cadastros pendentes de antes do deploy escapam da regra nova.**
   `ConfirmarCadastroService.ts:80-83` grava `pendente.nomeEstabelecimento` sem revalidar, e
   `ReenviarConfirmacaoService.ts:71` reaproveita o valor guardado. Um pendente criado antes do deploy
   com `\n` (a API aceitava) vira tenant. O impacto é baixo: a janela dura o tempo de vida do token e
   já existe o "Fora: reescrever nomes antigos". **Ajuste:** registrar em Riscos que é aceito, ou
   passar o valor por `NomeEstabelecimento.safeParse` na confirmação.

9. **Corrida entre dois PUTs.** O plano lê `atual.nome` **fora** da transação (passo 1) e escreve o
   histórico dentro (passo 3). Dois PUTs concorrentes gravam `A→B` e `A→C`, e a cadeia do histórico
   fica inconsistente. As chamadas ao Stripe também podem chegar fora de ordem. O impacto é baixo
   (um usuário por tenant e 10 por dia). **Ajuste barato:** ler o nome atual dentro do `$transaction`
   com `SELECT … FOR UPDATE` (via `$queryRaw` com escopo `id = tenantId`), ou registrar como aceito.

10. **O `ensurePapel` genérico tem mensagem específica.** O plano fixa "Só o dono da conta pode fazer
    isto." dentro de um middleware que o D2 vende como genérico. **Ajuste:** derivar a mensagem dos
    papéis exigidos ou aceitá-la por parâmetro. Tipar `...papeis: UserRole[]`, porque `req.user.role`
    é `string` (`apps/api/src/shared/types/express.d.ts:9`) e sem isso um typo como `"onwer"` compila.

11. **O catch do Stripe precisa envolver também o `obterStripe()`.** Se o erro escapar, o
    `errorHandler` o converte em **502** (`apps/api/src/shared/http/errorHandler.ts:37-39`) depois de
    o nome já ter sido gravado: o lojista vê erro e o dado mudou. O `try` tem de cobrir
    `obterStripe()` e o `update`, com `catch (err: unknown)` genérico. O H10 deve lançar um
    `Stripe.errors.StripeError` de verdade, e não um `Error`, para provar que o 502 não acontece.

12. **Painel: onde o código novo encaixa na `PersonalizacaoPage`.**
    - Os hooks novos (`useEstabelecimento`, a mutação e o segundo `useForm`) têm de ser declarados
      **antes** do `if (isLoading) return` (`PersonalizacaoPage.tsx:195`), senão quebram a regra dos
      hooks.
    - O badge "● Alterações não salvas" (`:257-261`) e o anel âmbar (`:269`) leem só o `isDirty` do
      form de personalização. O plano precisa dizer se o card novo tem badge e anel próprios (o mais
      coerente com a convenção de UI) ou se o badge do cabeçalho passa a somar os dois.
    - Não há `useBlocker` nem barra fixa de salvar, então dois forms não conflitam. O
      `ConfirmarAlteracoesModal` aceita qualquer `Mudanca[]` (`ConfirmarAlteracoesModal.tsx:32-46`).
    - O "link público" não existe em nenhuma tela depois do login. Só o `OnboardingPage.tsx:15-22,
      109-114` monta o link (`VITE_AGENDAR_URL`). Extrair esse helper em vez de duplicá-lo.

13. **O painel não tem testes planejados.** O painel roda Vitest em ambiente node, sem jsdom, e só tem
    specs de `lib/` e o gate da sessão. O plano não diz nada sobre testes do painel. **Ajuste
    mínimo:** um gate estático no `sessao.gate.spec.ts` (ou irmão) afirmando que `tenant?.nome` não é
    mais lido fora do `AuthContext`, porque o `tenant` do contexto vira um estado sem leitor e uma
    armadilha para código futuro (`AuthContext.tsx:32,61`). Complementar com um comentário no próprio
    `AuthContext`. Atualizar também o comentário `mensagensWhatsApp.ts:33`, que ainda cita o
    `AuthContext` como fonte.

### Correções de citação e padrão (não mudam o desenho)

14. A P9 cita o gate em `lib/`, mas o arquivo é `apps/painel/src/sessao.gate.spec.ts`. O conteúdo
    confere: G2 proíbe `setQueriesData`, e não `setQueryData`. `usePersonalizacao.ts:20,29,37` já usa o
    mesmo padrão. `limparDadosDaSessao` (`lib/sessao.ts:87-91`) remove tudo menos `AUTH_ME`.
15. Os services do repo usam `execute()` (`apps/api/CLAUDE.md:49`), não `executar`. Registrar no
    `container.ts`.
16. Declarar `onDelete` na relação `HistoricoNomeEstabelecimento → Tenant`. O `User` usa `Cascade`.
    Para uma tabela append-only, avaliar se `Cascade` é o desejado (apagar o tenant apaga o rastro)
    e registrar a decisão.
17. O gate append-only cita o padrão de `core/admin/routes.gate.spec.ts:213-234`, mas o helper
    `fontes` é local àquele arquivo (`:25,34,83`). Copiar ou extrair o helper; a task deve dizer qual.
18. O contracts organiza os temas em arquivos próprios (`cadastro.ts`, `slug.ts`, `senha.ts`) com
    `*.spec.ts` ao lado (`packages/contracts/src/core/`). Pôr o `NomeEstabelecimento` em
    `estabelecimento.ts` + `estabelecimento.spec.ts`, e não direto no `index.ts`, segue o padrão e
    resolve o vago "onde a suíte de contracts mora". O Z6 e o teste de cadastro existente
    (`cadastro.spec.ts:104`) continuam válidos.
19. Numeração: `core/0016` convive com `module:agendamento/0016-contato-consumidor`, que já está
    mergeada e que o `roadmap.md:104,120` chama de "spec 0016". A numeração por eixo é legítima, mas
    commits `feat(0016)` e referências no roadmap ficam ambíguos. **Ajuste:** usar `core/0016` nas
    mensagens e no item novo do roadmap.

## Premissas atacadas e que se mantiveram

- **Contrato / `OnboardingInput`:** continua `ZodEffects`. O `superRefine` lê
  `valor.nomeEstabelecimento` já aparado, o que é neutro para `problemasDaSenha`
  (`contracts/src/core/index.ts:262-268`). O `zodResolver` (`OnboardingPage.tsx:51`) aceita
  `ZodEffects` e devolve os valores parseados, ou seja, aparados. O `trim` em
  `IniciarCadastroService.ts:107,114,134` fica redundante e inofensivo. O `.strict()` só entra no
  `AlterarNomeEstabelecimentoInput`, e o RHF com um único campo `nome` não envia chaves extras.
- **api:** `/estabelecimento` está livre, e `core/tenants/` só tem o `TenantAtivoService`. A ordem
  `ensureAuthenticated → withTenant → ensurePapel → rateLimitNome` está correta, e o suspenso recebe
  404 antes do 403. A versão é express-rate-limit 7.5.1. Os mocks usam `vi.mock` do client com
  `$transaction(cb(tx))`. O H5 é expressável via `usuarioDaSessao({ role })`
  (`shared/testing/sessao.ts:52-60`). P3–P8 foram confirmadas.
- **Invariantes:** isolamento garantido por construção (sem campo de tenant no body, `where` por
  `req.tenant.id`, `tenantId` + índice na tabela nova). O enquadramento sem entitlement é coerente
  com `/assinatura`. A superfície pública não ganha rota, e o dado exibido nela fica mais estrito.
- **Produto:** o nome no painel tem um único consumidor, `ReservaDetalheSheet.tsx:28,36-37`. O
  cabeçalho mostra `user.nome` (`AppLayout.tsx:82`). Nada mais fica desatualizado depois de
  renomear. O D1 (card atrás do paywall) é aceitável: `ExigeAssinatura` cobre `personalizacao`
  (`routes.tsx:135-142`), a rota fica pronta para uma tela de conta, e o R3 registra o custo. O
  `ReservaDetalheSheet` lendo a query nova também atenua o item 74 do roadmap (a query refaz com o
  tenant do cookie atual).
- **Senha × nome:** `RedefinirSenhaService.ts:113-117` usa `tenant.nome` como contexto da política
  de senha. Renomear não invalida senhas existentes, e a regra só vale na próxima troca. É neutro.

## Para virar GO

Aplicar 1–5 no plan/tasks. Decidir e registrar 7, 8, 9 e 12 (aceitar é uma resposta válida). O
restante pode entrar na implementação.
