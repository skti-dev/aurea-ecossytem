# [0018] Link público indisponível — erro permanente no `agendar`

- Status: aprovada
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [ ] api [ ] painel [x] agendar [ ] contracts [ ] ui

> Origem: itens **#60** e **#61** da seção N do `roadmap.md`, levantados pelo Augusto durante o
> teste funcional manual da **core/0010**. Os dois têm a mesma raiz e a mesma tela, por isso uma
> spec só.
>
> ⚠️ **A core/0010 é o que tornou isto alcançável.** A alavanca de suspender estabelecimento
> entrou em produção com interface, e suspender um tenant faz o link público dele responder
> `404 TENANT_NOT_FOUND` **para sempre**. Antes da 0010 esse estado exigia um `curl`; agora é um
> botão.
>
> **Revisão 3** — a rev. 2 incorporou os 5 bloqueantes e os 11 ajustes do `critique.md`; esta
> incorpora o **NO-GO da invariante 2** apontado pelo `invariantes-guard.md`. Os pontos das duas
> revisões estão marcados com 🔧.
>
> 🔴 **O que mudou de desenho na rev. 3, e é a lição da feature:** *"não re-tentar esta tentativa
> agora"* **não é** *"nunca mais buscar"*. A rev. 2 usava um predicado só para as duas perguntas
> e, com isso, congelava estados que o **servidor** muda sozinho — quebrando a invariante 2 em
> três cenários. A correção **simplifica**: só o `retry` olha para "erro permanente".

## Problema / motivação

Um consumidor-final abre o link de agendamento de um estabelecimento suspenso. Ele não fez nada
errado, o link dele está correto, e ele não tem como saber de nada disso. Hoje a tela reage a
essa situação de três formas erradas ao mesmo tempo.

### Defeito A — a política de re-tentativa trata veredito permanente como falha passageira

`apps/agendar/src/main.tsx:9` é `new QueryClient()`, sem `defaultOptions`. Com
`@tanstack/react-query` **5.101.2** (instalado), isso significa `retry: 3` com backoff
exponencial, `refetchOnWindowFocus: true`, `refetchOnReconnect: true` e `staleTime: 0` —
aplicados a um `404` que **nunca vai virar `200`**.

⚠️ **O `apps/admin` é o único dos três apps web que configura o `QueryClient`**, e configurou com
o motivo escrito (`apps/admin/src/main.tsx:13-41`; `retry: false` em `:24`,
`refetchOnWindowFocus: false` em `:38`). O `agendar` e o `painel` herdam os padrões.

**Medido no navegador**, com `barbearia-do-ze` suspenso e a api respondendo `404
TENANT_NOT_FOUND` em ambas as chamadas:

| | |
|---|---|
| Requisições a `/servicos` e `/personalizacao` | 2, uma de cada |
| Status e duração | `404` em ~95ms as duas |
| Requisições nos 115 segundos seguintes | **zero** |
| Estado da tela ao fim | **"Carregando…"** |

🔴 **O fluxo de agendamento nunca chega ao estado de erro.** Enquanto as re-tentativas não se
esgotam, o status da query permanece `pending`, então `AgendarPage.tsx:239` renderiza
`<Carregando />` e o ramo `servicos.isError` nunca acontece. Sem mensagem, sem botão "Tentar
novamente", sem saída — um spinner eterno.

⚠️ **Essa medição foi feita com a aba em segundo plano** (`document.visibilityState: "hidden"`),
e com a aba oculta o retryer **pausa** — verificável na fonte instalada (`retryer.js:42`,
`canContinue = () => focusManager.isFocused() && …`; `:97` `return canContinue() ? void 0 :
pause()`). Com a aba **visível**, o Augusto observou o oposto: as chamadas se repetem e não
param. **Essa metade não foi reproduzida** — o painel de navegador da sessão não podia ser
exibido, e o próprio screenshot falha dizendo que a página não está compondo quadros. Fica
registrada como observação do Augusto, não como medição.

**Mesma causa, dois sintomas opostos conforme a aba esteja à vista.** Ambos inaceitáveis:
oculta, a pessoa espera para sempre; visível, a api apanha de graça.

