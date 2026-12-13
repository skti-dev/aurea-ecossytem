# Plano — [0040] O nome do estabelecimento na tela Conta, com o histórico

## Design técnico

Uma leitura nova na api e uma mudança de lugar no painel. Nada de banco: a tabela, o índice e o append-only já existem
(core/0016, core/0034).

**api.** `ObterHistoricoNomeService.execute(tenantId)`:
1. recusa `tenantId` vazio com `throw new Error("tenantId obrigatório para ler o histórico do nome.")` — o padrão da
   casa (`anotacoesDosClientes.ts:21`, `DevolverCortesiaService.ts:69`), que vira o 500 genérico sem vazar a mensagem
   (um `AppError` devolveria `message` ao cliente, `errorHandler.ts:9-14`). Defesa: um `undefined` no `where` do Prisma
   alcançaria todos os tenants;
2. `historicoNomeEstabelecimento.findMany({ where: { tenantId }, orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
   take: ALTERACOES_NOME_NO_HISTORICO + 1, select: { nomeAnterior, nomeNovo, alteradoPor, criadoEm } })`. O índice
   `(tenantId, criadoEm)` serve a leitura. O `id` no desempate só ordena; não sai na resposta;
3. `temMais = linhas.length > 50` (o nome que o repo já usa: `PaginaPagamentos`, `ConsultarClienteService.ts:90`);
   corta em 50;
4. autores distintos → `user.findMany({ where: { id: { in: ids }, tenantId }, select: { id, nome } })`, e um `Map`
   (padrão de `montarAnotacoes.ts:46-49`); ausente ⇒ `alteradoPorNome: null`. Com zero linhas, não consulta usuários.
   **Diverge de propósito da 0045** (que devolve a string "Alguém da equipe"): aqui o contrato diz a verdade (`null` =
   não existe mais) e o painel escolhe o rótulo "Usuário removido";
5. projeção explícita por item `{ nomeAnterior, nomeNovo, alteradoPorNome, criadoEm: criadoEm.toISOString() }`.

Rota em `core/tenants/routes.ts`:
`estabelecimentoRoutes.get("/nome/historico", ensureAuthenticated, withTenant, ensurePapel("owner"), handler)`.
Sem rate-limit próprio (leitura privada de linhas do próprio tenant, como o `GET /`), sem parse de entrada (não há
entrada). O handler manda `Cache-Control: no-store` (nomes da equipe e trilha de auditoria; padrão de
`modules/agendamento/routes.ts:371`), chama o service com `req.tenant!.id` e devolve o JSON. Atualizar os docstrings
que dizem "qualquer papel lê" no topo do router e em `shared/http/routes.ts:32-33` (esta é a primeira leitura só do
dono no router), e o do model no `schema.prisma`, que cita um `historico.gate.spec.ts` inexistente (o real é o
`estabelecimento.gate.spec.ts`).

**painel.**
- `lib/api/estabelecimento.ts`: `obterHistoricoNome()` → `GET /estabelecimento/nome/historico`.
- `hooks/useEstabelecimento.ts`: `useHistoricoNome()` com a chave `["estabelecimento", "historico-nome"]`. O
  `useAlterarNomeEstabelecimento` passa a invalidar essa chave no `onSuccess`, **depois** do `setQueryData` síncrono
  (premissa da época de sessão, `lib/sessao.ts:41-44`), em **corpo de bloco sem `return`** (no TanStack v5 a promise
  devolvida pelo `onSuccess` é aguardada, e o toast e o `isPending` esperariam o refetch do histórico).
- `lib/historicoNome.ts` (+ `historicoNome.spec.ts`): a lógica de exibição, pura e testada, no padrão de
  `lib/anotacoesCliente.ts` e `lib/recebimentos.ts:101` — `rotuloAutor(null) = "Usuário removido"`, a data e hora por
  `toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })` (D3) e o texto da nota do teto.
- `components/HistoricoNome.tsx` (novo): a seção **"Alterações do nome"**, com o `useHistoricoNome()` **dentro dele**
  (o card tem um `return null` antecipado em `CardEstabelecimento.tsx:53`, e o painel não tem o lint de
  `react-hooks` que pegaria um hook depois dele). Estados: carregando ⇒ "Carregando…"; erro (inclusive o `403` de um
  dono rebaixado no meio da sessão) ⇒ linha "Não foi possível carregar o histórico.", sem toast; vazio ⇒ "O nome nunca
  foi alterado."; lista `de → para`, "por {autor}", data e hora, e a nota quando `temMais`.
