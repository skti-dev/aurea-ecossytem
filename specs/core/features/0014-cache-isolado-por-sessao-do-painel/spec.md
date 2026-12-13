# [0014] Cache do painel isolado por sessão

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

> Fecha o **#66** do `specs/system/roadmap.md`, achado **A1** do `invariantes-guard` da
> `core/0011-politica-de-requisicao-do-painel`.

## Problema / motivação

O painel guarda o que o servidor devolve no cache do TanStack Query, e **esse cache não sabe de
quem é**:

- `sair()` (`apps/painel/src/contexts/AuthContext.tsx:58-65`) só zera a chave `["auth","me"]` e o
  `tenant` local. Não há `clear()`, `removeQueries()` nem `resetQueries()` em lugar nenhum de
  `apps/painel/src`.
- Nenhuma `queryKey` leva o tenant: `useServicos.ts:10` é `["agendamento","servicos"]`, e as
  outras chaves seguem o mesmo formato (`useProfissionais`, `useReservas`, `useDisponibilidade`,
  `usePersonalizacao`, `useAgendamentoConfig`, `useAssinatura`…).
- As queries desmontadas ficam no cache pelo `gcTime` padrão (**5 minutos**), e o painel não muda
  o `staleTime` (é `0`): ao remontar, a tela **mostra o dado em cache e refaz a busca em
  paralelo**.

**Cenário:** dois lojistas no mesmo navegador (balcão compartilhado, máquina de suporte, as contas
de teste). A clica em **Sair**, B entra em menos de 5 minutos e abre Serviços. **O catálogo de A
aparece na tela de B** até o refetch voltar. O mesmo vale para a agenda (nomes e telefones de
consumidores de A), os profissionais e a configuração.

Há dois efeitos colaterais que o #66 não citava e que esta spec também resolve:

1. **A cor de A pinta o painel de B.** `TemaPainel` (`components/TemaPainel.tsx:13-14`) lê a cor da
   `usePersonalizacao()`, que vem do cache.
2. **O paywall de B é decidido pela assinatura de A.** `ExigeAssinatura` e `useModuloLiberado`
   (`components/ExigeAssinatura.tsx:20-42`) leem `useAssinatura()`, também do cache. Com A em dia e
   B vencido, B vê as telas do módulo até o refetch voltar. O inverso também acontece: com A vencido
   e B em dia, B cai no paywall por engano. A api continua sendo a autoridade (as rotas devolvem
   `402`), então isso não abre acesso a dado. Mas a tela passa a decidir com dado de outro tenant.

É a **invariante 1** do lado da UI: o `CLAUDE.md` do painel manda "nunca exponha dados de outro
tenant na UI", e hoje o painel expõe.

## Resultado esperado (critérios de aceite)

1. **C1:** ao **sair**, todo dado do servidor em cache no painel é descartado, exceto a própria
   chave de sessão (que passa a valer `null`).
2. **C2:** ao **estabelecer uma sessão** (login e confirmação de cadastro, as duas portas que chamam
   `estabelecerSessao`), o cache é descartado **antes** de a sessão nova ser gravada. Isso é defesa
   em profundidade para o caso de a saída anterior não ter passado pelo `sair()`.
3. **C3:** uma requisição de A que ainda esteja **em voo** no momento da troca não produz efeito
   nenhum na sessão de B. Isso vale para **queries** e também para **mutações**: nenhum `onSuccess`
   roda, nada é gravado no cache e não há redirecionamento. O caso concreto que motivou o critério é
   o upload de logo de A terminando depois do login de B: o `onSuccess` gravaria a personalização
   de A no cache de B (`usePersonalizacao.ts:20,29,37`, `useAgendamentoConfig.ts:14`). O mesmo vale
   para a ida ao Stripe de A, que levaria o navegador de B ao portal de cobrança de A
   (`AssinaturaPage.tsx:242-253`). Ver D5.
4. **C4:** o descarte vale para **toda** chave e não é uma lista de chaves "de tenant". Uma chave
   nova criada por feature futura já nasce coberta. Chaves globais, como `["feriados", ano]` (vêm
   da BrasilAPI), também são descartadas. Custam um refetch e não justificam uma lista de exceções.
5. **C5:** a chave de sessão **não** é removida, só sobrescrita. Removê-la desligaria o `meQuery`
   do `AuthProvider` do cache (ver D3), e o roteador continuaria achando que há sessão.