✅ 🔧 **Fechado depois da implementação (2026-08-19).** Com a correção no ar, o Augusto conferiu
**com a aba à vista** e as chamadas **cessam**. Não há um segundo laço por baixo: a causa era
inteiramente a descrita aqui, e a metade "visível" era a mesma amplificação — `retry: 3` com
backoff exponencial (1s, 2s, 4s), dobrada pelo `React.StrictMode` em dev, o que dá ~16
requisições escalonadas por vários segundos e **lê como "não param"** em quem observa o painel de
rede. Ver §Riscos 2.

🔧 **A página de token não sofre disto, e a primeira redação errou ao dizer que sim.** Ver
Defeito D.

### Defeito B — a mensagem culpa o visitante

`apps/agendar/src/lib/format.ts:52` mapeia `TENANT_NOT_FOUND` → **"Link de agendamento
inválido."**

A api responde `"Estabelecimento inválido **ou suspenso**."` (`withTenant.ts:23-27`), e depois da
core/0010 a segunda hipótese é a provável. Dizer "seu link é inválido" para quem tem um link
perfeitamente válido manda a pessoa procurar um erro que não existe — reenviar, pedir o link de
novo, desconfiar do próprio WhatsApp. A frase resolve nada e desloca a culpa.

### Defeito C — o erro aparece dentro do esqueleto de um fluxo que não existe

Hoje o `404` renderiza uma **caixa de erro dentro da tela de agendamento**: o título "Escolha o
serviço" aparece normalmente, com o erro embaixo, como se faltasse carregar uma lista de um fluxo
que segue de pé. Não segue: não há nada a agendar.

✅ **O padrão certo já existe no código.** O `AgendamentoIndisponivel` (spec do módulo 0004)
troca a **página inteira** quando a api devolve `402 ENTITLEMENT_REQUIRED`, e o docstring dele
explica a decisão em termos que valem palavra por palavra aqui:

> *"Antes desta spec o consumidor-final recebia um toast com uma frase que não explica nada, não
> oferece saída e ainda insinua que ele fez algo errado."*

`TENANT_NOT_FOUND` está exatamente onde `ENTITLEMENT_REQUIRED` estava antes da 0004.

### Defeito D — a página de token falha de um jeito **diferente**, e por isso escapa da correção óbvia

🔧 **Correção da primeira redação.** As duas telas do app usam flags diferentes:

| | flag | arquivo |
|---|---|---|
| Fluxo de agendamento | `isPending` | `AgendarPage.tsx:239` |
| Página de token | **`isLoading`** | `ReservaTokenPage.tsx:38` |

E `isLoading = isPending && isFetching` (`queryObserver.js:310`). Com o retryer pausado,
`fetchStatus` é `"paused"` → `isFetching` é `false` → **`isLoading` é `false`**. A página de
token **não gira**: cai direto em `ReservaTokenPage.tsx:45` (`reserva.isError || !reserva.data`)
e mostra uma **caixinha vermelha** com "Link de agendamento inválido." — sem botão de tentar de
novo, sem saída.

⚠️ **Consequência para o desenho:** corrigir só a política de requisição não faz nada por esta
tela. Ela já não está presa; ela está no **Defeito B**, dentro de uma caixa de erro que a decisão
**D2** proíbe. Ela precisa dos critérios **6 e 7** tanto quanto a outra.

## Decisões

