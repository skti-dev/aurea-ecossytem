# critique — [0011] Política de requisição do painel

- Alvo: `spec.md` + `plan.md` + `tasks.md` (+ `invariantes-guard.md`, veredito `GO com ajustes`)
- Mandato: **provar que o planejamento está errado**. Premissa ❌ ou invariante não garantida ⇒ `NO-GO`.
- Confiança: **alta** — a superfície é pequena e cada premissa foi conferida contra o código.

## Veredito: **GO com ajustes** (4 ajustes, nenhum bloqueante)

| dimensão | veredito |
|---|---|
| Produto | ✅ resolve o problema declarado, e a spec identificou o caso motivador certo |
| Direção cross-app | ✅ não se aplica — a feature mora na ponta e não atravessa `contracts → api` |
| 3 invariantes | ✅ ver `invariantes-guard.md` (`GO com ajustes`, achado A1 pré-existente) |
| Padrões (CLAUDE.md do painel) | ✅ com **ajuste C2** |
| Escopo | ✅ |
| tasks ↔ plano | ✅ cobertura exata, sem sobra nem falta — ver §Cobertura |
| Riscos / rollback | ✅ o risco que falha *verde* está nomeado e tem contraprova |

---

## Falsificação das premissas P1–P9

| # | resultado | evidência |
|---|---|---|
| P1 | ✅ **sustenta** | `apps/painel/package.json` não tem `vitest` nem script `test`; zero `*.spec.ts` em `apps/painel/src` |
| P2 | ⚠️ **sustenta, redação imprecisa** | ver **C1** |
| P3 | ✅ **sustenta, e mais forte do que o plano diz** | ver abaixo |
| P4 | ✅ **sustenta** | `apps/agendar/src/lib/retry.ts:1` importa `DefaultOptions`; `@tanstack/react-query` é `^5.56.2` nos dois apps |
| P5 | ✅ **sustenta** | grep por `401\|UNAUTHENTICATED\|SESSAO_REVOGADA` em `apps/painel/src` → 1 acerto, um comentário (`AuthContext.tsx:37`) |
| P6 | ✅ **sustenta** | `api.ts:38-46,60-66`, interceptor de resposta, dispara no primeiro erro |
| P7 | ✅ **sustenta — tentei derrubar por dois caminhos e os dois fecharam** | ver abaixo |
| P8 | ⚠️ **sustenta, lista incompleta** | ver **C3**, o achado mais substantivo desta crítica |
| P9 | ✅ **já marcada ❌ pelo próprio plano** | `AssinaturaPage.tsx:257` chama `criarCheckout` fora do react-query. Auto-refutação registrada corretamente |

### P3 — tentei derrubar pelo `tsconfig` e ele resiste, com uma evidência que o plano não usou

O risco real seria o array `types` **substituir** a inclusão automática de `@types/*`. Comparando:

```
apps/painel/tsconfig.json    "types": ["vite/client", "react", "react-dom"]
apps/agendar/tsconfig.json   "types": ["vite/client", "react", "react-dom"]   ← idêntico, e a suíte de lá roda
apps/admin/tsconfig.json     "types": [... , "node"]                          ← exceção, e documentada
```

🔧 **O comentário do `admin` é a prova que faltava ao plano.** Ele diz, com todas as letras, que
`node` é obrigatório **"diferente do painel"**, e por quê: os `*.gate.spec.ts` de lá leem o próprio
código-fonte com `node:fs` e `__dirname`. **A suíte da 0011 é lógica pura** — não toca `fs`, não usa
`__dirname`. Logo o painel fica no caso do `agendar`, não no do `admin`. P3 ✅.

⚠️ E `types` não bloqueia `import { describe } from "vitest"`: ele governa a inclusão **automática**
de `@types/*`, não a resolução de módulo explícita. `include: ["src", ...]` já cobre
`src/**/*.spec.ts`, então o arquivo **será** typechecado — que é o que se quer.

### P7 — o `429` inalcançável por query: duas tentativas de derrubar

1. **Existe limitador GLOBAL na api?** Seria a falsificação limpa. **Não existe:** `app.ts:22-55`
   monta `helmet`, `cors`, `express.json`, `cookieParser`, `routes`, `errorHandler` — e nenhum
   `rateLimit`. Os limitadores são todos locais a router/rota. ✅
2. **Algum limitador está em `GET`?** Não: `subscriptions/routes.ts:67,92` (POST), `auth/routes.ts:42`
   (POST), `onboarding/routes.ts:48` (POST). E `subscriptions/routes.ts:56-58` documenta a ausência
   em `GET /planos`. ✅

P7 ✅ — e a distinção que a spec faz em relação ao `agendar` (lá o `rateLimitPublico` cobre o router
inteiro, `GET` incluído) está correta.

### D4 e D5 — tentativa de derrubar

- **D4 (`401` sem ramo próprio).** Para falsificar bastaria um `401` que mudasse de resposta ao
  re-pedir — um *refresh token*. **Não existe:** grep por `refresh` em `apps/painel/src` não devolve
  nenhum fluxo de renovação. Os cinco `401` de `ensureAuthenticated` (`:60,66,78,86,95`) são função
  do cookie e da linha do banco. D4 ✅.
- **D5 (nenhum `4xx` transitório por query).** ✅ para a **nossa api** — mas ver **C3**, que é
  exatamente o buraco na formulação.

---

## Ajustes

### 🔴 C3 — `useFeriados` não passa pela api, e nem pelo axios (P8 incompleta / D5 mal delimitada)

