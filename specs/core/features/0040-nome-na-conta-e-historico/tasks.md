# Tarefas — [0040] O nome do estabelecimento na tela Conta, com o histórico

> Branch: `feat/0040-nome-na-conta-e-historico`, a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] `ALTERACOES_NOME_NO_HISTORICO`, `AlteracaoNomeEstabelecimento` (`criadoEm: z.string().datetime()`) e
  `HistoricoNomeEstabelecimento` (`{ itens, temMais }`), `.strict()`, em `core/estabelecimento.ts` — aceite:
  `pnpm --filter @aurea/contracts build` ok (o barril já reexporta).
- [x] Testes no `estabelecimento.spec.ts`: item válido passa; `id`, `tenantId` ou `alteradoPor` a mais ⇒ recusado;
  `alteradoPorNome: null` aceito; `criadoEm` fora de ISO ⇒ recusado.

## api
- [x] `ObterHistoricoNomeService` — `tenantId` vazio ⇒ `throw new Error(...)` antes do Prisma; `findMany` por
  `{ tenantId }`, `[criadoEm desc, id desc]`, `take: 51`; `temMais`; autores por `{ id in, tenantId }`; `null` para
  ausente; projeção explícita com `toISOString()` — invariante: isolamento.
- [x] `ObterHistoricoNomeService.spec.ts`: ordem e corte em 50 com `temMais`; autor ausente/de outro tenant ⇒ `null`;
  zero linhas ⇒ não consulta `user`; o `where` leva o `tenantId` nas duas leituras; `tenantId` vazio lança antes de
  qualquer chamada; a saída não tem `id`/`alteradoPor`/`tenantId`.
- [x] Rota `GET /estabelecimento/nome/historico`: `ensureAuthenticated → withTenant → ensurePapel("owner") → handler`,
  `Cache-Control: no-store`; docstrings do router, de `shared/http/routes.ts` e do model no `schema.prisma`
  (gate citado errado) atualizados — invariante: isolamento + papel; entitlement: fora do portão (rota de conta).
- [x] Testes HTTP (`estabelecimento.http.spec.ts`, com `historicoNomeEstabelecimento.findMany` e `user.findMany` no
  `prismaMock` de raiz e defaults no `beforeEach`): sem sessão ⇒ `401`; `operador`/`admin` ⇒ `403 PAPEL_INSUFICIENTE`
  sem ler o histórico; dono ⇒ `200` com o tenant DA SESSÃO no `where` e `no-store`; suspenso ⇒ `404` antes do papel;
  `x-aurea-sessao` divergente ⇒ `409 SESSAO_DIVERGENTE` sem ler; a resposta não tem `id`/`alteradoPor`/`tenantId`;
  `?tenantId=t2` ignorado.
- [x] Gate (`estabelecimento.gate.spec.ts`): pilha exata da rota nova; só o service novo lê a tabela, com `tenantId` no
  `where`; ninguém acessa o delegate por colchete; `core/admin/` e `modules/` não mencionam
  `historicoNomeEstabelecimento`. Cada regra com o seu "não passa por vacuidade".

## painel
- [x] `obterHistoricoNome` + `useHistoricoNome()`; a alteração do nome invalida a chave do histórico depois do
  `setQueryData`, em corpo de bloco sem `return` — aceite: renomear atualiza a lista sem F5 (C7), e o toast não espera
  o refetch.
- [x] `lib/historicoNome.ts` + `historicoNome.spec.ts`: rótulo do autor (`null` ⇒ "Usuário removido"), data e hora
  local, nota do teto — aceite: C5, C6 testados.
- [x] `components/HistoricoNome.tsx` com o hook dentro; estados carregando / erro (inclusive `403`, sem toast) / vazio /
  lista — aceite: C3.
- [x] `CardEstabelecimento`: `<HistoricoNome />` só quando `podeEditar`; sem `mb-4` fixo; docstring atualizado — aceite:
  C4.
- [x] `ContaPage` renderiza o card antes dos dados do usuário; docstring atualizado — aceite: C1 com assinatura vencida.
- [x] `PersonalizacaoPage` sem o card, com a linha "O nome do estabelecimento fica em Conta" (`Link` para `/conta`);
  prévia inalterada — aceite: C2.
- [x] Gate do painel (`estabelecimento.gate.spec.ts`): o `CardEstabelecimento` é renderizado pela `ContaPage` e não
  pela `PersonalizacaoPage`.

## docs
- [x] Glossário ("Histórico do nome"), context-map, `invariantes.md` §2 (a rota nova entre as de conta), roadmap
  (#78 ✅, #77 a ✅, #77 b ☐ com o gatilho), spec com status.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` e os testes do painel e do contracts verdes
- [x] Fluxo manual no browser (Augusto, 2026-11-13): renomear pela Conta com a assinatura vencida; ver o histórico como dono; não
  ver como outro papel; a linha com link na Personalização