| | Decisão | Por quê |
|---|---|---|
| **D1** | A mensagem **não distingue** "não existe" de "suspenso" | Ver §Invariante 3. Distinguir acrescentaria um oráculo onde a api hoje não tem nenhum. |
| **D2** | Página inteira, não caixa de erro | Precedente do `AgendamentoIndisponivel` (0004). Não há fluxo a mostrar. |
| **D3** | `apps/painel` fica **fora** | Superfície privada, perfil de risco diferente: lá o `401` já tem fluxo próprio e não existe link público que possa ficar permanentemente quebrado na mão de um anônimo. Item próprio no roadmap — ver §Escopo. |
| **D4** | O botão "tentar de novo" **continua existindo**, e vem acompanhado de uma saída que funciona | Tirar re-tentativa automática não é tirar a saída manual. Ver **D7** e o crit. 7. |
| **D5** | 🔧 A política vale **só para `queries`**. `mutations` seguem `retry: 0` | `criarHold` e `confirmarReserva` são **POST não-idempotente**. ⚠️ O dano decisivo é no **`confirmar`**, não no `hold` — ver §Invariante 3. |
| **D6** | 🔧 O guard do `404` mora no **`TemaTenant`**, não no `AgendarPage` | Cobre as **duas** rotas de uma vez. Ver abaixo. |
| **D7** | 🔧 O `AgendamentoIndisponivel` **ganha o botão de re-tentar** | Continua valendo — mas deixou de ser a **única** auto-cura do `402` depois da rev. 3, que devolveu o refetch. Ver §Invariante 2. |

### D6 em detalhe — por que o guard do 404 vai para outro lugar que o do 402

O comentário de `AgendarPage.tsx:90-95` explica que a detecção do `402` **não** ficou no
`TemaTenant` *justamente porque a página de token sobrevive pela carve-out* — derrubá-la ali
mataria a tela de quem só quer consultar a reserva que já tem.

⚠️ **Para o `TENANT_NOT_FOUND` essa razão não existe.** `withTenant` derruba as duas superfícies
igualmente (ver Defeito D e §Riscos 1). Logo o guard do 404 **pode e deve** morar no
`TemaTenant`, que já monta `usePersonalizacao` nas duas rotas (`TemaTenant.tsx:24-26`) — um único
guard cobrindo os critérios 6 e 11.

Quem seguir o precedente do 402 **ao pé da letra** vai replicá-lo no `AgendarPage` e deixar a
página de token sem implementação. É por isso que isto é decisão, e não detalhe de plano.

## Resultado esperado (critérios de aceite)

### Política de requisição

1. `apps/agendar/src/main.tsx` passa a construir o `QueryClient` com `defaultOptions` explícitas,
   e o **porquê fica em comentário** — no formato do `apps/admin/src/main.tsx:13-41`.
2. 🔴 **Em `queries`, `retry` não re-tenta `4xx`.** `400`, `402`, `404` e `429` são vereditos do
   servidor sobre a requisição: re-tentar não muda a resposta e só gasta os dois lados. A decisão
   é por **status HTTP**, não por `code`, para que um código novo da api não caia em laço por
   omissão.
3. Em `queries`, `5xx` e erro de rede **continuam** re-tentando, com teto baixo (sugestão: 2).
   Esses sim são passageiros.
4. 🔴 🔧 **`mutations` permanecem `retry: 0`, e a spec exige que isso esteja escrito.**
   `useCriarHold` e `useConfirmarReserva` (`useAgendamento.ts:54-65`) são **POST não-idempotente**:
   um request que chegou e cuja resposta se perdeu vira **hold duplicado**, e o anti-abuso conta
   por item (`CriarHoldService.ts:181-190`, `incrementarPorIp(..., resolvidos.length)`), então o
   consumidor **se auto-bloqueia** com `MUITOS_HOLDS` tentando marcar um horário.
   ⚠️ O default da biblioteca já é `retry: 0` para mutations (`mutation.js:83`) — o risco não é
   mudar, é **arrastar** a política dos crits. 2-3 para dentro de `mutations` por descuido de
   escrita. O crit. existe para tornar o descuido visível.
