# Plano — [0011] Política de requisição do painel

## Design técnico

Três arquivos novos/alterados em `apps/painel/src/lib`, um no `main.tsx`, um no `package.json`.
Nenhuma linha na api, nos contracts ou no `packages/ui`.

### A forma, e por que ela é exatamente esta

```
src/lib/erros.ts     mensagemErro · codigoErro · statusErro (novo)
        ↓
src/lib/retry.ts     erroPermanente(erro) → boolean
                     OPCOES_PADRAO satisfies DefaultOptions
        ↓
src/main.tsx         new QueryClient({ defaultOptions: OPCOES_PADRAO })
        ↑
src/lib/retry.spec.ts   exercita os dois SEM montar componente
```

**`retry.ts` é arquivo próprio, não um bloco no `main.tsx`** (decisão D1 da spec). O `main.tsx`
chama `ReactDOM.createRoot(...).render(...)` no corpo do módulo: importá-lo de um teste renderiza
a árvore inteira, e aí a suíte precisaria de `jsdom`, de `@testing-library` e de mocks de rota —
para testar quatro linhas de lógica pura. O precedente do ecossistema é o mesmo em dois apps:
`apps/admin/src/lib/sessao401.ts` e `apps/agendar/src/lib/retry.ts`.

**`statusErro` vai em `erros.ts`, não num `format.ts`.** No `agendar` ele mora em `format.ts`
porque lá esse arquivo concentra as traduções de erro. O painel **não tem** `format.ts`; tem
`erros.ts`, com `mensagemErro` (`:2`) e `codigoErro` (`:12`) — leitores de erro do axios, que é
exatamente o que o `statusErro` é. Ele nasce ao lado dos irmãos.

### `erroPermanente`

```ts
const status = statusErro(erro);
if (status === undefined) return false;   // sem resposta ⇒ rede ⇒ transitório
return status >= 400 && status < 500;
```

A ordem importa e o `undefined` **não é defensividade**: é o caso central. Erro de rede não tem
`response`, logo não tem status **nem `code`** — e é o que mais merece re-tentativa (spec §D2).
`undefined`/`null` como entrada caem no mesmo ramo, sem explodir.

⚠️ **Sem ramo para o `401`.** Verificado em spec §D4: os cinco `401` de `ensureAuthenticated`
respondem igual à pergunta "re-tenta?". Um ramo nomeado seria código que não decide nada.

### `OPCOES_PADRAO`

`queries.retry` é o **único** campo em `queries`. `mutations.retry: 0`, explícito e comentado.
O objeto leva `satisfies DefaultOptions` — ver §Riscos 1, é o risco que falha verde.

## Mudanças no contrato (@aurea/contracts)

**Nenhuma.** Esta feature não atravessa a fronteira cliente/servidor: a api não sabe que a
política existe e não muda de comportamento por causa dela. Não há schema zod a definir, não há
tipo a derivar, não há validação a espelhar.

⚠️ O `DefaultOptions` que o `satisfies` usa vem do `@tanstack/react-query`, não do
`@aurea/contracts` — é tipo de biblioteca, não contrato de domínio. A direção
`contracts → api → painel` não é violada porque a feature inteira mora na ponta.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| **Isolamento por tenant** | Intocada por construção: a feature não lê, escreve nem transporta `tenantId`, e não altera nenhuma `queryKey`. O tenant continua saindo de `req.user` na api. Uma query que re-tenta menos não alcança dado alheio. | `ensureAuthenticated.ts:98-108` (tenant vem da **linha do banco**, não do payload) → `withTenant`. Nenhum arquivo da api é tocado. Arquivos alterados: 5, todos em `apps/painel`. |
| | ✅ Reforço colateral: `ensureAuthenticated.ts:104-108` devolve `401` fail-closed quando o `tenantId` do token diverge do banco. Desligar o `retry` sobre ele faz o fail-closed **chegar mais rápido**. | Fechar mais rápido não é afrouxar. |
| **Entitlement** | Nenhuma exceção criada nem removida. O `402` continua vindo de `ensureEntitlement` e continua sendo desviado para `/assinatura` **pelo par** `402`+`ENTITLEMENT_REQUIRED`. | `apps/painel/src/lib/api.ts:38-46` (inalterado). `EntitlementsService.ts:96-103`. |
| | 🔴 O ponto vivo: o `402` é **recalculado a cada requisição**, então o refetch é o caminho de auto-cura. Por isso `refetchOnWindowFocus`/`OnReconnect`/`OnMount`/`retryOnMount` ficam **no default** e `retryOnMount: false` é **proibido**. | `EntitlementsService.ts:96-103`; `queryObserver.js:444-448`. Travado por teste — ver tarefa `p-5`. |
| | ✅ O caso que só existe no painel: `useAssinaturaAguardandoPagamento` **depende** de refetch (`refetchInterval` de 2s) para o lojista que acabou de pagar sair do `402`. Congelar refetch mostraria o paywall a quem já pagou. | `useAssinatura.ts:27-31,38-45`. |
| **Superfície pública endurecida** | O painel é **privado** — nada de anônimo o alcança. Nenhuma superfície, campo ou parâmetro novo. Nenhum rate-limit da api tocado. | Toda rota do painel passa por `ensureAuthenticated` → `withTenant`. |
| | ✅ A mudança **reduz** carga: de 4 requisições por query em erro para 1 (permanente) ou 3 (transitório). Menos em todos os casos. | Teto `2` + `retryer.js:89,94`. |
| | 🔴 E **não afrouxa a escrita**: `mutations.retry: 0` explícito. 18 `useMutation` em 6 hooks, incluindo escrita não-idempotente sobre a agenda de clientes reais. | `useReservas.ts:35,40`; `useDisponibilidade.ts:95,99`; `useServicos.ts:20`; `useProfissionais.ts:20`. |