**O achado.** `apps/painel/src/hooks/useFeriados.ts:17` chama **BrasilAPI**, um terceiro, com
`fetch` nativo:

```ts
const r = await fetch(`https://brasilapi.com.br/api/feriados/v1/${ano}`);
if (!r.ok) throw new Error("Falha ao buscar feriados.");
```

Três consequências que nem a `spec.md` §D5 nem a `plan.md` P8 registram:

1. É a **única** query do painel que não usa o `api` (axios) — logo o interceptor de `api.ts` não a
   vê, e o `statusErro` **não consegue lê-la**: o `throw new Error(...)` descarta o `r.status`. Um
   `429` da BrasilAPI chegaria a `erroPermanente` como um `Error` sem `response` ⇒ `status ===
   undefined` ⇒ **classificado como transitório**.
2. Portanto a afirmação de D5 — "nenhum `4xx` do painel é transitório por query" — vale para a
   **nossa** api, e a tabela deveria dizer isso. Um terceiro pode, sim, devolver `429` num `GET`.
3. ⚠️ **Nada quebra hoje**, e é por sorte de um detalhe: `useFeriados.ts:26` tem **`retry: 1`
   local**, que vence o default. A política nunca alcança essa query.

**Por que é `ajuste` e não `NO-GO`:** o comportamento observável não muda em nada, hoje. Mas P8
lista as opções locais que protegem a conclusão e **esqueceu justamente a que protege o único caso
divergente** — se alguém remover aquele `retry: 1` achando que o default agora cobre, o painel
passará a re-tentar 2× um erro permanente de um terceiro, e a spec não terá avisado.

**Ajuste exigido:** acrescentar `useFeriados.ts:26` à lista de P8, e delimitar D5 a "queries contra
a **nossa api**", com uma linha sobre a query que fala com terceiro e sobre o `fetch` que perde o
status.

### ⚠️ C1 — P2 diz mais do que é verdade

P2 afirma que os apps rodam "sem `vitest.config.ts`". **Existe um no monorepo:**
`apps/api/vitest.config.ts`. A premissa continua correta para o que importa — os dois apps **React**
com suíte (`admin`, `agendar`) não têm um, e a api não tem `vite.config.ts` para herdar, o que é
justamente o motivo de ela precisar do dela. **Ajuste de redação**, para a premissa não ser lida
como falsa por quem for conferir.

### ⚠️ C2 — o `CLAUDE.md` do painel não lista o `test` entre os comandos

`apps/painel/CLAUDE.md` §Comandos lista `dev`, `build` e `typecheck`. Depois do `p-1` haverá um
quarto. O `CLAUDE.md` do `agendar` tem o mesmo problema desde a 0018 — não é regressão nova, mas
esta spec é a ocasião de acertar no painel. **Ajuste:** acrescentar a linha do `test` ao
`apps/painel/CLAUDE.md` como parte do `p-1`.

### ⚠️ C4 — entre o `p-1` e o `p-4` o `pnpm test` da RAIZ fica vermelho

`turbo.json` define a task `test` e o `package.json` da raiz mapeia `"test": "turbo run test"`.
Assim que o `p-1` acrescentar o script ao painel, o turbo passa a executá-lo — e `vitest run` **sai
com código 1** quando não encontra arquivo de teste. Ou seja, existe uma janela entre `p-1` e `p-4`
em que o `pnpm test` da raiz falha por um motivo que não é defeito.

**Ajuste:** o critério de aceite do `p-1` deve dizer que o exit 1 com *"No test files found"* é o
**esperado nessa etapa**, e o `tasks.md` deve pedir que `p-1`…`p-5` entrem no **mesmo commit**, para
a árvore nunca ficar num estado em que a validação da raiz reprova.
⚠️ **Não** resolver isto com `--passWithNoTests`: a flag mascararia uma suíte que sumiu, que é
exatamente o que a DoD ("as outras cinco suítes sem mudança de número") existe para pegar.

---

## Cobertura tasks ↔ plano

| arquivo do `plan.md` | tarefa | ✓ |
|---|---|---|
| `package.json` | `p-1` | ✅ |
| `src/lib/erros.ts` | `p-2` | ✅ |
| `src/lib/retry.ts` | `p-3` | ✅ |
| `src/lib/retry.spec.ts` | `p-4` + `p-5` | ✅ |
| `src/main.tsx` | `p-6` | ✅ |
| `specs/system/roadmap.md` | `p-7` | ✅ |

**Sem sobra e sem falta.** A ordem do plano (suíte antes do `main.tsx`) está refletida e é a certa:
se a regra estiver errada, o erro aparece num teste e não numa tela.
🔧 Único acréscimo: o `CLAUDE.md` do painel (**C2**) entra no `p-1`.

## A DoD é verificável?

✅ Sim, e é acima da média do repositório em dois pontos:

- **Números de baseline concretos** (`api 446 · contracts 173 · admin 35 · ui 30 · agendar 17`), e
  não "sem novos erros". Dá para reprovar objetivamente.
- **A contraprova do `satisfies`** transforma o risco que falha *verde* em passo executável.
  Sem ela, o item "suíte verde" seria compatível com a feature estar morta.
- `git diff --stat` restrito a `apps/painel/*` + `specs/*` fecha o escopo por construção.

⚠️ A única parte não automatizável é o fluxo manual — e está corretamente atribuída ao Augusto, com
o "antes × depois" declarado (`~7s e 4 requisições` × `imediato e 1`), que é o que torna um teste
manual conferível em vez de opinativo.