5. 🔴 🔧 **`erroPermanente` governa o `retry` e SÓ o `retry`.** `refetchOnWindowFocus`,
   `refetchOnReconnect`, `refetchOnMount` e `retryOnMount` ficam nos **defaults** — eles são o
   único caminho de auto-cura quando o servidor muda de ideia, e o servidor muda de ideia
   sozinho:

   | código | o que muda sem ação nenhuma do cliente | evidência |
   |---|---|---|
   | `402` | o lojista paga; o webhook do Stripe vira o status | `EntitlementsService.ts:96-103` — `situacaoDaLinha(sub, new Date())` |
   | `404` | a SeabraTech reativa o tenant — a alavanca é reversível | `AlterarStatusTenantService` (core/0010) |
   | `429` | a janela de 60s rola | `rateLimitPublico.ts:11-12` |

   Só o `400 VALIDATION_ERROR` é permanente de verdade para uma entrada fixa.
   ⚠️ **Congelar o refetch quebra a invariante 2 em três cenários** — ver §Invariante 2. E é
   desnecessário: com o `retry` desligado para erro permanente, **um foco de janela custa 1
   requisição por query, não 4**. A patologia era a *amplificação* e o estado de erro que nunca
   chegava, não o refetch, que é o comportamento normal de qualquer SPA.
   🔴 **`retryOnMount: false` é o mais perigoso dos quatro e não pode ser usado aqui:**
   `queryObserver.js:444-448` — query em erro, **sem `data`**, com `retryOnMount → false` **nunca
   mais busca no mount**. É congelamento definitivo, não adiamento.
6. A justificativa de manter o refetch: os slots **não têm nenhum outro mecanismo de frescor** —
   não há `invalidateQueries`, `refetchInterval` nem `staleTime` neles em `apps/agendar/src`.
   ⚠️ **Mas isto é conforto, não correção**, e a spec não deve fingir o contrário: no fluxo de
   carrinho o horário escolhido fica **sem hold** até `finalizar()`
   (`AgendarPage.tsx:105-113,128-145`), e o refetch **não revalida os itens do carrinho**. Quem
   defende de verdade é o servidor (`CriarHoldService.ts:159,171` → `SLOT_INDISPONIVEL` /
   `SLOT_EM_HOLD`), já com texto claro em `format.ts:48-49`.
7. 🔴 **Nenhuma tela pode ficar presa em "Carregando…" diante de um erro permanente**, e toda
   tela terminal **explica e oferece uma ação**. Hoje o fluxo de agendamento falha na primeira
   metade (Defeito A) e a de indisponibilidade falha na segunda (ver crit. 12).

### As telas

8. 🔧 O guard de `TENANT_NOT_FOUND` mora no **`TemaTenant`** (decisão **D6**) e troca a **página
   inteira**, no padrão do `AgendamentoIndisponivel` — cobrindo as **duas** rotas do app.
9. O texto é o do Augusto: **"Infelizmente esse link não está disponível por enquanto, tente
   novamente mais tarde"**, com o botão de **tentar de novo** e — 🔧 — **uma saída que funciona**:
   sugerir contato direto com o estabelecimento, como faz `AgendamentoIndisponivel.tsx:51-54`.
   ⚠️ O botão sozinho não serve a quem quer **cancelar** uma reserva num estabelecimento
   suspenso: ele não vai funcionar enquanto durar a suspensão. A **D2** invoca o precedente do
   `AgendamentoIndisponivel`; o precedente **inclui** essa saída, e a primeira redação a
   descartou.
   ⚠️ O "por enquanto" é escolha, não acaso: é verdadeiro nas duas causas possíveis e não promete
   prazo.
10. 🔴 **A tela não diz o motivo, e não tem como dizer.** Não menciona suspensão, assinatura,
    pagamento nem existência do estabelecimento. Ver D1 e §Invariante 3.
11. **Mobile-first**, como manda o `apps/agendar/CLAUDE.md` — a superfície pública é usada no
    telefone. ⚠️ Escrito porque a redação original desta spec veio logo depois da core/0010, que
    é a exceção **desktop-first** do ecossistema.
12. 🔧 O `402 ENTITLEMENT_REQUIRED` continua indo para o `AgendamentoIndisponivel` — **e ele
    ganha o botão de re-tentar** (decisão **D7**). Ver §Invariante 2: sem o botão, os crits. 2 e
    5 transformam aquela tela num estado morto.