6. **C6:** o cache de **mutações** também é descartado, porque carrega as variáveis enviadas, como
   o payload de um serviço de A. ⚠️ Descartar o cache de mutações **não** cancela nada
   (`mutationCache.js:81-89`), e quem garante o C3 para mutações é a época (D5).
7. **C7:** a regra mora num módulo puro e testado (`lib/sessao.ts`), no padrão de
   `lib/retry.ts`. Um teste estrutural impede que outro arquivo toque a chave de sessão ou esvazie
   o cache. Isso fecha o caminho de uma porta nova (como o futuro fluxo de `401` do #65, ou uma
   revalidação do `me`) trocar a sessão sem limpar.

## Escopo
- **Dentro:** `sair`, `estabelecerSessao` (login + confirmação de cadastro), o módulo `lib/sessao.ts`,
  os testes de unidade e o teste estrutural.
- **Fora:**
  - **Troca de sessão em outra aba.** Se a aba 2 faz logout e login como B, a aba 1 continua com o
    cabeçalho de A, mas as buscas voltam com os dados de B (o cookie é compartilhado). Aí B vê dado
    de A misturado: as mensagens de WhatsApp para os clientes de B saem com o nome do
    estabelecimento de A (`ReservaDetalheSheet.tsx:28,36`), e as mutações da aba 1 gravam no tenant
    de B. Resolver exige comunicação entre abas (`BroadcastChannel`) ou revalidar o `me`, e a
    revalidação terá de passar por `aplicarSessao` (o teste estrutural obriga). Vira **item novo no
    roadmap**, com este texto.
  - **Logout que falha.** Se o `POST /auth/logout` cair (rede ou túnel fora), a tela vai para o
    login, mas o cookie de A continua no navegador. B dá F5 e cai no painel inteiro de A, sem aviso
    nenhum. Não é problema de cache, e sim de o `sair()` não avisar a falha. Vira **item novo no
    roadmap**.
  - **Fluxo de `401`** (#65). Quando existir, ele **deve** usar a mesma função desta spec, e o teste
    estrutural força isso.
  - **Toasts** abertos no momento da saída. São efêmeros (somem sozinhos), vivem em estado React e
    não no cache, e o texto deles é confirmação de ação ("Serviço salvo"), não listagem de dado.
  - **`tenantId` nas chaves.** Descartado, ver D1.

## Decisões

- **D1: limpar na fronteira, e não escopar as chaves por tenant.** Pôr `tenantId` nas chaves:
  (a) mexe nos 9 hooks **e** em cada `invalidateQueries` por prefixo; (b) mantém os dados de A **na
  memória** por 5 minutos, invisíveis mas presentes; (c) não tem de onde tirar o tenant depois de um
  F5, porque o `me` devolve `UserPublic` sem `tenantId` (`packages/contracts/src/core/index.ts:184-189`)
  e o `tenant` do `AuthContext` só é preenchido no login. Escopar só seria correto por construção se
  toda chave nova lembrasse do escopo. Limpar na fronteira cobre chave nova sem ninguém precisar
  lembrar de nada.
- **D2: a regra é "tudo menos a sessão", e não uma lista de chaves a limpar.** Uma lista de chaves
  do tenant falharia por omissão: a próxima chave criada não estaria nela.
- **D3: `removeQueries` com predicado, e não `queryClient.clear()`.** `clear()` removeria também
  `["auth","me"]`. O `useQuery` do `AuthProvider` continuaria apontando para o objeto de query
  removido e só voltaria ao cache numa próxima renderização. Depois de um F5, `tenant` já é `null`
  e `setTenant(null)` não renderiza de novo. Nesse caminho, `sair()` deixaria o usuário "logado" na
  tela. Por isso a chave de sessão é preservada e sobrescrita.
- **D4: a remoção basta para cancelar o que está em voo.** Na `@tanstack/query-core` 5.101.2,
  `QueryCache.remove` chama `query.destroy()`, que chama `this.cancel({ silent: true })`
  (`build/modern/queryCache.js:39-48`, `query.js:86-89`). A resposta que chega depois vai para um
  objeto que já não está no cache. Um teste trava esse comportamento, para que um upgrade da lib
  que o mude quebre o teste em vez de reabrir o vazamento. **Isto vale só para queries.** Uma
  mutação não tem `cancel`, e o `onSuccess` do hook roda mesmo fora do cache (`mutation.js:115-128`).
  Esse caso é o D5.
- **D5: época de sessão no cliente HTTP (NO-GO da primeira rodada de validadores).** `lib/sessao.ts`
  mantém um contador que `aplicarSessao` incrementa. Um interceptor de request em `lib/api.ts`
  carimba em cada requisição a época em que ela saiu. Um interceptor de response, **registrado
  antes** dos de `402`/`404`, rejeita toda resposta (de sucesso ou de erro) cujo carimbo difere da
  época atual, com um erro próprio, `RespostaDeOutraSessao`. Com isso, a mutação de A cai no
  `catch`, o `onSuccess` não roda, o `window.location.assign` do portal do Stripe não roda, e um
  `402` tardio de A não desvia B para `/assinatura`.
  - **Por que no cliente HTTP e não nos hooks.** A outra opção era trocar os quatro `setQueryData`
    de `onSuccess` por `invalidateQueries`. Isso fecharia o cache, mas não o redirecionamento do
    Stripe nem o desvio de `402`, e custaria um GET extra a cada salvamento. A época cobre todo
    efeito de resposta tardia num lugar só, inclusive os que forem criados depois.
  - **Descartar a resposta, sem abortar a requisição.** A requisição de A segue até o servidor: o
    salvamento de A acontece como A pediu. O que muda é que a sessão de B não vê a resposta.
    Abortar no meio de um upload deixaria A sem saber se salvou, por um motivo que não tem nada a
    ver com o salvamento.
  - **A ordem das portas funciona.** `login`, `logout` e a confirmação de cadastro recebem a
    resposta **antes** de `aplicarSessao` subir a época. Não é possível intercalar: uma resposta
    que passou pelo interceptor roda o `onSuccess` nos microtasks seguintes, e a troca de sessão
    exige um evento do usuário (ou a resposta de outra requisição, que também é carimbada).
- **D7: a troca de sessão também remonta a árvore (R2-2 da revisão 2 do guard).** A época
  protege respostas, mas não protege um diálogo de confirmação que ainda espera um clique. O
  `AuthProvider` renderiza os filhos sob uma `key` que muda a cada troca. Isso descarta os confirms
  pendentes e todo o estado local das telas.
- **D8: revalidar o `me` também passa pela troca (R2-1 da revisão 2 do guard).** O `queryFn` do
  `me` compara o `id` devolvido com o que está em cache, e se for outro, limpa.
- **D6: o erro de época é permanente e tem texto.** `erroPermanente` (`lib/retry.ts`) o reconhece,
  para que nenhuma query re-tente. A mensagem, em PT-BR ("A sessão foi trocada. A ação anterior
  não foi exibida."), aparece se uma tela desmontada ainda chamar `toast.erro(mensagemErro(e))`.
  Suprimir esse toast exigiria mexer em todo `catch` do painel. O texto não revela nada de A e diz
  a verdade.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** é o objeto da spec. O servidor já isola por `req.user` e continua
  intocado. O que muda é que o cliente deixa de manter dado de um tenant atravessando a troca de
  sessão.
- **Entitlement:** nenhuma rota nova nem alterada. Efeito colateral positivo: a decisão de paywall
  da UI (`ExigeAssinatura`) deixa de poder usar a assinatura de outro tenant.
- **Superfície:** privada (painel). Sem rota pública, sem mudança de api.

## Impacto por app
- api: nenhum.
- painel: `lib/sessao.ts` (novo), `lib/api.ts` (interceptores de época), `lib/retry.ts` (erro de
  época é permanente), `contexts/AuthContext.tsx` (usa o módulo), `lib/sessao.spec.ts`,
  `lib/api.sessao.spec.ts` e `sessao.gate.spec.ts` (novos).
- agendar: nenhum. O agendar é anônimo e não tem troca de sessão.
- contracts (@aurea/contracts): nenhum.

## Contratos de API envolvidos
Nenhum. `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` e a confirmação de cadastro seguem
como estão.

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos / questões em aberto
- **R1: custo de refetch.** Depois do login tudo é buscado de novo, inclusive feriados. Hoje isso já
  acontece na primeira carga, então o custo não é novo.
- **R2: `apps/admin`.** Tem sessão em memória (bearer), e recarregar ou sair desmonta o provider. O
  cache dele é um `QueryClient` de módulo e sobrevive ao logout sem F5. O admin cruza tenants de
  propósito e é operado só pela SeabraTech, então o vazamento entre admins não é da mesma
  natureza. O caso **não** é coberto aqui e fica registrado para avaliação.