## Verificação de premissas

| # | Premissa | Verificação | Veredito |
|---|---|---|---|
| P1 | `apps/painel` **não tem** suíte de testes | `package.json` (35 linhas): sem `vitest` em `devDependencies`, sem script `test`. Nenhum `*.spec.ts` em `apps/painel/src`. | ✅ confirmada — vira tarefa `p-1` |
| P2 | O vitest **herda** o `vite.config.ts`; `vitest.config.ts` é desnecessário | Os dois apps **React** com suíte — `apps/agendar` e `apps/admin` — rodam `vitest run` **sem** `vitest.config.ts`. ⚠️ Existe **um** no monorepo, `apps/api/vitest.config.ts`, e ele é a exceção que confirma a regra: a api não tem `vite.config.ts` para herdar. | ✅ confirmada — **não criar o arquivo** |
| P3 | Não é preciso tocar o array `types` do `tsconfig.json` | `apps/painel/tsconfig.json` tem `["vite/client","react","react-dom"]`, **idêntico** ao do `agendar`, cuja suíte roda. 🔧 O `admin` é a exceção e o comentário dele **explica por quê**, citando o painel pelo nome: `node` é preciso lá porque os `*.gate.spec.ts` leem o código-fonte com `node:fs`/`__dirname`. **A suíte da 0011 é lógica pura** — sem `fs`, sem `__dirname`. | ✅ confirmada — **não tocar o `tsconfig`** |
| P4 | `@tanstack/react-query` exporta o tipo `DefaultOptions` | `apps/agendar/src/lib/retry.ts:1` já o importa e o `typecheck` do `agendar` passa. Mesma versão nos dois apps: `^5.56.2`. | ✅ confirmada |
| P5 | Nada no painel reage a `401` hoje | `grep -rn "401\|UNAUTHENTICATED\|SESSAO_REVOGADA" apps/painel/src` → **1 acerto, e é um comentário** (`AuthContext.tsx:37`). | ✅ confirmada — base do D4 e do §Riscos 1 da spec |
| P6 | `402` e `404 TENANT_NOT_FOUND` já são desviados **antes** de a re-tentativa importar | `api.ts:38-46,60-66` — o interceptor roda no **primeiro** erro de resposta. | ✅ confirmada — é o que move o caso motivador para o `401` |
| P7 | Nenhum `4xx` transitório é alcançável por **query** do painel | Os três limitadores estão em `POST`: `subscriptions/routes.ts:67,92`; `auth/routes.ts:42`; `onboarding/routes.ts:48`. E `subscriptions/routes.ts:56-58` diz por escrito que `GET /planos` fica **sem** `rateLimitCobranca`. | ✅ confirmada — conta **refeita**, não herdada (spec §D5) |
| P8 | As opções **locais** já existentes vencem o default e não mudam de comportamento | `AuthContext.tsx:41-42` (`retry: false`, `staleTime: Infinity`), `useAssinatura.ts:22` (`staleTime`), `:41` (`refetchInterval`) e 🔧 **`useFeriados.ts:26` (`retry: 1`)**. Opção do hook tem precedência sobre `defaultOptions` no react-query v5. | ✅ confirmada — nenhuma delas é tocada |
| P8b | 🔴 **Toda query do painel fala com a nossa api pelo axios** | **❌ FALSA.** `useFeriados.ts:17` chama a **BrasilAPI** com `fetch` nativo, fora do `api.ts`. E o `throw new Error("Falha ao buscar feriados.")` de `:18` **descarta o status**: um `429` do terceiro chegaria ao `erroPermanente` sem `response`, logo como **transitório**. | ❌ **refutada** — achado **C3** da crítica. Inofensiva hoje **por causa do `retry: 1` local**, que é o único motivo de a política não alcançar essa query. Delimita o D5 a "queries contra a **nossa** api" |
| P9 | ⚠️ `criarCheckout`/`criarPortal` **estariam** cobertos por `mutations.retry` | **❌ FALSA.** Eles não são `useMutation`: `AssinaturaPage.tsx:257` os chama direto via `irParaOStripe` (`lib/api/assinatura.ts:27,44`). | ❌ **refutada** — corrigida na spec §Invariante 3. Não vira tarefa: elas já não re-tentam (axios não re-tenta sozinho), e trazê-las para dentro do react-query está **fora de escopo** |