13. 🔧 **A tela nova é sempre neutra — e garantir isso dá trabalho, ao contrário do que a rev. 2
    supunha.** É verdade que `/personalizacao` falha junto no `404` (`publicRoutes.ts:54` monta
    `withTenant` antes de tudo). **Mas um refetch que falha mantém `state.data`**: se o tenant
    for suspenso *depois* de a personalização ter carregado, `data` continua com a marca dele e
    `error` passa a ser o `404`. Sem cuidado, a tela de "link indisponível" sai **tingida com a
    marca do estabelecimento suspenso** — e o botão `variant="outline"` usa `primaria-*`
    (`packages/ui/src/button.tsx:22,38`).
    ⇒ **O guard limpa a rampa de CSS vars explicitamente** antes de renderizar a tela. Achado
    **A1** do `invariantes-guard`.
14. 🔧 **A rota do token (`/:tenantSlug/reserva/:token`) recebe os critérios 8 e 9, não só a
    política.** Ver Defeito D: ela não está presa em carregamento, está numa caixa de erro com o
    texto que culpa o visitante. Corrigir só a política a moveria de um defeito para o outro.

## Escopo

### Dentro
- `apps/agendar/src/main.tsx` — a política do `QueryClient`, com o porquê escrito.
- Uma função pura de decisão ("este erro é permanente?"), separada da configuração — para poder
  ser testada sem montar componente.
- A tela de link indisponível, o guard no `TemaTenant` e o mapeamento do `TENANT_NOT_FOUND`.
- 🔧 O **botão de re-tentar no `AgendamentoIndisponivel`** (D7).
- As duas rotas do app.
- ⚠️ 🔧 **A primeira suíte de testes do `apps/agendar`, incluindo a dependência.** O app **não
  tem `vitest`** nas devDependencies e **não tem script `test`** — só `lint` e `typecheck`. A
  tarefa é acrescentar os dois, não "criar um arquivo".
  *(É a repetição literal do achado **B5b** do critique da core/0010, que pegou o mesmo buraco no
  `apps/admin`.)*

### Fora (declarado, com motivo)
- **`apps/painel`** — decisão **D3**. Mesmo defeito, superfície diferente.
  ⚠️ 🔧 O item **#60** do roadmap declara escopo *"agendar (+ painel)"*. Esta spec fecha **só a
  metade `agendar`**: é preciso **abrir o item do painel antes** de marcar o #60, senão o painel
  some da fila sem nunca ter sido corrigido. O **#61** é coberto por inteiro e fecha limpo.
- **Mudar `withTenant`** — o `404` para tenant suspenso é a alavanca funcionando, e é decisão
  **já tomada e travada por teste** (ver §Riscos 1). Esta spec **não** toca a api.
- **Distinguir suspenso de inexistente** — D1, e é invariante, não preferência.
- **Fechar o oráculo parcial `200`/`402`/`404`** — resíduo pré-existente, ver §Invariante 3.
- **Avisar o lojista ou o consumidor-final da suspensão** — item aberto desde a **core/0008**.
- **Testes de componente (jsdom/RTL)** — segue fora em todos os apps web, como a core/0010
  declarou.

## Invariantes (obrigatório — ver `system/invariantes.md`)

### 1. Isolamento por tenant

**Nada muda, e nada pode mudar.** O tenant continua vindo exclusivamente do `:tenantSlug` do
link, resolvido pela api em `withTenant`. Esta spec mexe em **política de re-tentativa e texto de
tela** — não toca resolução de tenant, não acrescenta parâmetro e não lê nada que a api já não
devolvesse. Uma tela que erra menos não alcança dado de outro tenant.

### 2. Entitlement

**Nenhuma exceção nova e nenhuma removida.** O `402` continua sendo emitido por
`ensureEntitlement` e continua caindo no `AgendamentoIndisponivel`.

🔧 **Correção da primeira redação, e ela é a mais importante desta revisão.** A redação anterior
afirmava que *"o `402` também é permanente"*. **É falso**, e agir sobre isso teria regredido o
que a 0004 entregou:

```
apps/api/src/core/subscriptions/services/EntitlementsService.ts:96-103
  const sub = await this.prisma.subscription.findUnique({...});
  return situacaoDaLinha(sub, new Date());
```

O `402` é recalculado **a cada requisição**, contra o relógio e contra o banco. O webhook do
Stripe vira o status, ou o lojista regulariza, e a **próxima** chamada responde `200` — sem
recarregar. O inverso também: um trial que vence com a aba aberta vira `200 → 402` sozinho.

