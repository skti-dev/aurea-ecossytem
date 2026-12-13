# Tarefas — [0011] Política de requisição do painel

> Primeira tarefa: criar a branch `feat/0011-politica-de-requisicao-do-painel` a partir da sprint
> atual.

## contracts (@aurea/contracts)

Nada. A feature não atravessa a fronteira cliente/servidor (`plan.md` §Mudanças no contrato).

## api

Nada. Nenhum arquivo de `apps/api` é tocado.
⚠️ Se aparecer um no diff, alguém saiu do escopo.

## painel

### `p-1` — a suíte passa a existir
- [x] `vitest: ^2.1.1` em `devDependencies` do `apps/painel/package.json` — **mesma versão** do
      `admin` e do `agendar`, não a mais nova.
- [x] `"test": "vitest run"` em `scripts`, na mesma posição em que está nos outros dois
      (depois do `typecheck`).
- [x] 🔧 Acrescentar a linha do `test` ao §Comandos do `apps/painel/CLAUDE.md`, que hoje lista só
      `dev`, `build` e `typecheck` (ajuste **C2** da crítica).
- **Aceite:** `pnpm --filter @aurea/painel test` executa o vitest — em vez de falhar com "script
  não encontrado".
- ⚠️ **O exit 1 com _"No test files found"_ é o esperado NESTA etapa** e some no `p-4`. Ajuste
  **C4** da crítica: `turbo.json` tem a task `test` e a raiz mapeia `"test": "turbo run test"`,
  então a partir daqui o `pnpm test` da **raiz** inclui o painel. ⇒ **`p-1` a `p-5` entram no mesmo
  commit**, para a árvore nunca ficar num estado em que a validação da raiz reprova.
  🔴 **Não** resolver isso com `--passWithNoTests`: a flag mascararia uma suíte que sumiu, que é
  exatamente o que a DoD existe para pegar.
- 🔴 **Não criar `vitest.config.ts`** — o vitest herda o `vite.config.ts` (`plan.md` P2).
- 🔴 **Não tocar o array `types` do `tsconfig.json`** — o do painel é idêntico ao do `agendar`, e o
  comentário do `admin` explica por que só *ele* precisa de `node` (`plan.md` P3).

### `p-2` — `statusErro` em `lib/erros.ts`
- [x] Acrescentar `statusErro(e: unknown): number | undefined`, lendo `response.status`, **ao
      lado** do `codigoErro` (`:12`) — não num `format.ts` novo, que o painel não tem.
- [x] Docstring curta no padrão dos vizinhos, dizendo para que serve e que `undefined` significa
      "a resposta não chegou".
- **Aceite:** `mensagemErro` e `codigoErro` seguem intactos; `pnpm --filter @aurea/painel typecheck`
  limpo.

### `p-3` — `lib/retry.ts`
- [x] Criar com `erroPermanente(erro: unknown): boolean` — `undefined` de status ⇒ `false`
      (transitório); `400 ≤ status < 500` ⇒ `true`.
- [x] `TETO_TRANSITORIO = 2` como constante nomeada, com o porquê do `2` (`retryer.js:89,94`:
      `falhas` é incrementado **depois** do teste, então `< 2` são 2 re-tentativas / 3 requisições).
- [x] `OPCOES_PADRAO` com `queries.retry` (o predicado + o teto) e `mutations.retry: 0`.
- [x] 🔴 **`satisfies DefaultOptions`** no objeto, com o comentário explicando que sem ele o
      react-query ignora a chave em silêncio e a feature vira no-op **com a suíte verde**.
- [x] 🔴 **Nenhum outro campo em `queries`.** `refetchOnWindowFocus`, `refetchOnReconnect`,
      `refetchOnMount` e `retryOnMount` ficam no default; `retryOnMount: false` é **proibido**.
      Comentar o porquê (auto-cura do `402`/`404` que o servidor recalcula sozinho).
- [x] Comentário no bloco `mutations` dizendo que `0` já é o default (`mutation.js:83`) e que o
      bloco existe contra o **arrasto** da política das `queries`, com os exemplos não-idempotentes
      (`useReservas.ts:35,40`).
- **Aceite:** `typecheck` limpo. Escrever `retry` fora de `queries` deve **reprovar** o typecheck —
  é o teste manual de que o `satisfies` está fazendo efeito.
- **Invariante:** entitlement (o escopo do predicado) + superfície (o `retry: 0` das mutations).

### `p-4` — `lib/retry.spec.ts`: `erroPermanente`
- [x] Helpers `erroApi(status, code)` e `erroDeRede()` (objeto **sem** `response`).
- [x] `4xx` ⇒ permanente: `401 UNAUTHENTICATED` e `401 SESSAO_REVOGADA` **nomeados**, por serem o
      caso motivador do painel (spec §D4); mais `404 RESERVA_NOT_FOUND` (recurso apagado em outra
      aba), `402 ENTITLEMENT_REQUIRED` e `400 VALIDATION_ERROR`.
- [x] `5xx` ⇒ transitório: `500` e `503`.
- [x] 🔴 **erro de rede ⇒ transitório** — o caso que uma implementação por `code` erraria em
      silêncio, com o comentário dizendo isso.
- [x] `undefined` e `null` não explodem e contam como transitórios.
- **Aceite:** `pnpm --filter @aurea/painel test` verde.