- `components/CardEstabelecimento.tsx`: sai o `mb-4` fixo (a Conta usa `space-y-4`); renderiza `<HistoricoNome />`
  abaixo do form só quando `podeEditar` (a query nem existe para os outros papéis); docstring atualizado (não há mais
  "o formulário de personalização ao lado").
- `pages/ContaPage.tsx`: `<CardEstabelecimento />` antes do card de dados do usuário; docstring atualizado (#78).
- `pages/agendamento/PersonalizacaoPage.tsx`: tira o `<CardEstabelecimento />` e o import; no lugar, um parágrafo
  "O nome do estabelecimento fica em **Conta**." com `<Link to="/conta">`. O `useEstabelecimento` da prévia fica.

## Mudanças no contrato (@aurea/contracts)

Em `packages/contracts/src/core/estabelecimento.ts`:

```ts
export const ALTERACOES_NOME_NO_HISTORICO = 50;

export const AlteracaoNomeEstabelecimento = z.object({
  nomeAnterior: z.string(),
  nomeNovo: z.string(),
  /** Nome do usuário que alterou; `null` se ele não existe mais (coluna solta, sem FK). */
  alteradoPorNome: z.string().nullable(),
  criadoEm: z.string().datetime()
}).strict();

export const HistoricoNomeEstabelecimento = z.object({
  itens: z.array(AlteracaoNomeEstabelecimento),
  temMais: z.boolean()
}).strict();
```
O barril já reexporta (`contracts/src/core/index.ts:48`, `export *`). Testes no `estabelecimento.spec.ts`: o
`.strict()` recusa `id`/`tenantId`/`alteradoPor` a mais. Isso documenta a forma; **quem garante o C8 em runtime é a
projeção explícita do service e o teste HTTP** (nenhuma rota do repo faz `parse` da resposta).

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só de `withTenant` ← `req.user`; rota sem param/query/corpo; histórico por `where: { tenantId }`; autores por `{ id in, tenantId }`; `tenantId` vazio recusado antes do Prisma | `core/tenants/routes.ts` (padrão do `GET /`); `ObterEstabelecimentoService.ts` (projeção explícita); modelo sem relação (`schema.prisma:975-995`); padrão do autor da 0045 (`invariantes.md` §1, Anotações) |
| Isolamento — append-only | Esta spec só lê; o gate existente proíbe `update/delete/upsert` e SQL cru na tabela, e o trigger da core/0034 recusa no banco | `estabelecimento.gate.spec.ts` ("o histórico do nome é append-only"); `invariantes.md` §3 (trilhas) |
| Papel | `ensurePapel("owner")` depois do `withTenant` (suspenso ⇒ `404`, não `403`); papel da linha do banco | `ensurePapel.ts:1-25`; `ensureAuthenticated.ts:112-116` |
| Entitlement | Fora do portão, de propósito: rota de CONTA, como `/estabelecimento` (0016) | `invariantes.md` §2 ("Rotas de CONTA ficam fora do portão"); `shared/http/routes.ts:33-35` |
| Superfície pública endurecida | Não toca superfície pública. O dado exibido é renderizado como texto pelo React; a escrita segue validada pelo contrato da 0016 | `NomeEstabelecimento` (`contracts/src/core/estabelecimento.ts:16`) |
| Exposição mínima | Projeção explícita no service (sem id, `alteradoPor` nem `tenantId`; autor pelo nome, nunca e-mail), provada pelo teste HTTP; o `.strict()` do contrato só documenta; `Cache-Control: no-store` | service; teste HTTP H-C8; `modules/agendamento/routes.ts:371` |
| Sessão esperada | A rota nova nasce no `estabelecimentoRoutes`, que o `sessaoEsperada.gate.spec.ts:89-110` já varre; teste HTTP do `409 SESSAO_DIVERGENTE` sem ler o histórico | `ensureAuthenticated.ts:153-161` |
| Painel entre sessões | A chave nova é removida pelo `limparDadosDaSessao` (tudo menos `AUTH_ME`); a invalidação tem filtro (G6 do `sessao.gate`) | `painel/src/lib/sessao.ts:127-131`; `sessao.gate.spec.ts:182` |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| A tabela tem `tenantId`, `nomeAnterior`, `nomeNovo`, `alteradoPor`, `criadoEm` e índice `(tenantId, criadoEm)` | ✅ | `apps/api/prisma/schema.prisma:984-995` |
| Toda alteração efetiva grava uma linha, com `alteradoPor = userId` da sessão | ✅ | `AlterarNomeEstabelecimentoService.ts:63` |
| `User` tem `nome` e `tenantId` | ✅ | `schema.prisma:57-60` |
| `ensurePapel` existe e se chama `exigirPapel` no stack (o gate procura pelo nome) | ✅ | `ensurePapel.ts:26-27`; `estabelecimento.gate.spec.ts` |
| `/conta` existe no painel, fora do `ExigeAssinatura`, para todos os papéis, aberta pelo cabeçalho | ✅ | `apps/painel/src/routes.tsx:143-146`; `ContaPage.tsx` |
| `PUT /estabelecimento/nome` funciona com a assinatura vencida (sem portão) | ✅ | `core/tenants/routes.ts` (sem `ensureEntitlement`); `invariantes.md` §2 |
| A prévia da Personalização lê o nome de `useEstabelecimento`, não do card | ✅ | `PersonalizacaoPage.tsx:182,469` |
| `GET /nome/historico` não colide com rotas existentes do router | ✅ | o router só tem `GET /` e `PUT /nome` |

## Arquivos por app (criar/alterar)
### contracts
- alterar `packages/contracts/src/core/estabelecimento.ts` (+ barril se precisar) e `estabelecimento.spec.ts`.
### api
- criar `apps/api/src/core/tenants/services/ObterHistoricoNomeService.ts` (+ `ObterHistoricoNomeService.spec.ts`).
- alterar `apps/api/src/core/tenants/routes.ts` (rota + docstring).
- alterar `apps/api/src/core/tenants/estabelecimento.http.spec.ts` (bloco `GET /estabelecimento/nome/historico`).
  O `prismaMock` de raiz hoje só tem `tenant.findUnique` e `user.findUnique` (`:24-30`); acrescentar
  `historicoNomeEstabelecimento.findMany` e `user.findMany`, com defaults no `beforeEach` (o service lê fora da
  transação).
- alterar `apps/api/src/shared/http/routes.ts` (comentário) e `apps/api/prisma/schema.prisma` (só o docstring do
  model).
- alterar `apps/api/src/core/tenants/estabelecimento.gate.spec.ts`:
  - pilha EXATA da rota nova: `[ensureAuthenticated, withTenant, exigirPapel, handler]` (nenhum middleware que leia
    `req.query` entra no meio sem alguém notar);
  - **leitores do histórico**: só `core/tenants/services/ObterHistoricoNomeService.ts` chama
    `historicoNomeEstabelecimento.(findMany|findFirst|findUnique|count|groupBy|aggregate)`, e o `findMany` dele traz
    `where: { tenantId`; e ninguém acessa o delegate por colchete (`["historicoNomeEstabelecimento"]`);
  - nenhum arquivo de `core/admin/` nem de `modules/` menciona `historicoNomeEstabelecimento` (a opção b do #77 é decisão
    de spec, não de passagem).
### painel
- criar `apps/painel/src/lib/historicoNome.ts` (+ spec) e `components/HistoricoNome.tsx`.
- alterar `apps/painel/src/lib/api/estabelecimento.ts`, `hooks/useEstabelecimento.ts`,
  `components/CardEstabelecimento.tsx`, `pages/ContaPage.tsx`, `pages/agendamento/PersonalizacaoPage.tsx` (acrescentar
  o import de `Link`).
- alterar `apps/painel/src/estabelecimento.gate.spec.ts`: o `CardEstabelecimento` é renderizado pela `ContaPage` e
  não pela `PersonalizacaoPage` (o card não volta para trás do paywall por descuido).
### agendar
- nenhum.

## Ordem de execução
contracts (schema + spec + build) → api (service + rota + testes HTTP/service + gate) → painel (api/hook → card →
Conta → Personalização → gate) → docs (glossário: "Histórico do nome"; context-map; invariantes §2 com a rota nova
entre as de conta; roadmap #77 a / #78 ✅, #77 b fica ☐ com o gatilho).

## Riscos / rollback
- Sem migration, sem env, sem passo de deploy. Rollback = reverter o merge.
- R1 (card mudou de lugar): a linha com link na Personalização.
- O `invalidateQueries` do histórico no `onSuccess` da alteração roda depois do `setQueryData`, sem `await` antes
  dele: não quebra a premissa síncrona da época de sessão.