E o `AgendamentoIndisponivel` **é texto estático — não tem botão nenhum**. Hoje ele **se cura
sozinho**, e só por causa do `QueryClient` cru que esta spec quer consertar: `staleTime: 0` +
`refetchOnWindowFocus: true` refazem a query errada quando a pessoa volta o foco depois de pagar.

Aplicar os crits. 2 e 5 sem mais nada trocaria um spinner eterno por uma **tela morta eterna**,
da qual só se sai com F5 — contra o crit. 12 e contra o crit. 7. Daí a decisão **D7**: dar o
botão à tela, tornando explícito o que hoje é efeito colateral de configuração padrão.

🔴 🔧 **Correção da rev. 3 — e é o NO-GO que o `invariantes-guard` levantou.** A rev. 2 não parava
no `402`: ela aplicava o predicado de "erro permanente" também aos quatro gatilhos de refetch, e
isso quebrava esta invariante em **três** cenários concretos:

- **Cenário A** — tenant suspenso, depois **reativado com a assinatura vencida**. O erro `404` de
  `["servicos", slug]` fica no cache; quando o guard desliga e o `AgendarPage` remonta,
  `useServicos` remonta **sobre o 404 velho** e, por `queryObserver.js:444-448`, **não busca**.
  `semAcesso` (`AgendarPage.tsx:97`) dá `false` e o `AgendamentoIndisponivel` **nunca aparece** —
  o consumidor cai no Defeito C, que esta spec existe para matar.
- **Cenário B** — o lojista **paga**. O botão do `AgendamentoIndisponivel` refaz `servicos`, mas
  **nada refaz `personalizacao`**: a pessoa agenda numa página sem nome, sem logo e com rótulos
  genéricos até dar F5. Hoje isso se cura sozinho no primeiro foco de janela.
- **Cenário C — a carve-out**, que o planejamento não mencionava uma única vez.
  `ensureCarveOutOuEntitlement.ts:50-56` **também emite `402`**, e os dois portões divergem: dentro
  dos 90 dias, `/personalizacao` (`comEntitlement`) responde `402` **enquanto**
  `/reservas/token/:token` (`comCarveOut`) responde `200`. Essa é a rota **feliz** da carve-out —
  é para onde o lembrete aponta. Congelar aquele `402` deixa a página do token **sem marca durante
  a janela inteira**. Passados os 90 dias, o token também responde `402` e cai na caixinha
  vermelha sem botão (`ReservaTokenPage.tsx:45-51`), que é estado morto na tela de quem **já tem
  reserva**.

⇒ **Por isso o crit. 5 governa só o `retry`.** O refetch é o único caminho de auto-cura de um
estado que o servidor recalcula sozinho, e mantê-lo custa 1 requisição por query por foco.

### 3. Endurecimento da superfície pública

Esta é a invariante que **manda** nesta spec, e ela puxa em três sentidos.

- ✅ **Reduzir re-tentativa em `queries` é endurecimento.** Um único link quebrado circulando num
  grupo de WhatsApp multiplica cada abertura por até 4 requisições por query, mais uma rajada nova
  a cada foco de aba e a cada reconexão. É amplificação de tráfego construída dentro do cliente,
  contra a superfície anônima. A correção **diminui** carga.
- 🔴 🔧 **Ligar re-tentativa em `mutations` seria o oposto, e por isso o D5 existe.** `criarHold`
  e `confirmarReserva` não são idempotentes. ⚠️ **A rev. 2 escrevia o motivo fraco:** re-tentar o
  `criarHold` **não** cria hold duplicado — os locks já estão segurados e o segundo request morre
  em `SLOT_EM_HOLD` (`CriarHoldService.ts:171`) ou `SLOT_INDISPONIVEL` (`:159`) **antes** do
  `incrementarPorIp` de `:181-190`; ele queima 2-4 dos 10/min de `rateLimitPublicoCriacao`, o que
  é ruim e não catastrófico.
  🔴 **O dano decisivo é no `confirmar`:** re-tentar um confirm que **deu certo** cai em
  `HOLD_EXPIRADO`, o `catch` de `AgendarPage.tsx:175-177` diz *"o tempo para confirmar expirou"*
  com a reserva **já confirmada**, e o `navigate` de `:174` nunca roda — **o consumidor perde o
  link da própria reserva** e vai embora achando que não agendou. Achado **A4** do
  `invariantes-guard`. Uma correção que endurecesse a leitura e afrouxasse a escrita seria pior
  que não fazer nada.
