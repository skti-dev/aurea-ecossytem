# Crítica — [0047] Área de clientes — ações, agenda → cliente, exportar, notas na lista

- Data: 2026-11-11 (kickoff). Três leitores independentes e adversariais: crítica da api + contracts, crítica do painel,
  `/invariantes-guard`.
- **Veredito: GO com ajustes** (confiança **alta**). Nenhuma premissa ❌ que sustente uma tarefa; nenhum cenário de
  vazamento entre tenants nem de acesso sem assinatura. Ajustes aplicados em spec/plan/tasks antes do código.

## Invariantes (invariantes-guard)

| Invariante | Veredito | Por quê |
|---|---|---|
| Isolamento por tenant | GO | Cliente da reserva lê `{ id, tenantId }` e tira a chave no servidor; o SQL prende o tenant em `r` e `i` antes do `GROUP BY`; as chaves da busca por nota vêm de `findMany` com `tenantId` e só restringem grupos que já saíram do CTE; `contarAnotacoes` é `tenantId AND (OR …)`. |
| Entitlement | GO | As duas rotas ficam sob o `router.use(...ensureEntitlement("agendamento"))` (`routes.ts:124-128`); nenhuma é recurso de plano. |
| Superfície | GO com ajuste | Sem superfície pública nova. Furo médio no gate que prova "as notas nunca saem do painel" (G1 abaixo). |

## Ajustes (aplicados)

| # | Origem | Sev. | Ajuste |
|---|---|---|---|
| G1 / A3 | guard + api | média | `anotacoes.gate` (b): os importadores diretos de `ListarClientesService`, `ConsultarClienteService`, `ClienteDaReservaService` e `ExportarClientesService` são exatamente `routes.ts`; os importadores de `anotacoesDosClientes` fora da pasta são exatamente os três primeiros (o fecho pelo ponto de entrada volta a valer). Lista ordenada (`.sort()`, A11). |
| A1 | api | alta | Não existe `logger` na api: o log da exportação é `console.info("[exportacao-clientes] tenant=… autor=… quantidade=…")`, e o `clientes.gate` trava que ele não leva chave/e-mail/telefone/nome. |
| A2 / G2 | api + guard | média | O `clientes.gate` procura o literal `${filtroDaBusca(busca)}`: passa a regex que aceita a nova assinatura, mantendo a posição (depois do `GROUP BY`, antes do `ORDER BY`) e afirmando que o CTE não tem `chavesDaBusca` nem `= ANY(`. |
| A4 | api | média | A declaração exata `agendamentoRoutes.post("/clientes/exportar", ensurePapel("owner"), rateLimitExportacao,` travada no `clientes.gate` (uma vez, depois do `use`), com fixture que reprova sem papel. |
| A5 | api | média | Mocks de teste ganham `anotacaoCliente: { groupBy, findMany }`; fixture do contrato ganha `anotacoes`. |
| A6 | api | média | O teste do `429` usa um tenant próprio (store em memória compartilhado); o `403` do CSRF manda cookie. |
| A7 / G5 | api + guard | baixa | A releitura do `total` (página além do fim) leva as mesmas `chavesDaBusca`. |
| G4 | guard | baixa | O `ClienteDaReservaService` filtra `status in (confirmada, cancelada)` no `findFirst` (hold ⇒ 404, como C5 diz). |
| P1 | painel | alta | **Sem `responseType: "blob"`**: com Blob, os interceptors de época/402/404/409/401 (`lib/api.ts:122-187`) e o `mensagemErro` não leem o `code`. A exportação usa o padrão do axios (o CSV chega como texto, o erro como JSON); o painel monta o `Blob` e **repõe o BOM** (o XHR o tira ao decodificar). Sai o `erroDoBlob`. |
| P2 | painel | média | Sheet da reserva vazio: `aberto` só com a reserva achada; última reserva num ref para a animação; `reservaAbertaId` zerado quando o cliente fecha. |
| P3 | painel | média | Esc fecha os sheets empilhados: o `onFechar` do sheet do cliente ignora o fechamento enquanto a reserva está aberta. |
| P4 | painel | média | Criar/editar/excluir nota também invalida a lista de clientes (`[...CLIENTES_KEY, "lista"]`), para a contagem (C9) e a busca (C10) não ficarem velhas. |
| P5 | painel | baixa | O nome do arquivo usa a data do aparelho (C6 corrigido; o CORS não expõe `Content-Disposition`). |
| P6 | painel | baixa | "Ver cliente": no sucesso, só abre se a reserva ainda está aberta. |

## Riscos aceitos novos

- **R8.** `contains` do Prisma pode não escapar `%`/`_` no termo da busca por nota: um termo com curinga casa mais notas,
  só dentro do próprio tenant e com o teto de 200. O `distinct` roda no engine (sem `nativeDistinct`): lê as notas do
  tenant que casam. Aceito.
- **R9.** O cliente aberto pela reserva mostra o nome da reserva mais recente do grupo (a regra do agrupamento), que
  pode não ser o desta reserva. Aceito.

## Conferido e de pé

`HAVING` com `email = ANY($n::text[])` e a expressão do `GROUP BY` é SQL válido; listas vazias ficam fora; o `COUNT(*)
OVER ()` é calculado depois do `HAVING`. `groupBy`/`distinct` não são proibidos pelo `anotacoes.gate` (d). Sem ciclo de
import. `ReservaDetalheSheet` não depende da Agenda; os gates estruturais do painel não quebram. Agenda e Clientes
estão atrás do mesmo `ExigeAssinatura`. Nenhum outro gate da api quebra com as rotas novas.