### `p-5` — `lib/retry.spec.ts`: `OPCOES_PADRAO`
- [x] `queries.retry` não re-tenta permanente já na falha `0`; re-tenta transitório até `2` e para.
- [x] 🔴 **`expect(Object.keys(OPCOES_PADRAO.queries)).toEqual(["retry"])`** — o teste que trava o
      escopo do predicado.
- [x] 🔴 Um caso por gatilho de refetch afirmando que a chave **não existe**
      (`refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount`, `retryOnMount`), com o
      motivo de cada um no nome do teste — `retryOnMount` marcado como **PROIBIDO**.
- [x] `mutations.retry === 0` e **não é função** (não herdou o predicado das queries).
- **Aceite:** suíte verde. Acrescentar `refetchOnWindowFocus: false` ao `retry.ts` deve fazer
  **dois** testes falharem — a prova de que a trava funciona.
- **Invariante:** entitlement — é a materialização do `NO-GO` que o `invariantes-guard` levantou
  na 0018.

### `p-6` — ligar no `main.tsx`
- [x] `new QueryClient({ defaultOptions: OPCOES_PADRAO })` em `main.tsx:10`, com o import.
- [x] Nada mais no arquivo muda: a árvore de providers fica idêntica.
- **Aceite:** `typecheck`, `lint` e `build` do painel limpos.

## agendar

Nada.
⚠️ `apps/agendar/src/lib/retry.ts` e `retry.spec.ts` **não** são movidos, renomeados nem editados.
A regra é **portada**, e a duplicação é deliberada (spec §Riscos 3).

## specs

### `p-7` — fechar o #64
- [x] Marcar o **#64** como `☑` em `specs/system/roadmap.md`, com o ponteiro para
      `core/0011-politica-de-requisicao-do-painel`.
- [x] Registrar, no corpo do item, as duas correções de rumo que esta spec fez e que o #64 errava:
      (a) o caso motivador do painel é o **`401`**, não o `402`/`404` — estes já são interceptados
      por `api.ts:38-46,60-66`; (b) o `429` é **inalcançável por query** no painel, ao contrário do
      `agendar`, porque os três limitadores estão em `POST`.
- [x] Abrir item novo para o **fluxo de sessão do `401`** (spec §Riscos 1), citando o
      `SESSAO_REVOGADA` órfão desde a 0007 e o `apps/admin/src/lib/sessao401.ts` como precedente.
- [x] 🔴 Abrir item novo para o **cache de queries que sobrevive à troca de sessão** — achado
      **A1** do `invariantes-guard`, spec §Riscos 6. É **isolamento por tenant**: `sair()`
      (`AuthContext.tsx:60-68`) não limpa o cache e nenhuma `queryKey` carrega o tenant. Marcar
      como pré-existente e **não** agravado pela 0011, e registrar as duas saídas possíveis
      (`queryClient.clear()` na troca de sessão × `tenantId` nas chaves).

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/painel typecheck` limpo
- [x] `pnpm --filter @aurea/painel lint` limpo
- [x] `pnpm --filter @aurea/painel test` **verde** — a primeira suíte do painel, a 6ª do monorepo
- [x] `pnpm --filter @aurea/painel build` limpo
- [x] 🔴 **As outras cinco suítes sem mudança no número de testes.** Baseline medido antes de
      começar: **`api` 446 · `contracts` 173 · `admin` 35 · `ui` 30 · `agendar` 17 = 701 testes
      em 54 arquivos.** Se algum número mexer, alguém saiu do escopo.
- [x] 🔴 **Contraprova do `satisfies`** (`invariantes-guard.md` §Contraprova): acrescentar
      `refetchOnWindowFocus: false` dentro de `queries` e conferir que **dois testes do `p-5`
      falham**; pôr `retry` **fora** de `queries` e conferir que o **`typecheck` reprova**.
      Desfazer as duas. Sem isso o risco de no-op — que falha **verde** — não está descartado.
- [x] `git diff --stat` toca **apenas** `apps/painel/*` e `specs/*`

### Fluxo manual (Augusto)

> O teste funcional é do Augusto — o agente não dirige a aplicação.

- [ ] **O caso motivador, o `401`:** entrar no painel, apagar o cookie de sessão pelo DevTools
      (Application → Cookies) **sem recarregar**, e navegar para uma tela que busca dados
      (Serviços, Profissionais, Agenda).
      **Esperado:** o erro aparece **na hora**. **Antes:** ~7s de "Carregando…" e 4 requisições na
      aba Network para o mesmo `401`.
- [ ] **Que a auto-cura não morreu** (o `NO-GO` da 0018): com uma tela em erro, trocar de aba e
      voltar. **Esperado:** a query refaz — 1 requisição, não 4. Se **nada** acontecer, algum
      gatilho de refetch foi congelado e o `p-3` está errado.
- [ ] **Que o transitório ainda re-tenta:** derrubar a api (ou ficar offline) e abrir uma tela.
      **Esperado:** 3 requisições espaçadas e então o erro.
- [ ] **Que o desvio do `402`/`404` continua igual:** o fluxo de assinatura vencida ainda leva a
      `/assinatura`, e o de estabelecimento suspenso a `/suspenso`.
- [ ] **Que a escrita não re-tenta:** salvar um serviço com a api fora do ar. **Esperado:** uma
      única requisição e o toast de erro.