- ⚠️ 🔧 **Exposição mínima — o que o D1 realmente protege.** A redação anterior dizia que
  distinguir "suspenso" de "inexistente" permitiria varrer slugs e descobrir "quais existem e
  quais estão em apuros", e que *"a api já protege isso"*. **A segunda frase é falsa.** Com
  `comEntitlement` em todas as leituras públicas (`publicRoutes.ts:57,71,79,86,97`), varrer um
  slug hoje devolve **três** respostas distinguíveis:

  | resposta | o que revela |
  |---|---|
  | `200` | existe, ativo, assinatura valendo |
  | `402 ENTITLEMENT_REQUIRED` | **existe, ativo, e a assinatura caducou** |
  | `404 TENANT_NOT_FOUND` | não existe **ou** suspenso |

  Ou seja: "existe" já vaza para todo tenant não-suspenso, e "está em apuros" vaza literalmente,
  a 60 req/min por IP (`rateLimitPublico.ts:11-12`). **Isso é resíduo conhecido e pré-existente**,
  herdado da 0004 — declarado em §Escopo/Fora, não resolvido aqui.
  ⚠️ 🔧 **E a redução de carga vale igual para quem varre**, o que a rev. 2 não dizia: sair de ~8
  requisições por slug (2 queries × retry 3) para 2 leva a varredura pela própria app de ~7 para
  ~30 slugs/min sob o mesmo teto de 60/min. Continua legítimo declarar fora de escopo — o **piso**
  não muda, porque um `curl` já custa 1 requisição por slug e não usa a nossa app — mas dizer só
  "a correção diminui carga" seria contar metade.
  **O que o D1 protege é o par que ainda está fechado:** `withTenant.ts:23-27` é um único `throw`
  para os dois casos, mesmo `code`, mesma mensagem, mesmo status, e os dois ramos saem do mesmo
  `findUnique` (`:39`) sem trabalho adicional — nem timing distingue. A tela **não pode desfazer
  no front o que a api mantém fechado no back.**
- ⚠️ **O rate-limit da api não é tocado** e continua sendo quem defende de verdade —
  `rateLimitPublicoLeitura` roda **antes** do `withTenant` (`publicRoutes.ts:54`), então a defesa
  não depende do cliente em ponto nenhum. A política do cliente é cooperação, não defesa: quem
  ataca não usa o nosso JavaScript.
- **Sem entrada nova.** Nenhum campo, nenhum parâmetro, nenhuma superfície nova.

## Impacto por app

- **api:** nenhum. Zero mudança de código e zero mudança de comportamento observável. ✅ Nenhuma
  suíte da api assere sobre contagem de requisições do cliente ou política de retry — todas usam
  `supertest` direto contra o `app`.
- **painel:** nenhum (D3).
- **agendar:** a política do `QueryClient`, uma função pura de decisão, o guard no `TemaTenant`,
  a tela nova, o botão no `AgendamentoIndisponivel`, o mapeamento de um texto, e a primeira suíte
  de testes do app (com a dependência).
- **contracts:** nenhum. `TENANT_NOT_FOUND` já existe e já é o que a api devolve.
- **ui:** nenhum.

## Contratos de API envolvidos

Nenhum novo:

- `AppError` com `code: "TENANT_NOT_FOUND"` e status `404` (`withTenant.ts:23-27`);
- `code: "ENTITLEMENT_REQUIRED"` e status `402`, já tratado;
- os schemas públicos do módulo (`PersonalizacaoPublica`, `ServicoPublico`, …), inalterados.

## Notificações (WhatsApp / e-mail)

Nenhuma. ⚠️ **Avisar o lojista de que foi suspenso** — e, por consequência, de que o link dele
parou de funcionar — continua item aberto desde a **core/0008**. Esta spec melhora o que o
consumidor-final vê; ela **não** avisa ninguém.