⚠️ **P9 é o motivo de esta seção existir.** A premissa era plausível, estava escrita na primeira
redação da spec e teria feito o `plan.md` alegar uma proteção que a feature não entrega.

## Arquivos por app (criar/alterar)

### api
Nenhum.

### contracts
Nenhum.

### agendar
Nenhum. ⚠️ Se `apps/agendar/src/lib/retry.ts` ou `retry.spec.ts` aparecerem no diff, alguém saiu
do escopo — a regra é **portada**, não movida (spec §Riscos 3).

### painel
| arquivo | ação | o quê |
|---|---|---|
| `package.json` | alterar | `vitest: ^2.1.1` em `devDependencies` (mesma versão do `admin`/`agendar`) + `"test": "vitest run"` |
| `CLAUDE.md` | alterar | a linha do `test` no §Comandos, que hoje lista só `dev`/`build`/`typecheck` (ajuste **C2**) |
| `src/lib/erros.ts` | alterar | nasce o `statusErro`, ao lado do `codigoErro` |
| `src/lib/retry.ts` | **criar** | `erroPermanente` + `OPCOES_PADRAO satisfies DefaultOptions` |
| `src/lib/retry.spec.ts` | **criar** | a primeira suíte do painel |
| `src/main.tsx` | alterar | `new QueryClient({ defaultOptions: OPCOES_PADRAO })` |

### specs
| arquivo | ação |
|---|---|
| `specs/system/roadmap.md` | marcar o **#64** como feito, com o ponteiro para esta spec |

## Ordem de execução

Não há `contracts` nem `api` aqui, então a ordem canônica degenera para uma só:

1. **`p-1`** — `vitest` + script `test` + a linha no `CLAUDE.md`. **Primeiro**, senão não há como
   rodar teste nenhum e `p-4`/`p-5` seriam escritos às cegas.
   ⚠️ `p-1`…`p-5` no **mesmo commit** — ajuste **C4**: entre o script existir e a suíte existir, o
   `pnpm test` da raiz (`turbo run test`) reprova por "No test files found".
2. **`p-2`** — `statusErro` em `erros.ts`. É a dependência do `p-3`.
3. **`p-3`** — `retry.ts` (`erroPermanente` + `OPCOES_PADRAO`).
4. **`p-4`/`p-5`** — a suíte. ⚠️ **Antes** do `main.tsx`: se a regra estiver errada, o erro
   aparece no teste e não numa tela.
5. **`p-6`** — ligar no `main.tsx`.
6. **`p-7`** — o roadmap.

## Riscos / rollback

1. 🔴 **No-op silencioso — o risco que falha VERDE.** Se `OPCOES_PADRAO` for escrito como `const`
   **sem** `satisfies DefaultOptions`, o excess-property check do TypeScript não se aplica; o
   react-query descarta a chave que não reconhece, `retry: 3` volta e **a suíte continua passando**,
   porque ela testaria só a função pura.
   **Mitigação, em três camadas:** (a) o `satisfies` é critério de aceite do `p-3`, não estilo;
   (b) o `p-5` afirma `Object.keys(OPCOES_PADRAO.queries) === ["retry"]`, que quebra se alguém
   acrescentar campo; (c) o comentário no arquivo explica o mecanismo, para a revisão futura não
   "limpar" a anotação achando que é decoração.
2. ⚠️ **O `401` chega mais rápido a um lugar que não sabe o que fazer com ele** (spec §Riscos 1).
   Não é regressão — o mesmo toast do `mensagemErro` já aparece hoje, 7 segundos depois. Vira item
   novo de roadmap, não tarefa daqui.
3. ⚠️ **Erro transitório de verdade agora tem 1 re-tentativa a menos** (teto `2` contra `3`). É
   deliberado e igual ao `agendar`. Se um `5xx` intermitente da api ficar visível ao lojista por
   causa disso, o problema é o `5xx`, e o teto é uma constante nomeada de um lugar só.
4. **Rollback:** trivial e por etapas. Reverter `main.tsx` para `new QueryClient()` desliga a
   feature inteira sem tocar em mais nada — `retry.ts` e a suíte ficam órfãos e inertes. O
   `statusErro` e o `vitest` podem ficar: não têm efeito sozinhos e o app volta ao comportamento
   de hoje.