## Riscos / questões em aberto

1. 🔧 **Suspender um estabelecimento derruba o autoatendimento de quem já tem reserva — e isso
   foi decidido, não esquecido.** A primeira redação tratava como pergunta aberta. Não está
   aberta: `withTenant.ts:22` recusa todo tenant não-`ativo` nas duas superfícies, e a decisão
   aparece em três lugares, o último dos quais a trava:
   - `ensureCarveOutOuEntitlement.ts:25` — *"`withTenant` roda antes e barra tenant suspenso —
     abuso continua sendo cortado na hora"*, listado como **um dos cinco argumentos que
     justificam a carve-out existir**: ela só é segura porque a suspensão continua cortando;
   - `AlterarStatusTenantService.ts:26-27` — o `404` nas rotas de carve-out está listado como
     efeito **pretendido** da alavanca da core/0010;
   - `assinatura.http.spec.ts:209` — o teste *"PRECEDÊNCIA: tenant suspenso ⇒ 404, mesmo com
     assinatura ATIVA e mesmo na carve-out"*, cujo comentário diz que existe "para que continue
     sendo" verdade.

   **O custo humano é real e fica registrado:** quem tem horário marcado num estabelecimento
   suspenso perde o cancelamento self-service. Mas reverter isso não é "uma spec da api
   pendente" — é propor derrubar um teste que existe de propósito, e enfraquecer o argumento que
   sustenta a carve-out. Esta spec garante que a tela **explique e ofereça contato** (crit. 9);
   não reabre a precedência.
2. ✅ **RESOLVIDO (2026-08-19) — a metade "as chamadas não param" não persistiu.** O risco era:
   se depois da correção o comportamento continuasse com a aba visível, haveria um segundo laço
   por baixo, e ele não estaria no `QueryClient`. A conferência foi feita pelo Augusto no teste
   funcional, **com a aba à vista**, e as chamadas **cessam** — logo **não há segundo laço**, e o
   `QueryClient` era a causa inteira.
   ⚠️ O que o risco registrava continua valendo como método: esta era a única afirmação do
   diagnóstico que a spec **não** tinha medido (a medição original foi com a aba em segundo
   plano, onde o retryer pausa), e ela foi mantida escrita como observação, não como fato, até
   alguém olhar. Ver Defeito A.
3. 🔧 **Decidir por status HTTP e não por `code`** (crit. 2) é deliberado, e o custo é menor do
   que a primeira redação dizia — mas ela também errou o fato. `4xx` transitórios **existem
   hoje**: `409 SLOT_INDISPONIVEL`/`SLOT_EM_HOLD` (`CriarHoldService.ts:159,171`), `429
   MUITOS_HOLDS` (`:189`), `409 HOLD_EXPIRADO` (`ConfirmarReservaService.ts:57,67`).
   ✅ **Todos chegam por `mutation`**, que o D5 mantém em `retry: 0` — então o crit. 2 não os
   toca. O único `4xx` transitório alcançável **por query** é o `429` do
   `rateLimitPublicoLeitura` (60/min, janela de 60s), e esse é justamente o que menos deve ser
   re-tentado automaticamente.
4. **`apps/painel` continua com o defeito** enquanto o D3 valer. O sintoma lá é menos grave, não
   inexistente. Precisa de item próprio no roadmap antes de o #60 ser fechado.
5. ⚠️ **Armadilha latente, fora do escopo:** query desabilitada em v5 tem `status: "pending"`,
   logo `isPending === true`. `useProfissionais` e `useSlots` usam `enabled`
   (`useAgendamento.ts:38,50`) e hoje só não mostram "Carregando…" para sempre por causa da
   máquina de `passo`, não de uma guarda explícita. Se o crit. 7 virar teste, cuidado: ele não é
   sobre retry.
6. **Rollback:** trivial e aditivo. Reverter o `main.tsx` volta ao `QueryClient` padrão; a tela
   nova e o botão são adições. Nenhuma migration, nenhum dado, nenhuma mudança de contrato.
